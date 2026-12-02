import { useState } from 'react';
import { Button, Checkbox, FormControlLabel, MenuItem, TextField } from '@mui/material';
import { ErrorState, useNotify, useWorkspace } from '../common';
import {
  crmApi,
  stageLabels,
  type Account,
  type Deal,
  type Named,
  type Stage,
  type Task,
} from './crmApi';
import { EditDialog, EntityPicker } from './CrmControls';

const emptyAccount = {
  name: '',
  inn: '',
  kpp: '',
  contactName: '',
  email: '',
  phone: '',
  notes: '',
};
export function AccountForm({
  record,
  onClose,
  onSaved,
}: {
  record?: Account;
  onClose: () => void;
  onSaved: (item: Account) => void;
}) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [version] = useState(record?.version ?? 0);
  const [draft, setDraft] = useState(
    () =>
      Object.fromEntries(
        Object.keys(emptyAccount).map((k) => [k, record?.[k as keyof typeof emptyAccount] ?? '']),
      ) as typeof emptyAccount,
  );
  const [save] = crmApi.useCrmSaveAccountMutation();
  const field = (name: keyof typeof emptyAccount) => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setDraft((prev) => ({ ...prev, [name]: e.target.value })),
  });
  return (
    <EditDialog
      title={record ? 'Изменить контрагента' : 'Новый контрагент'}
      onClose={onClose}
      canSave={!!draft.name.trim()}
      onSave={async () => {
        const result = await save({
          firmId,
          id: record?.id,
          data: { ...draft, version },
        }).unwrap();
        notify('Контрагент сохранён');
        onSaved(result);
      }}
    >
      <TextField
        label="Название контрагента"
        {...field('name')}
        autoFocus
        required
        inputProps={{ maxLength: 200 }}
      />
      <div className="crm-form-pair">
        <TextField
          label="ИНН"
          {...field('inn')}
          inputProps={{
            pattern: '([0-9]{10}|[0-9]{12})',
            maxLength: 12,
            inputMode: 'numeric',
            title: '10 цифр для организации или 12 для ИП',
          }}
        />
        <TextField label="КПП" {...field('kpp')} inputProps={{ maxLength: 9 }} />
      </div>
      <TextField
        label="Контактное лицо"
        {...field('contactName')}
        inputProps={{ maxLength: 200 }}
      />
      <div className="crm-form-pair">
        <TextField
          label="Электронная почта"
          type="email"
          {...field('email')}
          inputProps={{ maxLength: 254 }}
        />
        <TextField label="Телефон" type="tel" {...field('phone')} inputProps={{ maxLength: 50 }} />
      </div>
      <TextField
        label="Заметки"
        {...field('notes')}
        multiline
        minRows={2}
        inputProps={{ maxLength: 2000 }}
      />
    </EditDialog>
  );
}

