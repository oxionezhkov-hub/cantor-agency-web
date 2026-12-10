const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../_worker.js'), 'utf8');
function fixture() {
  const values = new Map(), metadata = new Map();
  const projects = [{ id: 'alpha', name: 'Соколова', ownerId: 'one', avitoAccountId: 'acc' }, { id: 'beta', name: 'Петрова', ownerId: 'two' }];
  const kv = {
    async get(k) { return Array.isArray(k) ? new Map(k.map(x => [x, values.get(x) || null])) : values.get(k) || null; },
    async put(k,v,o) { values.set(k, JSON.parse(v)); metadata.set(k, o.metadata); },
    async list({ prefix }) { return { keys: [...values.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name, metadata: metadata.get(name) })), list_complete: true }; },
  };
  values.set('dailyMetrics:alpha:2026-12-07', { projectId:'alpha', date:'2026-12-07', views:10, contacts:2, budget:350 });
  values.set('dailyMetrics:alpha:2026-12-06', { projectId:'alpha', date:'2026-12-06', views:20, contacts:0, budget:100 });
  const ctx = vm.createContext({ TextEncoder, crypto: require('node:crypto').webcrypto, Response, projects, console });
  vm.runInContext(source.replace('export default {','globalThis.worker = {'), ctx);
  vm.runInContext(`
    atLoadProjects = async () => projects;
    mskYesterday = () => '2026-12-08';
    avitoGetToken = async () => 'fixture';
    fetchAllAvitoItems = async () => [{ id:1, title:'Математика' }, { id:2, title:'Физика' }];
    fetchAvitoDailyStats = async () => ({ 1:[{ date:'2026-12-07',uniqContacts:1,uniqViews:4 }] });
    avitoJson = async (_t, url) => url.includes('/messages?') ? {messages:[
      {author_id:2,created:1796641200,type:'text'}, {author_id:1,created:1796641500,type:'text'}
    ]} : {chats:[{id:'one',updated:1796641500}]};
  `, ctx);
  const env = { AGENCY_DASHBOARD_KV: kv, AVITO_KV:{ get:async () => ({ userId:1 }) } };
  const exec = vm.runInContext('trackerReportsApi',ctx);
  const call = (action,body,me={role:'owner',id:'oleg'}) => exec(env,me,action,body);
  const request = kind => ({kind,from:'2026-12-07',to:'2026-12-07',projectId:'alpha',id:'8000000000000-'+crypto.randomUUID()});
  return {call,request,projects};
}
test('four templates are saved as snapshots, survive re-entry, export DOCX and distinguish unobserved values', async () => {
  const {call,request} = fixture();
  for (const kind of ['dialogs','portfolio','listings','promotion']) {
    const body = request(kind);
    const res = await call('reports-create',body);
    assert.equal(res.status,200);
    const report = await res.json();
    assert.equal(report.meta.kind,kind);
    const text = JSON.stringify(report.sections);
    if (kind === 'dialogs') assert.match(text,/5 мин/);
    if (kind === 'listings') { assert.match(text,/Дали контакты · 1/); assert.match(text,/Неполная статистика · 1/); }
    if (kind === 'promotion') assert.match(text,/нет полных данных → 2/);
    if (kind === 'portfolio') assert.match(text,/Отличные · 1/);
    assert.deepEqual(await (await call('reports-open',{id:body.id})).json(),report);
    const file = Buffer.from(await (await call('reports-docx',{id:body.id})).arrayBuffer());
    assert.match(file.toString('utf8'),/word\/document.xml/);
    assert.ok(file.includes(Buffer.from(report.meta.title)));
  }
  assert.equal((await (await call('reports-list',{})).json()).reports.length,4);
});
test('reassignment removes history and file access, and scope cannot be overridden by client', async () => {
  const {call,request,projects} = fixture(), me={role:'specialist',id:'one'};
  const body=request('portfolio');
  assert.equal((await call('reports-create',body,me)).status,200);
  assert.equal((await call('reports-create',{...request('promotion'),projectId:'beta'},me)).status,403);
  assert.equal((await call('reports-open',{id:body.id},{role:'owner',id:'someoneElse'})).status,404);
  projects[0].ownerId='two';
  assert.equal((await (await call('reports-list',{},me)).json()).reports.length,0);
  assert.equal((await call('reports-docx',{id:body.id},me)).status,403);
  assert.equal((await call('reports-open',{id:body.id},me)).status,403);
});
module.exports = { fixture };
