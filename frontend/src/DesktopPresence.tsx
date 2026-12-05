import { useEffect } from 'react';
import { authenticatedFetch } from './authenticatedFetch';
import { desktopVersion } from './desktopRuntime';
import { beforeWorkspaceChange } from './store';

// Random per running workspace window. Never identify the PC or persist an ID on disk.
let instanceId: string | undefined;

export function DesktopPresence({ firmId }: { firmId: string }) {
  useEffect(() => {
    const id = (instanceId ??= crypto.randomUUID());
    const base = `/firms/${firmId}/desktop-sessions`;
    const body = JSON.stringify({ instanceId: id, version: desktopVersion });
    let started = false;
    let stopped = false;
    let inflight: AbortController | undefined;
    async function heartbeat() {
      if (stopped || inflight || !navigator.onLine) return;
      started = true;
      inflight = new AbortController();
      const timeout = window.setTimeout(() => inflight?.abort(), 15_000);
      try {
        await authenticatedFetch(base + '/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: inflight.signal,
        });
      } catch {
        // Reporting presence must never interrupt work or display an error on every screen.
      } finally {
        window.clearTimeout(timeout);
        inflight = undefined;
      }
    }
    function disconnect() {
      if (stopped) return;
      stopped = true;
      inflight?.abort();
      if (started)
        void authenticatedFetch(`${base}/${id}`, {
          method: 'DELETE',
          keepalive: true,
        }).catch(() => {
          // A closed webview or offline installation expires on the server.
        });
    }
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted) disconnect();
    };
    const unsubscribe = beforeWorkspaceChange(disconnect);
    // React StrictMode cleans up the first scheduled check before it can send anything.
    const first = window.setTimeout(heartbeat, 0);
    const timer = window.setInterval(heartbeat, 30_000);
    window.addEventListener('online', heartbeat);
    window.addEventListener('pagehide', hide);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('online', heartbeat);
      window.removeEventListener('pagehide', hide);
      unsubscribe();
      disconnect();
    };
  }, [firmId]);
  return null;
}
