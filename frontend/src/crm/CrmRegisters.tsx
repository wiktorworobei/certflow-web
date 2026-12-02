import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
} from '@mui/material';
import { AddRounded, BusinessCenterOutlined, SearchRounded } from '@mui/icons-material';
import { EmptyState, ErrorState, Loading, useWorkspace } from '../common';
import {
  calendarDate,
  crmCalendarDay,
  currency,
  ListPages,
  StageBadge,
  useDelayedText,
} from './CrmControls';
import { crmApi, stageLabels, type Stage, type Task, type Named } from './crmApi';
import { TaskForm } from './CrmForms';

const pageSize = 20;
export const dealPath = (id: string) => `/crm?dealId=${encodeURIComponent(id)}`;
export const accountPath = (id: string) => `/crm?accountId=${encodeURIComponent(id)}`;
function SearchBox({
  value,
  setValue,
  label,
}: {
  value: string;
  setValue: (text: string) => void;
  label: string;
}) {
  return (
    <TextField
      className="crm-search"
      label={label}
      size="small"
      type="search"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      InputProps={{ endAdornment: <SearchRounded fontSize="small" /> }}
    />
  );
}

export function DealList({ accountId }: { accountId?: string }) {
  const { firmId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [input, setInput] = useState('');
  const [stage, setStage] = useState<Stage | ''>('');
  const search = useDelayedText(input);
  const result = crmApi.useCrmDealsQuery({
    firmId,
    accountId,
    page,
    pageSize,
    stage: stage || undefined,
    search: search || undefined,
  });
  const data = result.currentData;
  return (
    <>
      <div className="crm-filters">
        <SearchBox
          label="Найти сделку"
          value={input}
          setValue={(value) => {
            setInput(value);
            setPage(1);
          }}
        />
        <TextField
          select
          size="small"
          label="Этап сделки"
          value={stage}
          onChange={(e) => {
            setStage(e.target.value as Stage | '');
            setPage(1);
          }}
          SelectProps={{ displayEmpty: true }}
          InputLabelProps={{ shrink: true }}
        >
          <MenuItem value="">Все этапы</MenuItem>
          {Object.entries(stageLabels).map(([key, label]) => (
            <MenuItem key={key} value={key}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      </div>
      {result.isError ? (
        <ErrorState error={result.error} retry={result.refetch} />
      ) : !data ? (
        <Loading />
      ) : !data.items.length ? (
        <EmptyState
          title={input || stage ? 'Сделок по фильтрам нет' : 'Сделок пока нет'}
          text={
            input || stage
              ? 'Измените поисковый запрос или этап.'
              : 'Создайте сделку и укажите контрагента.'
          }
        />
      ) : (
        <>
          <div className="crm-table-scroll responsive-table">
            <table className="crm-table" aria-label="Сделки">
              <thead>
                <tr>
                  <th>Сделка</th>
                  <th>Этап</th>
                  <th>Сумма</th>
                  <th>Закрытие</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td className="responsive-table-title">
                      <Link className="crm-item crm-primary" to={dealPath(item.id)}>
                        {item.title}
                      </Link>
                      {!accountId && (
                        <Link className="crm-sub" to={accountPath(item.accountId)}>
                          {item.accountName}
                        </Link>
                      )}
                    </td>
                    <td data-label="Этап">
                      <StageBadge stage={item.stage} />
                    </td>
                    <td data-label="Сумма" className="crm-nowrap">
                      {currency(item.amount)}
                    </td>
                    <td data-label="Закрытие">{calendarDate(item.expectedCloseDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPages {...data} onChange={setPage} />
        </>
      )}
    </>
  );
}
export function AccountList() {
  const { firmId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [input, setInput] = useState('');
  const search = useDelayedText(input);
  const query = crmApi.useCrmAccountsQuery({ firmId, page, pageSize, search: search || undefined });
  const data = query.currentData;
  return (
    <>
      <div className="crm-filters">
        <SearchBox
          label="Найти контрагента"
          value={input}
          setValue={(value) => {
            setInput(value);
            setPage(1);
          }}
        />
      </div>
      {query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : !data ? (
        <Loading />
      ) : !data.items.length ? (
        <EmptyState
          title={input ? 'Контрагент не найден' : 'Контрагентов пока нет'}
          text={
            input
              ? 'Попробуйте другое название или ИНН.'
              : 'Добавьте организацию, чтобы вести её сделки и контакты.'
          }
        />
      ) : (
        <>
          <div className="crm-table-scroll responsive-table">
            <table className="crm-table" aria-label="Контрагенты">
              <thead>
                <tr>
                  <th>Контрагент</th>
                  <th>ИНН</th>
                  <th>Контактное лицо</th>
                  <th>Связь</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td className="responsive-table-title">
                      <Link className="crm-item crm-primary" to={accountPath(item.id)}>
                        {item.name}
                      </Link>
                    </td>
                    <td data-label="ИНН">{item.inn || '—'}</td>
                    <td data-label="Контактное лицо">{item.contactName || '—'}</td>
                    <td data-label="Связь">
                      {item.phone || '—'}
                      {item.email && <small>{item.email}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPages {...data} onChange={setPage} />
        </>
      )}
    </>
  );
}
function dateFilter(text: string | null) {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const time = Date.parse(text);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text ? text : '';
}
export function TaskList({ deal, onNew }: { deal?: Named; onNew?: () => void }) {
  const { firmId, canEdit } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const taskId = !deal ? params.get('taskId') : null;
  const linked = crmApi.useCrmTaskQuery({ firmId, id: taskId ?? '' }, { skip: !taskId });
  const [page, setPage] = useState(1);
  const [input, setInput] = useState('');
  const [dealStatus, setDealStatus] = useState('open');
  const [person, setPerson] = useState('');
  const [dealUntil, setDealUntil] = useState('');
  const completed = params.get('completed');
  const status = deal
    ? dealStatus
    : completed === 'true'
      ? 'done'
      : completed === 'all'
        ? 'all'
        : 'open';
  const until = deal ? dealUntil : dateFilter(params.get('dueBefore'));
  const [localSelection, setLocalSelection] = useState<Task | null>(null);
  const selected = taskId ? linked.currentData : localSelection;
  const [editingId, setEditingId] = useState<string | null>(null);
  function changeParam(key: string, value: string) {
    const updated = new URLSearchParams(params);
    updated.set('view', 'tasks');
    if (value) updated.set(key, value);
    else updated.delete(key);
    setParams(updated, { replace: true });
  }
  function closeTask() {
    setEditingId(null);
    setLocalSelection(null);
    if (taskId) changeParam('taskId', '');
  }
  const search = useDelayedText(input);
  const query = crmApi.useCrmTasksQuery({
    firmId,
    dealId: deal?.id,
    page,
    pageSize,
    search: search || undefined,
    completed: status === 'all' ? undefined : status === 'done',
    assigneeId: person || undefined,
    dueBefore: until || undefined,
  });
  const people = crmApi.useCrmAssigneesQuery(firmId);
  const personName = (id: string | null) =>
    id
      ? (people.currentData?.find((item) => item.id === id)?.name ?? 'Сотрудник компании')
      : 'Не назначен';
  const data = query.currentData;
  return (
    <>
      <div className="crm-filters">
        {!deal && (
          <SearchBox
            label="Найти задачу"
            value={input}
            setValue={(value) => {
              setInput(value);
              setPage(1);
            }}
          />
        )}
        <TextField
          select
          size="small"
          label="Статус задачи"
          value={status}
          onChange={(e) => {
            if (deal) setDealStatus(e.target.value);
            else
              changeParam(
                'completed',
                e.target.value === 'all' ? 'all' : String(e.target.value === 'done'),
              );
            setPage(1);
          }}
        >
          <MenuItem value="open">Открытые</MenuItem>
          <MenuItem value="done">Выполненные</MenuItem>
          <MenuItem value="all">Все задачи</MenuItem>
        </TextField>
        <TextField
          select
          size="small"
          label="Ответственный"
          value={person}
          InputLabelProps={{ shrink: true }}
          SelectProps={{ displayEmpty: true }}
          onChange={(e) => {
            setPerson(e.target.value);
            setPage(1);
          }}
        >
          <MenuItem value="">Все сотрудники</MenuItem>
          {people.currentData?.map((item) => (
            <MenuItem key={item.id} value={item.id}>
              {item.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          type="date"
          label="Срок по дату"
          value={until}
          InputLabelProps={{ shrink: true }}
          onChange={(e) => {
            if (deal) setDealUntil(e.target.value);
            else changeParam('dueBefore', e.target.value);
            setPage(1);
          }}
        />
        {onNew && canEdit && (
          <Button startIcon={<AddRounded />} onClick={onNew}>
            Добавить задачу
          </Button>
        )}
      </div>
      {people.isError && <ErrorState error={people.error} retry={people.refetch} />}
      {query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : !data ? (
        <Loading />
      ) : !data.items.length ? (
        <EmptyState title="Задач по выбранным условиям нет" />
      ) : (
        <>
          <div className="crm-table-scroll responsive-table">
            <table className="crm-table" aria-label="Задачи">
              <thead>
                <tr>
                  <th>Задача</th>
                  <th>Ответственный</th>
                  <th>Срок</th>
                  <th>Статус</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td className="responsive-table-title">
                      <button
                        className="crm-item crm-primary"
                        onClick={() => {
                          setLocalSelection(item);
                          setEditingId(null);
                        }}
                      >
                        {item.title}
                      </button>
                      {!deal && item.dealId && (
                        <Link className="crm-sub" to={dealPath(item.dealId)}>
                          {item.dealTitle}
                        </Link>
                      )}
                    </td>
                    <td data-label="Ответственный">{personName(item.assigneeId)}</td>
                    <td
                      data-label="Срок"
                      className={
                        item.dueDate && item.dueDate < crmCalendarDay() && !item.completed
                          ? 'crm-overdue'
                          : undefined
                      }
                    >
                      {calendarDate(item.dueDate)}
                    </td>
                    <td data-label="Статус">{item.completed ? 'Выполнена' : 'Открыта'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPages {...data} onChange={setPage} />
        </>
      )}
      {(selected || taskId) &&
        (selected && canEdit && selected.id === editingId ? (
          <TaskForm record={selected} onClose={closeTask} onSaved={closeTask} />
        ) : (
          <Dialog open fullWidth maxWidth="sm" onClose={closeTask} aria-label="Карточка задачи">
            <DialogTitle>{selected?.title ?? 'Карточка задачи'}</DialogTitle>
            <DialogContent>
              {taskId && linked.isError ? (
                <ErrorState error={linked.error} retry={linked.refetch} />
              ) : !selected ? (
                <Loading />
              ) : (
                <>
                  <Chip size="small" label={selected.completed ? 'Выполнена' : 'Открыта'} />
                  <dl className="crm-facts">
                    <div>
                      <dt>Ответственный</dt>
                      <dd>{personName(selected.assigneeId)}</dd>
                    </div>
                    <div>
                      <dt>Срок</dt>
                      <dd>{calendarDate(selected.dueDate)}</dd>
                    </div>
                  </dl>
                  {selected.dealId && (
                    <Button
                      component={Link}
                      to={dealPath(selected.dealId)}
                      startIcon={<BusinessCenterOutlined />}
                      onClick={() => setLocalSelection(null)}
                    >
                      {selected.dealTitle}
                    </Button>
                  )}
                  {selected.notes && <p className="crm-notes">{selected.notes}</p>}
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={closeTask}>Закрыть</Button>
              {canEdit && selected && !linked.isError && (
                <Button variant="contained" onClick={() => setEditingId(selected.id)}>
                  Изменить задачу
                </Button>
              )}
            </DialogActions>
          </Dialog>
        ))}
    </>
  );
}
