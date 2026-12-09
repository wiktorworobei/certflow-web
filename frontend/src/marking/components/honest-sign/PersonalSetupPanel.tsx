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
}: {
  selected?: CertificateOption;
  connecting: boolean;
  onConnect: (settings?: PersonalSetup) => Promise<void>;
  onBusy: (busy: boolean) => void;
}) {
  const [info, setInfo] = useState<Info>();
  const [open, setOpen] = useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [address, setAddress] = useState('');
  const [connectionId, setConnection] = useState('');
  const alive = useRef(false);
  const certificate = certificateInn(selected?.subjectName);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = true;
    apiClient
      .get<Info>(endpoint, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setInfo(data);
        setRegister(data.canRegister);
        setOpen(!data.configured);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(toHttpError('Не удалось получить настройки СУЗ.', e).message);
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, []);
  if (!info) return error ? <Alert severity="warning">{error}</Alert> : null;
  if (!info.participantInn || !info.omsId)
    return (
      <Alert severity="warning">
        Сначала укажите ИНН и OMS ID в настройках подключения компании. Это может сделать администратор.
      </Alert>
    );
  if (info.personal)
    return (
      <Alert severity="success">
        Личное подключение сохранено. Для входа выберите свой сертификат.
      </Alert>
    );
  const busy = connecting || working;
  const mismatch = !!certificate && !!info.participantInn && certificate !== info.participantInn;
  const valid = !!selected && (register ? !!address.trim() : !!connectionId.trim());
  async function submit() {
    if (!selected || !info || !valid || busy) return;
    setError('');
    setWorking(true);
    onBusy(true);
    const scope = captureMarkingScope();
    try {
      if (!register) {
        await onConnect({ connectionId: connectionId.trim() });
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
      await apiClient.post(endpoint + '/register', { payload, signature });
      assertMarkingScope(scope);
      if (!alive.current) return;
      setInfo({ ...info, personal: true, configured: true });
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
    <Stack spacing={2} sx={{ borderTop: '1px solid var(--border)', pt: 2 }}>
      {info.configured && (
        <Button variant="outlined" disabled={busy} onClick={() => setOpen(!open)}>
          {open ? 'Скрыть личные настройки' : 'Подключить своё устройство СУЗ'}
        </Button>
      )}
      {open && (
        <>
          <Typography fontWeight={650}>
            Личное подключение · {info.profile === 'Sandbox' ? 'тестовый контур' : 'рабочий контур'}
          </Typography>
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
              Откройте «Управление заказами» → «Устройства» в Честном знаке. Выберите отдельное
              устройство для ЗNAK или создайте его в СУЗ. После успешного входа реквизиты сохранятся
              автоматически.
            </Typography>
          )}
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            ИНН компании — {info.participantInn}<br />
            OMS ID компании — {info.omsId}
          </Typography>
          {mismatch && (
            <Alert severity="warning">
              ИНН в сертификате отличается от ИНН компании. Проверьте полномочия представителя.
            </Alert>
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
              helperText="Личный идентификатор соединения из раздела «Устройства» СУЗ заменит общий для вашей учётной записи."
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
