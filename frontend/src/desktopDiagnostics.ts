// WebView2's Network panel cannot see HTTP requests made by Rust. Emit only
// fixed labels and numbers. Never pass an IPC object or exception to DevTools.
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
  const label = describe(cmd, args);
  if (!label) return pending;
  const started = performance.now();
  const http = [
    'workspace_request',
    'fgis_request',
    'fgis_list',
    'fgis_get',
    'submit_draft',
  ].includes(cmd);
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
