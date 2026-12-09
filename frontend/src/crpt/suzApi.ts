import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import type { SuzCatalogItem, SuzCatalogProductsPage, SuzOrder, SuzReceipt } from './suz';
async function request<T>(fn: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await fn()).data;
  } catch (e) {
    throw toHttpError('Операция СУЗ не выполнена.', e);
  }
}
const base = '/api/honest-sign/suz';
export type SuzAction = { action?: string; state: string | null; providerSuccess: boolean | null };
export type SuzDraft = {
  documentId: string;
  documentType: string;
  status: string;
  productGroup: string;
  payloadHash: string | null;
  signingContent: string;
  lastAction: SuzAction | null;
};
export const suzApi = {
  resources: (resource: string, params: Record<string, string | number>) =>
    request(() => apiClient.get<unknown>(`${base}/resources/${resource}`, { params })),
  draft: (id: string) =>
    request(() =>
      apiClient.get<SuzDraft>(`${base}/drafts/${id}/action`, {
        params: { includeSigningContent: true },
      }),
    ),
  signDraft: (id: string, payloadHash: string, signature: string) =>
    request(() =>
      apiClient.post<SuzAction>(`${base}/drafts/${id}/sign`, { payloadHash, signature }),
    ),
  deleteDraft: (id: string, payloadHash: string) =>
    request(() => apiClient.delete<SuzAction>(`${base}/drafts/${id}`, { params: { payloadHash } })),
  revocation: (id: string) =>
    request(() => apiClient.get<SuzAction>(`${base}/connections/${id}/revocation`)),
  revoke: (connectionId: string, confirmation: string, position: number, limit: number) =>
    request(() =>
      apiClient.post<SuzAction>(`${base}/connections/revoke`, {
        connectionId,
        confirmation,
        position,
        limit,
      }),
    ),
  recovery: () =>
    request(() =>
      apiClient.post<unknown>(`${base}/orders/emergency-recovery`, { fullDataLossConfirmed: true }),
    ),
  orderProducts: (orderId: string) =>
    request(() =>
      apiClient.get<unknown>('/api/honest-sign/orders/products', { params: { orderId } }),
    ),
  converter: (orderId: string) =>
    request(() =>
      apiClient.post<{ codesCount: number }>(
        `/api/honest-sign/orders/${encodeURIComponent(orderId)}/converter`,
      ),
    ),
  catalogItem: (gtin: string, subaccount: boolean) =>
    request(() =>
      apiClient.get<SuzCatalogItem>(`${base}/catalog-product`, { params: { gtin, subaccount } }),
    ),
  catalogProducts: (productGroup: string, page: number, signal: AbortSignal) =>
    request(() =>
      apiClient.get<SuzCatalogProductsPage>(`${base}/catalog-products`, {
        params: { productGroup, page },
        signal,
      }),
    ),
  orders: (payload: unknown, signal?: AbortSignal) =>
    request(() =>
      apiClient.post<{ items: SuzOrder[]; totalItems: number }>(
        '/api/honest-sign/orders/search',
        payload,
        { signal },
      ),
    ),
  list: (page: number, signal?: AbortSignal) =>
    request(() => apiClient.get<SuzReceipt[]>(`${base}/operations`, { params: { page }, signal })),
  get: (id: string) => request(() => apiClient.get<SuzReceipt>(`${base}/operations/${id}`)),
  prepare: (requestId: string, kind: 'Create' | 'Close', payload: unknown) =>
    request(() => apiClient.post<SuzReceipt>(`${base}/prepare`, { requestId, kind, payload })),
  sign: (id: string, signature: string, certificateThumbprint: string) =>
    request(() =>
      apiClient.post<SuzReceipt>(`${base}/operations/${id}/sign`, {
        signature,
        certificateThumbprint,
      }),
    ),
  codes: (payload: {
    requestId: string;
    orderId: string;
    gtin: string;
    quantity: number;
    blockId?: string;
  }) => request(() => apiClient.post<SuzReceipt>(`${base}/codes`, payload)),
  blocks: (orderId: string, gtin: string) =>
    request(() => apiClient.get<unknown>(`${base}/blocks`, { params: { orderId, gtin } })),
  archive: (payload: {
    requestId: string;
    name: string;
    codes: string[];
    documentIds: string[];
    fileNames?: string[];
  }) => request(() => apiClient.post<SuzReceipt>(`${base}/archive`, payload)),
};
