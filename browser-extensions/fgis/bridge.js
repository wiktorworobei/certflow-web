(() => {
  if (globalThis.__znaqFgisBridge) return;
  globalThis.__znaqFgisBridge = true;
  let running = false;
  const actions = ['status', 'inspect', 'fill', 'map', 'payment-status', 'payment-balance', 'payment-invoice', 'draft-status', 'draft-create'];
  function reviewDraft(data, reply) {
    const { requestId, declarationId, body, reference, revision } = data;
    const port = chrome.runtime.connect({ name: 'draft-source' });
    let checking = false;
    let approved = false;
    let finished = false;
    function finish(value) {
      if (finished) return;
      finished = true;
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
      if (msg.channel === 'znaq-fgis-cancel') return cancel();
      if (!checking || msg.channel !== 'znaq-fgis-decision') return;
      checking = false;
      approved = msg.approved === true;
      port.postMessage({ type: 'decision', approved });
    }
    window.addEventListener('message', decision);
    window.addEventListener('pagehide', cancel);
    port.onMessage.addListener(msg => {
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
    port.postMessage({ type: 'start', declarationId, revision, body, reference });
  }
  window.addEventListener('message', async event => {
    const data = event.data;
    if (event.source !== window || event.origin !== location.origin || data?.channel !== 'znaq-fgis-request'
      || typeof data.requestId !== 'string' || data.requestId.length > 100 || !actions.includes(data.action)) return;
    const reply = value => window.postMessage({ channel: 'znaq-fgis-response', requestId: data.requestId, ...value }, location.origin);
    if (running) { reply({ error: 'Предыдущий перенос ещё выполняется.' }); return; }
    running = true;
    if (data.action === 'draft-create') {
      try { reviewDraft(data, reply); }
      catch { running = false; reply({ error: 'Подключите расширение и обновите вкладку ЗNAK.' }); }
      return;
    }
    try {
      const request = { action: data.action, tabId: data.tabId };
      if (data.action === 'fill' || data.action === 'map') request.payload = data.payload;
      if (data.action === 'payment-invoice') request.quantity = data.quantity;
      reply(await chrome.runtime.sendMessage(request));
    }
    catch { reply({ error: 'Расширение обновилось. Обновите вкладку ЗNAK и повторите подключение.' }); }
    finally { running = false; }
  });
})();
