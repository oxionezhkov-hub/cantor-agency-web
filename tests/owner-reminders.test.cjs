const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const worker = fs.readFileSync(`${__dirname}/../_worker.js`, 'utf8')
  .replace('export default {', 'globalThis.worker = {');

test('scheduled owner notifications omit both daily digests and inactive clients', async () => {
  const sent = [];
  const projects = [
    { id: 'active', name: 'Active client', status: 'active' },
    { id: 'inactive', name: 'Inactive flag', status: 'active', inactive: true },
    { id: 'legacy', name: 'Legacy inactive', status: 'inactive' },
    { id: 'reported', name: 'Already reported', status: 'active' },
  ];
  const chats = [
    ...projects.map(p => ({ id: p.id, title: p.name, projectId: p.id, kind: 'client' })),
    { id: 'unlinked', title: 'Unlinked chat', kind: 'client' },
    { id: 'work', title: 'Work chat', projectId: 'active', kind: 'work' },
  ];
  const records = {
    'bot:report:reported:2026-12-23': '1',
    'dailyMetrics:reported:2026-12-22': { budget: 0, contacts: 0 },
  };
  const kv = { get: async key => records[key] ?? null, list: async () => ({ keys: [] }) };
  const context = vm.createContext({ sent, projects, chats, env: { AGENCY_DASHBOARD_KV: kv }, console });
  vm.runInContext(worker, context);
  vm.runInContext(`
    botProjects = async () => projects;
    listByPrefix = async () => chats;
    botAllTasks = async () => [];
    atGetTeam = async () => ({ users: [] });
    botQuestionsCron = botCheckHandoffs = atRunChecks = async () => {};
    botOnce = async () => true;
    botNotifyOwner = async (env, text) => sent.push(text);
    botIsWorkday = () => true;
  `, context);
  await vm.runInContext("botRunChecks(env, Date.parse('2026-12-23T07:10:00Z'))", context);
  assert.deepEqual(sent, []);
  await vm.runInContext("botRunChecks(env, Date.parse('2026-12-23T08:10:00Z'))", context);
  await vm.runInContext("botRunChecks(env, Date.parse('2026-12-23T10:10:00Z'))", context);
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Не внесены в дашборд: Active client$/);
  assert.match(sent[1], /Отчёт до 13:00 не отправлен:<\/b> Active client$/);
});

test('holiday pause stops scheduled notifications and keeps direct replies available', async () => {
  class HolidayClock extends Date {
    static now() { return Date.parse('2027-01-02T09:00:00+03:00'); }
  }
  const sent = [];
  const context = vm.createContext({ Date: HolidayClock, sent });
  vm.runInContext(worker, context);
  vm.runInContext(`
    atPersonalizeExtra = async (env, chatId, extra) => extra;
    botApi = async (env, method, message) => { sent.push(message.text); return { ok: true }; };
  `, context);
  await vm.runInContext(`
    botRunChecks({}, Date.now());
  `, context);
  await vm.runInContext(`
    (async () => {
      await botSend({}, 1, 'notification');
      await botReply({}, 1, 'direct reply');
    })();
  `, context);
  assert.deepEqual(sent, ['direct reply']);
  assert.equal(vm.runInContext("botNotificationsPaused(Date.parse('2027-01-03T23:59:59+03:00'))", context), true);
  assert.equal(vm.runInContext("botNotificationsPaused(Date.parse('2027-01-04T00:00:00+03:00'))", context), false);
});
