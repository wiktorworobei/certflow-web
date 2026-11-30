import { expect, test, type Locator, type Page } from '@playwright/test';
import { installCertificatePluginFixture } from './certificate-plugin-fixture';
import type {
  CatalogCardRequest,
  CatalogProduct,
} from '../src/marking/lib/honest-sign/catalogTypes';

const firm = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Тестовая компания CRPT',
  role: 'Admin',
};
const user = {
  id: '22222222-2222-4222-8222-222222222222',
  userName: 'test',
  displayName: 'Тест CRPT',
  email: '',
  firms: [firm],
};
const expiresAt = '2099-01-01T00:00:00Z';
const tnved = '2710198200';
const gtin = '05011846021161';

async function mockCatalog(page: Page) {
  await installCertificatePluginFixture(page);
  const writes: string[] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (value: unknown) => route.fulfill({ json: value });
    if (pathname.startsWith('/api/auth/'))
      return json({ accessToken: 'synthetic-crpt-token', expiresAt, user });
    if (pathname.endsWith('/session'))
      return json({
        isAuthenticated: true,
        hasHonestSignSession: true,
        certificateThumbprint: 'A'.repeat(40),
        honestSignSessionExpiresAtUtc: expiresAt,
      });
    if (pathname.endsWith('/product-groups')) return json([{ code: 43, name: 'Моторные масла' }]);
    if (request.method() !== 'GET') writes.push(pathname);
    return json({ items: [], total: 0, unreadCount: 0 });
  });
  return { writes };
}

