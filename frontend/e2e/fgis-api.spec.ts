import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { emptyDeclaration, type Declaration, type DeclarationRow } from '../src/types';

const firmId = '11111111-1111-4111-8111-111111111111';
const origin = 'https://srd.fsa.gov.ru';
const root = '/api/v1/srd/common/declarations';
const appToken = 'fixture-app-token';
const declarationId = 34567;
const draftId = 34568;
const otherId = 45678;
const token = 'fixture-fgis-token';
const declaration = {
  idDeclaration: declarationId,
  number: 'TEST-123',
  idStatus: 20,
  applicant: {
    idLegalSubject: 111,
    fullName: 'Тестовый заявитель',
    contacts: [{ idContact: 222, idContactType: 4, value: 'contact@example.invalid' }],
  },
  manufacturer: { idLegalSubject: 333, fullName: 'Тестовый изготовитель' },
  product: {
    idProduct: 444,
    fullName: 'Исходное наименование',
    identifications: [{ id: 555, model: 'X-1' }],
    extraAttribute: { code: 'keep' },
  },
  documents: { commonDocuments: { attachments: [{ id: 666 }] } },
  statusChanges: [{ idChangeStatus: 777, idStatus: 20, publicated: false }],
  extraSection: { revision: 3, flags: [true, false, null] },
};

function checkAppRequest(request: Request) {
  const url = new URL(request.url());
  expect(url.origin).toBe(new URL(test.info().project.use.baseURL!).origin);
  expect(url.pathname).not.toContain('/fgis/');
  expect(request.headers()['x-fgis-token']).toBeUndefined();
  expect(JSON.stringify(request.headers())).not.toContain(token);
  expect(request.url()).not.toContain(token);
  expect(request.postData() ?? '').not.toContain(token);
}

const isList = (request: Request) => new URL(request.url()).pathname === root + '/get';
const isCardRead = (request: Request) => request.method() === 'GET' && !isList(request);

