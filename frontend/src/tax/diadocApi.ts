import { authenticatedFetch } from '../authenticatedFetch';
import { assertRequestScope, captureRequestScope } from '../requestScope';
import { api, download, store } from '../store';
import { fiscalRoot } from './taxApi';

export type DiadocBox = { boxId: string; title: string; inn: string; kpp: string };
export type DiadocDirection = 'inbound' | 'outbound';
export type DiadocDocument = {
  messageId: string;
  entityId: string;
  fileName: string;
  title: string;
  type: string;
  counterparty: string;
  dateUtc: string | null;
  status: string;
};
type DiadocPage = { items: DiadocDocument[]; nextCursor: string | null; totalCount: number };
export type DiadocContext = { firmId: string; profile: string; boxId: string };
export type DiadocSendInput = {
  recipientBoxId: string;
  fileName: string;
  contentBase64: string;
  signatureBase64: string;
  needRecipientSignature: boolean;
};
type DiadocSendResult = {
  messageId: string | null;
  entityId: string | null;
  retryAfterSeconds: number | null;
};

function diadocRequest({ firmId, profile, boxId }: DiadocContext, resource: string) {
  return { url: `${fiscalRoot(firmId)}/diadoc/${resource}`, params: { profile, boxId } };
}

const outgoingTag = ({ firmId, profile, boxId }: DiadocContext) => ({
  type: 'DiadocOutgoing' as const,
  id: `${firmId}:${profile}:${boxId}`,
});

export const diadocApi = api.enhanceEndpoints({ addTagTypes: ['DiadocOutgoing'] }).injectEndpoints({
  endpoints: (build) => ({
    diadocBoxes: build.query<{ items: DiadocBox[] }, DiadocContext>({
      query: (connection) => diadocRequest(connection, 'boxes'),
    }),
    diadocDocuments: build.query<
      DiadocPage,
      DiadocContext & { direction: DiadocDirection; cursor?: string }
    >({
      query: ({ direction, cursor, ...connection }) => {
        const { url, params } = diadocRequest(connection, 'documents');
        return { url, params: { ...params, direction, cursor } };
      },
      providesTags: (_result, _error, args) =>
        args.direction === 'outbound' ? [outgoingTag(args)] : [],
    }),
  }),
});

export function downloadDiadocDocument(
  connection: DiadocContext,
  { messageId, entityId, fileName }: DiadocDocument,
) {
  const { url, params } = diadocRequest(connection, 'documents/content');
  const query = new URLSearchParams({ ...params, messageId, entityId });
  return download(`${url}?${query}`, fileName || 'document.bin');
}

export async function sendDiadocDocument(connection: DiadocContext, input: DiadocSendInput) {
  const { url, params } = diadocRequest(connection, 'documents');
  const scope = captureRequestScope(store.getState().session);
  const response = await authenticatedFetch(`${url}?${new URLSearchParams(params)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const result = (await response.json()) as DiadocSendResult;
  assertRequestScope(scope, store.getState().session);
  const pending = response.status === 202;
  if (!pending) store.dispatch(diadocApi.util.invalidateTags([outgoingTag(connection)]));
  return { ...result, pending };
}
