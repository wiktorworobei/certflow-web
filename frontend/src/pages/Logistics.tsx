import { isDesktop } from '../desktopRuntime';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Paper,
  TablePagination,
  TextField,
} from '@mui/material';
import {
  AddRounded,
  ArrowDownwardRounded,
  ArrowOutwardRounded,
  ArrowUpwardRounded,
  FactCheckOutlined,
  Inventory2Outlined,
  RemoveCircleOutlineRounded,
  SwapHorizRounded,
  WarehouseOutlined,
} from '@mui/icons-material';
import { EmptyState, ErrorState, Loading, PageTitle, useNotify, useWorkspace } from '../common';
import { LogisticsInventoryReconciliation } from '../logistics/LogisticsInventoryReconciliation';
import { LogisticsOperationEditor } from '../logistics/LogisticsOperationEditor';
import { LogisticsSummary } from '../logistics/LogisticsSummary';
import { logisticsSection } from '../moduleNavigation';
import { safeLogisticsId } from '../logistics/LogisticsSources';
import {
  logisticsApi,
  logisticsTypeLabels,
  type LogisticsDraft,
  type LogisticsStatus,
  type LogisticsType,
  type LogisticsWarehouse,
} from '../logistics/logisticsApi';
import { dateTime, errorMessage } from '../types';
import '../logistics/logistics.css';

type View = 'operations' | 'inventory' | 'warehouses';
type OperationFilters = {
  type?: LogisticsType;
  status?: LogisticsStatus;
  declarationId?: string;
  markingBatchId?: string;
  itemCode?: string;
};

const pageSize = 25;
const entryTypes = {
  receipt: { type: 'Receipt', title: 'Новая приёмка', icon: ArrowDownwardRounded },
  shipment: { type: 'Shipment', title: 'Новая отгрузка', icon: ArrowUpwardRounded },
  transfer: { type: 'Transfer', title: 'Новое перемещение', icon: SwapHorizRounded },
  withdrawal: { type: 'Withdrawal', title: 'Новое выбытие', icon: RemoveCircleOutlineRounded },
} as const;
const validType = (value: string | null): LogisticsType | undefined =>
  value === 'Receipt' || value === 'Shipment' || value === 'Withdrawal' || value === 'Transfer'
    ? value
    : undefined;
const validStatus = (value: string | null): LogisticsStatus | undefined =>
  value === 'Draft' || value === 'Posted' ? value : undefined;
const queryPage = (value: string | null) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 10000) : 1;
};
const stockName = (warehouses: LogisticsWarehouse[], id: string) =>
  warehouses.find((warehouse) => warehouse.id === id)?.name ?? 'Склад';

export function Logistics() {
  const [params] = useSearchParams();
  const view = logisticsSection(params);
  if (view === 'summary') return <LogisticsSummary />;
  return <LogisticsWorkspace view={view} />;
}

