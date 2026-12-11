import { expect, test, type Locator, type Page } from '@playwright/test';
import { installCertificatePluginFixture } from './certificate-plugin-fixture';
import type { CatalogAttribute, CatalogCardRequest, CatalogFeedStatus, CatalogProduct, CatalogSubmissionAttempt } from '../src/marking/lib/honest-sign/catalogTypes';

const firm = { id: '11111111-1111-4111-8111-111111111111', name: 'Тестовая компания CRPT', role: 'Admin' };
const user = { id: '22222222-2222-4222-8222-222222222222', userName: 'test', displayName: 'Тест CRPT', email: '', firms: [firm] };
const submissionId = '44444444-4444-4444-8444-444444444444';
const declarationId = '55555555-5555-4555-8555-555555555555';
const expiresAt = '2099-01-01T00:00:00Z';
const tnved = '2710198200';
const okpd2 = '19.20.29';
const gtin = '05011846021161';
const productName = 'Масло моторное 5W-30';
const category = { id: 100, name: 'Моторные масла', parentId: 0, level: 1, isActive: true, productGroupCodes: [43] };
async function chooseClassification(field: Locator, search: string) {
  await field.fill(search);
  await field.press('Enter');
}
const okpd2Attribute: CatalogAttribute = {
  id: 3961, name: 'Группа ОКПД2', groupName: 'Нормативно-сопроводительная документация', groupId: 22,
  fieldType: 'text', requirement: 'o', isMultiple: false, multiplicityType: null, presetOnly: false,
  options: [], valueTypes: [], dependencies: [], isFirstLayer: false, isSecondLayer: true, hasUnsupportedDictionary: false,
};

async function mockCatalog(page: Page, attributes = [okpd2Attribute], declarationOkpd2 = '', context = {
  category, tnved, okpd2Configured: true,
}) {
  await installCertificatePluginFixture(page);
  let saved: CatalogCardRequest | undefined;
  const writes: string[] = [];
  const pageErrors: string[] = [];
  const okpd2Queries: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname: path, searchParams } = new URL(request.url());
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json({ accessToken: 'synthetic-crpt-token', expiresAt, user });
    if (path === `/api/firms/${firm.id}/declarations/${declarationId}`) return json({ id: declarationId, reference: 'ДС-001', registrationNumber: '', product: { name: productName, tnVed: context.tnved, gtin, okpd2: declarationOkpd2 } });
    if (path.endsWith('/session')) return json({ isAuthenticated: true, hasHonestSignSession: true, certificateThumbprint: 'A'.repeat(40), honestSignSessionExpiresAtUtc: expiresAt });
    if (path.endsWith('/classifiers/tnved/settings')) return json({ isConfigured: true, provider: 'Локальный справочник', codeCount: 1, dataDate: null, sourceFile: null, importedAt: null });
    if (path.endsWith('/classifiers/tnved/search')) return json({ items: [{ code: tnved, text: 'Масла моторные', tariff: '', detailsUrl: '' }], total: 1, page: 1, pageSize: 25 });
    if (path.endsWith('/classifiers/okpd2/settings')) return json({ enabled: true, isConfigured: context.okpd2Configured, hasPersonalKey: false, source: 'Server', updatedAt: null, verifiedAt: null });
    if (path.endsWith('/classifiers/okpd2/search')) {
      okpd2Queries.push(searchParams.get('query') ?? '');
      return json({ items: [{ code: okpd2, name: 'Масла нефтяные смазочные', section: 'C', index: `C${okpd2}`, value: 'Масла нефтяные смазочные' }], retrievedAt: '2026-11-17T12:00:00Z', fromCache: false });
    }
    if (path.endsWith('/settings')) return json({ profile: 'Sandbox', omsId: firm.id, connectionId: firm.id, participantInn: '7707083893' });
    if (path.endsWith('/product-groups')) return json([{ code: context.category.productGroupCodes[0], name: context.category.name }]);
    if (path.endsWith('/categories')) return json(searchParams.get('tnved') === context.tnved ? [context.category] : []);
    if (path.endsWith('/attributes')) return json(attributes);
    if (path.endsWith('/brands')) return json({ items: [], hasNextPage: false });
    if (path.endsWith('/gtins/check')) return json({ gtin: searchParams.get('gtin')?.padStart(14, '0'), state: 'NotFound', cards: [] });
    if (path.endsWith('/gtins/generated')) return json({ codes: [], monthlyLimit: 100, monthlyUsage: 0 });
    if (path.endsWith('/products')) return json({ items: [], page: 1, pageSize: 50, total: 0, hasNextPage: false });
    if (path.endsWith('/status')) return json({ submissionId, submissionState: 'Draft', status: null, errors: [] });
    if (path.endsWith('/card')) return json({ submissionId, goodId: null, gtin, status: 'draft', detailedStatuses: [], isSigned: false, canEdit: true, canSign: false, canModerate: false, canOrderCodes: false, canIntroduce: false, draft: saved, blockingOperation: null });
    if (request.method() !== 'GET') writes.push(path);
    if (path.endsWith('/catalog/drafts')) {
      saved = request.postDataJSON();
      return json({ id: submissionId, gtin, state: 'Draft', feedId: null, sendToModeration: false, createdAtUtc: '2026-11-17T12:00:00Z', draftVersion: submissionId });
    }
    return json({ items: [], total: 0, unreadCount: 0 });
  });
  return { getDraft: () => saved, okpd2Queries, writes, pageErrors };
}

