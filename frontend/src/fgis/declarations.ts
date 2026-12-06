import { authenticatedFetch } from '../authenticatedFetch';
import { isDesktop, invoke } from '../desktopRuntime';
import { assertRequestScope, captureRequestScope } from '../requestScope';
import { store } from '../store';
import { errorMessage } from '../types';
import draft from './draft.json';
import { parseDraftJson } from './draftContract';
import { isRecord, readList, validId } from './registryData';
import { validSessionCookie } from './sessionCookie';
import { providerError, safeMessage } from './providerError';
import { isExpiredToken } from './tokenExpiry';
import { bindJournal, journalScope, recordRequest } from './journalStore';

bindJournal(() => store.getState().session, store.subscribe);

export { validId };

export const declarationsUrl = 'https://srd.fsa.gov.ru/api/v1/srd/common/declarations';

export const methods = {
  list: {
    title: 'Список деклараций',
    verb: 'POST',
    path: 'get',
    description:
      'Задайте размер страницы в size и номер в page, начиная с 0. В filter укажите условия отбора, в columnsSort — порядок сортировки.',
    response:
      'В items приходят декларации, в size — размер страницы, в total — общее число записей.',
    sample: {
      items: [
        {
          id: 123,
          idStatus: 20,
          applicantName: 'Пример заявителя',
          productFullName: 'Пример продукции',
        },
      ],
      size: 1,
      total: 1,
    },
  },
  draft: {
    title: 'Создание черновика',
    verb: 'POST',
    path: 'draft',
    description:
      'Проверьте тип декларации, схему и регламенты. Заполните данные заявителя, изготовителя и продукции. Для нового черновика оставьте idDeclaration равным null.',
    response: 'Идентификатор созданного черновика может находиться в поле id или idDeclaration.',
    sample: { id: 123 },
  },
  read: {
    title: 'Декларация по ID',
    verb: 'GET',
    path: '{id}',
    description:
      'Введите ID из списка деклараций или из ответа на создание черновика. Тело запроса не требуется.',
    response:
      'В ответе приходят реквизиты декларации, заявитель, изготовитель, продукция, документы и история статусов.',
    sample: {
      idDeclaration: 123,
      idStatus: 20,
      applicant: { fullName: 'Пример заявителя' },
      manufacturer: { fullName: 'Пример изготовителя' },
      product: { fullName: 'Пример продукции' },
      documents: {},
      statusChanges: [{ idStatus: 20 }],
    },
  },
  edit: {
    title: 'Редактирование',
    verb: 'POST',
    path: '{id}',
    description:
      'Укажите ID и заполните полные данные декларации с учётом изменений. Сохраните текущие идентификаторы связанных записей. Поле idDeclaration должно совпадать с ID в адресе.',
    response: 'Результат определяет HTTP-статус. Тело ответа может быть пустым.',
    sample: null,
  },
} as const;

export type Operation = keyof typeof methods;

export const listBody = {
  size: 10,
  page: 0,
  count: 1,
  filter: {
    status: [],
    idDeclType: [],
    idCertObjectType: [],
    idProductType: [],
    idGroupRU: [],
    idGroupEEU: [],
    idTechReg: [],
    idApplicantType: [],
    regDate: { minDate: '', maxDate: '' },
    endDate: { minDate: '', maxDate: '' },
    columnsSearch: [],
  },
  columnsSort: [{ column: 'id', sort: 'DESC' }],
};

export const pretty = (value: unknown) => JSON.stringify(value, null, 2);

export function template(operation: Operation, id: string) {
  if (operation === 'list') return pretty(listBody);
  if (operation === 'read') return '';
  if (operation === 'draft') return pretty(draft);
  // The edit example shares the draft structure but includes existing records and status history.
  return pretty({
    ...draft,
    idDeclaration: validId(id) ? Number(id) : null,
    idStatus: 20,
    awaitOperatorCheck: null,
    applicant: {
      ...draft.applicant,
      responsibleSurname: null,
      responsibleFirstName: null,
      responsiblePatronymic: null,
      responsiblePosition: null,
      responsibleDocDate: null,
      responsibleDocName: null,
      responsibleDocNumber: null,
      contacts: [{ idContact: null, idContactType: 4, value: '' }],
      addresses: [{ ...draft.applicant.addresses[0], idCodeOksm: '643' }],
    },
    manufacturer: { ...draft.manufacturer, idApplicantType: undefined, responsibleDocDate: null },
    statusChanges: [
      { idChangeStatus: null, idStatus: 20, beginDate: null, publicated: false, idMrpa: '' },
    ],
    declStage: { idStage: 1, isValid: true },
  });
}

export function parseToken(input: string) {
  const token = input.trim().replace(/^(?:Authorization:\s*)?Bearer\s+/i, '');
  return /^[a-zA-Z0-9._~+/-]+=*$/.test(token) && !/^Bearer$/i.test(token) ? token : '';
}

