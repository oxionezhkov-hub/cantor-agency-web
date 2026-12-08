const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(`${__dirname}/../_worker.js`, 'utf8');
const day = '2026-12-07';
const previous = '2026-12-06';
const pulledAt = '2026-12-08T04:10:59.436Z';
const metricKey = (id, date) => `dailyMetrics:${id}:${date}`;
const fromAvito = (contacts) => ({ linked: true, spend: 500, views: 10, contacts, sources: { contacts: 'stats_v2' } });

function setup() {
  const records = {
    [`avitoPull:${day}`]: { date: day, status: 'done', finishedAt: pulledAt, results: {
      zero: fromAvito(0), positive: fromAvito(1), conflict: fromAvito(0),
      legacyFallback: { ...fromAvito(0), sources: { contacts: 'stats_v1' } },
    } },
  };
  const ids = ['zero', 'positive', 'missing', 'conflict', 'legacyFallback'];
  for (const [index, id] of ids.entries()) {
    records[`project:${id}`] = { id, name: id };
    records[metricKey(id, previous)] = { projectId: id, date: previous, budget: 200, contacts: 1, views: 10 };
    records[`bot:topic:work:${index + 10}`] = { projectId: id };
  }
  records[metricKey('conflict', day)] = { projectId: 'conflict', date: day, budget: 500, contacts: 2, views: 10, updatedAt: '2026-12-08T06:42:00Z' };
  const kv = {
    async get(key) { return structuredClone(records[key] ?? null); },
    async list({ prefix }) { return { keys: Object.keys(records).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
    async put(key, value) { records[key] = JSON.parse(value); },
  };
  const sends = [];
  const ctx = vm.createContext({ env: { AGENCY_DASHBOARD_KV: kv }, day, previous, sends, TextEncoder, console });
  vm.runInContext(source.replace('export default {', 'globalThis.worker = {'), ctx);
  vm.runInContext(`mskYesterday = () => day;
    botMsk = () => ({ dow: 2 });
    atLoadOwners = async () => ({});
    botSend = async (_env, chat, text, options) => sends.push({ chat, text, thread: options?.message_thread_id });`, ctx);
  return { records, sends, ctx, run: (code) => vm.runInContext(code, ctx) };
}

test('the report uses the finished Avito pull when the just-saved analytics rows are not visible', async () => {
  const s = setup();
  const report = await s.run('buildDailyReportData(env.AGENCY_DASHBOARD_KV, day, day)');
  const rows = Object.fromEntries(report.clients.map((c) => [c.projectId, c]));
  assert.equal(rows.zero.period.contacts, 0);
  assert.equal(rows.zero.period.contactsComplete, true);
  assert.equal(rows.positive.period.contacts, 1);
  assert.equal(rows.positive.period.budget, 500);
  assert.equal(rows.conflict.period.contacts, 2);
  assert.equal(rows.conflict.period.contactsComplete, false);
  assert.equal(rows.legacyFallback.period.contactsComplete, false);
  assert.equal(rows.missing.period.contactsComplete, false);
  assert.equal(rows.missing.period.budget, null);
  assert.match(rows.zero.draftObservation, /Контактов за период отчёта: 0/);
  assert.match(rows.missing.draftObservation, /данные неполные/);

  s.ctx.report = report;
  const doc = Buffer.from(s.run(`buildDailyReportDocx(report, {zero: 'Неверный комментарий ИИ: 12 контактов'})`)).toString();
  assert.match(doc, /Контактов: нет подтверждённых данных/);
  assert.doesNotMatch(doc, /Неверный комментарий ИИ/);
});

test('a contact alert goes only to the project with a confirmed zero and is not repeated', async () => {
  const s = setup();
  s.ctx.report = await s.run('buildDailyReportData(env.AGENCY_DASHBOARD_KV, day, day)');
  for (const id of ['one', 'two']) {
    s.ctx.job = { id, report: s.ctx.report, dateFrom: day, dateTo: day };
    await s.run(`reportNoContactsAlert(env, job, {id:'work'}, {users:[]})`);
  }
  assert.deepEqual(s.sends.map(({ thread }) => thread), [10]);
  assert.match(s.sends[0].text, /Нет контактов.*zero/);
  assert.deepEqual(s.records[`bot:nocontacts:${day}:${day}`], ['zero']);
});

test('an unfinished range or contacts received after creating the report suppresses the alert', async () => {
  const s = setup();
  s.records[metricKey('zero', previous)].contacts = 0;
  const report = await s.run('buildDailyReportData(env.AGENCY_DASHBOARD_KV, previous, day)');
  assert.equal(report.clients.find((c) => c.projectId === 'zero').period.contactsComplete, false);

  s.ctx.report = await s.run('buildDailyReportData(env.AGENCY_DASHBOARD_KV, day, day)');
  s.records[metricKey('zero', day)] = { projectId: 'zero', date: day, contacts: 1, updatedAt: '2026-12-08T06:42:00Z' };
  await s.run(`reportNoContactsAlert(env, {id:'one', report, dateFrom:day, dateTo:day}, {id:'work'}, {users:[]})`);
  assert.equal(s.sends.length, 0);
});