test('CRPT groups saved provider events and submission history without an active Honest Sign session', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const sandboxRoot = `/api/firms/${firm.id}/crpt/sandbox/honest-sign`;
  const sandboxJournal = `${sandboxRoot}/catalog/submissions`;
  const productionRoot = `/api/firms/${firm.id}/crpt/production/honest-sign`;
  const productionJournal = `${productionRoot}/catalog/submissions`;
  const attemptsPath = `${sandboxJournal}/${submissionId}/attempts`;
  const createdAt = '2026-11-17T12:00:00Z';
  const validationMessage = 'В каталоге уже зарегистрирована карточка с указанным кодом товара.';
  const classificationMessage = 'Код классификатора не соответствует выбранной категории.';
  const providerItemStatus = 'Не удалось зарегистрировать код товара.';
  const duplicateHeadline = 'GTIN уже существует в Национальном каталоге';
  const reasons = [duplicateHeadline, classificationMessage];
  const attempt: CatalogSubmissionAttempt = {
    id: '66666666-6666-4666-8666-666666666666', requestId: '77777777-7777-4777-8777-777777777777',
    operation: 'Create', gtin, state: 'Rejected', feedId: '123', sendToModeration: false,
    createdAtUtc: createdAt, updatedAtUtc: createdAt,
    feedStatus: {
      submissionId, feedId: '123', submissionState: 'Rejected', status: 'Moderated',
      receivedAtUtc: createdAt, updatedAtUtc: createdAt,
      providerStatus: 'Moderated', providerStatusId: 2, upstreamHttpStatus: 200,
      errors: [
        { gtin, attributeId: null, code: '180500', message: validationMessage,
          statusMessage: providerItemStatus, source: 'item.status_message', reason: 'DuplicateGtin' },
        { gtin, attributeId: 3961, attributeName: 'Группа ОКПД2', code: 'invalid', message: classificationMessage },
      ],
    },
  };
  const productionSubmissionId = '88888888-8888-4888-8888-888888888888';
  const productionGtin = '00012345600012';
  const requests: { method: string; path: string }[] = [];
  const historyFilters: { path: string; group: string | null; operation: string | null }[] = [];
  const eventBase = { outcome: 'Received', httpStatus: 200, errorCode: null, createdAtUtc: createdAt, completedAtUtc: createdAt };
  const sandboxEvents = [
    { ...eventBase, id: 'card-status', group: 'catalog-cards', provider: 'national-catalog', operation: 'catalog.product', method: 'GET', providerStatus: 'notsigned', reference: '42' },
    { ...eventBase, id: 'order-create', group: 'orders', provider: 'suz', operation: 'orders.create', method: 'POST', providerStatus: null, reference: '567' },
    { ...eventBase, id: 'order-status', group: 'orders', provider: 'suz', operation: 'orders.status', method: 'GET', providerStatus: 'ACTIVE', reference: '567' },
  ];

  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname: path, searchParams } = new URL(request.url());
    requests.push({ method: request.method(), path });
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json({ accessToken: 'synthetic-crpt-token', expiresAt, user });
    if (path.endsWith('/honest-sign/session')) return json({
      isAuthenticated: true, hasHonestSignSession: false,
      certificateThumbprint: null, honestSignSessionExpiresAtUtc: null,
    });
    if (path === `${sandboxRoot}/events` || path === `${productionRoot}/events`) {
      const group = searchParams.get('group');
      const operation = searchParams.get('operation');
      historyFilters.push({ path, group, operation });
      const groupEvents = (path === `${sandboxRoot}/events` ? sandboxEvents : [])
        .filter(item => !group || item.group === group);
      return json({
        items: groupEvents.filter(item => !operation || item.operation === operation),
        operations: groupEvents.map(item => item.operation), hasNextPage: false,
      });
    }
    if (path === sandboxJournal || path === productionJournal) return json({
      items: [{
        id: path === sandboxJournal ? submissionId : productionSubmissionId,
        gtin: path === sandboxJournal ? gtin : productionGtin,
        state: path === sandboxJournal ? 'Rejected' : 'Accepted',
        feedId: path === sandboxJournal ? '123' : '456', sendToModeration: false, createdAtUtc: createdAt,
        latestFeedStatus: path === sandboxJournal ? attempt.feedStatus : null,
      }],
      hasNextPage: false,
    });
    if (path === attemptsPath) return json({ items: [attempt], hasNextPage: false });
    return json({ items: [], total: 0, unreadCount: 0 });
  });

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  await expect(page.getByText('Подключение к Честному знаку', { exact: true })).toBeVisible({ timeout: 12_000 });
  expect(requests).toContainEqual({ method: 'GET', path: `${sandboxRoot}/session` });
  await page.getByRole('main').getByRole('button', { name: 'Разделы модуля', exact: true }).click();
  const journal = page.getByRole('link', { name: 'История событий', exact: true });
  await expect(journal).toBeInViewport();
  await journal.click();
  await expect(page).toHaveURL(/view=journal/);

  const orderCreated = page.getByRole('row').filter({ hasText: 'Создание заказа' });
  await expect(orderCreated).toBeVisible();
  await page.getByRole('tab', { name: 'Заказы СУЗ', exact: true }).click();
  await page.getByLabel('Операция', { exact: true }).selectOption('orders.status');
  const orderStatus = page.getByRole('row').filter({ hasText: 'Статус заказа' });
  await expect(orderStatus).toContainText('ACTIVE');
  await expect(orderStatus).toContainText('Ответ получен');
  await expect(orderCreated).toHaveCount(0);
  expect(historyFilters).toContainEqual({ path: `${sandboxRoot}/events`, group: 'orders', operation: 'orders.status' });

  const cards = page.getByRole('tab', { name: 'Карточки товаров', exact: true });
  await cards.click();
  const cardStatus = page.getByRole('row').filter({ hasText: 'Сведения о карточке' });
  await expect(cardStatus).toContainText('Ожидает подписания');
  await expect(cardStatus).toContainText('notsigned');

  const savedSubmission = page.getByRole('row').filter({ hasText: gtin });
  await expect(savedSubmission.getByText('Причины отказа', { exact: true })).toBeVisible();
  for (const message of reasons)
    await expect(savedSubmission.getByText(message, { exact: false })).toBeVisible();
  await expect(savedSubmission).not.toContainText(/Moderated|status_id|HTTP 200|180500|item\.status_message|3961/);
  await savedSubmission.getByRole('button', { name: 'История отправок', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Отправки карточки', exact: true });
  const history = detail.getByRole('region', { name: 'История попыток отправки', exact: true });
  for (const message of reasons)
    await expect(history.getByText(message, { exact: false })).toBeVisible();
  await expect(history).not.toContainText(/Moderated|status_id|HTTP 200|180500|item\.status_message|3961/);
  await expect(history.getByText(attempt.requestId, { exact: true })).toBeHidden();
  await history.locator('summary').filter({ hasText: gtin }).click();
  await expect(history.getByText(attempt.requestId, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();

  await page.getByRole('tab', { name: 'Рабочий контур', exact: true }).click();
  await expect(page).toHaveURL(/view=journal/);
  await expect(page).toHaveURL(/environment=production/);
  await expect(page.getByRole('tab', { name: 'Все события', exact: true })).toHaveAttribute('aria-selected', 'true');
  await cards.click();
  await expect(page.getByRole('row').filter({ hasText: productionGtin })).toContainText('Заявка принята к обработке');
  await expect(page.getByRole('row').filter({ hasText: gtin })).toHaveCount(0);
  const productionReads = requests.filter(({ path }) => path === productionJournal).length;
  await page.clock.fastForward(60_000);
  expect(requests.filter(({ path }) => path === productionJournal)).toHaveLength(productionReads);

  const historyPaths = requests.filter(({ path }) => path.includes('/catalog/submissions'));
  expect(new Set(historyPaths.map(({ path }) => path))).toEqual(new Set([sandboxJournal, attemptsPath, productionJournal]));
  expect(historyPaths.every(({ method }) => method === 'GET')).toBe(true);
  expect(historyFilters).toContainEqual({ path: `${productionRoot}/events`, group: 'catalog-cards', operation: null });
  expect(requests.filter(({ method, path }) => method !== 'GET' && path.includes('/honest-sign/'))).toEqual([]);
});

test('CRPT refreshes pending submission results in the visible journal and stops at terminal status', async ({ page }) => {
  await page.clock.install();
  await mockCatalog(page);
  const createdAt = '2026-11-17T12:00:00Z';
  const catalogPath = `/api/firms/${firm.id}/crpt/sandbox/honest-sign/catalog/submissions`;
  const message = 'Карточка не прошла проверку параметров.';
  const rows = [
    { id: submissionId, gtin, feedId: '700001' },
    { id: '88888888-8888-4888-8888-888888888888', gtin: '4006381333931', feedId: '700002' },
    { id: '99999999-9999-4999-8999-999999999999', gtin: '00012345600012', feedId: '700003' },
  ];
  const statuses = ['Moderated', 'Moderated', 'Signed'];
  const reads: string[] = [];
  const requests: string[] = [];
  let reply: 'pending' | 'unavailable' | 'terminal' = 'pending';
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/catalog/submissions')) requests.push(request.url());
  });
  await page.route('**/catalog/submissions?*', route => {
    const request = route.request();
    reads.push(request.method());
    if (reply === 'unavailable') return route.fulfill({
      status: 503, json: { title: 'Временная ошибка обновления.' },
    });
    const refreshed = reply === 'terminal';
    return route.fulfill({
      json: {
        items: rows.map((row, index) => {
          const rejected = refreshed && index === 0;
          const state = rejected ? 'Rejected' : 'Accepted';
          const status = refreshed ? statuses[index] : 'Received';
          return {
            ...row, state, sendToModeration: false, createdAtUtc: createdAt,
            latestFeedStatus: {
              submissionId: row.id, feedId: row.feedId, submissionState: state, status,
              providerStatus: status, receivedAtUtc: createdAt, updatedAtUtc: createdAt,
              errors: rejected ? [{ gtin, attributeId: 3961, code: 'invalid', message }] : [],
            },
          };
        }),
        hasNextPage: false,
      },
    });
  });

  await page.goto('/#/crpt?environment=sandbox&view=journal');
  const session = page.waitForResponse(response => response.url().endsWith('/honest-sign/session'));
  await page.getByRole('tab', { name: 'Карточки товаров', exact: true }).click();
  await session;
  const journal = page.getByRole('region', { name: 'Черновики и отправки в НК', exact: true });
  const rejectedRow = journal.getByRole('row').filter({ hasText: rows[0].feedId });
  const moderatedRow = journal.getByRole('row').filter({ hasText: rows[1].feedId });
  const signedRow = journal.getByRole('row').filter({ hasText: rows[2].feedId });
  await expect(rejectedRow).toContainText('Заявка получена ЧЗ');
  const initialReads = reads.length;

  reply = 'unavailable';
  await page.clock.fastForward(30_001);
  const warning = journal.getByRole('alert').filter({ hasText: 'Показаны последние полученные статусы.' });
  await expect(warning).toBeVisible();
  await expect(rejectedRow).toContainText('Заявка получена ЧЗ');

  reply = 'terminal';
  await page.clock.fastForward(30_001);
  await expect(warning).toBeHidden();
  await expect(rejectedRow).toContainText('Запрос отклонён НК');
  await expect(rejectedRow).not.toContainText('Moderated');
  await expect(rejectedRow).toContainText(message);
  await expect(moderatedRow).toContainText('Обработка пакета завершена');
  await expect(signedRow).toContainText('Одобренные карточки подписаны');
  await expect(journal.getByText('Заявка получена ЧЗ', { exact: true })).toHaveCount(0);

  await page.clock.fastForward(60_000);
  expect(reads).toEqual(Array<string>(initialReads + 2).fill('GET'));
  expect(new Set(requests.map(url => new URL(url).pathname))).toEqual(new Set([catalogPath]));
});