export function requestError(operation: Operation, id: string, body: string) {
  if (methods[operation].path === '{id}' && !validId(id))
    return 'Введите положительный целочисленный ID декларации.';
  if (operation === 'read') return '';
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
      return 'Тело запроса должно быть непустым объектом JSON.';
    if (
      operation === 'list' &&
      (!Number.isSafeInteger(data.page) ||
        data.page < 0 ||
        !Number.isSafeInteger(data.size) ||
        data.size <= 0)
    )
      return 'Укажите целые числа в полях page (от 0) и size (от 1).';
    if (operation === 'edit' && data.idDeclaration !== Number(id))
      return 'Поле idDeclaration должно совпадать с ID декларации в адресе.';
    if (operation === 'draft' && data.idDeclaration != null)
      return 'Для нового черновика укажите idDeclaration равным null.';
    if (operation === 'draft') {
      try {
        parseDraftJson(body);
      } catch (reason) {
        return errorMessage(reason);
      }
    }
  } catch {
    return 'Проверьте синтаксис JSON в теле запроса.';
  }
  return '';
}

export interface FgisResult {
  status: number;
  data: unknown;
}

export function createdDraftId(value: unknown) {
  const data = isRecord(value) ? value : {};
  const nested = isRecord(data.data) ? data.data : {};
  for (const candidate of [data.id, data.idDeclaration, nested.id, nested.idDeclaration, value]) {
    if (
      (typeof candidate === 'number' || typeof candidate === 'string') &&
      validId(String(candidate))
    )
      return String(candidate);
  }
  return '';
}

export class DesktopRequestError extends Error {
  constructor(
    message: string,
    readonly uncertain = false,
    readonly status?: number,
    readonly kind: 'network' | 'timeout' | 'invalid' | 'expired' | 'error' = 'error',
  ) {
    super(message);
  }
}

export function failureMessage(error: unknown) {
  if (error instanceof DesktopRequestError) return error.message;
  const { data } = (error ?? {}) as {
    data?: { title?: string; message?: string; upstreamStatus?: number };
  };
  return data?.upstreamStatus
    ? `ФГИС · HTTP ${data.upstreamStatus}. ${data.message?.trim() || data.title}`
    : errorMessage(error);
}

export async function sendRequest(
  firmId: string,
  token: string,
  operation: Operation,
  id: string,
  body: string,
  signal: AbortSignal,
  sessionCookie = '',
): Promise<FgisResult> {
  const scope = journalScope();
  const started = performance.now();
  const transport = isDesktop ? 'desktop' : 'server';
  const write = operation === 'draft' || operation === 'edit';
  let dispatched = false;
  let status: number | undefined;
  let outcome: Parameters<typeof recordRequest>[0]['outcome'] = 'error';
  try {
    signal.throwIfAborted();
    token = parseToken(token);
    if (!token) throw new DesktopRequestError('Проверьте токен ФГИС.', false, undefined, 'invalid');
    if (isExpiredToken(token))
      throw new DesktopRequestError(
        'Срок действия токена ФГИС истёк. Укажите новый токен.',
        false,
        undefined,
        'expired',
      );
    const issue = requestError(operation, id, body);
    if (issue) throw new DesktopRequestError(issue, false, undefined, 'invalid');
    if (operation === 'draft') body = JSON.stringify(parseDraftJson(body));
    const result = await requestOnce(
      firmId,
      token,
      operation,
      id,
      body,
      signal,
      sessionCookie,
      () => {
        dispatched = true;
      },
    );
    status = result.status;
    outcome =
      operation === 'draft' && !createdDraftId(result.data)
        ? 'uncertain'
        : (operation === 'list' && !readList(result.data)) ||
            (operation === 'read' &&
              (!isRecord(result.data) ||
                String(result.data.idDeclaration ?? result.data.id) !== id))
          ? 'invalid'
          : 'success';
    return result;
  } catch (reason) {
    if (signal.aborted) {
      outcome = write && dispatched ? 'uncertain' : 'cancelled';
      throw reason;
    }
    const error = normalizeFailure(reason, token, write && dispatched);
    status = error.status;
    outcome = error.uncertain ? 'uncertain' : error.kind;
    throw error;
  } finally {
    recordRequest(
      { operation, status, elapsed: performance.now() - started, outcome, transport },
      scope,
    );
  }
}

