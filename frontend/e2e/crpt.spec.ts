import { test, expect, type Page } from '@playwright/test';
import { installCertificatePluginFixture } from './certificate-plugin-fixture';
import { readFile } from 'node:fs/promises';

const firmId = '11111111-1111-4111-8111-111111111111';
const thumbprint = 'A'.repeat(40);
const submissionId = '44444444-4444-4444-8444-444444444444';
const draft = { requestId: submissionId, categoryId: 100, gtin: '05011846021161', name: 'Масло моторное 5W-30, 4 л', brand: 'Тестовый бренд', tnved: '2710198200', productGroupCode: 43, sendToModeration: false, attributes: [], photoUrl: null };
export async function crptFixtures(page: Page, hasHonestSignSession = true) {
  if (hasHonestSignSession) await installCertificatePluginFixture(page);
  const firm = { id: firmId, name: 'Тестовая компания CRPT', role: 'Admin' };
  const auth = { accessToken: 'synthetic-crpt-token', expiresAt: '2099-01-01T00:00:00Z', user: { id: '22222222-2222-4222-8222-222222222222', userName: 'test', displayName: 'Тест CRPT', email: '', firms: [firm] } };
  const requests: string[] = []; const writes: unknown[] = [];
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname; requests.push(path);
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json(auth);
    if (path.endsWith('/registry-monitoring/notifications')) return json({ items: [], total: 0, unreadCount: 0 });
    if (path.endsWith('/honest-sign/personal')) return json({ profile: path.includes('/production/') ? 'Production' : 'Sandbox', configured: false, personal: false, canRegister: false });
    if (path.endsWith('/session')) return json({ isAuthenticated: true, hasHonestSignSession, certificateThumbprint: hasHonestSignSession ? thumbprint : null, honestSignSessionExpiresAtUtc: hasHonestSignSession ? '2099-01-01T00:00:00Z' : null });
    if (path.endsWith('/settings')) return json({ profile: path.includes('/production/') ? 'Production' : 'Sandbox', omsId: '33333333-3333-4333-8333-333333333333', connectionId: '33333333-3333-4333-8333-333333333333', participantInn: '7707083893' });
    if (path.endsWith('/product-groups')) return json([{ code: 43, name: 'Моторные масла' }]);
    if (path.endsWith('/categories')) return json([{ id: 100, name: 'Моторные масла', parentId: 0, level: 1, isActive: true, productGroupCodes: [43] }]);
    if (path.endsWith('/attributes')) return json([]);
    if (path.endsWith('/brands')) return json({ items: [], hasNextPage: false });
    if (path.endsWith('/gtins/generated')) return json({ codes: [], monthlyLimit: 100, monthlyUsage: 0 });
    if (path.endsWith('/products')) return json({ items: [{ goodId: 42, gtin: draft.gtin, name: draft.name, brand: draft.brand, tnved: draft.tnved, status: 'draft', detailedStatuses: ['notsigned'], updatedAt: '2026-11-17T12:00:00', submissionId }], page: 1, pageSize: 50, total: 1, hasNextPage: false });
    if (path.endsWith('/search')) return json([]);
    if (path.endsWith('/card')) return json({ submissionId, goodId: 42, gtin: draft.gtin, status: 'draft', detailedStatuses: ['notsigned'], isSigned: false, canEdit: true, canSign: true, canModerate: true, canOrderCodes: false, canIntroduce: false, draft, blockingOperation: null });
    if (path.endsWith('/status')) return json({ submissionId, submissionState: 'Draft', status: null, errors: [] });
    if (path.endsWith('/submissions')) return json({ items: [], hasNextPage: false });
    if (path.endsWith('/access')) return json({ linked_accounts: [{ account_inn: '7707083893', account_name: 'Тестовый субаккаунт', full_access: false, access_allowed: [{ gtin: '04600000000008' }] }], linked_gtins: [] });
    if (path.endsWith('/access/prepare')) { writes.push(req.postDataJSON()); return json({ id: submissionId, inn: '7707083893', xml: '<account>synthetic</account>', certificateThumbprint: thumbprint, expiresAtUtc: '2099-01-01T12:00:00Z', state: 'Prepared', result: null }); }
    if (path.endsWith('/bulk/drafts')) { const data = req.postDataJSON(); writes.push(data); return json(data.map((card: typeof draft, i: number) => ({ row: i+1, submission: { id: submissionId, gtin: card.gtin, state: 'Draft', feedId: null, sendToModeration: false, createdAtUtc: '2026-11-17T12:00:00Z', draftVersion: submissionId }, error: null }))); }
    if (req.method() !== 'GET') writes.push(req.postDataJSON());
    return json({ items: [], total: 0, unreadCount: 0 });
  });
  return { requests, writes };
}

