import { Link } from 'react-router-dom';
import { Button } from '@mui/material';
import {
  AddRounded,
  DescriptionOutlined,
  Inventory2Outlined,
  LocalShippingOutlined,
  WarehouseOutlined,
} from '@mui/icons-material';
import { ErrorState, Loading, useWorkspace } from '../common';
import { ModuleSummary, SummaryPanel, SummaryRow } from '../ModuleSummary';
import { dateTime } from '../types';
import { logisticsApi, logisticsTypeLabels } from './logisticsApi';

export function LogisticsSummary() {
  const { firmId, canEdit } = useWorkspace();
  const firstPage = { firmId, page: 1, pageSize: 1 };
  const operations = logisticsApi.useLogisticsOperationsQuery({ ...firstPage, pageSize: 5 });
  const drafts = logisticsApi.useLogisticsOperationsQuery({ ...firstPage, status: 'Draft' });
  const inventory = logisticsApi.useLogisticsInventoryQuery(firstPage);
  const warehouses = logisticsApi.useLogisticsWarehousesQuery(firmId);

  function sectionLink(
    view: 'operations' | 'warehouses' | 'inventory',
    extra?: Record<string, string>,
  ) {
    const query = new URLSearchParams({ view, ...extra });
    return `/logistics?${query}`;
  }
  return (
    <ModuleSummary
      title="Логистика"
      description="Складские операции и остатки маркированных товаров."
      actions={
        canEdit && (
          <Button
            component={Link}
            to={sectionLink('operations', { new: 'receipt' })}
            variant="contained"
            startIcon={<AddRounded />}
          >
            Новая приёмка
          </Button>
        )
      }
      metrics={[
        {
          label: 'Всего операций',
          value: operations.currentData?.total,
          icon: <LocalShippingOutlined />,
          to: sectionLink('operations'),
          loading: operations.isFetching,
          error: operations.isError,
          onRetry: operations.refetch,
        },
        {
          label: 'Черновики операций',
          value: drafts.currentData?.total,
          icon: <DescriptionOutlined />,
          to: sectionLink('operations', { status: 'Draft' }),
          loading: drafts.isFetching,
          error: drafts.isError,
          onRetry: drafts.refetch,
        },
        {
          label: 'Единиц на остатке',
          value: inventory.currentData?.total,
          icon: <Inventory2Outlined />,
          to: sectionLink('inventory'),
          loading: inventory.isFetching,
          error: inventory.isError,
          onRetry: inventory.refetch,
        },
        {
          label: 'Склады компании',
          value: warehouses.currentData?.length,
          icon: <WarehouseOutlined />,
          to: sectionLink('warehouses'),
          loading: warehouses.isFetching,
          error: warehouses.isError,
          onRetry: warehouses.refetch,
        },
      ]}
    >
      {canEdit && (
        <SummaryPanel title="Инвойсы и инвентаризация">
          <SummaryRow
            title="Инвойс по отгрузке"
            detail="Откройте проведённую отгрузку и нажмите «Создать инвойс»."
            to={sectionLink('operations', { type: 'Shipment', status: 'Posted' })}
          />
          <SummaryRow
            title="Инвентаризация склада"
            detail="Сверьте фактические коды с учётными остатками и скачайте ведомость."
            to={sectionLink('inventory', { reconcile: '1' })}
          />
        </SummaryPanel>
      )}
      <SummaryPanel
        title="Последние складские операции"
        action={
          <Button component={Link} to={sectionLink('operations')}>
            Все операции
          </Button>
        }
      >
        {operations.isError ? (
          <ErrorState error={operations.error} retry={operations.refetch} />
        ) : !operations.currentData ? (
          <Loading />
        ) : !operations.currentData.items.length ? (
          <p>Складских операций пока нет.</p>
        ) : (
          operations.currentData.items.map((row) => (
            <SummaryRow
              key={row.id}
              title={row.number}
              to={sectionLink('operations', { operationId: row.id })}
              detail={`${logisticsTypeLabels[row.type]} · ${dateTime(row.createdAt)}`}
              trailing={row.status === 'Posted' ? 'Проведено' : 'Черновик'}
            />
          ))
        )}
      </SummaryPanel>
    </ModuleSummary>
  );
}
