import { api } from '../store';
import type { Page } from '../types';

export type LogisticsType = 'Receipt' | 'Shipment' | 'Withdrawal' | 'Transfer';
export type LogisticsStatus = 'Draft' | 'Posted';
export type LogisticsProfile = 'Sandbox' | 'Production';

export interface LogisticsWarehouse {
  id: string;
  name: string;
  code: string;
}

export interface LogisticsOperationSummary {
  id: string;
  type: LogisticsType;
  status: LogisticsStatus;
  warehouseId: string;
  destinationWarehouseId?: string | null;
  number: string;
  documentNumber?: string | null;
  counterparty?: string | null;
  reason?: string | null;
  notes?: string | null;
  declarationId?: string | null;
  markingBatchId?: string | null;
  markingProfile?: LogisticsProfile | null;
  version: number;
  createdAt: string;
  postedAt?: string | null;
  turnoverReceiptId?: string | null;
  codeCount: number;
}

export interface LogisticsOperation extends LogisticsOperationSummary {
  codes: string[];
}

export interface LogisticsDraft {
  type: LogisticsType;
  warehouseId: string;
  destinationWarehouseId?: string | null;
  number: string;
  documentNumber: string;
  counterparty: string;
  reason: string;
  notes: string;
  declarationId: string | null;
  markingBatchId: string | null;
  markingProfile: LogisticsProfile | null;
  codes: string[];
  version?: number;
  requestId?: string;
}

export interface LogisticsStockUnit {
  code: string;
  gtin: string;
  warehouseId: string;
  receivedAt: string;
  receiptOperationId: string;
}

export interface LogisticsInventoryDifference {
  code: string;
  gtin: string;
  expected: number;
  counted: number;
  duplicateScans: number;
}

export interface LogisticsInventoryReconciliationResult {
  warehouse: LogisticsWarehouse;
  checkedAt: string;
  expectedCount: number;
  countedCount: number;
  matchedCount: number;
  missingCount: number;
  unexpectedCount: number;
  duplicateScanCount: number;
  differences: LogisticsInventoryDifference[];
}

export interface LogisticsBatchSource {
  id: string;
  declarationId: string;
  reference: string;
  registrationNumber?: string | null;
  productName: string;
  gtin: string;
  batchNumber: string;
  codeCount: number;
  markingProfile: LogisticsProfile;
}

interface PageArgs {
  firmId: string;
  warehouseId?: string;
  page: number;
  pageSize: number;
}

const root = (firmId: string) => `/firms/${firmId}/logistics`;
const warehouseTag = { type: 'Logistics', id: 'warehouses' } as const;
const operationTag = { type: 'Logistics', id: 'operations' } as const;
const stockTag = { type: 'Logistics', id: 'inventory' } as const;
const detailTag = (id: string) => ({ type: 'Logistics', id }) as const;

export const logisticsTypeLabels: Record<LogisticsType, string> = {
  Receipt: 'Приёмка',
  Shipment: 'Отгрузка',
  Transfer: 'Перемещение',
  Withdrawal: 'Выбытие',
};

export const logisticsApi = api.enhanceEndpoints({ addTagTypes: ['Logistics'] }).injectEndpoints({
  endpoints: (build) => ({
    logisticsWarehouses: build.query<LogisticsWarehouse[], string>({
      query: (firmId) => `${root(firmId)}/warehouses`,
      providesTags: [warehouseTag],
    }),
    addLogisticsWarehouse: build.mutation<
      LogisticsWarehouse,
      { firmId: string; name: string; code: string }
    >({
      query: ({ firmId, ...body }) => ({ url: `${root(firmId)}/warehouses`, method: 'POST', body }),
      invalidatesTags: (result) => (result ? [warehouseTag] : []),
    }),
    logisticsOperations: build.query<
      Page<LogisticsOperationSummary>,
      PageArgs & {
        type?: LogisticsType;
        status?: LogisticsStatus;
        declarationId?: string;
        markingBatchId?: string;
        itemCode?: string;
      }
    >({
      query: ({ firmId, ...params }) => ({ url: `${root(firmId)}/operations`, params }),
      providesTags: [operationTag],
    }),
    logisticsOperation: build.query<LogisticsOperation, { firmId: string; id: string }>({
      query: ({ firmId, id }) => `${root(firmId)}/operations/${encodeURIComponent(id)}`,
      providesTags: (_result, _error, { id }) => [detailTag(id)],
    }),
    saveLogisticsDraft: build.mutation<
      LogisticsOperation,
      { firmId: string; id?: string; data: LogisticsDraft }
    >({
      query: ({ firmId, id, data }) => ({
        url: `${root(firmId)}/operations${id ? `/${encodeURIComponent(id)}` : ''}`,
        method: id ? 'PUT' : 'POST',
        body: data,
      }),
      invalidatesTags: (result, _error, { id }) =>
        result ? [operationTag, ...(id ? [detailTag(id)] : [])] : [],
    }),
    postLogisticsOperation: build.mutation<
      LogisticsOperation,
      { firmId: string; id: string; version: number }
    >({
      query: ({ firmId, id, version }) => ({
        url: `${root(firmId)}/operations/${encodeURIComponent(id)}/post`,
        method: 'POST',
        body: { version },
      }),
      invalidatesTags: (result, _error, { id }) =>
        result ? [operationTag, stockTag, detailTag(id)] : [],
    }),
    logisticsInventory: build.query<Page<LogisticsStockUnit>, PageArgs>({
      query: ({ firmId, ...params }) => ({ url: `${root(firmId)}/inventory`, params }),
      providesTags: [stockTag],
    }),
    reconcileLogisticsInventory: build.mutation<
      LogisticsInventoryReconciliationResult,
      { firmId: string; warehouseId: string; codes: string[] }
    >({
      query: ({ firmId, ...body }) => ({
        url: `${root(firmId)}/inventory/reconcile`,
        method: 'POST',
        body,
      }),
    }),
    logisticsBatchSources: build.query<LogisticsBatchSource[], { firmId: string; search?: string }>(
      {
        query: ({ firmId, search }) => ({
          url: `${root(firmId)}/sources/batches`,
          params: { search },
        }),
      },
    ),
    logisticsBatchSource: build.query<
      LogisticsBatchSource & { codes: string[] },
      { firmId: string; id: string; declarationId?: string }
    >({
      query: ({ firmId, id, declarationId }) => ({
        url: `${root(firmId)}/sources/batches/${encodeURIComponent(id)}`,
        params: { declarationId },
      }),
      keepUnusedDataFor: 0,
    }),
  }),
});
