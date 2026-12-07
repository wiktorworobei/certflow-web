import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

const firmId = '11111111-1111-4111-8111-111111111111';
const root = `/api/firms/${firmId}/fgis/declarations`;
const appToken = 'fixture-app-token';
const declarationId = 34567;
const draftId = 34568;
const otherId = 45678;
const token = 'fixture-fgis-token';

test('внешние сервисы закрыты до входа в ЗNAK, включая прямые ссылки', async ({ page }) => {
  const requested: string[] = [];
  await page.route('**/api/**', (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 401, json: {} });
  });
  for (const path of ['/certification/fgis?tab=login', '/certification/fgis?tab=registry',
    '/declarations/new', '/marking?tab=chz', '/crpt?service=catalog', '/catalog']) {
    await page.goto('/#' + path);
    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole('button', { name: 'Войти в ЗNAK', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'По ЭЦП' })).toBeVisible();
    await expect(page.getByLabel('Bearer-токен')).toHaveCount(0);
    await expect(page.locator('[data-znak-workspace], a[href*="fsa.gov.ru"], a[href*="crpt.ru"]')).toHaveCount(0);
  }
  expect(new Set(requested)).toEqual(new Set(['/api/auth/refresh']));
});

test('при истечении сеанса запоздалое продление не возвращает доступ к ФГИС', async ({ page }) => {
  await page.clock.install();
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  let refreshes = 0;
  const start = await page.evaluate(() => Date.now());
  await page.route('**/api/**', async (route) => {
    if (!route.request().url().endsWith('/auth/refresh')) return route.fulfill({ json: [] });
    refreshes++;
    if (refreshes > 1) await pending;
    return route.fulfill({ json: {
      accessToken: appToken, expiresAt: new Date(start + (refreshes === 1 ? 120_000 : 600_000)).toISOString(),
      user: { id: firmId, userName: 'fixture', displayName: 'Тест', firms: [{ id: firmId, name: 'Тест', role: 'Admin' }] },
    } });
  });
  await page.goto('/#/certification/fgis');
  await page.getByLabel('Bearer-токен').fill(token);
  await page.clock.fastForward(94_000);
  await expect.poll(() => refreshes).toBe(2);
  await page.clock.fastForward(28_000);
  await expect(page).toHaveURL(/#\/login$/);
  const finished = page.waitForResponse((response) => response.url().endsWith('/auth/refresh'));
  resume();
  await (await finished).finished();
  await expect(page.locator('[data-znak-workspace]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Войти в ЗNAK', exact: true })).toBeVisible();
});

