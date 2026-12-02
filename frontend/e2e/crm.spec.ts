import { expect, test, type Page } from '@playwright/test';
import type { Account, Deal, Task, OperationLink } from '../src/crm/crmApi';

const ids = {
  firm: '11111111-1111-4111-8111-111111111111',
  person: '22222222-2222-4222-8222-222222222222',
  account: '33333333-3333-4333-8333-333333333333',
  deal: '44444444-4444-4444-8444-444444444444',
  task: '55555555-5555-4555-8555-555555555555',
  op: '66666666-6666-4666-8666-666666666666',
};
async function fixture(page: Page, role = 'Manager', otherFirm?: { id: string; name: string; role?: string }) {
  let account: Account | undefined,
    deal: Deal | undefined,
    task: Task | undefined,
    link: OperationLink | null = null;
  const user = {
    id: ids.person,
    userName: 'crm-test',
    displayName: 'Специалист',
    firms: [{ id: ids.firm, name: 'Поставщик', role }, ...(otherFirm ? [{ role, ...otherFirm }] : [])],
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    const json = (value: unknown) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(value) });
    const list = (item: unknown) =>
      json({ items: item ? [item] : [], total: item ? 1 : 0, page: 1, pageSize: 20 });
    if (path === '/api/auth/refresh')
      return json({ accessToken: 'crm-fixture', user, expiresAt: '2099-01-01T00:00:00Z' });
    if (path.endsWith('/crm/assignees')) return json([{ id: ids.person, name: 'Специалист' }]);
    if (path.endsWith('/crm/accounts')) {
      if (request.method() === 'POST') {
        account = { ...request.postDataJSON(), id: ids.account, version: 1 };
        return json(account);
      }
      return list(account);
    }
    if (path.endsWith('/crm/accounts/' + ids.account)) return json(account);
    if (path.endsWith('/crm/deals')) {
      if (request.method() === 'POST') {
        deal = { ...request.postDataJSON(), id: ids.deal, accountName: account?.name, version: 1 };
        return json(deal);
      }
      return list(deal);
    }
    if (path.endsWith('/crm/deals/' + ids.deal)) return json(deal);
    if (path.endsWith('/crm/tasks')) {
      if (request.method() === 'POST') {
        task = { ...request.postDataJSON(), id: ids.task, dealTitle: deal?.title, version: 1 };
        return json(task);
      }
      return list(
        task && (url.searchParams.get('completed') !== 'false' || !task.completed)
          ? task
          : undefined,
      );
    }
    if (path.endsWith('/crm/tasks/' + ids.task) && request.method() === 'PUT') {
      expect(request.postDataJSON().version).toBe(1);
      task = { ...task, ...request.postDataJSON(), version: 2 };
      return json(task);
    }
    if (path.endsWith('/crm/operations/' + ids.op + '/deal')) return json(link);
    if (
      path.endsWith('/deals/' + ids.deal + '/operations/' + ids.op) &&
      request.method() === 'PUT'
    ) {
      link = {
        dealId: ids.deal,
        dealTitle: deal!.title,
        operationId: ids.op,
        type: 'Shipment',
        number: 'ОТ-10',
      };
      return json(link);
    }
    if (path.endsWith('/crm/deals/' + ids.deal + '/operations')) return json(link ? [link] : []);
    if (path.endsWith('/logistics/operations') && url.searchParams.get('pageSize') === '10') {
      expect(url.searchParams.has('markingProfile')).toBe(false);
      return list({ id: ids.op, number: 'ОТ-10', type: 'Shipment', markingProfile: 'Sandbox' });
    }
    if (path.endsWith('/logistics/operations/' + ids.op))
      return json({ id: ids.op, number: 'ОТ-10', type: 'Shipment' });
    if (path.endsWith('/crm/deals/' + ids.deal + '/activity')) return json([]);
    if (path.endsWith('/warehouses')) return json([]);
    if (path.endsWith('/marking/settings')) return json({ profile: 'Sandbox' });
    if (path.endsWith('/tax/connection')) return json({ profile: 'Sandbox', diadocReady: false, externReady: false });
    if (path.endsWith('/dashboard'))
      return json({
        total: 0,
        draft: 0,
        inReview: 0,
        ready: 0,
        registered: 0,
        expiring: 0,
        suspended: 0,
        organizations: 0,
        recent: [],
        expiringDocuments: [],
        activity: [],
      });
    return json({ items: [], total: 0, page: 1, pageSize: 20, unreadCount: 0 });
  });
  return { task: () => task, deal: () => deal, link: () => link };
}
test('CRM connects the contact, deal, assigned task, and warehouse operation', async ({ page }) => {
  const data = await fixture(page);
  await page.goto('/#/crm?view=deals');
  await page.getByRole('button', { name: 'Новая сделка' }).click();
  const form = page.getByRole('dialog', { name: 'Новая сделка' });
  await form.getByLabel('Название сделки').fill('Поставка масел');
  await form.getByRole('button', { name: 'Создать контрагента' }).click();
  const buyer = page.getByRole('dialog', { name: 'Новый контрагент' });
  await buyer.getByLabel('Название контрагента').fill('ООО Дорога');
  await buyer.getByLabel('Контактное лицо').fill('Анна');
  await buyer.getByRole('button', { name: 'Сохранить' }).click();
  await expect(form.getByRole('combobox', { name: 'Контрагент' })).toHaveValue('ООО Дорога');
  await form.getByLabel('Сумма, ₽').fill('4100,50');
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('heading', { name: 'Поставка масел' })).toBeVisible();
  expect(data.deal()?.amount).toBe(4100.5);
  await expect(page.getByRole('link', { name: 'УПД и ЭДО' })).toHaveAttribute(
    'href',
    '#/tax?dealId=' + ids.deal + '&tab=upd',
  );
  await page.getByRole('button', { name: 'Добавить задачу' }).click();
  const task = page.getByRole('dialog', { name: 'Новая задача' });
  await task.getByLabel('Название задачи').fill('Согласовать отгрузку');
  await task.getByRole('combobox', { name: 'Ответственный' }).click();
  await page.getByRole('option', { name: 'Специалист' }).click();
  await task.getByLabel('Срок задачи').fill('2026-12-10');
  await task.getByRole('button', { name: 'Сохранить' }).click();
  await page.getByRole('button', { name: 'Согласовать отгрузку' }).click();
  await page.getByRole('button', { name: 'Изменить задачу' }).click();
  await page.getByLabel('Задача выполнена').check();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect
    .poll(data.task)
    .toMatchObject({ dealId: ids.deal, assigneeId: ids.person, completed: true });
  await page.getByRole('tab', { name: 'Логистика' }).click();
  await page.getByRole('button', { name: 'Связать операцию' }).click();
  const operations = page.getByRole('dialog', { name: 'Связать складскую операцию' });
  await expect(operations.getByRole('radio', { name: 'Отгрузка ОТ-10' })).toBeVisible();
  await expect(operations.getByRole('combobox', { name: 'Контур' })).toHaveCount(0);
  await operations.getByRole('button', { name: 'Отмена' }).click();
  await page.goto('/#/crm?operationId=' + ids.op);
  await page.getByRole('combobox', { name: 'Выберите сделку' }).click();
  await page.getByRole('option', { name: 'Поставка масел' }).click();
  await page.getByRole('button', { name: 'Связать со сделкой' }).click();
  await expect(page).toHaveURL(new RegExp('dealId=' + ids.deal));
  await page.getByRole('tab', { name: 'Логистика' }).click();
  await expect(page.getByRole('link', { name: 'Отгрузка ОТ-10' })).toHaveAttribute(
    'href',
    '#/logistics?operationId=' + ids.op,
  );
  await page.goto('/#/crm?operationId=' + ids.op);
  await expect(page.getByRole('heading', { name: 'Поставка масел' })).toBeVisible();
  await page.getByRole('link', { name: 'ООО Дорога' }).click();
  await expect(page.getByText('Анна', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Проверить в ФНС' })).toHaveAttribute(
    'href',
    new RegExp('accountId=' + ids.account),
  );
});
test('project navigation stays global while the workspace offers only the selected module sections', async ({
  page,
}) => {
  test.slow();
  await fixture(page, 'Viewer');
  await page.goto('/#/crm');
  const picker = page.getByRole('combobox', { name: 'Модуль ЗNAK' });
  const nav = page.getByRole('main').getByRole('navigation', { name: 'Разделы модуля' });
  const summary = nav.getByRole('link', { name: 'Сводка', exact: true });
  async function chooseModule(label: string) {
    await picker.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
  const sidebar = page.getByRole('complementary');
  await expect(sidebar.getByRole('link', { name: 'Общий обзор', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'План разработки', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Команда', exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole('link', { name: 'Сделки', exact: true })).toHaveCount(0);
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Открытые задачи по сроку' })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(['Сводка', 'Сделки', 'Контрагенты', 'Задачи']);
  await expect(page.getByRole('tab', { name: 'Сделки', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Новая сделка' })).toHaveCount(0);
  await chooseModule('Логистика');
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Последние складские операции' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Контур' })).toHaveCount(0);
  await expect(nav.getByRole('link')).toHaveText(['Сводка', 'Операции', 'Остатки', 'Склады']);
  await expect(sidebar.getByRole('link', { name: 'Операции', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Остатки', exact: true })).toHaveCount(0);
  await page.goto('/#/logistics?profile=Production&itemCode=SKU-25&page=2');
  await nav.getByRole('link', { name: 'Остатки' }).click();
  await expect(nav.getByRole('link', { name: 'Остатки' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/view=inventory&itemCode=SKU-25$/);
  await chooseModule('Электронная маркировка');
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await expect(
    page.getByRole('heading', { name: 'Электронная маркировка', exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(nav.getByRole('link')).toHaveText([
    'Сводка',
    'Национальный каталог',
    'Заказы кодов',
    'Документы маркировки',
  ]);
  await nav.getByRole('link', { name: 'Заказы кодов' }).click();
  await expect(page).toHaveURL(/service=suz/);
  await expect(page.getByRole('tab', { name: 'Национальный каталог', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: 'Контур Честного знака' })).toBeVisible({ timeout: 15000 });
  await chooseModule('Сертификация');
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Последние документы', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Декларации' })).toBeVisible();
  await chooseModule('ФНС и ЭДО');
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Операторы обмена', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'УПД и ЭДО' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'УПД и ЭДО', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Остатки' })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  await chooseModule('CRM');
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  const sections = nav.getByRole('button', { name: 'Разделы модуля', exact: true });
  await expect(sections).toHaveAttribute('aria-expanded', 'false');
  await sections.press('Enter');
  await expect(sections).toHaveAttribute('aria-expanded', 'true');
  await expect(summary).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'Сделки' }).press('Escape');
  await expect(sections).toHaveAttribute('aria-expanded', 'false');
  await expect(sections).toBeFocused();
  await sections.press('Enter');
  await nav.getByRole('link', { name: 'Задачи' }).click();
  await expect(page).toHaveURL(/view=tasks/);
  await expect(sections).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('searchbox', { name: 'Найти задачу' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('overview opens actionable records and retries only the unavailable exchange journal', async ({ page }) => {
  await fixture(page, 'Admin');
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
  const firmApi = '**/api/firms/' + ids.firm;
  const task = { id: ids.task, title: 'Уточнить адрес разгрузки', dueDate: '2026-11-29', completed: false,
    assigneeId: ids.person, dealId: null, dealTitle: null, notes: 'Связаться со складом', version: 1 };
  const list = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 2 });
  const calls = { upd: 0, report: 0 };
  let taxAvailable = false;
  await page.route(firmApi + '/dashboard', route => route.fulfill({ json: { expiring: 1,
    expiringDocuments: [{ id: ids.account, title: 'Декларация на масло', reference: 'ДС-7', validUntil: '2026-12-12' }] } }));
  await page.route(firmApi + '/logistics/operations?*', route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('status')).toBe('Draft');
    expect(params.has('markingProfile')).toBe(false);
    return route.fulfill({ json: list([{ id: ids.op, number: 'ПР-7', type: 'Receipt', counterparty: 'Основной поставщик', createdAt: '2026-12-01T10:00:00Z' }]) });
  });
  await page.route(firmApi + '/crm/tasks?*', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('pageSize') === '2') {
      expect(params.get('dueBefore')).toBe('2026-11-30');
      expect(params.get('completed')).toBe('false');
    }
    return route.fulfill({ json: list([task]) });
  });
  await page.route(firmApi + '/crm/tasks/' + ids.task, route => route.fulfill({ json: task }));
  await page.route(firmApi + '/tax/documents?*', route => {
    const upd = new URL(route.request().url()).searchParams.get('kind') === 'upd';
    calls[upd ? 'upd' : 'report']++;
    if (!upd && !taxAvailable) return route.fulfill({ status: 503, json: { detail: 'Временно недоступно' } });
    return route.fulfill({ json: list([{
      id: upd ? ids.op : ids.deal, title: upd ? 'Передача на склад' : 'Отчёт за квартал',
      kind: upd ? 'upd' : 'report', state: upd ? 'Sent' : 'Accepted',
      profile: upd ? 'Production' : 'Sandbox', updatedAtUtc: upd ? '2026-11-26T14:00:00Z' : '2026-11-29T15:00:00Z',
    }]) });
  });
  await page.goto('/');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Общий обзор', level: 1 })).toBeVisible();
  await expect(main.getByRole('navigation', { name: 'Разделы модуля' })).toHaveCount(0);
  const destinations = main.getByRole('region', { name: 'Перейти в модуль' });
  for (const name of ['Сертификация', 'Электронная маркировка', 'Логистика', 'CRM', 'ФНС и ЭДО'])
    await expect(destinations.getByRole('link', { name, exact: true })).toBeVisible();
  const actions = main.getByRole('region', { name: 'Что требует внимания' });
  await expect(actions.getByRole('link', { name: /Декларация на масло/ })).toHaveAttribute('href', '#/declarations/' + ids.account);
  await expect(actions.getByRole('link', { name: /ПР-7/ })).toHaveAttribute('href', '#/logistics?operationId=' + ids.op);
  await expect(actions.getByRole('link', { name: /Просроченные задачи — все записи/ })).toHaveAttribute('href', '#/crm?view=tasks&completed=false&dueBefore=2026-11-30');
  const exchange = main.getByRole('region', { name: 'Последние УПД и отчёты' });
  await expect(exchange.getByText('Передача на склад', { exact: true })).toBeVisible();
  await expect(exchange.getByText('Передан', { exact: true })).toBeVisible();
  const previous = { ...calls };
  taxAvailable = true;
  await exchange.getByRole('button', { name: 'Повторить загрузку: Отчёты' }).click();
  await expect(exchange.getByText('Отчёт за квартал', { exact: true })).toBeVisible();
  await expect(exchange.getByText('Принят', { exact: true })).toBeVisible();
  expect(calls).toEqual({ upd: previous.upd, report: previous.report + 1 });
  await actions.getByRole('link', { name: /Уточнить адрес разгрузки/ }).click();
  await expect(page).toHaveURL(new RegExp('taskId=' + ids.task));
  const detail = page.getByRole('dialog', { name: task.title, exact: true });
  await expect(detail.getByRole('heading', { name: task.title })).toBeVisible();
  await expect(detail.getByText(task.notes, { exact: true })).toBeVisible();
  await page.goBack();
  await expect(main.getByRole('heading', { name: 'Общий обзор', level: 1 })).toBeVisible();
});

test.describe('phone workspace', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('overview, project menu and local sections work with touch in both themes', async ({ page }) => {
    await fixture(page, 'Viewer');
    const main = page.getByRole('main');
    const drawerButton = page.getByRole('button', { name: 'Открыть меню', exact: true });
    for (const [width, colorScheme] of [[320, 'light'], [390, 'dark']] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme });
      await page.goto('/#/overview');
      await expect(main.getByRole('heading', { name: 'Общий обзор', level: 1 })).toBeVisible();
      const topbar = page.getByRole('banner');
      const palette = await topbar.getByRole('button', { name: 'Выбрать цветовую тему' }).boundingBox();
      const mode = await topbar.getByRole('button', { name: /Включить .*тему/ }).boundingBox();
      expect(palette?.width).toBeGreaterThanOrEqual(44);
      expect(palette?.height).toBeGreaterThanOrEqual(44);
      expect(mode?.width).toBeGreaterThanOrEqual(44);
      expect(mode?.height).toBeGreaterThanOrEqual(44);
      expect(palette!.x + palette!.width).toBeLessThanOrEqual(mode!.x);
      await expect(main.getByRole('link', { name: 'Электронная маркировка', exact: true })).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await main.getByRole('link', { name: 'Логистика', exact: true }).tap();
      const nav = main.getByRole('navigation', { name: 'Разделы модуля' });
      const toggle = nav.getByRole('button', { name: 'Разделы модуля', exact: true });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).toContainText('Сводка');
      await toggle.tap();
      await expect(nav.getByRole('link', { name: 'Сводка', exact: true })).toHaveAttribute('aria-current', 'page');
      await nav.getByRole('link', { name: 'Склады', exact: true }).tap();
      await expect(page).toHaveURL(/view=warehouses/);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await drawerButton.tap();
      const drawer = page.locator('#mobile-navigation');
      await expect(drawer.getByRole('link', { name: 'Склады', exact: true })).toHaveCount(0);
      await drawer.getByRole('link', { name: 'Общий обзор', exact: true }).tap();
      await expect(drawerButton).toHaveAttribute('aria-expanded', 'false');
      await expect(main.getByRole('heading', { name: 'Общий обзор', level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });

  test('switching companies on a phone refreshes the overview and respects marking access', async ({ page }) => {
    const second = { id: '77777777-7777-4777-8777-777777777777', name: 'Вторая компания', role: 'Manager' };
    await fixture(page, 'Viewer', second);
    const restrictedReads: string[] = [];
    page.on('request', request => {
      if (/\/marking\/(settings|batches)/.test(request.url())) restrictedReads.push(request.url());
    });
    await page.route('**/api/firms/*/dashboard', route => route.fulfill({
      json: route.request().url().includes(second.id) ? { expiring: 0, expiringDocuments: [] } : {
        expiring: 1, expiringDocuments: [{ id: ids.account, title: 'Документ первой компании', validUntil: '2026-12-11' }],
      },
    }));
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/#/overview');
    const attention = page.getByRole('region', { name: 'Что требует внимания', exact: true });
    const destinations = page.getByRole('region', { name: 'Перейти в модуль', exact: true });
    await expect(attention.getByRole('link', { name: /Документ первой компании/ })).toBeVisible();
    await expect(destinations.getByRole('link', { name: 'Электронная маркировка' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Открыть меню', exact: true }).tap();
    await page.locator('#mobile-navigation').getByRole('combobox', { name: 'Компания', exact: true }).selectOption(second.id);
    await expect(attention.getByText('Очередь пуста', { exact: true })).toBeVisible();
    await expect(attention.getByRole('link', { name: /Документ первой компании/ })).toHaveCount(0);
    await expect(destinations.getByRole('link', { name: 'Электронная маркировка', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Открыть меню' })).toHaveAttribute('aria-expanded', 'false');
    expect(restrictedReads).toEqual([]);
  });
});