async function openFgis(
  page: Page,
  role: 'Admin' | 'Viewer' = 'Admin',
  onList?: (route: Route) => Promise<void>,
) {
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  const requests: Request[] = [];
  const items = [
    {
      id: declarationId,
      applicantName: declaration.applicant.fullName,
      productFullName: declaration.product.fullName,
      idStatus: declaration.idStatus,
    },
  ];
  // Keep local Vite assets available, but intercept every API call and every external origin.
  await page.route(
    (url) => url.origin !== appOrigin || url.pathname.startsWith('/api/'),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === appOrigin) {
        checkAppRequest(request);
        if (url.pathname === '/api/auth/refresh') {
          return route.fulfill({
            json: {
              accessToken: appToken,
              expiresAt: '2099-01-01T00:00:00Z',
              user: {
                id: firmId,
                userName: 'fgis-test',
                displayName: 'Тест',
                firms: [{ id: firmId, name: 'Тестовая компания', role }],
              },
            },
          });
        }
        return route.fulfill({ json: [] });
      }
      if (url.origin !== origin || !url.pathname.startsWith(root + '/')) return route.abort();
      if (request.method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': appOrigin,
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          },
        });
      }
      const suffix = url.pathname.slice(root.length + 1);
      expect(suffix).toMatch(/^(get|draft|[1-9]\d*)$/);
      checkRequest(
        request,
        suffix === 'get' ? 'GET' : suffix === 'draft' ? 'POST' : request.method(),
        suffix,
      );
      requests.push(request);
      if (url.pathname === root + '/get') {
        if (onList) return onList(route);
        return route.fulfill({ json: { items, size: items.length, total: items.length } });
      }
      if (url.pathname === root + '/draft') {
        const data = request.postDataJSON();
        items.unshift({
          id: draftId,
          applicantName: data.applicant.fullName,
          productFullName: data.product.fullName,
          idStatus: 20,
        });
        return route.fulfill({ json: { id: draftId } });
      }
      if (url.pathname === `${root}/${otherId}` && request.method() === 'GET') {
        return route.fulfill({
          json: { ...declaration, idDeclaration: otherId, number: 'TEST-456' },
        });
      }
      if (url.pathname === `${root}/${declarationId}`) {
        if (request.method() === 'GET') {
          return route.fulfill({ json: declaration });
        }
        const row = items.find((item) => item.id === declarationId)!;
        row.productFullName = request.postDataJSON().product.fullName;
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ status: 404 });
    },
  );
  await page.goto('/#/certification/fgis');
  await expect(
    page.getByRole('link', { name: 'ФГИС. Росаккредитация', exact: true }),
  ).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
  await expect(page.getByRole('tab', { name: 'Вход', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
    { timeout: 30_000 },
  );
  return requests;
}

async function enterToken(page: Page) {
  const input = page.getByLabel('Bearer-токен');
  await expect(input).toHaveAttribute('type', 'password');
  await input.fill(token);
  await page.getByRole('button', { name: 'Перейти к методам' }).click();
}

function checkRequest(request: Request, method: string, path: string) {
  const url = new URL(request.url());
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe(`${root}/${path}`);
  expect(['GET', 'POST']).toContain(method);
  expect(request.method()).toBe(method);
  expect(request.headers()['x-fgis-token']).toBeUndefined();
  expect(request.headers().authorization).toBe(`Bearer ${token}`);
  expect(JSON.stringify(request.headers())).not.toContain(appToken);
  expect(request.url()).not.toContain(appToken);
  expect(request.postData() ?? '').not.toContain(appToken);
  expect(request.url()).not.toContain(token);
  expect(request.postData() ?? '').not.toContain(token);
  if (path !== 'get') expect(url.search).toBe('');
  if (method === 'GET') expect(request.postData()).toBeNull();
  else {
    expect(request.headers()['content-type']).toMatch(/^application\/json\b/i);
    expect(request.postDataJSON()).toEqual(expect.any(Object));
  }
}

test('можно посмотреть методы ФГИС без входа, токен не сохраняется после перезагрузки', async ({
  page,
}) => {
  const requests = await openFgis(page);
  const portal = 'https://srd.fsa.gov.ru/srd';
  const passwordLogin = page.getByRole('link', { name: 'Войти в ФГИС по паролю' });
  await expect(passwordLogin).toHaveAttribute('href', portal);
  await expect(passwordLogin).toHaveAttribute('target', '_blank');
  await expect(passwordLogin).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Электронная подпись' }).click();
  await expect(page.getByRole('link', { name: 'Войти в ФГИС по подписи' })).toHaveAttribute(
    'href',
    portal,
  );
  await page.getByRole('tab', { name: 'Логин и пароль' }).click();
  await page.getByRole('tab', { name: 'Методы API' }).click();
  await expect(page.getByRole('button', { name: 'Выполнить запрос' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Вход', exact: true }).click();
  await enterToken(page);
  await expect(page.getByRole('button', { name: 'Выполнить запрос' })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Bearer-токен')).toHaveValue('');
  expect(requests).toHaveLength(0);
});

test('список и карточка ФГИС используют разные форматы запроса и отдельный токен', async ({
  page,
}) => {
  const requests = await openFgis(page);
  await enterToken(page);
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  await page.getByRole('button', { name: /Список деклараций/ }).click();
  const parameters = page.getByLabel('Параметры запроса');
  const defaults = JSON.parse(await parameters.inputValue());
  expect(defaults).toMatchObject({
    page: 0,
    size: 10,
    count: 5,
    filter: { status: [], columnsSearch: [] },
    columnsSort: [{ column: 'id', sort: 'DESC' }],
  });
  const filter = {
    ...defaults.filter,
    status: [20],
    regDate: { minDate: '2026-01-01', maxDate: '' },
  };
  const columnsSort = [{ column: 'id', sort: 'ASC' }];
  await parameters.fill(JSON.stringify({ size: 25, page: 2, count: 7, filter, columnsSort }));
  await run.click();
  await expect(page.getByText(/HTTP 200/).first()).toBeVisible();
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'GET', 'get');
  const query = new URL(requests[0].url()).searchParams;
  expect(query.size).toBe(5);
  expect(Object.fromEntries(query)).toEqual({
    size: '25',
    page: '2',
    count: '7',
    filter: JSON.stringify(filter),
    columnsSort: JSON.stringify(columnsSort),
  });
  await page.getByRole('button', { name: /Декларация по ID/ }).click();
  await page.getByLabel('ID декларации').fill(String(declarationId));
  await run.click();
  await expect(page.getByText(/TEST-123/).first()).toBeVisible();
  expect(requests).toHaveLength(2);
  checkRequest(requests[1], 'GET', String(declarationId));
  expect(requests[1].postData()).toBeNull();
  await page.getByRole('button', { name: 'Заполнить запрос редактирования из карточки' }).click();
  expect(JSON.parse(await page.getByLabel('Тело запроса').inputValue())).toMatchObject(declaration);
  expect(requests).toHaveLength(2);
  await page.getByRole('button', { name: 'Очистить токен' }).click();
  await expect(page.getByLabel('ID декларации')).toHaveValue('');
  await expect(page.getByLabel('Тело запроса')).not.toHaveValue(/TEST-123/);
});

test('вход по токену принимает заголовок целиком и не повторяет Bearer', async ({ page }) => {
  const requests = await openFgis(page);
  await expect(page.getByRole('heading', { name: 'Вход по токену ФГИС' })).toBeVisible();
  const input = page.getByLabel('Bearer-токен');
  await input.fill('Bearer invalid token');
  await expect(page.getByRole('button', { name: 'Открыть декларации' })).toBeDisabled();
  await input.fill('Authorization: Bearer ' + token);
  await input.press('Enter');
  await expect(page.getByRole('table', { name: 'Декларации ФГИС' })).toBeVisible();
  checkRequest(requests[0], 'GET', 'get');
  await page.getByRole('button', { name: 'Очистить токен' }).click();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Указать токен' })).toBeVisible();
});

test('создание и редактирование во ФГИС требуют подтверждения, ответ без тела показывает статус', async ({
  page,
}) => {
  const requests = await openFgis(page);
  await enterToken(page);
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Отправить' });
  await page.getByRole('button', { name: /Создание черновика/ }).click();
  await run.click();
  await expect(confirm).toBeVisible();
  expect(requests).toHaveLength(0);
  await confirm.click();
  await expect(page.getByText(/HTTP 200/).first()).toBeVisible();
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'POST', 'draft');
  expect(requests[0].postDataJSON()).toMatchObject({
    idDeclaration: null,
    idTechnicalReglaments: [34],
    declStage: { idStage: 0, isValid: true },
  });

  await page.getByRole('button', { name: /Редактирование/ }).click();
  await page.getByLabel('ID декларации').fill(String(declarationId));
  const body = page.getByLabel('Тело запроса');
  const edit = JSON.parse(await body.inputValue());
  expect(edit.idDeclaration).toBe(declarationId);
  edit.product.fullName = 'Тестовый товар';
  await body.fill(JSON.stringify(edit));
  await run.click();
  await expect(confirm).toBeVisible();
  expect(requests).toHaveLength(1);
  await confirm.click();
  await expect(page.getByText(/HTTP 204/).first()).toBeVisible();
  expect(requests).toHaveLength(2);
  checkRequest(requests[1], 'POST', String(declarationId));
  expect(requests[1].postDataJSON()).toEqual(edit);
});

test('неверные параметры и отмена подтверждения не отправляют данные во ФГИС', async ({ page }) => {
  const requests = await openFgis(page);
  await enterToken(page);
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  const parameters = page.getByLabel('Параметры запроса');
  await parameters.fill('{');
  await expect(run).toBeDisabled();
  await parameters.fill('{"page":-1,"size":10}');
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: /Редактирование/ }).click();
  await page.getByLabel('ID декларации').fill(String(declarationId));
  const body = page.getByLabel('Тело запроса');
  await body.fill('{"idDeclaration":999}');
  await expect(page.getByRole('alert')).toContainText('должно совпадать');
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: 'Вернуть шаблон' }).click();
  await run.click();
  await page.getByRole('button', { name: 'Отмена' }).click();
  await page.getByRole('button', { name: 'Очистить токен' }).click();
  await expect(run).toBeDisabled();
  expect(requests).toHaveLength(0);
});

