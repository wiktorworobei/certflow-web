// Accept one RFC 6265 value, never a pasted Cookie header or Set-Cookie attributes.
export function validSessionCookie(input: string) {
  const raw = input.replace(/^ +| +$/g, '');
  if (!raw) return true;
  const value = raw.replace(/^session-cookie=/, '');
  return value.length <= 4096 && /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/.test(value);
}
