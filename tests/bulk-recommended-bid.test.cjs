const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync(`${__dirname}/../_worker.js`,'utf8').replace('export default {','globalThis.worker = {');
function setup(){
 const records={},puts=[],jobs=[];
 const env={AVITO_KV:{get:async k=>structuredClone(records[k]??null),put:async(k,v)=>{puts.push(k);records[k]=JSON.parse(v);}}};
 const c=vm.createContext({Response,Request,URL,Headers,console,setTimeout,clearTimeout,jobs,crypto:webcrypto,env});
 vm.runInContext(source,c);
 vm.runInContext(`const runMbids=mbidsProcess; mbidsProcess=async(env,acc,opts)=>jobs.push({acc,ids:opts.ids}); avitoGetToken=async()=>{throw Error('Unexpected Avito request')};`,c);
 const cfg={items:{101:{bid:40,on:false},102:{bid:50,on:false}}};
 const scale=recPenny=>({recPenny,minPromoPenny:1200,maxPenny:10000});
 records['mbids:cfg:a']=cfg;records['mbids:state:a']={items:{101:scale(2700),102:scale(5750)}};
 async function update(set,refs=['a:101','a:102'],extra={}){
  const url=new URL('https://test/api/dashboard/mbids/items/update');
  const req=new Request(url,{method:'POST',body:JSON.stringify({set,refs,...extra})});
  const waits=[];const response=await c.handleMbidsRoutes(req,env,url,{waitUntil:p=>waits.push(p)},{name:'Test'});await Promise.all(waits);
  return {status:response.status,...await response.json()};
 }
 return {records,puts,jobs,c,update,scale};
}
test('each listing gets its own one-time recommendation rounded to whole rubles without enabling it',async()=>{
 const s=setup(),r=await s.update({bid:{recommended:true}});
 assert.equal(r.changed,2);assert.deepEqual(r.appliedBids,{'a:101':27,'a:102':58});
 assert.equal(s.records['mbids:cfg:a'].items[101].on,false);
 assert.deepEqual(JSON.parse(JSON.stringify(s.jobs)),[{acc:'a',ids:['101','102']}]);
 s.records['mbids:state:a'].items[101].recPenny=9000;
 assert.equal(s.records['mbids:cfg:a'].items[101].bid,27);
});
test('missing recommendation skips all combined edits and background processing for that listing',async()=>{
 const s=setup();delete s.records['mbids:state:a'].items[102].recPenny;
 const r=await s.update({bid:{recommended:true},on:true,hours:[8]},undefined,{note:'test'});
 assert.equal(r.changed,1);assert.equal(r.skipped[0].key,'a:102');
 assert.deepEqual(s.records['mbids:cfg:a'].items[102],{bid:50,on:false});
 assert.deepEqual(JSON.parse(JSON.stringify(s.jobs[0].ids)),['101']);
});
test('unavailable or unsafe recommendations never write configuration',async()=>{
 for(const state of [{recPenny:0},{recPenny:null},{recPenny:1100},{recPenny:9950,maxPenny:9975},{recPenny:2700,maxPenny:null}]){
  const s=setup();Object.assign(s.records['mbids:state:a'].items[101],state);
  const r=await s.update({bid:{recommended:true}},['a:101']);
  assert.equal(r.changed,0);assert.equal(r.skipped.length,1);assert.equal(s.puts.length,0);assert.equal(s.jobs.length,0);
 }
});
test('skipped recommendations distinguish a missing scale, temporary failure and an empty recommendation',async()=>{
 for(const [state,reason] of [
  [{},'Шкала ставок ещё не загружена'],
  [{bidsTemp:true},'Авито временно не отдал шкалу ставок'],
  [{scale:[[1200,0]]},'В шкале Авито нет рекомендованной ставки'],
 ]){
  const s=setup();s.records['mbids:state:a'].items[101]=state;
  const r=await s.update({bid:{recommended:true}},['a:101']);
  assert.equal(r.skipped[0].reason,reason);
  assert.equal(s.puts.length,0);
 }
});
test('a 429 while loading a scale returns without retrying or replacing the saved recommendation',async()=>{
 const s=setup();
 s.c.attempts=0;
 s.c.saved={recPenny:2700,bidsAt:123};
 const result=await vm.runInContext(`
  avitoRequest=async()=>{attempts++;return new Response('{}',{status:429});};
  mbidsLoadBids('token','101',saved)
 `,s.c);
 assert.equal(result,'rate-limited');
 assert.equal(s.c.attempts,1);
 assert.equal(s.c.saved.bidsTemp,true);
 assert.equal(s.c.saved.recPenny,2700);
 assert.equal(s.c.saved.bidsAt,123);
});
test('a minimum with no cached scale is queued and resolved in the next account pass without enabling promotion',async()=>{
 const s=setup();
 delete s.records['mbids:state:a'].items[102];
 const r=await s.update({bid:{min:true}});
 assert.equal(r.changed,1);
 assert.deepEqual(r.appliedBids,{'a:101':12});
 assert.deepEqual(r.pendingMinimum,['a:102']);
 const cfg=s.records['mbids:cfg:a'].items[102];
 assert.equal(cfg.on,false);
 assert.ok(cfg.minimumRequest);
 s.records['account:a']={id:'a'};
 await vm.runInContext(`
  avitoGetToken=async()=> 'token';
  mbidsCatalog=async()=>({items:[{id:'102',status:'active'}],at:Date.now()});
  mbidsLoadBids=async(token,id,st)=>Object.assign(st,{basePenny:1000,minPromoPenny:1790,maxPenny:10000,bidsAt:Date.now()});
  mbidsApplyDecision=async(env,acc,token,id,st,decision)=>{
   if(decision.wantPenny!=null||decision.action) throw Error('Promotion is disabled');
  };
  runMbids(env,'a');
 `,s.c);
 const st=s.records['mbids:state:a'].items[102];
 assert.equal(st.minimumRequest,cfg.minimumRequest);
 assert.equal(st.minimumBid,18);
 const manual=await s.update({bid:{op:'add',value:3}},['a:102']);
 assert.deepEqual(manual.appliedBids,{'a:102':21});
 assert.equal(s.records['mbids:cfg:a'].items[102].minimumRequest,undefined);
});
test('same listing IDs in different accounts use their own recommendations',async()=>{
 const s=setup();s.records['mbids:cfg:b']={items:{101:{bid:40,on:false}}};s.records['mbids:state:b']={items:{101:s.scale(8100)}};
 const r=await s.update({bid:{recommended:true}},['a:101','b:101']);
 assert.deepEqual(r.appliedBids,{'a:101':27,'b:101':81});
});
test('conflicting modes are rejected and manual/minimum updates still work',async()=>{
 const s=setup();assert.equal((await s.update({bid:{recommended:true,min:true}})).status,400);assert.equal(s.puts.length,0);
 assert.equal((await s.update({bid:{op:'add',value:5}},['a:101'])).appliedBids['a:101'],45);
 assert.equal((await s.update({bid:{min:true}},['a:101'])).appliedBids['a:101'],12);
});
