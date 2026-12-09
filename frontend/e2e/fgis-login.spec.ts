import { test, expect, type Page, type Request } from '@playwright/test';

const origin = 'https://esia.gosuslugi.ru';
const loginPath = '/aas/oauth2/api/login';
const sample = { login: 'test@example.invalid', password: 'fixture-only-123!' };
const challenge = (invalid = false, delay = 0) => ({
  action: 'ENTER_MFA',
  ...(invalid ? { failed: 'INVALID_OTP_MAX' } : {}),
  mfa_details: {
    type: 'MAX',
    otp_max_details: {
      code_verified: false,
      code_length: 6,
      verify_attempts_left: invalid ? 2 : 3,
      verify_timeout_secs: 300,
      renew_attempts_left: 2,
      renew_timeout_secs: delay,
    },
  },
});

async function start(
  page: Page,
  response: (req: Request) => Promise<{ status?: number; json: unknown } | null>,
) {
  const id = '11111111-1111-4111-8111-111111111111';
  const user = {
    id,
    userName: 'fixture',
    displayName: 'Тест',
    firms: [{ id, name: 'Пример', role: 'Admin' }],
  };
  const calls: Request[] = [];
  const leaks: string[] = [];
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (
      [sample.login, sample.password, '724195'].some((s) =>
        (req.url() + req.postData() + JSON.stringify(req.headers())).includes(s),
      )
    )
      leaks.push(path);
    return route.fulfill({
      json: path.startsWith('/api/auth/')
        ? { user, accessToken: 'project-token', expiresAt: '2099-01-01T00:00:00Z' }
        : { items: [], total: 0, unreadCount: 0 },
    });
  });
  await page.route(origin + '/**', async (route) => {
    const req = route.request();
    const headers = {
      'access-control-allow-origin': new URL(page.url()).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    calls.push(req);
    const reply = await response(req);
    return reply ? route.fulfill({ ...reply, headers }) : route.abort('failed');
  });
  await page.goto('/#/certification/fgis?tab=login');
  await expect(page.getByLabel('Логин Госуслуг')).toBeVisible({ timeout: 20000 });
  await expect(
    page.locator('.fgis-page a[href^="http"], .fgis-page a[target="_blank"]'),
  ).toHaveCount(0);
  await expect(page.getByLabel('Bearer-токен')).toHaveCount(0);
  await expect(page.getByText(/за пределами РФ/)).toBeVisible();
  await page.getByLabel('Логин Госуслуг').fill(sample.login);
  await page.getByLabel('Пароль Госуслуг').fill(sample.password);
  await page.getByRole('button', { name: 'Войти во ФГИС', exact: true }).click();
  return { calls, leaks };
}

test('Вход и MAX идут в ЕСИА без токена ЗNAK. Неверный код, таймер, повторная отправка и смена логина', async ({
  page,
}) => {
  const { calls, leaks } = await start(page, async (req) => {
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/verify')) return { status: 400, json: challenge(true) };
    return { json: challenge(false, path.endsWith('/renew') ? 60 : 0) };
  });
  const code = page.getByLabel('Код из MAX');
  await expect(code).toBeVisible();
  expect(calls[0].url()).toBe(origin + loginPath);
  expect(calls[0].method()).toBe('POST');
  expect(calls[0].postDataJSON()).toEqual(sample);
  await code.fill('724195');
  await page.getByRole('button', { name: 'Подтвердить код' }).click();
  await expect(page.getByText('Неверный код MAX.')).toBeVisible();
  await expect(page.getByText(/Осталось попыток 2/)).toBeVisible();
  await expect(code).toHaveValue('');
  await page.getByRole('button', { name: 'Отправить код повторно' }).click();
  await expect(page.getByRole('button', { name: /Повторная отправка через/ })).toBeDisabled();
  expect(calls.map((r) => [r.method(), r.url()])).toEqual([
    ['POST', origin + loginPath],
    ['GET', origin + loginPath + '/otp-max/verify?code=724195'],
    ['POST', origin + loginPath + '/otp-max/renew'],
  ]);
  for (const req of calls) expect(req.headers().authorization).toBeUndefined();
  await page.getByRole('button', { name: 'Изменить логин' }).click();
  await expect(page.getByLabel('Пароль Госуслуг')).toHaveValue('');
  expect(leaks).toEqual([]);
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  for (const secret of [sample.login, sample.password, '724195'])
    expect(stored).not.toContain(secret);
});

for (const mode of ['403', 'network', 'session', 'other MFA'] as const) {
  test('Без запроса MAX код не запрашивается — ' + mode, async ({ page }) => {
    const { calls, leaks } = await start(page, async () =>
      mode === 'network'
        ? null
        : mode === '403'
          ? { status: 403, json: challenge() }
          : mode === 'session'
            ? { json: { token: 'not-an-srd-token' } }
            : { json: { action: 'ENTER_MFA', mfa_details: { type: 'OTHER' } } },
    );
    const card = page.locator('.fgis-login-card');
    await expect(
      card.getByText(/отклонила запрос|не получил доступ|неизвестном формате|дополнительный этап/),
    ).toBeVisible();
    await expect(page.getByLabel('Код из MAX')).toHaveCount(0);
    expect(calls).toHaveLength(1);
    expect(leaks).toEqual([]);
  });
}

test('Отмена входа исключает переход к коду после запоздалого ответа', async ({ page }) => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { calls } = await start(page, async () => {
    await pending;
    return { json: challenge() };
  });
  await expect.poll(() => calls.length).toBe(1);
  await page.getByRole('button', { name: 'Отменить', exact: true }).click();
  finish();
  await expect(page.getByLabel('Пароль Госуслуг')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Войти во ФГИС', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Код из MAX')).toHaveCount(0);
});

test('Одного подтверждения MAX недостаточно для доступа к декларациям', async ({ page }) => {
  await start(page, async (req) => ({
    json:
      req.method() === 'GET'
        ? {
            mfa_details: { type: 'MAX', otp_max_details: { code_verified: true } },
            token: 'not-an-srd-token',
          }
        : challenge(),
  }));
  await page.getByLabel('Код из MAX').fill('724195');
  await page.getByRole('button', { name: 'Подтвердить код' }).click();
  await expect(page.getByText(/Код MAX подтверждён/)).toBeVisible();
  await page.getByRole('button', { name: 'Настроить доступ к СРД' }).click();
  await expect(page.getByLabel('Bearer-токен')).toHaveValue('');
});
