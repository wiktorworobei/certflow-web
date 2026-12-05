import { expect, test, type Page } from '@playwright/test';
import { resolve, sep } from 'node:path';
import { desktopVersion as version } from '../src/desktopRelease';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const token = 'fixture-project-token';
const base = (firm: string) => `/api/firms/${firm}/desktop-sessions`;

type Request = {
  path: string;
  method: string;
  headers: Record<string, string>;
  bodyBase64: string | null;
};

async function open(page: Page, desktop: boolean, admin = true) {
  const dist = resolve(
    desktop ? process.env.PRESENCE_DESKTOP || 'desktop/dist' : process.env.PRESENCE_WEB || 'dist',
  );
  const origin = 'https://tauri.localhost';
  const requests: Request[] = [];
  const unexpected: string[] = [];
  const example = {
    displayName: 'Анна Петрова',
    userName: 'anna',
    userId,
    version,
    startedAtUtc: '2026-12-01T10:00:00Z',
    lastSeenAtUtc: '2026-12-01T11:00:00Z',
  };
  let mode: 'ok' | 'empty' | 'unavailable' | 'failure' = 'ok';
  const serve = (request: Request): [number, unknown] => {
    const { method, path, headers } = request;
    if (path === '/api/auth/refresh')
      return [
        200,
        {
          accessToken: token,
          expiresAt: '2099-01-01T00:00:00Z',
          user: {
            displayName: 'Администратор',
            userName: 'admin',
            id: userId,
            email: '',
            firms: [
              { id: a, name: 'Компания А', role: admin ? 'Admin' : 'Viewer' },
              { id: b, name: 'Компания Б', role: 'Viewer' },
            ],
          },
        },
      ];
    if (path === '/api/auth/logout') return [200, {}];
    if (path.includes('/desktop-sessions')) {
      requests.push(request);
      if (headers.authorization !== 'Bearer ' + token) unexpected.push('Invalid project session');
      if (method !== 'GET') return [204, null];
      if (mode === 'failure') return [500, {}];
      if (mode === 'unavailable') return [404, {}];
      const items =
        mode === 'empty' ? [] : [a, b].map((instanceId) => ({ ...example, instanceId }));
      return [
        200,
        { items, total: items.length, uniqueUsers: items.length ? 1 : 0, expiresAfterSeconds: 120 },
      ];
    }
    if (path.endsWith('/team')) return [200, []];
    if (path.includes('/fgis')) unexpected.push(path);
    return [200, { items: [], total: 0, unreadCount: 0 }];
  };
  await page.exposeFunction('presenceIpc', (cmd: string, args: { request: Request }) => {
    if (cmd === 'check_update') return { current: version, version: null, notes: null };
    if (!desktop || cmd !== 'workspace_request') throw Error('Unexpected IPC ' + cmd);
    const [status, data] = serve(args.request);
    return {
      status,
      headers: { 'content-type': 'application/json' },
      bodyBase64: Buffer.from(JSON.stringify(data)).toString('base64'),
    };
  });
  await page.addInitScript(() => {
    // A browser exposing a fake Tauri global must still never send heartbeats.
    Object.assign(window, { __TAURI__: { core: { invoke: (window as any).presenceIpc } } });
  });
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const file = resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (
      url.origin !== origin ||
      !file.startsWith(dist + sep) ||
      (desktop && url.pathname.startsWith('/api/'))
    ) {
      unexpected.push(url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) {
      const [status, json] = serve({
        method: request.method(),
        path: url.pathname,
        headers: request.headers(),
        bodyBase64: null,
      });
      return route.fulfill({ status, json });
    }
    return route.fulfill({ path: file });
  });
  await page.goto(origin + '/#/team');
  return {
    requests,
    unexpected,
    change: (next: typeof mode) => {
      mode = next;
    },
  };
}

test('администратор видит два экземпляра одного сотрудника, ошибки и пустое состояние', async ({
  page,
}) => {
  await page.clock.install();
  const app = await open(page, false);
  const panel = page.getByRole('region', { name: 'ЗNAK для Windows' });
  await expect(panel.getByText('Экземпляров · 2')).toBeVisible();
  await expect(panel.getByText('Пользователей · 1')).toBeVisible();
  await expect(panel.getByText('Анна Петрова')).toHaveCount(2);
  await expect(panel.getByText('anna')).toHaveCount(2);
  await expect(panel.getByText(version, { exact: true })).toHaveCount(2);
  if (process.env.PRESENCE_PREVIEW) {
    await page.evaluate(() => document.fonts.ready);
    await panel.screenshot({ path: process.env.PRESENCE_PREVIEW, animations: 'disabled' });
  }
  const beforePoll = app.requests.length;
  await page.clock.fastForward(30_000);
  await expect.poll(() => app.requests.length).toBe(beforePoll + 1);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const [mode, text] of [
    ['failure', 'Не удалось загрузить подключения'],
    ['unavailable', 'Учёт подключений пока недоступен'],
    ['empty', 'Сейчас нет активных подключений'],
  ] as const) {
    app.change(mode);
    await panel.getByRole('button', { name: 'Обновить' }).click();
    await expect(panel.getByText(text, { exact: false })).toBeVisible();
    await expect(panel.getByText('Анна Петрова')).toHaveCount(0);
  }
  expect(app.requests.every((r) => r.method === 'GET' && r.path === base(a))).toBe(true);
  expect(app.unexpected).toEqual([]);
});

test('зритель в браузере не видит и не запрашивает подключения', async ({ page }) => {
  const app = await open(page, false, false);
  await expect(page.getByText(/Управление участниками доступно/)).toBeVisible();
  expect(app.requests).toEqual([]);
  expect(app.unexpected).toEqual([]);
});

test('Windows сообщает только номер версии и случайный ID, завершает сеанс при смене фирмы и выходе', async ({
  page,
}) => {
  await page.clock.install();
  const app = await open(page, true, false);
  const posts = () => app.requests.filter((r) => r.method === 'POST');
  const deletes = () => app.requests.filter((r) => r.method === 'DELETE');
  await expect.poll(() => posts().length).toBe(1);
  const body = JSON.parse(Buffer.from(posts()[0].bodyBase64!, 'base64').toString());
  expect(body).toEqual({ instanceId: expect.stringMatching(/^[0-9a-f-]{36}$/), version });
  expect(posts()[0].path).toBe(base(a) + '/heartbeat');
  await page.clock.fastForward(30_000);
  await expect.poll(() => posts().length).toBe(2);
  await page.context().setOffline(true);
  await page.clock.fastForward(30_000);
  expect(posts()).toHaveLength(2);
  await page.context().setOffline(false);
  await expect.poll(() => posts().length).toBe(3);
  await page.getByLabel('Компания', { exact: true }).selectOption(b);
  await expect.poll(() => deletes().map((r) => r.path)).toEqual([base(a) + '/' + body.instanceId]);
  await expect.poll(() => posts().length).toBe(4);
  expect(posts()[3].path).toBe(base(b) + '/heartbeat');
  expect(posts().every((r) => r.bodyBase64 === posts()[0].bodyBase64)).toBe(true);
  await page.getByRole('button', { name: 'Меню профиля' }).click();
  await page.getByRole('menuitem', { name: 'Выйти' }).click();
  await expect(page.locator('#login-username')).toBeVisible();
  await expect
    .poll(() => deletes().map((r) => r.path))
    .toEqual([base(a) + '/' + body.instanceId, base(b) + '/' + body.instanceId]);
  expect(app.requests.some((r) => r.method === 'GET')).toBe(false);
  expect(app.unexpected).toEqual([]);
});
