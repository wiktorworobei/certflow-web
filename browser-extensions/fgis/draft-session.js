// Only the extension page may collect a token and call SRD. The worker pairs two
// short-lived ports and returns only the outcome and draft ID to the source tab.
(() => {
  const sessions = new Map();
  const reviewPrefix = 'draft-review:';
  const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  function validDraft(message) {
    if (!uuid.test(message.declarationId) || !Number.isSafeInteger(message.revision) || message.revision < 1 ||
        typeof message.reference !== 'string' || message.reference.length > 150 ||
        typeof message.body !== 'string' || message.body.length > 10 * 1024 * 1024) return false;
    try {
      const draft = JSON.parse(message.body, (key, value) => {
        if (/^(?:__proto__|constructor|prototype|cookie|authorization|password|bearer|(?:access|refresh|fgis)?_?token)$/i.test(key))
          throw new Error('Недопустимое поле');
        return value;
      });
      return isObject(draft) && ['applicant', 'manufacturer', 'product', 'documents'].every(k => isObject(draft[k])) &&
        draft.id == null && draft.idDeclaration == null && draft.idStatus == null && draft.number == null &&
        draft.publishDate == null && draft.assignRegNumber === false && draft.awaitForApprove === false &&
        draft.awaitOperatorCheck === false && draft.declStage?.idStage === 0;
    } catch { return false; }
  }

  function post(port, msg) {
    try { port?.postMessage(msg); } catch { /* The tab closed during the handoff. */ }
  }

  async function connected(session) {
    const { appOrigins = [] } = await chrome.storage.local.get('appOrigins');
    const tab = await chrome.tabs.get(session.tabId);
    if (!tab.url || !appOrigins.includes(session.origin)) return false;
    await znakWorkspace(session.tabId, session.origin, session.workspace);
    const url = new URL(tab.url);
    // GitHub Pages shares an origin between projects. Only the CertFlow site is a source.
    if (url.hostname === 'wiktorworobei.github.io' && !url.pathname.startsWith('/certflow-web/')) return false;
    return url.origin === session.origin && !ZnaqFgisProtocol.isTarget(tab.url) &&
      !ZnaqFgisProtocol.isPaymentTarget(tab.url) &&
      url.hash.split('?')[0].replace(/\/$/, '').toLowerCase() === '#/declarations/' + session.declarationId.toLowerCase();
  }

  function finish(s, outcome, error, extra = {}) {
    if (s.phase === 'done') return;
    clearTimeout(s.timer);
    sessions.delete(s.key);
    s.phase = 'done';
    s.body = null;
    if (error) post(s.review, { type: 'stop', message: error });
    post(s.source, error ? { type: 'finish', error }
      : { type: 'finish', response: { version: 1, outcome, ...extra } });
  }

  function sourceConnected(port) {
    const sender = port.sender;
    const s = { key: crypto.randomUUID(), tabId: sender.tab.id, origin: new URL(sender.url).origin,
      phase: 'waiting', source: port };
    const expired = 'Время подтверждения истекло. Откройте отправку заново.';
    s.timer = setTimeout(() => finish(s, null, expired), 15000);
    port.onDisconnect.addListener(() => {
      if (s.phase !== 'sending') finish(s, null, 'Сеанс или вкладка ЗNAK закрыты. Отправка отменена.');
    });
    port.onMessage.addListener(async msg => {
      try {
        if (s.phase === 'waiting' && msg.type === 'start') {
          if (!validDraft(msg)) return finish(s, null, 'Проверьте данные нового черновика ФГИС.');
          s.phase = 'opening';
          s.declarationId = msg.declarationId;
          s.workspace = msg.workspace;
          if (!await connected(s)) return finish(s, null, 'Подключите вкладку декларации ЗNAK через значок расширения.');
          if (s.phase !== 'opening') return;
          for (const other of sessions.values()) {
            if (other.declarationId === s.declarationId || other.tabId === s.tabId)
              return finish(s, null, 'Отправка уже открыта. Завершите её в окне расширения.');
          }
          s.reference = msg.reference;
          s.body = msg.body;
          sessions.set(s.key, s);
          await chrome.windows.create({ type: 'popup', width: 620, height: 790, focused: true,
            url: chrome.runtime.getURL('draft.html#' + s.key) });
        } else if (msg.type === 'decision' && s.phase === 'checking') {
          s.phase = 'verifying';
          if (msg.approved !== true || !await connected(s))
            return finish(s, null, 'Декларация изменилась или её не удалось проверить. Отправка отменена.');
          if (s.phase !== 'verifying') return;
          if (Date.now() >= s.deadline) return finish(s, null, expired);
          s.phase = 'sending';
          clearTimeout(s.timer);
          s.timer = setTimeout(() => finish(s, 'unknown'), 55000);
          post(s.review, { type: 'approved' });
        }
      } catch {
        finish(s, null, 'Не удалось открыть или проверить отправку. Подключите вкладку ЗNAK заново.');
      }
    });
  }

  function reviewConnected(port) {
    const key = port.name.slice(reviewPrefix.length);
    const s = sessions.get(key);
    if (!s || s.phase !== 'opening' || port.sender.url !== chrome.runtime.getURL('draft.html#' + key))
      return port.disconnect();
    s.review = port;
    s.phase = 'review';
    clearTimeout(s.timer);
    s.deadline = Date.now() + 240000;
    s.timer = setTimeout(() => finish(s, null, 'Время подтверждения истекло. Откройте отправку заново.'), 240000);
    port.onDisconnect.addListener(() => finish(s, s.phase === 'sending' ? 'unknown' : 'cancelled'));
    port.onMessage.addListener(msg => {
      if (msg.type === 'ready' && s.phase === 'review') {
        s.phase = 'checking';
        post(s.source, { type: 'check' });
      } else if (msg.type === 'result') {
        if (msg.outcome === 'cancelled' && s.phase === 'review') return finish(s, 'cancelled');
        if (s.phase !== 'sending') return;
        if (msg.outcome === 'created' && /^[1-9]\d*$/.test(msg.id) && Number.isSafeInteger(Number(msg.id)))
          return finish(s, 'created', undefined, { id: String(msg.id) });
        if (msg.outcome === 'rejected' && Number.isInteger(msg.status) && msg.status >= 400 && msg.status < 500)
          return finish(s, 'rejected', undefined, { status: msg.status });
        finish(s, msg.outcome === 'missing-id' ? 'missing-id' : 'unknown');
      }
    });
    post(port, { type: 'review', body: s.body, reference: s.reference, origin: s.origin });
    s.body = null;
  }

  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender;
    if (sender?.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !sender.url) return port.disconnect();
    if (port.name === 'draft-source') sourceConnected(port);
    else if (port.name.startsWith(reviewPrefix)) reviewConnected(port);
    else port.disconnect();
  });
})();
