import { readEsiaStep } from './esiaMax';
import { readEsiaSrdToken } from './tokenExpiry';

export type Operation =
  | { kind: 'login'; login: string; password: string }
  | { kind: 'verify'; code: string }
  | { kind: 'renew' };

const endpoint = 'https://esia.gosuslugi.ru/aas/oauth2/api/login';
type Reply = { action: string; srdToken?: string; mfa_details?: unknown; failed?: string };
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// Do not route credentials through the project's HTTP client, request journal or an extension.
// Normal CORS and cookie rules apply. A denial must never trigger a proxy or silent retry.
export async function requestEsiaFromBrowser(
  operation: Operation,
  signal: AbortSignal,
): Promise<Reply> {
  const loggingIn = operation.kind === 'login';
  const verifying = operation.kind === 'verify';
  const url =
    loggingIn
      ? endpoint
      : verifying
        ? endpoint + '/otp-max/verify?' + new URLSearchParams({ code: operation.code })
        : endpoint + '/otp-max/renew';
  const timeout = AbortSignal.timeout(30000);
  const lifetime = AbortSignal.any([signal, timeout]);
  let response: Response;
  try {
    response = await fetch(url, {
      method: verifying ? 'GET' : 'POST',
      mode: 'cors',
      credentials: 'include',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: lifetime,
      ...(loggingIn
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ login: operation.login.trim(), password: operation.password }),
          }
        : {}),
    });
  } catch {
    throw signal.aborted ? 'ESIA_CLOSED' : 'ESIA_BROWSER';
  }
  if (response.status === 429) throw 'ESIA_LIMIT';
  if (response.status === 401 && loggingIn) throw 'ESIA_CREDENTIALS';
  const accepted = response.status === 200 || (loggingIn && response.status === 201);
  if (!accepted && !(verifying && response.status === 400)) throw 'ESIA_DENIED';
  const value: unknown = await response.json().catch(() => undefined);
  if (lifetime.aborted || !object(value)) throw 'ESIA_INVALID_RESPONSE';
  if (loggingIn) {
    switch (value.failed) {
      case 'INVALID_LOGIN_PASSWORD':
      case 'INVALID_LOGIN_OR_PASSWORD':
      case 'INVALID_CREDENTIALS':
      case 'INVALID_PASSWORD':
      case 'LOGIN_PASSWORD_INCORRECT':
        throw 'ESIA_CREDENTIALS';
      case 'SESSION_EXPIRED':
      case 'INVALID_SESSION':
      case 'SESSION_NOT_FOUND':
        throw `ESIA_SESSION:${response.status}`;
    }
  }
  const invalid = verifying && value.failed === 'INVALID_OTP_MAX';
  if ((!accepted || value.failed) && !invalid) throw 'ESIA_DENIED';
  const mfa = value.mfa_details;
  if (
    accepted &&
    operation.kind !== 'renew' &&
    value.failed == null &&
    value.action == null &&
    mfa == null
  ) {
    const srdToken = readEsiaSrdToken(value.token);
    if (srdToken) return { action: 'SRD_CANDIDATE', srdToken };
  }
  if (
    verifying &&
    !value.failed &&
    object(mfa) &&
    mfa.type === 'MAX' &&
    object(mfa.otp_max_details) &&
    mfa.otp_max_details.code_verified === true &&
    (!value.action || value.action === 'ENTER_MFA')
  ) {
    if (value.failed == null && (value.action == null || value.action === 'ENTER_MFA')) {
      const srdToken = readEsiaSrdToken(value.token);
      if (srdToken) return { action: 'SRD_CANDIDATE', srdToken };
    }
    return { action: 'MAX_VERIFIED' };
  }
  // Keep the provider's session, permissions and personal data out of application state.
  // Never treat a generic token or a verified MAX code as a declaration API credential.
  const step = readEsiaStep(value, Date.now());
  if (step.kind !== 'max') {
    if (invalid || !value.action) throw 'ESIA_INVALID_RESPONSE';
    return { action: 'CONTINUE' };
  }
  return { action: 'ENTER_MFA', mfa_details: mfa, failed: invalid ? 'INVALID_OTP_MAX' : undefined };
}
