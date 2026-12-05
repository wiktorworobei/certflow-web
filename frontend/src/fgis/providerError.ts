// Provider errors can contain request details. Only the message belongs in the UI.
export function providerError(status: number, body: string, token: string, write = false) {
  let message = '';
  try {
    const value: unknown = JSON.parse(body)?.message;
    if (typeof value === 'string') {
      message = value.trim();
      if (token) message = message.replaceAll(token, '[скрыто]');
      message = message
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [скрыто]')
        .replace(/\b(?:(?:set-)?cookie|session[-_]?cookie)\s*[:=][^\r\n]*/gi, '[скрыто]')
        .slice(0, 2048);
    }
  } catch {
    // An empty response or an HTML gateway error should keep the HTTP status and a local hint.
  }
  if (write && (status < 400 || status >= 500 || status === 408))
    return [message, 'Проверьте декларацию в кабинете перед повторной отправкой.']
      .filter(Boolean)
      .join(' ');
  if (message) return message;
  if (status === 403)
    return 'Доступ запрещён. Для диагностики откройте F12 → Console и повторите запрос списка.';
  if (status === 401) return 'Проверьте токен и права доступа.';
  return status === 404 ? 'Декларация не найдена.' : 'Запрос отклонён. Проверьте данные.';
}
