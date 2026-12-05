import { Link } from 'react-router-dom';
import {
  ArrowForwardRounded,
  AssignmentOutlined,
  CheckCircleOutlineRounded,
  CorporateFareOutlined,
  EventOutlined,
  Inventory2Outlined,
  ListAltRounded,
  LocalShippingOutlined,
  LockOutlined,
  QrCode2Rounded,
  ReceiptLongOutlined,
  WorkOutlineRounded,
} from '@mui/icons-material';
import type { ReactNode } from 'react';
import { useWorkspace } from '../common';
import { crmApi } from '../crm/crmApi';
import { crmCalendarDay } from '../crm/CrmControls';
import { logisticsApi, logisticsTypeLabels } from '../logistics/logisticsApi';
import { markingHome, moduleLabels } from '../moduleNavigation';
import { api } from '../store';
import { fiscalStateLabels, taxApi } from '../tax/taxApi';
import { date, dateTime } from '../types';
import { SummaryRow } from '../ModuleSummary';
import './workspaceOverview.css';

type QueryStatus = { isError: boolean; isFetching: boolean; refetch: () => unknown };
type WorkItem = { id: string; title: string; detail: string; to: string };

function QueryNotice({ name, query }: { name: string; query: QueryStatus }) {
  return (
    <div className="work-query-notice" role="status">
      {query.isError ? (
        <>
          <span>{name} · данные недоступны</span>
          <button
            type="button"
            className="summary-retry"
            onClick={query.refetch}
            disabled={query.isFetching}
            aria-label={`Повторить загрузку: ${name}`}
          >
            Повторить
          </button>
        </>
      ) : (
        <span>{name} · загрузка…</span>
      )}
    </div>
  );
}

function ActionGroup({
  title,
  icon,
  query,
  total,
  items,
  allTo,
}: {
  title: string;
  icon: ReactNode;
  query: QueryStatus;
  total?: number;
  items: WorkItem[];
  allTo: string;
}) {
  if (query.isError || total === undefined) return <QueryNotice name={title} query={query} />;
  if (!total) return null;
  return (
    <div className="work-action-group">
      <div className="work-group-heading">
        {icon}
        <h3>{title}</h3>
        <Link to={allTo} aria-label={`${title} — все записи (${total})`}>
          Все ({total})<ArrowForwardRounded />
        </Link>
      </div>
      {items.map((item) => (
        <SummaryRow key={item.id} title={item.title} detail={item.detail} to={item.to} />
      ))}
    </div>
  );
}

const destinations = [
  {
    title: 'Сертификация',
    description: 'Декларации и сроки действия',
    to: '/certification',
    icon: <AssignmentOutlined />,
  },
  {
    title: moduleLabels['/crpt'],
    description:
      markingHome === '/marking'
        ? 'Связи с декларациями, партии и коды'
        : 'Карточки товаров, коды и оборот',
    to: markingHome,
    icon: <QrCode2Rounded />,
  },
  {
    title: 'Логистика',
    description: 'Приёмки, отгрузки и остатки',
    to: '/logistics',
    icon: <LocalShippingOutlined />,
  },
  {
    title: 'CRM',
    description: 'Сделки, контрагенты и задачи',
    to: '/crm',
    icon: <WorkOutlineRounded />,
  },
  {
    title: 'ФНС и ЭДО',
    description: 'Проверки, УПД и отчётность',
    to: '/tax',
    icon: <ReceiptLongOutlined />,
  },
];

