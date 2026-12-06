import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { TextField } from '@mui/material';
import { Outlet } from 'react-router-dom';
import { invoke, isDesktop } from '../desktopRuntime';
import { validSessionCookie } from './sessionCookie';
import { differentAccount, isExpiredToken } from './tokenExpiry';

type Credentials = { token: string; sessionCookie: string };
const Session = createContext<
  | (Credentials & {
      setCredentials: (token: string, sessionCookie: string) => void;
      renewToken: (previous: string, next: string) => boolean;
      credentialScope: number;
    })
  | null
>(null);

function clearNativeSession() {
  if (isDesktop) void invoke('clear_fgis_session').catch(() => {});
}

// The route is keyed by project user and firm. Only the optional manual seed
// reaches React. Cookies received from SRD stay inside the native client.
export function FgisSession() {
  const [credentials, set] = useState<Credentials>({ token: '', sessionCookie: '' });
  const [credentialScope, resetScope] = useState(0);
  useEffect(() => {
    clearNativeSession();
    return clearNativeSession;
  }, []);
  const session = useMemo(() => {
    function setCredentials(token: string, sessionCookie: string) {
      if (credentials.token === token && credentials.sessionCookie === sessionCookie) return;
      if (credentials.token && credentials.token !== token) resetScope((scope) => scope + 1);
      if (
        (credentials.token && token !== credentials.token) ||
        (credentials.sessionCookie && !sessionCookie)
      )
        clearNativeSession();
      set({ token, sessionCookie });
    }
    function renewToken(previous: string, next: string) {
      if (
        !previous ||
        previous !== credentials.token ||
        !next ||
        previous === next ||
        isExpiredToken(next) ||
        differentAccount(previous, next)
      )
        return false;
      clearNativeSession();
      set({ token: next, sessionCookie: '' });
      return true;
    }
    return { ...credentials, setCredentials, renewToken, credentialScope };
  }, [credentials, credentialScope]);
  return (
    <Session.Provider value={session}>
      <Outlet />
    </Session.Provider>
  );
}

export function useFgisSession() {
  const session = useContext(Session);
  if (!session) throw new Error('Раздел деклараций недоступен.');
  return session;
}

export function SessionCookieField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const invalid = !validSessionCookie(value);
  return (
    <TextField
      type="password"
      label="session-cookie (необязательно)"
      value={value}
      disabled={disabled}
      autoComplete="off"
      inputProps={{ spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' }}
      onChange={(e) => onChange(e.target.value)}
      error={invalid}
      helperText={
        invalid
          ? 'Вставьте только значение или session-cookie=значение без других заголовков.'
          : 'Можно оставить пустым. Приложение запомнит cookie из ответа ФГИС до конца сеанса.'
      }
    />
  );
}
