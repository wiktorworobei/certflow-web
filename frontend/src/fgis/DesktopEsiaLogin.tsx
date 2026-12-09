import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack, TextField, Typography } from '@mui/material';
import { LockOutlined } from '@mui/icons-material';
import { invoke, isDesktop } from '../desktopRuntime';
import { requestEsiaFromBrowser, type Operation } from './browserEsia';
import { isExpiredToken, parseToken } from './tokenExpiry';
import { readEsiaStep, type MaxChallenge } from './esiaMax';

const messages = new Map([
  [
    'ESIA_BROWSER',
    'Браузер не получил доступ к ответу ЕСИА. Проверьте сеть или используйте ЗNAK для Windows. Код MAX не подтверждён.',
  ],
  ['ESIA_CLOSED', 'Сеанс ЕСИА завершён. Начните вход заново.'],
  ['ESIA_BUSY', 'Дождитесь завершения предыдущего запроса в ЕСИА.'],
  ['ESIA_NETWORK', 'Нет ответа от ЕСИА. Проверьте подключение.'],
  ['ESIA_INVALID_RESPONSE', 'ЕСИА вернула ответ в неизвестном формате.'],
  ['ESIA_DENIED', 'ЕСИА отклонила запрос входа.'],
  ['ESIA_CREDENTIALS', 'Проверьте логин и пароль Госуслуг.'],
  ['ESIA_LIMIT', 'ЕСИА ограничила число попыток. Повторите вход позже.'],
  ['ESIA_CODE', 'Код MAX недействителен. Начните вход заново.'],
  ['ESIA_RENEW', 'Повторная отправка кода MAX недоступна. Начните вход заново.'],
]);

const recoveryMessages = new Map([
  ['ESIA_REDIRECT', 'ЕСИА перенаправила запрос.'],
  ['ESIA_HTML', 'Вместо данных для подтверждения ЕСИА вернула веб-страницу.'],
  ['ESIA_SESSION', 'ЕСИА не нашла действующий сеанс входа.'],
]);

function recoveryMessage(reason: unknown) {
  if (typeof reason !== 'string') return '';
  const match = /^(ESIA_REDIRECT|ESIA_HTML|ESIA_SESSION):([234]\d\d)$/.exec(reason);
  if (!match) return '';
  return `${recoveryMessages.get(match[1])} HTTP ${match[2]}.`;
}

function closeSession(flow: string | undefined) {
  if (flow && isDesktop)
    void invoke('esia_request', { flow, operation: { kind: 'close' } }).catch(() => {});
}

