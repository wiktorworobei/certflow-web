import { Link } from 'react-router-dom';
import { Button } from '@mui/material';
import {
  AddRounded,
  BusinessCenterOutlined,
  ChecklistOutlined,
  EventBusyOutlined,
  GroupOutlined,
} from '@mui/icons-material';
import { ErrorState, Loading, useWorkspace } from '../common';
import { ModuleSummary, SummaryPanel, SummaryRow } from '../ModuleSummary';
import { calendarDate, crmCalendarDay, currency, StageBadge } from './CrmControls';
import { dealPath } from './CrmRegisters';
import { crmApi } from './crmApi';

export function CrmSummary() {
  const { firmId, canEdit } = useWorkspace();
  const firstPage = { firmId, page: 1, pageSize: 1 };
  const deals = crmApi.useCrmDealsQuery({ ...firstPage, pageSize: 5 });
  const accounts = crmApi.useCrmAccountsQuery(firstPage);
  const tasks = crmApi.useCrmTasksQuery({ ...firstPage, completed: false, pageSize: 5 });
  const yesterday = crmCalendarDay(-1);
  const overdue = crmApi.useCrmTasksQuery({ ...firstPage, completed: false, dueBefore: yesterday });
  return (
    <ModuleSummary
      title="CRM"
      description="Сделки, контрагенты и задачи вашей компании."
      actions={
        canEdit && (
          <Button
            component={Link}
            to="/crm?view=deals&new=deal"
            variant="contained"
            startIcon={<AddRounded />}
          >
            Новая сделка
          </Button>
        )
      }
      metrics={[
        {
          label: 'Всего сделок',
          value: deals.currentData?.total,
          icon: <BusinessCenterOutlined />,
          to: '/crm?view=deals',
          loading: deals.isFetching,
          error: deals.isError,
          onRetry: deals.refetch,
        },
        {
          label: 'Контрагенты',
          value: accounts.currentData?.total,
          icon: <GroupOutlined />,
          to: '/crm?view=accounts',
          loading: accounts.isFetching,
          error: accounts.isError,
          onRetry: accounts.refetch,
        },
        {
          label: 'Открытые задачи',
          value: tasks.currentData?.total,
          icon: <ChecklistOutlined />,
          to: '/crm?view=tasks',
          loading: tasks.isFetching,
          error: tasks.isError,
          onRetry: tasks.refetch,
        },
        {
          label: 'Просроченные задачи',
          value: overdue.currentData?.total,
          icon: <EventBusyOutlined />,
          to: `/crm?view=tasks&dueBefore=${yesterday}&completed=false`,
          loading: overdue.isFetching,
          error: overdue.isError,
          onRetry: overdue.refetch,
        },
      ]}
    >
      <SummaryPanel
        title="Последние изменённые сделки"
        action={
          <Button component={Link} to="/crm?view=deals">
            Все сделки
          </Button>
        }
      >
        {deals.isError ? (
          <ErrorState error={deals.error} retry={deals.refetch} />
        ) : !deals.currentData ? (
          <Loading />
        ) : !deals.currentData.items.length ? (
          <p>Сделок пока нет.</p>
        ) : (
          deals.currentData.items.map((deal) => (
            <SummaryRow
              key={deal.id}
              title={deal.title}
              to={dealPath(deal.id)}
              detail={
                deal.amount == null
                  ? deal.accountName
                  : `${deal.accountName} · ${currency(deal.amount)}`
              }
              trailing={<StageBadge stage={deal.stage} />}
            />
          ))
        )}
      </SummaryPanel>
      <SummaryPanel
        title="Открытые задачи по сроку"
        action={
          <Button component={Link} to="/crm?view=tasks">
            Все открытые задачи
          </Button>
        }
      >
        {tasks.isError ? (
          <ErrorState error={tasks.error} retry={tasks.refetch} />
        ) : !tasks.currentData ? (
          <Loading />
        ) : !tasks.currentData.items.length ? (
          <p>Открытых задач пока нет.</p>
        ) : (
          tasks.currentData.items.map((task) => (
            <SummaryRow
              key={task.id}
              title={task.title}
              to={`/crm?view=tasks&taskId=${encodeURIComponent(task.id)}`}
              detail={task.dealTitle}
              trailing={task.dueDate ? calendarDate(task.dueDate) : 'Без срока'}
            />
          ))
        )}
      </SummaryPanel>
    </ModuleSummary>
  );
}
