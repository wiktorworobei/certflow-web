import { authenticatedFetch } from '../authenticatedFetch';
import { isDesktop, invoke } from '../desktopRuntime';
import { assertRequestScope, captureRequestScope } from '../requestScope';
import { store } from '../store';
import { errorMessage } from '../types';
import draft from './draft.json';
import { parseDraftJson } from './draftContract';
import { isRecord, validId } from './registryData';
import { validSessionCookie } from './sessionCookie';
import { providerError } from './providerError';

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
  ) {
    super(message);
  }
}

export function failureMessage(error: unknown) {
  if (error instanceof DesktopRequestError) return error.message;
  const { data } = error as {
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
  if (operation === 'draft') body = JSON.stringify(parseDraftJson(body));
  if (isDesktop) {
    signal.throwIfAborted();
    const session = store.getState().session;
    const scope = captureRequestScope(session);
    const firm = session.user?.firms.find((f) => f.id === firmId);
    const write = operation === 'draft' || operation === 'edit';
    if (!firm || scope.firmId !== firmId || (write && !['Admin', 'Manager'].includes(firm.role)))
      throw new DesktopRequestError('Нет доступа к этой операции в выбранной компании.');
    const issue = requestError(operation, id, body);
    if (issue || !parseToken(token))
      throw new DesktopRequestError(issue || 'Проверьте токен ФГИС.');
    if (!validSessionCookie(sessionCookie))
      throw new DesktopRequestError('Проверьте формат session-cookie.');
    let response: { status: number; body: string };
    try {
      response = await invoke('fgis_request', {
        operation,
        token: parseToken(token),
        sessionCookie: sessionCookie.trim() || null,
        id: methods[operation].path === '{id}' ? id : '',
        body: operation === 'read' ? '' : body,
      });
    } catch (reason) {
      const unknown =
        write && (typeof reason !== 'string' || reason.startsWith('Ответ не получен'));
      throw new DesktopRequestError(
        typeof reason === 'string'
          ? reason
          : 'Нет ответа от ФГИС. Проверьте соединение и состояние декларации.',
        unknown,
      );
    }
    signal.throwIfAborted();
    assertRequestScope(scope, store.getState().session);
    const { status, body: text } = response;
    if (status < 200 || status >= 300) {
      const uncertain = write && (status < 400 || status >= 500 || status === 408);
      const message = providerError(status, text, parseToken(token), write);
      throw new DesktopRequestError(`ФГИС · HTTP ${status}. ${message}`, uncertain);
    }
    let data: unknown = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        if (!write) throw new DesktopRequestError('ФГИС вернула ответ не в формате JSON.');
        data = text;
      }
    }
    return { status, data };
  }
  const { path, verb } = methods[operation];
  const suffix = path === '{id}' ? id : path;
  const response = await authenticatedFetch(`/firms/${firmId}/fgis/declarations/${suffix}`, {
    method: verb,
    headers: {
      'X-Fgis-Token': token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body || undefined,
    signal,
    redirect: 'error',
    cache: 'no-store',
  });
  const text = await response.text();
  return { status: response.status, data: text.trim() ? JSON.parse(text) : null };
}
