(() => {
  const toolbar = document.getElementById('crmSecondaryNav') || document.querySelector('.topbar-right');
  const dialog = document.getElementById('salesCandidateReview');
  const list = dialog.querySelector('[data-list]');
  const state = dialog.querySelector('[role=status]');
  const more = dialog.querySelector('[data-more]');
  const launch = document.createElement('button');
  launch.className = 'btn-outline';
  launch.textContent = 'Кандидаты';
  toolbar.append(launch);
  let pageCursor = null;
  let generation = 0;

  function element(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }

  function button(label, fn, className = 'btn-outline') {
    const node = element('button', label);
    node.type = 'button';
    node.className = className;
    node.addEventListener('click', fn);
    return node;
  }

  function snippet(message) {
    const block = document.createElement('blockquote');
    const who = message.direction === 'out' ? 'Вы' : 'Собеседник';
    const when = Number(message.at) ? fmtDateTime(message.at) : '';
    block.append(element('small', when ? who + ' · ' + when : who));
    block.append(element('div', message.text || message.caption || 'Вложение'));
    return block;
  }

  function card(row) {
    const section = element('article', '');
    section.append(element('h3', row.name));
    if (row.username) section.append(element('small', '@' + row.username));
    section.append(element('p', row.reason));
    const evidence = element('div', '');
    (row.evidence || []).forEach(message => evidence.append(snippet(message)));
    section.append(evidence);
    const inspect = button('Последние сообщения', async () => {
      inspect.disabled = true;
      const view = generation;
      try {
        const url = '/conversations/' + encodeURIComponent(row.chatId) + '/messages?limit=10&offset=0';
        const data = await inboxApi(url);
        if (view !== generation) return;
        const messages = (data.messages || []).filter(message => !message.deletedAt).sort((a,b) => a.at - b.at);
        if (messages.length) evidence.replaceChildren(...messages.map(snippet));
        else state.textContent = 'Для этого диалога сообщения пока недоступны.';
      } catch {
        if (view === generation) state.textContent = 'Не удалось получить сообщения. Можно повторить.';
      } finally { inspect.disabled = false; }
    });
    const actions = element('div', '');
    actions.className = 'candidate-actions';
    let selectedClient = '';
    async function decide(decision) {
      const view = generation;
      for (const control of actions.children) control.disabled = true;
      state.textContent = '';
      try {
        const result = await api('/api/salescrm/candidates/' + encodeURIComponent(row.chatId) + '/decision', {
          method: 'POST', body: JSON.stringify({ decision, clientId: selectedClient }),
        });
        if (view !== generation) return;
        if (result.status === 'choose_client') {
          const select = document.createElement('select');
          select.setAttribute('aria-label', 'Карточка клиента');
          select.append(new Option('Выберите существующую карточку', ''));
          result.matches.forEach(c => select.append(new Option(c.name, c.id)));
          select.onchange = () => { selectedClient = select.value; };
          actions.querySelector('select')?.remove();
          actions.prepend(select);
          state.textContent = 'Нашлись несколько карточек. Выберите нужную и подтвердите.';
          select.focus();
          return;
        }
        section.remove();
        state.textContent = decision === 'accept' ? 'Диалог привязан к клиенту.' : 'Диалог исключён из кандидатов.';
        if (decision === 'accept') await loadClients();
      } catch {
        if (view === generation) state.textContent = 'Не удалось сохранить решение. Откройте список заново и проверьте результат.';
      } finally { for (const control of actions.children) control.disabled = false; }
    }
    actions.append(button('Да, это клиент или лид', () => decide('accept'), 'btn-red'),
      button('Нет, исключить', () => decide('dismiss')));
    section.append(inspect, actions);
    return section;
  }

  async function loadPage() {
    const view = generation;
    state.textContent = 'Загрузка…';
    more.disabled = true;
    try {
      const url = '/api/salescrm/candidates' + (pageCursor ? '?cursor=' + encodeURIComponent(pageCursor) : '');
      const data = await api(url);
      if (view !== generation) return;
      (data.candidates || []).forEach(row => list.append(card(row)));
      pageCursor = data.nextCursor;
      more.hidden = !pageCursor;
      state.textContent = list.childElementCount || pageCursor ? '' : 'Сейчас нет кандидатов для проверки.';
    } catch {
      if (view === generation) { state.textContent = 'Список не загрузился.'; more.hidden = false; }
    } finally { if (view === generation) more.disabled = false; }
  }

  launch.addEventListener('click', () => {
    generation++; pageCursor = null; list.replaceChildren(); more.hidden = true;
    dialog.showModal();
    loadPage();
  });
  more.addEventListener('click', loadPage);
  dialog.addEventListener('close', () => { generation++; list.replaceChildren(); state.textContent = ''; });
  window.addEventListener('salescrm-logout', () => { if (dialog.open) dialog.close(); });
})();
