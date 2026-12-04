// Select the transport at build time. A browser cannot opt in by defining a global.
export const isDesktop = import.meta.env?.MODE === 'desktop';

export function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const api = (
    window as Window & {
      __TAURI__?: { core: { invoke<R>(name: string, args: Record<string, unknown>): Promise<R> } };
    }
  ).__TAURI__;
  if (!isDesktop || !api) return Promise.reject(new Error('Откройте приложение ЗNAK для Windows.'));
  return api.core.invoke<T>(cmd, args);
}

export function installDesktopLinks() {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download')) return;
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin || url.protocol !== 'https:') return;
    event.preventDefault();
    void invoke('open_external', { url: url.href }).catch(() =>
      window.alert('Не удалось открыть ссылку в браузере. Скопируйте адрес из приложения.'),
    );
  });
}
