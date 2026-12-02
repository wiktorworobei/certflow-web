import { Button } from '@mui/material';
import {
  ArrowForwardRounded,
  AssignmentOutlined,
  FactCheckOutlined,
  HubOutlined,
  ReceiptLongOutlined,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, useWorkspace } from '../common';
import { ModuleSummary, SummaryPanel, SummaryRow } from '../ModuleSummary';
import { dateTime, type Page } from '../types';
import { checksApi, registryStatusLabel } from './RegistryChecksPanel';
import {
  fiscalProfile,
  fiscalStateLabels,
  taxApi,
  type FiscalDocument,
  type TaxKind,
} from './taxApi';

type QueryStatus = {
  isError: boolean;
  isFetching: boolean;
  refetch: () => unknown;
};

function metricStatus(query: QueryStatus) {
  return { error: query.isError, loading: query.isFetching, onRetry: query.refetch };
}

function RecentDocuments({
  kind,
  query,
}: {
  kind: TaxKind;
  query: QueryStatus & { currentData?: Page<FiscalDocument>; error?: unknown };
}) {
  const upd = kind === 'upd';
  return (
    <SummaryPanel
      title={upd ? 'Последние УПД' : 'Последние налоговые отчёты'}
      action={
        <Button component={Link} to={`/tax?tab=${kind}`} endIcon={<ArrowForwardRounded />}>
          {upd ? 'Журнал УПД' : 'Журнал отчётности'}
        </Button>
      }
    >
      {query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : !query.currentData ? (
        <Loading />
      ) : query.currentData.items.length === 0 ? (
        <p>{upd ? 'УПД пока нет.' : 'Налоговых отчётов пока нет.'}</p>
      ) : (
        query.currentData.items
          .slice(0, 3)
          .map((doc) => (
            <SummaryRow
              key={doc.id}
              title={doc.title}
              detail={`${fiscalProfile(doc.profile)} · Обновлён ${dateTime(doc.updatedAtUtc)}`}
              trailing={fiscalStateLabels[doc.state] ?? doc.state}
            />
          ))
      )}
    </SummaryPanel>
  );
}

export function TaxSummary() {
  const { firmId, canEdit } = useWorkspace();
  const upd = taxApi.useFiscalDocumentsQuery({ firmId, kind: 'upd', page: 1 });
  const reports = taxApi.useFiscalDocumentsQuery({ firmId, kind: 'report', page: 1 });
  const checks = checksApi.useTaxRegistryChecksQuery({ firmId, page: 1 });
  const connection = taxApi.useFiscalConnectionQuery(firmId, { refetchOnMountOrArgChange: true });
  const settings = connection.currentData;

  return (
    <ModuleSummary
      title="ФНС и ЭДО"
      description="Документы обоих контуров, проверки контрагентов и состояние обмена с операторами."
      metrics={[
        {
          label: 'УПД',
          value: upd.currentData?.total,
          to: '/tax?tab=upd',
          icon: <ReceiptLongOutlined />,
          ...metricStatus(upd),
        },
        {
          label: 'Налоговые отчёты',
          value: reports.currentData?.total,
          to: '/tax?tab=report',
          icon: <AssignmentOutlined />,
          ...metricStatus(reports),
        },
        {
          label: 'Проверки контрагентов',
          value: checks.currentData?.total,
          to: '/tax?tab=check',
          icon: <FactCheckOutlined />,
          ...metricStatus(checks),
        },
        {
          label: 'Настроено операторов',
          value: settings
            ? `${Number(settings.diadocReady) + Number(settings.externReady)} из 2`
            : undefined,
          to: '/tax?tab=settings',
          icon: <HubOutlined />,
          ...metricStatus(connection),
        },
      ]}
    >
      <RecentDocuments kind="upd" query={upd} />
      <RecentDocuments kind="report" query={reports} />
      <SummaryPanel title="Последние проверки контрагентов">
        {checks.isError ? (
          <ErrorState error={checks.error} retry={checks.refetch} />
        ) : !checks.currentData ? (
          <Loading />
        ) : checks.currentData.items.length === 0 ? (
          <p>Проверок пока нет.</p>
        ) : (
          checks.currentData.items.slice(0, 3).map((row) => {
            const params = new URLSearchParams({ tab: 'check' });
            if (row.accountId) params.set('accountId', row.accountId);
            else {
              params.set('inn', row.inn);
              if (row.kpp) params.set('kpp', row.kpp);
            }
            const entry = row.items.length === 1 ? row.items[0] : undefined;
            return (
              <SummaryRow
                key={row.id}
                title={entry?.name || `ИНН ${row.inn}`}
                detail={dateTime(row.checkedAtUtc)}
                trailing={
                  entry
                    ? registryStatusLabel(entry.status)
                    : row.items.length
                      ? `Совпадений · ${row.items.length}`
                      : 'Нет совпадений'
                }
                to={row.accountId || canEdit ? `/tax?${params}` : undefined}
              />
            );
          })
        )}
      </SummaryPanel>
      <SummaryPanel
        title="Операторы обмена"
        action={
          <Button component={Link} to="/tax?tab=settings" endIcon={<ArrowForwardRounded />}>
            Настройки обмена
          </Button>
        }
      >
        {connection.isError ? (
          <ErrorState error={connection.error} retry={connection.refetch} />
        ) : !settings ? (
          <Loading />
        ) : (
          <>
            <SummaryRow
              title="Диадок"
              detail={`Входящие и исходящие документы · ${fiscalProfile(settings.profile)}`}
              trailing={settings.diadocReady ? 'Реквизиты заданы' : 'Требуется подключение'}
              to="/tax?tab=diadoc"
            />
            <SummaryRow
              title="Контур.Экстерн"
              detail={`Сдача отчётности · ${fiscalProfile(settings.profile)}`}
              trailing={settings.externReady ? 'Реквизиты заданы' : 'Требуется подключение'}
            />
          </>
        )}
      </SummaryPanel>
    </ModuleSummary>
  );
}
