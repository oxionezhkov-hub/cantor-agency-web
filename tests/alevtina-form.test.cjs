const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(`${__dirname}/../yc-alevtina-ilsorovna-form/index.js`,'utf8');
const fields={'Имя ученика':'Тест','Фамилия ученика':'Проверка','Класс':'1 класс','Курс':'Скорочтение','Цель и описание ситуации':'Проверка','Имя и отчество родителя':'Родитель','Телефон':'+70000000000','Email':'тест'};
const event={httpMethod:'POST',body:JSON.stringify({source:'alevtina-ilsorovna',fields})};
const settings={TELEGRAM_BOT_TOKEN:'alevtina-test',TELEGRAM_CHAT_ID:'222222222',TELEGRAM_RELAY_URL:'https://relay.test/telegram',TELEGRAM_RELAY_SECRET:'test-secret',RESEND_API_KEY:'test',ADMIN_EMAIL:'alevtina@example.com',MAIL_FROM:'leads@example.com',GOOGLE_SERVICE_ACCOUNT_KEY:'{}',SPREADSHEET_ID:'alevtina-sheet'};
function setup(env,failRelay=false){
 const calls=[];
 const context=vm.createContext({module:{exports:{}},process:{env},Buffer,URL,AbortSignal,AbortController,setTimeout,clearTimeout,console:{error(){}},
 require(name){assert.equal(name,'googleapis');return {google:{auth:{GoogleAuth:class{}},sheets:()=>({spreadsheets:{values:{append:async request=>calls.push({sheet:request})}}})}};},
 fetch:async(url,options)=>{calls.push({url:String(url),body:JSON.parse(options.body)});return Response.json({ok:true},{status:failRelay&&String(url).includes('relay.test')?502:200});}});
 vm.runInContext(source,context);return {handle:context.module.exports.handler,calls};
}
test('Alevtina payload uses her own recipients, course and all nine table columns',async()=>{
 const {handle,calls}=setup(settings);const res=await handle(event);
 assert.deepEqual(JSON.parse(res.body).result,{sheet:'sent',email:'sent',telegram:'sent'});
 const relay=calls.find(c=>c.url?.includes('relay.test'));
 assert.equal(relay.body.token,'alevtina-test');assert.deepEqual(Array.from(relay.body.chatIds),['222222222']);
 assert.match(relay.body.text,/Алевтина Ильсоровна/);assert.match(relay.body.text,/Курс: Скорочтение/);
 const sheet=calls.find(c=>c.sheet).sheet;
 assert.equal(sheet.spreadsheetId,'alevtina-sheet');assert.equal(sheet.range,"'Заявки'!A:I");
 assert.equal(sheet.requestBody.values[0].length,9);assert.equal(sheet.requestBody.values[0][4],'Скорочтение');
 assert.equal(sheet.valueInputOption,'RAW');
 assert.equal(calls.find(c=>c.url?.includes('resend.com')).body.reply_to,undefined);
});
test('missing configuration skips every channel without sending',async()=>{
 const {handle,calls}=setup({});const res=await handle(event);assert.equal(res.statusCode,502);
 assert.deepEqual(JSON.parse(res.body).result,{sheet:'skipped',email:'skipped',telegram:'skipped'});assert.equal(calls.length,0);
});
test('email and sheet success survives relay failure',async()=>{
 const {handle}=setup(settings,true);const res=await handle(event);const body=JSON.parse(res.body);
 assert.equal(res.statusCode,200);assert.deepEqual(body.result,{sheet:'sent',email:'sent',telegram:'failed'});
 assert.equal(body.diagnostics.telegram,'relay_http_502');
});

test('the form embeds the full current consent without a second request', () => {
  const page = fs.readFileSync(`${__dirname}/../client/alevtina-ilsorovna`, 'utf8');
  const consent = fs.readFileSync(`${__dirname}/../client/alevtina-ilsorovna-consent.html`, 'utf8');
  const document = consent.match(/<div id="consentDocument">[\s\S]*?<\/div>/)[0];
  const dialog = page.match(/<dialog[^>]+id="consentDialog"[\s\S]*?<\/dialog>/)[0];
  assert.ok(dialog.includes(document));
});
