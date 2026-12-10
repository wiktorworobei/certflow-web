import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack, TextField, Typography } from '@mui/material';
import { apiClient, toHttpError } from '@marking/lib/honest-sign/httpClient';
import type { PersonalSetup } from '@marking/lib/honest-sign/authApiService';
import {
  cryptoProSignatureService,
  normalizeCmsSignature,
} from '@marking/lib/honest-sign/cryptoProSignatureService';
import { captureMarkingScope, assertMarkingScope } from '@marking/lib/workspace-scope';
import type { CertificateOption } from './types';

interface Info {
  configured: boolean;
  personal: boolean;
  source?: 'workstation' | 'certificate' | 'user' | 'company' | 'none';
  workstationSupported?: boolean;
  connectionInUse?: boolean;
  connectionHint?: string;
  hasDefault?: boolean;
  canRegister: boolean;
  omsId?: string;
  participantInn?: string;
  deviceName: string;
  profile: string;
}

export function certificateInn(subject = '') {
  // A certificate can contain both the employee's personal INN and the company's INN.
  const company = subject.match(
    /(?:^|[,;\n+])\s*(?:ИНН\s*ЮЛ|INNLE|(?:OID\.)?1\.2\.643\.100\.4)\s*=\s*"?(\d{10})(?!\d)/iu,
  );
  const own = subject.match(
    /(?:^|[,;\n+])\s*(?:ИНН|INN|(?:OID\.)?1\.2\.643\.3\.131\.1\.1)\s*=\s*"?(\d{12}|\d{10})(?!\d)/iu,
  );
  return company?.[1] ?? own?.[1] ?? '';
}

