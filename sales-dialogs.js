// The same thread component serves the client table and the split inbox.
let dialogView = false;
let dialogSummaries = new Map();
let dialogTimer = null;
let listRequest = 0;
const readInFlight = new Set();
const lastReadMessage = new Map();
const dialogPanel = document.getElementById('salesDialogs');
const drawerHome = document.createComment('chat drawer');
document.getElementById('chatDrawer').before(drawerHome);

function setDialogView(enabled) {
  if (dialogView === enabled) return;
  closeChat();
  dialogView = enabled;
  clearInterval(dialogTimer);
  listRequest++;
  const drawer = document.getElementById('chatDrawer');
  if (enabled) document.getElementById('dialogDetail').append(drawer);
  else drawerHome.after(drawer);
  document.getElementById('clientSectionBtn').setAttribute('aria-pressed', String(!enabled));
  document.getElementById('dialogSectionBtn').setAttribute('aria-pressed', String(enabled));
  document.getElementById('viewToggleBtn').classList.toggle('hidden', enabled);
  document.querySelector('.wrap').classList.toggle('hidden', enabled);
  dialogPanel.classList.toggle('hidden', !enabled);
  renderTable();
  if (enabled) {
    refreshDialogs();
    dialogTimer = setInterval(refreshDialogs, CHAT_POLL_MS);
  }
}

async function refreshDialogs() {
  if (!dialogView || document.hidden || !inboxToken()) return;
  const request = ++listRequest;
  try {
    const data = await api('/api/salescrm/dialogs');
    if (!dialogView || request !== listRequest) return;
    dialogSummaries = new Map(data.conversations.map(c => [String(c.chatId), c]));
    dialogPanel.removeAttribute('data-error');
  } catch (error) {
    if (!dialogView || request !== listRequest) return;
    dialogPanel.dataset.error = 'Не удалось обновить диалоги. Повторяем подключение…';
  }
  renderTable();
}

function renderDialogRows(rows) {
  const list = document.getElementById('dialogList');
  const focused = list.contains(document.activeElement) && document.activeElement.dataset.client;
  const items = rows.filter(c => c.tgChatId).map(client => {
    const summary = dialogSummaries.get(String(client.tgChatId));
    const at = summary?.lastMessageAt || client.lastMessage?.at;
    return {
      client,
      at: at ? new Date(at).getTime() : 0,
      preview: summary?.lastMessagePreview || client.lastMessage?.text || '',
      outgoing: (summary?.lastDirection || client.lastMessage?.direction) === 'out',
      unread: Number(summary?.unread) || 0,
    };
  }).sort((a,b) => b.at - a.at || String(a.client.name || '').localeCompare(String(b.client.name || ''), 'ru'));
  const markup = items.map(({client,at,preview,outgoing,unread}) => {
    const title = client.name || client.telegram || 'Клиент';
    return '<button class="dialog-row" data-client="' + escapeHtml(client.id) + '" aria-current="' + (client.id === chatState.clientId) + '">'
      + '<strong>' + escapeHtml(title) + '</strong><time>' + escapeHtml(at ? fmtRelative(at) : '') + '</time>'
      + '<span class="dialog-snippet">' + escapeHtml((outgoing && preview ? 'Вы: ' : '') + preview) + '</span>'
      + (unread ? '<span class="dialog-count" aria-label="Непрочитанных: ' + unread + '">' + unread + '</span>' : '') + '</button>';
  }).join('');
  list.innerHTML = (dialogPanel.dataset.error ? '<p class="dialog-empty" role="status">' + escapeHtml(dialogPanel.dataset.error) + '</p>' : '')
    + (markup || '<p class="dialog-empty">Подходящих привязанных диалогов пока нет</p>');
  if (focused) Array.from(list.children).find(el => el.dataset.client === focused)?.focus({preventScroll:true});
}

document.getElementById('dialogList').addEventListener('click', event => {
  const row = event.target.closest('button[data-client]');
  if (row) openChat(row.dataset.client);
});

async function markVisibleRead(chatId, serverMeta) {
  const key = String(chatId);
  const recent = chatState.messages.at(-1);
  if (!recent || document.hidden || chatState.chatId !== chatId || readInFlight.has(key)) return;
  const meta = serverMeta || dialogSummaries.get(key);
  // A list refresh can already know about a message the thread has not fetched yet.
  if (meta && Number(meta.lastMessageAt) > Number(recent.at)) return;
  if (!meta?.unread && (recent.direction !== 'in' || lastReadMessage.get(key) === recent.id)) return;
  readInFlight.add(key);
  try {
    await inboxApi('/conversations/' + encodeURIComponent(chatId) + '/read', {method:'POST'});
    lastReadMessage.set(key, recent.id);
    const summary = dialogSummaries.get(key);
    if (summary && Number(summary.lastMessageAt) <= Number(recent.at)) summary.unread = 0;
    if (dialogView) renderTable();
  } catch { /* Retry after the next successful thread poll. */ }
  finally { readInFlight.delete(key); }
}

window.addEventListener('salescrm-logout', () => {
  lastReadMessage.clear();
  readInFlight.clear();
});
window.addEventListener('storage', event => {
  if (event.key === INBOX_TOKEN_KEY && event.newValue !== ownerToken && ownerToken) logout(false);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && dialogView) { refreshDialogs(); pollChat(); }
});
