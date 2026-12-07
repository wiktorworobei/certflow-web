import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { parseToken } from './declarations';
import { useFgisSession } from './FgisSession';
import { differentAccount, expiryState, tokenExpiry, tokenFormatIssue } from './tokenExpiry';

// A suspended WebView may miss a timer. Always check the clock again on focus.
export function useExpiredToken(token: string) {
  const expiry = useMemo(() => tokenExpiry(token), [token]);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (expiry === undefined) return;
    let timer: number | undefined;
    function check() {
      window.clearTimeout(timer);
      const remaining = expiry! - Date.now();
      if (remaining > 0) timer = window.setTimeout(check, Math.min(remaining, 2147483647));
      refresh((value) => value + 1);
    }
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expiry]);
  return expiry !== undefined && expiry <= Date.now();
}

function RenewToken({ token, close }: { token: string; close: () => void }) {
  const { renewToken } = useFgisSession();
  const [input, setInput] = useState('');
  const [checked, setChecked] = useState(false);
  const next = parseToken(input);
  const expired = useExpiredToken(next);
  const issue = !input.trim()
    ? ''
    : !next
      ? tokenFormatIssue(input)
      : next === token
        ? 'Введите новый токен.'
        : expired
          ? 'Срок действия нового токена уже истёк.'
          : differentAccount(token, next)
            ? 'Это другой кабинет. Для смены кабинета завершите редактирование и очистите токен.'
            : '';
  return (
    <Dialog open onClose={close} fullWidth maxWidth="xs" aria-labelledby="fgis-renew-title">
      <DialogTitle id="fgis-renew-title">Обновить токен ФГИС</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2">
            Вставьте новый токен того же кабинета. Введённые данные останутся в форме. Старые cookie
            будут сброшены.
          </Typography>
          <TextField
            type="password"
            label="Новый токен ФГИС"
            autoComplete="off"
            value={input}
            inputProps={{ spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' }}
            onChange={(event) => {
              setInput(event.target.value);
              setChecked(false);
            }}
            error={!!issue}
            helperText={issue || 'Можно вставить с префиксом Bearer или без него.'}
          />
          <FormControlLabel
            control={<Checkbox checked={checked} onChange={(_, value) => setChecked(value)} />}
            label="Это тот же пользователь и та же организация"
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Отмена</Button>
        <Button
          variant="contained"
          disabled={!next || !!issue || !checked}
          onClick={() => {
            if (renewToken(token, next)) close();
          }}
        >
          Применить токен
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function TokenStatus({
  token,
  allowRenewal = false,
  disabled = false,
}: {
  token: string;
  allowRenewal?: boolean;
  disabled?: boolean;
}) {
  const [renew, setRenew] = useState(false);
  const expiry = useMemo(() => tokenExpiry(token), [token]);
  const [, tick] = useState(0);
  useEffect(() => {
    setRenew(false);
    if (expiry === undefined || expiry <= Date.now()) return;
    function refresh() {
      tick((value) => value + 1);
      if (expiry! <= Date.now()) window.clearInterval(timer);
    }
    const timer = window.setInterval(refresh, 1000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [expiry, token]);
  if (!token) return null;
  const now = Date.now();
  const state = expiryState(expiry, now);
  const seconds = Math.max(0, Math.ceil(((expiry ?? now) - now) / 1000));
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
  const warning = state === 'warning' || state === 'expired';
  return (
    <Stack direction="row" alignItems="center" gap={1} useFlexGap flexWrap="wrap">
      {warning ? (
        <Alert
          severity={state === 'expired' ? 'error' : 'warning'}
          sx={{ flex: '1 1 230px', py: 0 }}
        >
          {state === 'expired' ? (
            'Срок действия токена ФГИС истёк. Укажите новый токен.'
          ) : (
            <>
              Токен ФГИС скоро истечёт. Осталось <strong aria-live="off">{time}</strong>
            </>
          )}
        </Alert>
      ) : (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ flex: '1 1 180px', fontVariantNumeric: 'tabular-nums' }}
        >
          {state === 'unknown'
            ? 'Срок действия токена не указан.'
            : 'До истечения токена ФГИС · ' + time}
        </Typography>
      )}
      {allowRenewal && (
        <Button size="small" disabled={disabled} onClick={() => setRenew(true)}>
          Обновить токен
        </Button>
      )}
      {renew && !disabled && <RenewToken token={token} close={() => setRenew(false)} />}
    </Stack>
  );
}
