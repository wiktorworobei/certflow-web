import type {
  HonestSignDocumentDetails,
  HonestSignDocumentSummary,
} from '../marking/lib/honest-sign/documentsApiService';
import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import type { TurnoverCodeInfo, TurnoverReceipt } from './turnover';

export const packingKinds = {
  PRODUCT_SET: 'Сформировать набор (КИН)',
  GROUP: 'Сформировать групповую упаковку (КИГУ)',
  BOX: 'Сформировать транспортную упаковку (КИТУ)',
  ADDING: 'Добавить в КИТУ',
  REMOVING: 'Изъять из КИТУ',
  DISAGGREGATE: 'Расформировать упаковку',
  ATK_AGGREGATE: 'Сформировать АТК',
  ATK_ADDING: 'Добавить в АТК',
  ATK_REMOVING: 'Изъять из АТК',
  ATK_DISAGGREGATE: 'Расформировать АТК',
};
export type PackingKind = keyof typeof packingKinds;
export const packingDocumentNames: Record<string, string> = {
  AGGREGATION_DOCUMENT: 'Формирование упаковки',
  REAGGREGATION_DOCUMENT: 'Изменение КИТУ',
  DISAGGREGATION_DOCUMENT: 'Расформирование упаковки',
  ATK_AGGREGATION: 'Формирование АТК',
  ATK_TRANSFORMATION: 'Изменение АТК',
  ATK_DISAGGREGATION: 'Расформирование АТК',
};
export type PackingMember = { cis: string; members: PackingMember[] };
type PackingInspection = {
  codeInfo: TurnoverCodeInfo & {
    gtin: string | null;
    status: string | null;
    ownerInn: string | null;
  };
  parent: string | null;
  members: PackingMember[] | null;
  events: {
    cis: string;
    operationType: string;
    operationDate: string | null;
    parent: string | null;
  }[];
};
type PackingSetCard = {
  gtin: string;
  productName: string | null;
  items: { gtin: string; quantity: number }[];
};
type SetComposition = {
  sets: {
    kin: string;
    expectedCount: number;
    actualCount: number | null;
    missingCount: number | null;
    unexpectedCount: number | null;
  }[];
};
export type PackingCursor = { did: string; orderedColumnValue: string };
type PackingPage = { items: HonestSignDocumentSummary[]; nextCursor: PackingCursor | null };
export type PackingDraft = {
  kind: PackingKind;
  productGroup: string;
  parentCode: string;
  childCodes: string[];
  partNumber?: string;
  transportConfirmed?: boolean;
};

const base = '/api/honest-sign/packing/';
async function request<T>(read: () => Promise<{ data: T }>) {
  try {
    return (await read()).data;
  } catch (error) {
    throw toHttpError('Не удалось получить данные упаковки.', error);
  }
}

export const packingApi = {
  prepare: (draft: PackingDraft, requestId: string) => {
    const { kind, productGroup, parentCode, childCodes } = draft;
    const customs = kind.startsWith('ATK_');
    const change = ['DISAGGREGATE', 'REMOVING', 'ADDING'].includes(kind);
    const path = customs ? 'atk/prepare' : change ? 'changes/prepare' : 'prepare';
    const body = customs
      ? { requestId, productGroup, kind: kind.slice(4), atk: parentCode || null, codes: childCodes }
      : { ...draft, requestId };
    return request(() => apiClient.post<TurnoverReceipt>(base + path, body, { timeout: 310_000 }));
  },
  setCard: (gtin: string) =>
    request(() => apiClient.get<PackingSetCard>(base + 'set-card', { params: { gtin } })),
  inspect: (productGroup: string, code: string) =>
    request(() => apiClient.post<PackingInspection>(base + 'inspect', { productGroup, code })),
  list: (
    productGroup: string,
    filters: Record<string, string>,
    cursor: PackingCursor | null,
    signal: AbortSignal,
  ) =>
    request(() =>
      apiClient.get<PackingPage>(base + 'documents', {
        params: { productGroup, ...filters, ...cursor },
        signal,
      }),
    ),
  get: (productGroup: string, id: string) =>
    request(() =>
      apiClient.get<HonestSignDocumentDetails>(base + 'documents/' + encodeURIComponent(id), {
        params: { productGroup },
      }),
    ),
  composition: (productGroup: string, id: string) =>
    request(() =>
      apiClient.get<SetComposition>(
        base + 'documents/' + encodeURIComponent(id) + '/set-composition',
        { params: { productGroup } },
      ),
    ),
  currentAtk: (productGroup: string, id: string) =>
    request(() =>
      apiClient.get<{ currentAtk: string | null }>(
        base + 'atk/' + encodeURIComponent(id) + '/current',
        { params: { productGroup } },
      ),
    ),
};