export function WorkspaceOverview() {
  const { firm, firmId, canEdit } = useWorkspace();
  const yesterday = crmCalendarDay(-1);
  const today = crmCalendarDay();
  const dashboard = api.useDashboardQuery(firmId);
  const tasks = crmApi.useCrmTasksQuery({
    firmId,
    page: 1,
    pageSize: 2,
    completed: false,
    dueBefore: yesterday,
  });
  const drafts = logisticsApi.useLogisticsOperationsQuery({
    firmId,
    status: 'Draft',
    page: 1,
    pageSize: 2,
  });
  const upd = taxApi.useFiscalDocumentsQuery({ firmId, kind: 'upd', page: 1 });
  const reports = taxApi.useFiscalDocumentsQuery({ firmId, kind: 'report', page: 1 });
  const expiring = dashboard.currentData;
  const noActions =
    !dashboard.isError &&
    !tasks.isError &&
    !drafts.isError &&
    expiring?.expiring === 0 &&
    tasks.currentData?.total === 0 &&
    drafts.currentData?.total === 0;
  const fiscalDocs = [
    ...(upd.isError ? [] : (upd.currentData?.items ?? [])),
    ...(reports.isError ? [] : (reports.currentData?.items ?? [])),
  ]
    .sort((a, b) => Date.parse(b.updatedAtUtc) - Date.parse(a.updatedAtUtc))
    .slice(0, 3);

  return (
    <div className="workspace-overview">
      <header className="work-home-heading">
        <div>
          <h1>Общий обзор</h1>
          <p>
            <CorporateFareOutlined />
            {firm?.name}
          </p>
        </div>
        <time dateTime={today}>
          {new Date().toLocaleDateString('ru-RU', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </time>
      </header>
      <div className="work-home-grid">
        <section className="work-card work-action-card" aria-labelledby="work-actions">
          <header className="work-card-heading">
            <h2 id="work-actions">Что требует внимания</h2>
            {canEdit && (
              <Link to="/crm?view=tasks&new=task">
                Поставить задачу <ArrowForwardRounded />
              </Link>
            )}
          </header>
          {noActions ? (
            <div className="work-clear">
              <CheckCircleOutlineRounded />
              <div>
                <strong>Очередь пуста</strong>
                <p>
                  Здесь появятся просроченные задачи, декларации с истекающим сроком и черновики
                  складских операций.
                </p>
              </div>
            </div>
          ) : (
            <>
              <ActionGroup
                title="Просроченные задачи"
                icon={<ListAltRounded />}
                query={tasks}
                total={tasks.currentData?.total}
                allTo={`/crm?view=tasks&completed=false&dueBefore=${yesterday}`}
                items={(tasks.currentData?.items ?? []).slice(0, 2).map((task) => ({
                  id: task.id,
                  title: task.title,
                  detail: [task.dueDate && `Срок был ${date(task.dueDate)}`, task.dealTitle]
                    .filter(Boolean)
                    .join(' · '),
                  to: `/crm?view=tasks&taskId=${encodeURIComponent(task.id)}`,
                }))}
              />
              <ActionGroup
                title="Проверить сроки деклараций"
                icon={<EventOutlined />}
                query={dashboard}
                total={expiring?.expiring}
                allTo="/declarations?expiring=true"
                items={(expiring?.expiringDocuments ?? []).slice(0, 2).map((doc) => ({
                  id: doc.id,
                  title: doc.title || doc.reference,
                  detail: [
                    doc.validUntil &&
                      (doc.validUntil.slice(0, 10) < today
                        ? `Срок истёк ${date(doc.validUntil)}`
                        : `Действует до ${date(doc.validUntil)}`),
                    doc.registrationNumber || doc.reference,
                    doc.isSample && 'Учебный пример',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  to: `/declarations/${encodeURIComponent(doc.id)}`,
                }))}
              />
              <ActionGroup
                title="Черновики складских операций"
                icon={<Inventory2Outlined />}
                query={drafts}
                total={drafts.currentData?.total}
                allTo="/logistics?view=operations&status=Draft"
                items={(drafts.currentData?.items ?? []).slice(0, 2).map((op) => ({
                  id: op.id,
                  title: `${logisticsTypeLabels[op.type]} ${op.number}`,
                  detail: [op.counterparty, dateTime(op.createdAt)].filter(Boolean).join(' · '),
                  to: `/logistics?operationId=${encodeURIComponent(op.id)}`,
                }))}
              />
            </>
          )}
        </section>
        <section className="work-card work-destinations" aria-labelledby="work-modules">
          <header className="work-card-heading">
            <h2 id="work-modules">Перейти в модуль</h2>
          </header>
          {destinations.map((module) => {
            const locked = module.to === '/crpt' && !canEdit;
            const content = (
              <>
                <span className="work-module-icon">{module.icon}</span>
                <span className="work-module-label">
                  <strong>{module.title}</strong>
                  <small>
                    {locked ? 'Доступно специалисту и администратору' : module.description}
                  </small>
                </span>
                {locked ? <LockOutlined /> : <ArrowForwardRounded />}
              </>
            );
            return locked ? (
              <div key={module.to} className="work-destination is-restricted">
                {content}
              </div>
            ) : (
              <Link
                key={module.to}
                className="work-destination"
                aria-label={module.title}
                to={module.to}
              >
                {content}
              </Link>
            );
          })}
        </section>
        <section className="work-card work-exchange" aria-labelledby="work-exchange-title">
          <header className="work-card-heading">
            <h2 id="work-exchange-title">Последние УПД и отчёты</h2>
            <div className="work-journal-links">
              <Link to="/tax?tab=upd">Журнал УПД</Link>
              <Link to="/tax?tab=report">Отчётность</Link>
            </div>
          </header>
          {[
            { name: 'УПД', query: upd },
            { name: 'Отчёты', query: reports },
          ].map(
            ({ name, query }) =>
              (query.isError || !query.currentData) && (
                <QueryNotice key={name} name={name} query={query} />
              ),
          )}
          {fiscalDocs.map((doc) => (
            <SummaryRow
              key={doc.id}
              title={doc.title || doc.fileName}
              detail={`${doc.kind === 'upd' ? 'УПД' : 'Налоговый отчёт'} · ${doc.profile === 'Production' ? 'Рабочий контур' : 'Песочница'} · ${dateTime(doc.updatedAtUtc)}`}
              trailing={fiscalStateLabels[doc.state] ?? doc.state}
            />
          ))}
          {upd.currentData &&
            reports.currentData &&
            !upd.isError &&
            !reports.isError &&
            !fiscalDocs.length && (
              <p className="work-empty">В компании пока нет УПД и налоговых отчётов.</p>
            )}
        </section>
      </div>
    </div>
  );
}
