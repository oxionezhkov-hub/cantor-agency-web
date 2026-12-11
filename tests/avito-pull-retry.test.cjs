const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(`${__dirname}/../_worker.js`, 'utf8');
const date = '2026-12-04';
const pullKey = `avitoPull:${date}`;
const finishedAt = Date.parse('2026-12-07T08:15:32Z');
const minute = 60000;
const limited = { linked: true, views: 7, contacts: 0, spend: null, errors: ['Статистика v2: avito_429 /stats/v2/accounts/1/items: '] };
const complete = { linked: true, views: 20, contacts: 3, spend: 500, errors: [] };

function setup() {
  const records = {
    [pullKey]: { date, status: 'done', startedAt: new Date(finishedAt).toISOString(),
      finishedAt: new Date(finishedAt).toISOString(), pending: [], results: { limited, complete } },
    'project:limited': { id: 'limited', avitoAccountId: 'one', avitoProfileUrl: 'https://www.avito.ru/profile' },
    'project:complete': { id: 'complete', avitoAccountId: 'two' },
    'account:one': { id: 'one' },
    'account:two': { id: 'two' },
  };
  const kv = {
    get: async (key) => structuredClone(records[key] ?? null),
    put: async (key, value) => { records[key] = JSON.parse(value); },
    list: async ({ prefix }) => ({ keys: Object.keys(records).filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
  let now = finishedAt;
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const calls = [];
  const context = vm.createContext({ Date: MockDate, console, env: { AGENCY_DASHBOARD_KV: kv, AVITO_KV: kv }, date, pullKey, kv, calls, next: {}, Request, Response, URL, Headers });
  vm.runInContext(source.replace('export default {', 'globalThis.worker = {'), context);
  vm.runInContext(`fetchAvitoDaySummary = async (env, account, date) => { calls.push([account.id, date]); return next; };`, context);
  const run = (code) => vm.runInContext(code, context);
  return { records, context, calls, run, advance: (elapsed) => { now += elapsed; } };
}

test('an old completed pull retries only the rate-limited cabinet after the cooldown', async () => {
  const s = setup();
  const view = await s.run('kv.get(pullKey).then(pull => atAvitoDay(env, pull))');
  assert.equal(view.retryAt, finishedAt + 2 * minute);
  const forced = await s.run('startAvitoPull(env, date, true)');
  assert.equal(forced.status, 'done');
  await s.run('processAvitoPull(env, date)');
  assert.deepEqual(s.calls, []);

  s.advance(2 * minute);
  s.context.next = { spend: 284, errors: [] };
  await s.run('processAvitoPull(env, date)');
  assert.deepEqual(s.calls.map(([id, day]) => `${id}:${day}`), [`one:${date}`]);
  assert.equal(s.records[pullKey].results.limited.spend, 284);
  assert.equal(s.records[pullKey].results.limited.views, 7);
  assert.deepEqual(s.records[pullKey].results.complete, complete);
  assert.equal(s.records[pullKey].status, 'done');
  assert.equal((await s.run('kv.get(pullKey).then(pull => atAvitoDay(env, pull))')).retryAt, null);
});

test('the cron retries 429 with increasing delays and stops after three attempts', async () => {
  const s = setup();
  s.run('mskYesterday = () => date');
  s.context.next = { errors: limited.errors, spend: null };
  for (const [index, delay] of [2, 10, 30].entries()) {
    s.advance(delay * minute - 1);
    await s.run('avitoPullCron(env)');
    assert.equal(s.calls.length, index);
    s.advance(1);
    await s.run('avitoPullCron(env)');
    assert.equal(s.calls.length, index + 1);
    assert.equal(s.records[pullKey].results.limited.views, 7);
  }
  s.advance(60 * minute);
  await s.run('avitoPullCron(env)');
  assert.equal(s.calls.length, 3);
});

test('automatic retries skip disabled cabinets and failures other than a stats 429', async () => {
  const s = setup();
  s.records['project:limited'].avitoPullOff = true;
  s.records[pullKey].results.complete = { ...complete, spend: null, errors: ['Статистика v2: avito_403'] };
  s.advance(10 * minute);
  await s.run('processAvitoPull(env, date)');
  assert.equal(s.calls.length, 0);
  assert.equal(s.records[pullKey].results.complete.errors[0], 'Статистика v2: avito_403');
  assert.equal(s.records[pullKey].results.limited.linked, false);
});

test('cached Avito links follow the linked cabinet and a distinct custom link is preserved', async () => {
  const s = setup();
  const old = 'https://www.avito.ru/user/old/profile';
  const official = 'https://www.avito.ru/user/new/profile';
  const custom = 'https://www.avito.ru/brands/custom';
  Object.assign(s.records['project:limited'], { profileUrl: old, avitoProfileUrl: old });
  Object.assign(s.records['project:complete'], { profileUrl: custom, avitoProfileUrl: old });
  s.context.official = official;
  s.run(`avitoGetToken = async () => 'token'; fetchAvitoSelf = async () => ({ profile_url: official })`);
  for (const id of ['limited', 'complete']) {
    assert.equal(await s.run(`kv.get('project:${id}', 'json').then(async p =>
      refreshProjectAvitoProfile(env, p, await kv.get('account:' + p.avitoAccountId, 'json')))`), true);
  }
  assert.equal(s.records['project:limited'].profileUrl, official);
  assert.equal(s.records['project:complete'].profileUrl, custom);
  assert.equal(s.records['project:complete'].avitoProfileUrl, official);
  s.context.official = old;
  assert.equal(await s.run(`kv.get('project:limited').then(p =>
    refreshProjectAvitoProfile(env, p, { id: 'one' }))`), false);
  assert.equal(s.records['project:limited'].profileUrl, official);
});
