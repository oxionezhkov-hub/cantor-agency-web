const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../_worker.js`,'utf8').replace('export default {','globalThis.worker = {');
function setup(responses=[]){
 const records={};let count=0;
 const c=vm.createContext({Response,Request,URL,Headers,AbortSignal,console,records,
 env:{AVITO_KV:{get:async k=>records[k]?structuredClone(records[k]):null,put:async(k,v)=>{records[k]=JSON.parse(v);}}},
 account:{id:'one'},responses,called:[],
 request:async(path)=>{c.called.push(path);const r=responses[count++];if(!r)throw new Error('Unexpected upstream call');return r;}});
 vm.runInContext(source,c);vm.runInContext(`avitoGetToken=async()=> 'test';avitoRequest=async(t,p)=>request(p);`,c);
 c.run=()=>vm.runInContext('fetchAvitoAutoloadReport(env,account,null)',c);return c;
}
const ok=v=>Response.json(v);
const upload=id=>ok({upload_id:id,status:'finished'});
const page=(n,pages)=>ok({items:Array.from({length:n},(_,i)=>({ad_id:String(i),section:{slug:'success'},messages:i===0?[{type:'error',title:'Photo unavailable'}]:[]})),meta:{pages}});
test('manual upload distinguishes a forbidden start from the hourly limit', () => {
 const c = setup();
 const format = vm.runInContext('avitoAutoloadStartError', c);
 const forbidden = format(403, '{"error":{"message":"Запуск выгрузки недоступен"}}');
 assert.match(forbidden, /Запуск выгрузки недоступен/);
 assert.match(forbidden, /включена ли автозагрузка/);
 assert.doesNotMatch(forbidden, /раза в час/);
 assert.match(format(429, ''), /раза в час/);
 assert.equal(format(503, 'Сервис временно недоступен'), 'Авито не запустил загрузку (503). Сервис временно недоступен');
});

test('two calls continue pagination and reuse a completed report',async()=>{
 const c=setup([upload('a'),page(50,2),upload('a'),page(3,2)]);
 let r=await c.run();assert.equal(r.summary.complete,false);assert.equal(r.items.length,50);assert.equal(r.items[0].problem,true);
 r=await c.run();assert.equal(r.summary.complete,true);assert.equal(r.items.length,53);assert.match(c.called[3],/page=2/);
 await c.run();assert.equal(c.called.length,4);
});
test('429 preserves pages, respects Retry-After and resumes without page-one replay',async()=>{
 const c=setup([upload('a'),page(50,2),upload('a'),new Response('',{status:429,headers:{'Retry-After':'120'}}),upload('a'),page(2,2)]);
 await c.run();let r=await c.run();assert.equal(r.items.length,50);assert.ok(r.summary.retryAt>Date.now()+110000);
 await c.run();assert.equal(c.called.length,4);
 delete c.records['autoload-report-cooldown:one'];r=await c.run();assert.equal(r.items.length,52);assert.match(c.called[5],/page=2/);
});
test('initial 429 returns an explicitly incomplete report and no fabricated success',async()=>{
 const c=setup([new Response('',{status:429})]);const r=await c.run();assert.equal(r.summary.complete,false);assert.ok(r.summary.warning);assert.equal(r.summary.reportId,null);
});
test('a different upload resets pages instead of mixing reports',async()=>{
 const c=setup([upload('a'),page(50,2),upload('b'),page(1,1)]);await c.run();const r=await c.run();assert.equal(r.summary.reportId,'b');assert.equal(r.items.length,1);assert.match(c.called[3],/page=1/);
});
test('invalid 200 response retains progress and identifies the failing page',async()=>{
 const c=setup([upload('a'),page(50,2),upload('a'),new Response('not JSON')]);await c.run();const r=await c.run();assert.equal(r.items.length,50);assert.equal(r.summary.complete,false);assert.match(r.summary.warning,/page=2/);
});
test('404 uses the existing completed-upload fallback and zero-based v2 pages',async()=>{
 const c=setup([new Response('',{status:404}),new Response('',{status:404}),ok({uploads:[{upload_id:'old',status:'finished'}]}),page(2,1)]);const r=await c.run();assert.equal(r.summary.complete,true);assert.match(c.called[3],/v2\/reports\/old\/items.*page=0/);
});
test('API messages on successful items are preserved and whitespace is normalized',()=>{
 const c=setup();const r=vm.runInContext(`normalizeAutoloadItem({section:'success',messages:[{type:'warning',title:'Photo',description:'not    ready'}]})`,c);assert.equal(r.problem,true);assert.equal(r.messages[0].text,'Photo: not ready');
});
function parse(tags,values){const c=setup();c.rows=[[],tags,tags.map(()=> 'Грузим в xml'),[],values];return vm.runInContext('feedsParseTab(rows)',c);}
test('BananLab controls are diagnosed and missing Category blocks the ad',()=>{
 const r=parse(['id','Images','Category','Ссылка на картинку для наложения на фото 1'],['ad-1','https://example.test/image.jpg','','https://example.test/overlay.png']);
 assert.equal(r.ads.length,1);assert.ok(r.problems.some(p=>p.tag==='Images'));assert.ok(r.problems.some(p=>p.tag==='Category'));
});
test('disabled ads and inactive photo controls do not create photo warnings',()=>{
 let r=parse(['id','Category','Сделать картинку 4 на 3'],['ad-1','Предложение услуг','Нет']);assert.equal(r.problems.length,0);
 r=parse(['id','Товар доступен?','Ссылка на картинку для наложения на фото 1'],['ad-1','Нет','https://example.test/overlay.png']);assert.equal(r.ads.length,0);assert.equal(r.problems.length,0);
});
test('BananLab processing status is exposed',()=>{
 const r=parse(['id','Category','Ошибки фото'],['ad-1','Предложение услуг','Картинки редактируется: 4064. Пока редактируются фото, будет не заполнена Категория']);assert.equal(r.ads[0].blocked,true);assert.ok(r.problems.some(p=>p.skipped));
});
for(const [file,name] of [['avito-bids','renderReport'],['zagruzka-extra','paintReport']])test(`${file} does not display no-problems for an incomplete report`,()=>{
 const s=fs.readFileSync(`${__dirname}/../${file}`,'utf8');const a=s.indexOf('function '+name+'(');const b=s.indexOf('\n}',a)+2;
 const body={innerHTML:''},csv={disabled:false};const c=vm.createContext({R:{x:{summary:{items:0,complete:false,warning:'Waiting'},problems:[]}},$:q=>q==='#repBody'?body:csv,esc:String,int:String,I:()=>'',probCards:()=>'',probGroups:x=>x});
 vm.runInContext(s.slice(a,b),c);vm.runInContext(`${name}('x')`,c);assert.equal(csv.disabled,true);assert.ok(body.innerHTML.includes('Waiting'));assert.ok(!body.innerHTML.includes('Проблемных объявлений нет'));assert.ok(!body.innerHTML.includes('Проблемных объявлений в отчёте нет'));
});
test('manual refresh checks a new upload even if a complete report is cached',async()=>{
 const c=setup([upload('a'),page(1,1),upload('b'),page(2,1)]);await c.run();
 const r=await vm.runInContext('fetchAvitoAutoloadReport(env,account,null,{refresh:true})',c);assert.equal(r.summary.reportId,'b');assert.equal(r.items.length,2);
});
test('Disk verification failures are exposed by both feed views without modifying saved stats',()=>{
 const c=setup();c.stat={ads:2,problems:[],diskError:'HTTP 524'};
 const v=vm.runInContext("feedsPublicView({}, {slug:'feed-test',sheetId:'sheet'},stat)",c);
 assert.equal(v.stat.problems.length,1);assert.match(v.stat.problems[0].msg,/Яндекс.Диска/);assert.equal(c.stat.problems.length,0);
});
test('latest failed upload is read from current, including actual v4 stats',async()=>{
 const c=setup([ok({upload_id:'failed-new',status:'error',stats:{count:452,sections:[{slug:'not_publish',count:169}]}}),page(2,1)]);
 const r=await c.run();assert.match(c.called[0],/\/current$/);assert.match(c.called[1],/\/current\/items/);assert.equal(r.summary.reportId,'failed-new');assert.equal(r.summary.totalItems,452);assert.equal(r.summary.sectionStats.sections[0].count,169);
});
test('processing upload never reuses a complete old report as the latest result',async()=>{
 const c=setup([upload('old'),page(1,1),ok({upload_id:'new',status:'processing'})]);await c.run();
 const r=await vm.runInContext('fetchAvitoAutoloadReport(env,account,null,{refresh:true})',c);
 assert.equal(r.summary.reportId,'new');assert.equal(r.summary.complete,false);assert.equal(r.items.length,0);assert.match(r.summary.warning,/обрабатывает/);assert.equal(c.called.length,3);
});
test('missing current endpoint falls back to last_successful with paired item endpoint',async()=>{
 const c=setup([new Response('',{status:404}),upload('last'),page(2,1)]);const r=await c.run();assert.equal(r.summary.complete,true);assert.match(c.called[2],/last_successful\/items/);
});
test('blocked rows never enter XML, while unrelated ready rows remain',()=>{
 const c=setup();c.rows=[[],['id','Category','comment'],['Грузим в xml','Грузим в xml','Не грузим'],[],['waiting','Предложение услуг','Картинки редактируется: 4064'],['broken','Предложение услуг','Не удалось загрузить главную фотографию товара, либо еще идет редактирование фото.'],['no-category','',''],['ready','Предложение услуг','']];
 const r=vm.runInContext('feedsBuildXml(feedsParseTab(rows).ads, x=>x)',c);
 assert.equal(r.count,1);assert.equal(r.skipped,3);assert.match(r.xml,/<id>ready<\/id>/);assert.ok(!r.xml.includes('<id>waiting</id>'));assert.ok(!r.xml.includes('<id>broken</id>'));assert.ok(!r.xml.includes('<id>no-category</id>'));
});
test('row automatically becomes eligible after photo status clears and Category returns',()=>{
 const c=setup();c.rows=[[],['id','Category','comment'],['Грузим в xml','Грузим в xml','Не грузим'],[],['waiting','','Пока редактируются фото, будет не заполнена Категория']];
 assert.equal(vm.runInContext('feedsBuildXml(feedsParseTab(rows).ads, x=>x).count',c),0);
 c.rows[4][1]='Предложение услуг';c.rows[4][2]='';
 assert.equal(vm.runInContext('feedsBuildXml(feedsParseTab(rows).ads, x=>x).count',c),1);
});
test('a failed main image is not replaced by a working second image',()=>{
 const c=setup();c.ads=[{id:'photo-failed',row:5,fields:[{tag:'id',value:'photo-failed'},{tag:'Category',value:'Предложение услуг'},{tag:'Images',value:'https://example.test/bad.jpg | https://example.test/good.jpg'}]}];
 const r=vm.runInContext("feedsBuildXml(ads, src=>src.includes('bad')?null:src)",c);assert.equal(r.count,0);assert.equal(r.skipped,1);assert.ok(r.problems[0].skipped);assert.ok(!r.xml.includes('<Ad>'));
});
test('a blocked last duplicate cannot fall back to the earlier ready row',async()=>{
 const c=setup();c.env.AVITO_KV.put=async(k,v)=>{c.records[k]=v.startsWith('<')?v:JSON.parse(v);};c.feed={slug:'test-feed',tabs:['Ads']};c.rows=[[],['id','Category','comment'],['Грузим в xml','Грузим в xml','Не грузим'],[],['same','Предложение услуг',''],['same','Предложение услуг','Не удалось загрузить главную фотографию товара']];
 vm.runInContext(`feedsReadTabs=async()=>({tabs:{Ads:rows},missing:[],allTabs:['Ads']});feedsValidate=async()=>{};feedsS3=()=>null;`,c);
 const s=await vm.runInContext('feedsBuild(env,feed)',c);assert.equal(s.ads,0);assert.equal(s.skipped,1);assert.ok(!c.records['feedxml:test-feed'].includes('<Ad>'));
});
test('provider Category controls readiness even if the sheet Category is filled',async()=>{
 const c=setup();c.feed={photoReadyXml:'https://storage.yandexcloud.net/server1/avito/clients/test/test.xml'};
 c.ads=[{id:'one',fields:[{tag:'Category',value:'Предложение услуг'},{tag:'Images',value:'https://raw.test/old.jpg'}]}];c.stat={problems:[]};
 c.fetch=async()=>new Response('<Ads><Ad><id>one</id><Category/><comment>Не удалось загрузить главную фотографию товара</comment><Images><Image url="https://prepared.test/new.jpg"/></Images></Ad></Ads>');
 await vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c);assert.equal(c.ads[0].blocked,true);
 assert.ok(c.stat.problems[0].skipped);
 c.ads[0].blocked=false;c.stat.problems=[];
 c.fetch=async()=>new Response('<Ads><Ad><id>one</id><Category>Предложение услуг</Category><Images><Image url="https://prepared.test/new.jpg"/></Images></Ad></Ads>');
 await vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c);assert.equal(c.ads[0].blocked,false);assert.equal(c.ads[0].fields[1].value,'https://prepared.test/new.jpg');
});
test('missing provider IDs stop the build instead of silently shrinking the feed',async()=>{
 const c=setup();c.feed={photoReadyXml:'https://storage.yandexcloud.net/server1/avito/clients/test/test.xml'};c.ads=[{id:'new',fields:[]}];c.stat={problems:[]};c.fetch=async()=>new Response('<Ads></Ads>');
 await assert.rejects(vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c),/не соответствует выбранной таблице/);assert.equal(c.ads[0].blocked,undefined);
});
test('failure to check readiness preserves the previous XML',async()=>{
 const c=setup();c.records['feedxml:test-feed']='<Ads>previous</Ads>';
 c.env.AVITO_KV.put=async(k,v)=>{c.records[k]=v.startsWith('<')?v:JSON.parse(v);};
 c.feed={slug:'test-feed',tabs:['Ads'],photoReadyXml:'https://storage.yandexcloud.net/server1/avito/clients/test/test.xml'};
 c.rows=[[],['id','Category'],['Грузим в xml','Грузим в xml'],[],['one','Предложение услуг']];
 vm.runInContext(`feedsReadTabs=async()=>({tabs:{Ads:rows},missing:[],allTabs:['Ads']});`,c);
 c.fetch=async()=>new Response('',{status:403});
 const stat=await vm.runInContext('feedsBuild(env,feed)',c);assert.match(stat.error,/Сборка остановлена/);assert.match(stat.error,/403/);assert.equal(c.records['feedxml:test-feed'],'<Ads>previous</Ads>');
});
test('readiness source rejects arbitrary hosts and redirects are disallowed',()=>{
 const c=setup();assert.throws(()=>vm.runInContext("feedsPhotoReadyUrl('https://internal.test/feed.xml')",c));assert.throws(()=>vm.runInContext("feedsPhotoReadyUrl('https://storage.yandexcloud.net/other/feed.xml')",c));
});

test('photo readiness uses Worker-supported manual redirects and refuses redirected XML',async()=>{
 const c=setup();c.feed={photoReadyXml:'https://storage.yandexcloud.net/server1/avito/clients/test/test.xml'};c.ads=[{id:'one',fields:[]}];c.stat={problems:[]};
 let calls=0;c.fetch=async(url,opts)=>{calls++;assert.equal(opts.redirect,'manual');return new Response('',{status:302,headers:{Location:'https://other.test/feed.xml'}});};
 await assert.rejects(vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c),/перенаправление/);assert.equal(calls,1);
 c.fetch=async(url,opts)=>{assert.equal(opts.redirect,'manual');return new Response('<Ads><Ad><id>one</id><Category>Услуги</Category><Images><Image url="https://prepared.test/one.jpg"/></Images></Ad></Ads>');};
 await vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c);assert.equal(c.ads[0].blocked,undefined);
});
for (const [file,name] of [['avito-bids','renderReport'],['zagruzka-extra','paintReport']]) {
 test(`${file} shows publication totals only for complete reports and uses listing messages for reasons`,()=>{
  const html=fs.readFileSync(`${__dirname}/../${file}`,'utf8');
  const start=html.indexOf(`function ${name}(slug) {`),end=html.indexOf('\n}',start)+2;
  const body={},button={};
  const summary={reportId:1,totalItems:351,items:0,status:'processing',sectionStats:{sections:[
   {slug:'not_publish',count:212,title:'Не опубликовано',sections:[{slug:'date_in_future',count:212,title:'Не наступила дата'}]},
  ]}};
  const result={summary,problems:[]};
  const c=vm.createContext({R:{test:result},
   $:id=>id==='#repCsv'?button:body,int:String,esc:String,I:()=>'',httpUrl:()=>'',probCards:groups=>groups.map(x=>x.msg).join(' '),probGroups:x=>x});
  vm.runInContext(html.slice(start,end),c);vm.runInContext(`${name}('test')`,c);
  assert.match(body.innerHTML,/351 объявлений/);
  assert.doesNotMatch(body.innerHTML,/Не опубликовано|Не наступила дата/);
  Object.assign(summary,{status:'success_warning',complete:true});
  result.problems.push({section:'Не наступила дата',messages:[
   {type:'info',text:'Не наступила дата'}, {type:'error',text:'Закончились размещения в категории'},
  ]});
  vm.runInContext(`${name}('test')`,c);
  assert.match(body.innerHTML,/Не опубликовано/);
  assert.match(body.innerHTML,/Закончились размещения в категории/);
  assert.doesNotMatch(body.innerHTML,/Не наступила дата/);
 });
}
test('mismatched provider IDs preserve the existing XML and never upload a shortened file',async()=>{
 const c=setup();c.records['feedxml:guard']='<Ads><Ad><id>one</id><Category>Услуги</Category></Ad><Ad><id>two</id><Category>Услуги</Category></Ad></Ads>';
 const old=c.records['feedxml:guard'];c.env.AVITO_KV.put=async(k,v)=>{c.records[k]=k.startsWith('feedxml:')?v:JSON.parse(v);};
 c.feed={slug:'guard',tabs:['Ads'],photoReadyXml:'https://storage.yandexcloud.net/server1/avito/clients/test/test.xml'};
 c.rows=[[],['id','Category'],['Грузим в xml','Грузим в xml'],[],['one','Услуги'],['two','Услуги']];
 vm.runInContext(`feedsReadTabs=async()=>({tabs:{Ads:rows},missing:[],allTabs:['Ads']});feedsS3Put=async()=>{throw Error('must not publish')};`,c);
 c.fetch=async()=>new Response('<Ads><Ad><id>one</id><Category>Услуги</Category><Images><Image url="https://ready.test/one.jpg"/></Images></Ad></Ads>');
 const stat=await vm.runInContext('feedsBuild(env,feed)',c);
 assert.match(stat.error,/не соответствует/);assert.equal(c.records['feedxml:guard'],old);assert.equal(c.records['feedxml:guard:previous'],undefined);
});
test('photo processing cannot remove an existing listing from a published feed',async()=>{
 const c=setup();const old='<Ads><Ad><id>one</id><Category>Услуги</Category></Ad></Ads>';c.records['feedxml:guard']=old;
 c.env.AVITO_KV.put=async(k,v)=>{c.records[k]=k.startsWith('feedxml:')?v:JSON.parse(v);};
 c.feed={slug:'guard',tabs:['Ads']};c.rows=[[],['id','Category','Фото'],['Грузим в xml','Грузим в xml','Не грузим'],[],['one','Услуги','Картинки редактируются']];
 vm.runInContext(`feedsReadTabs=async()=>({tabs:{Ads:rows},missing:[],allTabs:['Ads']});`,c);
 const stat=await vm.runInContext('feedsBuild(env,feed)',c);assert.match(stat.error,/ранее выгруженных/);assert.equal(c.records['feedxml:guard'],old);
});
test('explicitly disabled rows may be removed and the previous XML is saved',async()=>{
 const c=setup();const old='<Ads><Ad><id>one</id><Category>Услуги</Category></Ad></Ads>';c.records['feedxml:guard']=old;
 c.env.AVITO_KV.put=async(k,v)=>{c.records[k]=k.startsWith('feedxml:')?v:JSON.parse(v);};
 c.feed={slug:'guard',tabs:['Ads']};c.rows=[[],['id','Category','Товар доступен?'],['Грузим в xml','Грузим в xml','Не грузим'],[],['one','Услуги','Нет']];
 vm.runInContext(`feedsReadTabs=async()=>({tabs:{Ads:rows},missing:[],allTabs:['Ads']});feedsValidate=async()=>{};`,c);
 const stat=await vm.runInContext('feedsBuild(env,feed)',c);assert.equal(stat.error,undefined);assert.equal(stat.ads,0);assert.equal(c.records['feedxml:guard:previous'],old);assert.ok(!c.records['feedxml:guard'].includes('<Ad>'));
});
test('an imported historical BananLab URL never enables external readiness implicitly',async()=>{
 const c=setup();c.feed={bananlabXml:'https://storage.yandexcloud.net/server1/avito/clients/old/old.xml'};c.ads=[{id:'new',fields:[]}];c.stat={problems:[]};
 c.fetch=async()=>{throw Error('external service must not be called')};
 await vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c);assert.equal(c.ads[0].blocked,undefined);assert.equal(c.stat.photoReadiness,undefined);
 c.feed.photoReadyXml='';await vm.runInContext('feedsApplyPhotoReadiness(feed,ads,stat)',c);
});

test('empty photo cells keep previously published photos, including recovery from the backup', async () => {
 const c = setup();
 c.records['feedxml:guard'] = '<Ads><Ad><id>current</id><Images><Image url="https://images.test/current.jpg?a=1&amp;b=2"/></Images></Ad><Ad><id>recover</id></Ad><Ad><id>clear</id><Images><Image url="https://images.test/clear.jpg"/></Images></Ad></Ads>';
 c.records['feedxml:guard:previous'] = '<Ads><Ad><id>recover</id><Images><Image url="https://images.test/recover.jpg"/></Images></Ad><Ad><id>new</id><Images><Image url="https://images.test/stale.jpg"/></Images></Ad></Ads>';
 c.env.AVITO_KV.put = async (key, value) => {
   c.records[key] = key.startsWith('feedxml:') ? value : JSON.parse(value);
 };
 c.feed = { slug: 'guard', tabs: ['Ads'] };
 c.rows = [
   [], ['id', 'Category', 'Images'], ['Грузим в xml', 'Грузим в xml', 'Грузим в xml'], [],
   ['current', 'Услуги', ''], ['recover', 'Услуги', ''], ['clear', 'Услуги', '-'], ['new', 'Услуги', ''],
 ];
 vm.runInContext("feedsReadTabs = async () => ({ tabs: { Ads: rows }, missing: [], allTabs: ['Ads'] }); feedsValidate = async () => {};", c);
 c.fetch = async () => { throw new Error('must not fetch the historical provider'); };
 const stat = await vm.runInContext('feedsBuild(env, feed)', c);
 const xml = c.records['feedxml:guard'];
 assert.equal(stat.ads, 4);
 assert.match(xml, /current\.jpg\?a=1&amp;b=2/);
 assert.match(xml, /recover\.jpg/);
 assert.doesNotMatch(xml, /clear\.jpg|stale\.jpg/);
 assert.ok(stat.problems.some(({msg}) => /Сохранены ранее опубликованные фото для 2 объявлений/.test(msg)));
});

test('feed panels show a completed downloadable report while the next upload is processing', async () => {
 const current = () => ok({upload_id:'current',status:'processing'});
 const c = setup([current(), upload('previous'), page(3,1), upload('previous'),
  current(), upload('previous'), upload('current'), page(2,1), upload('current')]);
 const panel = (refresh = false) => vm.runInContext(
  `fetchAvitoAutoloadReport(env,account,null,{showCompletedWhileProcessing:true,refresh:${refresh}})`, c);
 const ready = await panel();
 assert.equal(ready.summary.reportId, 'previous');
 assert.equal(ready.summary.processingReportId, 'current');
 assert.equal(ready.summary.complete, true);
 assert.equal(ready.summary.warning, null);
 assert.equal(ready.items.length, 3);
 assert.match(c.called[2], /last_successful\/items\?perPage=100/);
 assert.equal((await panel()).summary.retryAt, ready.summary.retryAt);
 assert.equal(c.called.length, 4);
 assert.equal((await panel(true)).summary.reportId, 'previous');
 assert.equal(c.called.length, 6);
 const next = await panel(true);
 assert.equal(next.summary.reportId, 'current');
 assert.equal(next.summary.processingReportId, null);
 assert.equal(next.items.length, 2);
 assert.match(c.called[7], /current\/items\?perPage=100/);
});

test('feed panels discard a completed-report page if the selected upload changed during the request', async () => {
 const c = setup([ok({upload_id:'current',status:'processing'}), upload('first'), page(3,1), upload('second')]);
 const r = await vm.runInContext('fetchAvitoAutoloadReport(env,account,null,{showCompletedWhileProcessing:true})', c);
 assert.equal(r.summary.complete, false);
 assert.equal(r.items.length, 0);
 assert.match(r.summary.warning, /завершило следующую загрузку/);
});

for (const [file, render] of [['avito-bids','renderReport'],['zagruzka-extra','paintReport']]) {
 test(`${file} identifies the completed report and enables downloading its errors`, () => {
  const code = fs.readFileSync(`${__dirname}/../${file}`, 'utf8');
  const start = code.indexOf('function ' + render + '(');
  const body = {innerHTML:''};
  const csv = {disabled:true};
  const c = vm.createContext({
   R:{x:{summary:{reportId:'old-42',processingReportId:'new-43',complete:true,items:1},problems:[{messages:[]}]}},
   $:q=>q==='#repBody'?body:csv, esc:String, int:String, I:()=>'', httpUrl:()=>'', probCards:()=>'', probGroups:x=>x,
  });
  vm.runInContext(code.slice(start,code.indexOf('\n}',start)+2),c);
  vm.runInContext(`${render}('x')`,c);
  assert.equal(csv.disabled,false);
  assert.match(body.innerHTML,/загрузку №new-43/);
  assert.match(body.innerHTML,/Отчёт old-42/);
  c.R.x.summary.complete = false;
  vm.runInContext(`${render}('x')`,c);
  assert.equal(csv.disabled,false);
  assert.equal(csv.textContent,'Скачать загруженные ошибки');
  c.R.x.problems = [];
  vm.runInContext(`${render}('x')`,c);
  assert.equal(csv.disabled,true);
 });
}

test('feed panels switch to pages keyed by report ID when Avito repeats an item', async () => {
 const c = setup([upload('indexed'), page(2,2), upload('indexed'),
  upload('indexed'), page(1,2), upload('indexed'),
  upload('indexed'), ok({report_id:'other',items:[{ad_id:'wrong'}]}),
  upload('indexed'), ok({report_id:'indexed',items:[{ad_id:'right'}],meta:{total:1,pages:1}})]);
 const panel = () => vm.runInContext('fetchAvitoAutoloadReport(env,account,null,{showCompletedWhileProcessing:true})', c);
 assert.equal((await panel()).items.length,2);
 const repeated = await panel();
 assert.equal(repeated.items.length,0);
 assert.equal(repeated.summary.complete,false);
 assert.match(repeated.summary.warning,/по номеру отчёта/);
 const wrong = await panel();
 assert.equal(wrong.items.length,0);
 assert.match(wrong.summary.warning,/другого отчёта/);
 const exact = await panel();
 assert.equal(exact.items[0].adId,'right');
 assert.equal(exact.summary.complete,true);
 assert.match(c.called[9], /v2\/reports\/indexed\/items.*page=0/);
});

test('table summaries cache report timestamps without requesting or replacing detail pages', async () => {
 const latest = ok({ upload_id: 'new', status: 'processing', started_at: '2026-12-10T12:50:00Z' });
 const completed = ok({ upload_id: 'done', status: 'success_warning', started_at: '2026-12-10T12:00:00Z',
  finished_at: '2026-12-10T12:04:00Z', stats: { count: 10, sections: [{ slug: 'error', count: 2 }] } });
 const c = setup([latest, completed]);
 c.records['autoload-report:panel-v2:one'] = { id: 'existing', items: [{ adId: 'original' }] };
 const readSummary = () => vm.runInContext('fetchAvitoAutoloadReport(env,account,null,{summaryOnly:true,showCompletedWhileProcessing:true})', c);
 const { summary } = await readSummary();
 assert.equal(summary.reportId, 'done');
 assert.equal(summary.processingReportId, 'new');
 assert.equal(summary.finishedAt, '2026-12-10T12:04:00Z');
 assert.equal(summary.sectionStats.sections[0].count, 2);
 assert.equal((await readSummary()).summary.finishedAt, summary.finishedAt);
 assert.deepEqual(c.called, ['/autoload/v4/uploads/current', '/autoload/v4/uploads/last_successful']);
 assert.equal(c.records['autoload-report:panel-v2:one'].items[0].adId, 'original');
});
