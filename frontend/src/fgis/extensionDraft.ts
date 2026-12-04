import { validId } from './registryData';

type Draft = { body: string; declarationId: string; revision: number; reference: string };
type Result =
  | { outcome: 'created'; id: string }
  | { outcome: 'rejected'; status: number }
  | { outcome: 'cancelled' | 'unknown' | 'missing-id' };

function fromBridge(event: MessageEvent, requestId: string) {
  return (
    event.source === window &&
    event.origin === location.origin &&
    event.data?.requestId === requestId
  );
}

export function checkDraftExtension(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    function finish(connected: boolean) {
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', cancel);
      resolve(connected);
    }
    function cancel() {
      finish(false);
    }
    function receive(event: MessageEvent) {
      if (!fromBridge(event, requestId) || event.data.channel !== 'znaq-fgis-response') return;
      const { response } = event.data;
      finish(response?.version === 1 && response.supportsDraft === true);
    }
    const timer = window.setTimeout(cancel, 1800);
    signal.addEventListener('abort', cancel);
    window.addEventListener('message', receive);
    window.postMessage(
      { channel: 'znaq-fgis-request', requestId, action: 'draft-status' },
      location.origin,
    );
  });
}

// The token and upstream response stay in the extension. Only the ID is bound to the project.
export function createExtensionDraft(
  draft: Draft,
  verify: () => Promise<void>,
  signal: AbortSignal,
): Promise<Result> {
  if (signal.aborted) return Promise.resolve({ outcome: 'cancelled' });
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let reviewing = false;
    let approved = false;
    let finished = false;
    function cleanup() {
      finished = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      window.postMessage({ channel: 'znaq-fgis-cancel', requestId }, location.origin);
      cleanup();
      resolve({ outcome: approved ? 'unknown' : 'cancelled' });
    }
    async function receive(event: MessageEvent) {
      if (!fromBridge(event, requestId)) return;
      const { channel, response, error } = event.data;
      if (channel === 'znaq-fgis-review' && !reviewing) {
        reviewing = true;
        try {
          await verify();
          if (finished) return;
          approved = true;
          window.postMessage(
            { channel: 'znaq-fgis-decision', requestId, approved: true },
            location.origin,
          );
        } catch (reason) {
          if (finished) return;
          window.postMessage(
            { channel: 'znaq-fgis-decision', requestId, approved: false },
            location.origin,
          );
          cleanup();
          reject(reason);
        }
        return;
      }
      if (channel !== 'znaq-fgis-response') return;
      cleanup();
      if (!approved) {
        if (response?.outcome === 'cancelled') return resolve({ outcome: 'cancelled' });
        return reject(
          new Error(
            typeof error === 'string' && error
              ? error
              : 'Проверьте подключение расширения ЗNAK и обновите страницу.',
          ),
        );
      }
      if (response?.version === 1) {
        const { outcome, id, status } = response;
        if (outcome === 'created' && typeof id === 'string' && validId(id))
          return resolve({ outcome, id });
        if (outcome === 'missing-id') return resolve({ outcome });
        if (outcome === 'rejected' && Number.isInteger(status) && status >= 400 && status < 500)
          return resolve({ outcome, status });
      }
      // After approval a broken connection cannot distinguish a lost reply from a failed POST.
      resolve({ outcome: 'unknown' });
    }
    const timer = window.setTimeout(cancel, 300_000);
    signal.addEventListener('abort', cancel);
    window.addEventListener('message', receive);
    window.postMessage(
      { channel: 'znaq-fgis-request', requestId, action: 'draft-create', ...draft },
      location.origin,
    );
  });
}
