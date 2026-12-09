import { useState } from 'react';
import { useDispatch } from 'react-redux';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { CorporateFareOutlined } from '@mui/icons-material';
import { api, companyUpdated, type AppDispatch, type CompanyProfile } from '../store';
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
  const { firm, user } = useWorkspace();
  if (!firm || !user?.isProjectAdmin) return null;
  return (
    <Box sx={{ maxWidth: 680 }}>
      <Section
        title="Реквизиты компании"
        subtitle="Чтобы изменить другую компанию, выберите её в верхней панели."
      >
        <CompanyForm key={firm.id} id={firm.id} />
      </Section>
    </Box>
  );
}

function CompanyForm({
  id,
  close,
  onBusy,
}: {
  id: string;
  close?: () => void;
  onBusy?: (v: boolean) => void;
}) {
  const { currentData, isFetching, error, refetch } = api.useCompanyProfileQuery(id, {
    refetchOnMountOrArgChange: true,
  });
  const [update, { isLoading, error: saveError, reset }] = api.useUpdateCompanyMutation();
  const [draft, setDraft] = useState<CompanyProfile | null>(null);
  const [original, setOriginal] = useState<CompanyProfile | null>(null);
  const notify = useNotify();
  const dispatch = useDispatch<AppDispatch>();
  const fields = draft ?? currentData;
  const before = original ?? currentData;
  const conflict = saveError && 'status' in saveError && saveError.status === 409;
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
          const company = await update({ id, name, inn, original: before }).unwrap();
          dispatch(companyUpdated(company));
          dispatch(api.util.updateQueryData('companyProfile', id, () => company));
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
        error={!name}
        helperText={!name ? 'Укажите название компании' : undefined}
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
        Изменения увидят все участники компании. Реквизиты в уже созданных документах и настройках
        Честного знака сохранятся.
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
          {isLoading ? 'Сохраняем…' : 'Сохранить изменения'}
        </Button>
      </Stack>
    </Stack>
  );
}