function LogisticsWorkspace({ view }: { view: View }) {
  const { firmId, canEdit } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const latestParams = useRef(params);
  const [warehouseDialog, setWarehouseDialog] = useState(false);
  useLayoutEffect(() => {
    latestParams.current = params;
  }, [params]);
  const rawOperation = params.get('operationId');
  const operationId = safeLogisticsId(rawOperation);
  const newType = params.get('new');
  const entry =
    newType && Object.prototype.hasOwnProperty.call(entryTypes, newType)
      ? entryTypes[newType as keyof typeof entryTypes]
      : null;
  const declarationId = safeLogisticsId(params.get('declarationId'));
  const markingBatchId = safeLogisticsId(params.get('batchId'));
  const warehouseId = safeLogisticsId(params.get('warehouseId'));
  const warehouses = logisticsApi.useLogisticsWarehousesQuery(firmId);
  const operation = logisticsApi.useLogisticsOperationQuery(
    { firmId, id: operationId },
    { skip: !operationId, refetchOnMountOrArgChange: true },
  );
  const page = queryPage(params.get('page'));
  const warehouseItems = warehouses.currentData ?? [];
  const filters = {
    type: validType(params.get('type')),
    status: validStatus(params.get('status')),
    declarationId: declarationId || undefined,
    markingBatchId: markingBatchId || undefined,
    itemCode: params.get('itemCode') || undefined,
  };
  const change = (changes: Record<string, string | undefined | null>) => {
    const updated = new URLSearchParams(latestParams.current);
    updated.delete('profile');
    for (const [key, value] of Object.entries(changes)) {
      if (value) updated.set(key, value);
      else updated.delete(key);
    }
    latestParams.current = updated;
    setParams(updated);
  };
  const closeEditor = () =>
    change({ operationId: null, new: null, view: params.get('view') ?? 'operations' });
  const draft: LogisticsDraft = {
    type: entry?.type ?? 'Receipt',
    warehouseId: warehouseId || (warehouseItems.length === 1 ? warehouseItems[0].id : ''),
    markingProfile: null,
    declarationId: declarationId || null,
    markingBatchId: markingBatchId || null,
    number: '',
    documentNumber: '',
    counterparty: '',
    reason: '',
    notes: '',
    codes: [],
  };
  const isEditor = !!rawOperation || !!entry;
  const canReconcile = view === 'inventory' && canEdit && warehouseItems.length > 0;
  return (
    <div className="logistics-page">
      {isEditor ? (
        warehouses.isLoading || operation.isLoading ? (
          <Loading />
        ) : warehouses.isError ? (
          <ErrorState error={warehouses.error} retry={warehouses.refetch} />
        ) : rawOperation && !operationId ? (
          <Alert severity="error" action={<Button onClick={closeEditor}>К операциям</Button>}>
            Ссылка на операцию недействительна.
          </Alert>
        ) : operation.isError ? (
          <>
            <Button onClick={closeEditor}>К операциям</Button>
            <ErrorState error={operation.error} retry={operation.refetch} />
          </>
        ) : operationId && !operation.currentData ? (
          <Loading />
        ) : entry && !operationId && !canEdit ? (
          <Alert severity="warning" action={<Button onClick={closeEditor}>К операциям</Button>}>
            Складские операции создают специалисты компании.
          </Alert>
        ) : entry && !operationId && warehouseItems.length < (entry.type === 'Transfer' ? 2 : 1) ? (
          <>
            <Button onClick={closeEditor}>К операциям</Button>
            <EmptyState
              title={
                entry.type === 'Transfer'
                  ? 'Для перемещения нужны два склада'
                  : 'Добавьте первый склад'
              }
              text={
                entry.type === 'Transfer'
                  ? 'Добавьте склад отправления и склад назначения.'
                  : 'Выберите склад для новой операции.'
              }
            >
              <Button
                variant="contained"
                startIcon={<AddRounded />}
                onClick={() => setWarehouseDialog(true)}
              >
                Добавить склад
              </Button>
            </EmptyState>
          </>
        ) : (
          <LogisticsOperationEditor
            key={operationId || `new:${newType}:${declarationId}:${markingBatchId}`}
            initialDraft={draft}
            operation={operation.currentData}
            warehouses={warehouseItems}
            onClose={closeEditor}
            onCreated={(id) => change({ operationId: id, new: null })}
          />
        )
      ) : (
        <>
          <PageTitle
            title="Логистика"
            subtitle="Приёмки, перемещения, отгрузки и выбытия маркированных товаров."
          >
            {canReconcile && (
              <Button
                variant="contained"
                startIcon={<FactCheckOutlined />}
                onClick={() => change({ reconcile: '1' })}
              >
                Начать инвентаризацию
              </Button>
            )}
            {!isDesktop && (
              <Button
                component={Link}
                to="/crpt?service=documents"
                variant="outlined"
                endIcon={<ArrowOutwardRounded />}
              >
                Документы маркировки
              </Button>
            )}
          </PageTitle>
          {canEdit && view === 'operations' && (
            <div className="logistics-entry-actions">
              {Object.entries(entryTypes).map(([key, item]) => (
                <button
                  type="button"
                  className="logistics-entry"
                  key={key}
                  onClick={() => change({ new: key, page: null })}
                >
                  <span className={`logistics-entry-icon logistics-${key}`}>
                    <item.icon />
                  </span>
                  <strong>{item.title}</strong>
                  <ArrowOutwardRounded className="logistics-entry-arrow" />
                </button>
              ))}
            </div>
          )}
          <Paper className="logistics-card logistics-board">
            {warehouses.isLoading ? (
              <Loading />
            ) : warehouses.isError ? (
              <ErrorState error={warehouses.error} retry={warehouses.refetch} />
            ) : (
              <>
                {view !== 'warehouses' && (
                  <div className="logistics-filters">
                    <TextField
                      select
                      size="small"
                      label="Склад"
                      value={warehouseId}
                      onChange={(event) => change({ warehouseId: event.target.value, page: null })}
                    >
                      <MenuItem value="">Все склады</MenuItem>
                      {warehouseItems.map((item) => (
                        <MenuItem key={item.id} value={item.id}>
                          {item.name}
                        </MenuItem>
                      ))}
                    </TextField>
                    {view === 'operations' && (
                      <>
                        <TextField
                          select
                          size="small"
                          label="Тип операции"
                          value={filters.type || ''}
                          onChange={(event) => change({ type: event.target.value, page: null })}
                        >
                          <MenuItem value="">Все типы</MenuItem>
                          {Object.entries(logisticsTypeLabels).map(([type, label]) => (
                            <MenuItem key={type} value={type}>
                              {label}
                            </MenuItem>
                          ))}
                        </TextField>
                        <TextField
                          select
                          size="small"
                          label="Складской статус"
                          value={filters.status || ''}
                          onChange={(event) => change({ status: event.target.value, page: null })}
                        >
                          <MenuItem value="">Все статусы</MenuItem>
                          <MenuItem value="Draft">Черновик</MenuItem>
                          <MenuItem value="Posted">Проведено</MenuItem>
                        </TextField>
                        {declarationId && (
                          <Chip
                            label="По декларации"
                            onDelete={() => change({ declarationId: null, page: null })}
                          />
                        )}
                        {markingBatchId && (
                          <Chip
                            label="По партии"
                            onDelete={() => change({ batchId: null, page: null })}
                          />
                        )}
                        {filters.itemCode && (
                          <Chip
                            label={`Код: ${filters.itemCode}`}
                            onDelete={() => change({ itemCode: null, page: null })}
                          />
                        )}
                      </>
                    )}
                  </div>
                )}
                {view === 'operations' && (
                  <OperationsList
                    firmId={firmId}
                    warehouses={warehouseItems}
                    warehouseId={warehouseId}
                    page={page}
                    filters={filters}
                    onPage={(next) => change({ page: String(next) })}
                    onOpen={(id) => change({ operationId: id })}
                  />
                )}
                {view === 'inventory' && warehouseItems.length === 0 && (
                  <EmptyState
                    title="Складов пока нет"
                    text="Добавьте склад, чтобы учитывать остатки и проводить сверку."
                  >
                    {canEdit && (
                      <Button
                        variant="contained"
                        startIcon={<AddRounded />}
                        onClick={() => setWarehouseDialog(true)}
                      >
                        Добавить склад
                      </Button>
                    )}
                  </EmptyState>
                )}
                {view === 'inventory' && warehouseItems.length > 0 && (
                  <InventoryList
                    firmId={firmId}
                    warehouses={warehouseItems}
                    warehouseId={warehouseId}
                    page={page}
                    onPage={(next) => change({ page: String(next) })}
                    onOpen={(id) => change({ operationId: id })}
                    onHistory={(code) =>
                      change({
                        view: 'operations',
                        itemCode: code,
                        status: 'Posted',
                        warehouseId: null,
                        type: null,
                        declarationId: null,
                        batchId: null,
                        page: null,
                      })
                    }
                  />
                )}
                {view === 'warehouses' && (
                  <WarehouseList
                    warehouses={warehouseItems}
                    canEdit={canEdit}
                    onCreate={() => setWarehouseDialog(true)}
                    onOpen={(id) => change({ view: 'inventory', warehouseId: id, page: null })}
                  />
                )}
              </>
            )}
          </Paper>
        </>
      )}
      {warehouseDialog && <WarehouseDialog onClose={() => setWarehouseDialog(false)} />}
      {!isEditor && canReconcile && params.get('reconcile') === '1' && (
        <LogisticsInventoryReconciliation
          key={`${firmId}:${warehouseId}`}
          warehouses={warehouseItems}
          initialWarehouseId={warehouseId}
          onClose={() => change({ reconcile: null })}
        />
      )}
    </div>
  );
}

