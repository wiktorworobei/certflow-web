// Unverified JWT claims are hints for the UI. Only SRD can verify access.
function claims(input: string): Record<string, unknown> | undefined {
  const parts = input
    .trim()
    .replace(/^(?:Authorization:\s*)?Bearer\s+/i, '')
    .split('.');
  const payload = parts[1];
  if (
    parts.length !== 3 ||
    !parts[0] ||
    !parts[2] ||
    !payload ||
    payload.length > 32768 ||
    !/^[\w-]+={0,2}$/.test(payload)
  )
    return;
  try {
    const bytes = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const parsed: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(bytes, (ch) => ch.charCodeAt(0)),
      ),
    );
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    // Opaque bearer tokens and tokens without a readable expiry are also accepted.
  }
}

export const EXPIRY_WARNING_MS = 10 * 60 * 1000;

// Prevent accidentally forwarding a portal session JWT to SRD. A token that
// passes this check still needs to be authenticated by SRD.
export function isSfdSessionToken(input: string): boolean {
  const data = claims(input);
  return (
    data?.sub === 'token' &&
    typeof data.sessionId === 'string' &&
    data.sessionId.length > 0 &&
    typeof data.jti === 'string' &&
    data.jti.length > 0 &&
    !('iss' in data) &&
    !('system' in data)
  );
}

export function parseToken(input: string) {
  const token = input.trim().replace(/^(?:Authorization:\s*)?Bearer\s+/i, '');
  if (!/^[a-zA-Z0-9._~+/-]+=*$/.test(token) || /^Bearer$/i.test(token)) return '';
  return isSfdSessionToken(token) ? '' : token;
}

export function tokenFormatIssue(input: string) {
  return isSfdSessionToken(input)
    ? 'Это токен сеанса Госуслуг (SFD). Для деклараций нужен Bearer-токен СРД Росаккредитации.'
    : 'Проверьте формат токена.';
}

export function tokenExpiry(token: string): number | undefined {
  const exp = claims(token)?.exp;
  if (typeof exp === 'number' && Number.isFinite(exp) && Math.abs(exp) <= 8640000000000)
    return Math.floor(exp * 1000);
}

export function isExpiredToken(token: string, now = Date.now()) {
  const expiry = tokenExpiry(token);
  return expiry !== undefined && now >= expiry;
}

export function expiryState(expiry: number | undefined, now: number) {
  if (expiry === undefined) return 'unknown';
  if (expiry <= now) return 'expired';
  return expiry - now <= EXPIRY_WARNING_MS ? 'warning' : 'active';
}

export function differentAccount(previous: string, next: string) {
  const before = claims(previous);
  const after = claims(next);
  return ['iss', 'sub', 'system', 'orgId', 'org_id'].some((key) => {
    const a = before?.[key];
    const b = after?.[key];
    return a != null && b != null && a !== b;
  });
}
