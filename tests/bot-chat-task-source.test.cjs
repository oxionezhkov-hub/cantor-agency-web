const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const worker = readFileSync(__dirname + '/../_worker.js', 'utf8');
const page = readFileSync(__dirname + '/../avito-tasks', 'utf8');
const when = Date.parse('2026-12-08T06:35:42Z');

function setup({ forum = false } = {}) {
  const saved = {};
  const sent = [];
  const kv = {
    get: async (key) => structuredClone(saved[key] ?? null),
    put: async (key, value) => { saved[key] = JSON.parse(value); },
  };
  const team = { users: [
    { id: 'manager', name: 'Менеджер Cantor', role: 'manager', active: true },
    { id: 'ekaterina', name: 'Екатерина', role: 'specialist', active: true, tgId: 55 },
  ] };
  const ctx = {
    chatRec: { id: forum ? '-1001234567890' : '-12345678', title: forum ? 'Авито' : 'Авито — Марина Чакова', isForum: forum, kind: forum ? 'work' : 'client' },
    topic: { name: forum ? 'Марина Чакова' : 'Авито — Марина Чакова', projectId: 'marina' },
    threadId: forum ? 17 : 0,
    projectsById: { marina: { name: 'Марина Чакова' } },
    openTasks: [], recentClosed: [], team,
  };
  const c = vm.createContext({ crypto: webcrypto, env: { AGENCY_DASHBOARD_KV: kv }, ctx, sent, console });
  vm.runInContext(worker.replace('export default {', 'globalThis.worker = {'), c);
  vm.runInContext("atTouch = async () => {}; botClientOwners = async () => ({marina:'ekaterina'}); botSend = async (_env, chat, text, extra) => sent.push({chat, text, extra});", c);
  async function apply(text, events, isTeam = true) {
    ctx.fresh = [{ id: 501, t: when, from: isTeam ? 'Менеджер Cantor' : 'Дина Кирсанова', team: isTeam, text }];
    c.events = events;
    await vm.runInContext('botApplyEvents(env, events, ctx)', c);
  }
  return { apply, saved, sent, ctx };
}

const propose = (text, extra = {}) => ({ type: 'new_task', msg: 501, text, ...extra });

test('a report caption with an attachment and mention cannot become an assigned task', async () => {
  const s = setup();
  await s.apply('[файл IMG_6604.PNG] @specialist\nРазработала серии для кабинета', [propose('Использовать разработанные серии креативов для кабинета')]);
  await s.apply('Здравствуйте! Вчера уже отправила отчёт в кабинет', [propose('Отправить отчёт')]);
  await s.apply('Серии для кабинета разработаны.', [propose('Разработать серии для кабинета')]);
  await s.apply('Просьба клиента: исправить объявления', [propose('Исправить объявления', { msg: 999 })]);
  assert.deepEqual(Object.keys(s.saved), []);
  assert.equal(s.sent.length, 0);
});

test('a work list and a mixed message only create tasks for new requests', async () => {
  const s = setup({ forum: true });
  await s.apply('Разработала серии. Катя, проверь цены.', [propose('Разработать серии'), propose('Проверить цены')]);
  await s.apply('@specialist\n• обновила профиль\n• добавить города', [
    propose('Обновить профиль', { fromList: true, detail: 'обновила профиль' }),
    propose('Добавить города', { fromList: true, detail: 'добавить города' }),
  ]);
  assert.deepEqual(s.ctx.openTasks.map((task) => task.text), ['Проверить цены', 'Добавить города']);
  const notice = s.saved['at:notif:ekaterina'][0];
  assert.equal(notice.source.location, 'Авито → Марина Чакова');
  assert.equal(notice.source.link, 'https://t.me/c/1234567890/17/501');
  assert.match(s.sent[0].text, /Открыть сообщение в Telegram/);
});

test('a client request includes the original chat, author, message and time without an invented link', async () => {
  const s = setup();
  await s.apply('[фото] Исправьте, пожалуйста, объявления <ОГЭ>', [propose('Исправить привязку преподавателей')], false);
  assert.equal(s.sent.length, 1);
  const source = s.saved['at:notif:ekaterina'][0].source;
  assert.equal(source.location, 'Авито — Марина Чакова');
  assert.equal(source.author, 'Дина Кирсанова');
  assert.equal(source.sentAt, '08.12 09:35 МСК');
  assert.equal(source.link, null);
  assert.match(s.sent[0].text, /&lt;ОГЭ&gt;/);
  assert.doesNotMatch(s.sent[0].text, /Открыть сообщение в Telegram/);
});

test('an existing task can still close and the notification points to the status message', async () => {
  const s = setup({ forum: true });
  s.ctx.openTasks.push({ id: 'old', text: 'Исправить объявления', status: 'open', assigneeId: 'ekaterina', projectId: 'marina', note: 'Старая просьба' });
  await s.apply('Уже исправила объявления по ОГЭ', [{ type: 'update', task: 'old', msg: 501, status: 'done' }]);
  assert.equal(s.saved['task:old'].status, 'done');
  assert.equal(s.saved['at:notif:ekaterina'][0].source.excerpt, 'Уже исправила объявления по ОГЭ');
  assert.ok(s.sent[0].text.includes('https://t.me/c/1234567890/17/501'));
  assert.doesNotMatch(s.sent[0].text, /Старая просьба/);
});

test('the notification drawer renders an escaped source and a separate Telegram link', () => {
  const drawer = {};
  const c = vm.createContext({
    closeMenus() {}, $: () => drawer, N_ICON: { assigned: ['icon', 'bg', 'fg'] }, ico: () => '',
    esc: (value) => String(value).replaceAll('<', '&lt;'), ago: () => '',
    S: { me: { tg: true }, notifications: [{ kind: 'assigned', read: true, text: 'Задача', source: {
      location: 'Авито', author: 'Катя', sentAt: '08.12 09:35 МСК', excerpt: '<исходный текст>', link: 'https://t.me/c/1234567890/17/501',
    } }] },
  });
  const start = page.indexOf('function openNotifications()');
  vm.runInContext(page.slice(start, page.indexOf("$('drawerRoot').addEventListener", start)) + '\nopenNotifications();', c);
  assert.ok(drawer.innerHTML.includes('Авито · Катя · 08.12 09:35 МСК'));
  assert.ok(drawer.innerHTML.includes('«&lt;исходный текст>»'));
  assert.ok(drawer.innerHTML.includes('</button><a class="notif-source-link" href="https://t.me/c/1234567890/17/501"'));
});
