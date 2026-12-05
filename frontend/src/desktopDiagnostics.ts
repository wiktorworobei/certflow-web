// WebView2's Network panel cannot see requests made by Rust. Only the
// dedicated redacted trace may be expanded. Never log raw IPC args or results.
const operations = new Map([
  ['list', 'list · POST'],
  ['read', 'read · GET'],
  ['draft', 'draft · POST'],
  ['edit', 'edit · POST'],
]);
const commands = new Map([
  ['fgis_list', 'fgis_list · list · POST'],
  ['fgis_get', 'fgis_get · read · GET'],
  ['submit_draft', 'submit_draft · draft · POST'],
  ['project_login', 'project_login · POST'],
  ['project_logout', 'project_logout · POST'],
  ['project_list', 'project_list · GET'],
  ['project_get', 'project_get · GET'],
  ['project_review', 'project_review · GET'],
  ['project_package', 'project_package · GET'],
  ['project_prepare', 'project_prepare · POST'],
  ['project_record_draft', 'project_record_draft · PUT'],
  ['check_update', 'check_update · GET'],
  ['install_update', 'install_update · GET'],
]);
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const fgisCommands = new Set(['fgis_request', 'fgis_get', 'fgis_list', 'submit_draft']);
let diagnosticsUntil = 0;

export function diagnosticArgs(cmd: string, args?: Record<string, unknown>) {
  if (fgisCommands.has(cmd) && performance.now() < diagnosticsUntil)
    return { ...args, diagnostics: true };
  return args;
}

// Mirrors the native HttpTrace DTO. Each entry is an independent header,
// including multiple Set-Cookie fields. Request framing is handled by HTTP.
type HttpTrace = {
  method: string;
  url: string;
  requestHeaders: [string, string][];
  requestBody: string | null;
  requestBytes: number;
  status: number;
  httpVersion: string;
  peerSha256?: string | null;
  responseHeaders: [string, string][];
  contentType: string | null;
  responseBytes: number;
  elapsedMs: number;
  errorBody: string | null;
  truncated: boolean;
};

function headerLines(headers: HttpTrace['requestHeaders']) {
  return headers.map(([name, value]) => {
    if (/^(?:proxy-)?authorization$/i.test(name)) {
      value = /^Bearer /i.test(value) ? 'Bearer [скрыто]' : '[скрыто]';
    } else if (/^(?:set-)?cookie$/i.test(name)) {
      // Preserve only cookie names, even if a future native build changes its mask.
      value =
        value
          .split(';')
          .slice(0, name.toLowerCase() === 'set-cookie' ? 1 : undefined)
          .map((part) => /^\s*([\w.-]+)=/.exec(part)?.[1])
          .filter(Boolean)
          .map((key) => key + '=[скрыто]')
          .join('; ') || '[скрыто]';
    }
    return name + ': ' + value;
  });
}

