type Invoke = (command: string) => Promise<unknown>;

export const devToolsHint =
  'Открыть DevTools · F12 или Ctrl+Shift+I · Диагностика ФГИС в Console на 15 минут';

export function openDevTools(invoke: Invoke) {
  void invoke('open_devtools').catch(() =>
    window.alert(
      'Не удалось открыть DevTools. Попробуйте нажать F12 или перезапустить приложение.',
    ),
  );
}

// Registered only by the two bundled Windows entry points.
export function installDevToolsShortcuts(invoke: Invoke) {
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
      const f12 = event.key === 'F12' && !event.ctrlKey && !event.shiftKey;
      const inspect = event.ctrlKey && event.shiftKey && event.code === 'KeyI';
      if (!f12 && !inspect) return;
      event.preventDefault();
      if (!event.repeat) openDevTools(invoke);
    },
    true,
  );
}
