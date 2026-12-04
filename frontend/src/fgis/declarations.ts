import draft from './draft.json';

export const declarationsUrl = 'https://srd.fsa.gov.ru/api/v1/srd/common/declarations';

export const methods = {
  list: {
    title: 'Список деклараций',
    verb: 'GET',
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
    response: 'В поле id ФГИС вернёт идентификатор созданного черновика.',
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
  count: 5,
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

export const validId = (id: string) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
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
  } catch {
    return 'Проверьте синтаксис JSON в теле запроса.';
  }
  return '';
}

export interface FgisResult {
  status: number;
  data: unknown;
}

class FgisError extends Error {}

export function failureMessage(error: unknown) {
  return error instanceof FgisError
    ? error.message
    : 'Не удалось получить ответ от ФГИС. Проверьте подключение и доступ к srd.fsa.gov.ru.';
}

function httpError(status: number) {
  const messages: Record<number, string> = {
    401: 'ФГИС отклонила токен. Укажите действующий токен.',
    403: 'Недостаточно прав в ФГИС для этой операции.',
    404: 'Запись или метод не найдены.',
    429: 'Слишком много запросов. Повторите попытку позже.',
  };
  return new FgisError(
    'ФГИС · HTTP ' + status + '. ' + (messages[status] || 'Запрос не выполнен.'),
  );
}

function requestUrl(operation: Operation, id: string, body: string) {
  const path = methods[operation].path;
  const url = new URL(declarationsUrl + '/' + (path === '{id}' ? id : path));
  if (operation === 'list') {
    // Fetch forbids GET bodies. The SRD example only documents the JSON body format.
    const params = JSON.parse(body);
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, typeof value === 'string' ? value : JSON.stringify(value));
    }
  }
  return url;
}

export async function sendRequest(
  token: string,
  operation: Operation,
  id: string,
  body: string,
  signal: AbortSignal,
): Promise<FgisResult> {
  const validation = requestError(operation, id, body);
  if (validation) throw new FgisError(validation);
  const bearer = parseToken(token);
  if (!bearer) throw new FgisError('Укажите действующий токен ФГИС.');
  const url = requestUrl(operation, id, body);
  const { verb } = methods[operation];
  const write = verb === 'POST';
  const checkResult = write ? ' Проверьте состояние декларации перед повторной отправкой.' : '';
  const timeout = AbortSignal.timeout(45000);
  try {
    const response = await fetch(url, {
      method: verb,
      headers: {
        Authorization: 'Bearer ' + bearer,
        Accept: 'application/json',
        ...(write ? { 'Content-Type': 'application/json' } : {}),
      },
      body: write ? body : undefined,
      signal: AbortSignal.any([signal, timeout]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      mode: 'cors',
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) throw httpError(response.status);
    const text = await response.text();
    return { status: response.status, data: text.trim() ? JSON.parse(text) : null };
  } catch (error) {
    if (signal.aborted || error instanceof FgisError) throw error;
    if (timeout.aborted) throw new FgisError('ФГИС не ответила за 45 секунд.' + checkResult);
    if (error instanceof SyntaxError)
      throw new FgisError('ФГИС вернула ответ в неожиданном формате.' + checkResult);
    throw new FgisError(
      'Не удалось получить ответ от ФГИС. Проверьте доступ к srd.fsa.gov.ru. Браузер также может блокировать прямой запрос из-за ограничений CORS.' +
        checkResult,
    );
  }
}
