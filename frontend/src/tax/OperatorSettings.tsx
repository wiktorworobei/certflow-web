import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
} from '@mui/material';
import { useNotify, useWorkspace } from '../common';
import { errorMessage } from '../types';
import { fileBase64, guidPattern } from './FiscalUpload';
import {
  fiscalProfile,
  saveFiscalConnection,
  selectFiscalProfile,
  type FiscalConnection,
} from './taxApi';

type Provider = 'diadoc' | 'extern';
export function ProfileControl({
  connection,
  onSave,
}: {
  connection: FiscalConnection;
  onSave: () => void;
}) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [profile, setProfile] = useState(connection.profile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="tax-profile-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || profile === connection.profile) return;
        setBusy(true);
        setError('');
        try {
          await selectFiscalProfile(firmId, profile);
          notify('Контур для новых документов изменён');
          onSave();
        } catch (reason) {
          setError(errorMessage(reason));
        } finally {
          setBusy(false);
        }
      }}
    >
      <TextField
        label="Контур для новых документов"
        size="small"
        select
        value={profile}
        onChange={(e) => setProfile(e.target.value)}
      >
        <MenuItem value="Sandbox">Песочница</MenuItem>
        <MenuItem value="Production">Рабочий контур</MenuItem>
      </TextField>
      <Button type="submit" disabled={busy || profile === connection.profile}>
        Применить контур
      </Button>
      {error && <Alert severity="error">{error}</Alert>}
    </form>
  );
}
export function OperatorSettings({
  provider,
  connection,
  onClose,
  onSaved,
}: {
  provider: Provider;
  connection: FiscalConnection;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { firmId } = useWorkspace();
  const [inn, setInn] = useState((provider === 'diadoc' ? connection.diadocInn : connection.externInn) ?? connection.senderInn ?? '');
  const [kpp, setKpp] = useState((provider === 'diadoc' ? connection.diadocKpp : connection.externKpp) ?? connection.senderKpp ?? '');
  const [account, setAccount] = useState(
    (provider === 'diadoc' ? connection.diadocBoxId : connection.externAccountId) ?? '',
  );
  const [token, setToken] = useState('');
  const [certificate, setCertificate] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const notify = useNotify();
  const diadoc = provider === 'diadoc',
    header = diadoc ? 'Подключение Диадока' : 'Подключение Экстерна';
  const valid =
    /^(\d{10}|\d{12})$/.test(inn) &&
    guidPattern.test(account.trim()) &&
    (!certificate ||
      (/\.cer$/i.test(certificate.name) && certificate.size > 0 && certificate.size <= 75000));
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-label={header}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid || busy) return;
          setError('');
          setBusy(true);
          try {
            await saveFiscalConnection(firmId, connection.profile, provider, {
              inn,
              kpp,
              accountId: account.trim(),
              token: token.trim(),
              certificateBase64: certificate ? await fileBase64(certificate) : undefined,
            });
            setToken('');
            notify('Реквизиты подключения сохранены');
            onSaved();
          } catch (reason) {
            setError(errorMessage(reason));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle>{header}</DialogTitle>
        <DialogContent>
          <fieldset disabled={busy} className="tax-form">
            <p>{fiscalProfile(connection.profile)}</p>
            <TextField
              required
              label="ИНН отправителя"
              value={inn}
              onChange={(e) => setInn(e.target.value)}
              inputProps={{ maxLength: 12, inputMode: 'numeric' }}
            />
            <TextField
              label="КПП отправителя"
              value={kpp}
              onChange={(e) => setKpp(e.target.value.toUpperCase())}
              inputProps={{ maxLength: 9 }}
            />
            <TextField
              required
              label={diadoc ? 'GUID ящика отправителя' : 'GUID аккаунта Экстерна'}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
            <TextField
              label="Токен доступа"
              type="password"
              autoComplete="new-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              helperText="При повторной настройке оставьте пустым, чтобы сохранить текущий токен."
            />
            {!diadoc && (
              <label className="tax-file">
                <strong>Открытый сертификат отправителя</strong>
                <input
                  type="file"
                  accept=".cer"
                  onChange={(e) => setCertificate(e.target.files?.[0] ?? null)}
                />
                <small>
                  Открытый сертификат DER в файле .cer. При повторной настройке можно использовать сохранённый сертификат.
                </small>
              </label>
            )}
            {certificate &&
              (certificate.size > 75000 ||
                !certificate.size ||
                !/\.cer$/i.test(certificate.name)) && (
                <Alert severity="error">Выберите непустой сертификат DER .cer до 75 000 байт.</Alert>
              )}
            {error && <Alert severity="error">{error}</Alert>}
          </fieldset>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>
            Отмена
          </Button>
          <Button disabled={busy || !valid} variant="contained" type="submit">
            Сохранить реквизиты
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