test('ошибка токена ФГИС оставляет открытым раздел сертификации', async ({ page }) => {
  const requests = await openFgis(page, 'Admin', (route) =>
    route.fulfill({ status: 401, json: { title: 'ФГИС отклонила токен.' } }),
  );
  await page.getByLabel('Bearer-токен').fill('Bearer ' + token);
  await page.getByRole('button', { name: 'Перейти к методам' }).click();
  await page.getByRole('button', { name: 'Выполнить запрос' }).click();
  await expect(page.getByRole('alert')).toContainText('HTTP 401');
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'GET', 'get');
  await page.getByRole('button', { name: 'Сменить токен' }).click();
  await expect(page.getByLabel('Bearer-токен')).toBeVisible();
});

test('при сетевой ошибке ФГИС запрос не повторяется через сервер приложения', async ({ page }) => {
  const requests = await openFgis(page, 'Admin', (route) => route.abort('failed'));
  await enterToken(page);
  const localApi: string[] = [];
  const appOrigin = new URL(page.url()).origin;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === appOrigin && url.pathname.startsWith('/api/')) localApi.push(url.pathname);
  });
  await page.getByRole('button', { name: 'Выполнить запрос' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Не удалось получить ответ от ФГИС');
  await expect(alert).toContainText('CORS');
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'GET', 'get');
  expect(localApi).toEqual([]);
});