test('marking summary reads the selected local journal and opens the corresponding document tab', async ({ page }) => {
  const fixture = await crptFixtures(page);
  const local: string[] = [];
  let unavailable = true;
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/honest-sign/participants/product-groups', route => route.fulfill({ json: ['lp'] }));
  await page.route('**/honest-sign/turnover/capabilities', route => route.fulfill({ json: {
    participantInn: '7707083893', documentTypes: [{ operation: 'Introduction', documentType: 'LP_INTRODUCE_GOODS' }],
    maxCodes: 100, maxDocumentBytes: 10000, withdrawalReasons: [],
  } }));
  await page.route(/\/crpt\/(sandbox|production)\/honest-sign\/(turnover|events|reports\/utilisation\/history)(?:\?|$)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') throw new Error('Summary wrote to its local journal');
    local.push(url.pathname);
    const production = url.pathname.includes('/production/');
    if (url.pathname.endsWith('/events')) return route.fulfill({ json: { items: production ? [] : [{
      id: submissionId, operation: 'orders.create', group: 'orders', provider: 'suz', outcome: 'Rejected',
      createdAtUtc: '2026-11-17T12:00:00Z',
    }], hasNextPage: false } });
    if (url.pathname.endsWith('/history')) return route.fulfill({ json: { items: [], totalCount: production ? 22 : 0 } });
    if (!production && unavailable && url.searchParams.get('operation') === 'Introduction') {
      return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({ json: { items: [], total: production ? 12 : 4, hasNextPage: false } });
  });
  await page.goto('/#/crpt');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Честный знак', exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: /Создание заказа.*Запрос отклонён/ })).toHaveAttribute('href', /environment=sandbox&service=suz/);
  await expect(main.getByRole('link', { name: /Отчёты о нанесении.*0/ })).toBeVisible();
  unavailable = false;
  await main.getByRole('button', { name: /Повторить загрузку.*Документы ввода/ }).click();
  await expect(main.getByRole('link', { name: /Документы ввода в оборот.*4/ })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  await main.getByRole('tab', { name: 'Рабочий контур' }).click();
  await expect(main.getByRole('link', { name: /Отчёты о нанесении.*22/ })).toBeVisible();
  await expect(main.getByText('В этом контуре у вас пока нет обращений.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(local.some(url => url.includes('/production/'))).toBe(true);
  expect(fixture.requests.filter(url => url.includes('/honest-sign/'))).toEqual([]);
  await main.getByRole('link', { name: /Документы ввода в оборот.*12/ }).click();
  await expect(page).toHaveURL(/environment=production&service=documents&documentTab=introduction/);
  await expect(main.getByRole('tab', { name: 'Ввод в оборот', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('tab', { name: 'Подготовить документ' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('viewer opening the marking summary gets a role notice without requesting protected data', async ({ page }) => {
  const fixture = await crptFixtures(page, false);
  await page.route('**/api/auth/refresh', route => route.fulfill({ json: {
    accessToken: 'viewer', expiresAt: '2099-01-01T00:00:00Z',
    user: { id: '22222222-2222-4222-8222-222222222222', userName: 'qa', displayName: 'Наблюдатель',
      firms: [{ id: firmId, name: 'Компания', role: 'Viewer' }] },
  } }));
  await page.goto('/#/crpt?environment=production');
  await expect(page.getByText('Работа с Честным знаком доступна специалисту и администратору компании.')).toBeVisible();
  expect(fixture.requests.filter(url => url.includes('/crpt/'))).toEqual([]);
});

test('CRPT signs in to the sandbox through the CryptoPro Manifest V3 extension', async ({ page }) => {
  await crptFixtures(page, false);
  const sandboxAuth = `/api/firms/${firmId}/crpt/sandbox/honest-sign/auth`;
  const challenges = [
    { uuid: '55555555-5555-4555-8555-555555555555', data: ' Первый запрос на подпись ' },
    { uuid: '66666666-6666-4666-8666-666666666666', data: 'Второй запрос на подпись' },
  ];
  let challengeCount = 0;
  await page.route(`**${sandboxAuth}/challenge`, route => route.fulfill({ json: challenges[challengeCount++] }));
  await page.route(`**${sandboxAuth}/sign-in`, route => route.fulfill({ json: {
    isAuthenticated: true,
    hasHonestSignSession: true,
    certificateThumbprint: thumbprint,
    honestSignSessionExpiresAtUtc: '2099-01-01T00:00:00Z',
  } }));
  const manifestV3Url = 'chrome-extension://pfhgbfnnjiafkhfdkmpiflachepdcjod/nmcades_plugin_api.js';
  await page.addInitScript(({ manifestV3Url }) => {
    const bridge = window as unknown as {
      cadesplugin?: { set(plugin: { CreateObjectAsync(name: string): Promise<unknown> }): void };
      cpcsp_chrome_nmcades?: { check_chrome_plugin(loaded: () => void): void };
    };
    const certificate = {
      HasPrivateKey: async () => true,
      SubjectName: 'CN=Сертификат Manifest V3',
      IssuerName: 'CN=Тестовый УЦ',
      Thumbprint: 'A'.repeat(40),
      ValidFromDate: '2026-01-01',
      ValidToDate: '2099-01-01',
    };
    const publicCertificate = { ...certificate, HasPrivateKey: async () => false, SubjectName: 'CN=Сертификат без ключа', Thumbprint: 'B'.repeat(40) };
    const certificates = {
      Count: 2,
      Find: async (type: number, value?: string) => {
        if (type === 9) return certificates;
        if (type === 0 && value === certificate.Thumbprint) return { Count: 1, Item: async () => certificate };
        throw new Error('Unexpected certificate lookup');
      },
      Item: async (index: number) => index === 1 ? publicCertificate : certificate,
    };
    const appendChild = HTMLHeadElement.prototype.appendChild;

    // Intercept the extension resource only. ЗNAK still runs the real CryptoPro loader.
    HTMLHeadElement.prototype.appendChild = function <T extends Node>(this: HTMLHeadElement, node: T): T {
      if (!(node instanceof HTMLScriptElement) || !node.src.startsWith('chrome-extension://') || !node.src.endsWith('/nmcades_plugin_api.js')) {
        return appendChild.call(this, node) as T;
      }
      queueMicrotask(() => {
        if (node.src !== manifestV3Url) {
          node.dispatchEvent(new Event('error'));
          return;
        }
        bridge.cpcsp_chrome_nmcades = {
          check_chrome_plugin(loaded) {
            bridge.cadesplugin!.set({
              async CreateObjectAsync(name) {
                if (name === 'CAdESCOM.Store') return { Certificates: certificates, Open: async () => {}, Close: async () => {} };
                if (name === 'CADESCOM.CPAttribute') return { propset_Name: async () => {}, propset_Value: async () => {} };
                if (name === 'CAdESCOM.CPSigner') return {
                  propset_Certificate: async (value: typeof certificate) => {
                    if (value.Thumbprint !== certificate.Thumbprint) throw new Error('Unexpected signing certificate');
                  },
                  propset_CheckCertificate: async () => {},
                  propset_Options: async () => {},
                  AuthenticatedAttributes2: { Add: async () => {} },
                };
                if (name === 'CAdESCOM.CadesSignedData') {
                  let content = '';
                  return {
                    propset_ContentEncoding: async (encoding: number) => {
                      if (encoding !== 1) throw new Error('Expected base64 binary content');
                    },
                    propset_Content: async (value: string) => { content = value; },
                    SignCades: async (_signer: unknown, type: number, detached?: boolean) => {
                      if (type !== 0xffff || detached) throw new Error('Expected attached PKCS#7 signature');
                      return `${content.slice(0, 8)}\r\n${content.slice(8)}`;
                    },
                  };
                }
                throw new Error(`Unexpected CryptoPro object: ${name}`);
              },
            });
            loaded();
          },
        };
        function respondToEcho(event: MessageEvent) {
          if (event.source !== window || event.data !== 'cadesplugin_echo_request') return;
          window.removeEventListener('message', respondToEcho);
          window.postMessage('cadesplugin_loaded', location.origin);
        }
        window.addEventListener('message', respondToEcho);
        node.dispatchEvent(new Event('load'));
      });
      return node;
    };
  }, { manifestV3Url });

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  await expect(page.getByText('Подключение к Честному знаку', { exact: true })).toBeVisible({ timeout: 30000 });
  const certificate = page.getByRole('combobox', { name: 'Сертификат', exact: true });
  await expect(certificate.getByRole('option', { name: /Сертификат Manifest V3/ })).toHaveAttribute('value', thumbprint);
  await expect(certificate.getByRole('option', { name: /Сертификат без ключа/ })).toHaveCount(0);
  await certificate.selectOption(thumbprint);
  const [request] = await Promise.all([
    page.waitForRequest(req => new URL(req.url()).pathname === sandboxAuth + '/sign-in'),
    page.getByRole('button', { name: 'Войти по сертификату', exact: true }).click(),
  ]);
  expect(challengeCount).toBe(2);
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toEqual({
    uuid: challenges[0].uuid,
    data: Buffer.from(challenges[0].data).toString('base64'),
    bearerUuid: challenges[1].uuid,
    bearerData: Buffer.from(challenges[1].data).toString('base64'),
    certificateThumbprint: thumbprint,
  });
  await expect(page.getByText('Соединение с Честным знаком установлено.', { exact: true })).toBeVisible();
});

test('CRPT opens company connection settings from sign-in and saves them only in the selected environment', async ({ page }) => {
  await crptFixtures(page, false);
  const emptyFields = { omsId: '', connectionId: '', participantInn: '' };
  const sandboxFields = {
    omsId: '11111111-1111-4111-8111-111111111111',
    connectionId: '22222222-2222-4222-8222-222222222222',
    participantInn: '7707083893',
  };
  const stored = { sandbox: emptyFields, production: emptyFields };
  const writes: { environment: string; data: unknown }[] = [];
  await page.route(`**/api/firms/${firmId}/crpt/*/settings`, async (route) => {
    const request = route.request();
    const production = new URL(request.url()).pathname.endsWith('/production/settings');
    const environment = production ? 'production' : 'sandbox';
    if (request.method() === 'PUT') {
      const data = request.postDataJSON();
      writes.push({ environment, data });
      stored[environment] = data;
    }
    await route.fulfill({ json: { profile: production ? 'Production' : 'Sandbox', ...stored[environment] } });
  });

  await page.goto('/#/crpt?service=catalog');
  await expect(page.getByText(/Сначала укажите ИНН и OMS ID/)).toBeVisible();
  await page.getByRole('button', { name: 'Настройки компании', exact: true }).click();
  await expect(page).toHaveURL(/view=connection/);
  await expect(page.getByText(/Реквизиты сохраняются для компании «Тестовая компания CRPT»/)).toBeVisible();
  const omsId = page.getByRole('textbox', { name: /^OMS ID/ });
  const connectionId = page.getByRole('textbox', { name: /^Connection ID/ });
  const inn = page.getByRole('textbox', { name: /^ИНН участника/ });
  await omsId.fill(sandboxFields.omsId);
  await expect(connectionId).not.toHaveAttribute('required');
  await connectionId.fill(sandboxFields.connectionId);
  await inn.fill(sandboxFields.participantInn);
  await page.getByRole('button', { name: 'Сохранить подключение', exact: true }).click();
  await expect(page.getByText(/Подключение сохранено/)).toBeVisible();
  expect(writes).toEqual([{ environment: 'sandbox', data: sandboxFields }]);

  await page.getByRole('tab', { name: 'Рабочий контур', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Подключение · рабочий контур/ })).toBeVisible();
  await expect(connectionId).toHaveValue('');
  await omsId.fill(sandboxFields.omsId);
  await page.getByRole('link', { name: 'Подключение', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'Заказы кодов', exact: true }).click();
  const discard = page.getByRole('dialog', { name: 'Закрыть настройки подключения?' });
  await expect(discard).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(omsId).toHaveValue(sandboxFields.omsId);
  await expect(page).toHaveURL(/view=connection/);
  await page.getByRole('tab', { name: 'Песочница ЧЗ', exact: true }).click();
  await discard.getByRole('button', { name: 'Перейти', exact: true }).click();
  await expect(connectionId).toHaveValue(sandboxFields.connectionId);

  await page.reload();
  await expect(omsId).toHaveValue(sandboxFields.omsId);
  await expect(connectionId).toHaveValue(sandboxFields.connectionId);
  await expect(inn).toHaveValue(sandboxFields.participantInn);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти по сертификату', exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
});

test('CRPT shares one login across the catalog, code orders and documents', async ({ page }) => {
  const fixture = await crptFixtures(page);
  await page.goto('/#/crpt?service=catalog');
  const moduleNav = page.getByRole('navigation', { name: 'Разделы модуля' });
  await expect(moduleNav.getByRole('link', { name: 'Честный знак' })).toHaveAttribute('aria-current', 'page');
  await expect(moduleNav.getByRole('link', { name: 'Заказы кодов' })).toHaveCount(0);
  const sections = page.getByRole('navigation', { name: 'Разделы Честного знака' });
  await expect(page.getByText(draft.name, { exact: true })).toBeVisible();
  const checks = () => fixture.requests.filter(path => path.endsWith('/honest-sign/session')).length;
  const initial = checks();
  expect(initial).toBeGreaterThan(0);
  await sections.getByRole('link', { name: 'Заказы кодов' }).click();
  await expect(page.getByRole('tab', { name: 'Проверка кодов' })).toBeVisible();
  await sections.getByRole('link', { name: 'Документы маркировки' }).click();
  await expect(page.getByRole('tab', { name: 'Ввод в оборот', exact: true })).toBeVisible();
  await sections.getByRole('link', { name: 'Национальный каталог' }).click();
  await expect(page.getByText(draft.name, { exact: true })).toBeVisible();
  expect(checks()).toBe(initial);
});

test('CRPT keeps sandbox and production requests separate and renders desktop, mobile and dark theme', async ({ page }) => {
  const fixture = await crptFixtures(page); await page.goto('/#/crpt?service=catalog');
  await expect(page.getByRole('heading', { name: 'Честный знак', exact: true })).toBeVisible();
  await expect(page.getByText(draft.name, { exact: true })).toBeVisible();
  expect(fixture.requests.some(x => x.includes('/crpt/sandbox/honest-sign/catalog/products'))).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-desktop.png', fullPage: true });
  await page.getByRole('tab', { name: 'Рабочий контур', exact: true }).click();
  await expect(page.getByText(draft.name, { exact: true })).toBeVisible();
  await expect.poll(() => fixture.requests.some(x => x.includes('/crpt/production/honest-sign/catalog/products'))).toBe(true);
  await page.getByRole('button', { name: 'Включить тёмную тему', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-dark.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-mobile.png', fullPage: true });
});
test('CRPT copies characteristics while requiring a new GTIN and confirms subaccount access before signing', async ({ page }) => {
  const fixture = await crptFixtures(page); await page.goto('/#/crpt?service=catalog');
  await page.getByRole('checkbox', { name: `Выбрать ${draft.gtin}`, exact: true }).check();
  await page.getByRole('button', { name: /Действия · 1/ }).click(); await page.getByRole('menuitem', { name: 'Создать подобный товар', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Создать подобный товар', exact: true }); await expect(editor).toBeVisible();
  await expect(editor.locator('#catalog-gtin')).toHaveValue(''); await expect(editor.locator('#catalog-name')).toHaveValue(draft.name);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-similar.png', fullPage: true });
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('tab', { name: 'Субаккаунты', exact: true }).click();
  await page.getByLabel('ИНН субаккаунта', { exact: true }).fill('7707083893'); await page.getByLabel('GTIN для доступа', { exact: true }).fill('04600000000008');
  await page.getByRole('button', { name: 'Сформировать документ доступа', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Подписать и применить доступ', exact: true })).toBeDisabled();
  expect(fixture.writes[0]).toMatchObject({ inn: '7707083893', allow: true, gtins: ['04600000000008'] });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-access.png', fullPage: true });
});
test('CRPT imports Excel-compatible CSV and saves drafts without publishing', async ({ page }) => {
  const fixture = await crptFixtures(page); await page.goto('/#/crpt?service=catalog'); await page.getByRole('tab', { name: 'Массовое создание', exact: true }).click();
  await page.getByLabel('Файл карточек НК', { exact: true }).setInputFiles({ name: 'cards.csv', mimeType: 'text/csv', buffer: Buffer.from('GTIN;Наименование;Бренд;ТН ВЭД;Группа;Категория;Тип\r\n05011846021161;Товар из импорта;Тест;2710198200;43;100;Единица', 'utf8') });
  await expect(page.getByText('Товар из импорта', { exact: true })).toBeVisible();
  const exported = page.waitForEvent('download'); await page.getByRole('button', { name: 'Экспорт пакета', exact: true }).click();
  const workbook = await (await exported).path(); expect(workbook).toBeTruthy();
  page.once('dialog', dialog => dialog.accept());
  await page.reload(); await page.getByRole('tab', { name: 'Массовое создание', exact: true }).click();
  await page.getByLabel('Файл карточек НК', { exact: true }).setInputFiles({ name: 'cards.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await readFile(workbook!) });
  await expect(page.getByText('Товар из импорта', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить черновики (1)', exact: true }).click();
  await expect(page.getByText('Черновик сохранён', { exact: true })).toBeVisible();
  expect((fixture.writes[0] as Record<string, unknown>[])[0]).toMatchObject({ name: 'Товар из импорта', sendToModeration: false });
  expect(fixture.requests.some(x => x.endsWith('/send') || x.endsWith('/sign'))).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: '../artifacts/screenshots/crpt-batch.png', fullPage: true });
  await page.getByRole('tab', { name: 'Удаление карточек', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Открыть песочницу ЧЗ', exact: true })).toHaveAttribute('href', 'https://markirovka.sandbox.crptech.ru/');
});

test('Personal SUZ setup uses the selected certificate and company defaults', async ({page})=>{
  await crptFixtures(page,false);
  await installCertificatePluginFixture(page);
  const personal = '**/crpt/production/honest-sign/personal';
  const omsId='56789012-1111-4111-8111-111111111111';
  await page.route(personal,route=>route.fulfill({json:{configured:false,canRegister:false,profile:'Production',participantInn:'1234567890',omsId}}));
  await page.goto('/#/crpt?service=catalog&environment=production');
  await page.getByRole('combobox',{name:'Сертификат',exact:true}).selectOption(thumbprint);
  await expect(page.getByText(new RegExp(omsId))).toBeVisible();
  await expect(page.getByText(/ИНН компании — 1234567890/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: /ИНН|OMS ID/ })).toHaveCount(0);
  await expect(page.getByText('Подписать и создать устройство')).toHaveCount(0);
  await page.getByLabel('Connection ID',{exact:true}).fill('55555555-5555-4555-8555-555555555555');
  await expect(page.getByRole('button',{name:'Войти и сохранить подключение'})).toBeEnabled();
});

test('Team editor saves a personal override only for the selected member and contour',async({page})=>{
  await crptFixtures(page);
  const id='abcd1234-1111-4111-8111-111111111111';
  await page.route('**/team/',route=>route.fulfill({json:[{id,userName:'tester',displayName:'Специалист',role:'Manager',email:''}]}));
  const path='/api/firms/'+firmId+'/crpt/production/honest-sign/personal/users/'+id;
  const defaults={participantInn:'1234567890',omsId:firmId,connectionId:submissionId};
  let saved: unknown;
  await page.route('**'+path,route=>{
    if(route.request().method()==='PUT') saved=route.request().postDataJSON();
    return route.fulfill({json:{personal:!!saved,companyConnectionId:submissionId,...defaults,...(saved||{})}});
  });
  await page.goto('/#/team');
  await page.getByRole('button',{name:'Редактировать · Специалист'}).click();
  await page.getByRole('tab',{name:'Честный знак'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: /ИНН|OMS ID/ })).toHaveCount(0);
  await expect(dialog.getByLabel('Личный Connection ID')).toHaveValue('');
  await expect(dialog.getByText(new RegExp(submissionId))).toBeVisible();
  await dialog.getByLabel('Личный Connection ID').fill(id);
  await dialog.getByRole('button',{name:'Сохранить для пользователя'}).click();
  await expect(dialog.getByText('Личное подключение')).toBeVisible();
  expect(saved).toEqual({connectionId:id});
});