test('CRPT finds signable cards across catalog pages with the quick filter', async ({ page }) => {
  const fixture = await mockCatalog(page);
  const item = (
    goodId: number,
    productGtin: string,
    name: string,
    detailedStatuses: string[],
  ): CatalogProduct => ({
    goodId,
    gtin: productGtin,
    name,
    brand: 'Тестовый бренд',
    tnved,
    status: 'published',
    detailedStatuses,
    updatedAt: null,
    submissionId: null,
  });
  const published = item(1, '04006381333931', 'Масло опубликованное', ['published']);
  const awaiting = item(2, gtin, 'Масло с версией на подпись', ['published', 'notsigned']);
  const onModeration = item(3, '00012345600012', 'Масло с версией на модерации', [
    'moderation',
    'notsigned',
  ]);
  const next = item(4, '04601234567893', 'Масло со следующей страницы', ['notsigned']);
  const providerPages = [[published], [awaiting, onModeration], [next]];
  const scanned: { page: number; status: string | null; fromDate: string | null }[] = [];
  await page.route('**/catalog/products?*', (route) => {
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
    return route.fulfill({
      json: {
        items: providerPages[pageNumber - 1] ?? [],
        page: pageNumber,
        pageSize,
        total: 201,
        hasNextPage: pageNumber < providerPages.length,
      },
    });
  });
  await page.route('**/catalog/search?*', (route) =>
    route.fulfill({ json: [awaiting, onModeration] }),
  );

  await page.goto('/#/crpt?environment=sandbox');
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
  await expect(
    page.getByRole('combobox', { name: 'Состояние карточки Ожидает подписания', exact: true }),
  ).toBeVisible();
  const visibleRow = (product: CatalogProduct) =>
    page.getByRole('row').filter({ hasText: product.name });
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

test('CRPT saves an incomplete card at every wizard step and restores it after reload', async ({
  page,
}) => {
  test.setTimeout(75_000);
  const fixture = await mockCatalog(page);
  const catalogPath = `/api/firms/${firm.id}/crpt/sandbox/honest-sign/catalog`;
  const productName = 'Масло моторное 5W-30';
  const okpd2 = '19.20.29';
  const submissionId = '44444444-4444-4444-8444-444444444444';
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const chooseClassification = async (field: Locator, search: string) => {
    await field.fill(search);
    await field.press('Enter');
  };
  await page.route(`**${catalogPath}/categories?*`, (route) =>
    route.fulfill({
      json: [
        {
          id: 100,
          name: 'Моторные масла',
          parentId: 0,
          level: 1,
          isActive: true,
          productGroupCodes: [43],
        },
      ],
    }),
  );
  await page.route(`**${catalogPath}/categories/100/attributes?*`, (route) =>
    route.fulfill({
      json: [
        {
          id: 3961,
          name: 'Группа ОКПД2',
          groupName: 'Нормативно-сопроводительная документация',
          groupId: 22,
          fieldType: 'text',
          requirement: 'o',
          isMultiple: false,
          multiplicityType: null,
          presetOnly: false,
          options: [],
          valueTypes: [],
          dependencies: [],
          isFirstLayer: false,
          isSecondLayer: true,
          hasUnsupportedDictionary: false,
        },
      ],
    }),
  );
  await page.route(`**${catalogPath}/gtins/check?*`, (route) =>
    route.fulfill({
      json: {
        gtin,
        state: 'NotFound',
        cards: [],
      },
    }),
  );
  await page.route(`**${catalogPath}/submissions/${submissionId}/status`, (route) =>
    route.fulfill({
      json: {
        submissionId,
        submissionState: 'Draft',
        feedId: null,
        status: null,
        receivedAtUtc: null,
        updatedAtUtc: null,
        errors: [],
      },
    }),
  );
  const draftPath = `${catalogPath}/submissions/${submissionId}/draft`;
  const createdAtUtc = '2026-11-17T12:00:00Z';
  let draft: CatalogCardRequest | undefined;
  const saves: Array<{ method: string; path: string }> = [];
  const draftRow = () => ({
    id: submissionId,
    gtin: draft?.gtin ?? '',
    state: 'Draft',
    feedId: null,
    sendToModeration: false,
    createdAtUtc,
    draftVersion: submissionId,
  });

  await page.route(`**${catalogPath}/drafts`, async (route) => {
    draft = route.request().postDataJSON();
    saves.push({ method: route.request().method(), path: new URL(route.request().url()).pathname });
    await route.fulfill({ json: draftRow() });
  });
  await page.route(`**${draftPath}`, async (route) => {
    draft = route.request().postDataJSON();
    saves.push({ method: route.request().method(), path: new URL(route.request().url()).pathname });
    await route.fulfill({ json: draftRow() });
  });
  await page.route(`**${catalogPath}/submissions?*`, (route) =>
    route.fulfill({
      json: { items: draft ? [draftRow()] : [], hasNextPage: false },
    }),
  );
  await page.route(`**${catalogPath}/submissions/${submissionId}/card`, (route) =>
    route.fulfill({
      json: {
        submissionId,
        goodId: 0,
        gtin: draft?.gtin ?? '',
        status: 'draft',
        detailedStatuses: ['draft'],
        isSigned: false,
        canEdit: true,
        canSign: false,
        canModerate: false,
        canOrderCodes: false,
        canIntroduce: false,
        draft,
        blockingOperation: null,
      },
    }),
  );

  const save = async (editor: Locator, count: number) => {
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === (count === 1 ? `${catalogPath}/drafts` : draftPath) &&
        response.ok(),
    );
    await editor.getByRole('button', { name: 'Сохранить в ZNAQ', exact: true }).click();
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

  await page.goto('/#/crpt?environment=sandbox');
  await page.getByRole('button', { name: 'Создать новую позицию', exact: true }).click();
  await save(page.getByRole('dialog', { name: 'Новая карточка товара', exact: true }), 1);
  expect(draft?.editorState).toMatchObject({ version: 1, step: 0, values: { gtin: '', name: '' } });

  let editor = await resume('Основные данные');
  await editor.getByLabel('GTIN *', { exact: true }).fill('0051');
  await editor.getByLabel('Полное наименование товара *', { exact: true }).fill(productName);
  await save(editor, 2);
  expect(draft?.editorState).toMatchObject({
    step: 0,
    values: { gtin: '0051', name: productName },
  });

  editor = await resume('Основные данные');
  await expect(editor.getByLabel('GTIN *', { exact: true })).toHaveValue('0051');
  await expect(editor.getByLabel('Полное наименование товара *', { exact: true })).toHaveValue(
    productName,
  );
  await chooseClassification(editor.getByLabel('Товарная группа *', { exact: true }), '43');
  await editor.getByLabel('GTIN *', { exact: true }).fill(gtin);
  await editor.getByLabel('Товарный знак *', { exact: true }).fill('Тестовый бренд');
  await editor.locator('input[id$="-tnved"]').fill(tnved);
  await editor.getByRole('button', { name: 'Подобрать категории', exact: true }).click();
  await chooseClassification(editor.getByLabel('Категория НК *', { exact: true }), '100');
  await editor.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(editor.locator('[aria-current="step"]')).toContainText('Характеристики');
  await editor.getByRole('button', { name: /^Нормативно-сопроводительная документация/ }).click();
  await editor.getByLabel('Группа ОКПД2', { exact: true }).fill(okpd2);
  await save(editor, 3);
  expect(draft?.editorState).toMatchObject({
    step: 1,
    values: { attributes: { attr_3961: [{ value: okpd2 }] } },
  });

  editor = await resume('Характеристики');
  await editor.getByRole('button', { name: /^Нормативно-сопроводительная документация/ }).click();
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
  expect(draft?.attributes).toEqual([]);
  expect(draft?.photoUrl).toBeNull();
  expect(fixture.writes).toEqual([]);
  expect(pageErrors).toEqual([]);
});
