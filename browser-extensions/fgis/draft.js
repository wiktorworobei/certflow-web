(() => {
  const endpoint = 'https://srd.fsa.gov.ru/api/v1/srd/common/declarations/draft';
  const port = chrome.runtime.connect({ name: 'draft-review:' + location.hash.slice(1) });
  const byId = id => document.getElementById(id);
  const token = byId('token');
  const confirm = byId('confirm');
  const send = byId('send');
  const cancel = byId('cancel');
  const result = byId('result');
  let phase = 'loading';
  let connected = true;
  let body;
  // MV3 can suspend an idle worker while the user checks the draft.
  const heartbeat = setInterval(() => post({ type: 'ping' }), 15000);

  function post(message) {
    if (!connected) return;
    try { port.postMessage(message); }
    catch { disconnected(); }
  }

  function status(text, tone = '') {
    result.textContent = text;
    result.dataset.tone = tone;
  }

  function clearReview() {
    byId('review').hidden = true;
    for (const id of ['body', 'reference', 'origin', 'applicant', 'manufacturer', 'product'])
      byId(id).textContent = '';
  }

  function finish(text, tone, outcome) {
    if (phase === 'done') return;
    phase = 'done';
    clearInterval(heartbeat);
    body = undefined;
    clearReview();
    token.value = '';
    confirm.checked = false;
    byId('controls').hidden = cancel.hidden = send.hidden = true;
    byId('close').hidden = false;
    status(text, tone);
    if (outcome) post({ type: 'result', ...outcome });
    if (!connected && outcome?.outcome === 'created')
      status(text + '\nСвязь с проектом прервалась. Сохраните ID и проверьте привязку в проекте.', tone);
    byId('close').focus();
  }

  function disconnected() {
    connected = false;
    clearInterval(heartbeat);
    // Once sent, the HTTP result still belongs to the user in this window.
    if (phase !== 'sending' && phase !== 'done')
      finish('Связь с проектом потеряна. Черновик не отправлен. Откройте отправку заново.', 'error');
  }

  function readToken() {
    const value = token.value.trim().replace(/^(?:Authorization:\s*)?Bearer\s+/i, '');
    return value.length <= 32768 && /^[a-zA-Z0-9._~+/-]+=*$/.test(value) && !/^Bearer$/i.test(value)
      ? value : '';
  }

  function validate() {
    if (phase !== 'review') return;
    const valid = !!readToken();
    send.disabled = !valid || !confirm.checked;
    status(token.value.trim() && !valid ? 'Проверьте формат токена ФГИС.' : '', 'error');
  }

  function review(message) {
    try {
      const data = JSON.parse(message.body);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
      body = message.body;
      byId('reference').textContent = message.reference;
      byId('origin').textContent = message.origin;
      for (const key of ['applicant', 'manufacturer', 'product']) {
        const name = data[key]?.fullName;
        byId(key).textContent = typeof name === 'string' && name.trim() ? name : 'Не заполнено';
      }
      byId('endpoint').textContent = 'POST ' + endpoint;
      byId('body').textContent = JSON.stringify(data, null, 2);
      byId('review').hidden = byId('controls').hidden = false;
      phase = 'review';
      validate();
    } catch {
      finish('Не удалось прочитать черновик. Обновите страницу проекта.', 'error', { outcome: 'cancelled' });
    }
  }

  function draftId(data) {
    for (const value of [data?.id, data?.idDeclaration, data?.data?.id, data?.data?.idDeclaration, data]) {
      if ((typeof value === 'number' || typeof value === 'string') &&
          /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value))) return String(value);
    }
    return '';
  }

  async function submit() {
    const bearer = readToken();
    token.value = '';
    if (!bearer || !confirm.checked || !connected) {
      finish('Подтверждение недействительно. Черновик не отправлен.', 'error', { outcome: 'cancelled' });
      return;
    }
    phase = 'sending';
    clearReview();
    status('Отправляем черновик. Не закрывайте это окно.');
    const checkFirst = 'Проверьте список деклараций в кабинете ФГИС перед повторной отправкой.';
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json', Accept: 'application/json' },
        body, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(45000),
      });
      const http = 'HTTP ' + response.status;
      if (response.ok) {
        const id = draftId(await response.json().catch(() => null));
        if (id) {
          finish('Черновик создан · ID ' + id + '\n' + http, 'success', { outcome: 'created', id });
        } else {
          finish('ФГИС приняла запрос без ID. ' + http + '\n' + checkFirst, 'error', { outcome: 'missing-id' });
        }
      } else {
        // Keep provider text in this extension window. The project only receives the outcome.
        const { message } = await response.json().catch(() => null) || {};
        const reason = typeof message === 'string'
          ? message.trim().replaceAll(bearer, '[скрыто]').replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [скрыто]').slice(0, 2048)
          : '';
        if (response.status >= 400 && response.status < 500 && response.status !== 408) {
          const hint = [401, 403].includes(response.status)
            ? 'Проверьте токен и права в кабинете ФГИС.'
            : 'Проверьте данные декларации и доступ к кабинету.';
          finish('ФГИС отклонила запрос. ' + http + '\n' + (reason || hint), 'error', { outcome: 'rejected', status: response.status });
        } else {
          finish(['Статус создания неизвестен. ' + http, reason, checkFirst].filter(Boolean).join('\n'), 'error', { outcome: 'unknown' });
        }
      }
    } catch {
      finish('Не удалось получить ответ ФГИС.\n' + checkFirst, 'error', { outcome: 'unknown' });
    }
  }

  token.addEventListener('input', validate);
  confirm.addEventListener('change', validate);
  send.addEventListener('click', () => {
    if (phase !== 'review' || !confirm.checked || !readToken() || !connected) return;
    phase = 'waiting';
    token.disabled = confirm.disabled = send.disabled = cancel.disabled = true;
    status('Проверяем актуальность декларации в проекте…');
    post({ type: 'ready' });
  });
  cancel.addEventListener('click', () => {
    if (phase === 'loading' || phase === 'review')
      finish('Отправка отменена.', '', { outcome: 'cancelled' });
  });
  byId('close').addEventListener('click', () => window.close());
  port.onDisconnect.addListener(disconnected);
  port.onMessage.addListener(message => {
    if (phase === 'done' || phase === 'sending') return;
    if (message.type === 'stop') finish(message.message || 'Отправка остановлена.', 'error');
    else if (message.type === 'review' && phase === 'loading') review(message);
    else if (message.type === 'approved' && phase === 'waiting' && connected) void submit();
  });
})();
