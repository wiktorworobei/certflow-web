(() => {
  if (globalThis.__znaqFgisBridge) return;
  globalThis.__znaqFgisBridge = true;
  let running = false;
  const signIn = 'Войдите в ЗNAK, выберите компанию и повторите действие.';
  const current = () => document.documentElement.dataset.znakWorkspace;
  const actions = ['status', 'inspect', 'fill', 'map', 'payment-status', 'payment-balance', 'payment-invoice', 'draft-status', 'draft-create'];
  function reviewDraft(data, reply, workspace) {
    const { requestId, declarationId, body, reference, revision } = data;
    const port = chrome.runtime.connect({ name: 'draft-source' });
    let checking = false;
    let approved = false;
    let finished = false;
    const watch = new MutationObserver(() => {
      if (current() !== workspace) cancel();
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-znak-workspace'] });
    function finish(value) {
      if (finished) return;
      finished = true;
      watch.disconnect();
      window.removeEventListener('message', decision);
      window.removeEventListener('pagehide', cancel);
      port.disconnect();
      running = false;
      reply(value);
    }
    function cancel() {
      finish({ response: { version: 1, outcome: approved ? 'unknown' : 'cancelled' } });
    }
    function decision(event) {
      const msg = event.data;
      if (event.source !== window || event.origin !== location.origin || msg?.requestId !== requestId) return;
      if (current() !== workspace || msg.channel === 'znaq-fgis-cancel') return cancel();
      if (!checking || msg.channel !== 'znaq-fgis-decision') return;
      checking = false;
      approved = msg.approved === true;
      port.postMessage({ type: 'decision', approved });
    }
    window.addEventListener('message', decision);
    window.addEventListener('pagehide', cancel);
    port.onMessage.addListener(msg => {
      if (finished || current() !== workspace) return cancel();
      if (msg.type === 'check') {
        checking = true;
        window.postMessage({ channel: 'znaq-fgis-review', requestId }, location.origin);
      } else if (msg.type === 'finish') {
        finish(msg.error ? { error: msg.error } : { response: msg.response });
      }
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (approved) cancel();
      else finish({ error: 'Связь с расширением прервана. Обновите вкладку ЗNAK.' });
    });
    port.postMessage({ type: 'start', declarationId, revision, body, reference, workspace });
  }
  window.addEventListener('message', async event => {
    const data = event.data;
    if (event.source !== window || event.origin !== location.origin || data?.channel !== 'znaq-fgis-request'
      || typeof data.requestId !== 'string' || data.requestId.length > 100 || !actions.includes(data.action)) return;
    const workspace = current();
    const reply = value => window.postMessage({ channel: 'znaq-fgis-response', requestId: data.requestId,
      ...(workspace && current() === workspace ? value : { error: signIn }) }, location.origin);
    if (!workspace) return reply({ error: signIn });
    if (running) { reply({ error: 'Предыдущий перенос ещё выполняется.' }); return; }
    running = true;
    if (data.action === 'draft-create') {
      try { reviewDraft(data, reply, workspace); }
      catch { running = false; reply({ error: 'Подключите расширение и обновите вкладку ЗNAK.' }); }
      return;
    }
    try {
      const request = { action: data.action, tabId: data.tabId, workspace };
      if (data.action === 'fill' || data.action === 'map') request.payload = data.payload;
      if (data.action === 'payment-invoice') request.quantity = data.quantity;
      reply(await chrome.runtime.sendMessage(request));
    }
    catch { reply({ error: 'Расширение обновилось. Обновите вкладку ЗNAK и повторите подключение.' }); }
    finally { running = false; }
  });
})();
