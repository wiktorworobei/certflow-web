import { api, store } from '../store';
import { authenticatedFetch } from '../authenticatedFetch';
import { assertRequestScope, captureRequestScope } from '../requestScope';
import type { Page } from '../types';

export type TaxKind = 'upd' | 'report';
export type FiscalConnection = {
  profile: string;
  diadocReady: boolean;
  externReady: boolean;
  senderInn: string;
  senderKpp: string;
  diadocBoxId: string;
  externAccountId: string;
  diadocInn?: string;
  diadocKpp?: string;
  externInn?: string;
  externKpp?: string;
};
export type FiscalReceipt = { id: string; name: string; type: string; canDownload: boolean };
export type FiscalDocument = {
  id: string;
  dealId?: string | null;
  kind: TaxKind;
  title: string;
  fileName: string;
  profile: string;
  recipient: string;
  state: string;
  editable: boolean;
  operatorStatus: string;
  webUrl: string;
  version: number;
  updatedAtUtc: string;
  receipts: FiscalReceipt[];
};
export type FiscalInput = {
  kind: TaxKind;
  title: string;
  fileName: string;
  xmlBase64: string;
  signatureBase64: string | null;
  recipient: string;
  dealId: string | null;
};
export const fiscalRoot = (firmId: string) => `/firms/${firmId}/tax`;
export const fiscalFilePath = (firmId: string, id: string) =>
  `${fiscalRoot(firmId)}/documents/${id}`;
const tag = (firmId: string) => [{ type: 'TaxDocuments' as const, id: firmId }];
export const taxApi = api.enhanceEndpoints({ addTagTypes: ['TaxDocuments'] }).injectEndpoints({
  endpoints: (build) => ({
    fiscalConnection: build.query<FiscalConnection, string>({
      query: (firmId) => `${fiscalRoot(firmId)}/connection`,
    }),
    fiscalDocuments: build.query<
      Page<FiscalDocument>,
      { firmId: string; kind: TaxKind; page: number; dealId?: string }
    >({
      query: ({ firmId, ...params }) => ({ url: `${fiscalRoot(firmId)}/documents`, params }),
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    editFiscalDocument: build.mutation<
      unknown,
      { firmId: string; id: string; version: number; title?: string }
    >({
      query: ({ firmId, id, version, title }) =>
        title == null
          ? { url: fiscalFilePath(firmId, id), method: 'DELETE', params: { version } }
          : { url: fiscalFilePath(firmId, id), method: 'PUT', body: { title, version } },
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
    fiscalExchange: build.mutation<
      FiscalDocument,
      { firmId: string; id: string; version: number; action: 'send' | 'sync' }
    >({
      query: ({ firmId, id, version, action }) => ({
        url: `${fiscalFilePath(firmId, id)}/${action}`,
        method: 'POST',
        body: { version },
      }),
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
  }),
});
// Documents and operator credentials travel directly to the firm-scoped API.
async function postPrivate<T>(
  url: string,
  method: 'POST' | 'PUT',
  data: unknown,
): Promise<T | undefined> {
  const scope = captureRequestScope(store.getState().session);
  const response = await authenticatedFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.text();
  assertRequestScope(scope, store.getState().session);
  return result ? (JSON.parse(result) as T) : undefined;
}
export async function uploadFiscalDocument(firmId: string, data: FiscalInput) {
  const result = await postPrivate<FiscalDocument>(`${fiscalRoot(firmId)}/documents`, 'POST', data);
  store.dispatch(taxApi.util.invalidateTags(tag(firmId)));
  return result;
}
export const saveFiscalConnection = (
  firmId: string,
  profile: string,
  provider: string,
  data: { inn: string; kpp: string; accountId: string; token: string; certificateBase64?: string },
) => postPrivate(`${fiscalRoot(firmId)}/connection/${profile}/${provider}`, 'PUT', data);
export const selectFiscalProfile = (firmId: string, profile: string) =>
  postPrivate(`${fiscalRoot(firmId)}/connection/profile`, 'POST', { profile });
export const fiscalProfile = (profile: string) =>
  profile === 'Production' ? 'Рабочий контур' : 'Песочница';
export const providerName = (kind: TaxKind) => (kind === 'upd' ? 'Диадок' : 'Контур.Экстерн');
export const fiscalStateLabels: Record<string, string> = {
  Draft: 'Черновик',
  AtOperator: 'В Экстерне',
  Sent: 'Передан',
  Accepted: 'Принят',
  Warning: 'Есть предупреждение',
  Rejected: 'Отклонён',
};
export function operatorWebUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hostname.startsWith('extern-api.') &&
      ['.kontur.ru', '.testkontur.ru', '.kontur-extern.ru'].some((domain) =>
        url.hostname.endsWith(domain),
      )
    )
      return url.href;
  } catch {
    /* No operator link was returned. */
  }
  return undefined;
}
