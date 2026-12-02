import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert,
  Autocomplete,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Pagination,
  TextField,
} from '@mui/material';
import { ErrorState, useWorkspace } from '../common';
import { crmApi, type Named, stageLabels, type Stage } from './crmApi';
import { errorMessage } from '../types';

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span className={`crm-stage crm-stage-${stage}`}>
      <i />
      {stageLabels[stage]}
    </span>
  );
}
export const currency = (value: number | null) =>
  value == null
    ? '—'
    : new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: 'RUB',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(value);
export const calendarDate = (value: string | null) =>
  value ? value.split('-').reverse().join('.') : '—';
export function crmCalendarDay(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
export function useDelayedText(value: string) {
  const [delayed, setDelayed] = useState(value.trim());
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value.trim()), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return delayed;
}
export function ListPages({
  page,
  total,
  pageSize,
  onChange,
}: {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.ceil(total / pageSize);
  return (
    <div className="crm-pages">
      <span>Всего записей · {total}</span>
      {pages > 1 && (
        <Pagination
          aria-label="Страницы списка"
          size="small"
          count={pages}
          page={page}
          onChange={(_, next) => onChange(next)}
        />
      )}
    </div>
  );
}
export function EntityPicker({
  kind,
  value,
  onChange,
  required,
  label,
}: {
  kind: 'accounts' | 'deals';
  value: Named | null;
  onChange: (value: Named | null) => void;
  required?: boolean;
  label: string;
}) {
  const { firmId } = useWorkspace();
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const search = useDelayedText(input);
  const args = { firmId, page: 1, pageSize: 25, search: search || undefined };
  const accounts = crmApi.useCrmAccountsQuery(args, { skip: !open || kind !== 'accounts' });
  const deals = crmApi.useCrmDealsQuery(args, { skip: !open || kind !== 'deals' });
  const query = kind === 'accounts' ? accounts : deals;
  const list: Named[] =
    kind === 'accounts'
      ? (accounts.currentData?.items ?? [])
      : (deals.currentData?.items ?? []).map((item) => ({ id: item.id, name: item.title }));
  const options = value && !list.some((item) => item.id === value.id) ? [value, ...list] : list;
  return (
    <div>
      <Autocomplete
        options={options}
        value={value}
        getOptionLabel={(item) => item.name}
        getOptionKey={(item) => item.id}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        filterOptions={(items) => items}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        loading={query.isFetching}
        loadingText="Поиск…"
        noOptionsText="Совпадений нет"
        onInputChange={(_, next, reason) => {
          if (reason === 'input' || reason === 'clear') setInput(next);
          else setInput('');
        }}
        onChange={(_, next) => onChange(next)}
        renderInput={(params) => <TextField {...params} label={label} required={required} />}
      />
      {open && query.isError && <ErrorState error={query.error} retry={query.refetch} />}
    </div>
  );
}
export function EditDialog({
  title,
  onClose,
  onSave,
  children,
  canSave,
}: {
  title: string;
  onClose: () => void;
  onSave: () => Promise<void>;
  children: ReactNode;
  canSave: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !canSave) return;
    setError('');
    setBusy(true);
    try {
      await onSave();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={() => {
        if (!busy) onClose();
      }}
      aria-label={title}
    >
      <form onSubmit={submit}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <fieldset disabled={busy} className="crm-form">
            {children}
          </fieldset>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !canSave}>
            {busy ? 'Сохраняем…' : 'Сохранить'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
