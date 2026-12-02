import { api } from '../store';
import type { Page } from '../types';
import type { LogisticsType } from '../logistics/logisticsApi';

export const stageLabels = {
  Lead: 'Новая',
  Negotiation: 'Переговоры',
  Fulfillment: 'Исполнение',
  Won: 'Выиграна',
  Lost: 'Проиграна',
} as const;
export type Stage = keyof typeof stageLabels;
export type AccountFields = {
  name: string;
  inn: string;
  kpp: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
};
export type DealFields = {
  title: string;
  accountId: string;
  stage: Stage;
  amount: number | null;
  expectedCloseDate: string | null;
  notes: string;
};
export type TaskFields = {
  title: string;
  dealId: string | null;
  assigneeId: string | null;
  dueDate: string | null;
  completed: boolean;
  notes: string;
};
type Entity = { id: string; version: number };
export type Account = AccountFields & Entity;
export type Deal = DealFields & Entity & { accountName: string };
export type Task = TaskFields & Entity & { dealTitle: string | null };
export type Named = { id: string; name: string };
export type OperationLink = {
  operationId: string;
  number: string;
  type: LogisticsType;
  dealId: string;
  dealTitle: string;
};
export type Activity = {
  id: string;
  text: string;
  createdAtUtc: string;
  actorId: string;
  actorName: string;
};
type Item = { firmId: string; id: string };
type List = { firmId: string; page: number; pageSize: number; search?: string };
type Save<T> = { firmId: string; id?: string; data: T & { version?: number } };
const root = (firmId: string) => `/firms/${firmId}/crm`;
const tag = (firmId: string) => [{ type: 'Crm' as const, id: firmId }];
function saveRequest<T>(resource: string, { firmId, id, data }: Save<T>) {
  return {
    url: `${root(firmId)}/${resource}${id ? `/${id}` : ''}`,
    method: id ? 'PUT' : 'POST',
    body: data,
  };
}
export const crmApi = api.enhanceEndpoints({ addTagTypes: ['Crm'] }).injectEndpoints({
  endpoints: (build) => ({
    crmAccounts: build.query<Page<Account>, List>({
      query: ({ firmId, ...params }) => ({ url: `${root(firmId)}/accounts`, params }),
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmAccount: build.query<Account, Item>({
      query: ({ firmId, id }) => `${root(firmId)}/accounts/${id}`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmSaveAccount: build.mutation<Account, Save<AccountFields>>({
      query: (a) => saveRequest('accounts', a),
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmDeals: build.query<Page<Deal>, List & { accountId?: string; stage?: Stage }>({
      query: ({ firmId, ...params }) => ({ url: `${root(firmId)}/deals`, params }),
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmDeal: build.query<Deal, Item>({
      query: ({ firmId, id }) => `${root(firmId)}/deals/${id}`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmSaveDeal: build.mutation<Deal, Save<DealFields>>({
      query: (a) => saveRequest('deals', a),
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmTasks: build.query<
      Page<Task>,
      List & { dealId?: string; completed?: boolean; assigneeId?: string; dueBefore?: string }
    >({
      query: ({ firmId, ...params }) => ({ url: `${root(firmId)}/tasks`, params }),
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmTask: build.query<Task, Item>({
      query: ({ firmId, id }) => `${root(firmId)}/tasks/${id}`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmSaveTask: build.mutation<Task, Save<TaskFields>>({
      query: (a) => saveRequest('tasks', a),
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmAssignees: build.query<Named[], string>({
      query: (firmId) => `${root(firmId)}/assignees`,
    }),
    crmDealOperations: build.query<OperationLink[], Item>({
      query: ({ firmId, id }) => `${root(firmId)}/deals/${id}/operations`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmOperationDeal: build.query<OperationLink | null, Item>({
      query: ({ firmId, id }) => `${root(firmId)}/operations/${id}/deal`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmLinkOperation: build.mutation<
      unknown,
      { firmId: string; dealId: string; operationId: string; unlink?: boolean }
    >({
      query: ({ firmId, dealId, operationId, unlink }) => ({
        url: `${root(firmId)}/deals/${dealId}/operations/${operationId}`,
        method: unlink ? 'DELETE' : 'PUT',
      }),
      invalidatesTags: (_r, _e, a) => tag(a.firmId),
    }),
    crmActivity: build.query<Activity[], Item>({
      query: ({ firmId, id }) => `${root(firmId)}/deals/${id}/activity`,
      providesTags: (_r, _e, a) => tag(a.firmId),
    }),
  }),
});
