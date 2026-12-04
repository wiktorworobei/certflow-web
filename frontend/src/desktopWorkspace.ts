import { invoke } from './desktopRuntime';

const limit = 200 * 1024 * 1024;
const allowedHeaders = [
  'accept',
  'authorization',
  'content-type',
  'locale',
  'x-company-id',
  'x-dmkod-environment',
  'x-signature',
];

type Reply = { status: number; headers: Record<string, string>; bodyBase64: string };

// A multiple of three keeps padding confined to the last chunk. This also handles
// multipart boundaries and arbitrary binary files without text conversion.
function encode(buffer: ArrayBuffer) {
  if (buffer.byteLength > limit) throw new Error('Размер данных превышает 200 МБ.');
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return chunks.join('');
}

function decode(value: string) {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < value.length; i += 32768) {
    const chunk = atob(value.slice(i, i + 32768));
    for (let j = 0; j < chunk.length; j++) bytes[offset++] = chunk.charCodeAt(j);
  }
  return bytes;
}

async function projectFetch(request: Request, url: URL): Promise<Response> {
  const { signal, method } = request;
  signal.throwIfAborted();
  if (
    request.headers.has('x-fgis-token') ||
    /\/fgis\/(?:declarations|send)(?:\/|$)/i.test(url.pathname)
  )
    throw new Error('Запросы ФГИС должны выполняться напрямую из приложения.');
  const headers: Record<string, string> = {};
  for (const key of allowedHeaders) {
    const value = request.headers.get(key);
    if (value !== null) headers[key] = value;
  }
  const bodyBase64 = request.body === null ? null : encode(await request.arrayBuffer());
  signal.throwIfAborted();
  const args = { method, path: url.pathname + url.search, headers, bodyBase64 };
  // Stopping the UI wait cannot roll back an operation already received by the server.
  // Never replay a request after a timeout or cancellation.
  const answer = await new Promise<Reply>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    invoke<Reply>('workspace_request', { request: args })
      .then(resolve, (reason: unknown) =>
        reject(new TypeError(typeof reason === 'string' ? reason : 'Нет ответа от сервера ЗNAK.')),
      )
      .finally(() => signal.removeEventListener('abort', abort));
  });
  signal.throwIfAborted();
  const empty = method === 'HEAD' || [204, 205, 304].includes(answer.status);
  return new Response(empty ? null : decode(answer.bodyBase64), {
    status: answer.status,
    headers: answer.headers,
  });
}

let installed = false;

/** Install only in the bundled Windows webview, before session bootstrap. */
export function installWorkspaceTransport() {
  if (installed) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    // Tauri itself uses fetch for its IPC protocol. Leave IPC and static assets alone.
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/'))
      return original(input, init);
    return projectFetch(new Request(input, init), url);
  };
}
