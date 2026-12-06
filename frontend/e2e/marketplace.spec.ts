import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';

const firmId = '11111111-1111-4111-8111-111111111111';
const requestId = '33333333-3333-4333-8333-333333333333';
const number = 'ЕАЭС N RU Д-RU.РА01.В.10085/26';

async function fixtures(page: Page, role = 'Admin', accessMode = 'SyncOnly', connected = false) {
  const firm = { id: firmId, name: 'Моя компания', inn: '', role };
  const auth = { accessToken: 'fixture-token', expiresAt: '2099-01-01T00:00:00Z', user: { id: requestId, userName: 'test', displayName: 'Виктор', email: '', firms: [firm] } };
  let configured = connected || role === 'Viewer'; let mode = accessMode; let revision = configured ? 'rev-1' : null;
  const writes: Record<string, unknown>[] = []; const queries: Record<string, unknown>[] = []; const batches: Record<string, unknown>[] = [];
  await page.route('**/api/**', async route => {
    const req = route.request(); const path = new URL(req.url()).pathname.replace(/\/$/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path.includes('/auth/')) return json(auth);
    if (path.endsWith('/integrations/dadata')) return json({ enabled: true, isConfigured: false, hasPersonalKey: false, source: 'None', verifiedAt: null });
    if (path.endsWith('/marking/connections')) return json({ profile: 'Sandbox', chz: null, dmKod: [] });
    if (path.endsWith('/marking/settings')) return json({ profile: 'Sandbox', omsId: '', connectionId: '', participantInn: '' });
    if (path.endsWith('/integrations')) return json([{ id: 'registry', name: 'Реестры Росаккредитации', status: configured ? 'Configured' : 'NotConfigured', description: 'Проверка реестров' }]);
    if (path.endsWith('/marketplace/settings')) {
      if (req.method() === 'PUT') { const body = req.postDataJSON(); writes.push(body); configured = true; revision = 'rev-1'; mode = body.accessMode; }
      if (req.method() === 'DELETE') { configured = false; revision = null; return route.fulfill({ status: 204 }); }
      return json({ enabled: true, isConfigured: configured, environment: 'Development', accessMode: mode, revision, updatedAtUtc: configured ? '2026-11-11T10:00:00Z' : null });
    }
    if (/\/sync\/(rds|rss|reaeu)\/get$/.test(path)) {
      queries.push({ ...req.postDataJSON(), section: path.split('/').at(-2) });
      return json({ section: path.split('/').at(-2), checkedAtUtc: '2026-11-11T10:00:00Z', statusLabel: 'Прекращён', statusInRussiaLabel: null, registryUrl: 'https://pub.fsa.gov.ru/rds/declaration/view/17319408', document: { id: 17319408, numberDoc: number, regDate: '', endDate: null, products: null, techRegs: null, manufacturerName: 'Тестовый изготовитель', manufacturerAddress: null, updated: null } });
    }
    if (path.endsWith('/async/rds/find-doc') || path.endsWith('/async/rds/check-status')) { batches.push(req.postDataJSON()); return json({ requestId }); }
    if (path.endsWith('/async/history')) return json({ items: batches.length ? [{ requestId, section: 'rds', kind: 'find-doc', createdAtUtc: '2026-11-11T10:00:00Z', usesCurrentConnection: true }] : [], total: batches.length ? 1 : 0, page: 1, pageSize: 10 });
    if (path.endsWith('/sync/export/manifest')) return json({ rssFull: { sizeBytes: 100, recordCount: 1, sha256: 'test' }, rdsFull: { sizeBytes: 100, recordCount: 1, sha256: 'test' }, reaeuFull: { sizeBytes: 100, recordCount: 1, sha256: 'test' }, deltasSinceFull: ['rss', 'rds', 'reaeu'].map(section => ({ section, coversDate: '2026-11-11', sizeBytes: 100, recordCount: 1 })), updatedAt: '2026-11-11T10:00:00Z' });
    if (/\/sync\/export\/.+\.jsonl\.gz$/.test(path) || /\/async\/(result|errors)\//.test(path)) return route.fulfill({ contentType: 'application/gzip', body: gzipSync('{"id":42}\n') });
    if (path.endsWith('/async/requests')) return json(batches.length ? [{ requestId, section: 'RDS', kind: 'find-doc', createdAtUtc: '2026-11-11T10:00:00Z' }] : []);
    if (path.endsWith(`/async/status/${requestId}`)) return json({ requestId, status: 'SUCCESS', resultAvailable: true, errorsAvailable: true, errorMessage: null });
    return json({});
  });
  return { writes, queries, batches };
}

const lookupNumber = 'RU Д-RU.РА01.В.10085/26';
const registered = '2020-01-01';

function verification(section: string, changes: Record<string, unknown> = {}) {
  const eaeu = section === 'reaeu';
  return {
    section, checkedAtUtc: new Date().toISOString(), statusLabel: 'Действует',
    statusInRussiaLabel: eaeu ? 'Действует' : null, registryUrl: null,
    document: {
      id: eaeu ? requestId : 17319408, numberDoc: lookupNumber, regDate: registered,
      endDate: '2099-12-31', manufacturerName: 'Учебный завод', manufacturerAddress: null,
      products: [{ productName: 'Тестовый товар', tnveds: ['1234567890'], okpds: null }],
      techRegs: ['ТР ТС 010/2011'], updated: new Date().toISOString(),
      ...(eaeu ? { idStatusEAEU: '01', idStatusInRF: 6 } : { idStatus: 6 }),
      ...changes,
    },
  };
}

async function openLookup(page: Page, respond: (section: string, attempt: number) => {
  status?: number; json: unknown;
} = (section) => ({ json: verification(section) })) {
  const fixture = await fixtures(page, 'Viewer');
  const queries: { section: string; body: unknown }[] = [];
  await page.route('**/marketplace/settings', route => route.fulfill({ json: {
    enabled: true, isConfigured: true, environment: 'Production', accessMode: 'SyncOnly', revision: 'production-1',
  } }));
  await page.route(/\/marketplace\/sync\/(rds|rss|reaeu)\/get$/, route => {
    const req = route.request();
    const section = new URL(req.url()).pathname.split('/').at(-2)!;
    expect(req.method()).toBe('POST');
    expect(new URL(req.url()).pathname).toBe(`/api/firms/${firmId}/marketplace/sync/${section}/get`);
    expect(req.headers().authorization).toBe('Bearer fixture-token');
    queries.push({ section, body: req.postDataJSON() });
    return route.fulfill(respond(section, queries.length));
  });
  await page.goto('/#/registries');
  const input = page.getByLabel('Номер документа в реестре');
  const search = page.getByRole('button', { name: 'Найти в реестре', exact: true });
  const result = page.locator('.registry-result');
  await expect(search).toBeVisible();
  expect(queries).toHaveLength(0);
  return { input, search, result, queries, fixture };
}

test('3.1.14 Viewer проверяет три реестра и передаёт ИНН только для РФ', async ({ page }) => {
  const { input, search, result, queries, fixture } = await openLookup(page);
  const inn = page.getByLabel('ИНН заявителя (необязательно)');
  for (const [section, label] of [['rds', 'Декларации РФ'], ['rss', 'Сертификаты РФ'], ['reaeu', 'Документы ЕАЭС']]) {
    await page.getByRole('combobox', { name: /^Реестр документа/ }).click();
    await page.getByRole('option', { name: label, exact: true }).click();
    await expect(result).toHaveCount(0);
    await input.fill(`  ${lookupNumber}  `);
    await page.getByLabel('Дата регистрации (необязательно)').fill(registered);
    if (section === 'reaeu') await expect(inn).toHaveCount(0);
    else await inn.fill('7706114267');
    await search.click();
    await expect(result).toContainText('Документ действует');
    await expect(result).toContainText('Тестовый товар');
    expect(queries.at(-1)).toEqual({ section, body: {
      numberDoc: lookupNumber, regDate: registered,
      ...(section === 'reaeu' ? {} : { applicantInn: '7706114267' }),
    } });
  }
  expect(queries).toHaveLength(3);
  expect(fixture.writes).toHaveLength(0);
  expect(fixture.batches).toHaveLength(0);
});

test('3.1.14 неверный ИНН блокирует поиск, изменение реквизитов и очистка убирают старый ответ', async ({ page }) => {
  const { input, search, result, queries } = await openLookup(page);
  await input.fill(lookupNumber);
  const inn = page.getByLabel('ИНН заявителя (необязательно)');
  await inn.fill('123');
  await expect(search).toBeDisabled();
  await inn.press('Enter');
  await inn.fill('7706114267');
  await expect(search).toBeEnabled();
  expect(queries).toHaveLength(0);
  await search.click();
  await expect(result).toContainText('Документ действует');
  await input.fill('Изменённый номер');
  await expect(result).toHaveCount(0);
  await page.getByRole('button', { name: 'Очистить', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(inn).toHaveValue('');
  await expect(search).toBeDisabled();
  expect(queries).toHaveLength(1);
});

test('3.1.14 запоздалый ответ не появляется под изменённым номером', async ({ page }) => {
  const { input, search, result, queries } = await openLookup(page);
  const path = '**/marketplace/sync/rds/get';
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(path, async route => {
    await pending;
    await route.fulfill({ json: verification('rds', { manufacturerName: 'Первый запрос' }) });
  }, { times: 1 });
  await input.fill(lookupNumber);
  const request = page.waitForRequest(path);
  await search.click();
  const first = await request;
  try {
    await input.fill('RU Д-RU.РА01.В.11111/26');
  } finally {
    release();
  }
  // Cancellation and ignoring the previous response are both safe.
  await (await first.response())?.finished();
  await expect(search).toBeEnabled();
  await expect(result).toHaveCount(0);
  await search.click();
  await expect(result).toContainText('Учебный завод');
  await expect(result).not.toContainText('Первый запрос');
  expect(queries).toEqual([{ section: 'rds', body: { numberDoc: 'RU Д-RU.РА01.В.11111/26' } }]);
});

test('3.1.14 сверяет реквизиты с полученной записью без повторных запросов', async ({ page }) => {
  const { input, search, result, queries } = await openLookup(page);
  await input.fill(lookupNumber);
  await search.click();
  await expect(result).toContainText('Документ действует');
  await page.locator('summary').filter({ hasText: 'Сверить реквизиты' }).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await field('Изготовитель').fill('Другой завод');
  await expect(result).toContainText('Другой завод');
  await expect(result).toContainText('Расхождение');
  await expect(result).not.toContainText('Документ действует');
  await field('Изготовитель').fill('Учебный завод');
  await field('Продукция').fill('Тестовый товар');
  await field('Код ТН ВЭД').fill('1234567890');
  await field('Действует по').fill('2099-12-31');
  await expect(result).not.toContainText('Расхождение');
  await expect(result).toContainText('Совпадает');
  await expect(result).toContainText('Документ действует');
  await field('Код ОКПД2').fill('10.11.12.130');
  await expect(result).toContainText('10.11.12.130');
  await expect(result).toContainText('Нет данных');
  await expect(result).not.toContainText('Документ действует');
  expect(queries).toEqual([{ section: 'rds', body: { numberDoc: lookupNumber } }]);
});

test('3.1.14 истёкший срок и несовпадающий номер исключают положительный итог', async ({ page }) => {
  const { input, search, result } = await openLookup(page, (section, attempt) => ({
    json: verification(section, attempt === 1 ? { endDate: '2021-12-31' } : { numberDoc: 'RU Д-RU.РА01.В.00001/20' }),
  }));
  await input.fill(lookupNumber);
  await search.click();
  await expect(result).toContainText('Срок действия истёк');
  await expect(result).not.toContainText('Документ действует');
  await page.getByRole('button', { name: 'Проверить повторно', exact: true }).click();
  await expect(result).toContainText('Расхождение');
  await expect(result).toContainText(lookupNumber);
  await expect(result).toContainText('RU Д-RU.РА01.В.00001/20');
  await expect(result).not.toContainText('Документ действует');
  await expect(result).not.toContainText('Срок действия истёк');
});

test('3.1.14 отсутствие записи и сбой сервиса не означают недействительность документа', async ({ page }) => {
  const { input, search, result, queries } = await openLookup(page, (section, attempt) => {
    if (attempt === 1) return { status: 404, json: { detail: 'По указанному номеру записей нет.' } };
    if (attempt === 2) return { status: 503, json: { detail: 'Источник временно недоступен.' } };
    return { json: verification(section) };
  });
  await input.fill(lookupNumber);
  await search.click();
  const panel = page.getByRole('tabpanel', { name: /Проверить документ/ });
  const retry = panel.getByRole('button', { name: 'Проверить повторно', exact: true });
  await expect(panel).toContainText('Документ не найден');
  await expect(result).toHaveCount(0);
  await expect(panel).not.toContainText('Недействителен');
  expect(queries).toHaveLength(1);
  await retry.click();
  await expect(panel).not.toContainText('Документ не найден');
  await expect(retry).toBeEnabled();
  await expect(result).toHaveCount(0);
  await expect(panel).not.toContainText('Недействителен');
  expect(queries).toHaveLength(2);
  await retry.click();
  await expect(result).toContainText('Документ действует');
  expect(queries).toHaveLength(3);
  expect(queries[1]).toEqual(queries[0]);
  expect(queries[2]).toEqual(queries[0]);
});

test('3.1.14 без ключа не отправляет запросы и не показывает результат проверки', async ({ page }) => {
  const { queries, writes, batches } = await fixtures(page);
  await page.goto('/#/registries');
  await expect(page.getByRole('tab', { name: 'Проверить документ', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Требуется подключение', { exact: true })).toBeVisible();
  await expect(page.locator('.registry-result')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  await expect(page.getByLabel('API-ключ реестров', { exact: true })).toBeVisible();
  expect(queries).toHaveLength(0);
  expect(writes).toHaveLength(0);
  expect(batches).toHaveLength(0);
});

test('registry workspace saves a connection and checks documents in each registry', async ({ page }) => {
  const fixture = await fixtures(page);
  await page.goto('/#/registries?tab=connection');
  await page.getByLabel('API-ключ реестров', { exact: true }).fill('synthetic-registry-key');
  await page.getByRole('button', { name: 'Сохранить доступ к реестрам', exact: true }).click();
  await expect(page.getByLabel('Новый API-ключ реестров')).toHaveValue('');
  expect(fixture.writes[0]).toMatchObject({ apiKey: 'synthetic-registry-key', environment: 'Development', accessMode: 'SyncOnly', revision: null });
  await page.getByRole('tab', { name: 'Проверить документ', exact: true }).click();
  for (const [section, name] of [['rds', 'Декларации РФ'], ['rss', 'Сертификаты РФ'], ['reaeu', 'Документы ЕАЭС']]) {
    await page.getByRole('combobox', { name: /^Реестр документа/ }).click();
    await page.getByRole('option', { name, exact: true }).click();
    await page.getByLabel('Номер документа в реестре').fill(number);
    if (section === 'reaeu') await expect(page.getByLabel('ИНН заявителя (необязательно)')).toHaveCount(0);
    await page.getByRole('button', { name: 'Найти в реестре', exact: true }).click();
    await expect(page.getByText('Прекращён', { exact: true })).toBeVisible();
    expect(fixture.queries.at(-1)).toEqual({ numberDoc: number, section });
  }
  await page.screenshot({ path: '../artifacts/screenshots/registry-lookup.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('batch requests open results and support explicit subscription checks', async ({ page }) => {
  const fixture = await fixtures(page, 'Admin', 'Marketplace', true);
  await page.goto('/#/registries?tab=batch');
  await page.getByLabel('Документы, по одному в строке', { exact: true }).fill(`${number} | 2026-09-29 | 7706114267`);
  await page.getByRole('button', { name: 'Создать пакетный запрос', exact: true }).click();
  await expect(page.getByText('Готово', { exact: true })).toBeVisible();
  expect(fixture.batches[0]).toEqual({ items: [{ numberDoc: number, regDate: '2026-09-29', applicantInn: '7706114267' }] });
  await expect(page.getByRole('button', { name: 'Скачать ошибки JSONL.GZ', exact: true })).toBeEnabled();
  await page.getByRole('tab', { name: 'Проверить список', exact: true }).click();
  await page.getByRole('button', { name: /Проверить изменения статусов/ }).click();
  await page.getByRole('radio', { name: 'Подписка организации', exact: true }).check();
  await expect(page.getByLabel('ID документов, по одному в строке')).toHaveCount(0);
  await page.getByRole('button', { name: 'Создать пакетный запрос', exact: true }).click();
  await expect.poll(() => fixture.batches.length).toBe(2);
  expect(fixture.batches[1]).toEqual({ daysBack: 1 });
  await expect(page.getByText('Готово', { exact: true })).toBeVisible();
  await page.screenshot({ path: '../artifacts/screenshots/registry-history.png' });
});

test('reader sees operations and history while credential changes and batch writes are protected', async ({ page }) => {
  await fixtures(page, 'Viewer'); await page.goto('/#/registries');
  await expect(page.getByRole('button', { name: 'Найти в реестре', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Сохранить доступ к реестрам', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Новый API-ключ реестров')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: /^Контур реестров/ })).toBeDisabled();
  await page.getByRole('tab', { name: 'Проверить список', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Создать пакетный запрос', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Запросы и результаты', exact: true }).click();
  await expect(page.getByText('Запросов пока нет', { exact: true })).toBeVisible();
});

test('PCP exports expose full and daily files for all three registries', async ({ page }) => {
  await fixtures(page, 'Admin', 'Pcp', true);
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  await page.goto('/#/registries?tab=exports');
  await page.getByRole('button', { name: 'Получить список выгрузок', exact: true }).click();
  for (const kind of ['полную выгрузку', 'изменения']) {
    const buttons = page.getByRole('button', { name: `Скачать ${kind}`, exact: true });
    await expect(buttons).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const download = page.waitForEvent('download'); await buttons.nth(i).click();
      expect((await download).suggestedFilename()).toMatch(/^(rss|rds|reaeu)-(full|delta-2026-11-11)\.jsonl\.gz$/);
    }
  }
  await page.screenshot({ path: '../artifacts/screenshots/registry-exports.png' });
});


test('daily status monitoring shows changes in the notification bell and marks only read state', async ({ page }) => {
  await fixtures(page, 'Admin', 'SyncOnly', true);
  let changed = false; let read = false; let checks = 0;
  const declarationId = '44444444-4444-4444-8444-000000000000';
  const watch = () => ({ declarationId, title: 'Декларация под наблюдением', registrationNumber: number, eligible: true, enabled: true, section: 'rds', regDate: null, revision: 'watch-1', checkedAtUtc: '2026-11-11T10:00:00Z', attemptedAtUtc: '2026-11-11T10:00:00Z', statusLabel: changed ? 'Приостановлен' : 'Действует', statusInRussiaLabel: '', registryUrl: '', lastError: '', sourceEnvironment: 'Production' });
  await page.route('**/registry-monitoring/**', async route => {
    const path = new URL(route.request().url()).pathname; const query = new URL(route.request().url()).searchParams;
    if (path.endsWith('/summary')) return route.fulfill({ json: { enabled: true, hour: 6, timeZoneId: 'Europe/Minsk', nextRunUtc: '2026-11-12T03:00:00Z', connectionConfigured: true, environment: 'Production', registeredDocuments: 1, checkedDocuments: 1, failedDocuments: 0 } });
    if (path.endsWith('/declarations')) return route.fulfill({ json: { items: [watch()], total: 1, page: 1, pageSize: 20 } });
    if (path.endsWith('/check')) { checks++; changed = true; return route.fulfill({ json: watch() }); }
    if (path.endsWith('/read-all') || path.endsWith('/read')) { read = true; return route.fulfill({ status: 204 }); }
    if (path.endsWith('/notifications')) return route.fulfill({ json: { items: changed && (!read || query.get('unreadOnly') !== 'true') ? [{ id: requestId, declarationId, title: 'Изменился статус декларации', message: `${number}: Действует → Приостановлен`, previousStatus: 'Действует', currentStatus: 'Приостановлен', occurredAtUtc: '2026-11-11T10:00:00Z', isRead: read }] : [], total: changed ? 1 : 0, unreadCount: changed && !read ? 1 : 0, page: 1, pageSize: 10 } });
    return route.fulfill({ json: watch() });
  });
  await page.goto('/#/registries?tab=monitoring');
  await expect(page.getByText('06:00', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Проверить сейчас', exact: true }).click();
  await expect(page.getByText('Приостановлен', { exact: true })).toBeVisible(); expect(checks).toBe(1);
  const bell = page.getByRole('button', { name: 'Уведомления реестра: 1 непрочитанных', exact: true }); await expect(bell).toBeVisible(); await bell.click();
  const menu = page.getByRole('menu'); await expect(menu.getByText('Изменился статус декларации', { exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Прочитать все', exact: true }).click();
  await expect(menu).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Уведомления реестра', exact: true })).toBeVisible();
  expect(read).toBe(true); expect(checks).toBe(1);
  await page.screenshot({ path: '../artifacts/screenshots/registry-monitoring.png' });
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('3.1.14 у документа ЕАЭС с ограничением в РФ нет положительного итога, отчёт печатается и скачивается', async ({ page }) => {
  const { input, search, result, queries } = await openLookup(page, section => ({
    json: { ...verification(section, {idStatusInRF:14, objectId:'abcdefabcdefabcdefabcdef', manufacturerFilialsAddress:['Тестовая площадка А']}),
      statusInRussiaLabel:'Прекращён' },
  }));
  await page.getByRole('combobox', {name:/^Реестр документа/}).click();
  await page.getByRole('option', {name:'Документы ЕАЭС',exact:true}).click();
  await input.fill(lookupNumber);
  await search.click();
  await expect(result).toContainText('В РФ · Прекращён');
  await expect(result).toContainText('Тестовая площадка А');
  await expect(result).not.toContainText('Документ действует');
  await expect(result.getByRole('link',{name:'Открыть карточку реестра'})).toHaveAttribute('href','https://tech.eaeunion.org/tech/registers/35-1/ru/registryList/conformityDocs/view/abcdefabcdefabcdefabcdef');
  const pending=page.waitForEvent('download');
  await result.getByRole('button',{name:'Скачать сведения JSON'}).click();
  const report=JSON.parse(await readFile(await (await pending).path(),'utf8'));
  expect(report.assessment.severity).toBe('error');
  expect(report.environment).toBe('Production');
  expect(JSON.stringify(report)).not.toContain('fixture-token');
  await page.emulateMedia({media:'print'});
  await expect(input).toBeHidden();
  await expect(result.getByText('Действие в РФ не подтверждено')).toBeVisible();
  await expect(result.getByText('Печать отчёта')).toBeHidden();
  await page.emulateMedia({media:'screen'});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(queries).toHaveLength(1);
});
