import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { useWorkspace } from '../common';
import { isDesktop } from '../desktopRuntime';
import { failureMessage, listBody, sendRequest } from './declarations';
import { useFgisSession } from './FgisSession';
import { readList } from './registryData';
import { isExpiredToken } from './tokenExpiry';

type Result = { ok: boolean; text: string };

export function ConnectionCheck({ token, disabled }: { token: string; disabled: boolean }) {
  const { firmId } = useWorkspace();
  const { sessionCookie } = useFgisSession();
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(undefined);
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [token, sessionCookie, firmId]);
  async function check() {
    if (pending.current || disabled || !token || isExpiredToken(token)) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setBusy(true);
    setResult(undefined);
    const start = performance.now();
    try {
      const { status, data } = await sendRequest(
        firmId,
        token,
        'list',
        '',
        JSON.stringify(listBody),
        signal,
        sessionCookie,
      );
      if (signal.aborted) return;
      const ok = !!readList(data);
      const elapsed = Math.round(performance.now() - start);
      const route = isDesktop ? 'С этого компьютера' : 'Через сервер ЗNAK';
      const text = ok
        ? 'ФГИС доступна. Токен принят.'
        : 'Получен ответ без списка деклараций. Доступ не подтверждён.';
      setResult({ ok, text: text + ' ' + route + ' · HTTP ' + status + ' · ' + elapsed + ' мс' });
    } catch (reason) {
      if (!signal.aborted) setResult({ ok: false, text: failureMessage(reason) });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <Stack gap={1}>
      <Button
        type="button"
        variant="outlined"
        disabled={disabled || busy}
        onClick={() => void check()}
      >
        {busy ? 'Проверяем доступ к ФГИС…' : 'Проверить подключение к ФГИС'}
      </Button>
      {result && (
        <Alert role="status" severity={result.ok ? 'success' : 'error'}>
          {result.text}
        </Alert>
      )}
    </Stack>
  );
}
