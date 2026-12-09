export interface MaxChallenge {
  kind: 'max';
  invalidCode: boolean;
  length: number;
  attempts: number;
  expiresAt: number;
  renewals: number;
  renewAt: number;
}

type Step = MaxChallenge | { kind: 'continue-on-portal' };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function integer(value: unknown, min = 0, max = 86400) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('ЕСИА вернула некорректные параметры подтверждения.');
  return value;
}

// Never copy permission scopes, personal information or a provider token
// into UI state. Even a verified OTP is not proof of access to SRD.
export function readEsiaStep(reply: unknown, now: number): Step {
  if (!record(reply)) throw new Error('Некорректный ответ ЕСИА.');
  const mfa = reply.mfa_details;
  if (
    reply.action !== 'ENTER_MFA' ||
    !record(mfa) ||
    mfa.type !== 'MAX' ||
    (reply.failed && reply.failed !== 'INVALID_OTP_MAX')
  )
    return { kind: 'continue-on-portal' };
  const details = mfa.otp_max_details;
  if (!record(details) || typeof details.code_verified !== 'boolean')
    throw new Error('ЕСИА не вернула параметры кода MAX.');
  if (details.code_verified) return { kind: 'continue-on-portal' };
  return {
    kind: 'max',
    invalidCode: reply.failed === 'INVALID_OTP_MAX',
    length: integer(details.code_length, 1, 16),
    attempts: integer(details.verify_attempts_left),
    expiresAt: now + integer(details.verify_timeout_secs) * 1000,
    renewals: integer(details.renew_attempts_left),
    renewAt: now + integer(details.renew_timeout_secs) * 1000,
  };
}