interface ListProps {
  firmId: string;
  warehouses: LogisticsWarehouse[];
  warehouseId: string;
  page: number;
  onPage: (page: number) => void;
  onOpen: (id: string) => void;
}

function ListFooter({
  page,
  total,
  onPage,
}: {
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <TablePagination
      component="div"
      count={total}
      page={Math.max(0, Math.min(page - 1, Math.ceil(total / pageSize) - 1))}
      rowsPerPage={pageSize}
      rowsPerPageOptions={[]}
      onPageChange={(_, value) => onPage(value + 1)}
      labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
      getItemAriaLabel={(type) => (type === 'next' ? 'Следующая страница' : 'Предыдущая страница')}
    />
  );
}

function OperationsList(props: ListProps & { filters: OperationFilters }) {
  const { firmId, warehouseId, page, warehouses, filters, onPage, onOpen } = props;
  const query = logisticsApi.useLogisticsOperationsQuery({
    firmId,
    warehouseId: warehouseId || undefined,
    page,
    pageSize,
    ...filters,
  });
  const data = query.currentData;
  if (query.isError) return <ErrorState error={query.error} retry={query.refetch} />;
  if (!data) return <Loading />;
  if (!data.items.length)
    return (
      <>
        <EmptyState title="Операций пока нет" text="Нет записей по выбранным фильтрам." />
        {page > 1 && <Button onClick={() => onPage(1)}>Первая страница</Button>}
      </>
    );
  return (
    <>
      {query.isFetching && <LinearProgress />}
      <div className="logistics-table-wrap responsive-table">
        <table className="logistics-table" aria-label="Журнал складских операций">
          <thead>
            <tr>
              <th>Операция</th>
              <th>Склад</th>
              <th>Документ</th>
              <th>Коды</th>
              <th>Статус</th>
              <th>{filters.status === 'Posted' ? 'Проведено' : 'Создано'}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((row) => (
              <tr key={row.id}>
                <td className="responsive-table-title">
                  <button
                    className="logistics-table-link"
                    type="button"
                    onClick={() => onOpen(row.id)}
                  >
                    <strong>{row.number}</strong>
                    <span>{logisticsTypeLabels[row.type]}</span>
                  </button>
                </td>
                <td data-label="Склад">
                  {stockName(warehouses, row.warehouseId)}
                  {row.destinationWarehouseId && (
                    <small>→ {stockName(warehouses, row.destinationWarehouseId)}</small>
                  )}
                </td>
                <td data-label="Документ">
                  {row.documentNumber || '—'}
                  {row.counterparty && <small>{row.counterparty}</small>}
                </td>
                <td data-label="Коды">{row.codeCount}</td>
                <td data-label="Статус">
                  <Chip
                    className={
                      row.status === 'Posted'
                        ? 'logistics-status logistics-status-posted'
                        : 'logistics-status'
                    }
                    label={row.status === 'Posted' ? 'Проведено' : 'Черновик'}
                    size="small"
                  />
                  {!isDesktop && row.turnoverReceiptId && <small>Связано с Честным знаком</small>}
                </td>
                <td data-label={filters.status === 'Posted' ? 'Проведено' : 'Создано'}>
                  {dateTime(
                    filters.status === 'Posted' && row.postedAt ? row.postedAt : row.createdAt,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter page={data.page} total={data.total} onPage={onPage} />
    </>
  );
}

function InventoryList({
  firmId,
  warehouseId,
  page,
  warehouses,
  onPage,
  onOpen,
  onHistory,
}: ListProps & { onHistory: (code: string) => void }) {
  const query = logisticsApi.useLogisticsInventoryQuery({
    firmId,
    warehouseId: warehouseId || undefined,
    page,
    pageSize,
  });
  const data = query.currentData;
  if (query.isError) return <ErrorState error={query.error} retry={query.refetch} />;
  if (!data) return <Loading />;
  if (!data.items.length)
    return (
      <>
        <EmptyState
          title="Остатков пока нет"
          text="После проведения приёмки коды появятся в остатках склада."
        />
        {page > 1 && <Button onClick={() => onPage(1)}>Первая страница</Button>}
      </>
    );
  return (
    <>
      {query.isFetching && <LinearProgress />}
      <div className="logistics-table-wrap responsive-table">
        <table className="logistics-table logistics-stock-table" aria-label="Складские остатки">
          <thead>
            <tr>
              <th>Идентификатор единицы</th>
              <th>GTIN</th>
              <th>Склад</th>
              <th>Принято</th>
              <th>Движение</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((row) => (
              <tr key={`${row.receiptOperationId}:${row.code}`}>
                <td className="responsive-table-title" data-label="Идентификатор единицы">
                  <code>{row.code}</code>
                </td>
                <td data-label="GTIN">
                  <code>{row.gtin}</code>
                </td>
                <td data-label="Склад">{stockName(warehouses, row.warehouseId)}</td>
                <td data-label="Принято">{dateTime(row.receivedAt)}</td>
                <td className="responsive-table-actions">
                  <Button size="small" onClick={() => onOpen(row.receiptOperationId)}>
                    Приёмка
                  </Button>
                  <Button size="small" onClick={() => onHistory(row.code)}>
                    История
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter page={data.page} total={data.total} onPage={onPage} />
    </>
  );
}

function WarehouseList({
  warehouses,
  canEdit,
  onCreate,
  onOpen,
}: {
  warehouses: LogisticsWarehouse[];
  canEdit: boolean;
  onCreate: () => void;
  onOpen: (id: string) => void;
}) {
  if (!warehouses.length)
    return (
      <EmptyState
        title="Складов пока нет"
        text="Добавьте площадку для учёта маркированных товаров."
      >
        {canEdit && (
          <Button variant="contained" startIcon={<AddRounded />} onClick={onCreate}>
            Добавить склад
          </Button>
        )}
      </EmptyState>
    );
  return (
    <>
      {canEdit && (
        <div className="logistics-warehouse-toolbar">
          <Button variant="outlined" startIcon={<AddRounded />} onClick={onCreate}>
            Добавить склад
          </Button>
        </div>
      )}
      <ul className="logistics-warehouses">
        {warehouses.map((item) => (
          <li key={item.id}>
            <span className="logistics-entry-icon logistics-receipt">
              <WarehouseOutlined />
            </span>
            <span>
              <strong>{item.name}</strong>
              <small>{item.code}</small>
            </span>
            <Button size="small" startIcon={<Inventory2Outlined />} onClick={() => onOpen(item.id)}>
              Остатки
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

function WarehouseDialog({ onClose }: { onClose: () => void }) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [add, mutation] = logisticsApi.useAddLogisticsWarehouseMutation();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  return (
    <Dialog
      open
      onClose={() => {
        if (!mutation.isLoading) onClose();
      }}
      fullWidth
      maxWidth="xs"
      aria-labelledby="logistics-warehouse-title"
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!name.trim() || !code.trim() || mutation.isLoading) return;
          setError('');
          try {
            await add({ firmId, name: name.trim(), code: code.trim() }).unwrap();
            notify('Склад добавлен');
            onClose();
          } catch (reason) {
            setError(errorMessage(reason));
          }
        }}
      >
        <DialogTitle id="logistics-warehouse-title">Добавить склад</DialogTitle>
        <DialogContent className="logistics-warehouse-form">
          <TextField
            autoFocus
            required
            label="Название склада"
            value={name}
            onChange={(event) => setName(event.target.value)}
            inputProps={{ maxLength: 120 }}
          />
          <TextField
            required
            label="Код склада"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputProps={{ maxLength: 32 }}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={mutation.isLoading}>
            Отмена
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={mutation.isLoading || !name.trim() || !code.trim()}
          >
            {mutation.isLoading ? 'Сохраняем…' : 'Добавить'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