function normalizeFailure(reason: unknown, token: string, write: boolean) {
  if (reason instanceof DesktopRequestError) return reason;
  const reply = isRecord(reason) ? reason : {};
  const data = isRecord(reply.data) ? reply.data : {};
  const upstream = typeof data.upstreamStatus === 'number' ? data.upstreamStatus : undefined;
  const status = upstream ?? (typeof reply.status === 'number' ? reply.status : undefined);
  // Only a definitive SRD rejection can safely release a dispatched draft.
  const uncertain = write && !(upstream && upstream >= 400 && upstream < 500 && upstream !== 408);
  const timeout =
    status === 408 || status === 504 || (reason instanceof Error && reason.name === 'TimeoutError');
  if (upstream)
    return new DesktopRequestError(
      'ФГИС · HTTP ' +
        upstream +
        '. ' +
        providerError(upstream, JSON.stringify(data), token, write),
      uncertain,
      upstream,
      timeout ? 'timeout' : 'error',
    );
  const detail = safeMessage(data.message ?? data.detail ?? data.title, token);
  const hint =
    status === 401
      ? 'Сеанс ЗNAK истёк. Войдите снова.'
      : status === 403
        ? 'У вас нет доступа к этому действию в ЗNAK.'
        : status === 429
          ? 'Слишком много запросов. Повторите проверку позже.'
          : timeout
            ? 'Истекло время ожидания ответа ФГИС.'
            : status
              ? 'Сервер ЗNAK не смог выполнить запрос во ФГИС.'
              : 'Не удалось получить ответ ФГИС. Проверьте подключение к сети.';
  const prefix = status ? 'ЗNAK · HTTP ' + status + '. ' : '';
  return new DesktopRequestError(
    prefix +
      (detail || hint) +
      (uncertain ? ' Перед повторной отправкой сверьте результат в реестре ФГИС.' : ''),
    uncertain,
    status,
    timeout ? 'timeout' : status ? 'error' : 'network',
  );
}

async function requestOnce(
  firmId: string,
  token: string,
  operation: Operation,
  id: string,
  body: string,
  signal: AbortSignal,
  sessionCookie: string,
  dispatch: () => void,
): Promise<FgisResult> {
  if (isDesktop) {
    signal.throwIfAborted();
    const session = store.getState().session;
    const scope = captureRequestScope(session);
    const firm = session.user?.firms.find((f) => f.id === firmId);
    const write = operation === 'draft' || operation === 'edit';
    if (!firm || scope.firmId !== firmId || (write && !['Admin', 'Manager'].includes(firm.role)))
      throw new DesktopRequestError('Нет доступа к этой операции в выбранной компании.');
    if (!validSessionCookie(sessionCookie))
      throw new DesktopRequestError('Проверьте формат session-cookie.');
    let response: { status: number; body: string };
    try {
      dispatch();
      response = await invoke('fgis_request', {
        operation,
        token: parseToken(token),
        sessionCookie: sessionCookie.trim() || null,
        id: methods[operation].path === '{id}' ? id : '',
        body: operation === 'read' ? '' : body,
      });
    } catch (reason) {
      const timeout = typeof reason === 'string' && /вовремя|время ожидания/i.test(reason);
      const network =
        typeof reason !== 'string' || /подключиться|соединен|ответ не получен/i.test(reason);
      const unknown = write && (timeout || network);
      throw new DesktopRequestError(
        typeof reason === 'string'
          ? safeMessage(reason, token, sessionCookie)
          : 'Нет ответа от ФГИС. Проверьте соединение и состояние декларации.',
        unknown,
        undefined,
        timeout ? 'timeout' : network ? 'network' : 'error',
      );
    }
    signal.throwIfAborted();
    assertRequestScope(scope, store.getState().session);
    const { status, body: text } = response;
    if (status < 200 || status >= 300) {
      const uncertain = write && (status < 400 || status >= 500 || status === 408);
      const message = providerError(status, text, token, write, sessionCookie);
      throw new DesktopRequestError(
        `ФГИС · HTTP ${status}. ${message}`,
        uncertain,
        status,
        status === 408 || status === 504 ? 'timeout' : 'error',
      );
    }
    let data: unknown = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        if (!write)
          throw new DesktopRequestError(
            'ФГИС вернула ответ не в формате JSON.',
            false,
            status,
            'invalid',
          );
        data = text;
      }
    }
    return { status, data };
  }
  const { path, verb } = methods[operation];
  const suffix = path === '{id}' ? id : path;
  const scope = captureRequestScope(store.getState().session);
  const timer = new AbortController();
  const abort = () => timer.abort(signal.reason);
  const timeout = setTimeout(() => timer.abort(new DOMException('Timeout', 'TimeoutError')), 60000);
  signal.addEventListener('abort', abort, { once: true });
  try {
    dispatch();
    const response = await authenticatedFetch(
      `/firms/${firmId}/fgis/declarations/${suffix}`,
      {
        method: verb,
        headers: {
          'X-Fgis-Token': token,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body || undefined,
        signal: timer.signal,
        redirect: 'error',
        cache: 'no-store',
      },
      operation === 'list' || operation === 'read',
    );
    const text = await response.text();
    assertRequestScope(scope, store.getState().session);
    signal.throwIfAborted();
    try {
      return { status: response.status, data: text.trim() ? JSON.parse(text) : null };
    } catch {
      throw new DesktopRequestError(
        'ФГИС вернула ответ не в формате JSON.',
        operation === 'draft' || operation === 'edit',
        response.status,
        'invalid',
      );
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
