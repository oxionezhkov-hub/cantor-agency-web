const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');
const {webcrypto} = require('node:crypto');

function setup(rows) {
  const values = new Map(rows.map(c => ['salescrm:client:'+c.id, JSON.stringify(c)]));
  const kv = {
    get:async (key,t) => {
      const read=k=>t==='json'?JSON.parse(values.get(k)||'null'):values.get(k);
      return Array.isArray(key)?new Map(key.map(k=>[k,read(k)])):read(key);
    },
    put:async(k,v) => values.set(k,v),delete:async k=>values.delete(k),
    list:async({prefix,cursor}) => {
      const keys=[...values.keys()].filter(k=>k.startsWith(prefix)),i=Number(cursor)||0;
      return {keys:keys.slice(i,i+1).map(name=>({name})),list_complete:keys.length<=i+1,cursor:String(i+1)};
    }
  };
  const inbox = {fetch:async(url,options)=>{
    assert.equal(options.redirect, 'manual');
    if (url.endsWith('/session')) return new Response(null,{status:options.headers.Authorization==='Bearer owner'?200:401});
    throw new Error('unexpected network request');
  }};
  const ctx=vm.createContext({crypto:webcrypto,Response,Request,URL,Headers,AbortSignal,console});
  vm.runInContext(fs.readFileSync(__dirname+'/../_worker.js','utf8').replace('export default {','globalThis.worker = {'),ctx);
  const post=async(chatId='42')=>{
    const req=new Request('https://x/api/salescrm/tg/sync',{method:'POST',headers:{'x-sync-secret':'shared'},body:JSON.stringify({chat:{id:chatId,username:'known_client'},lastMessage:{at:50,text:'sample',direction:'in'}})});
    const r=await ctx.handleSalesCrmTgSync(req,{SALESCRM_SYNC_SECRET:'shared'},kv);return r.json();
  };
  return {ctx,kv,values,post,inbox};
}
test('automatic reconciliation requires one CRM identity across all pages, respects dismissal and existing links',async()=>{
  const {post,values}=setup([{id:'a',telegram:'other'},{id:'b',telegram:'https://t.me/Known_Client'}]);
  assert.equal((await post()).client.id,'b');
  assert.equal((await post()).client.tgChatId,'42');
  assert.equal([...values.keys()].filter(k=>k.startsWith('salescrm:history:')).length,1);
  assert.equal((await post('43')).ambiguous,true);
  const duplicate=setup([{id:'a',telegram:'known_client'},{id:'b',telegram:'@known_client'}]);
  assert.equal((await duplicate.post()).ambiguous,true);
  duplicate.values.set('salescrm:tgdismissed:42','1');
  assert.equal((await duplicate.post()).dismissed,true);
});
test('private cards, candidate decisions and dialogs all require server-verified right audience',async()=>{
  const {ctx,kv,inbox}=setup([]);
  for(const path of ['clients','dialogs','history','candidates','candidates/42/decision']){
    for(const credential of [null,'Bearer cmo']){
      const req=new Request('https://test/api/salescrm/'+path,{headers:credential?{Authorization:credential}:{}});
      const r=await ctx.handleApi(req,{AVITO_KV:kv,SALES_INBOX:inbox},new URL(req.url),{});
      assert.equal(r.status,401); assert.match(r.headers.get('Cache-Control'),/no-store/);
    }
  }
  assert.equal(await ctx.salesCrmAuthorize(new Request('https://test',{headers:{Authorization:'Bearer owner'}}), {SALES_INBOX:inbox}),true);
});

test('redirect from owner authority is rejected without following or forwarding its credential', async () => {
  const {ctx} = setup([]);
  let calls = 0;
  const inbox = {fetch:async (url, options) => {
    calls++;
    assert.equal(new URL(url).hostname, 'tasktracker.oxion-ezhkov.workers.dev');
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://elsewhere.invalid');
  }};
  await assert.rejects(() => ctx.salesCrmAuthorize(new Request('https://test',{headers:{Authorization:'Bearer example'}}),{SALES_INBOX:inbox}), /inbox_redirect/);
  assert.equal(calls, 1);
});