export function DealForm({
  record,
  account,
  onClose,
  onSaved,
}: {
  record?: Deal;
  account?: Named;
  onClose: () => void;
  onSaved: (item: Deal) => void;
}) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [version] = useState(record?.version ?? 0);
  const [title, setTitle] = useState(record?.title ?? '');
  const [buyer, setBuyer] = useState<Named | null>(
    account ?? (record ? { id: record.accountId, name: record.accountName } : null),
  );
  const [newAccount, setNewAccount] = useState(false);
  const [stage, setStage] = useState<Stage>(record?.stage ?? 'Lead');
  const [amount, setAmount] = useState(record?.amount?.toString() ?? '');
  const [date, setDate] = useState(record?.expectedCloseDate ?? '');
  const [notes, setNotes] = useState(record?.notes ?? '');
  const [save] = crmApi.useCrmSaveDealMutation();
  const validAmount = !amount || /^\d{1,12}([.,]\d{1,2})?$/.test(amount);
  return (
    <>
      <EditDialog
        title={record ? 'Изменить сделку' : 'Новая сделка'}
        onClose={onClose}
        canSave={!!title.trim() && !!buyer && validAmount}
        onSave={async () => {
          if (!buyer) return;
          const result = await save({
            firmId,
            id: record?.id,
            data: {
              title: title.trim(),
              accountId: buyer.id,
              stage,
              amount: amount ? Number(amount.replace(',', '.')) : null,
              expectedCloseDate: date || null,
              notes,
              version,
            },
          }).unwrap();
          notify('Сделка сохранена');
          onSaved(result);
        }}
      >
        <TextField
          label="Название сделки"
          autoFocus
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          inputProps={{ maxLength: 200 }}
        />
        <div>
          <EntityPicker
            kind="accounts"
            label="Контрагент"
            required
            value={buyer}
            onChange={setBuyer}
          />
          <Button size="small" onClick={() => setNewAccount(true)}>
            Создать контрагента
          </Button>
        </div>
        <div className="crm-form-pair">
          <TextField
            select
            label="Этап"
            value={stage}
            onChange={(e) => setStage(e.target.value as Stage)}
          >
            {Object.entries(stageLabels).map(([key, label]) => (
              <MenuItem key={key} value={key}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Сумма, ₽"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={!validAmount}
            helperText={validAmount ? undefined : 'До 12 цифр и двух знаков после запятой'}
            inputProps={{ inputMode: 'decimal', maxLength: 15 }}
          />
        </div>
        <TextField
          label="Плановая дата закрытия"
          type="date"
          InputLabelProps={{ shrink: true }}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <TextField
          label="Заметки"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          multiline
          minRows={2}
          inputProps={{ maxLength: 2000 }}
        />
      </EditDialog>
      {newAccount && (
        <AccountForm
          onClose={() => setNewAccount(false)}
          onSaved={(item) => {
            setBuyer(item);
            setNewAccount(false);
          }}
        />
      )}
    </>
  );
}

export function TaskForm({
  record,
  deal,
  onClose,
  onSaved,
}: {
  record?: Task;
  deal?: Named;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [version] = useState(record?.version ?? 0);
  const [title, setTitle] = useState(record?.title ?? '');
  const [selectedDeal, setDeal] = useState<Named | null>(
    deal ?? (record?.dealId ? { id: record.dealId, name: record.dealTitle ?? '' } : null),
  );
  const [person, setPerson] = useState(record?.assigneeId ?? '');
  const [date, setDate] = useState(record?.dueDate ?? '');
  const [completed, setCompleted] = useState(record?.completed ?? false);
  const [notes, setNotes] = useState(record?.notes ?? '');
  const people = crmApi.useCrmAssigneesQuery(firmId);
  const [save] = crmApi.useCrmSaveTaskMutation();
  return (
    <EditDialog
      title={record ? 'Изменить задачу' : 'Новая задача'}
      onClose={onClose}
      canSave={!!title.trim()}
      onSave={async () => {
        await save({
          firmId,
          id: record?.id,
          data: {
            title: title.trim(),
            dealId: selectedDeal?.id ?? null,
            assigneeId: person || null,
            dueDate: date || null,
            completed,
            notes,
            version,
          },
        }).unwrap();
        notify('Задача сохранена');
        onSaved();
      }}
    >
      <TextField
        label="Название задачи"
        autoFocus
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        inputProps={{ maxLength: 200 }}
      />
      <EntityPicker kind="deals" label="Сделка" value={selectedDeal} onChange={setDeal} />
      <div className="crm-form-pair">
        <TextField
          select
          label="Ответственный"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
        >
          <MenuItem value="">Не назначен</MenuItem>
          {person && !people.currentData?.some((item) => item.id === person) && (
            <MenuItem value={person}>Текущий ответственный</MenuItem>
          )}
          {people.currentData?.map((item) => (
            <MenuItem key={item.id} value={item.id}>
              {item.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label="Срок задачи"
          type="date"
          InputLabelProps={{ shrink: true }}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      {people.isError && <ErrorState error={people.error} retry={people.refetch} />}
      <TextField
        label="Заметки"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        multiline
        minRows={2}
        inputProps={{ maxLength: 2000 }}
      />
      <FormControlLabel
        control={<Checkbox checked={completed} onChange={(_, value) => setCompleted(value)} />}
        label="Задача выполнена"
      />
    </EditDialog>
  );
}