async function openDeclarations(page: Page, role: 'Admin' | 'Viewer' = 'Admin') {
  const requests = await openFgis(page, role);
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Открыть декларации' }).click();
  await expect(page.getByRole('tab', { name: 'Декларации', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const table = page.getByRole('table', { name: 'Декларации ФГИС' });
  const openRow = table.getByRole('button', { name: `Открыть декларацию ${declarationId}` });
  await expect(openRow).toBeVisible();
  await expect(table).toContainText(declaration.applicant.fullName);
  await expect(table).toContainText(declaration.product.fullName);
  checkRequest(requests[0], 'GET', 'get');
  expect(new URL(requests[0].url()).searchParams.get('page')).toBe('0');
  return { requests, table, openRow };
}

test('реестр ФГИС различает номера и даты, ищет на текущей странице и помещается на телефоне', async ({
  page,
}) => {
  const pages: number[] = [];
  const entries = [
    {
      id: declarationId,
      number: 'REG-701',
      declNumber: 'TEMP-101',
      declTempNumber: 'TEMP-101',
      declDate: '2026-03-12',
      declEndDate: '2027-04-07',
      declDraftDate: '2026-01-16',
      applicantName: 'Бюро «Пример»',
      manufacterName: 'Завод «Север»',
      productFullName: 'Насос промышленный',
      idStatus: 20,
      recordFlags: 'Ожидает утверждения',
    },
    {
      id: draftId,
      declNumber: 'TEMP-102',
      declTempNumber: 'TEMP-102',
      declDraftDate: '2026-01-16',
      manufacturerName: 'Фабрика «Восток»',
    },
    ...Array.from({ length: 9 }, (_, i) => ({ id: 70000 + i, number: `TEST-${i}` })),
  ];
  await openFgis(page, 'Admin', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const current = Number(params.get('page'));
    const size = Number(params.get('size'));
    pages.push(current);
    const items = entries.slice(current * size, (current + 1) * size);
    return route.fulfill({ json: { items, size, total: entries.length } });
  });
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Открыть декларации' }).click();
  const table = page.getByRole('table', { name: 'Декларации ФГИС' });
  await expect(table.getByRole('columnheader')).toHaveCount(7);
  const first = table.locator('tbody tr').first();
  await expect(first.locator('td')).toHaveText([
    /Черновик.*Ожидает утверждения/,
    /REG-701/,
    '12.03.2026',
    '07.04.2027',
    'Бюро «Пример»',
    'Завод «Север»',
    'Насос промышленный',
  ]);
  await expect(first).not.toContainText('TEMP-101');
  await expect(table).not.toContainText('16.01.2026');
  await expect(table).toContainText('Временный № TEMP-102');
  await expect(table).toContainText('Фабрика «Восток»');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    table.getByRole('button', { name: `Открыть декларацию ${declarationId}` }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const search = page.getByLabel('Поиск на текущей странице');
  const beforeSearch = [...pages];
  expect(beforeSearch.at(-1)).toBe(0);
  for (const word of ['север', 'Бюро', 'насос', 'REG-701']) {
    await search.fill(word);
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(first).toContainText('REG-701');
  }
  await search.fill('TEST-8');
  await expect(page.getByText('На этой странице ничего не найдено')).toBeVisible();
  expect(pages).toEqual(beforeSearch);
  await page.getByRole('button', { name: 'Следующая страница' }).click();
  await expect(table).toContainText('TEST-8');
  await expect(search).toHaveValue('');
  expect(pages).toEqual([...beforeSearch, 1]);
});

async function openFilterableList(page: Page) {
  const items = [
    {
      id: 501,
      number: 'REG-10',
      declTempNumber: 'TEMP-501',
      applicantName: 'Бюро «Север»',
      applicantInn: '7700112233',
      manufacterName: 'Фабрика «Рассвет»',
      productFullName: 'Насос водяной',
      idStatus: 20,
      recordFlags: 'Ожидает утверждения',
      declDate: '2026-03-12T08:00:00Z',
      declEndDate: '2027-04-07',
    },
    {
      id: 502,
      number: 'REG-2',
      applicantName: 'Бюро «Юг»',
      manufacturerName: 'Завод «Рассвет»',
      productFullName: 'Насос масляный',
      idStatus: 20,
      declDate: '2026-02-25',
      declEndDate: '2028-05-01',
    },
    {
      id: 503,
      number: 'REG-15',
      applicantName: 'Бюро «Север»',
      manufacterName: 'Завод «Закат»',
      productFullName: 'Клапан',
      statusName: 'Действует',
      recordFlags: 'Ожидает утверждения',
      declDate: '2026-04-01',
      declEndDate: '2027-04-06',
    },
    { id: 504, number: 'REG-1', idStatus: 20 },
  ];
  const requests = await openFgis(page, 'Admin', (route) => {
    return route.fulfill({ json: { items, size: items.length, total: items.length } });
  });
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Открыть декларации' }).click();
  const table = page.getByRole('table', { name: 'Декларации ФГИС' });
  const ids = table.getByRole('button', { name: /^Открыть декларацию / });
  await expect(ids).toHaveCount(items.length);
  const initialRequests = requests.length;
  const filters = page.getByRole('complementary', { name: 'Фильтры текущей страницы' });
  const toggle = page.getByRole('button', { name: 'Фильтры', exact: true });
  const reset = page.getByRole('button', { name: 'Сбросить', exact: true });
  const column = (label: string) =>
    page.getByRole('searchbox', { name: `Поиск по столбцу «${label}»` });
  return {
    table,
    filters,
    toggle,
    reset,
    column,
    expectOrder: (...order: number[]) => expect(ids).toHaveText(order.map((id) => `ID ${id}`)),
    expectLocal: () => expect(requests).toHaveLength(initialRequests),
  };
}

test('реестр ФГИС сочетает поиск по столбцам, статус, отметку и границы дат на текущей странице', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 1050 });
  const { filters, toggle, reset, column, expectOrder, expectLocal } =
    await openFilterableList(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(reset).toBeDisabled();
  const query = page.getByRole('searchbox', { name: 'Поиск на текущей странице' });
  for (const term of ['7700112233', ' temp-501 ', '501']) {
    await query.fill(term);
    await expectOrder(501);
  }
  await query.clear();
  await column('Номер декларации').fill('REG-1');
  await expectOrder(501, 503, 504);
  await column('Заявитель').fill('сЕвЕр');
  await expectOrder(501, 503);
  await column('Изготовитель').fill('рассвет');
  await expectOrder(501);
  await column('Полное наименование продукции').fill('Клапан');
  await expect(page.getByText('На этой странице ничего не найдено')).toBeVisible();
  await reset.click();
  await expectOrder(501, 502, 503, 504);
  await filters.getByRole('combobox', { name: 'Статус' }).selectOption({ label: 'Черновик' });
  await expectOrder(501, 502, 504);
  await filters
    .getByRole('combobox', { name: 'Отметка ФГИС' })
    .selectOption({ label: 'Ожидает утверждения' });
  await expectOrder(501);
  await toggle.click();
  await expect(filters).toBeHidden();
  await expect(page.getByText('Найдено 1 из 4')).toBeVisible();
  await reset.click();
  await toggle.click();
  const registration = filters.getByRole('group', { name: 'Дата регистрации' });
  const expiry = filters.getByRole('group', { name: 'Окончание действия' });
  await registration.getByLabel('С', { exact: true }).fill('2026-03-12');
  await registration.getByLabel('По', { exact: true }).fill('2026-04-01');
  await expectOrder(501, 503);
  await expiry.getByLabel('С', { exact: true }).fill('2027-04-07');
  await expiry.getByLabel('По', { exact: true }).fill('2027-04-07');
  await expectOrder(501);
  await reset.click();
  await expectOrder(501, 502, 503, 504);
  await expect(reset).toBeDisabled();
  expectLocal();
});

test('реестр ФГИС сортирует номера и даты в обе стороны, оставляет пустые даты в конце и сбрасывает порядок', async ({
  page,
}) => {
  const { table, reset, expectOrder, expectLocal } = await openFilterableList(page);
  const sort = (label: string) =>
    table.getByRole('button', {
      name: `Сортировать на текущей странице по столбцу «${label}»`,
    });
  const number = sort('Номер декларации');
  const header = table.getByRole('columnheader', { name: /Номер декларации/ });
  await number.click();
  await expectOrder(504, 502, 501, 503);
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await number.click();
  await expectOrder(503, 501, 502, 504);
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await number.click();
  await expectOrder(501, 502, 503, 504);
  await expect(reset).toBeDisabled();
  const registered = sort('Дата регистрации декларации');
  await registered.click();
  await expectOrder(502, 501, 503, 504);
  await registered.click();
  await expectOrder(503, 501, 502, 504);
  await reset.click();
  await expectOrder(501, 502, 503, 504);
  expectLocal();
});

test('реестр ФГИС на телефоне показывает доступные поиск по столбцу и сортировку в панели фильтров', async ({
  page,
}) => {
  const { toggle, filters, reset, column, expectOrder, expectLocal } =
    await openFilterableList(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await column('Полное наименование продукции').fill('насос');
  await expectOrder(501, 502);
  await filters
    .getByRole('combobox', { name: 'Сортировка' })
    .selectOption({ label: 'Номер декларации ↑' });
  await expectOrder(502, 501);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await reset.click();
  await expectOrder(501, 502, 503, 504);
  expectLocal();
});

function cardSections(page: Page) {
  const tabs = page.getByRole('dialog').getByRole('tablist', { name: 'Разделы декларации' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  return {
    async expectMode(mode: 'view' | 'edit') {
      await expect(tabs.getByRole('tab')).toHaveCount(mode === 'view' ? 11 : 8);
      await expect(tab('Основные сведения')).toHaveAttribute('aria-selected', 'true');
    },
    async select(name: string) {
      await tab(name).click();
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    },
  };
}

test('правка из списка сохраняет вложенные данные и неизвестные поля исходной декларации', async ({
  page,
}) => {
  const { requests, openRow } = await openDeclarations(page);
  await openRow.click();
  const dialog = page.getByRole('dialog');
  const sections = cardSections(page);
  await sections.expectMode('view');
  await dialog.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await sections.expectMode('edit');
  const read = requests.find(isCardRead)!;
  checkRequest(read, 'GET', String(declarationId));
  expect(read.postData()).toBeNull();
  const product = dialog.getByLabel('Наименование продукции');
  await dialog.getByLabel('Показать соответствие полей проекта и API').check();
  await sections.select('Сведения о продукции');
  await expect(dialog.getByText('product.name → product.fullName')).toBeVisible();
  await expect(product).toHaveValue(declaration.product.fullName);
  const newName = 'Изменённое наименование';
  await product.fill(newName);
  await sections.select('Основные сведения');
  await expect(product).toBeHidden();
  await sections.select('Сведения о продукции');
  await expect(product).toHaveValue(newName);
  await dialog.getByRole('button', { name: 'Сохранить изменения' }).click();
  const confirm = dialog.getByRole('button', { name: 'Отправить', exact: true });
  await expect(confirm).toBeVisible();
  await dialog.getByText('Тело запроса POST /' + declarationId).click();
  await expect(dialog.locator('pre')).toContainText(newName);
  const writes = () =>
    requests.filter((r) => r.method() === 'POST' && r.url().endsWith('/' + declarationId));
  expect(writes()).toHaveLength(0);
  await confirm.click();
  await expect.poll(() => writes().length).toBe(1);
  checkRequest(writes()[0], 'POST', String(declarationId));
  expect(writes()[0].postDataJSON()).toMatchObject({
    ...declaration,
    product: { ...declaration.product, fullName: newName },
  });
  await expect(confirm).toBeHidden();
});

test('форма черновика отправляет введённые данные после подтверждения и обновляет список', async ({
  page,
}) => {
  const { requests, table } = await openDeclarations(page);
  await page.getByRole('button', { name: 'Новый черновик' }).click();
  const dialog = page.getByRole('dialog');
  const sections = cardSections(page);
  await sections.expectMode('edit');
  await sections.select('Заявитель');
  await dialog.getByLabel('Наименование заявителя').fill('Новый заявитель');
  await sections.select('Сведения о продукции');
  await dialog.getByLabel('Наименование продукции').fill('Новый товар');
  await dialog.getByRole('button', { name: 'Создать черновик', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Отправить', exact: true });
  await expect(confirm).toBeVisible();
  const drafts = () => requests.filter((r) => r.url().endsWith('/draft'));
  expect(drafts()).toHaveLength(0);
  await confirm.click();
  await expect(
    page.getByText(new RegExp(`черновик.*${draftId}|${draftId}.*черновик`, 'i')),
  ).toBeVisible();
  await expect(table.getByRole('button', { name: `Открыть декларацию ${draftId}` })).toBeVisible();
  await expect(table).toContainText('Новый товар');
  expect(drafts()).toHaveLength(1);
  checkRequest(drafts()[0], 'POST', 'draft');
  expect(drafts()[0].postDataJSON()).toMatchObject({
    idDeclaration: null,
    applicant: { fullName: 'Новый заявитель' },
    product: { fullName: 'Новый товар' },
    declStage: { idStage: 0, isValid: true },
  });
  const refresh = requests.slice(requests.indexOf(drafts()[0]) + 1).find(isList);
  expect(refresh).toBeDefined();
  checkRequest(refresh!, 'GET', 'get');
});

test('перенос из проекта сохраняет ручной ввод и не переносит реквизиты регистрации и коды из примера', async ({
  page,
}) => {
  const { requests } = await openDeclarations(page);
  const empty = emptyDeclaration();
  const local: Declaration = {
    ...empty,
    id: '77777777-7777-4777-8777-777777777777',
    reference: 'LOCAL-345',
    title: 'Серийные станки',
    status: 'Registered',
    registrationNumber: 'LOCAL-REG-901',
    scheme: '1д',
    regulations: ['ТР ТС 010/2011 О безопасности машин и оборудования'],
    applicant: {
      ...empty.applicant,
      name: 'ООО «Тестовый заявитель»',
      inn: '7701234567',
      kpp: '770101001',
      address: 'Тестовый город, ул. Примерная, д. 1',
      email: 'applicant@example.invalid',
      phone: '+70000000000',
    },
    manufacturer: { ...empty.manufacturer, name: 'Тестовый завод' },
    product: { ...empty.product, name: 'Станок настольный', productionType: 'Serial' },
    adoptedAt: '2026-03-14',
    validUntil: '2029-03-13',
    registryUrl: '',
    createdAt: '2026-03-01T12:00:00Z',
    updatedAt: '2026-03-14T12:00:00Z',
    isSample: false,
    attachments: [],
    events: [],
    missingRequirements: [],
  };
  const row: DeclarationRow = {
    ...local,
    applicant: local.applicant.name,
    manufacturer: local.manufacturer.name,
    product: local.product.name,
    tnVed: local.product.tnVed,
  };
  const path = `/api/firms/${firmId}/declarations/`;
  await page.route(`**${path}**`, (route) => {
    const request = route.request();
    checkAppRequest(request);
    expect(request.method()).toBe('GET');
    expect(request.headers().authorization).toBe(`Bearer ${appToken}`);
    const pathname = new URL(request.url()).pathname;
    if (pathname === path)
      return route.fulfill({ json: { items: [row], page: 1, pageSize: 20, total: 1 } });
    if (pathname === path + local.id) return route.fulfill({ json: local });
    return route.fallback();
  });

  await page.getByRole('button', { name: 'Новый черновик' }).click();
  const dialog = page.getByRole('dialog');
  const sections = cardSections(page);
  await sections.select('Заявитель');
  const kpp = dialog.getByLabel('КПП заявителя');
  await kpp.fill('770202002');
  await dialog.getByRole('combobox', { name: 'Декларация из проекта' }).click();
  await page.getByRole('option', { name: /LOCAL-345/ }).click();
  await dialog.getByRole('button', { name: 'Заполнить пустые поля' }).click();
  await expect(kpp).toHaveValue('770202002');
  await expect(dialog.getByLabel('Наименование заявителя')).toHaveValue(local.applicant.name);
  await sections.select('Декларация о соответствии');
  await expect(dialog.getByLabel('Окончание действия')).toHaveValue(local.validUntil!);
  await dialog.getByRole('button', { name: 'Создать черновик' }).click();
  const drafts = () => requests.filter((request) => request.url().endsWith('/draft'));
  expect(drafts()).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect.poll(() => drafts().length).toBe(1);
  const request = drafts()[0];
  checkRequest(request, 'POST', 'draft');
  expect(request.postDataJSON()).toMatchObject({
    idDeclaration: null,
    number: null,
    declRegDate: null,
    declEndDate: `${local.validUntil}T00:00:00.000Z`,
    idObjectDeclType: null,
    idDeclScheme: null,
    idTechnicalReglaments: [],
    idGroups: [],
    applicant: {
      fullName: local.applicant.name,
      inn: local.applicant.inn,
      kpp: '770202002',
      addresses: [{ idAddrType: 2, fullAddress: local.applicant.address, idCodeOksm: 643 }],
      contacts: expect.arrayContaining([
        expect.objectContaining({ idContactType: 4, value: local.applicant.email }),
        expect.objectContaining({ idContactType: 1, value: local.applicant.phone }),
      ]),
    },
    manufacturer: { fullName: local.manufacturer.name },
    product: { fullName: local.product.name },
  });
  for (const value of [local.id, local.reference, local.registrationNumber, local.adoptedAt])
    expect(request.postData()).not.toContain(value);
});

test('Viewer может открыть декларацию по ID вне списка, но не может создать или изменить её', async ({
  page,
}) => {
  const { requests } = await openDeclarations(page, 'Viewer');
  await expect(page.getByRole('button', { name: 'Новый черновик', disabled: false })).toHaveCount(
    0,
  );
  await page.getByLabel('ID декларации').filter({ visible: true }).fill(String(otherId));
  await page.getByRole('button', { name: 'Открыть по ID' }).click();
  const dialog = page.getByRole('dialog');
  const sections = cardSections(page);
  await sections.expectMode('view');
  await sections.select('Заявитель');
  await expect(
    dialog
      .getByText(declaration.applicant.fullName)
      .or(dialog.locator(`input[value="${declaration.applicant.fullName}"]`))
      .first(),
  ).toBeVisible();
  expect(requests.filter(isCardRead)).toHaveLength(1);
  checkRequest(requests.find(isCardRead)!, 'GET', String(otherId));
  await expect(dialog.getByRole('button', { name: 'Редактировать', disabled: false })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole('button', { name: 'Сохранить изменения', disabled: false }),
  ).toHaveCount(0);
  expect(requests.filter((r) => r.method() === 'POST')).toHaveLength(0);
});
