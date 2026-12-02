import { expect, test, type Page } from '@playwright/test';
import type { FiscalConnection, FiscalDocument, FiscalInput, TaxKind } from '../src/tax/taxApi';

const firmId = '11111111-1111-4111-8111-111111111111';
const boxId = '22222222-2222-4222-8222-222222222222';
const docId = '33333333-3333-4333-8333-333333333333';
const receiptId = '44444444-4444-4444-8444-444444444444';
const syntheticOperatorUrl = 'https://test.kontur.ru/fixture';
async function fixture(page: Page, role = 'Admin') {
  const connection: FiscalConnection = { profile:'Sandbox', senderInn:'7707083893',senderKpp:'770401001',diadocReady:true,externReady:true,diadocBoxId:boxId,externAccountId:firmId,externInn:'7707083893',externKpp:'770501001' };
  let doc: FiscalDocument | undefined;
  let input: FiscalInput | null = null;
  let savedSettings: Record<string,string> | undefined;
  let failReport = true;
  const exchanges: number[] = [];
  const diadocRequests: Record<string, unknown>[] = [];
  const diadocDocument = {
    messageId: docId, entityId: receiptId, fileName: 'Договор.pdf', title: 'Входящий договор',
    type: 'Nonformalized', counterparty: 'Контрагент', dateUtc: '2026-12-01T10:00:00Z', status: 'Доставлен',
  };
  const root = '/api/firms/' + firmId + '/tax';
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname;
    const method = request.method(), json = (value:unknown,status=200) => route.fulfill({ json:value,status });
    if(p === '/api/auth/refresh') return json({ accessToken:'test-session', expiresAt:'2099-01-01T00:00:00Z', user:{id:boxId,userName:'tax-test',displayName:'Тест',firms:[{id:firmId,name:'Тестовая компания',role}]} });
    if(p === root + '/connection') return json(connection);
    if(p === root + '/connection/profile') { connection.profile = request.postDataJSON().profile; return json(connection); }
    if(p.startsWith(root + '/connection/')) { savedSettings = request.postDataJSON(); return json(connection); }
    if (p.startsWith(root + '/diadoc/')) {
      expect(url.searchParams.get('profile')).toBe(connection.profile);
      expect(url.searchParams.get('boxId')).toBe(boxId);
      if (p.endsWith('/boxes')) return json({ items: [{ boxId, title: 'Ящик компании', inn: connection.senderInn, kpp: connection.senderKpp }] });
      if (p.endsWith('/content')) {
        expect(url.searchParams.get('messageId')).toBe(docId);
        expect(url.searchParams.get('entityId')).toBe(receiptId);
        return route.fulfill({ contentType: 'application/octet-stream', body: 'original' });
      }
      if (method === 'POST') {
        diadocRequests.push(request.postDataJSON());
        return diadocRequests.length === 1
          ? json({ messageId: null, entityId: null, retryAfterSeconds: 1 }, 202)
          : json({ messageId: docId, entityId: receiptId, retryAfterSeconds: null });
      }
      if (url.searchParams.get('direction') === 'outbound') {
        const items = diadocRequests.length === 2 ? [{ ...diadocDocument, title: 'Отправленный договор' }] : [];
        return json({ items, nextCursor: null, totalCount: items.length });
      }
      const cursor = url.searchParams.get('cursor');
      if (cursor) {
        expect(cursor).toBe('page+/=2');
        return json({ items: [{ ...diadocDocument, title: 'Документ на второй странице' }], nextCursor: null, totalCount: 2 });
      }
      return json({ items: [diadocDocument], nextCursor: 'page+/=2', totalCount: 2 });
    }
    if(p === root + '/documents' && method === 'POST'){
      const body: FiscalInput = request.postDataJSON(); input = body;
      doc = { id:docId,kind:body.kind,title:body.title,dealId:body.dealId,fileName:body.fileName,recipient:body.recipient,state:'Draft',operatorStatus:'',webUrl:'',profile:connection.profile,version:1,updatedAtUtc:'2026-12-01T08:30:00Z',editable:true,receipts:[] }; return json(doc);
    }
    if(p === root + '/documents') {
      const items = doc && doc.kind === url.searchParams.get('kind') ? [doc] : [];
      return json({ items, page:1, pageSize:20, total:items.length });
    }
    if(doc && p === root + '/documents/' + doc.id && method === 'PUT') {
      expect(request.postDataJSON().version).toBe(doc.version);
      doc.title = request.postDataJSON().title; doc.version++; return route.fulfill({status:204});
    }
    if(doc && p === root + '/documents/' + doc.id && method === 'DELETE') {
      expect(Number(url.searchParams.get('version'))).toBe(doc.version); doc=undefined; return route.fulfill({status:204});
    }
    if(doc && p.endsWith('/' + doc.id + '/send')) {
      exchanges.push(request.postDataJSON().version); expect(request.postDataJSON().version).toBe(doc.version); doc.version+=2; doc.editable=false;
      if(doc.kind === 'report' && failReport) { failReport=false; return json({ detail:'Оператор временно недоступен.' },502); }
      doc.state = doc.kind === 'upd' ? 'Sent' : 'AtOperator'; doc.webUrl = doc.kind === 'report' ? syntheticOperatorUrl : '';
      return json(doc);
    }
    if(doc && p.endsWith('/' + doc.id + '/sync')) {
      expect(request.postDataJSON().version).toBe(doc.version); doc.version+=2;
      doc.state='Warning'; doc.operatorStatus='Завершено с предупреждением'; doc.receipts=[{id:receiptId,name:'Извещение.xml',type:'fixture',canDownload:true}]; return json(doc);
    }
    if(p.endsWith('/file') || p.endsWith('/receipts/' + receiptId)) return route.fulfill({body:'fixture', contentType:'application/octet-stream'});
    return json({ items:[], page:1, pageSize:20, total:0, unreadCount:0 });
  });
  return { input: () => input, settings: () => savedSettings, exchanges, connection, diadocRequests };
}
async function draft(page: Page, kind: TaxKind) {
  await page.goto('/#/tax?tab=' + kind);
  const label = kind === 'upd' ? 'Новый УПД' : 'Новый отчёт';
  await page.getByRole('button', {name:label}).click();
  const dialog = page.getByRole('dialog',{name:label});
  await dialog.getByLabel('Название документа').fill('Документ для проверки');
  await dialog.getByLabel(kind === 'upd' ? 'GUID ящика покупателя в Диадоке' : 'Код ИФНС').fill(kind === 'upd' ? boxId : '7704');
  await dialog.locator('input[type=file]').first().setInputFiles({name:'fixture.xml',mimeType:'application/xml',buffer:Buffer.from('<Файл ИдФайл="fixture" />')});
  if(kind === 'upd'){
    await expect(dialog.getByRole('button',{name:'Сохранить черновик'})).toBeDisabled();
    await dialog.locator('input[type=file]').nth(1).setInputFiles({name:'fixture.sig',mimeType:'application/octet-stream',buffer:Buffer.from('fixture-signature')});
  }
  await dialog.getByRole('button',{name:'Сохранить черновик'}).click();
  await page.getByRole('button',{name:/Документ для проверки.*Черновик/}).click();
}

