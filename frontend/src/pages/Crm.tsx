import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Tab, Tabs } from '@mui/material';
import {
  AccountBalanceOutlined,
  AddRounded,
  ArrowBackRounded,
  CorporateFareOutlined,
  EditOutlined,
  ReceiptLongOutlined,
} from '@mui/icons-material';
import { ErrorState, Loading, PageTitle, useWorkspace } from '../common';
import { dateTime } from '../types';
import { crmApi } from '../crm/crmApi';
import { AccountForm, DealForm, TaskForm } from '../crm/CrmForms';
import { accountPath, AccountList, dealPath, DealList, TaskList } from '../crm/CrmRegisters';
import { calendarDate, currency, StageBadge } from '../crm/CrmControls';
import { DealOperations, OperationInCrm } from '../crm/CrmLogistics';
import { CrmSummary } from '../crm/CrmSummary';
import { crmSection } from '../moduleNavigation';
import '../crm/crm.css';

const newLabels = { deals: 'Новая сделка', accounts: 'Новый контрагент', tasks: 'Новая задача' };
export function Crm() {
  const { canEdit } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const view = crmSection(params);
  const op = params.get('operationId'),
    account = params.get('accountId'),
    deal = params.get('dealId');
  const selected = [op, account, deal, params.get('taskId')].filter(
    (id): id is string => id !== null,
  );
  if (selected.some((id) => !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)))
    return (
      <Alert
        severity="warning"
        action={
          <Button component={Link} to="/crm">
            В CRM
          </Button>
        }
      >
        Некорректная ссылка на запись.
      </Alert>
    );
  if (op)
    return (
      <div className="crm-page">
        <OperationInCrm key={op} id={op} />
      </div>
    );
  if (deal)
    return (
      <div className="crm-page">
        <DealDetail key={deal} id={deal} />
      </div>
    );
  if (account)
    return (
      <div className="crm-page">
        <AccountDetail key={account} id={account} />
      </div>
    );
  if (view === 'summary') return <CrmSummary />;
  const create = canEdit ? params.get('new') : null;
  const setCreate = (value?: string) => {
    const updated = new URLSearchParams(params);
    updated.set('view', view);
    if (value) updated.set('new', value);
    else updated.delete('new');
    setParams(updated, { replace: !value });
  };
  return (
    <div className="crm-page">
      <PageTitle title="CRM" subtitle="Сделки, контакты и задачи вашей компании.">
        {canEdit && (
          <Button
            variant="contained"
            startIcon={<AddRounded />}
            onClick={() =>
              setCreate(view === 'accounts' ? 'account' : view === 'tasks' ? 'task' : 'deal')
            }
          >
            {newLabels[view]}
          </Button>
        )}
      </PageTitle>
      <section className="crm-panel">
        {view === 'deals' ? <DealList /> : view === 'accounts' ? <AccountList /> : <TaskList />}
      </section>
      {create === 'account' && (
        <AccountForm
          onClose={() => setCreate()}
          onSaved={(item) => navigate(accountPath(item.id), { replace: true })}
        />
      )}
      {create === 'deal' && (
        <DealForm
          onClose={() => setCreate()}
          onSaved={(item) => navigate(dealPath(item.id), { replace: true })}
        />
      )}
      {create === 'task' && <TaskForm onClose={() => setCreate()} onSaved={() => setCreate()} />}
    </div>
  );
}

