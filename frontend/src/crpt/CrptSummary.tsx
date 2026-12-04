import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Chip, Typography } from '@mui/material';
import { InputRounded, OutputRounded, QrCode2Rounded } from '@mui/icons-material';
import { ModuleSummary, SummaryPanel, SummaryRow } from '../ModuleSummary';
import { useAuthStore } from '../marking/src/store/auth';
import { moduleLabels } from '../moduleNavigation';
import type { CrptEnvironment } from './environment';
import { turnoverApi } from './turnoverApi';
import { fetchUtilisationHistory } from './CrptUtilisationHistory';
import {
  eventTime,
  fetchProviderEvents,
  operationLabel,
  outcomeLabels,
  providerLabels,
} from './providerEvents';

type Props = {
  firmId: string;
  environment: CrptEnvironment;
  controls: ReactNode;
  canEdit: boolean;
};

export function CrptSummary({ firmId, environment, controls, canEdit }: Props) {
  const actorVersion = useAuthStore((state) => state.version);
  const scope = ['crpt-summary', firmId, environment, actorVersion];
  const introduction = useQuery({
    queryKey: [...scope, 'introduction'],
    queryFn: ({ signal }) => turnoverApi.page('Introduction', 1, signal, { pageSize: 1 }),
    enabled: canEdit,
  });
  const withdrawal = useQuery({
    queryKey: [...scope, 'withdrawal'],
    queryFn: ({ signal }) => turnoverApi.page('Withdrawal', 1, signal, { pageSize: 1 }),
    enabled: canEdit,
  });
  const utilisation = useQuery({
    queryKey: [...scope, 'utilisation'],
    queryFn: ({ signal }) => fetchUtilisationHistory(signal, { page: 1, limit: 1 }),
    enabled: canEdit,
  });
  const events = useQuery({
    queryKey: [...scope, 'events'],
    queryFn: ({ signal }) => fetchProviderEvents(signal, { page: 1 }),
    enabled: canEdit,
  });
  const moduleUrl = `/crpt?environment=${environment}`;
  const documents = `${moduleUrl}&service=documents`;
  const metric = (
    label: string,
    value: number | undefined,
    documentTab: string,
    query: typeof withdrawal | typeof utilisation,
    icon: ReactNode,
  ) => ({
    label,
    value,
    icon,
    to: `${documents}&documentTab=${documentTab}`,
    loading: query.isLoading,
    error: query.isError,
    onRetry: () => query.refetch(),
  });
  return (
    <ModuleSummary
      title={moduleLabels['/crpt']}
      description="Ваши документы и обращения к Честному знаку в выбранном контуре."
      actions={controls}
      metrics={
        canEdit
          ? [
              metric(
                'Отчёты о нанесении',
                utilisation.data?.totalCount,
                'utilisation',
                utilisation,
                <QrCode2Rounded />,
              ),
              metric(
                'Документы ввода в оборот',
                introduction.data?.total,
                'introduction',
                introduction,
                <InputRounded />,
              ),
              metric(
                'Документы вывода из оборота',
                withdrawal.data?.total,
                'withdrawal',
                withdrawal,
                <OutputRounded />,
              ),
            ]
          : []
      }
    >
      {!canEdit ? (
        <Alert severity="info">
          Работа с Честным знаком доступна специалисту и администратору компании.
        </Alert>
      ) : (
        <SummaryPanel
          title="Последние обращения"
          action={
            <Button component={Link} to={moduleUrl + '&view=journal'}>
              Весь журнал
            </Button>
          }
        >
          {events.isError ? (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" onClick={() => void events.refetch()}>
                  Повторить
                </Button>
              }
            >
              Не удалось загрузить обращения.
            </Alert>
          ) : events.isLoading ? (
            <Typography role="status" color="text.secondary">
              Загружаем обращения…
            </Typography>
          ) : events.data?.items?.length ? (
            events.data.items
              .slice(0, 5)
              .map((event) => (
                <SummaryRow
                  key={event.id}
                  title={operationLabel(event.operation)}
                  to={
                    event.group === 'orders' || event.group === 'codes'
                      ? moduleUrl + '&service=suz'
                      : event.group === 'catalog-cards' || event.group === 'gtin'
                        ? moduleUrl + '&service=catalog'
                        : event.group === 'utilisation' || event.group === 'documents'
                          ? documents
                          : undefined
                  }
                  detail={`${eventTime.format(new Date(event.createdAtUtc))} МСК · ${providerLabels[event.provider] ?? event.provider}`}
                  trailing={
                    <Chip
                      size="small"
                      variant="outlined"
                      label={outcomeLabels[event.outcome] ?? event.outcome}
                      color={
                        event.outcome === 'Rejected'
                          ? 'error'
                          : event.outcome === 'Unknown'
                            ? 'warning'
                            : 'default'
                      }
                    />
                  }
                />
              ))
          ) : (
            <div className="crpt-summary-empty">
              <Typography color="text.secondary">
                В этом контуре у вас пока нет обращений.
              </Typography>
              <div>
                <Button component={Link} to={moduleUrl + '&service=catalog'}>
                  Открыть каталог
                </Button>
                <Button component={Link} to={moduleUrl + '&service=suz'}>
                  Перейти к заказам кодов
                </Button>
              </div>
            </div>
          )}
        </SummaryPanel>
      )}
    </ModuleSummary>
  );
}