function details(t: HttpTrace, status: number, args: Record<string, unknown>) {
  if (
    t.status !== status ||
    !['POST', 'GET'].includes(t.method) ||
    !/^https:\/\/srd\.fsa\.gov\.ru\/api\/v1\/srd\/common\/declarations\/(?:get|draft|[1-9]\d*)$/.test(
      t.url,
    )
  )
    return '';
  const list = t.url.endsWith('/get');
  const request =
    t.requestBytes === 0
      ? 'Без тела'
      : list
        ? t.requestBody || '[скрыто]'
        : '[данные декларации скрыты]';
  const response =
    status >= 400
      ? t.errorBody || (t.responseBytes ? '[содержимое скрыто]' : 'Без тела')
      : '[содержимое ответа скрыто]';
  let text = [
    '[ЗNAK] ФГИС · HTTP ' + status + ' · ' + t.elapsedMs + ' мс',
    '→ ' + t.method + ' ' + t.url,
    'Заголовки запроса до отправки HTTP-клиентом',
    ...(!t.requestHeaders.some(([name]) => name.toLowerCase() === 'user-agent')
      ? ['(User-Agent приложением не задан)']
      : []),
    ...(!t.requestHeaders.some(([name]) => name.toLowerCase() === 'cookie')
      ? ['(Cookie отсутствует)']
      : []),
    ...headerLines(t.requestHeaders),
    'Адрес из URL · ' +
      new URL(t.url).host +
      ' · служебные заголовки транспорта могут добавляться позже',
    'Тело запроса · ' + t.requestBytes + ' байт',
    request,
    '← ' + t.httpVersion + ' ' + status + ' · ' + (t.contentType || 'тип не указан'),
    ...(t.peerSha256 && /^[0-9a-f]{64}$/i.test(t.peerSha256)
      ? ['TLS · Сертификат проверен · SHA-256 ' + t.peerSha256]
      : []),
    ...headerLines(t.responseHeaders),
    'Тело ответа · ' + t.responseBytes + ' байт' + (t.truncated ? ' · фрагмент' : ''),
    response,
  ].join('\n');
  for (const secret of [args.token, args.sessionCookie]) {
    if (typeof secret !== 'string') continue;
    const value = secret.trim().replace(/^(?:Bearer\s+|session-cookie=)/i, '');
    if (value && value.length >= 8) text = text.replaceAll(value, '[скрыто]');
  }
  return text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [скрыто]');
}

function describe(cmd: string, args?: Record<string, unknown>) {
  if (cmd === 'workspace_request') {
    const request = args?.request as { path?: string; method?: string } | undefined;
    if (
      typeof request?.path === 'string' &&
      /\/desktop-sessions\/heartbeat\/?(?:\?|$)/.test(request.path)
    )
      return;
    const method = request?.method;
    return method && methods.has(method) ? `workspace_request · ${method}` : 'workspace_request';
  }
  if (cmd === 'fgis_request') {
    const label = typeof args?.operation === 'string' && operations.get(args.operation);
    return label ? `fgis_request · ${label}` : 'fgis_request';
  }
  if (cmd === 'project_save')
    return args?.id == null ? 'project_save · POST' : 'project_save · PUT';
  return commands.get(cmd);
}

export function traceDesktopRequest<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  pending: Promise<T>,
): Promise<T> {
  if (cmd === 'open_devtools') {
    return pending.then((result) => {
      diagnosticsUntil = performance.now() + 15 * 60_000;
      try {
        console.info(
          '[ЗNAK] ФГИС · Подробная диагностика включена на 15 минут в этом окне. Повторите запрос списка. Перед передачей журнала проверьте текст ошибки.',
        );
      } catch {
        /* Opening DevTools must not depend on the console. */
      }
      return result;
    });
  }
  const label = describe(cmd, args);
  if (!label) return pending;
  const started = performance.now();
  const fgis = fgisCommands.has(cmd);
  const http = cmd === 'workspace_request' || fgis;
  function log(ok: boolean, result?: T) {
    try {
      // Project commands return domain objects which can have their own status.
      const status = http ? (result as { status?: unknown } | undefined)?.status : undefined;
      const code =
        typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
          ? status
          : undefined;
      const outcome = code ? `HTTP ${code}` : ok ? 'OK' : 'Ошибка IPC';
      const message = `[ЗNAK] ${label} · ${outcome} · ${Math.round(performance.now() - started)} мс`;
      if (!ok || (code && code >= 400)) console.warn(message);
      else console.info(message);
      if (fgis && args?.diagnostics === true && performance.now() < diagnosticsUntil) {
        const trace = (result as { trace?: HttpTrace } | undefined)?.trace;
        if (code && trace) {
          const text = details(trace, code, args);
          if (text) {
            if (code >= 400) console.warn(text);
            else console.info(text);
          }
        } else if (!ok) {
          console.warn(
            '[ЗNAK] ФГИС · HTTP-ответ недоступен. Подробности ошибки смотрите в приложении.',
          );
        }
      }
    } catch {
      // Diagnostics must never turn a completed submission into a failed one.
    }
  }
  return pending.then(
    (result) => {
      log(true, result);
      return result;
    },
    (error: unknown) => {
      log(false);
      throw error;
    },
  );
}
