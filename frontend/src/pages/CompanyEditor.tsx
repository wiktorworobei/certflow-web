import { useState, useEffect } from 'react';
import { useDispatch } from 'react-redux';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogActions,
  Chip,
  Divider,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { CorporateFareOutlined } from '@mui/icons-material';
import {
  api,
  companyUpdated,
  companiesLoaded,
  selectFirm,
  type CompanyRow,
  type AppDispatch,
  type CompanyProfile,
} from '../store';
import { ErrorState, Loading, Section, useNotify, useWorkspace } from '../common';
import { errorMessage } from '../types';

export function CompanyEditButton() {
  const { firm, user } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!firm || !user?.isProjectAdmin) return null;
  return (
    <>
      <Button
        variant="outlined"
        startIcon={<CorporateFareOutlined />}
        onClick={() => setOpen(true)}
      >
        Редактировать компанию
      </Button>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Редактировать компанию</DialogTitle>
        <DialogContent>
          {open && <CompanyForm id={firm.id} onBusy={setBusy} close={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CompanySettings() {
  const { firmId, user } = useWorkspace();
  const dispatch = useDispatch<AppDispatch>();
  const notify = useNotify();
  const {
    currentData: rows,
    error,
    refetch,
    isFetching,
  } = api.useCompaniesQuery(firmId, {
    skip: !user?.isProjectAdmin,
    refetchOnMountOrArgChange: true,
  });
  const [toggle, { isLoading, error: toggleError, reset }] = api.useSetCompanyActiveMutation();
  const [selected, setSelected] = useState<CompanyRow | null>(null);
  const [add, setAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  useEffect(() => {
    if (rows) dispatch(companiesLoaded(rows));
  }, [rows, dispatch]);
  if (!user?.isProjectAdmin) return null;
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (!rows) return <Loading />;
  const query = search.trim().toLowerCase();
  const visible = rows.filter(
    (c) =>
      c.isActive !== archived && (c.name.toLowerCase().includes(query) || c.inn.includes(query)),
  );
  const removed = rows.filter((c) => !c.isActive).length;
  async function changeStatus() {
    if (!selected || isLoading || !rows) return;
    const { id, isActive, name } = selected;
    const home = rows.find((c) => c.isMain && c.isActive);
    if (!home) return;
    try {
      await toggle({ firmId, id, active: !isActive }).unwrap();
      setSelected(null);
      if (id === firmId) dispatch(selectFirm(home.id));
      const next = rows.map((c) => (c.id === id ? { ...c, isActive: !isActive } : c));
      dispatch(companiesLoaded(next));
      if (id !== firmId) dispatch(api.util.updateQueryData('companies', firmId, () => next));
      notify(`Компания «${name}» ${isActive ? 'удалена' : 'восстановлена'}`);
    } catch {
      /* The confirmation shows the server error. */
    }
  }
  return (
    <Box
      sx={{
        display: 'grid',
        gap: 3,
        alignItems: 'start',
        gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.4fr) minmax(340px, 1fr)' },
      }}
    >
      <Section
        title="Компании проекта"
        actions={
          <Button variant="contained" disabled={busy || isFetching} onClick={() => setAdd(true)}>
            Создать компанию
          </Button>
        }
      >
        <Stack spacing={2}>
          <TextField
            fullWidth
            size="small"
            label="Поиск по названию или ИНН"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              size="small"
              variant={!archived ? 'contained' : 'outlined'}
              onClick={() => setArchived(false)}
            >
              Действующие · {rows.length - removed}
            </Button>
            <Button
              size="small"
              variant={archived ? 'contained' : 'outlined'}
              onClick={() => setArchived(true)}
            >
              Удалённые · {removed}
            </Button>
          </Stack>
          {!visible.length && (
            <Typography color="text.secondary">
              {query ? 'Компании не найдены' : 'Удалённых компаний нет'}
            </Typography>
          )}
          <Stack divider={<Divider />}>
            {visible.map((c) => (
              <Stack
                key={c.id}
                direction={{ xs: 'column', sm: 'row' }}
                alignItems={{ sm: 'center' }}
                spacing={1}
                sx={{ py: 1.75 }}
              >
                <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography fontWeight={650}>{c.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {c.inn ? 'ИНН ' + c.inn : 'ИНН не указан'} · Участников {c.memberCount}
                  </Typography>
                  {c.isMain && <Chip size="small" label="Основная" sx={{ mt: 1 }} />}
                </Box>
                <Stack direction="row" alignItems="center" spacing={0.5}>
                  {c.isActive &&
                    (firmId === c.id ? (
                      <Chip size="small" color="primary" variant="outlined" label="Выбрана" />
                    ) : (
                      <Button
                        size="small"
                        disabled={busy}
                        aria-label={'Редактировать · ' + c.name}
                        onClick={() => dispatch(selectFirm(c.id))}
                      >
                        Редактировать
                      </Button>
                    ))}
                  {!c.isMain && (
                    <Button
                      size="small"
                      disabled={busy || isFetching}
                      color={c.isActive ? 'error' : 'primary'}
                      aria-label={(c.isActive ? 'Удалить · ' : 'Восстановить · ') + c.name}
                      onClick={() => {
                        reset();
                        setSelected(c);
                      }}
                    >
                      {c.isActive ? 'Удалить' : 'Восстановить'}
                    </Button>
                  )}
                </Stack>
              </Stack>
            ))}
          </Stack>
        </Stack>
      </Section>
      <Section
        title="Реквизиты компании"
        subtitle="Здесь можно изменить компанию, выбранную в верхней панели."
      >
        <CompanyForm key={firmId} id={firmId} onBusy={setBusy} />
      </Section>
      <Dialog open={add} onClose={() => !busy && setAdd(false)} fullWidth maxWidth="sm">
        <DialogTitle>Новая компания</DialogTitle>
        <DialogContent>
          {add && (
            <CompanyForm
              id={firmId}
              creating
              onBusy={setBusy}
              close={() => {
                setAdd(false);
                setSearch('');
                setArchived(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!selected}
        onClose={() => !isLoading && setSelected(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ overflowWrap: 'anywhere' }}>
          {selected?.isActive ? 'Удалить' : 'Восстановить'} компанию «{selected?.name}»?
        </DialogTitle>
        <DialogContent>
          <Typography>
            {selected?.isActive
              ? 'Участники выйдут из системы и потеряют доступ. Документы и состав команды сохранятся. Компанию можно восстановить в разделе «Удалённые».'
              : 'Участники снова смогут войти в компанию со своими прежними правами.'}
          </Typography>
          {selected?.id === firmId && (
            <Typography sx={{ mt: 1 }}>Вы переключитесь на основную компанию проекта.</Typography>
          )}
          {toggleError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorMessage(toggleError)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={isLoading} onClick={() => setSelected(null)}>
            Отмена
          </Button>
          <Button
            variant="contained"
            disabled={isLoading}
            color={selected?.isActive ? 'error' : 'primary'}
            onClick={changeStatus}
          >
            {selected?.isActive ? 'Удалить компанию' : 'Восстановить компанию'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function CompanyForm({
  id,
  creating = false,
  close,
  onBusy,
}: {
  id: string;
  creating?: boolean;
  close?: () => void;
  onBusy?: (v: boolean) => void;
}) {
  const { currentData, isFetching, error, refetch } = api.useCompanyProfileQuery(id, {
    skip: creating,
    refetchOnMountOrArgChange: true,
  });
  const [create, createState] = api.useCreateCompanyMutation();
  const [update, updateState] = api.useUpdateCompanyMutation();
  const { isLoading, error: saveError, reset } = creating ? createState : updateState;
  const initial = creating ? { id, name: '', inn: '' } : currentData;
  const [draft, setDraft] = useState<CompanyProfile | null>(null);
  const [original, setOriginal] = useState<CompanyProfile | null>(null);
  const notify = useNotify();
  const dispatch = useDispatch<AppDispatch>();
  const fields = draft ?? initial;
  const before = original ?? initial;
  const conflict = !creating && saveError && 'status' in saveError && saveError.status === 409;
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (!fields || !before || isFetching) return <Loading />;
  const name = fields.name.trim();
  const inn = fields.inn.trim();
  const validInn = !inn || /^[0-9]{10}([0-9]{2})?$/.test(inn);
  const dirty = name !== before.name || inn !== before.inn;
  const canSave = dirty && !!name && validInn && !isLoading && !conflict;

  function discard() {
    setDraft(null);
    setOriginal(null);
    reset();
  }
  function change(key: 'name' | 'inn', value: string) {
    if (!fields) return;
    if (!original && currentData) setOriginal(currentData);
    setDraft({ ...fields, [key]: value });
    if (!conflict) reset();
  }
  return (
    <Stack
      component="form"
      spacing={2.5}
      sx={{ pt: 1 }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!canSave) return;
        onBusy?.(true);
        try {
          if (creating) {
            const added = await create({ id, name, inn }).unwrap();
            dispatch(
              api.util.updateQueryData('companies', id, (rows) => {
                rows.push(added);
              }),
            );
            notify(`Компания «${added.name}» создана`);
            close?.();
            return;
          }
          const company = await update({ id, name, inn, original: before }).unwrap();
          dispatch(companyUpdated(company));
          dispatch(api.util.updateQueryData('companyProfile', id, () => company));
          dispatch(
            api.util.updateQueryData('companies', id, (rows) => {
              const item = rows.find((c) => c.id === id);
              if (item) Object.assign(item, company);
            }),
          );
          discard();
          notify('Реквизиты компании сохранены');
          close?.();
        } catch {
          /* The form keeps the input and shows the server error. */
        } finally {
          onBusy?.(false);
        }
      }}
    >
      <TextField
        fullWidth
        required
        label="Название компании"
        autoComplete="organization"
        value={fields.name}
        inputProps={{ maxLength: 300 }}
        disabled={isLoading}
        onChange={(e) => change('name', e.target.value)}
        error={!!draft && !name}
        helperText={draft && !name ? 'Укажите название компании' : undefined}
      />
      <TextField
        fullWidth
        label="ИНН"
        autoComplete="off"
        disabled={isLoading}
        value={fields.inn}
        inputProps={{ inputMode: 'numeric', maxLength: 12 }}
        onChange={(e) => change('inn', e.target.value)}
        error={!validInn}
        helperText={
          validInn
            ? 'Необязательно. 10 цифр для организации или 12 для ИП.'
            : 'Введите 10 или 12 цифр без пробелов.'
        }
      />
      <Typography variant="body2" color="text.secondary">
        {creating ? (
          'Добавить участников можно будет в разделе «Команда».'
        ) : (
          <>
            Изменения увидят все участники компании. Реквизиты в уже созданных документах и
            настройках Честного знака сохранятся.
          </>
        )}
      </Typography>
      {saveError && (
        <Alert
          severity={conflict ? 'warning' : 'error'}
          action={
            conflict ? (
              <Button
                color="inherit"
                onClick={async () => {
                  discard();
                  const result = await refetch();
                  if (result.data && !result.error) dispatch(companyUpdated(result.data));
                }}
              >
                Обновить
              </Button>
            ) : undefined
          }
        >
          {errorMessage(saveError)}
        </Alert>
      )}
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} justifyContent="flex-end" spacing={1}>
        {(close || dirty) && (
          <Button disabled={isLoading} onClick={close ?? discard}>
            Отмена
          </Button>
        )}
        <Button type="submit" variant="contained" disabled={!canSave}>
          {isLoading ? 'Сохраняем…' : creating ? 'Создать компанию' : 'Сохранить изменения'}
        </Button>
      </Stack>
    </Stack>
  );
}
