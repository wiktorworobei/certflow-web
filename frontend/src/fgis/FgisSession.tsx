import { createContext, useContext, useState } from 'react';
import { Outlet } from 'react-router-dom';

// The declaration editor and SRD registry share a token only while this route is mounted.
const Session = createContext<{ token: string; setToken: (value: string) => void } | null>(null);

export function FgisSession() {
  const [token, setToken] = useState('');
  return (
    <Session.Provider value={{ token, setToken }}>
      <Outlet />
    </Session.Provider>
  );
}

export function useFgisSession() {
  const session = useContext(Session);
  if (!session) throw new Error('Раздел деклараций недоступен.');
  return session;
}
