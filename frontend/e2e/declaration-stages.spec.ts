import { expect, test } from '@playwright/test';

test('реестр различает готовность, отправку и регистрацию без обращения в ФГИС', async ({
  page,
  baseURL,
}) => {
  const firmId = '12345678-1111-4111-8111-111111111111';
  const root = '/api/firms/' + firmId + '/declarations';
  const items = [
    { status: 'Draft', title: 'Новый документ', hasFgisDraft: false },
    { status: 'Ready', title: 'Готовый документ', hasFgisDraft: false },
    { status: 'Draft', title: 'Есть привязка', hasFgisDraft: true },
    { status: 'Registered', title: 'Регистрация завершена', hasFgisDraft: true },
    { status: 'InReview', title: 'Старый сервер' },
    { status: 'Draft', title: 'Конфликт версий' },
  ].map((row, index) => ({
    ...row,
    id: '11111111-1111-4111-8111-11111111111' + index,
    reference: 'Проверка-' + index,
    revision: 3,
    updatedAt: '2026-11-30T00:00:00Z',
    applicant: '',
    product: '',
  }));
  const reads: string[] = [];
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== new URL(baseURL!).origin ||
      (url.pathname.startsWith('/api/') && url.pathname.includes('/fgis/'))
    ) {
      external.push(url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/auth/refresh') {
      return route.fulfill({
        json: {
          accessToken: 'fixture',
          expiresAt: '2099-01-01T00:00:00Z',
          user: {
            id: firmId,
            userName: 'fixture',
            displayName: 'Тест',
            firms: [{ id: firmId, name: 'Тест', role: 'Viewer' }],
          },
        },
      });
    }
    if (url.pathname.replace(/\/$/, '') === root)
      return route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 10 } });
    if (url.pathname.startsWith(root + '/')) {
      const id = url.pathname.split('/').at(-1)!;
      reads.push(id);
      return route.fulfill({
        json: {
          id,
          revision: id === items[4].id ? 3 : 4,
          workspace: { fgisDraft: { documentId: '123' } },
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/#/declarations');
  const table = page.getByRole('table', { name: 'Реестр деклараций' });
  for (const [index, expected] of [
    'Черновик',
    'Готова к отправке во ФГИС',
    'Отправлена во ФГИС',
    'Зарегистрирована',
    'Отправлена во ФГИС',
    'Черновик',
  ].entries()) {
    const row = table.getByRole('row').filter({ hasText: items[index].title });
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByText(expected, { exact: true })).toBeVisible();
  }
  await expect.poll(() => reads.slice().sort()).toEqual(items.slice(4).map((row) => row.id));
  expect(external).toEqual([]);
});
