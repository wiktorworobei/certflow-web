import {
  captureRequestScope,
  isRequestScopeCurrent,
  type SessionIdentity,
} from '../requestScope.ts';

export const journalLimit = 50;
const operations = ['list', 'read', 'draft', 'edit'] as const;
const transports = ['desktop', 'server', 'extension'] as const;
const outcomes = [
  'success',
  'error',
  'uncertain',
  'network',
  'timeout',
  'expired',
  'invalid',
  'cancelled',
] as const;

export type RequestSummary = {
  operation: (typeof operations)[number];
  transport?: (typeof transports)[number];
  status?: number;
  elapsed: number;
  outcome: (typeof outcomes)[number];
};
export type JournalEntry = Readonly<RequestSummary & { time: number; sequence: number }>;

let entries: readonly JournalEntry[] = [];
let sequence = 0;
let generation = 0;
let active = false;
const listeners = new Set<() => void>();

export function subscribeJournal(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const journalEntries = () => entries;
export const journalScope = () => generation;

function publish(next: readonly JournalEntry[]) {
  entries = Object.freeze(next);
  for (const listener of listeners) listener();
}

export function clearJournal() {
  // A request started before a clear or a workspace change must not repopulate the journal.
  generation++;
  if (entries.length) publish([]);
}

// Subscribe once at the transport boundary, including when the FGIS page is not mounted.
// Capture only the project scope. Never retain the session object or its credentials.
export function bindJournal(
  getSession: () => SessionIdentity,
  subscribe: (sync: () => void) => () => void,
) {
  let previous: ReturnType<typeof captureRequestScope> | undefined;
  function sync() {
    const session = getSession();
    if (previous && isRequestScopeCurrent(previous, session)) return;
    previous = captureRequestScope(session);
    active = !!previous.userId && !!previous.firmId;
    clearJournal();
  }
  sync();
  const unsubscribe = subscribe(sync);
  return () => {
    unsubscribe();
    active = false;
    clearJournal();
  };
}

export function recordRequest(summary: RequestSummary, scope: number) {
  if (!active || scope !== generation || !operations.includes(summary.operation)) return;
  const { operation, transport, elapsed, outcome, status } = summary;
  // Whitelist individual primitive fields even when an IPC result contains extra properties.
  const http =
    typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
      ? status
      : undefined;
  const entry: JournalEntry = Object.freeze({
    operation,
    transport: transport && transports.includes(transport) ? transport : undefined,
    status: http,
    elapsed: Number.isFinite(elapsed) ? Math.min(86_400_000, Math.max(0, Math.round(elapsed))) : 0,
    outcome:
      outcomes.includes(outcome) && !(outcome === 'success' && http && http >= 400)
        ? outcome
        : 'error',
    time: Date.now(),
    sequence: ++sequence,
  });
  publish([entry, ...entries.slice(0, journalLimit - 1)]);
}

export function journalResult({ status, outcome }: JournalEntry) {
  if (outcome === 'success') return 'Выполнен';
  if (outcome === 'cancelled') return 'Отменён';
  if (outcome === 'uncertain') return 'Нужна сверка';
  if (outcome === 'expired') return 'Токен истёк';
  if (outcome === 'invalid') return 'Неверный формат';
  if (outcome === 'timeout' || status === 408 || status === 504) return 'Время ожидания истекло';
  if (outcome === 'network') return 'Ошибка сети';
  if (status === 401) return 'Требуется вход';
  if (status === 403) return 'Доступ запрещён';
  if (status === 404) return 'Не найдено';
  if (status === 409) return 'Конфликт изменений';
  if (status === 429) return 'Слишком много запросов';
  if (status && status >= 500) return 'Ошибка сервера';
  if (status && status >= 400) return 'Запрос отклонён';
  return 'Ошибка запроса';
}
