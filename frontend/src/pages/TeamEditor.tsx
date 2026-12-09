import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { api } from '../store';
import { errorMessage, roleLabels, type Role, type TeamUser } from '../types';
import { useNotify, useWorkspace } from '../common';
import { isDesktop } from '../desktopRuntime';
import type { CrptEnvironment } from '../crpt/environment';

export function TeamEditor({ member, close }: { member: TeamUser; close: () => void }) {
  const { firm, firmId, user } = useWorkspace();
  const [tab, setTab] = useState('profile');
  const [targetFirmId, setTargetFirmId] = useState(firmId);
  const [profile, setProfile] = useState({
    displayName: member.displayName,
    email: member.email ?? '',
    role: member.role,
  });
  const [update, { isLoading: saving, error, reset }] = api.useUpdateMemberMutation();
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  const main = member.isProjectAdmin;
  const canTransfer = !!user?.isProjectAdmin && !main && member.id !== user.id;
  const moving = canTransfer && targetFirmId !== firmId;
  const destination = user?.firms.find((c) => c.id === targetFirmId);
  async function submit() {
    if (busy || saving || (moving && !destination)) return;
    try {
      await update({
        firmId,
        id: member.id,
        ...profile,
        ...(moving ? { targetFirmId } : {}),
      }).unwrap();
      notify(moving ? `Участник переведён в компанию «${destination?.name}»` : 'Профиль сохранён');
      close();
    } catch {
      /* The mutation exposes the error below. */
    }
  }
  return (
    <Dialog open onClose={() => !busy && !saving && close()} fullWidth maxWidth="sm">
      <DialogTitle sx={{ pb: 1 }}>
        {member.displayName}
        <Typography component="span" variant="body2" color="text.secondary" display="block">
          {member.userName} · {firm?.name}
        </Typography>
      </DialogTitle>
      {!isDesktop && (
        <Tabs
          sx={{ px: 3, borderBottom: '1px solid var(--border)' }}
          value={tab}
          onChange={(_, v) => setTab(v)}
        >
          <Tab value="profile" label="Профиль и доступ" disabled={saving || busy} />
          <Tab value="chz" label="Честный знак" disabled={saving || busy || moving} />
        </Tabs>
      )}
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1, display: tab === 'profile' ? 'flex' : 'none' }}>
          <TextField
            select
            fullWidth
            label="Компания"
            disabled={!canTransfer || saving}
            value={canTransfer ? targetFirmId : firmId}
            onChange={(event) => {
              setTargetFirmId(event.target.value);
              reset();
            }}
            helperText={
              main ? 'Администраторы проекта закреплены за основной компанией.' : undefined
            }
          >
            {user?.firms
              .filter((c) => canTransfer || c.id === firmId)
              .map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.name}
                  {c.inn ? ' · ' + c.inn : ''}
                </MenuItem>
              ))}
          </TextField>
          <TextField
            required
            disabled={saving}
            label="Имя и фамилия"
            value={profile.displayName}
            inputProps={{ maxLength: 150 }}
            onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
          />
          <TextField
            type="email"
            disabled={saving}
            label="Электронная почта"
            value={profile.email}
            inputProps={{ maxLength: 200 }}
            onChange={(e) => setProfile({ ...profile, email: e.target.value })}
          />
          <TextField
            select
            label="Роль"
            disabled={saving || main || member.id === user?.id}
            value={profile.role}
            onChange={(e) => setProfile({ ...profile, role: e.target.value as Role })}
          >
            {Object.entries(roleLabels).map(([v, label]) => (
              <MenuItem key={v} value={v}>
                {v === 'Admin'
                  ? main
                    ? 'Администратор проекта'
                    : 'Администратор компании'
                  : label}
              </MenuItem>
            ))}
          </TextField>
          {profile.role === 'Admin' && (
            <Alert severity={main ? 'warning' : 'info'}>
              {main
                ? 'Администратор проекта управляет всеми компаниями и их пользователями.'
                : 'Администратор управляет пользователями только этой компании.'}
            </Alert>
          )}
          {moving && (
            <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
              {destination ? (
                <>
                  Участник потеряет доступ к компании «{firm?.name}» и после повторного входа сможет
                  работать только в компании «{destination.name}». Все его сеансы завершатся.
                  Документы и настройки Честного знака останутся в прежней компании.
                </>
              ) : (
                'Компания больше недоступна. Выберите другую компанию.'
              )}
            </Alert>
          )}
          {error && <Alert severity="error">{errorMessage(error)}</Alert>}
        </Stack>
        {tab === 'chz' && <MemberConnection id={member.id} busy={busy} setBusy={setBusy} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy || saving}>
          Закрыть
        </Button>
        {tab === 'profile' && (
          <Button
            variant="contained"
            disabled={saving || !profile.displayName.trim() || (moving && !destination)}
            onClick={submit}
          >
            {moving ? 'Перевести участника' : 'Сохранить профиль'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function MemberConnection({
  id,
  busy,
  setBusy,
}: {
  id: string;
  busy: boolean;
  setBusy: (v: boolean) => void;
}) {
  const { firmId } = useWorkspace();
  const [environment, setEnvironment] = useState<CrptEnvironment>('production');
  const args = { id, firmId, environment };
  const {
    currentData: data,
    isFetching,
    error,
    refetch,
  } = api.useMemberConnectionQuery(args, { refetchOnMountOrArgChange: true });
  const [save] = api.useSaveMemberConnectionMutation();
  const [draft, setDraft] = useState<{
    omsId: string;
    connectionId: string;
    participantInn: string;
  } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const notify = useNotify();
  const fields = draft ?? data;
  async function apply(reset: boolean) {
    if (!fields || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const { omsId, connectionId, participantInn } = fields;
      await save({
        ...args,
        settings: reset ? null : { omsId, connectionId, participantInn },
      }).unwrap();
      setDraft(null);
      setConfirm(false);
      notify(reset ? 'Восстановлены настройки компании' : 'Подключение пользователя сохранено');
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack spacing={2} sx={{ pt: 1 }}>
      <TextField
        select
        label="Контур ЧЗ"
        disabled={busy}
        value={environment}
        onChange={(e) => {
          setDraft(null);
          setConfirm(false);
          setMessage('');
          setEnvironment(e.target.value as CrptEnvironment);
        }}
      >
        <MenuItem value="production">Рабочий</MenuItem>
        <MenuItem value="sandbox">Тестовый</MenuItem>
      </TextField>
      {error ? (
        <Alert severity="error" action={<Button onClick={refetch}>Повторить</Button>}>
          {errorMessage(error)}
        </Alert>
      ) : isFetching || !fields ? (
        <Typography>Загружаем настройки…</Typography>
      ) : (
        <>
          <Box>
            <Chip
              size="small"
              variant="outlined"
              label={
                data?.personal
                  ? 'Личное подключение'
                  : data?.connectionId
                    ? 'Настройки компании'
                    : 'Подключение не настроено'
              }
            />
          </Box>
          <Typography variant="body2" color="text.secondary">
            Сохранение изменит подключение только этого пользователя. Для входа он сам выберет свой
            сертификат.
          </Typography>
          {(['participantInn', 'omsId', 'connectionId'] as const).map((key) => (
            <TextField
              key={key}
              required
              label={
                { participantInn: 'ИНН участника', omsId: 'OMS ID', connectionId: 'Connection ID' }[
                  key
                ]
              }
              value={fields[key]}
              disabled={busy}
              autoComplete="off"
              onChange={(e) => {
                setMessage('');
                setConfirm(false);
                setDraft({ ...fields, [key]: e.target.value });
              }}
            />
          ))}
          <Typography variant="caption" color="text.secondary">
            В СУЗ откройте «Устройства». OMS ID указан над списком, Connection ID — в столбце
            «Идентификатор соединения».
          </Typography>
          {message && <Alert severity="error">{message}</Alert>}
          {confirm ? (
            <Alert severity="warning">
              Удалить личные настройки в этом контуре и завершить сеанс ЧЗ?
              <Stack direction="row">
                <Button disabled={busy} onClick={() => setConfirm(false)}>
                  Отмена
                </Button>
                <Button disabled={busy} onClick={() => apply(true)}>
                  Восстановить
                </Button>
              </Stack>
            </Alert>
          ) : (
            <Stack spacing={1}>
              <Button
                variant="contained"
                disabled={
                  busy ||
                  !fields.omsId.trim() ||
                  !fields.connectionId.trim() ||
                  !fields.participantInn.trim()
                }
                onClick={() => apply(false)}
              >
                Сохранить для пользователя
              </Button>
              {data?.personal && (
                <Button disabled={busy} onClick={() => setConfirm(true)}>
                  Вернуть настройки компании
                </Button>
              )}
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