test('report upload, confirmed Extern handoff, retry on a new version, warnings and receipts', async ({page}) => {
  const data = await fixture(page);
  await draft(page,'report');
  expect(data.input()).toMatchObject({kind:'report',recipient:'7704',signatureBase64:null});
  const label='Передать в Экстерн', button=page.getByRole('button',{name:label,exact:true});
  await button.click();
  const confirm=page.getByRole('dialog',{name:label});
  await expect(confirm).toContainText('Песочница');
  await expect(confirm).toContainText('ИФНС · 7704');
  expect(data.exchanges).toHaveLength(0);
  await confirm.getByRole('button',{name:label}).click();
  await expect(page.getByText('Оператор временно недоступен.')).toBeVisible();
  await button.click(); await confirm.getByRole('button',{name:label}).click();
  await expect(page.getByRole('link',{name:'Открыть в Экстерне'})).toHaveAttribute('href',syntheticOperatorUrl);
  expect(data.exchanges).toEqual([1,3]);
  await page.getByRole('button',{name:'Запросить статус'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Запросить статус'}).click();
  await expect(page.getByText('Есть предупреждение', {exact:true})).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:'Скачать квитанцию'}).click()]);
  expect(download.suggestedFilename()).toBe('Извещение.xml');
  await page.setViewportSize({width:390,height:844}); expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('UPD preserves signature and original, supports rename/delete and confirms recipient before sending', async ({page}) => {
  const data = await fixture(page);
  await draft(page,'upd');
  expect(data.input()?.signatureBase64).toBe(Buffer.from('fixture-signature').toString('base64'));
  const [file] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Скачать подпись'}).click()]); expect(file.suggestedFilename()).toBe('fixture.xml.sig');
  await page.getByRole('button',{name:'Переименовать'}).click();
  const rename = page.getByRole('dialog',{name:'Переименовать'}); await rename.getByLabel('Название документа').fill('Передаточный документ'); await rename.getByRole('button',{name:'Переименовать'}).click();
  await expect(page.getByText('Передаточный документ',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Удалить черновик'}).click(); await page.getByRole('dialog').getByRole('button',{name:'Удалить черновик'}).click();
  await expect(page.getByRole('heading',{name:'УПД пока нет'})).toBeVisible();
  await draft(page,'upd'); await page.getByRole('button',{name:'Отправить УПД'}).click();
  const confirm=page.getByRole('dialog',{name:'Отправить УПД'}); await expect(confirm).toContainText(boxId);
  await confirm.getByRole('button',{name:'Отмена'}).click(); expect(data.exchanges).toEqual([]);
  await page.getByRole('button',{name:'Отправить УПД'}).click(); await confirm.getByRole('button',{name:'Отправить УПД'}).click();
  await expect(page.getByText('Передан',{exact:true})).toBeVisible(); expect(data.exchanges).toEqual([1]);
});
test('both operator connections and profile are editable only by administrators', async ({page}) => {
  const data=await fixture(page); await page.goto('/#/tax?tab=settings');
  const edit = page.getByRole('button',{name:'Изменить реквизиты'});
  await edit.nth(1).click(); const extern=page.getByRole('dialog',{name:'Подключение Экстерна'});
  await expect(extern.getByLabel('КПП отправителя')).toHaveValue('770501001'); await extern.getByLabel('Токен доступа').fill('fixture-token');
  await extern.locator('input[type=file]').setInputFiles({name:'public.cer',mimeType:'application/octet-stream',buffer:Buffer.from('synthetic-certificate')});
  await extern.getByRole('button',{name:'Сохранить реквизиты'}).click(); await expect(extern).toBeHidden();
  expect(data.settings()).toMatchObject({accountId:firmId,token:'fixture-token',certificateBase64:Buffer.from('synthetic-certificate').toString('base64')});
  await edit.first().click(); const diadoc=page.getByRole('dialog',{name:'Подключение Диадока'}); await expect(diadoc.getByLabel('Токен доступа')).toHaveValue('');
  await diadoc.getByRole('button',{name:'Сохранить реквизиты'}).click(); await expect(diadoc).toBeHidden(); expect(data.settings()?.token).toBe('');
  await page.getByRole('combobox',{name:'Контур для новых документов'}).click(); await page.getByRole('option',{name:'Рабочий контур'}).click();
  await page.getByRole('button',{name:'Применить контур'}).click(); await expect.poll(()=>data.connection.profile).toBe('Production');
  await page.unrouteAll({behavior:'wait'}); await fixture(page,'Viewer'); await page.reload();
  await expect(page.getByRole('heading',{name:'Подключения компании'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Изменить реквизиты'})).toHaveCount(0); await expect(page.getByRole('button',{name:'Применить контур'})).toHaveCount(0);
});

test('Diadoc pages, downloads and confirms a signed send before retrying the pending operation', async ({ page }) => {
  const data = await fixture(page);
  await page.goto('/#/tax?tab=diadoc');
  await expect(page.getByRole('heading', { name: 'Диадок', exact: true })).toBeVisible();
  await expect(page.getByText('Входящий договор')).toBeVisible();
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(page.getByText('Документ на второй странице')).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Скачать Договор.pdf' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Договор.pdf');
  await page.getByRole('button', { name: 'Исходящие', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Нет исходящих документов' })).toBeVisible();

  await page.getByRole('button', { name: 'Новый документ', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Новый документ' });
  await dialog.getByLabel('GUID ящика получателя').fill(receiptId);
  const files = dialog.locator('input[type=file]');
  await files.nth(0).setInputFiles({ name: 'Договор.pdf', mimeType: 'application/pdf', buffer: Buffer.from('original') });
  const next = dialog.getByRole('button', { name: 'Продолжить' });
  await expect(next).toBeDisabled();
  await files.nth(1).setInputFiles({ name: 'Договор.pdf.sig', mimeType: 'application/octet-stream', buffer: Buffer.from('signature') });
  await dialog.getByRole('checkbox', { name: 'Запросить ответную подпись' }).check();
  await next.click();
  await expect(dialog).toContainText('Песочница');
  await expect(dialog).toContainText(receiptId);
  expect(data.diadocRequests).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Отправить в Диадок' }).click();
  await expect(dialog).toContainText('Диадок обрабатывает отправку');
  await dialog.getByRole('button', { name: 'Проверить отправку' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Отправленный договор')).toBeVisible();
  expect(data.diadocRequests).toHaveLength(2);
  expect(data.diadocRequests[0]).toEqual({
    recipientBoxId: receiptId, fileName: 'Договор.pdf', contentBase64: Buffer.from('original').toString('base64'),
    signatureBase64: Buffer.from('signature').toString('base64'), needRecipientSignature: true,
  });
  expect(data.diadocRequests[1]).toEqual(data.diadocRequests[0]);
});

test('Diadoc viewers can read documents and find the connection settings', async ({ page }) => {
  const data = await fixture(page, 'Viewer');
  await page.goto('/#/tax?tab=diadoc');
  await expect(page.getByText('Входящий договор')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Новый документ', exact: true })).toHaveCount(0);
  data.connection.diadocReady = false;
  await page.reload();
  await expect(page.getByText(/Администратор компании может указать реквизиты/)).toBeVisible();
  await page.getByRole('link', { name: 'Подключение Диадока' }).click();
  await expect(page.getByRole('heading', { name: 'Подключения компании' })).toBeVisible();
});
