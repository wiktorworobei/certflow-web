import { invoke, isDesktop } from './desktopRuntime';
import { refreshIntegrationSession, signedOut, store } from './store';

// A tab can outlive the login that opened it. Share only a logout notification,
// never credentials, certificates or user details.
let logoutChannel: BroadcastChannel | undefined;

export function signOutEverywhereInBrowser() {
  store.dispatch(signedOut());
  logoutChannel?.postMessage('signed-out');
}

export function installWorkspaceAccess() {
  if (!isDesktop && typeof BroadcastChannel !== 'undefined') {
    logoutChannel = new BroadcastChannel('znak-workspace-v1');
    logoutChannel.onmessage = ({ data }) => {
      if (data === 'signed-out' && store.getState().session.user) store.dispatch(signedOut());
    };
  }
  let previous = store.getState().session;
  let timer: number | undefined;
  let deadline: number | undefined;
  let refreshAt = 0;

  function check() {
    const session = store.getState().session;
    if (!session.user || !session.token) return;
    // A failed or delayed refresh may never keep a stale integration open.
    // Any response arriving later belongs to the previous authEpoch.
    if (session.expiresAt <= Date.now()) {
      store.dispatch(signedOut());
      return;
    }
    if (Date.now() >= refreshAt) void refreshIntegrationSession();
  }

  function sync() {
    const session = store.getState().session;
    if (session === previous) return;
    const old = previous;
    previous = session;
    const changed = old.workspaceEpoch !== session.workspaceEpoch;
    if (isDesktop && old.user && changed) {
      const command = session.user ? 'workspace_firm_changed' : 'workspace_sign_out';
      // The native side also invalidates on server logout, expiry and window close.
      void invoke(command).catch(() => {});
    }
    // Opaque lifecycle marker for the browser extension. It confers no API rights.
    const root = document.documentElement.dataset;
    if (!session.user || !session.token || !session.firmId || session.expiresAt <= Date.now())
      delete root.znakWorkspace;
    else if (!isDesktop && window.isSecureContext && (changed || !root.znakWorkspace))
      root.znakWorkspace = crypto.randomUUID();

    clearTimeout(timer);
    clearTimeout(deadline);
    if (!session.user || !session.token) return;
    const lifetime = session.expiresAt - Date.now();
    // The file editor shares this session. Renew it in the main window even
    // while the user is working exclusively in the second window.
    refreshAt = session.expiresAt - Math.min(60_000, Math.max(0, lifetime / 4));
    const limit = 2_147_483_647;
    if (refreshAt - Date.now() <= limit)
      timer = window.setTimeout(check, Math.max(0, Math.ceil(refreshAt - Date.now())));
    if (lifetime <= limit) deadline = window.setTimeout(check, Math.max(0, lifetime));
  }
  store.subscribe(sync);
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
}
