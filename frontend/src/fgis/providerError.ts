// Free-text provider errors are displayed to the caller only, never copied to the journal.
export function safeMessage(value: unknown, token: string, cookie = '') {
  if (typeof value !== 'string') return '';
  let message = value.trim();
  if (/^\s*<(?:!doctype|html|body)\b/i.test(message)) return '';
  for (const secret of [token, cookie.trim().replace(/^session-cookie=/i, '')]) {
    if (secret) message = message.replaceAll(secret, '[скрыто]');
  }
  return message
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [скрыто]')
    .replace(
      /\b(?:(?:set-)?cookie|session[-_]?cookie|authorization|x-fgis-token|access[_-]?token|refresh[_-]?token)\s*["']?\s*[:=][^\r\n]*/gi,
      '[скрыто]',
    )
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[скрыто]')
    .slice(0, 2048);
}

export function providerError(
  status: number,
  body: string,
  token: string,
  write = false,
  cookie = '',
) {
  let message = '';
  try {
    const data = JSON.parse(body);
    message =
      safeMessage(data?.message, token, cookie) ||
      safeMessage(data?.detail, token, cookie) ||
      safeMessage(data?.description, token, cookie) ||
      safeMessage(data?.title, token, cookie);
  } catch {
    // Gateways can return HTML. Never display it as an SRD message.
  }
  let hint = '';
  if (write && (status < 400 || status >= 500 || status === 408))
    hint = 'Результат не подтверждён. Перед повторной отправкой сверьте декларацию в реестре ФГИС.';
  else if (status === 401) hint = 'Обновите токен ФГИС. Повторите действие после входа.';
  else if (status === 403)
    hint =
      'Проверьте права организации и сетевой доступ к ФГИС. При необходимости откройте диагностику в F12.';
  else if (status === 429) hint = 'Превышен лимит запросов. Подождите перед следующей попыткой.';
  else if (status === 408 || status === 504)
    hint = 'Истекло время ожидания ответа ФГИС. Проверьте подключение.';
  else if (status >= 500) hint = 'ФГИС временно недоступна. Повторите проверку позже.';
  else if (!message && status === 404) hint = 'Декларация не найдена.';
  return (
    [...new Set([message, hint].filter(Boolean))].join(' ') || 'Запрос отклонён. Проверьте данные.'
  );
}