function countdown(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

export function DesktopEsiaLogin({
  onStart,
  onApiAccess,
  onSrdToken,
}: {
  onStart: () => void;
  onSrdToken: (token: string) => void;
  onApiAccess: () => void;
}) {
  const flow = useRef<string | undefined>(undefined);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<MaxChallenge>();
  const [now, setNow] = useState(Date.now);
  const [login, setLogin] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const browserRequest = useRef<AbortController | undefined>(undefined);

  useEffect(
    () => () => {
      browserRequest.current?.abort();
      closeSession(flow.current);
      flow.current = undefined;
    },
    [],
  );

  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  function reset() {
    browserRequest.current?.abort();
    browserRequest.current = undefined;
    closeSession(flow.current);
    flow.current = undefined;
    pending.current = false;
    setBusy(false);
    setChallenge(undefined);
    setLogin('');
    setCode('');
    setError('');
    setNotice('');
  }

  async function request(operation: Operation) {
    if (pending.current) return;
    if (operation.kind === 'login') {
      // A new sign-in must never reuse the previous account's SRD session.
      onStart();
      flow.current = crypto.randomUUID();
    }
    const id = flow.current;
    if (!id) return;
    pending.current = true;
    setBusy(true);
    setCode('');
    setError('');
    setNotice('');
    try {
      const controller = new AbortController();
      browserRequest.current = controller;
      const reply = isDesktop
        ? await invoke<{ action: string; srdToken?: string }>('esia_request', {
            flow: id,
            operation,
          })
        : await requestEsiaFromBrowser(operation, controller.signal);
      if (flow.current !== id) return;
      if (reply.action === 'SRD_CANDIDATE' && operation.kind !== 'renew') {
        const token = parseToken(reply.srdToken ?? '');
        if (!token || isExpiredToken(token)) throw 'ESIA_INVALID_RESPONSE';
        reset();
        onSrdToken(token);
        return;
      }
      const received = Date.now();
      const step = readEsiaStep(reply, received);
      if (step.kind === 'max' && step.invalidCode && operation.kind !== 'verify')
        throw 'ESIA_INVALID_RESPONSE';
      if (step.kind === 'max') {
        setNow(received);
        setChallenge(step);
      } else {
        reset();
        setNotice(
          reply.action === 'MAX_VERIFIED'
            ? 'Код MAX подтверждён. Доступ к декларациям пока не получен. Для него нужен токен СРД.'
            : 'ЕСИА запросила дополнительный этап входа. Приложение пока его не поддерживает.',
        );
      }
    } catch (reason) {
      if (flow.current !== id) return;
      reset();
      const message = recoveryMessage(reason);
      if (message) {
        setError(message + ' Начните вход заново.');
        return;
      }
      if (operation.kind === 'login') setLogin(operation.login);
      setError(
        (typeof reason === 'string' && messages.get(reason)) ||
          'Не удалось завершить запрос к ЕСИА. Начните вход заново.',
      );
    } finally {
      if (flow.current === id) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  const expires = challenge ? Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000)) : 0;
  const renew = challenge ? Math.max(0, Math.ceil((challenge.renewAt - now) / 1000)) : 0;
  const canVerify = challenge && expires > 0 && challenge.attempts > 0;
  return (
    <Stack spacing={2}>
      <div className="fgis-login-heading" aria-live="polite">
        <span className="fgis-key">
          <LockOutlined aria-hidden="true" />
        </span>
        <Typography variant="h5" component="h2">
          {challenge ? 'Подтверждение входа' : 'Вход во ФГИС'}
        </Typography>
      </div>
      {!notice && (
        <Typography variant="body2">
          {challenge
            ? 'Введите код из сообщения MAX.'
            : 'Введите данные Госуслуг. Запрос отправляется напрямую в ЕСИА.'}
        </Typography>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {!isDesktop && !challenge && !notice && !error && (
        <Alert severity="info">
          Вход в браузере может не сработать из-за ограничений ЕСИА или вашей сети. Сервер ЗNAK
          находится за пределами РФ, поэтому возможны ограничения при загрузке деклараций.
        </Alert>
      )}
      {notice ? (
        <>
          <Alert severity="info" role="status">
            {notice}
          </Alert>
          <Button variant="contained" onClick={onApiAccess}>
            Настроить доступ к СРД
          </Button>
          <Button onClick={reset}>Начать заново</Button>
        </>
      ) : challenge ? (
        <form
          key="max"
          className="fgis-fields"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (canVerify && Date.now() < challenge.expiresAt && code.length === challenge.length)
              void request({ kind: 'verify', code });
          }}
        >
          <TextField
            label="Код из MAX"
            autoFocus
            autoComplete="one-time-code"
            required
            disabled={busy || !canVerify}
            value={code}
            inputProps={{ inputMode: 'numeric', maxLength: challenge.length }}
            onChange={(event) =>
              setCode(event.target.value.replace(/\D/g, '').slice(0, challenge.length))
            }
            error={challenge.invalidCode && !code}
            helperText={challenge.invalidCode && !code ? 'Неверный код MAX.' : undefined}
          />
          <Typography variant="body2">
            {expires ? 'Код действует ' + countdown(expires) : 'Срок действия кода истёк.'}
            {' · Осталось попыток '}
            {challenge.attempts}
          </Typography>
          <Button
            type="submit"
            variant="contained"
            disabled={busy || !canVerify || code.length !== challenge.length}
          >
            Подтвердить код
          </Button>
          <Button
            type="button"
            variant="outlined"
            disabled={busy || renew > 0 || !challenge.renewals}
            onClick={() => void request({ kind: 'renew' })}
          >
            {!challenge.renewals
              ? 'Повторные отправки исчерпаны'
              : renew
                ? 'Повторная отправка через ' + countdown(renew)
                : 'Отправить код повторно'}
          </Button>
          <Button type="button" onClick={reset}>
            Изменить логин
          </Button>
        </form>
      ) : (
        <form
          key="password"
          className="fgis-fields"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const login = String(fields.get('login') ?? '').trim();
            const password = String(fields.get('password') ?? '');
            if (!login || !password) return setError('Введите логин и пароль.');
            void request({ kind: 'login', login, password });
            event.currentTarget.reset();
          }}
        >
          <TextField
            id="esia-login"
            name="login"
            label="Логин Госуслуг"
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            required
            autoComplete="off"
            placeholder="Телефон, почта или СНИЛС"
            disabled={busy}
            inputProps={{ spellCheck: false, autoCapitalize: 'none', maxLength: 256 }}
          />
          <TextField
            id="esia-password"
            name="password"
            label="Пароль Госуслуг"
            required
            type="password"
            autoComplete="off"
            disabled={busy}
            inputProps={{ maxLength: 1024 }}
          />
          <Button variant="contained" type="submit" disabled={busy}>
            {busy ? 'Отправляем запрос…' : 'Войти во ФГИС'}
          </Button>
          {busy && (
            <Button type="button" onClick={reset}>
              Отменить
            </Button>
          )}
        </form>
      )}
    </Stack>
  );
}