const endpoint = '/api/honest-sign/personal';
export function PersonalSetupPanel({
  selected,
  connecting,
  onConnect,
  onBusy,
  onReady,
}: {
  selected?: CertificateOption;
  connecting: boolean;
  onConnect: (settings?: PersonalSetup) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onReady: (thumbprint: string) => void;
}) {
  const [info, setInfo] = useState<Info>();
  const [open, setOpen] = useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [address, setAddress] = useState('');
  const [connectionId, setConnection] = useState('');
  const [registered, setRegistered] = useState(false);
  const [retry, setRetry] = useState(0);
  const alive = useRef(false);
  const certificate = certificateInn(selected?.subjectName);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = true;
    apiClient
      .get<Info>(endpoint, {
        signal: controller.signal,
        headers: selected
          ? { 'X-Certificate-Thumbprint': selected.value.replace(/[^0-9a-f]/gi, '').toUpperCase() }
          : undefined,
      })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setInfo(data);
        setRegister(data.canRegister && !data.configured);
        setOpen(!data.configured || !!data.connectionInUse);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(toHttpError('Не удалось получить настройки СУЗ.', e).message);
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [selected?.value, retry]);
  useEffect(() => {
    onReady(info?.configured && !info.connectionInUse && !open && selected ? selected.value : '');
    return () => onReady('');
  }, [info, open, onReady, selected?.value]);
  if (!info)
    return error ? (
      <Alert severity="warning">
        {error}{' '}
        <Button
          onClick={() => {
            setError('');
            setRetry((n) => n + 1);
          }}
        >
          Повторить
        </Button>
      </Alert>
    ) : (
      <Typography variant="body2">Проверяем настройки СУЗ…</Typography>
    );
  if (!info.participantInn || !info.omsId)
    return (
      <Alert severity="warning">
        Сначала укажите ИНН и OMS ID в настройках подключения компании. Это может сделать
        администратор.
      </Alert>
    );
  const source =
    info.source === 'workstation'
      ? 'для этого браузера и сертификата'
      : info.source === 'certificate'
        ? 'для этого сертификата'
        : info.source === 'user' || info.personal
          ? 'для аккаунта'
          : 'общий для компании';
  const busy = connecting || working;
  const mismatch = !!certificate && !!info.participantInn && certificate !== info.participantInn;
  const valid =
    !!selected &&
    (register
      ? !!address.trim()
      : /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(connectionId.trim()));
  async function submit() {
    if (!selected || !info?.workstationSupported || !valid || busy) return;
    setError('');
    setWorking(true);
    onBusy(true);
    const scope = captureMarkingScope();
    try {
      if (!register) {
        await onConnect({
          connectionId: connectionId.trim(),
          omsId: info.omsId,
          participantInn: info.participantInn,
        });
        return;
      }
      const payload = JSON.stringify({ address: address.trim(), name: info.deviceName });
      const signature = normalizeCmsSignature(
        await cryptoProSignatureService.signAttached({
          thumbprint: selected.value,
          message: payload,
        }),
      );
      assertMarkingScope(scope);
      if (!alive.current) return;
      const { data } = await apiClient.post<{ connectionHint: string }>(endpoint + '/register', {
        payload,
        signature,
        certificateThumbprint: selected.value,
        omsId: info.omsId,
        participantInn: info.participantInn,
      });
      assertMarkingScope(scope);
      if (!alive.current) return;
      setInfo({
        ...info,
        source: 'workstation',
        connectionInUse: false,
        configured: true,
        canRegister: false,
        connectionHint: data.connectionHint,
      });
      setRegistered(true);
      setOpen(false);
      setRegister(false);
      await onConnect();
    } catch (e) {
      setError(
        toHttpError('Проверьте список устройств СУЗ перед повторной регистрацией.', e).message,
      );
    } finally {
      if (alive.current) {
        setWorking(false);
        onBusy(false);
      }
    }
  }
  return (
    <Stack spacing={1.5} sx={{ borderTop: '1px solid var(--border)', pt: 2 }}>
      <Typography fontWeight={650}>
        Устройство СУЗ · {info.profile === 'Sandbox' ? 'тестовый контур' : 'рабочий контур'}
      </Typography>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        ИНН компании — {info.participantInn}
        <br />
        OMS ID компании — {info.omsId}
        <br />
        {info.configured ? (
          <>
            Connection ID {source}
            {info.connectionHint && ' · …' + info.connectionHint}
          </>
        ) : selected ? (
          'Connection ID не задан. Выберите устройство ниже.'
        ) : (
          'Сначала выберите сертификат, чтобы настроить устройство.'
        )}
      </Typography>
      {mismatch && (
        <Alert severity="warning">
          ИНН в сертификате отличается от ИНН компании. Проверьте полномочия представителя.
        </Alert>
      )}
      {registered && (
        <Alert severity="info">
          СУЗ зарегистрировала устройство. Если вход не прошёл, повторите вход без повторной
          регистрации.
        </Alert>
      )}
      {info.connectionInUse && selected && (
        <Alert severity="warning">
          Это устройство СУЗ уже используется на другом рабочем месте. Для одновременной работы
          выберите другое устройство с отдельным Connection ID.
          <Button
            disabled={busy}
            onClick={() => {
              setInfo(undefined);
              setError('');
              setRetry((n) => n + 1);
            }}
          >
            Проверить снова
          </Button>
        </Alert>
      )}
      {!info.workstationSupported && selected && (
        <Alert severity="warning">
          Сервер ещё не поддерживает отдельные устройства для разных рабочих мест. Обновите сервер,
          чтобы сохранить подключение для этого браузера.
        </Alert>
      )}
      {info.configured && !open && (
        <Typography variant="body2" color="text.secondary">
          {selected
            ? 'Вход ещё не выполнен. КриптоПро на этом компьютере запросит две подписи выбранным сертификатом.'
            : 'Выберите сертификат, чтобы проверить, какое устройство будет использовано.'}
        </Typography>
      )}
      {info.workstationSupported && info.configured && !info.connectionInUse && (
        <Button variant="outlined" disabled={busy || !selected} onClick={() => setOpen(!open)}>
          {open ? 'Оставить текущее устройство' : 'Выбрать другое устройство СУЗ'}
        </Button>
      )}
      {info.workstationSupported && open && selected && (
        <>
          {info.source === 'workstation' && info.hasDefault && (
            <Button
              disabled={busy || !selected}
              onClick={() =>
                void onConnect({
                  connectionId: '',
                  useDefault: true,
                  omsId: info.omsId,
                  participantInn: info.participantInn,
                })
              }
            >
              Войти и вернуть устройство по умолчанию
            </Button>
          )}
          {info.canRegister ? (
            <Stack direction="row" spacing={1}>
              <Button
                disabled={busy}
                variant={register ? 'contained' : 'outlined'}
                onClick={() => {
                  setRegister(true);
                  setError('');
                }}
              >
                Новое устройство
              </Button>
              <Button
                disabled={busy}
                variant={!register ? 'contained' : 'outlined'}
                onClick={() => {
                  setRegister(false);
                  setError('');
                }}
              >
                Уже есть
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2">
              Скопируйте Connection ID из раздела «Управление заказами» → «Устройства» в Честном
              знаке.
            </Typography>
          )}
          {register ? (
            <>
              <TextField
                size="small"
                label="Адрес установки"
                value={address}
                disabled={busy}
                onChange={(e) => setAddress(e.target.value)}
                inputProps={{ maxLength: 512 }}
              />
              <Alert severity="info">
                В СУЗ будет создано устройство «{info.deviceName}». Вы подпишете адрес и имя
                устройства, затем подтвердите вход. Проверьте список устройств перед повтором.
              </Alert>
            </>
          ) : (
            <TextField
              size="small"
              label="Connection ID"
              value={connectionId}
              disabled={busy}
              onChange={(e) => setConnection(e.target.value)}
              helperText="После входа сервер запомнит устройство для этого профиля браузера и выбранного сертификата. На втором компьютере укажите другой Connection ID из той же СУЗ."
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <Button variant="contained" disabled={busy || !valid} onClick={submit}>
            {busy
              ? 'Подключаем…'
              : register
                ? 'Подписать и создать устройство'
                : 'Войти и сохранить подключение'}
          </Button>
        </>
      )}
    </Stack>
  );
}