test('the Honest Sign section opens the same event journal on the legacy route', async ({ page }) => {
  const eventPaths: string[] = [];
  await page.route('**/api/**', route => {
    const { pathname: path } = new URL(route.request().url());
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json({ accessToken: 'synthetic-crpt-token', expiresAt, user });
    if (path.endsWith('/honest-sign/session')) return json({
      isAuthenticated: true, hasHonestSignSession: false,
      certificateThumbprint: null, honestSignSessionExpiresAtUtc: null,
    });
    if (path.endsWith('/honest-sign/events')) {
      eventPaths.push(path);
      return json({ items: [], operations: [], hasNextPage: false });
    }
    if (path.endsWith('/marking/settings')) return json({ profile: 'Sandbox' });
    if (path.endsWith('/honest-sign/personal')) return json({ profile: 'Sandbox', configured: true, personal: true });
    return json({ items: [], total: 0, unreadCount: 0 });
  });

  await page.goto('/#/marking?tab=chz');
  await expect(page.getByText('Подключение к Честному знаку', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Песочница ЧЗ' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: 'История событий', exact: true }).click();
  await expect(page).toHaveURL(/view=journal/);
  await expect(page.getByRole('tab', { name: 'Заказы СУЗ', exact: true })).toBeVisible();
  await expect.poll(() => [...new Set(eventPaths)]).toEqual([`/api/firms/${firm.id}/crpt/sandbox/honest-sign/events`]);
});

test('CRPT finds signable cards across catalog pages with the quick filter', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const item = (goodId: number, productGtin: string, name: string, detailedStatuses: string[]): CatalogProduct => ({
    goodId, gtin: productGtin, name, brand: 'Тестовый бренд', tnved, status: 'published',
    detailedStatuses, updatedAt: null, submissionId: null,
  });
  const published = item(1, '04006381333931', 'Масло опубликованное', ['published']);
  const awaiting = item(2, gtin, 'Масло с версией на подпись', ['published', 'notsigned']);
  const onModeration = item(3, '00012345600012', 'Масло с версией на модерации', ['moderation', 'notsigned']);
  const next = item(4, '04601234567893', 'Масло со следующей страницы', ['notsigned']);
  const providerPages = [[published], [awaiting, onModeration], [next]];
  const scanned: { page: number; status: string | null; fromDate: string | null }[] = [];
  await page.route('**/catalog/products?*', route => {
    const request = route.request();
    expect(request.method()).toBe('GET');
    const { searchParams } = new URL(request.url());
    const pageNumber = Number(searchParams.get('page'));
    const pageSize = Number(searchParams.get('pageSize'));
    const status = searchParams.get('status');
    expect(status).not.toBe('notsigned');
    if (pageSize === 100) {
      scanned.push({ page: pageNumber, status, fromDate: searchParams.get('fromDate') });
    }
    return route.fulfill({ json: {
      items: providerPages[pageNumber - 1] ?? [], page: pageNumber, pageSize,
      total: 201, hasNextPage: pageNumber < providerPages.length,
    } });
  });
  await page.route('**/catalog/search?*', route => route.fulfill({ json: [awaiting, onModeration] }));

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  await page.getByRole('combobox', { name: /^Статус в НК/ }).click();
  await page.getByRole('option', { name: 'Опубликованные', exact: true }).click();
  await page.getByLabel('Обновлены с', { exact: true }).fill('2026-11-01');
  const search = page.getByRole('textbox', { name: 'GTIN, название или бренд', exact: true });
  await search.fill('Масло');
  await page.getByRole('checkbox', { name: `Выбрать ${published.gtin}`, exact: true }).check();

  const filter = page.getByRole('button', { name: 'Ожидает подписания', exact: true });
  const nextPage = page.getByRole('button', { name: 'Следующая страница карточек', exact: true });
  const more = page.getByRole('button', { name: 'Показать ещё', exact: true });
  await expect(filter).toHaveAttribute('aria-pressed', 'false');
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: 'Состояние карточки Ожидает подписания', exact: true })).toBeVisible();
  const visibleRow = (product: CatalogProduct) => page.getByRole('row').filter({ hasText: product.name });
  await expect(visibleRow(awaiting)).toBeVisible();
  await expect(visibleRow(published)).toHaveCount(0);
  await expect(visibleRow(onModeration)).toHaveCount(0);
  await expect(visibleRow(next)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Действия', exact: true })).toBeDisabled();
  await expect(nextPage).toHaveCount(0);
  await expect(search).toHaveValue('Масло');
  expect(scanned).toEqual([
    { page: 1, status: 'published', fromDate: '2026-11-01' },
    { page: 2, status: 'published', fromDate: '2026-11-01' },
  ]);

  await more.click();
  await expect(visibleRow(next)).toBeVisible();
  await expect(visibleRow(awaiting)).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(scanned.at(-1)).toEqual({ page: 3, status: 'published', fromDate: '2026-11-01' });

  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'false');
  await expect(visibleRow(published)).toBeVisible();
  await expect(visibleRow(awaiting)).toHaveCount(0);
  await expect(nextPage).toBeVisible();

  await search.fill(`${awaiting.gtin} ${onModeration.gtin}`);
  await page.getByRole('button', { name: 'Найти GTIN в НК', exact: true }).click();
  await expect(visibleRow(onModeration)).toBeVisible();
  const scansBeforeLookupFilter = scanned.length;
  await filter.click();
  await expect(visibleRow(awaiting)).toBeVisible();
  await expect(visibleRow(onModeration)).toHaveCount(0);
  await expect(more).toHaveCount(0);
  expect(scanned).toHaveLength(scansBeforeLookupFilter);
  expect(fixture.writes).toEqual([]);
});

