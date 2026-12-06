import { test, expect, chromium, type Page, type Request } from '@playwright/test';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fgisPayload, type FgisField, type FgisPayload, type FgisTransferResult } from '../src/fgisTransfer';
import { emptyDeclaration, type Declaration } from '../src/types';
import { projectDraftBody } from '../src/fgis/projectDraft';
import { printLayoutFixture } from './declaration-builder-helpers';

const extension = path.resolve('../browser-extensions/fgis');
const id = '11111111-1111-4111-8111-111111111111';
function documentFixture(): Declaration {
  const empty = emptyDeclaration();
  return { ...empty, id, reference: 'ZQ-26-123', title: 'Перенос тестовой декларации', revision: 3, status: 'Draft',
    applicant: { ...empty.applicant, name: 'ООО Заявитель', inn: '7701234567' }, manufacturer: { ...empty.manufacturer, name: 'Завод', inn: '7709876543' },
    product: { ...empty.product, name: 'Тестовая продукция' }, adoptedAt: '2026-11-10', validUntil: '2027-11-10',
    registrationNumber: '', registryUrl: '', createdAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z', attachments: [], events: [], missingRequirements: [], isSample: false };
}
function field(key: string, label: string, value: string, group = 'Декларация', kind: FgisField['kind'] = 'text'): FgisField { return { key, label, value, group, kind, aliases: [] }; }
function payload(fields: FgisField[]): FgisPayload { return { version: 1, declarationId: id, revision: 3, reference: 'ZQ-26-123', createdAt: new Date().toISOString(), fields }; }
async function adapter(page: Page, html: string) {
  await page.setContent(html);
  await page.addScriptTag({ path: path.join(extension, 'form.js') });
}
async function fill(page: Page, data: FgisPayload, bindings: Record<string, unknown> = {}): Promise<FgisTransferResult> {
  return page.evaluate(({ data, bindings }) => (globalThis as any).ZnaqFgisForm.fill(data, bindings), { data, bindings });
}
async function appFixture(page: Page, document = documentFixture(), role = 'Admin') {
  const firm = { id, name: 'Тестовая компания', inn: '', role };
  const auth = { accessToken: 'fixture-only-token', expiresAt: '2099-01-01T00:00:00Z', user: { id, userName: 'Tester', displayName: 'Тест', email: '', firms: [firm] } };
  let gets = 0; const writes: string[] = [];
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  await page.route(url => url.origin === appOrigin && url.pathname.startsWith('/api/'), async route => {
    const request = route.request(); const url = new URL(request.url()); const p = url.pathname.replace(/\/$/, '');
    if (request.method() !== 'GET') writes.push(p);
    if (p === '/api/auth/refresh') return route.fulfill({ json: auth });
    if (p.endsWith('/declarations/preview')) return route.fulfill({ json: printLayoutFixture(request.postDataJSON()) });
    if (p.endsWith(`/declarations/${id}`)) {
      if (request.method() === 'PUT') Object.assign(document, request.postDataJSON(), { revision: document.revision + 1 });
      else gets++;
      return route.fulfill({ json: document });
    }
    if (p.endsWith('/fgis/draft') && request.method() === 'PUT') {
      const { revision, documentId, assignedNumber } = request.postDataJSON();
      if (revision !== document.revision) return route.fulfill({ status: 409, json: { detail: 'Декларация изменилась.' } });
      const workspace = document.workspace ??= { sections: {}, files: [] };
      workspace.fgisDraft = {
        documentId, assignedNumber, recordedAtUtc: '2026-11-20T00:00:00Z', recordedBy: 'Tester',
        cabinetUrl: `https://srd.fsa.gov.ru/srd/view/${documentId}/srd/common`,
        registryUrl: `https://pub.fsa.gov.ru/rds/declaration/view/${documentId}/common`,
      };
      document.revision += 1;
      return route.fulfill({ json: document });
    }
    if (p.endsWith('/fgis')) return route.fulfill({ json: { revision: 3, missingRequirements: [], preparationIsCurrent: false, selectedFiles: 0 } });
    if (p.endsWith('/print-fields')) return route.fulfill({ json: [] });
    if (p.endsWith('/dadata')) return route.fulfill({ json: { enabled: false, isConfigured: false, source: 'None' } });
    if (p.includes('/document-fonts/')) return route.fulfill({ status: 204 });
    return route.fulfill({ json: [] });
  });
  await page.goto(`${appOrigin}/#/declarations/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(document.title, { timeout: 30_000 });
  return { gets: () => gets, writes, document };
}

async function extensionTransfer(page: Page) {
  await page.getByRole('tab', { name: /^Публикация/ }).click();
  return page.getByRole('button', { name: 'Перенести в ФГИС', exact: true });
}

async function openExtensionTransfer(page: Page) {
  const button = await extensionTransfer(page);
  await button.click();
}

const draftToken = 'fixture-draft-token';
const draftRoot = `/api/firms/${id}/fgis/declarations`;
const draftBinding = `/api/firms/${id}/declarations/${id}/fgis/draft`;
const draftId = 34568;

async function draftFixture(page: Page, options: { role?: 'Viewer'; conflict?: boolean } = {}) {
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  const posts: Request[] = [];
  const links: Request[] = [];
  const claims: Request[] = [];
  const lists: Request[] = [];
  const document = documentFixture();
  document.applicant.address = 'Тестовый город, ул. Примерная, д. 1';
  document.applicant.email = 'applicant@example.invalid';
  document.regulations = ['ТР ТС 010/2011 О безопасности машин и оборудования'];
  await page.route(url => url.origin !== appOrigin, route => route.abort());
  const fixture = await appFixture(page, document, options.role);
  await page.route(url => url.origin === appOrigin && url.pathname.startsWith('/api/'), async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.startsWith(draftRoot + '/')) {
      expect(request.headers().authorization).toBe('Bearer fixture-only-token');
      expect(request.headers()['x-fgis-token']).toBe(draftToken);
      if (document.fgisClaim && url.pathname === draftRoot + '/' + draftId) {
        expect(request.method()).toBe('GET');
        expect(request.postData()).toBeNull();
        return route.fulfill({ json: {
          idDeclaration: draftId, idStatus: 20, draftCreationDate: document.fgisClaim.startedAtUtc,
          applicant: { fullName: document.applicant.name, inn: document.applicant.inn },
          manufacturer: { fullName: document.manufacturer.name }, product: { fullName: document.product.name },
        } });
      }
      expect(request.method()).toBe('POST');
      expect(request.headers()['content-type']).toMatch(/^application\/json\b/i);
      expect(url.search).toBe('');
      expect(request.postData() ?? '').not.toContain(draftToken);
      if (url.pathname === draftRoot + '/draft') {
        posts.push(request);
        return route.fulfill({ json: { id: draftId } });
      }
      expect(url.pathname).toBe(draftRoot + '/get');
      expect(request.postDataJSON()).toMatchObject({ page: 0, size: 10 });
      lists.push(request);
      return route.fulfill({ json: { items: [{ id: draftId, idStatus: 20, productFullName: document.product.name }], total: 1, size: 1 } });
    }
    expect(request.headers()['x-fgis-token']).toBeUndefined();
    expect(JSON.stringify(request.headers())).not.toContain(draftToken);
    expect(request.url()).not.toContain(draftToken);
    expect(request.postData() ?? '').not.toContain(draftToken);
    if (url.pathname === draftBinding.replace(/draft$/, 'claim')) {
      expect(request.method()).toBe('POST');
      expect(request.postDataJSON()).toEqual({revision:document.revision, attemptId:expect.stringMatching(/^[0-9a-f-]{36}$/)});
      claims.push(request);
      return route.fulfill({json:{revision:++document.revision}});
    }
    if (new URL(request.url()).pathname === draftBinding) {
      expect(request.method()).toBe('PUT');
      expect(request.headers().authorization).toBe('Bearer fixture-only-token');
      expect(request.postDataJSON()).toEqual({ revision: document.revision, documentId: String(draftId), assignedNumber: '', attemptId:claims.at(-1)?.postDataJSON().attemptId });
      links.push(request);
      if (options.conflict && links.length === 1)
        return route.fulfill({ status: 409, json: { detail: 'Декларация изменилась.' } });
    }
    return route.fallback();
  });
  const open = page.getByRole('button', { name: 'Отправить черновик во ФГИС', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Отправка черновика во ФГИС' });
  const send = dialog.getByRole('button', { name: 'Отправить черновик', exact: true });
  const verify = dialog.getByRole('link', { name: 'Проверить во ФГИС', exact: true });
  async function prepare() {
    await open.click();
    const input = dialog.getByLabel('Bearer-токен');
    await expect(input).toHaveAttribute('type', 'password');
    await expect(send).toBeDisabled();
    await input.fill(draftToken);
    await expect(send).toBeEnabled();
    expect(posts).toHaveLength(0);
  }
  return { ...fixture, open, dialog, send, verify, prepare, posts, links, lists };
}

test('пустой JSON черновика ФГИС не содержит адреса и кодов из примера', () => {
  const source = emptyDeclaration();
  source.kind = '';
  const body = projectDraftBody(source);
  expect(body).toMatchObject({
    idDeclaration: null, idDeclType: null, idDeclScheme: null, idObjectDeclType: null,
    idGroups: [], idTechnicalReglaments: [], number: null, assignRegNumber: false,
    applicant: { fullName: null, idApplicantType: null, idLegalSubjectType: null, addresses: [], contacts: [] },
    manufacturer: { fullName: null, addresses: [] }, product: { fullName: null },
    scanCopy: [], testingLabs: [], documents: { commonDocuments: {} },
  });
  source.product.name = 'Новая продукция';
  expect(projectDraftBody(source)).toMatchObject({ product: { fullName: source.product.name } });
  expect(body.product).toMatchObject({ fullName: null });
});

test('Сохранить JSON выгружает текущую неполную форму без записи и отправки', async ({ page }) => {
  const { document, writes, posts, links } = await draftFixture(page);
  await page.getByRole('button', { name: 'Продукция', exact: true }).click();
  await page.getByLabel('Наименование продукции', { exact: true }).fill('Товар без схемы');
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).clear();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Сохранить JSON', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(document.reference + '-fgis-draft.json');
  const json = await readFile(await file.path(), 'utf8');
  expect(JSON.parse(json)).toMatchObject({
    idDeclaration: null, idDeclScheme: null, idTechnicalReglaments: [], idGroups: [],
    applicant: { fullName: document.applicant.name }, product: { fullName: 'Товар без схемы' },
  });
  for (const value of [id, document.reference, document.title, 'fixture-only-token', draftToken])
    expect(json).not.toContain(value);
  expect(writes).not.toContain(`/api/firms/${id}/declarations/${id}`);
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
  await expect(page.getByText('Есть изменения', { exact: true })).toBeVisible();
});

test('поля заявителя и продукции сохраняются при смене раздела и попадают в JSON Draft', async ({ page }) => {
  const { posts, links } = await draftFixture(page);
  const section = (name: string) => page.getByRole('button', { name, exact: true });
  const panel = page.getByRole('complementary', { name: 'Выбранный фрагмент' });
  const input = (label: string) => panel.getByLabel(label, { exact: true });
  await section('Заявитель').click();
  await input('СНИЛС').fill('00000000000');
  await input('Дата присвоения ОГРН / ОГРНИП').fill('2025-03-14');
  await section('Продукция').click();
  await input('Маркировка').fill('ТЕСТ-01');
  await input('Общие условия эксплуатации продукции').fill('В закрытом помещении');
  await input('Общие сведения об области применения продукции').fill('Для учебных мастерских');
  await input('Общие условия хранения продукции').fill('В сухой упаковке');
  await section('Заявитель').click();
  await expect(input('СНИЛС')).toHaveValue('00000000000');
  await expect(input('Дата присвоения ОГРН / ОГРНИП')).toHaveValue('2025-03-14');
  const download = page.waitForEvent('download');
  await section('Сохранить JSON').click();
  const body = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(body).toMatchObject({
    snils: null,
    applicant: { snils: '00000000000', ogrnAssignDate: '2025-03-14T00:00:00.000Z' },
    product: {
      marking: 'ТЕСТ-01',
      usageCondition: 'В закрытом помещении',
      usageScope: 'Для учебных мастерских',
      storageCondition: 'В сухой упаковке',
    },
  });
  expect(body).not.toHaveProperty('workspace');
  expect(body.product).not.toHaveProperty('storageConditions');
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
});

test('неполный черновик ФГИС отправляется после сохранения правок и доступен только для копирования', async ({ page }) => {
  const { prepare, open, dialog, send, posts, links, writes } = await draftFixture(page);
  await page.getByRole('button', { name: 'Продукция', exact: true }).click();
  const name = page.getByLabel('Наименование продукции', { exact: true });
  await name.fill('Новая продукция');
  const title = page.getByRole('textbox', { name: 'Название декларации', exact: true });
  await title.clear();
  await expect(open).toBeDisabled();
  await title.fill('Исправленный заголовок');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await prepare();
  await dialog.getByText(/Коды справочников ФГИС/).click();
  const scheme = dialog.getByLabel('Схема декларирования · ID');
  await scheme.fill('abc');
  await expect(send).toBeDisabled();
  await scheme.fill('123');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Сохранить JSON', exact: true }).click();
  const json = await readFile(await (await download).path(), 'utf8');
  expect(json).not.toContain(draftToken);
  expect(posts).toHaveLength(0);
  await send.click();
  await expect(dialog).toContainText('Создан черновик ФГИС');
  expect(posts).toHaveLength(1);
  expect(posts[0].postDataJSON()).toEqual(JSON.parse(json));
  expect(posts[0].postDataJSON()).toMatchObject({
    idDeclScheme: 123, product: { fullName: 'Новая продукция' },
  });
  await expect.poll(() => links.length).toBe(1);
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  await expect(name).toHaveCount(0);
  await expect(title).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Исправленный заголовок', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toBeEnabled();
  expect(writes.filter(path => path === `/api/firms/${id}/declarations/${id}`)).toHaveLength(1);
});

test('после отмены проверки черновика автосохранение продолжает работать без отправки', async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  const { prepare, dialog, writes, posts, links } = await draftFixture(page);
  const title = page.getByRole('textbox', { name: 'Название декларации', exact: true });
  await prepare();
  await expect(dialog.getByRole('button', { name: 'Сохранить JSON', exact: true })).toBeInViewport({ ratio: 1 });
  await page.clock.fastForward(60_000);
  expect(writes).not.toContain(`/api/firms/${id}/declarations/${id}`);
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await title.fill('Несохранённая правка');
  const saved = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/declarations/' + id));
  await page.clock.fastForward(60_000);
  expect((await saved).postDataJSON().title).toBe('Несохранённая правка');
  await expect(page.getByText(/^Автосохранено /)).toBeVisible();
  await expect(page.getByText('Экран, Word и PDF используют общий макет')).toBeVisible();
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
});

test('отправка черновика из декларации сохраняет только привязку и открывает реестр ФГИС с полученным ID', async ({ page }) => {
  const { document, prepare, send, verify, posts, links, lists } = await draftFixture(page);
  await prepare();
  await send.click();
  await expect(verify).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(links).toHaveLength(1);
  expect(posts[0].postDataJSON()).toMatchObject({
    idDeclaration: null, number: null, declRegDate: null,
    idDeclScheme: null, idObjectDeclType: null, idTechnicalReglaments: [], idGroups: [],
    applicant: {
      fullName: document.applicant.name, inn: document.applicant.inn,
      addresses: [{ fullAddress: document.applicant.address, idCodeOksm: 643 }],
      contacts: [expect.objectContaining({ idContactType: 4, value: document.applicant.email })],
    },
    manufacturer: { fullName: document.manufacturer.name, inn: document.manufacturer.inn },
    product: { fullName: document.product.name },
  });
  for (const value of [id, document.reference, document.title, 'fixture-only-token'])
    expect(posts[0].postData()).not.toContain(value);
  expect(document.workspace?.fgisDraft?.documentId).toBe(String(draftId));
  expect(document.registrationNumber).toBe('');
  expect(document.status).toBe('Draft');
  await expect(send).toHaveCount(0);
  await expect(verify).toHaveAttribute('href', `#/certification/fgis?draftId=${draftId}`);
  await verify.click();
  await expect(page).toHaveURL(new RegExp(`/#/certification/fgis\\?draftId=${draftId}$`));
  await expect(page.getByRole('tab', { name: 'Декларации ФГИС', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('ID декларации').filter({ visible: true })).toHaveValue(String(draftId));
  await expect(page.getByRole('table', { name: 'Декларации ФГИС' })).toContainText(document.product.name);
  expect(lists.length).toBeGreaterThan(0);
  expect(posts).toHaveLength(1);
  expect(links).toHaveLength(1);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(draftToken);
});

test('при конфликте привязки черновика повторяется только локальный PUT', async ({ page }) => {
  const { document, dialog, prepare, send, verify, posts, links } = await draftFixture(page, { conflict: true });
  await prepare();
  await send.click();
  const retry = dialog.getByRole('button', { name: 'Повторить привязку' });
  await expect(retry).toBeVisible();
  await expect(dialog).toContainText(String(draftId));
  await expect(send).toHaveCount(0);
  expect(document.workspace?.fgisDraft).toBeUndefined();
  expect(posts).toHaveLength(1);
  expect(links).toHaveLength(1);
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(verify).toBeVisible();
  await expect.poll(() => document.workspace?.fgisDraft?.documentId).toBe(String(draftId));
  expect(links).toHaveLength(2);
  expect(posts).toHaveLength(1);
});

test('Viewer не может отправить черновик из локальной декларации', async ({ page }) => {
  const { open, posts, links } = await draftFixture(page, { role: 'Viewer' });
  await expect(open).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить JSON', exact: true })).toHaveCount(0);
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
});

test('из двух клиентов с одной ревизией только один создаёт черновик', async ({browser}) => {
  test.setTimeout(90000);
  const clients = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    const sessions = await Promise.all(clients.map(page=>draftFixture(page)));
    let arrivals=0;
    let ready!:()=>void;
    const both = new Promise<void>(resolve=>{ready=resolve;});
    for (const page of clients) {
      await page.route('**/fgis/claim',async route=>{
        const winner = ++arrivals === 1;
        if (!winner) ready();
        await both;
        if (winner) return route.fallback();
        return route.fulfill({status:409,json:{detail:'Другая отправка уже начата.'}});
      });
    }
    await Promise.all(sessions.map(session=>session.prepare()));
    await Promise.all(sessions.map(session=>session.send.click()));
    await expect.poll(()=>sessions.reduce((n,s)=>n+s.links.length,0),{timeout:15000}).toBe(1);
    const loser = sessions.find(s=>!s.links.length)!;
    await expect(loser.dialog).toContainText('Другая отправка уже начата.');
    expect(sessions.flatMap(s=>s.posts)).toHaveLength(1);
    expect(arrivals).toBe(2);
  } finally {
    await Promise.all(clients.map(p=>p.close()));
  }
});

test('явный отказ ФГИС показывает message и снимает только свою блокировку', async ({page}) => {
  const {document,prepare,send,dialog} = await draftFixture(page);
  let attemptId = '';
  await page.route('**/fgis/claim', route => {
    attemptId = route.request().postDataJSON().attemptId;
    return route.fallback();
  });
  await page.route('**/fgis/declarations/draft', route => route.fulfill({status:400,json:{
    upstreamStatus:400, title:'Bad Request',message:'Page size must not be less than one'}}));
  await page.route('**/fgis/stage', route => {
    expect(attemptId).toBeTruthy();
    expect(route.request().postDataJSON()).toEqual({revision:document.revision,attemptId,fgisStage:'Error'});
    Object.assign(document,{fgisStage:'Error',revision:document.revision+1});
    return route.fulfill({json:document});
  });
  await prepare();
  await send.click();
  await expect(dialog).toContainText('Page size must not be less than one');
  await expect(dialog).toContainText('После прошлой ошибки');
  await expect.poll(()=>document.fgisStage).toBe('Error');
});

test('конфликт блокировки не отправляет черновик из второго клиента', async ({page}) => {
  const {prepare, send, dialog, posts, links} = await draftFixture(page);
  await page.route('**/fgis/claim', route => route.fulfill({status:409,json:{detail:'Другая отправка уже начата.'}}));
  await prepare();
  await send.click();
  await expect(dialog).toContainText('Другая отправка уже начата.');
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
});

test('потерянный ответ блокирует повтор до ручной сверки, message виден', async ({page}) => {
  const {document,prepare,send,dialog,links} = await draftFixture(page);
  let posts = 0;
  await page.route('**/fgis/declarations/draft', route => {
    posts++;
    Object.assign(document, {fgisClaim:{startedBy:'Тест',startedAtUtc:'2026-01-01T00:00:00Z',reviewAfterUtc:'2026-01-01T00:05:00Z'}});
    return route.fulfill({status:502,json:{upstreamStatus:503,message:'Ответ ФГИС потерян'}});
  });
  await prepare();
  await send.click();
  await expect(dialog).toContainText('Ответ ФГИС потерян');
  await expect(send).toHaveCount(0);
  await dialog.getByRole('button',{name:'Закрыть'}).click();
  await expect(page.getByText(/Повторная отправка заблокирована/)).toBeVisible();
  const release = page.getByRole('button',{name:'Снять блокировку и отметить ошибку'});
  await expect(release).toBeDisabled();
  await page.getByLabel('ID черновика ФГИС').fill('777');
  const bind = page.getByRole('button',{name:'Привязать ID без повторной отправки'});
  await expect(bind).toBeDisabled();
  await page.getByLabel(/Я сверил ID/).check();
  await page.route('**/fgis/draft', route => {
    expect(route.request().postDataJSON()).toEqual({revision:document.revision,documentId:'777',assignedNumber:'',reviewed:true});
    Object.assign(document,{fgisClaim:null,fgisStage:'Sent',revision:document.revision+1});
    return route.fulfill({json:document});
  });
  await bind.click();
  await expect(page.getByText('Отправлена во ФГИС',{exact:true})).toBeVisible();
  expect(posts).toBe(1);
  expect(links).toHaveLength(0);
});

async function uncertainDraft(page: Page, responseLost: boolean) {
  const fixture = await draftFixture(page);
  const { document, prepare, send, dialog, posts } = fixture;
  const reads: string[] = [];
  page.on('request', request => {
    if (request.method() === 'GET' && new URL(request.url()).pathname.startsWith(draftRoot + '/'))
      reads.push(new URL(request.url()).pathname);
  });
  await page.route('**/fgis/declarations/draft', route => {
    posts.push(route.request());
    const now = Date.now();
    document.fgisClaim = {
      startedBy: 'Тест', startedAtUtc: new Date(now - 1000).toISOString(),
      reviewAfterUtc: new Date(now - 500).toISOString(),
    };
    if (responseLost) return route.fulfill({ status: 502, json: { upstreamStatus: 503, message: 'Нет ответа ФГИС' } });
    return route.fulfill({ json: {} });
  });
  await prepare();
  await send.click();
  const reconciliation = page.getByRole('region', { name: 'Сверка с реестром ФГИС' });
  await expect(dialog.getByRole('region', { name: 'Сверка с реестром ФГИС' })).toBeVisible();
  await expect(send).toHaveCount(0);
  return { ...fixture, reads, reconciliation };
}

test('3.1.13 после потери ответа сверка показывает ID и требует подтверждения без повторной отправки', async ({ page }) => {
  const { dialog, reconciliation, reads, lists, posts, links } = await uncertainDraft(page, true);
  await expect(reconciliation).toContainText('ID ' + draftId);
  await expect(reconciliation).toContainText('ИНН заявителя');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await reconciliation.getByRole('button', { name: 'Подставить ID ' + draftId + ' для проверки' }).click();
  await expect(page.getByLabel('ID черновика ФГИС')).toHaveValue(String(draftId));
  const bind = page.getByRole('button', { name: 'Привязать ID без повторной отправки' });
  await expect(bind).toBeDisabled();
  await page.getByLabel(/Я сверил ID/).check();
  await expect(bind).toBeEnabled();
  expect(reads).toEqual([draftRoot + '/' + draftId]);
  expect(lists).toHaveLength(1);
  expect(posts).toHaveLength(1);
  expect(links).toHaveLength(0);
});

test('3.1.13 после ответа без ID и восстановления сети повторяется только сверка', async ({ page }) => {
  const { reconciliation, reads, lists, posts, links, send } = await uncertainDraft(page, false);
  await expect(reconciliation).toContainText('ID ' + draftId);
  await page.context().setOffline(true);
  try {
    await expect(reconciliation).toContainText('После подключения сверка возобновится автоматически');
  } finally {
    await page.context().setOffline(false);
  }
  await expect(reconciliation).toContainText('ID ' + draftId);
  await expect(send).toHaveCount(0);
  expect(reads).toEqual([draftRoot + '/' + draftId, draftRoot + '/' + draftId]);
  expect(lists).toHaveLength(2);
  expect(posts).toHaveLength(1);
  expect(links).toHaveLength(0);
});

test('изменившаяся ревизия декларации блокирует отправку черновика до внешнего POST', async ({ page }) => {
  const { document, dialog, prepare, send, posts, links } = await draftFixture(page);
  await prepare();
  document.revision += 1;
  await send.click();
  await expect(dialog).toContainText('Декларация изменилась.');
  expect(posts).toHaveLength(0);
  expect(links).toHaveLength(0);
});

test('payload carries structured data without credentials or registration and keeps repeatable reports separate', () => {
  const document = documentFixture(); document.registrationNumber = 'PRIVATE-REGISTRATION'; document.registryUrl = 'https://example.invalid/private';
  document.workspace = { sections: {}, files: [], printOverrides: { 'Заявитель': 'Ручной текст' } };
  document.reports = [{ number: 'П-1', date: '2026-11-01', laboratoryName: 'Лаборатория', accreditationNumber: 'RA.1' }, { number: 'П-2', date: null, laboratoryName: '', accreditationNumber: '' }];
  const data = fgisPayload(document);
  expect(data.fields.find(f => f.key === 'applicant.name')?.value).toBe('ООО Заявитель');
  expect(data.fields.find(f => f.key === 'reports.1.number')?.value).toBe('П-2');
  expect(JSON.stringify(data)).not.toMatch(/PRIVATE-REGISTRATION|example.invalid|Ручной текст|accessToken/);
});

test('records the FGIS draft and locks the editor without changing local registration', async ({ page }) => {
  test.setTimeout(120_000);
  const { document, writes } = await appFixture(page);
  await page.getByRole('tab', { name: /^Публикация/ }).click();
  await page.getByRole('button', { name: 'Указать черновик ФГИС' }).click();
  const dialog = page.getByRole('dialog', { name: 'Сведения о черновике ФГИС' });
  const save = dialog.getByRole('button', { name: 'Сохранить сведения' });
  await dialog.getByLabel('ФГИС ID документа').fill('внешняя ссылка');
  await expect(save).toBeDisabled();
  await dialog.getByLabel('ФГИС ID документа').fill('12345678');
  await dialog.getByLabel('Номер, присвоенный в ФГИС').fill('ТЕСТ-1');
  await save.click();
  await expect(page.getByText('ID ФГИС 12345678', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(0);
  expect(document.workspace?.fgisDraft).toMatchObject({ documentId: '12345678', assignedNumber: 'ТЕСТ-1' });
  expect(document.status).toBe('Draft');
  expect(document.registrationNumber).toBe('');
  expect(writes.filter(path => path.includes('/fgis/'))).toEqual([`/api/firms/${id}/declarations/${id}/fgis/draft`]);
});

test('fills scoped party fields and dates, emits input changes and repeats without duplicate writes', async ({ page }) => {
  await adapter(page, `<form onsubmit="window.submitted=true;return false"><fieldset><legend>Заявитель</legend><label>ИНН<input id="a"></label></fieldset><fieldset><legend>Изготовитель</legend><label>ИНН<input id="m"></label></fieldset><label>Дата принятия декларации<input type="date" id="date"></label><button>Подписать и зарегистрировать</button></form>`);
  await page.evaluate(() => { (window as any).changes = 0; document.addEventListener('input', () => (window as any).changes++); });
  const data = payload([field('applicant.inn', 'ИНН', '7701234567', 'Заявитель'), field('manufacturer.inn', 'ИНН', '7709876543', 'Изготовитель'), field('adoptedAt', 'Дата принятия декларации', '2026-11-10', 'Декларация', 'date')]);
  expect((await fill(page, data)).fields.map(f => f.status)).toEqual(['filled', 'filled', 'filled']);
  await expect(page.locator('#a')).toHaveValue('7701234567'); await expect(page.locator('#m')).toHaveValue('7709876543'); await expect(page.locator('#date')).toHaveValue('2026-11-10');
  expect((await fill(page, data)).fields.every(f => f.status === 'unchanged')).toBe(true);
  expect(await page.evaluate(() => ({ changes: (window as any).changes, submitted: !!(window as any).submitted }))).toEqual({ changes: 3, submitted: false });
});

test('fills all TN VED codes in a native multi-select and leaves a single-value field for manual entry', async ({ page }) => {
  const data = payload([field('product.tnVed', 'Код ТН ВЭД ЕАЭС', '6202, 6201', 'Продукция', 'choice')]);
  await adapter(page, '<label>Код ТН ВЭД ЕАЭС<select id="codes" multiple><option>6201</option><option>6202</option></select></label>');
  expect((await fill(page, data)).fields[0]?.status).toBe('filled');
  await expect(page.locator('#codes')).toHaveValues(['6201', '6202']);
  expect((await fill(page, data)).fields[0]?.status).toBe('unchanged');
  await adapter(page, '<label>Код ТН ВЭД ЕАЭС<input id="code"></label>');
  expect((await fill(page, data)).fields[0]?.status).toBe('manual');
  await expect(page.locator('#code')).toHaveValue('');
});

test('transfers only current EAEU groups through exact native multi-select matches', async ({ page }) => {
  const document = documentFixture();
  document.regulations = ['ТР ТС 017/2011'];
  document.workspace = { sections: {}, files: [], productGroups: [
    { regulation: 'ТР ТС 017/2011', code: '017.002.08', name: 'Изделия костюмные' },
    { regulation: 'ТР ТС 017/2011', code: '017.002.09', name: 'Изделия плательные' },
    { regulation: 'ТР ТС 007/2011', code: '', name: 'Устаревшая группа' },
  ] };
  expect(fgisPayload(document).fields.some(item => item.key === 'product.eaeuGroups')).toBe(false);
  const groups = fgisPayload(document, true).fields.find(item => item.key === 'product.eaeuGroups')!;
  expect(groups.value).toBe('Изделия костюмные\nИзделия плательные');
  const data = payload([groups]);
  await adapter(page, '<label>Группа продукции ЕАЭС<select id="groups" multiple><option value="8">Изделия костюмные</option><option value="9">Изделия плательные</option></select></label>');
  expect((await fill(page, data)).fields[0]?.status).toBe('filled');
  await expect(page.locator('#groups')).toHaveValues(['8', '9']);
  await adapter(page, '<label>Группа продукции ЕАЭС<input id="groups"></label>');
  expect((await fill(page, data)).fields[0]?.status).toBe('manual');
  await expect(page.locator('#groups')).toHaveValue('');
});

test('preserves existing values, skips hidden and disabled fields and prevents ambiguous report matches', async ({ page }) => {
  await adapter(page, `<label>Наименование продукции<input value="Существующее"></label><fieldset disabled><label>Дополнительная информация<textarea></textarea></label></fieldset><div hidden><label>GTIN<input></label></div><label>Номер протокола<input id="report"></label>`);
  const data = payload([field('product.name', 'Наименование продукции', 'Новое'), field('additionalInfo', 'Дополнительная информация', 'Текст'), field('product.gtin', 'GTIN', '123'), field('reports.0.number', 'Номер протокола', '1', 'Протокол 1'), field('reports.1.number', 'Номер протокола', '2', 'Протокол 2')]);
  expect((await fill(page, data)).fields.map(f => f.status)).toEqual(['conflict', 'missing', 'missing', 'manual', 'manual']);
  await expect(page.locator('#report')).toHaveValue(''); await expect(page.locator('input').first()).toHaveValue('Существующее');
});

test('selects only exact dictionary options, leaves autocomplete selection to the user and checks reactive rejection', async ({ page }) => {
  await adapter(page, `<label>Схема декларирования<select><option value="">Выберите</option><option value="1">1д</option></select></label><label>Код ТН ВЭД<input role="combobox"></label><label>Дополнительная информация<input id="reactive"></label><label>Код ОКПД 2<select><option value="">Выберите</option><option>Другой код</option></select></label>`);
  await page.locator('#reactive').evaluate(element => element.addEventListener('input', () => { (element as HTMLInputElement).value = ''; }));
  const data = payload([field('scheme', 'Схема декларирования', '1д', '', 'choice'), field('product.tnVed', 'Код ТН ВЭД', '1234567890', '', 'choice'), field('additionalInfo', 'Дополнительная информация', 'Текст'), field('product.okpd2', 'Код ОКПД 2', '12.34', '', 'choice')]);
  expect((await fill(page, data)).fields.map(f => f.status)).toEqual(['filled', 'manual', 'error', 'manual']);
  await expect(page.locator('select').first()).toHaveValue('1'); await expect(page.getByRole('combobox').nth(1)).toHaveValue('');
});

test('manual field bindings validate labels and cannot silently move to another section', async ({ page }) => {
  await adapter(page, '<fieldset><legend>Заявитель</legend><label>Нестандартное название<input id="custom"></label></fieldset>');
  const binding = await page.locator('#custom').evaluate(element => (globalThis as any).ZnaqFgisForm.bind(element));
  const data = payload([field('applicant.inn', 'ИНН', '7701234567', 'Заявитель')]);
  expect((await fill(page, data)).fields[0].status).toBe('missing');
  expect((await fill(page, data, { 'applicant.inn': binding })).fields[0].status).toBe('filled');
  await page.locator('legend').evaluate(element => { element.textContent = 'Изготовитель'; });
  expect((await fill(page, data, { 'applicant.inn': binding })).fields[0].status).toBe('missing');
});

test('protocol rejects stale declarations, duplicate and unauthorized fields', async ({ page }) => {
  await page.addScriptTag({ path: path.join(extension, 'protocol.js') });
  const valid = payload([field('product.name', 'Наименование продукции', 'Тест')]);
  const validate = (data: unknown) => page.evaluate(data => { try { (globalThis as any).ZnaqFgisProtocol.validatePayload(data); return 'ok'; } catch { return 'rejected'; } }, data);
  expect(await validate(valid)).toBe('ok'); expect(await validate({ ...valid, createdAt: '2020-01-01' })).toBe('rejected');
  expect(await validate({ ...valid, fields: [...valid.fields, valid.fields[0]] })).toBe('rejected');
  expect(await validate({ ...valid, fields: [field('password', 'Пароль', 'secret')] })).toBe('rejected');
});

test('button explains installation, downloads a ZIP and blocks unsaved or protected documents', async ({ page }) => {
  await appFixture(page);
  await openExtensionTransfer(page);
  const dialog = page.getByRole('dialog'); await expect(dialog.getByRole('alert').filter({ hasText: 'Расширение не подключено' })).toBeVisible();
  await expect(dialog).toContainText('Яндекс Браузере'); await expect(dialog.getByRole('button', { name: 'Заполнить открытый раздел' })).toBeDisabled();
  const archive = await page.request.get('/fgis-extension.zip'); expect(archive.ok()).toBe(true); expect((await archive.body()).subarray(0, 4).toString('hex')).toBe('504b0304');
  await page.screenshot({ path: path.resolve('../artifacts/fgis-qa/install.png') });
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('../artifacts/fgis-qa/install-mobile.png') });
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('tab', { name: /^Данные дела/ }).click();
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Несохранённое изменение');
  await expect(await extensionTransfer(page)).toBeDisabled();
});

test('requires an explicit tab selection and refuses a stale declaration before sending its data', async ({ page }) => {
  const fixture = await appFixture(page); let fills = 0;
  await page.exposeFunction('recordFgisFill', () => { fills++; });
  await page.evaluate(() => {
    window.addEventListener('message', event => {
      if (event.data?.channel !== 'znaq-fgis-request') return;
      const data = event.data;
      if (data.action === 'fill') (window as any).recordFgisFill();
      window.postMessage({ channel: 'znaq-fgis-response', requestId: data.requestId, response: { version: 1, tabs: [{ id: 10, title: 'Кабинет 1' }, { id: 11, title: 'Кабинет 2' }] } }, location.origin);
    });
  });
  await openExtensionTransfer(page);
  const dialog = page.getByRole('dialog'); const button = dialog.getByRole('button', { name: 'Заполнить открытый раздел' });
  await expect(button).toBeDisabled(); await dialog.getByRole('combobox', { name: 'Вкладка кабинета ФГИС' }).click();
  await page.getByRole('option', { name: 'Кабинет 2 · вкладка 11' }).click(); await expect(button).toBeEnabled();
  fixture.document.revision = 4; await button.click();
  await expect(dialog).toContainText('Декларация изменилась.'); expect(fills).toBe(0);
});

for (const fixture of [{ role: 'Viewer', status: 'Draft' }, { role: 'Admin', status: 'Registered' }, { role: 'Admin', status: 'Archived' }]) {
  test(`transfer is unavailable for ${fixture.role}/${fixture.status}`, async ({ page }) => {
    const document = documentFixture(); document.status = fixture.status as Declaration['status'];
    await appFixture(page, document, fixture.role);
    await expect(await extensionTransfer(page)).toBeDisabled();
  });
}

test('only a published SRD card for the matching applicant can prefill registration', async ({ page }) => {
  const document = documentFixture();
  document.status = 'Ready';
  const fixture = await appFixture(page, document);
  const registrationNumber = 'ЕАЭС N RU Д-DE.PA10.B.12345/26';
  await page.evaluate(({ registrationNumber, applicantInn }) => {
    const cards = [
      { status: 'Черновик', applicantInn },
      { status: 'Действует', applicantInn: '7700000002' },
      { status: 'Действует', applicantInn },
    ];
    window.addEventListener('message', event => {
      const data = event.data;
      if (data?.channel !== 'znaq-fgis-request') return;
      const response = data.action === 'status' ? { tabs: [{ id: 10, title: 'Кабинет ФГИС' }] }
        : { inspection: { page: 'view', documentId: '12345678', registrationNumber, ...cards.shift() } };
      window.postMessage({ channel: 'znaq-fgis-response', requestId: data.requestId, response: { version: 1, ...response } }, location.origin);
    });
  }, { registrationNumber, applicantInn: document.applicant.inn });

  await openExtensionTransfer(page);
  const dialog = page.getByRole('dialog', { name: /^Перенести в ФГИС/ });
  const inspect = dialog.getByRole('button', { name: 'Проверить карточку ФГИС' });
  const recordRegistration = dialog.getByRole('button', { name: 'Учесть регистрацию', exact: true });
  await inspect.click();
  await expect(dialog).toContainText('Статус в ФГИС: Черновик');
  await expect(dialog).toContainText('Присвоенный номер у черновика не подтверждает регистрацию');
  await expect(dialog.getByRole('link', { name: 'Открыть карточку в ФГИС' })).toHaveAttribute('href', 'https://srd.fsa.gov.ru/srd/view/12345678');
  await expect(dialog.getByRole('button', { name: 'Связать черновик с декларацией' })).toBeEnabled();
  expect(fixture.writes.some(url => url.endsWith('/fgis/draft'))).toBe(false);
  await expect(recordRegistration).toHaveCount(0);

  await inspect.click();
  await expect(dialog).toContainText('Статус в ФГИС: Действует');
  await expect(dialog.getByRole('alert').filter({ hasText: /ИНН.*отличается|ИНН.*не совпадает/ })).toBeVisible();
  await expect(recordRegistration).toHaveCount(0);

  await inspect.click();
  await recordRegistration.click();
  const statusDialog = page.getByRole('dialog', { name: 'Учесть регистрацию документа' });
  await expect(statusDialog.getByLabel('Регистрационный номер')).toHaveValue(registrationNumber);
  expect(fixture.writes.some(url => /fgis\/send|\/status$/.test(url))).toBe(false);
});

test('publication shows the payments portal and the applicant identity', async ({ page }) => {
  const { document } = await appFixture(page);
  await page.getByRole('tab', { name: /^Публикация/ }).click();
  const panel = page.getByRole('heading', { name: 'Оплата регистрации декларации' }).locator('..');
  await expect(panel).toContainText(document.applicant.name);
  await expect(panel).toContainText(`ИНН ${document.applicant.inn}`);
  await expect(panel).toContainText(/Создать сч[её]т/);
  await expect(panel.getByRole('link', { name: 'Открыть кабинет «Платежи»' })).toHaveAttribute('href', 'https://pay.niakk.ru/');
});

test('a saved SRD draft ID locks the card and prevents replacing it from the extension', async ({ page }) => {
  const document = documentFixture();
  document.status = 'Ready';
  document.workspace = { sections: {}, files: [], fgisDraft: {
    documentId: '12345678', assignedNumber: '', recordedBy: 'Tester', recordedAtUtc: '2026-11-20T00:00:00Z',
    cabinetUrl: 'https://srd.fsa.gov.ru/srd/view/12345678/srd/common',
    registryUrl: 'https://pub.fsa.gov.ru/rds/declaration/view/12345678/common',
  } };
  const fixture = await appFixture(page, document);
  await expect(page.getByText('ID ФГИС 12345678', {exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Создать копию',exact:true})).toBeEnabled();
  await expect(page.getByRole('tab',{name:/^Публикация/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Перенести в ФГИС|Отправить черновик|Учесть регистрацию|Сохранить/})).toHaveCount(0);
  expect(fixture.writes.filter(url => /fgis|declarations/.test(url))).toEqual([]);
});

async function launchFgisExtension(extraArgs: string[] = []) {
  const folder = await mkdtemp(path.join(tmpdir(), 'znaq-fgis-test-')); const copy = path.join(folder, 'extension'); await cp(extension, copy, { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(copy, 'manifest.json'), 'utf8'));
  // Pre-grant only the local fixture host; production asks for this via the popup user gesture.
  manifest.host_permissions.push('http://127.0.0.1/*'); await writeFile(path.join(copy, 'manifest.json'), JSON.stringify(manifest));
  // Windows uses the installed target browser; CI/Linux uses bundled Chromium.
  const channel = process.env.FGIS_TEST_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium');
  const context = await chromium.launchPersistentContext(path.join(folder, 'profile'), { channel, headless: true, viewport: { width: 1440, height: 1050 }, ignoreDefaultArgs: ['--disable-extensions'],
    args: [...extraArgs, ...(channel === 'chromium' ? [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`] : ['--enable-unsafe-extension-debugging'])] });
  try {
    if (channel !== 'chromium') {
      const cdp = await context.browser()!.newBrowserCDPSession();
      await cdp.send('Extensions.loadUnpacked', { path: copy }); await cdp.detach();
    }
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    return { context, worker };
  } catch (error) {
    await context.close();
    throw error;
  }
}

test('real extension creates an incomplete draft after confirmation and retries only the local link', async () => {
  test.setTimeout(90000);
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  const endpoint = 'https://srd.fsa.gov.ru/api/v1/srd/common/declarations/draft';
  // The browser itself must not reach the registry even if the interception below stops working.
  const { context, worker } = await launchFgisExtension([
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--proxy-server=http://127.0.0.1:1',
    '--proxy-bypass-list=127.0.0.1;localhost',
  ]);
  try {
    const direct: Request[] = [];
    await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== appOrigin, async route => {
      const request = route.request();
      if (request.url() !== endpoint || request.method() !== 'POST') return route.abort();
      direct.push(request);
      return route.fulfill({ status: 201, json: { idDeclaration: draftId, privateField: 'registry-only-value' } });
    });
    await worker.evaluate(async origin => {
      const chrome = (globalThis as any).chrome;
      await chrome.storage.local.set({ appOrigins: [origin] });
      await chrome.scripting.registerContentScripts([{ id: 'draft-source', matches: ['http://127.0.0.1/*'], js: ['bridge.js'], runAt: 'document_idle' }]);
    }, appOrigin);
    const source = await context.newPage();
    const { open, dialog, posts, links, document: declaration, gets } = await draftFixture(source, { conflict: true });
    await source.evaluate(() => {
      const messages: string[] = [];
      (window as any).draftMessages = messages;
      window.addEventListener('message', ({ data }) => {
        if (data?.channel?.startsWith('znaq-fgis-')) messages.push(JSON.stringify(data));
      });
    });
    await open.click();
    await expect(dialog.getByRole('button', { name: 'Через расширение', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByLabel('Bearer-токен')).toHaveCount(0);
    const proceed = dialog.getByRole('button', { name: 'Продолжить в расширении', exact: true });
    async function reviewDraft() {
      const reviewOpened = context.waitForEvent('page');
      await proceed.click();
      const review = await reviewOpened;
      await expect(review).toHaveURL(/^chrome-extension:\/\/[a-p]{32}\/draft\.html#[a-f0-9-]+$/);
      await expect(review.locator('#body')).toContainText(declaration.product.name);
      await expect(review.locator('#token')).toHaveAttribute('type', 'password');
      return review;
    }
    const cancelled = await reviewDraft();
    await cancelled.locator('#cancel').click();
    await expect(proceed).toBeEnabled();
    expect(direct).toHaveLength(0);
    expect(links).toHaveLength(0);

    const review = await reviewDraft();
    const preview = JSON.parse(await review.locator('#body').textContent() ?? '');
    expect(preview).toMatchObject({ idDeclaration: null, idDeclScheme: null, idGroups: [], product: { fullName: declaration.product.name } });
    const readsBeforeConfirmation = gets();
    await review.locator('#token').fill('Bearer ' + draftToken);
    await expect(review.locator('#send')).toBeDisabled();
    await review.locator('#confirm').check();
    expect(direct).toHaveLength(0);
    await review.locator('#send').click();
    await expect(review.locator('#result')).toContainText(String(draftId));
    await expect(dialog).toContainText(String(draftId));
    expect(gets()).toBeGreaterThan(readsBeforeConfirmation);
    expect(direct).toHaveLength(1);
    expect(direct[0].headers().authorization).toBe('Bearer ' + draftToken);
    expect(direct[0].headers()['content-type']).toMatch(/^application\/json\b/i);
    expect(direct[0].postDataJSON()).toEqual(preview);
    expect(direct[0].postData()).not.toContain(draftToken);
    expect(direct[0].postData()).not.toContain('fixture-only-token');
    const retry = dialog.getByRole('button', { name: 'Повторить привязку' });
    await expect(retry).toBeVisible();
    expect(links).toHaveLength(1);
    await retry.click();
    await expect.poll(() => declaration.workspace?.fgisDraft?.documentId).toBe(String(draftId));
    expect(links).toHaveLength(2);
    expect(direct).toHaveLength(1);
    expect(posts).toHaveLength(0);
    const traces = await source.evaluate(() => JSON.stringify([(window as any).draftMessages, localStorage, sessionStorage]));
    expect(traces).not.toContain(draftToken);
    expect(traces).not.toContain('registry-only-value');
    expect(await worker.evaluate(async () => JSON.stringify(await (globalThis as any).chrome.storage.local.get(null)))).not.toContain(draftToken);

    // A concurrent change between opening the extension and confirming must block the POST.
    const second = await context.newPage();
    const stale = await draftFixture(second);
    await stale.open.click();
    const nextReview = context.waitForEvent('page');
    await stale.dialog.getByRole('button', { name: 'Продолжить в расширении' }).click();
    const outdated = await nextReview;
    await outdated.locator('#token').fill(draftToken);
    await outdated.locator('#confirm').check();
    stale.document.revision++;
    await outdated.locator('#send').click();
    await expect(outdated.locator('#result')).toContainText('Отправка отменена');
    await expect(stale.dialog).toContainText('Декларация изменилась');
    expect(direct).toHaveLength(1);
    expect(stale.posts).toHaveLength(0);
    expect(stale.links).toHaveLength(0);
  } finally { await context.close(); }
});

test('real extension requires a live ZNAK workspace and cancels stale draft reviews', async () => {
  test.setTimeout(90000);
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const { context, worker } = await launchFgisExtension([
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1;localhost',
  ]);
  try {
    let sends = 0;
    await context.route('https://srd.fsa.gov.ru/**', route => { sends++; return route.abort(); });
    await worker.evaluate(async origin => {
      const chrome = (globalThis as any).chrome;
      await chrome.storage.local.set({ appOrigins: [origin] });
      await chrome.scripting.registerContentScripts([{ id: 'workspace-test', matches: ['http://127.0.0.1/*'], js: ['bridge.js'], runAt: 'document_idle' }]);
    }, origin);
    const source = await context.newPage();
    await source.route(origin + '/test-source', route => route.fulfill({
      contentType: 'text/html', body: '<meta charset="utf-8"><meta name="application-name" content="ЗNAK"><p>Учебная вкладка</p>',
    }));
    await source.goto(origin + '/test-source#/declarations/' + id);
    async function status() {
      return source.evaluate(() => new Promise<{ error?: string; response?: { supportsDraft: boolean } }>((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timeout = setTimeout(() => reject(new Error('Нет ответа расширения')), 5000);
        function receive(event: MessageEvent) {
          if (event.data?.channel !== 'znaq-fgis-response' || event.data.requestId !== requestId) return;
          clearTimeout(timeout);
          window.removeEventListener('message', receive);
          resolve(event.data);
        }
        window.addEventListener('message', receive);
        window.postMessage({ channel: 'znaq-fgis-request', requestId, action: 'draft-status' }, location.origin);
      }));
    }
    expect((await status()).error).toContain('Войдите в ЗNAK');
    for (const change of ['switch', 'logout']) {
      await source.evaluate(() => { document.documentElement.dataset.znakWorkspace = crypto.randomUUID(); });
      expect((await status()).response?.supportsDraft).toBe(true);
      const pending = context.waitForEvent('page');
      await source.evaluate(({ id, change }) => {
        const requestId = crypto.randomUUID();
        const clear = () => {
          if (change === 'logout') delete document.documentElement.dataset.znakWorkspace;
          else document.documentElement.dataset.znakWorkspace = crypto.randomUUID();
        };
        window.addEventListener('message', function review({ data }) {
          if (data?.channel !== 'znaq-fgis-review' || data.requestId !== requestId) return;
          window.removeEventListener('message', review);
          clear();
          window.postMessage({ channel: 'znaq-fgis-decision', requestId, approved: true }, location.origin);
        });
        window.postMessage({
          channel: 'znaq-fgis-request', requestId, action: 'draft-create', declarationId: id, revision: 1, reference: 'Demo',
          body: JSON.stringify({ applicant: {}, manufacturer: {}, product: { fullName: 'Пример' }, documents: {},
            assignRegNumber: false, awaitForApprove: false, awaitOperatorCheck: false, declStage: { idStage: 0 } }),
        }, location.origin);
      }, { id, change });
      const review = await pending;
      await expect(review.locator('#body')).toContainText('Пример');
      await review.locator('#token').fill('dummy-fixture');
      await review.locator('#confirm').check();
      if (change === 'logout') await source.evaluate(() => { delete document.documentElement.dataset.znakWorkspace; });
      else await review.locator('#send').click();
      await expect(review.locator('#controls')).toBeHidden();
      await expect(review.locator('#token')).toHaveValue('');
      await expect(review.locator('#body')).toBeEmpty();
      await expect(review.locator('#result')).toContainText('Отправка отменена');
      await review.close();
      expect(sends).toBe(0);
    }
    expect((await status()).error).toContain('Войдите в ЗNAK');
  } finally { await context.close(); }
});

test('real extension connects the app to an existing tab, fills a draft and rejects an unpaired source', async () => {
  test.setTimeout(90000);
  const { context, worker } = await launchFgisExtension();
  try {
    // No request reaches the real registry; the target is an explicit HTML fixture.
    const html = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Черновик декларации — тест</title></head><body><form onsubmit="window.submitted=true;return false"><label>Наименование продукции<textarea id="product"></textarea></label><button type="submit">Подписать и зарегистрировать</button></form></body></html>';
    const number = 'ЕАЭС N RU Д-DE.PA10.B.12345/26';
    await context.route('https://srd.fsa.gov.ru/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      new URL(route.request().url()).pathname === '/srd/view/12345678/srd/common'
        ? `<h1>${number} от 17.11.2026 действует до 16.11.2031</h1><span>Статус: Черновик</span><span>ИНН заявителя: 7701234567</span>`
        : html,
    }));
    await context.route('https://pay.niakk.ru/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <meta charset="utf-8"><title>Кабинет «Платежи»</title>
      <header><span>16 000,50 ₽</span><div><span>ООО «Заявитель»</span><span>ИНН 7701234567</span></div></header>
      <main><h1>Создать счет</h1><form>
        <section><h2>Регистрация декларации о соответствии</h2>
          <button type="button">−</button><input aria-label="Количество в НИА" type="number" min="1" value="1"><button type="button">+</button>
          <p>1500 ₽ за единицу</p>
        </section>
        <p>Итого: 1500 ₽</p><button type="submit">Сформировать</button>
      </form></main>` }));
    const target = await context.newPage(); await target.goto('https://srd.fsa.gov.ru/srd/draft/test');
    const source = await context.newPage(); const fixture = await appFixture(source);
    await worker.evaluate(async () => {
      const chrome = (globalThis as any).chrome;
      await chrome.storage.local.set({ appOrigins: ['http://127.0.0.1:5176'] });
      await chrome.scripting.registerContentScripts([{ id: 'test-source', matches: ['http://127.0.0.1/*'], js: ['bridge.js'], runAt: 'document_idle' }]);
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1/*' });
      await chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, files: ['bridge.js'] });
    });
    await openExtensionTransfer(source);
    const dialog = source.getByRole('dialog'); const fillButton = dialog.getByRole('button', { name: 'Заполнить открытый раздел', exact: true });
    await expect(fillButton).toBeEnabled(); await fillButton.click();
    await expect(dialog).toContainText('Заполнено: 1.'); await expect(target.locator('#product')).toHaveValue('Тестовая продукция');
    expect(fixture.gets()).toBeGreaterThanOrEqual(2); expect(fixture.writes.some(url => /fgis\/send|\/status$/.test(url))).toBe(false);
    expect(await target.evaluate(() => !!(window as any).submitted)).toBe(false);
    await fillButton.click(); await expect(dialog).toContainText('Уже совпадало: 1.');
    await source.screenshot({ path: path.resolve('../artifacts/fgis-qa/transferred.png') });

    await target.goto('https://srd.fsa.gov.ru/srd/view/12345678/srd/common');
    await dialog.getByRole('button', { name: 'Проверить карточку ФГИС' }).click();
    await expect(dialog).toContainText('Статус в ФГИС: Черновик');
    await expect(dialog).toContainText(number);

    const payment = await context.newPage();
    await payment.goto('https://pay.niakk.ru/ru/main/documents/new');
    await payment.evaluate(() => {
      document.addEventListener('submit', event => {
        event.preventDefault();
        document.body.dataset.submitted = 'yes';
      });
      document.querySelector('input')?.addEventListener('change', () => { document.body.dataset.quantityChanged = 'yes'; });
    });
    await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await source.getByRole('tab', { name: /^Публикация/ }).click();
    const paymentPanel = source.getByRole('heading', { name: 'Оплата регистрации декларации' }).locator('..');
    await paymentPanel.getByRole('button', { name: 'Найти вкладки «Платежи»' }).click();
    await paymentPanel.getByRole('combobox', { name: 'Вкладка кабинета «Платежи»' }).click();
    await source.getByRole('option', { name: /Кабинет «Платежи»/ }).click();
    await paymentPanel.getByRole('button', { name: 'Прочитать баланс' }).click();
    await expect(paymentPanel).toContainText(/16\s000,50\s*₽/);
    await expect(paymentPanel).toContainText('ИНН плательщика совпадает с ИНН заявителя.');
    await paymentPanel.getByLabel('Количество деклараций').fill('3');
    await paymentPanel.getByRole('button', { name: 'Заполнить счёт в кабинете' }).click();
    await expect(paymentPanel).toContainText('Количество заполнено.');
    await expect(payment.getByLabel('Количество в НИА')).toHaveValue('3');
    await expect(payment.locator('body')).toHaveAttribute('data-quantity-changed', 'yes');
    await expect(payment.locator('body')).not.toHaveAttribute('data-submitted', 'yes');

    await openExtensionTransfer(source);
    // A same-host sibling on another port must not inherit the paired origin's access.
    await context.route('http://127.0.0.1:5177/**', route => route.fulfill({ body: '<!doctype html><title>Unpaired source</title>' }));
    const unpaired = await context.newPage(); await unpaired.goto('http://127.0.0.1:5177/');
    // A marker alone must not grant a different origin access.
    await unpaired.evaluate(() => { document.documentElement.dataset.znakWorkspace = crypto.randomUUID(); });
    await worker.evaluate(async () => {
      const chrome = (globalThis as any).chrome;
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1/*' });
      const unpairedTab = tabs.find((tab: { url: string }) => new URL(tab.url).origin === 'http://127.0.0.1:5177');
      await chrome.scripting.executeScript({ target: { tabId: unpairedTab.id }, files: ['bridge.js'] });
    });
    const denied = await unpaired.evaluate(() => new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('No denial from the extension.')), 5000);
      window.addEventListener('message', event => {
        if (event.data?.channel !== 'znaq-fgis-response' || event.data.requestId !== 'unpaired-test') return;
        window.clearTimeout(timer);
        resolve(event.data.error);
      });
      window.postMessage({ channel: 'znaq-fgis-request', action: 'status', requestId: 'unpaired-test' }, location.origin);
    }));
    expect(denied).toContain('Подключите эту вкладку ЗNAK');
    await worker.evaluate(async () => { await (globalThis as any).chrome.storage.local.set({ appOrigins: [] }); });
    await dialog.getByRole('button', { name: 'Обновить список вкладок', exact: true }).click();
    await expect(dialog).toContainText('Подключите эту вкладку ЗNAK через значок расширения.');
  } finally { await context.close(); }
});
test('сохранённые правки и коды справочников попадают в один запрос черновика', async ({ page }) => {
  const { document, dialog, prepare, send, verify, posts, links } = await draftFixture(page);
  const localPath = `/api/firms/${id}/declarations/${id}`;
  let saves = 0;
  await page.route(url => url.pathname === localPath, async route => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.fallback();
    expect(request.postData() ?? '').not.toContain(draftToken);
    expect(request.headers().authorization).toBe('Bearer fixture-only-token');
    saves++;
    Object.assign(document, request.postDataJSON(), { revision: document.revision + 1 });
    return route.fulfill({ json: document });
  });
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Изменённая декларация');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await prepare();
  expect(saves).toBe(1);
  await expect(dialog).toContainText('Изменённая декларация');
  await dialog.getByText(/Коды справочников ФГИС/).click();
  const scheme = dialog.getByLabel('Схема декларирования · ID');
  await scheme.fill('2д');
  await expect(send).toBeDisabled();
  await scheme.fill('11');
  await dialog.getByLabel('Технические регламенты · ID').fill('34, 35');
  await dialog.getByText('Тело запроса POST /draft').click();
  await expect(dialog.locator('pre')).toContainText('"idDeclScheme": 11');
  await expect(dialog.locator('pre')).not.toContainText(draftToken);
  await page.setViewportSize({width:390,height:844});
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await send.click();
  await expect(verify).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].postDataJSON()).toMatchObject({ idDeclaration: null, idDeclScheme: 11, idTechnicalReglaments: [34, 35] });
  expect(links).toHaveLength(1);
  expect(saves).toBe(1);
  await dialog.getByRole('button', {name: 'Закрыть'}).click();
  await expect(page.getByRole('button', { name:'Отправить черновик во ФГИС' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Изменённая декларация', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toBeEnabled();
  expect(posts).toHaveLength(1);
});
