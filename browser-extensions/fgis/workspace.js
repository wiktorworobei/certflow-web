// The random marker only identifies the lifetime of an authenticated workspace.
// It is never a credential and is not stored in extension settings.
async function znakWorkspace(tabId, origin, expected) {
  const [source] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({
      origin: location.origin,
      path: location.pathname,
      app: document.querySelector('meta[name="application-name"]')?.content,
      marker: document.documentElement.dataset.znakWorkspace,
    }),
  });
  const tab = source?.result;
  if (!tab || tab.origin !== origin || !['ЗNAK', 'ZNAQ'].includes(tab.app) ||
      (origin === 'https://wiktorworobei.github.io' && !tab.path.startsWith('/certflow-web/')))
    throw new Error('Откройте вкладку ЗNAK и повторите подключение.');
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(tab.marker) ||
      (arguments.length >= 3 && expected !== tab.marker))
    throw new Error('Войдите в ЗNAK, выберите компанию и повторите действие.');
  return tab.marker;
}