test('CRPT bulk actions use the detailed status of every selected catalog card', async ({ page }) => {
  await mockCatalog(page);
  const activeStatuses = ['draft', 'moderation', 'notsigned', 'errors', 'published', 'archived'] as const;
  const items: CatalogProduct[] = activeStatuses.map((status, index) => ({
    goodId: index + 1,
    gtin: String(5000000000000 + index),
    name: `Тестовая карточка ${index + 1}`,
    brand: '',
    tnved,
    status: index < 4 ? 'draft' : status,
    detailedStatuses: status === 'notsigned' ? ['published', status] : [status],
    updatedAt: null,
    submissionId: `44444444-4444-4444-8444-44444444444${index}`,
  }));
  await page.route('**/catalog/products?*', route => route.fulfill({ json: {
    items, page: 1, pageSize: 50, total: items.length, hasNextPage: false,
  } }));
  await page.route('**/catalog/submissions/*/card', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    const item = items.find(entry => entry.submissionId === id)!;
    return route.fulfill({ json: {
      ...item, submissionId: id, isSigned: item.detailedStatuses.includes('published'),
      canEdit: true, canModerate: true, canSign: true, canOrderCodes: false,
      canIntroduce: false, draft: null, blockingOperation: null,
    } });
  });

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  const select = (item: CatalogProduct) => page.getByRole('checkbox', { name: `Выбрать ${item.gtin}`, exact: true });
  const moderate = page.getByRole('menuitem', { name: 'Отправить на модерацию', exact: true });
  const sign = page.getByRole('menuitem', { name: 'Подписать и опубликовать', exact: true });
  const openActions = () => page.getByRole('button', { name: /^Действия/ }).click();

  for (const [index, item] of items.entries()) {
    await select(item).check();
    await openActions();
    await expect(moderate).toHaveCount(index === 0 ? 1 : 0);
    await expect(sign).toHaveCount(index === 2 ? 1 : 0);
    await page.keyboard.press('Escape');
    await select(item).uncheck();
  }
  await select(items[0]).check();
  await select(items[1]).check();
  await openActions();
  await expect(moderate).toHaveCount(0);
  await page.keyboard.press('Escape');

  for (const [index, expectedStatus] of [[1, 'На модерации'], [2, 'Ожидает подписания']] as const) {
    const row = page.getByRole('row').filter({ hasText: items[index].gtin });
    await expect(row).toContainText(expectedStatus);
    await row.getByRole('button', { name: 'Открыть', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
    await expect(card.getByText(expectedStatus, { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Отправить черновик на модерацию', exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Подписать УКЭП и опубликовать', exact: true })).toHaveCount(index === 2 ? 1 : 0);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
});

test('CRPT moderates a draft from its row and publishes it only after explicit signing', async ({ page }) => {
  await mockCatalog(page);
  await page.clock.install();
  const goodId = 42;
  const createdAtUtc = '2026-11-17T12:00:00Z';
  const preparationId = '66666666-6666-4666-8666-666666666666';
  const certificateThumbprint = 'A'.repeat(40);
  const xml = '<product><good_id>42</good_id><name>Масло моторное</name></product>';
  const signingData = { preparationId, goodId, xml, payloadHash: 'synthetic-hash', certificateThumbprint };
  const requests: string[] = [];
  let status: 'draft' | 'moderation' | 'notsigned' | 'published' = 'draft';
  const product = () => ({
    submissionId, goodId, gtin, name: productName, brand: 'Тестовый бренд', tnved,
    status: status === 'published' ? 'published' : 'draft',
    detailedStatuses: [status], updatedAt: null,
  });

  await page.route('**/catalog/products?*', route => route.fulfill({ json: {
    items: [product()], page: 1, pageSize: 50, total: 1, hasNextPage: false,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/status`, route => route.fulfill({ json: {
    submissionId, submissionState: 'Accepted', status: null, feedId: null, errors: [],
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/card`, route => route.fulfill({ json: {
    ...product(), isSigned: status === 'published', canEdit: status === 'draft',
    canModerate: status === 'draft', canSign: status === 'notsigned',
    canOrderCodes: false, canIntroduce: false, draft: null, blockingOperation: null,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/moderation`, route => {
    requests.push('moderation');
    expect(route.request().method()).toBe('POST');
    const { requestId } = route.request().postDataJSON();
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    status = 'moderation';
    return route.fulfill({ json: {
      requestId, submissionId, goodId, operation: 'Moderate', state: 'Accepted',
      feedId: null, error: null, createdAtUtc, replayed: false,
    } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/signing-data?*`, route => {
    requests.push('signing-data');
    expect(route.request().method()).toBe('GET');
    const publicationAgreement = new URL(route.request().url()).searchParams.get('publicationAgreement') === 'true';
    expect(publicationAgreement).toBe(false);
    return route.fulfill({ json: { ...signingData, publicationAgreement } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/sign`, route => {
    requests.push('sign');
    expect(route.request().method()).toBe('POST');
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), preparationId, xml,
      payloadHash: signingData.payloadHash, certificateThumbprint,
      signature: 'synthetic-certificate-proof', publicationAgreement: false,
    });
    return route.fulfill({ json: {
      requestId: body.requestId, submissionId, goodId, operation: 'Sign',
      state: 'Accepted', feedId: null, error: null, createdAtUtc, replayed: false,
    } });
  });

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  const row = page.getByRole('row').filter({ hasText: gtin });
  const moderateFromRow = row.getByRole('button', { name: 'Отправить на модерацию', exact: true });
  const signFromRow = row.getByRole('button', { name: 'Подписать и опубликовать', exact: true });
  const card = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
  const moderate = card.getByRole('button', { name: 'Отправить черновик на модерацию', exact: true });
  const sign = card.getByRole('button', { name: 'Подписать УКЭП и опубликовать', exact: true });
  await expect(moderateFromRow).toBeVisible();
  await expect(signFromRow).toHaveCount(0);
  await moderateFromRow.click();
  await expect(moderate).toBeEnabled();
  expect(requests).toEqual([]);
  await moderate.click();
  await expect(card.getByText('На модерации', { exact: true })).toBeVisible();
  await expect(sign).toHaveCount(0);
  expect(requests).toEqual(['moderation']);
  await card.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(row).toContainText('На модерации');
  await expect(moderateFromRow).toHaveCount(0);
  await expect(signFromRow).toHaveCount(0);

  status = 'notsigned';
  await page.reload();
  await signFromRow.click();
  await expect(card.getByRole('heading', { name: 'Подписание карточки', exact: true })).toBeFocused();
  await expect(moderate).toHaveCount(0);
  await expect(sign).toBeDisabled();
  expect(requests).toEqual(['moderation']);
  await card.getByRole('checkbox', { name: /Подтверждаю подписание и публикацию/ }).check();
  await expect(sign).toBeEnabled();
  expect(requests).toEqual(['moderation']);
  await sign.click();
  const publication = card.getByText('НК подтвердил, что карточка подписана и опубликована.', { exact: true });
  await expect(card.getByText('НК принял подпись. Ожидаем подтверждения публикации.', { exact: true })).toBeVisible();
  await expect(card.getByText('Ожидает подписания', { exact: true })).toBeVisible();
  await expect(sign).toHaveCount(0);
  await expect(publication).toHaveCount(0);
  status = 'published';
  await page.clock.fastForward(15_001);
  await expect(publication).toBeVisible();
  await expect(card.getByText('Опубликована', { exact: true })).toBeVisible();
  expect(requests).toEqual(['moderation', 'signing-data', 'sign']);
  expect(await page.evaluate(() => (window as unknown as { certificateSignedMessages: string[] }).certificateSignedMessages))
    .toEqual([xml]);
});

test('CRPT sends a saved local draft to moderation in its creation feed', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const createdAtUtc = '2026-11-17T12:00:00Z';
  const feedId = 'moderation-feed';
  let sent = false;
  let resaved: CatalogCardRequest | undefined;
  const sends: Array<{ method: string; mode: string | null }> = [];
  const moderationRequests: string[] = [];

  await page.route(`**/catalog/submissions/${submissionId}/card`, route => route.fulfill({ json: {
    submissionId, goodId: 0, gtin, status: 'draft', detailedStatuses: ['draft'], isSigned: false,
    canEdit: true, canSign: false, canModerate: false, canOrderCodes: false,
    canIntroduce: false, draft: resaved ?? fixture.getDraft(), blockingOperation: null,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/status`, route => route.fulfill({ json: {
    submissionId, submissionState: sent ? 'Accepted' : 'Draft', status: sent ? 'Processing' : null,
    feedId: sent ? feedId : null, receivedAtUtc: null, updatedAtUtc: null, errors: [],
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/draft`, route => {
    resaved = route.request().postDataJSON();
    return route.fulfill({ json: {
      id: submissionId, gtin, state: 'Draft', feedId: null,
      sendToModeration: false, createdAtUtc, draftVersion: submissionId,
    } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/send?*`, route => {
    const request = route.request();
    sends.push({ method: request.method(), mode: new URL(request.url()).searchParams.get('sendToModeration') });
    sent = true;
    return route.fulfill({ json: {
      id: submissionId, gtin, state: 'Accepted', feedId, sendToModeration: true, createdAtUtc,
    } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/moderation`, route => {
    moderationRequests.push(route.request().method());
    return route.fulfill({ status: 409, json: {} });
  });

  await page.goto(`/#/crpt?declarationId=${declarationId}`);
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  const groupPicker = editor.getByLabel('Товарная группа *', { exact: true });
  await groupPicker.fill('несуществующая группа');
  await expect(editor.getByText('Совпадений нет', { exact: true })).toBeVisible();
  await chooseClassification(groupPicker, 'масла');
  await expect(groupPicker).toHaveValue('Моторные масла');
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  const categoryPicker = editor.getByLabel('Категория НК *', { exact: true });
  await chooseClassification(categoryPicker, '100');
  await expect(categoryPicker).toHaveValue('Моторные масла · 100');
  await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();
  const card = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
  await card.getByRole('button', { name: 'Продолжить заполнение', exact: true }).click();
  await card.getByRole('button', { name: 'Далее', exact: true }).click();
  await card.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Создать черновик в НК', exact: true })).toBeVisible();
  expect(sends).toEqual([]);
  await card.getByRole('button', { name: 'Отправить на модерацию', exact: true }).click();
  await expect(card.getByRole('region', { name: 'Ответ заявки НК', exact: true })).toContainText(feedId);
  expect(sends).toEqual([{ method: 'POST', mode: 'true' }]);
  expect(moderationRequests).toEqual([]);
});

test('CRPT saves an incomplete card at every wizard step and restores it after reload', async ({ page }) => {
  test.setTimeout(75_000);
  const fixture = await mockCatalog(page);
  const catalogPath = `/api/firms/${firm.id}/crpt/sandbox/honest-sign/catalog`;
  const draftPath = `${catalogPath}/submissions/${submissionId}/draft`;
  const createdAtUtc = '2026-11-17T12:00:00Z';
  let draft: CatalogCardRequest | undefined;
  const saves: Array<{ method: string; path: string }> = [];
  const draftRow = () => ({
    id: submissionId, gtin: draft?.gtin ?? '', state: 'Draft', feedId: null,
    sendToModeration: false, createdAtUtc, draftVersion: submissionId,
  });

  await page.route(`**${catalogPath}/drafts`, async route => {
    draft = route.request().postDataJSON();
    saves.push({ method: route.request().method(), path: new URL(route.request().url()).pathname });
    await route.fulfill({ json: draftRow() });
  });
  await page.route(`**${draftPath}`, async route => {
    draft = route.request().postDataJSON();
    saves.push({ method: route.request().method(), path: new URL(route.request().url()).pathname });
    await route.fulfill({ json: draftRow() });
  });
  await page.route(`**${catalogPath}/submissions?*`, route => route.fulfill({
    json: { items: draft ? [draftRow()] : [], hasNextPage: false },
  }));
  await page.route(`**${catalogPath}/submissions/${submissionId}/card`, route => route.fulfill({
    json: {
      submissionId, goodId: 0, gtin: draft?.gtin ?? '', status: 'draft', detailedStatuses: ['draft'],
      isSigned: false, canEdit: true, canSign: false, canModerate: false, canOrderCodes: false,
      canIntroduce: false, draft, blockingOperation: null,
    },
  }));

  const save = async (editor: Locator, count: number) => {
    const saved = page.waitForResponse(response =>
      new URL(response.url()).pathname === (count === 1 ? `${catalogPath}/drafts` : draftPath) && response.ok(),
    );
    await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();
    await saved;
    expect(saves).toHaveLength(count);
  };
  const resume = async (step: string) => {
    await page.reload();
    await page.getByRole('button', { name: 'Черновики', exact: true }).click();
    const history = page.getByRole('region', { name: 'Черновики и отправки в НК', exact: true });
    await expect(history.getByText('Черновик', { exact: true })).toBeVisible();
    await history.getByRole('button', { name: 'Открыть карточку', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
    await editor.getByRole('button', { name: 'Продолжить заполнение', exact: true }).click();
    await expect(editor.locator('[aria-current="step"]')).toContainText(step);
    return editor;
  };

  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  await save(page.getByRole('dialog', { name: 'Новая карточка товара', exact: true }), 1);
  expect(draft?.editorState).toMatchObject({ version: 1, step: 0, values: { gtin: '', name: '' } });

  let editor = await resume('Основные данные');
  await editor.getByLabel('GTIN *', { exact: true }).fill('0051');
  await editor.getByLabel('Полное наименование товара *', { exact: true }).fill(productName);
  await save(editor, 2);
  expect(draft?.editorState).toMatchObject({ step: 0, values: { gtin: '0051', name: productName } });

  editor = await resume('Основные данные');
  await expect(editor.getByLabel('GTIN *', { exact: true })).toHaveValue('0051');
  await expect(editor.getByLabel('Полное наименование товара *', { exact: true })).toHaveValue(productName);
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.getByLabel('GTIN *', { exact: true }).fill(gtin);
  await editor.getByLabel('Товарный знак *', { exact: true }).fill('Тестовый бренд');
  await editor.locator('input[id$="-tnved"]').fill(tnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.getByLabel('Категория НК *', { exact: true }), '100');
  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(editor.locator('[aria-current="step"]')).toContainText('Характеристики');
  await editor.getByLabel('Группа ОКПД2', { exact: true }).fill(okpd2);
  await save(editor, 3);
  expect(draft?.editorState).toMatchObject({ step: 1, values: { attributes: { attr_3961: [{ value: okpd2 }] } } });

  editor = await resume('Характеристики');
  await expect(editor.getByLabel('Группа ОКПД2', { exact: true })).toHaveValue(okpd2);
  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(editor.locator('[aria-current="step"]')).toContainText('Фото и отправка');
  await editor.getByRole('button', { name: /Фотографии и медиа/ }).click();
  const photoLabel = 'Фотография: HTTPS-ссылка (необязательно)';
  const invalidPhotoLink = 'https://';
  await editor.getByLabel(photoLabel, { exact: true }).fill(invalidPhotoLink);
  await save(editor, 4);
  expect(draft?.editorState).toMatchObject({ step: 2, values: { photoUrl: invalidPhotoLink } });

  editor = await resume('Фото и отправка');
  const photo = editor.getByLabel(photoLabel, { exact: true });
  await expect(photo).toBeVisible();
  await expect(photo).toHaveValue(invalidPhotoLink);
  await editor.getByRole('button', { name: 'Создать черновик в НК', exact: true }).click();
  await expect(photo).toHaveAttribute('aria-invalid', 'true');
  expect(saves.map(({ method, path }) => ({ method, path }))).toEqual([
    { method: 'POST', path: `${catalogPath}/drafts` },
    { method: 'PUT', path: draftPath },
    { method: 'PUT', path: draftPath },
    { method: 'PUT', path: draftPath },
  ]);
  expect(fixture.writes).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT sends corrected provider errors for moderation through an updated feed', async ({ page }) => {
  await mockCatalog(page, [{ ...okpd2Attribute, requirement: 'm' }]);
  const record = { goodId: 42, gtin, name: productName, brand: 'Бренд', tnved,
    status: 'draft', detailedStatuses: ['errors'], updatedAt: null, submissionId };
  const draft: CatalogCardRequest = {
    requestId: submissionId, categoryId: category.id, gtin, name: record.name, brand: record.brand,
    tnved, productGroupCode: 43, sendToModeration: false, attributes: [], photoUrl: null,
  };
  const createdAtUtc = '2026-11-17T12:00:00Z';
  let saved: CatalogCardRequest | undefined;
  const sends: Array<{ method: string; moderation: string | null }> = [];
  const rejected = { id: submissionId, gtin, state: 'Rejected', feedId: '123', createdAtUtc };
  await page.route('**/catalog/products?*', route => route.fulfill({ json: {
    items: [record], page: 1, pageSize: 50, total: 1, hasNextPage: false,
  } }));
  await page.route('**/catalog/submissions?*', route => route.fulfill({ json: {
    items: [rejected], hasNextPage: false,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/status`, route => route.fulfill({ json: {
    submissionId, submissionState: sends.length ? 'Accepted' : 'Rejected',
    feedId: sends.length ? '456' : '123', status: sends.length ? 'Processing' : 'Rejected', errors: [],
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/card`, route => route.fulfill({ json: {
    ...record, isSigned: false, canEdit: true, canModerate: false, canSign: false,
    canResubmitForModeration: true, canOrderCodes: false, canIntroduce: false, draft, blockingOperation: null,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/draft`, route => {
    saved = route.request().postDataJSON();
    return route.fulfill({ json: {
      id: submissionId, gtin, state: 'Draft', feedId: null,
      sendToModeration: false, createdAtUtc, draftVersion: submissionId,
    } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/send?*`, route => {
    const request = route.request();
    sends.push({ method: request.method(), moderation: new URL(request.url()).searchParams.get('sendToModeration') });
    return route.fulfill({ json: {
      id: submissionId, gtin, state: 'Accepted', feedId: '456', sendToModeration: true, createdAtUtc,
    } });
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('row').filter({ hasText: gtin }).getByRole('button', { name: 'Открыть', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
  await expect(details.getByRole('button', { name: 'Редактировать карточку', exact: true })).toBeVisible();
  await details.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('tab', { name: 'Журнал операций' }).click();
  await page.getByRole('row').filter({ hasText: gtin }).getByRole('button', { name: 'Отправить повторно', exact: true }).click();
  await expect(details.getByRole('button', { name: 'Отправить черновик на модерацию', exact: true })).toHaveCount(0);
  const submit = details.getByRole('button', { name: 'Отправить исправления на модерацию', exact: true });
  await submit.click();
  await expect(details.getByText('Заполните обязательное поле.', { exact: true })).toBeVisible();
  expect(saved).toBeUndefined();
  await details.getByLabel('Группа ОКПД2 *', { exact: true }).fill(okpd2);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => saved).toMatchObject({ sendToModeration: false, attributes: [{ id: 3961, value: okpd2 }] });
  await expect.poll(() => sends).toEqual([{ method: 'POST', moderation: 'true' }]);
});

test('CRPT validates the card GTIN locally and queries the catalog only for a valid code', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const checks: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/catalog/gtins/check')) checks.push(request.url());
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  const field = editor.getByLabel('GTIN *', { exact: true });
  const check = editor.getByRole('button', { name: 'Проверить GTIN', exact: true });
  const send = editor.getByRole('button', { name: 'Создать черновик в НК', exact: true });
  await expect(editor.getByRole('button', { name: /Сгенерировать один код в НК|Показать ранее сгенерированные коды/ })).toHaveCount(0);
  await expect(editor.getByText(/генератора НК/)).toHaveCount(0);
  await field.focus();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('Введите GTIN.');
  await expect(editor.getByRole('alert').filter({ hasText: 'Введите GTIN.' })).toBeVisible();

  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.locator('#catalog-name').fill(productName);
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.locator('#catalog-tnved').fill(tnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.locator('#catalog-category'), String(category.id));
  await expect(editor.getByLabel('Группа ОКПД2', { exact: true })).toBeHidden();
  await expect(send).toHaveCount(0);
  await expect(check).toBeDisabled();

  for (const [value, message] of [
    [`A${gtin.slice(1)}`, 'GTIN должен содержать только цифры.'],
    ['123456789', 'GTIN должен содержать 8, 12, 13 или 14 цифр.'],
    [`${gtin}0`, 'GTIN должен содержать 8, 12, 13 или 14 цифр.'],
    [`${gtin.slice(0, -1)}2`, 'Неверная контрольная цифра GTIN.'],
  ]) {
    await field.fill(value);
    await expect(field).toHaveValue(value);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(message);
    await expect(editor.getByRole('alert').filter({ hasText: message })).toBeVisible();
    await editor.getByRole('button', { name: 'Далее', exact: true }).click();
    await expect(editor.locator('[aria-current="step"]')).toHaveText(/Основные данные/);
    await expect(check).toBeDisabled();
  }

  expect(checks).toEqual([]);
  await field.fill(gtin);
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(field).toHaveAccessibleDescription('Формат и контрольная цифра GTIN верны.');
  await expect(check).toBeEnabled();
  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(editor.getByLabel('Группа ОКПД2', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(send).toBeEnabled();
  for (let i = 0; i < 2; i++) await editor.getByRole('button', { name: 'Назад', exact: true }).click();

  const mode = editor.getByLabel('Способ идентификации товара', { exact: true });
  const generatedField = editor.getByLabel('GTIN', { exact: true });
  for (const generatedMode of ['technical', 'industrial']) {
    await mode.selectOption(generatedMode);
    await expect(generatedField).toHaveValue('');
    await expect(generatedField).toHaveAttribute('aria-invalid', 'false');
    await expect(check).toHaveCount(0);
  }

  expect(checks.map(url => new URL(url).searchParams.get('gtin'))).toEqual([gtin]);
  expect(fixture.writes).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT checks the actual card from the moderation rejection in the submission journal', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const feedId = '94027';
  const time = '2026-11-17T12:00:00Z';
  const cardName = 'Карточка масла в Национальном каталоге';
  const lookups: { method: string; input: string | null; submissionId: string | null }[] = [];
  let outcome: 'Found' | 'NotFound' | 'Forbidden' = 'Found';
  const feed: CatalogFeedStatus = {
    submissionId, feedId, status: 'Rejected', submissionState: 'Rejected',
    receivedAtUtc: time, updatedAtUtc: time, providerStatus: 'Rejected', providerStatusId: 0,
    errors: [
      { gtin, attributeId: 3961, code: '81', message: 'Не заполнено значение обязательного параметра Код ОКПД2 для кода товара [скрыто].' },
      { gtin, attributeId: null, code: '100500', message: 'Ошибка валидации GTIN. Validation error: [gtin => У компании нет активных GCP/GLN]' },
      { gtin, attributeId: null, code: '157', entryId: 0, source: 'error_details.items', message: 'Карточка товара [скрыто] находится на модерации и недоступна для редактирования. Воспользуйтесь методом feed-product для её поиска.' },
    ],
  };
  await page.route('**/catalog/submissions?*', route => route.fulfill({ json: {
    items: [{ id: submissionId, state: 'Rejected', gtin, feedId, createdAtUtc: time, latestFeedStatus: feed }],
    hasNextPage: false,
  } }));
  await page.route('**/catalog/gtins/check?*', route => {
    const request = route.request();
    const url = new URL(request.url());
    lookups.push({ method: request.method(), input: url.searchParams.get('gtin'), submissionId: url.searchParams.get('submissionId') });
    if (outcome === 'Forbidden') return route.fulfill({ status: 403, json: { detail: 'Technical provider message' } });
    return route.fulfill({ json: { gtin, state: outcome, cards: outcome === 'Found' ? [{ name: cardName, status: 'moderation' }] : [] } });
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('tab', { name: 'Журнал операций', exact: true }).click();
  const journalEntry = page.getByRole('row').filter({ hasText: gtin });
  await expect(journalEntry.getByText('Укажите код ОКПД2 в карточке товара.', { exact: true })).toBeVisible();
  await expect(journalEntry.getByText(/активных GCP\/GLN.*Членство в ГС1 РУС.*GTIN/)).toBeVisible();
  await expect(journalEntry.getByText(/карточка уже была на модерации/)).toBeVisible();
  await expect(journalEntry.getByText(/feed-product|status_id|error_details|\[скрыто\]/)).toHaveCount(0);
  const check = journalEntry.getByRole('button', { name: 'Проверить карточку в НК', exact: true });
  await expect(check).toBeVisible();
  expect(lookups).toEqual([]);
  await check.click();
  await expect(journalEntry.getByRole('status').filter({ hasText: cardName })).toContainText('На модерации');
  expect(lookups).toEqual([{ method: 'GET', input: gtin, submissionId }]);

  outcome = 'NotFound';
  await check.click();
  await expect(journalEntry.getByText('Карточка с этим GTIN не найдена среди доступных в Национальном каталоге.', { exact: true })).toBeVisible();
  outcome = 'Forbidden';
  await check.click();
  await expect(journalEntry.getByRole('alert')).toHaveText('Национальный каталог ограничил доступ к карточке для этой учётной записи.');
  await expect(journalEntry.getByText(/Technical provider message/)).toHaveCount(0);
  expect(lookups).toHaveLength(3);
  expect(fixture.writes).toEqual([]);
});

test('CRPT automatically flags a registered GTIN in a new card and clears it after correction', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const newGtin = '4006381333931';
  const checks: string[] = [];
  await page.route('**/catalog/gtins/check?*', route => {
    const input = new URL(route.request().url()).searchParams.get('gtin') ?? '';
    checks.push(input);
    const exists = input === gtin;
    return route.fulfill({ json: {
      gtin: input.padStart(14, '0'), state: exists ? 'Found' : 'NotFound',
      cards: exists ? [{ name: 'Существующая карточка', status: 'moderation' }] : [],
    } });
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  const field = editor.getByLabel('GTIN *', { exact: true });
  const send = editor.getByRole('button', { name: 'Создать черновик в НК', exact: true });
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.locator('#catalog-name').fill(productName);
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.locator('#catalog-tnved').fill(tnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.locator('#catalog-category'), String(category.id));

  await field.fill(gtin);
  await expect(field).toHaveAccessibleDescription(/GTIN уже зарегистрирован в Национальном каталоге/);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(editor.getByRole('status').filter({ hasText: 'Существующая карточка' })).toContainText('На модерации');
  for (let i = 0; i < 2; i++) await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(send).toBeDisabled();
  expect(checks).toEqual([gtin]);
  for (let i = 0; i < 2; i++) await editor.getByRole('button', { name: 'Назад', exact: true }).click();

  await field.fill(newGtin);
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(editor.getByText('Существующая карточка', { exact: false })).toHaveCount(0);
  await expect(editor.getByText(/не найден среди доступных карточек/)).toBeVisible();
  for (let i = 0; i < 2; i++) await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(send).toBeEnabled();
  expect(checks).toEqual([gtin, newGtin]);
  expect(fixture.writes).toEqual([]);
});

test('CRPT explicitly checks GTIN and clears the previous result when the code changes', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const cardName = 'Масло из Национального каталога';
  const anotherGtin = '4006381333931';
  const providerMessages = [
    'Нет доступа к сведениям об этой карточке.',
    'Запрос по этому коду доступен владельцу карточки.\r\nПроверьте доступ к карточке.',
  ];
  const checks: { method: string; path: string; gtin: string | null }[] = [];
  await page.route('**/catalog/gtins/check?*', route => {
    const request = route.request();
    const url = new URL(request.url());
    const input = url.searchParams.get('gtin');
    checks.push({ method: request.method(), path: url.pathname, gtin: input });
    if (input === gtin) return route.fulfill({
      status: 400, contentType: 'application/problem+json', json: {
        title: 'Ошибка запроса', detail: 'Национальный каталог отклонил проверку кода.', status: 400,
        code: 'error.honest_sign_upstream_rejected', provider: 'national-catalog', operation: 'catalog.product',
        upstreamHttpStatus: 422, upstreamErrorCode: 'CHECK_REFUSED', correlationId: 'test-provider-gtin-check',
        details: { errors: [
          { message: providerMessages[0], code: 'ACCESS_DENIED', parameter: 'gtin', descriptionSource: 'upstream' },
          { message: providerMessages[1], code: 'NOT_OWNER', descriptionSource: 'upstream' },
        ] },
      },
    });
    return route.fulfill({ json: input === gtin.slice(1)
      ? { gtin, state: 'Found', cards: [{ name: cardName, status: 'published' }] }
      : { gtin: anotherGtin.padStart(14, '0'), state: 'NotFound', cards: [] },
    });
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  const gtinField = editor.getByLabel('GTIN *', { exact: true });
  const check = editor.getByRole('button', { name: 'Проверить GTIN', exact: true });
  await expect(check).toBeDisabled();
  await gtinField.fill(gtin.slice(1));
  await expect.poll(() => checks).toEqual([{
    method: 'GET', path: `/api/firms/${firm.id}/crpt/sandbox/honest-sign/catalog/gtins/check`, gtin: gtin.slice(1),
  }]);
  const found = editor.getByRole('status').filter({ hasText: cardName });
  await expect(found.getByRole('listitem').filter({ hasText: 'Опубликована' })).toBeVisible();
  await expect(gtinField).toHaveAccessibleDescription(/GTIN уже зарегистрирован в Национальном каталоге/);
  await check.click();
  await expect.poll(() => checks.map(request => request.gtin)).toEqual([gtin.slice(1), gtin.slice(1)]);
  await expect(check).toBeEnabled();

  await gtinField.fill(anotherGtin);
  await expect(found).toBeHidden();
  await expect(editor.getByText(
    `GTIN ${anotherGtin.padStart(14, '0')} не найден среди доступных карточек Национального каталога.`, { exact: true },
  )).toBeVisible();

  await gtinField.fill(gtin);
  const refusal = editor.getByRole('alert').filter({ hasText: 'Не удалось проверить GTIN в Национальном каталоге.' });
  await expect(refusal).toHaveText('Не удалось проверить GTIN в Национальном каталоге. Повторите проверку позже.');
  await expect(editor.getByText(/CHECK_REFUSED|ACCESS_DENIED|HTTP 422|test-provider-gtin-check/)).toHaveCount(0);
  expect(checks.map(request => request.gtin)).toEqual([gtin.slice(1), gtin.slice(1), anotherGtin, gtin]);
  expect(fixture.writes).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT picks TN VED and finds OKPD2 without DaData when the category has an empty preset', async ({ page }) => {
  const fixture = await mockCatalog(page, [{ ...okpd2Attribute, presetOnly: true }], '', {
    category, tnved, okpd2Configured: false,
  });

  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.getByLabel('GTIN *', { exact: true }).fill(gtin);
  await editor.locator('#catalog-name').fill(productName);
  await editor.locator('#catalog-brand').fill('Тестовый бренд');

  const openTnved = editor.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true });
  const tnvedPicker = page.getByRole('dialog', { name: 'Подбор кода ТН ВЭД', exact: true });
  await openTnved.click();
  const tnvedSearch = tnvedPicker.getByRole('textbox', { name: 'Код или название товара', exact: true });
  await tnvedSearch.click();
  await tnvedSearch.press('Escape');
  await expect(tnvedPicker).toBeHidden();
  await expect(editor).toBeVisible();
  await openTnved.click();
  await tnvedSearch.fill('Масла');
  await tnvedPicker.getByRole('button', { name: /Масла моторные/ }).click();
  await tnvedPicker.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(editor.locator('#catalog-tnved')).toHaveValue(tnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.locator('#catalog-category'), '100');

  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await editor.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const okpd2Picker = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  await expect(okpd2Picker).toBeVisible();
  const query = okpd2Picker.getByRole('textbox', { name: 'Код или название продукции' });
  await expect(query).toHaveValue(productName);
  await query.fill('масла нефтяные смазочные');
  await okpd2Picker.getByRole('button', { name: /Масла нефтяные смазочные/ }).click();
  expect(fixture.okpd2Queries).toEqual([]);
  await okpd2Picker.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(okpd2Picker).toBeHidden();
  const code = editor.getByLabel('Группа ОКПД2', { exact: true });
  await expect(code).toHaveValue(okpd2);
  await expect(editor.locator('#catalog-tnved')).toHaveValue(tnved);
  const attributeGroup = editor.getByRole('button', { name: /Нормативно-сопроводительная документация/ });
  await attributeGroup.click();
  await expect(code).toBeHidden();
  await attributeGroup.click();
  await expect(code).toHaveValue(okpd2);
  await attributeGroup.click();
  await expect(code).toBeHidden();

  await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();
  await expect.poll(fixture.getDraft).toMatchObject({
    categoryId: 100, gtin, tnved, name: productName, brand: 'Тестовый бренд', sendToModeration: false,
    editorState: { values: { attributes: { attr_3961: [{ value: okpd2 }] } } },
  });
  await expect(editor).toBeHidden();
  expect(fixture.writes).toEqual([`/api/firms/${firm.id}/crpt/sandbox/honest-sign/catalog/drafts`]);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT imports declaration OKPD2 into the matching full-code attribute and retains a manual correction', async ({ page }) => {
  const declarationOkpd2 = '19.20.29.119';
  const group = { ...okpd2Attribute, presetOnly: true, options: [{ value: '19.20.21', label: 'Топливо' }] };
  const fullCode = { ...okpd2Attribute, id: 13936, name: 'Код ОКПД2 (опционально)' };
  const fixture = await mockCatalog(page, [group, fullCode], declarationOkpd2);
  await page.goto(`/#/crpt?declarationId=${declarationId}`);
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await expect(editor.locator('#catalog-tnved')).toHaveValue(tnved);
  await expect(editor.locator('#catalog-name')).toHaveValue(productName);
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.locator('#catalog-category'), '100');

  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  const code = editor.getByLabel('Код ОКПД2 (опционально)', { exact: true });
  await expect(code).toHaveValue(declarationOkpd2);
  const preset = editor.getByLabel('Группа ОКПД2', { exact: true });
  await expect(preset).toHaveValue('');
  const correctedCode = '19.20.29.121';
  await code.fill(correctedCode);
  await expect(code).toHaveValue(correctedCode);
  await preset.fill('19.20.21');
  await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();

  await expect.poll(fixture.getDraft).toMatchObject({
    tnved, gtin, name: productName, categoryId: 100,
    editorState: { values: { attributes: { attr_3961: [{ value: '19.20.21' }], attr_13936: [{ value: correctedCode }] } } },
  });
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT new set and resumed draft never offer packaging or require its level', async ({ page }) => {
  test.setTimeout(75_000);
  const printed = { ...category, id: 31182, name: 'Печатные схемы', productGroupCodes: [28] };
  const fields = [
    { ...okpd2Attribute, id: 2478, name: 'Наименование', groupName: 'Потребительская упаковка' },
    { ...okpd2Attribute, id: 16271, name: 'Состав набора', groupName: 'Потребительская упаковка' },
    { ...okpd2Attribute, id: 2716, name: 'Уровень упаковки', groupName: 'Упаковка' },
  ];
  const fixture = await mockCatalog(page, fields, '', { category: printed, tnved: '8534001100', okpd2Configured: false });
  const clean = async (dialog: Locator) => {
    await expect(dialog).not.toContainText(/упаков|потребительск.*единиц/i);
    await expect(dialog.locator('[name="baseLevel"], [name="baseMultiplier"], [name^="identifiers."], [id$="-scope"]')).toHaveCount(0);
  };
  await page.goto('/#/crpt?service=catalog&environment=sandbox');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await editor.locator('#catalog-composition').selectOption('set');
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '28');
  await editor.locator('#catalog-tnved').fill('8534001100');
  await editor.locator('#catalog-gtin').fill(gtin);
  await editor.locator('#catalog-name').fill('Набор плат');
  await editor.locator('#catalog-brand').fill('Марка');
  await clean(editor);
  const next = editor.getByRole('button', { name: 'Далее', exact: true });
  await next.click();
  await editor.getByRole('textbox', { name: 'Состав набора', exact: true }).fill('Платы');
  const add = editor.getByRole('button', { name: 'Добавить товар в набор' });
  await add.click();
  const components = editor.getByLabel('Код товара, входящий в набор (GTIN)');
  await components.first().fill(gtin);
  await next.click();
  await expect(editor.getByText(/должен отличаться от GTIN самого набора/)).toBeVisible();
  await clean(editor);
  await components.first().fill('0660177542217');
  await add.click();
  await components.nth(1).fill('00660177542217');
  await next.click();
  await expect(editor.getByText(/Этот товар уже есть в наборе/)).toBeVisible();
  await clean(editor);
  await editor.getByRole('button', { name: 'Удалить товар 2 из набора' }).click();
  await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();
  await expect.poll(fixture.getDraft).toMatchObject({ editorState: { step: 1, values: { composition: 'set' } } });
  const draft = fixture.getDraft()!;
  const values = draft.editorState!.values;
  expect(values).not.toHaveProperty('baseLevel');
  expect(values).not.toHaveProperty('identifiers');
  // Simulate reopening an older draft that still contained item packaging.
  Object.assign(values, { baseLevel: 'box', identifiers: [{ gtin: '00660177542217', level: 'box', unit: 'шт', multiplier: '6', packageGenerateOrder: '' }] });
  await page.route('**/catalog/submissions?*', route => route.fulfill({ json: { items: [
    { id: submissionId, gtin, state: 'Draft', feedId: null, sendToModeration: false, createdAtUtc: '2026-11-17T12:00:00Z', draftVersion: submissionId },
  ], hasNextPage: false } }));
  await page.route('**/catalog/submissions/*/card', route => route.fulfill({ json: {
    submissionId, goodId: 0, gtin, status: 'draft', detailedStatuses: ['draft'], isSigned: false, canEdit: true,
    canSign: false, canModerate: false, canOrderCodes: false, canIntroduce: false, draft, blockingOperation: null,
  } }));
  await page.reload();
  await page.getByRole('button', { name: 'Черновики', exact: true }).click();
  await page.getByRole('region', { name: 'Черновики и отправки в НК' }).getByRole('button', { name: 'Открыть карточку', exact: true }).click();
  const resumed = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
  await resumed.getByRole('button', { name: 'Продолжить заполнение', exact: true }).click();
  await expect(resumed.getByLabel('Код товара, входящий в набор (GTIN)')).toHaveValue('0660177542217');
  await clean(resumed);
  await resumed.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(resumed.getByText('0660177542217 × 1')).toBeVisible();
  await clean(resumed);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT creates a printed circuit set without category, OKPD2 or packaging, including zero quantity', async ({ page }) => {
  const printed = { ...category, id: 31182, name: 'Печатные схемы', productGroupCodes: [28] };
  const composition = { ...okpd2Attribute, id: 16271, name: 'Состав набора', groupName: 'Состав' };
  const fixture = await mockCatalog(page, [okpd2Attribute, composition], '26.11.40.130', {
    category: printed, tnved: '8534001100', okpd2Configured: false,
  });
  const lookups: URL[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.includes('/catalog/categories')) lookups.push(url);
  });
  await page.goto(`/#/crpt?declarationId=${declarationId}`);
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '28');
  await editor.locator('#catalog-composition').selectOption('set');
  await editor.locator('#catalog-name').fill('Набор печатных плат');
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await expect(editor.locator('#catalog-category')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Подобрать категории' })).toHaveCount(0);
  await editor.locator('#catalog-tnved').press('Enter');
  const next = editor.getByRole('button', { name: 'Далее', exact: true });
  await next.click();
  await expect(editor.getByText(/уровень упаковки|добавить упаковку|ОКПД2/i)).toHaveCount(0);
  await editor.getByRole('textbox', { name: 'Состав набора', exact: true }).fill('Платы');
  await editor.getByRole('button', { name: 'Добавить товар в набор' }).click();
  await editor.getByLabel('Код товара, входящий в набор (GTIN)').fill('0660177542217');
  await editor.getByLabel('Количество в наборе', { exact: true }).fill('0');
  await expect(editor.getByText('Количество маркированных товаров в наборе · 1')).toBeVisible();
  await next.click();
  await expect(editor.getByText('0660177542217 × 0')).toBeVisible();
  await editor.getByRole('button', { name: 'Создать черновик в НК', exact: true }).click();
  await expect.poll(fixture.getDraft).toMatchObject({
    categoryId: 0, productGroupCode: 28, isSet: true, tnved: '8534001100', identifiers: [],
    attributes: [{ id: 16271, value: 'Платы' }], setGtins: [{ gtin: '00660177542217', quantity: 0 }],
  });
  expect(lookups.filter(url => url.searchParams.has('tnved'))).toHaveLength(0);
  expect(lookups.some(url => url.pathname.endsWith('/0/attributes') && url.searchParams.get('isSet') === 'true')).toBe(true);
  expect(fixture.pageErrors).toEqual([]);
});

for (const hasField of [true, false]) {
  test(`CRPT printed circuits 31182 use industrial identification and handle ${hasField ? 'local OKPD2 choices' : 'missing OKPD2 metadata'}`, async ({ page }) => {
    const printed = { ...category, id: 31182, name: 'Печатные схемы', productGroupCodes: [28] };
    const code = {
      ...okpd2Attribute, id: 13936, name: 'Код ОКПД2', requirement: 'm' as const, presetOnly: true,
      optionsFromClassifier: true, options: [
        { value: '26.11.40.130', label: 'Платы печатные' },
        { value: 'mounted-boards', label: '26.12.10.000 — Платы печатные смонтированные' },
      ],
    };
    const fixture = await mockCatalog(page, hasField ? [code] : [], '', {
      category: printed, tnved: '8534001100', okpd2Configured: false,
    });
    const gtinRequests: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/catalog/gtins/')) gtinRequests.push(request.url());
    });
    await page.goto('/#/crpt?service=catalog');
    await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
    await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '28');
    await expect(editor.getByText(/код с префиксом 004 без регистрации/)).toBeVisible();
    await editor.getByLabel('Способ идентификации товара', { exact: true }).selectOption('industrial');
    await expect(editor.getByLabel('GTIN', { exact: true })).toHaveValue('');
    await editor.locator('#catalog-name').fill('Печатная схема');
    await editor.locator('#catalog-brand').fill('Тестовый бренд');
    await editor.locator('#catalog-tnved').fill('8534001100');
    await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
    await chooseClassification(editor.locator('#catalog-category'), '31182');
    await editor.getByRole('button', { name: 'Далее', exact: true }).click();
    if (hasField) {
      const field = editor.getByLabel('Код ОКПД2 *', { exact: true });
      await expect(field).toHaveValue('');
      await field.fill('26.12.10.000');
    } else {
      await expect(editor.getByText(/НК не предусмотрел поле ОКПД2/)).toBeVisible();
      await editor.getByRole('button', { name: 'Подобрать код ОКПД2' }).click();
      const picker = page.getByRole('dialog', { name: 'Подбор кода ОКПД2' });
      await picker.getByRole('textbox', { name: 'Код или название продукции' }).fill('26.12.10.000');
      await expect(picker.getByRole('button', { name: /26\.12\.10\.000.*Платы печатные смонтированные/ })).toBeVisible();
      await expect(picker.getByRole('button', { name: 'Подставить код' })).toHaveCount(0);
      await picker.getByRole('button', { name: 'Закрыть', exact: true }).click();
    }
    await editor.getByRole('button', { name: 'Далее', exact: true }).click();
    await editor.getByRole('button', { name: 'Создать черновик в НК', exact: true }).click();
    await expect.poll(fixture.getDraft).toMatchObject({
      categoryId: 31182, productGroupCode: 28, gtin: '', isSim: true,
      attributes: hasField ? [{ id: 13936, value: 'mounted-boards' }] : [],
    });
    expect(gtinRequests).toEqual([]);
    expect(fixture.okpd2Queries).toEqual([]);
    expect(fixture.pageErrors).toEqual([]);
  });
}

test('CRPT lists required toy OKPD2 codes and saves the selected code without DaData', async ({ page }) => {
  const toyTnved = '9503002100';
  const toyCategory = { ...category, id: 270, name: 'Куклы', productGroupCodes: [27] };
  const toyOkpd2 = {
    ...okpd2Attribute, id: 13936, name: 'Код ОКПД2', requirement: 'm' as const, presetOnly: true,
    optionsFromClassifier: true,
    options: [
      { value: '32.40.11.111', label: 'Куклы пластмассовые без механизмов' },
      { value: '32.40.11.115', label: 'Фигурки людей пластмассовые без механизмов' },
    ],
  };
  const fixture = await mockCatalog(page, [toyOkpd2], '', {
    category: toyCategory, tnved: toyTnved, okpd2Configured: false,
  });
  await page.goto('/#/crpt?service=catalog');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '27');
  await editor.getByLabel('GTIN *', { exact: true }).fill(gtin);
  await editor.locator('#catalog-name').fill('Кукла пластмассовая');
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.locator('#catalog-tnved').fill(toyTnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  const attributesRequest = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname.endsWith(`/categories/${toyCategory.id}/attributes`) && url.searchParams.get('productGroupCode') === '27';
  });
  await chooseClassification(editor.locator('#catalog-category'), String(toyCategory.id));
  await attributesRequest;

  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  const codes = editor.getByLabel('Код ОКПД2 *', { exact: true });
  await expect(codes).toHaveValue('');
  await expect(editor.getByText('Варианты из классификатора ОКПД2. НК проверит код при отправке.')).toBeVisible();
  await editor.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  await picker.getByRole('textbox', { name: 'Код или название продукции', exact: true }).fill('фигурки людей');
  await expect(picker.getByRole('button', { name: /32\.40\.11\.111/ })).toHaveCount(0);
  await picker.getByRole('button', { name: /32\.40\.11\.115.*Фигурки людей пластмассовые без механизмов/ }).click();
  await picker.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(codes).toHaveValue('32.40.11.115');
  await editor.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();

  await expect.poll(fixture.getDraft).toMatchObject({
    productGroupCode: 27, categoryId: 270, tnved: toyTnved,
    editorState: { values: { attributes: { attr_13936: [{ value: '32.40.11.115' }] } } },
  });
  expect(fixture.okpd2Queries).toEqual([]);
  expect(fixture.pageErrors).toEqual([]);
});

test('CRPT shows the validation result after a temporary outage and keeps it in the journal after a retry', async ({ page }) => {
  test.setTimeout(60_000);
  const fixture = await mockCatalog(page);
  await page.clock.install();

  const feedId = 'nc-feed-123';
  const retryFeedId = 'nc-feed-456';
  const correctedGtin = '00012345600012';
  const correctedName = 'Масло моторное 5W-30, 1 л';
  const unknownSubmission = {
    id: '99999999-9999-4999-8999-999999999999', gtin: '04006381333931',
    state: 'Unknown', feedId: null, sendToModeration: false,
    createdAtUtc: '2026-11-17T12:00:00Z',
  };
  const receiptRow = {
    id: submissionId, gtin, state: 'Accepted', feedId, sendToModeration: false,
    createdAtUtc: '2026-11-17T12:00:00Z',
  };
  const validationMessage = 'Проверьте код ОКПД2 в характеристиках товара.';
  const duplicateMessage = 'Товар с таким GTIN уже есть в каталоге.';
  let sends = 0;
  let failedReads = 0;
  let providerResult: 'Processing' | 'Unavailable' | 'Moderated' = 'Processing';
  let correctedDraft: CatalogCardRequest | undefined;
  const rejectedStatus: CatalogFeedStatus = {
    submissionId, feedId, status: 'Moderated', submissionState: 'Rejected',
    receivedAtUtc: receiptRow.createdAtUtc, updatedAtUtc: receiptRow.createdAtUtc,
    errors: [
      { gtin, attributeId: 3961, code: 'invalid', message: validationMessage },
      { gtin, attributeId: null, code: 'duplicate', message: duplicateMessage },
    ],
  };
  await page.route(`**/catalog/submissions/${submissionId}/draft`, route => {
    correctedDraft = route.request().postDataJSON();
    return route.fulfill({ json: { ...receiptRow, gtin: correctedGtin, state: 'Draft', feedId: null, draftVersion: submissionId } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/send?*`, route => {
    sends++;
    return route.fulfill({ json: sends === 1 ? receiptRow : { ...receiptRow, gtin: correctedGtin, feedId: retryFeedId } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/status`, route => {
    if (sends > 1) return route.fulfill({ json: { ...rejectedStatus, feedId: retryFeedId, submissionState: 'Accepted', errors: [] } });
    if (providerResult === 'Unavailable') {
      failedReads++;
      return route.fulfill({ status: 503, json: { message: 'НК временно недоступен' } });
    }
    return route.fulfill({ json: providerResult === 'Moderated'
      ? rejectedStatus
      : { ...rejectedStatus, status: providerResult, submissionState: 'Accepted', errors: [] } });
  });
  await page.route(`**/catalog/submissions/${submissionId}/card`, route => route.fulfill({ json: {
    submissionId, goodId: sends > 1 ? 800 : 0, gtin: sends > 1 ? correctedGtin : gtin,
    status: sends > 1 ? 'draft' : 'errors', detailedStatuses: [],
    isSigned: false, canEdit: true, canSign: false, canModerate: false,
    canOrderCodes: false, canIntroduce: false, draft: correctedDraft ?? fixture.getDraft(), blockingOperation: null,
  } }));
  await page.route(`**/catalog/submissions/${submissionId}/attempts?*`, route => {
    const first = {
      ...receiptRow, id: 'first-attempt', requestId: 'first-request', operation: 'Create',
      state: providerResult === 'Moderated' ? 'Rejected' : 'Accepted',
      feedStatus: providerResult === 'Moderated' ? rejectedStatus : null,
    };
    const second = {
      ...receiptRow, id: 'second-attempt', gtin: correctedGtin, feedId: retryFeedId,
      requestId: 'second-request', operation: 'Create', feedStatus: null,
    };
    return route.fulfill({ json: { items: sends > 1 ? [second, first] : [first], hasNextPage: false } });
  });
  await page.route('**/catalog/submissions?*', route =>
    route.fulfill({ json: {
      items: [sends > 1
        ? { ...receiptRow, gtin: correctedGtin, feedId: retryFeedId }
        : {
          ...receiptRow,
          state: providerResult === 'Moderated' ? 'Rejected' : receiptRow.state,
          latestFeedStatus: providerResult === 'Moderated' ? rejectedStatus : null,
        }, unknownSubmission],
      hasNextPage: false,
    } }),
  );

  await page.goto(`/#/crpt?declarationId=${declarationId}`);
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новая карточка товара', exact: true });
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.locator('#catalog-brand').fill('Тестовый бренд');
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.locator('#catalog-category'), '100');
  for (let i = 0; i < 2; i++) await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await editor.getByRole('button', { name: 'Создать черновик в НК', exact: true }).click();

  const details = page.getByRole('dialog', { name: 'Карточка товара', exact: true });
  const receipt = details.getByRole('region', { name: 'Ответ заявки НК', exact: true });
  const receiptId = receipt.getByText(`ID заявки НК: ${feedId}`, { exact: false });
  await expect(receiptId).toBeVisible();
  await expect(receipt.getByText('Ожидает обработки', { exact: false })).toBeVisible();

  providerResult = 'Unavailable';
  await page.clock.fastForward(15_000);
  await expect.poll(() => failedReads).toBeGreaterThan(0);
  await expect(receipt.getByText(/последний полученный результат/)).toBeVisible();
  await expect(receiptId).toBeVisible();

  providerResult = 'Moderated';
  await page.clock.fastForward(15_000);
  await expect(receipt.getByText('Заявка отклонена', { exact: true })).toBeVisible();
  await expect(receipt.getByText('Причины отказа', { exact: true })).toBeVisible();
  await expect(receipt.getByText(validationMessage, { exact: false })).toBeVisible();
  await expect(receipt.getByText(duplicateMessage, { exact: false })).toBeVisible();

  await page.reload();
  await page.getByRole('link', { name: 'История событий', exact: true }).click();
  await page.getByRole('tab', { name: 'Карточки товаров', exact: true }).click();
  const journal = page.getByRole('region', { name: 'Черновики и отправки в НК', exact: true });
  const journalEntry = journal.getByRole('row').filter({ hasText: gtin });
  const unknownEntry = journal.getByRole('row').filter({ hasText: unknownSubmission.gtin });
  await expect(unknownEntry).toContainText('Исход неизвестен');
  await expect(unknownEntry.getByRole('button', { name: 'Отправить повторно', exact: true })).toHaveCount(0);
  await expect(journalEntry.getByText('Запрос отклонён НК')).toBeVisible();
  await expect(journalEntry.getByText('Причины отказа', { exact: true })).toBeVisible();
  await expect(journalEntry.getByText(validationMessage, { exact: true })).toBeVisible();
  await expect(journalEntry.getByText(duplicateMessage, { exact: true })).toBeVisible();
  await journalEntry.getByRole('button', { name: 'Отправить повторно', exact: true }).click();

  const receiptRegion = page.getByRole('region', { name: 'Ответ заявки НК', exact: true });
  const retryEditor = page.getByRole('dialog').filter({ has: receiptRegion });
  const retryReceipt = retryEditor.getByRole('region', { name: 'Ответ заявки НК', exact: true });
  const gtinField = retryEditor.getByLabel('GTIN *', { exact: true });
  const nameField = retryEditor.getByLabel('Полное наименование товара *', { exact: true });
  await expect(retryReceipt.getByText(validationMessage, { exact: false })).toBeVisible();
  await expect(gtinField).toHaveValue(gtin);
  await expect(nameField).toHaveValue(productName);
  await expect(retryEditor.getByLabel('Товарная группа *', { exact: true })).toBeEnabled();
  await expect(retryEditor.getByLabel('Категория НК *', { exact: true })).toBeEnabled();
  await expect(retryEditor.getByLabel('Товарный знак *', { exact: true })).toBeEditable();
  expect(correctedDraft).toBeUndefined();
  expect(sends).toBe(1);

  await gtinField.fill(correctedGtin);
  await nameField.fill(correctedName);
  await retryEditor.getByLabel('Группа ОКПД2', { exact: true }).fill(okpd2);
  await retryEditor.getByRole('button', { name: 'История отправок', exact: true }).click();
  const discardForHistory = page.getByRole('dialog', { name: 'Закрыть подготовленные данные?' });
  await discardForHistory.getByRole('button', { name: 'Продолжить работу' }).click();
  await expect(nameField).toHaveValue(correctedName);
  await retryEditor.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Продолжить заполнение', exact: true }).click({ timeout: 5000 });
  await expect(nameField).toHaveValue(correctedName);
  await retryEditor.getByRole('button', { name: 'Отправить в НК повторно', exact: true }).click();
  await expect.poll(() => correctedDraft).toMatchObject({
    gtin: correctedGtin, name: correctedName, attributes: [{ id: okpd2Attribute.id, value: okpd2 }],
  });
  await expect(retryReceipt.getByText(`ID заявки НК: ${retryFeedId}`, { exact: false })).toBeVisible();
  expect(sends).toBe(2);

  await page.reload();
  await page.getByRole('link', { name: 'Национальный каталог', exact: true }).click();
  await page.getByRole('tab', { name: 'Журнал операций' }).click();
  await page.getByRole('row').filter({ hasText: correctedGtin }).getByRole('button', { name: 'Открыть карточку' }).click();
  await expect(details.getByRole('region', { name: 'История попыток отправки' })).toHaveCount(0);
  await details.getByRole('button', { name: 'История отправок', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`view=journal&catalogSubmissionId=${submissionId}`));
  await expect(details).toBeHidden();
  await page.reload();
  const history = page.getByRole('region', { name: 'История попыток отправки' });
  await expect(history.getByText(correctedGtin, { exact: true })).toBeVisible();
  await history.locator('summary').filter({ hasText: gtin }).click();
  await expect(history.getByText('first-request')).toBeVisible();
  await expect(history.getByText('Moderated', { exact: true })).toHaveCount(0);
  await expect(history.getByText(validationMessage, { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'К истории событий', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'История событий', exact: true })).toBeVisible();
  expect(fixture.pageErrors).toEqual([]);
});