function DealDetail({ id }: { id: string }) {
  const { firmId, canEdit } = useWorkspace();
  const query = crmApi.useCrmDealQuery({ firmId, id });
  const [edit, setEdit] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [tab, setTab] = useState('tasks');
  const deal = query.currentData;
  const history = crmApi.useCrmActivityQuery({ firmId, id }, { skip: tab !== 'activity' });
  if (query.isError) return <ErrorState error={query.error} retry={query.refetch} />;
  if (!deal) return <Loading />;
  return (
    <>
      <Button
        className="crm-back"
        size="small"
        startIcon={<ArrowBackRounded />}
        component={Link}
        to="/crm?view=deals"
      >
        Все сделки
      </Button>
      <PageTitle title={deal.title} eyebrow="Сделка">
        <Button
          component={Link}
          to={`/tax?dealId=${encodeURIComponent(id)}&tab=upd`}
          startIcon={<ReceiptLongOutlined />}
          variant="outlined"
        >
          УПД и ЭДО
        </Button>
        {canEdit && (
          <Button variant="contained" startIcon={<EditOutlined />} onClick={() => setEdit(true)}>
            Изменить сделку
          </Button>
        )}
      </PageTitle>
      <div className="crm-panel crm-summary">
        <dl className="crm-facts">
          <div>
            <dt>Контрагент</dt>
            <dd>
              <Link className="crm-item" to={accountPath(deal.accountId)}>
                <CorporateFareOutlined fontSize="small" />
                {deal.accountName}
              </Link>
            </dd>
          </div>
          <div>
            <dt>Сумма сделки</dt>
            <dd>{currency(deal.amount)}</dd>
          </div>
          <div>
            <dt>Плановое закрытие</dt>
            <dd>{calendarDate(deal.expectedCloseDate)}</dd>
          </div>
          <div>
            <dt>Этап</dt>
            <dd>
              <StageBadge stage={deal.stage} />
            </dd>
          </div>
        </dl>
        {deal.notes && <p className="crm-notes">{deal.notes}</p>}
      </div>
      <section className="crm-panel">
        <Tabs
          aria-label="Карточка сделки"
          value={tab}
          onChange={(_, key: string) => setTab(key)}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab value="tasks" label="Задачи" />
          <Tab value="operations" label="Логистика" />
          <Tab value="activity" label="История" />
        </Tabs>
        {tab === 'tasks' && (
          <TaskList deal={{ id, name: deal.title }} onNew={() => setNewTask(true)} />
        )}
        {tab === 'operations' && <DealOperations dealId={id} />}
        {tab === 'activity' &&
          (history.isError ? (
            <ErrorState error={history.error} retry={history.refetch} />
          ) : !history.currentData ? (
            <Loading />
          ) : !history.currentData.length ? (
            <p className="crm-placeholder">Событий пока нет.</p>
          ) : (
            <ol className="crm-timeline">
              {history.currentData.map((item) => (
                <li key={item.id}>
                  <time dateTime={item.createdAtUtc}>{dateTime(item.createdAtUtc)}</time>
                  <span>
                    {item.text}
                    {item.actorName && <small className="crm-event-actor">{item.actorName}</small>}
                  </span>
                </li>
              ))}
            </ol>
          ))}
      </section>
      {canEdit && edit && (
        <DealForm record={deal} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />
      )}
      {canEdit && newTask && (
        <TaskForm
          deal={{ id, name: deal.title }}
          onClose={() => setNewTask(false)}
          onSaved={() => setNewTask(false)}
        />
      )}
    </>
  );
}
function AccountDetail({ id }: { id: string }) {
  const { firmId, canEdit } = useWorkspace();
  const navigate = useNavigate();
  const query = crmApi.useCrmAccountQuery({ firmId, id });
  const [edit, setEdit] = useState(false);
  const [create, setCreate] = useState(false);
  if (query.isError) return <ErrorState error={query.error} retry={query.refetch} />;
  const item = query.currentData;
  if (!item) return <Loading />;
  const taxQuery = new URLSearchParams({ tab: 'check', accountId: id });
  if (item.inn) taxQuery.set('inn', item.inn);
  if (item.kpp) taxQuery.set('kpp', item.kpp);
  return (
    <>
      <Button
        className="crm-back"
        size="small"
        startIcon={<ArrowBackRounded />}
        component={Link}
        to="/crm?view=accounts"
      >
        Все контрагенты
      </Button>
      <PageTitle title={item.name} eyebrow="Контрагент">
        <Button
          component={Link}
          to={`/tax?${taxQuery}`}
          variant="outlined"
          startIcon={<AccountBalanceOutlined />}
        >
          Проверить в ФНС
        </Button>
        {canEdit && (
          <Button variant="contained" startIcon={<EditOutlined />} onClick={() => setEdit(true)}>
            Изменить контрагента
          </Button>
        )}
      </PageTitle>
      <div className="crm-panel crm-summary">
        <dl className="crm-facts">
          <div>
            <dt>ИНН</dt>
            <dd>{item.inn || '—'}</dd>
          </div>
          <div>
            <dt>КПП</dt>
            <dd>{item.kpp || '—'}</dd>
          </div>
          <div>
            <dt>Контактное лицо</dt>
            <dd>{item.contactName || '—'}</dd>
          </div>
          <div>
            <dt>Телефон</dt>
            <dd>{item.phone || '—'}</dd>
          </div>
          <div>
            <dt>Электронная почта</dt>
            <dd>{item.email || '—'}</dd>
          </div>
        </dl>
        {item.notes && <p className="crm-notes">{item.notes}</p>}
      </div>
      <section className="crm-panel">
        <div className="crm-section-head">
          <h2>Сделки контрагента</h2>
          {canEdit && (
            <Button onClick={() => setCreate(true)} startIcon={<AddRounded />}>
              Новая сделка
            </Button>
          )}
        </div>
        <DealList accountId={id} />
      </section>
      {canEdit && edit && (
        <AccountForm record={item} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />
      )}
      {canEdit && create && (
        <DealForm
          account={item}
          onClose={() => setCreate(false)}
          onSaved={(saved) => navigate(dealPath(saved.id))}
        />
      )}
    </>
  );
}
