const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function harness() {
  const values = new Map();
  const kv = {
    get: async (key, type) => {
      const read = k => values.has(k) ? (type === 'json' ? JSON.parse(values.get(k)) : values.get(k)) : null;
      return Array.isArray(key) ? new Map(key.map(k => [k,read(k)])) : read(key);
    },
    put: async (k, v) => { values.set(k, v); }, delete: async k => { values.delete(k); },
    list: async ({ prefix }) => ({ keys: [...values.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }),
  };
  const ctx = vm.createContext({ Request, Response, URL, Headers, console });
  vm.runInContext(readFileSync(__dirname + '/../_worker.js', 'utf8').replace('export default {', 'globalThis.worker = {'), ctx);
  const chat = { id: '12345', name: 'Тест', username: 'test_client', chatType: 'private' };
  const now = Date.now();
  const sale = [{ at: now - 100, text: 'Продвижение на Авито', direction: 'out' }, { at: now, text: 'Сколько стоит ваша работа?', direction: 'in' }];
  async function decision(value) {
    const url = new URL('https://example.test/api/salescrm/candidates/12345/decision');
    return ctx.salesCrmCandidateReview(new Request(url, { method: 'POST', body: JSON.stringify(value) }), kv, url);
  }
  return { ctx, kv, values, chat, sale, decision };
}

test('retains a bounded commercial exchange without incidental personal messages or raw history', async () => {
  const { ctx, kv, values, chat, sale } = harness();
  const unrelated = { text: 'Как бабушка?', direction: 'in', at: Date.now() };
  assert.equal((await ctx.salesCrmQueueCandidate(kv, chat, [unrelated])).queued, false);
  assert.equal((await ctx.salesCrmQueueCandidate(kv, { ...chat, chatType: 'group' }, sale)).queued, false);
  assert.equal((await ctx.salesCrmQueueCandidate(kv, chat, [...sale, unrelated])).queued, true);
  assert.equal(values.size, 1);
  const record = JSON.parse([...values.values()][0]);
  assert.equal(record.evidence.length, 2);
  assert.ok(!JSON.stringify(record).includes(unrelated.text));
  assert.equal((await ctx.salesCrmQueueCandidate(kv, { ...chat, id: '786' }, [sale[0], { ...sale[1], at: sale[0].at + 90 * 86400000 }])).queued, false);
});

test('accept retries result in one CRM row; linked chats do not reappear', async () => {
  const { ctx, kv, values, chat, sale, decision } = harness();
  await ctx.salesCrmQueueCandidate(kv, chat, sale);
  const one = await (await decision({ decision: 'accept' })).json();
  const two = await (await decision({ decision: 'accept' })).json();
  assert.equal(one.status, 'accepted'); assert.equal(one.clientId, two.clientId);
  assert.equal([...values.keys()].filter(key => key.startsWith('salescrm:client:')).length, 1);
  assert.equal((await ctx.salesCrmQueueCandidate(kv, chat, sale)).queued, false);
});

test('rechecks CRM, handles ambiguous matches explicitly, and excludes rejected chats on later imports', async () => {
  const { ctx, kv, chat, sale, decision } = harness();
  await ctx.salesCrmQueueCandidate(kv, chat, sale);
  for (const id of ['one', 'two']) await kv.put('salescrm:client:' + id, JSON.stringify({ id, name: id, telegram: '@test_client' }));
  assert.equal((await (await decision({ decision: 'accept' })).json()).status, 'choose_client');
  assert.equal((await (await decision({ decision: 'accept', clientId: 'two' })).json()).clientId, 'two');
  const h = harness();
  await h.ctx.salesCrmQueueCandidate(h.kv, chat, sale);
  assert.equal((await h.decision({ decision: 'dismiss' })).status, 200);
  assert.equal((await h.decision({ decision: 'dismiss' })).status, 200);
  assert.equal((await h.decision({ decision: 'accept' })).status, 409);
  assert.equal((await h.ctx.salesCrmQueueCandidate(h.kv, chat, sale)).dismissed, true);
  assert.equal(h.values.size, 1);
});

test('trusted classifier suggestions require review before entering team CRM', async () => {
  const { ctx, kv, values, chat, sale } = harness();
  const req = new Request('https://example.test/api/salescrm/tg/sync', { method: 'POST', headers: { 'x-sync-secret': 'test' },
    body: JSON.stringify({ chat, create: true, reason: 'Обсуждалась услуга продвижения', lastMessage: sale[1] }) });
  const result = await (await ctx.handleSalesCrmTgSync(req, { SALESCRM_SYNC_SECRET: 'test' }, kv)).json();
  assert.equal(result.queued, true);
  assert.equal(result.client, null);
  assert.ok(![...values.keys()].some(k => k.startsWith('salescrm:client:')));
});