test('выход из ЗNAK закрывает ФГИС во всех вкладках и очищает доступ расширения', async ({ page, context }) => {
  const first = await openFgis(page);
  const second = await context.newPage();
  const other = await openFgis(second);
  const marker = await page.locator('html').getAttribute('data-znak-workspace');
  expect(marker).toMatch(/^[0-9a-f-]{36}$/);
  await second.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Меню профиля' }).click();
  await page.getByRole('menuitem', { name: 'Выйти', exact: true }).click();
  for (const tab of [page, second]) {
    await expect(tab).toHaveURL(/#\/login$/);
    await expect(tab.locator('[data-znak-workspace]')).toHaveCount(0);
    await expect(tab.getByLabel('Bearer-токен')).toHaveCount(0);
    await tab.goto('/#/certification/fgis?tab=registry');
    await expect(tab).toHaveURL(/#\/login$/);
    await expect(tab.getByRole('button', { name: 'Войти в ЗNAK', exact: true })).toBeVisible();
  }
  expect([...first, ...other]).toHaveLength(0);
});
const postmanList = {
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
const isWrite = (request: Request) => request.method() === 'POST' && !isList(request);

async function openFgis(
  page: Page,
  role: 'Admin' | 'Viewer' = 'Admin',
  onList?: (route: Route) => Promise<void>,
  linkedDraftId?: number,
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
      if (url.origin !== appOrigin) return route.abort();
      if (!url.pathname.startsWith(root + '/')) {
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
      const suffix = url.pathname.slice(root.length + 1);
      expect(suffix).toMatch(/^(get|draft|[1-9]\d*)$/);
      checkRequest(
        request,
        suffix === 'get' || suffix === 'draft' ? 'POST' : request.method(),
        suffix,
      );
      requests.push(request);
      if (url.pathname === root + '/get') {
        if (onList) return onList(route);
        return route.fulfill({ json: { items, size: items.length, total: items.length } });
      }
      if (url.pathname === root + '/draft') {
        return route.fulfill({ json: { id: draftId } });
      }
      if (url.pathname === `${root}/${draftId}` && request.method() === 'GET') {
        return route.fulfill({
          json: { ...declaration, idDeclaration: draftId, number: null, tempNumber: 'TEMP-34568' },
        });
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
  const query = linkedDraftId === undefined ? '' : `?draftId=${linkedDraftId}`;
  await page.goto('/#/certification/fgis' + query);
  await expect(
    page.getByRole('link', { name: 'ФГИС. Росаккредитация', exact: true }),
  ).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
  const login = page.getByRole('tab', { name: 'Вход', exact: true });
  if (linkedDraftId !== undefined) await login.click();
  await expect(login).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
  return requests;
}

async function enterToken(page: Page) {
  await expect(page.getByLabel(/session-cookie/)).toHaveCount(0);
  const input = page.getByLabel('Bearer-токен');
  await expect(input).toHaveAttribute('type', 'password');
  await input.fill(token);
  await page.getByRole('button', { name: 'Перейти к методам' }).click();
}

function checkRequest(request: Request, method: string, path: string) {
  const url = new URL(request.url());
  expect(url.origin).toBe(new URL(test.info().project.use.baseURL!).origin);
  expect(url.pathname).toBe(`${root}/${path}`);
  expect(['GET', 'POST']).toContain(method);
  expect(request.method()).toBe(method);
  expect(request.headers()['x-fgis-token']).toBe(token);
  expect(request.headers().authorization).toBe(`Bearer ${appToken}`);
  expect(request.url()).not.toContain(appToken);
  expect(request.postData() ?? '').not.toContain(appToken);
  expect(request.url()).not.toContain(token);
  expect(request.postData() ?? '').not.toContain(token);
  expect(url.search).toBe('');
  if (method === 'GET') expect(request.postData()).toBeNull();
  else {
    expect(request.headers()['content-type']).toMatch(/^application\/json\b/i);
    expect(request.postDataJSON()).toEqual(expect.any(Object));
  }
}

function testJwt(expiresAt: number, orgId = 7) {
  const payload = { exp: Math.floor(expiresAt / 1000), sub: 'fixture-user', orgId };
  return 'fixture.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.signature';
}

test('3.1.13 предупреждает за 10 минут и блокирует запросы после истечения токена', async ({
  page,
}) => {
  await page.clock.install();
  const requests = await openFgis(page);
  const now = await page.evaluate(() => Date.now());
  const input = page.getByLabel('Bearer-токен');
  const open = page.getByRole('button', { name: 'Открыть декларации', exact: true });
  const check = page.getByRole('button', { name: 'Проверить подключение к ФГИС' });
  await input.fill(testJwt(now + 11 * 60_000));
  await expect(page.getByText(/До истечения токена ФГИС/)).toBeVisible();
  await expect(page.getByText(/Токен ФГИС скоро истечёт/)).toHaveCount(0);
  await page.clock.fastForward(61_000);
  await expect(page.getByText(/Токен ФГИС скоро истечёт/)).toBeVisible();
  await expect(open).toBeEnabled();
  await expect(check).toBeEnabled();
  await page.clock.fastForward(600_000);
  await expect(page.getByText(/Срок действия токена ФГИС истёк/)).toBeVisible();
  await expect(open).toBeDisabled();
  await expect(check).toBeDisabled();
  await input.press('Enter');
  await expect(page.getByRole('tab', { name: 'Вход', exact: true })).toHaveAttribute('aria-selected', 'true');
  expect(requests).toHaveLength(0);
});

test('3.1.13 проверяет подключение только по кнопке одним запросом списка', async ({ page }) => {
  const requests = await openFgis(page, 'Viewer');
  const check = page.getByRole('button', { name: 'Проверить подключение к ФГИС' });
  await expect(check).toBeDisabled();
  await page.getByLabel('Bearer-токен').fill(token);
  await expect(check).toBeEnabled();
  expect(requests).toHaveLength(0);
  await check.click();
  await expect(page.getByText(/ФГИС доступна\. Токен принят\. Через сервер ЗNAK · HTTP 200/)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Вход', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('table', { name: 'Декларации ФГИС' })).toHaveCount(0);
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'POST', 'get');
  expect(requests[0].postDataJSON()).toEqual(postmanList);
  await page.getByRole('button', { name: 'Очистить токен' }).click();
  await expect(page.getByText(/ФГИС доступна/)).toHaveCount(0);
});

test('3.1.13 обновляет токен того же кабинета без потери тела запроса', async ({ page }) => {
  const requests = await openFgis(page);
  const now = await page.evaluate(() => Date.now());
  const next = testJwt(now + 3_600_000);
  await page.getByLabel('Bearer-токен').fill(testJwt(now - 60_000));
  await page.getByRole('button', { name: 'Перейти к методам' }).click();
  await page.getByRole('button', { name: /Редактирование/ }).click();
  const id = page.getByLabel('ID декларации');
  const body = page.getByLabel('Тело запроса');
  const edited = JSON.stringify({ ...declaration, product: { fullName: 'Несохранённая правка' } });
  await id.fill(String(declarationId));
  await body.fill(edited);
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: 'Обновить токен', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Обновить токен ФГИС' });
  const input = dialog.getByLabel('Новый токен ФГИС');
  const apply = dialog.getByRole('button', { name: 'Применить токен' });
  await input.fill(testJwt(now + 3_600_000, 8));
  await expect(dialog.getByText(/Это другой кабинет/)).toBeVisible();
  await expect(apply).toBeDisabled();
  await input.fill('Bearer ' + next);
  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Это тот же пользователь и та же организация' }).check();
  await apply.click();
  await expect(dialog).toHaveCount(0);
  await expect(id).toHaveValue(String(declarationId));
  await expect(body).toHaveValue(edited);
  await expect(run).toBeEnabled();
  await page.getByRole('tab', { name: 'Вход', exact: true }).click();
  await expect(page.getByLabel('Bearer-токен')).toHaveValue(next);
  expect(requests).toHaveLength(0);
});

test('3.1.13 журнал скрывает токены и данные ответов, фильтрует ошибки и очищается', async ({
  page,
}) => {
  let count = 0;
  const secret = 'private-response-marker';
  const requests = await openFgis(page, 'Admin', async (route) => {
    if (++count === 1) {
      return route.fulfill({ json: { items: [{ id: declarationId, applicantName: secret }], total: 1 } });
    }
    return route.fulfill({ status: 502, json: { upstreamStatus: 403, message: secret } });
  });
  await page.getByLabel('Bearer-токен').fill(token);
  const check = page.getByRole('button', { name: 'Проверить подключение к ФГИС' });
  await check.click();
  await expect(page.getByText(/ФГИС доступна/)).toBeVisible();
  await check.click();
  await page.getByRole('button', { name: 'Журнал запросов ФГИС' }).click();
  const journal = page.getByRole('table', { name: 'Запросы к ФГИС' });
  await expect(journal.locator('tbody tr')).toHaveCount(2);
  await expect(journal).toContainText('HTTP 200 · Выполнен');
  await expect(journal).toContainText('HTTP 403 · Доступ запрещён');
  for (const value of [secret, token, appToken, 'columnsSort', 'applicantName']) {
    expect(await journal.innerHTML()).not.toContain(value);
  }
  await page.getByRole('checkbox', { name: 'Только ошибки' }).check();
  await expect(journal.locator('tbody tr')).toHaveCount(1);
  await expect(journal).toContainText('HTTP 403');
  const clear = page.getByRole('button', { name: 'Очистить журнал' });
  await clear.click();
  await expect(journal).toHaveCount(0);
  await expect(page.getByText('Здесь появятся результаты запросов к ФГИС.')).toBeVisible();
  await expect(clear).toBeDisabled();
  expect(requests).toHaveLength(2);
});

test('во вкладке ФГИС можно скачать расширение и проверить подключение без токена', async ({
  page,
}) => {
  const requests = await openFgis(page);
  await page.getByRole('button', { name: 'Расширение для браузера' }).click();
  const setup = page.getByRole('dialog', { name: 'Расширение «ЗNAK → ФГИС»' });
  await expect(setup).toContainText('chrome://extensions');
  await expect(setup.getByRole('status')).toContainText('Подключите расширение');
  const pending = page.waitForEvent('download');
  await setup.getByRole('link', { name: 'Скачать расширение' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('fgis-extension.zip');
  const files = unzipSync(await readFile(await download.path()));
  expect(JSON.parse(new TextDecoder().decode(files['manifest.json'])).manifest_version).toBe(3);
  for (const name of ['draft.html', 'draft.js', 'draft.css', 'draft-session.js', 'bridge.js', 'workspace.js'])
    expect(files[name]?.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.addEventListener('message', ({ data }) => {
      if (data?.action === 'draft-status')
        window.postMessage(
          {
            channel: 'znaq-fgis-response',
            requestId: data.requestId,
            response: { version: 1, supportsDraft: true },
          },
          location.origin,
        );
    });
  });
  await setup.getByRole('button', { name: 'Проверить подключение' }).click();
  await expect(setup.getByRole('status')).toContainText('Расширение подключено');
  expect(requests).toHaveLength(0);
});

test('приложение для Windows скачивается без токена ФГИС и перехода на GitHub', async ({
  page,
}) => {
  const requests = await openFgis(page, 'Viewer');
  const link = page.getByRole('link', { name: 'Скачать приложение для Windows' });
  await expect(page.getByRole('button', { name: 'Открыть редактор JSON' })).toHaveCount(0);
  const filename = 'znak-fgis-windows-x64.zip';
  await expect(link).toHaveAttribute('href', '/' + filename + '?v=3.1.16');
  const pending = page.waitForEvent('download');
  await link.click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(filename);
  const files = unzipSync(await readFile(await download.path()));
  expect(Array.from(files['ZNAK-Setup.exe'].slice(0, 2))).toEqual([77, 90]);
  expect(new TextDecoder().decode(files['README.txt'])).toContain('Обновления');
  expect(files['README.txt']).toBeDefined();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('tab', { name: 'Методы API' }).click();
  await expect(link).toBeVisible();
  expect(await link.evaluate((a) => a.getBoundingClientRect().right <= innerWidth)).toBe(true);
  expect(requests).toHaveLength(0);
});

test('после входа в ЗNAK видны методы ФГИС без токена СРД, токен не сохраняется после перезагрузки', async ({
  page,
}) => {
  const requests = await openFgis(page);
  const portal = 'https://srd.fsa.gov.ru/srd';
  const passwordLogin = page.getByRole('link', { name: 'Войти в ФГИС по паролю' });
  await expect(passwordLogin).toHaveAttribute('href', portal);
  await expect(passwordLogin).toHaveAttribute('target', '_blank');
  await expect(passwordLogin).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'По сертификату' }).click();
  await expect(page.getByRole('link', { name: 'Войти в ФГИС по сертификату' })).toHaveAttribute(
    'href',
    'https://srd.fsa.gov.ru/landing/',
  );
  await expect(page.getByRole('link', { name: 'Открыть список в кабинете' })).toHaveAttribute('href', portal);
  await page.getByLabel('ID декларации в кабинете').fill('23456');
  await expect(page.getByRole('link', { name: 'Открыть декларацию в кабинете' })).toHaveAttribute('href', portal + '/view/23456');
  await expect(page.getByLabel('Bearer-токен')).toHaveValue('');
  await page.getByRole('tab', { name: 'Логин и пароль' }).click();
  await page.getByRole('tab', { name: 'Методы API' }).click();
  await expect(page.getByRole('button', { name: 'Выполнить запрос' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Вход', exact: true }).click();
  await enterToken(page);
  await expect(page.getByRole('button', { name: 'Выполнить запрос' })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Выполнить запрос' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Вход', exact: true }).click();
  await expect(page.getByLabel('Bearer-токен')).toHaveValue('');
  expect(requests).toHaveLength(0);
});

test('вход через MAX открывает кабинет и не передаёт токен SFD в СРД', async ({ page }) => {
  const requests = await openFgis(page);
  await expect(page.getByRole('region', { name: 'Тестовый вход через MAX' })).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Получить тестовый код'})).toHaveCount(0);
  await page.getByText('Код MAX не подошёл или не пришёл').click();
  await expect(page.getByText(/Проверьте число оставшихся попыток/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Проверить открытую декларацию' })).toBeVisible();
  await page.getByLabel('ID декларации в кабинете').fill('34567');
  await expect(page.getByRole('link', { name: 'Открыть декларацию в кабинете' }))
    .toHaveAttribute('href', 'https://srd.fsa.gov.ru/srd/view/34567');
  const payload = Buffer.from(JSON.stringify({ sub: 'token', sessionId: 'test', jti: 'local' })).toString('base64url');
  const token = page.getByLabel('Bearer-токен');
  await token.fill('Bearer test.' + payload + '.sample');
  await expect(page.getByText(/Это токен сеанса Госуслуг/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Открыть декларации', exact: true })).toBeDisabled();
  await token.press('Enter');
  await expect(page.getByRole('tab', { name: 'Вход', exact: true })).toHaveAttribute('aria-selected', 'true');
  await token.fill('opaque-srd');
  await expect(page.getByRole('button', { name: 'Открыть декларации', exact: true })).toBeEnabled();
  expect(requests).toHaveLength(0);
});

test('проверка открытой карточки после входа через ЕСИА не создаёт сессию API', async ({ page }) => {
  const requests = await openFgis(page);
  await page.evaluate(() => {
    window.addEventListener('message', (event) => {
      const { channel, action, requestId, tabId } = event.data ?? {};
      if (event.source !== window || channel !== 'znaq-fgis-request') return;
      const response = action === 'status'
        ? { version: 1, tabs: [{ id: 6, title: 'Реестр' }, { id: 8, title: 'Декларация' }] }
        : action === 'inspect'
          ? { version: 1, inspection: tabId === 8
            ? { page: 'view', documentId: '23456', status: 'Черновик' }
            : { page: 'list' } }
          : undefined;
      if (response) window.postMessage({channel: 'znaq-fgis-response',requestId,response},location.origin);
    });
  });
  await page.getByRole('tab', { name: 'По сертификату' }).click();
  await page.getByRole('button', { name: 'Проверить открытую декларацию' }).click();
  const tab = page.getByRole('combobox', {name:'Вкладка ФГИС'});
  const check = page.getByRole('button',{name:'Проверить выбранную вкладку'});
  await tab.click();
  await page.getByRole('option',{name:'1. Реестр'}).click();
  await check.click();
  await expect(page.getByText(/Не удалось прочитать статус/)).toBeVisible();
  await tab.click();
  await page.getByRole('option',{name:'2. Декларация'}).click();
  await check.click();
  await expect(page.getByText('Декларация ID 23456 · Черновик')).toBeVisible();
  await expect(page.getByLabel('Bearer-токен')).toHaveValue('');
  await expect(page.getByRole('button', {name:'Открыть декларации', exact:true})).toBeDisabled();
  expect(requests).toHaveLength(0);
});

test('список и карточка ФГИС используют разные форматы запроса и отдельный токен', async ({
  page,
}) => {
  const requests = await openFgis(page);
  await enterToken(page);
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  await page.getByRole('button', { name: /Список деклараций/ }).click();
  const parameters = page.getByLabel('Тело запроса');
  const defaults = JSON.parse(await parameters.inputValue());
  expect(defaults).toEqual(postmanList);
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
  checkRequest(requests[0], 'POST', 'get');
  expect(requests[0].postDataJSON()).toEqual({
    size: 25,
    page: 2,
    count: 7,
    filter,
    columnsSort,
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

test('Viewer в методах API получает список по POST без подтверждения, но не может создать или изменить декларацию', async ({
  page,
}) => {
  const requests = await openFgis(page, 'Viewer');
  await enterToken(page);
  const list = page.getByRole('button', { name: /Список деклараций/ });
  await expect(list.getByText('POST', { exact: true })).toBeVisible();
  await list.click();
  const endpoint = page.locator('.fgis-endpoint');
  await expect(endpoint.getByText('POST', { exact: true })).toBeVisible();
  await expect(endpoint.locator('code')).toHaveText(
    'https://srd.fsa.gov.ru/api/v1/srd/common/declarations/get',
  );
  const run = page.getByRole('button', { name: 'Выполнить запрос' });
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const result = page.locator('.fgis-result');
  await expect(result).toContainText('HTTP 200');
  await expect(result).toContainText(declaration.product.fullName);
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'POST', 'get');
  expect(requests[0].postDataJSON()).toMatchObject({ page: 0, size: 10, filter: { status: [] } });

  await page.getByRole('button', { name: /Создание черновика/ }).click();
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: /Редактирование/ }).click();
  await page.getByLabel('ID декларации').fill(String(declarationId));
  await expect(run).toBeDisabled();
  await expect(page.getByText('У вас есть доступ только к чтению.')).toBeVisible();
  expect(requests.filter(isWrite)).toHaveLength(0);
});

test('вход по токену принимает заголовок целиком и не повторяет Bearer', async ({ page }) => {
  const requests = await openFgis(page);
  await expect(page.getByRole('heading', { name: 'Вход по токену ФГИС' })).toBeVisible();
  await expect(page.getByLabel(/session-cookie/)).toHaveCount(0);
  const input = page.getByLabel('Bearer-токен');
  await input.fill('Bearer invalid token');
  await expect(page.getByRole('button', { name: 'Открыть декларации' })).toBeDisabled();
  await input.fill('Authorization: Bearer ' + token);
  await input.press('Enter');
  await expect(page.getByRole('table', { name: 'Декларации ФГИС' })).toBeVisible();
  checkRequest(requests[0], 'POST', 'get');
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
  const parameters = page.getByLabel('Тело запроса');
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

test('реестр показывает message от ФГИС вместо общего описания ошибки', async ({ page }) => {
  const message = 'Page size must not be less than one';
  const requests = await openFgis(page, 'Admin', (route) =>
    route.fulfill({ status: 400, json: { upstreamStatus: 400, title: 'Bad Request', message } }),
  );
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Открыть декларации' }).click();
  await expect(page.getByRole('alert')).toContainText('ФГИС · HTTP 400. ' + message);
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) {
    checkRequest(request, 'POST', 'get');
    expect(request.postDataJSON()).toMatchObject({ page: 0, size: 10 });
  }
});

test('ошибка токена ФГИС оставляет открытым раздел сертификации', async ({ page }) => {
  const requests = await openFgis(page, 'Admin', (route) =>
    route.fulfill({ status: 502, json: { upstreamStatus: 401, title: 'ФГИС отклонила токен.' } }),
  );
  await page.getByLabel('Bearer-токен').fill('Bearer ' + token);
  await page.getByRole('button', { name: 'Перейти к методам' }).click();
  await page.getByRole('button', { name: 'Выполнить запрос' }).click();
  await expect(page.getByRole('alert')).toContainText('HTTP 401');
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'POST', 'get');
  await page.getByRole('button', { name: 'Сменить токен' }).click();
  await expect(page.getByLabel('Bearer-токен')).toBeVisible();
});

test('при сетевой ошибке приложение не дублирует запрос и не обращается к ФГИС напрямую', async ({
  page,
}) => {
  const requests = await openFgis(page, 'Admin', (route) => route.abort('failed'));
  await enterToken(page);
  const external: string[] = [];
  const appOrigin = new URL(page.url()).origin;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== appOrigin) external.push(url.origin);
  });
  await page.getByRole('button', { name: 'Выполнить запрос' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(requests).toHaveLength(1);
  checkRequest(requests[0], 'POST', 'get');
  expect(external).toEqual([]);
});

async function openDeclarations(
  page: Page,
  role: 'Admin' | 'Viewer' = 'Admin',
  linkedDraftId?: number,
) {
  const requests = await openFgis(page, role, undefined, linkedDraftId);
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('button', { name: 'Открыть декларации' }).click();
  await expect(page.getByRole('tab', { name: 'Декларации ФГИС', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const table = page.getByRole('table', { name: 'Декларации ФГИС' });
  const openRow = table.getByRole('button', { name: `Открыть декларацию ${declarationId}` });
  await expect(openRow).toBeVisible();
  await expect(page.getByRole('button', { name: 'Новый черновик' })).toHaveCount(0);
  await expect(table).toContainText(declaration.applicant.fullName);
  await expect(table).toContainText(declaration.product.fullName);
  checkRequest(requests[0], 'POST', 'get');
  expect(requests[0].postDataJSON()).toEqual(postmanList);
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
    const { page: current, size } = route.request().postDataJSON();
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

test('карточка по ID показывает разделы ФГИС, вложенные поля и исходные данные без повторных запросов', async ({
  page,
}) => {
  const { requests } = await openDeclarations(page);
  await page.getByLabel('ID декларации').filter({ visible: true }).fill(String(otherId));
  await page.getByRole('button', { name: 'Открыть по ID' }).click();
  const dialog = page.getByRole('dialog', { name: `Декларация ФГИС · ID ${otherId}` });
  const sections = cardSections(page);
  await sections.expectMode('view');
  const names = [
    'Основные сведения',
    'Декларация о соответствии',
    'Заявитель',
    'Изготовитель',
    'Сведения о таможенном декларировании',
    'Сведения о продукции',
    'Исследования, испытания, измерения',
    'Документы',
    'Изменение статуса',
    'Скан-копии документов',
    'История изменений',
  ];
  const tabs = dialog.getByRole('tab');
  for (const [index, name] of names.entries()) {
    await expect(tabs.nth(index)).toHaveAccessibleName(name);
  }
  await expect(dialog.getByRole('link', { name: 'Открыть в ФГИС для подписи' })).toHaveAttribute(
    'href',
    `https://srd.fsa.gov.ru/srd/view/${otherId}`,
  );
  const panel = dialog.getByRole('tabpanel');
  await sections.select('Заявитель');
  await expect(panel).toContainText(declaration.applicant.fullName);
  await expect(panel).toContainText(declaration.applicant.contacts[0].value);
  await sections.select('Изготовитель');
  await expect(panel).toContainText(declaration.manufacturer.fullName);
  await sections.select('Сведения о продукции');
  await expect(panel).toContainText(declaration.product.fullName);
  await expect(panel).toContainText(declaration.product.identifications[0].model);
  await sections.select('Основные сведения');
  await dialog.getByText('JSON декларации', { exact: true }).click();
  await expect(dialog.locator('pre:visible')).toContainText('extraSection');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(requests.filter(isCardRead)).toHaveLength(1);
  expect(requests.filter(isWrite)).toHaveLength(0);
});

test('карточка ФГИС на телефоне позволяет открыть последний раздел и вернуться в реестр', async ({
  page,
}) => {
  const { openRow } = await openDeclarations(page);
  await openRow.click();
  await cardSections(page).expectMode('view');
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = page.getByRole('dialog');
  await cardSections(page).select('Сведения о таможенном декларировании');
  const reason = dialog.getByRole('tabpanel').locator('dt').last();
  await expect(reason).toBeVisible();
  expect((await reason.boundingBox())!.width).toBeGreaterThan(300);
  await cardSections(page).select('История изменений');
  await expect(dialog.getByRole('tabpanel')).toBeVisible();
  await expect
    .poll(() => dialog.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Декларации ФГИС' })).toBeVisible();
});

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

test('ссылка из локальной декларации подставляет ID черновика и ждёт ручного открытия', async ({
  page,
}) => {
  const { requests, table } = await openDeclarations(page, 'Admin', draftId);
  const id = page.getByLabel('ID декларации').filter({ visible: true });
  await expect(id).toHaveValue(String(draftId));
  await expect(table.getByRole('button', { name: `Открыть декларацию ${draftId}` })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(requests.filter(isCardRead)).toHaveLength(0);

  await page.getByRole('button', { name: 'Открыть по ID' }).click();
  await cardSections(page).expectMode('view');
  await expect(page.getByRole('dialog')).toContainText('TEMP-34568');
  const reads = requests.filter(isCardRead);
  expect(reads).toHaveLength(1);
  checkRequest(reads[0], 'GET', String(draftId));
  expect(requests.filter(isWrite)).toHaveLength(0);
});

test('Viewer может открыть декларацию по ID вне списка, но не может создать или изменить её', async ({
  page,
}) => {
  const { requests } = await openDeclarations(page, 'Viewer');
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
  expect(requests.filter(isWrite)).toHaveLength(0);
});

test('декларации проекта фильтруются отдельно от ФГИС и скрывают действия после отправки', async ({
  page,
}) => {
  const external = await openFgis(page);
  const queries: URLSearchParams[] = [];
  await page.route(
    (url) => url.pathname.replace(/\/$/, '') === `/api/firms/${firmId}/declarations`,
    (route) => {
      const request = route.request();
      checkAppRequest(request);
      const params = new URL(request.url()).searchParams;
      queries.push(params);
      const fgisStage = params.get('fgisStage') ?? 'Draft';
      const item = {
        id: firmId,
        status: 'Draft',
        revision: 1,
        reference: 'Д-123',
        title: 'Общая база',
        applicant: 'Тест',
        product: 'Товар',
        updatedAt: '2026-11-20T00:00:00Z',
        fgisStage,
        hasFgisDraft: fgisStage === 'Sent',
      };
      return route.fulfill({ json: { items: [item], page: 1, total: 1, pageSize: 10 } });
    },
  );
  await page.getByLabel('Bearer-токен').fill(token);
  await page.getByRole('tab', { name: 'Декларации проекта' }).click();
  const table = page.getByRole('table', { name: 'Реестр деклараций' });
  await expect(table).toContainText('Черновик');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Готовы к отправке').click();
  await expect(table).toContainText('Готова к отправке во ФГИС');
  await button('Ошибки отправки').click();
  await expect(table).toContainText('Ошибка отправки во ФГИС');
  await page.getByLabel('Поиск деклараций').fill('Общая');
  await expect.poll(() => queries.at(-1)?.get('search')).toBe('Общая');
  await button('Отправлены').click();
  await expect(table).toContainText('Отправлена во ФГИС');
  await expect(button('Создать копию')).toBeEnabled();
  await expect(table.getByRole('checkbox')).toHaveCount(0);
  await expect(table.getByRole('button')).toHaveCount(1);
  expect(queries.at(-1)?.get('fgisStage')).toBe('Sent');
  expect(queries.at(-1)?.get('search')).toBe('Общая');
  await button('Сбросить').click();
  await expect(table).toContainText('Черновик');
  await expect(page).toHaveURL(/#\/certification\/fgis\?tab=project$/);
  await expect(page.getByLabel('Поиск деклараций')).toHaveValue('');
  await expect(button('В работе')).toHaveAttribute('aria-pressed', 'true');
  expect(external).toHaveLength(0);
});
