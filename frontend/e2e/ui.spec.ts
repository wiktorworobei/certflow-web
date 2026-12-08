import { createDeclarationDraft, openDeclarationPart, organizationLookupSurface, printLayoutFixture } from './declaration-builder-helpers';
// Isolated UI checks with explicit fixtures. Full-stack tests are in app.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { installCertificatePluginFixture } from './certificate-plugin-fixture';
import type { NormativeDocument } from '../src/normativeApi';
import { emptyDeclaration, type Declaration } from '../src/types';
import { emptyDirection, emptyEvidence } from '../src/evidenceTypes';
import { emptyWorkspace } from '../src/workspaceTypes';

test('adds a list of test protocols with a shared date and laboratory direction', async ({ page }) => {
  test.setTimeout(120000);
  const direction = {
    ...emptyDirection(), number: 'Л-01', laboratoryName: 'Испытательная лаборатория', accreditationNumber: 'RA.TEST',
  };
  const fixture = await fixtures(page, false, {
    reports: [{ number: 'Ранее внесённый', date: '2026-11-02', laboratoryName: 'Другая лаборатория', accreditationNumber: '' }],
    evidence: { ...emptyEvidence(), directions: [direction] },
  });
  await login(page);
  await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
  await openDeclarationPart(page, 'Отбор / Испытания (ПИ) / Анализ пр-ва');
  await page.getByRole('button', { name: 'Внести протоколы по направлению', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Внести протоколы списком' });
  await dialog.getByLabel('Номера протоколов').fill(' ИП-1, ИП-2\nИП 3\nИП-1 ');
  const add = dialog.getByRole('button', { name: 'Добавить протоколы', exact: true });
  await expect(add).toBeDisabled();
  await dialog.getByLabel('Общая дата протоколов').fill('2026-11-10');
  await add.click();
  await expect(dialog).toBeHidden();
  const numbers = page.getByLabel('Номер протокола', { exact: true });
  await expect(numbers).toHaveCount(4);
  await expect(numbers.nth(3)).toHaveValue('ИП 3');
  await page.getByRole('button', { name: 'Внести протоколы по направлению', exact: true }).click();
  await dialog.getByLabel('Номера протоколов').fill('ИП-2');
  await dialog.getByLabel('Общая дата протоколов').fill('2026-11-10');
  await expect(dialog.getByRole('alert')).toContainText('Уже добавлено');
  await expect(add).toBeDisabled();
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.reports).toMatchObject([
    { number: 'Ранее внесённый' },
    ...['ИП-1', 'ИП-2', 'ИП 3'].map(number => ({
      number, date: '2026-11-10', laboratoryName: 'Испытательная лаборатория', accreditationNumber: 'RA.TEST',
      details: { directionId: direction.id, scopeConfirmed: false },
    })),
  ]);
});

test('normative field keeps selected and manually entered values', async ({ page }) => {
  const fixture = await fixtures(page);
  await page.route('**/normative-documents**', route => route.fulfill({ json: { items: [{ designation: 'ГОСТ ТЕСТ-1', name: 'Тест', status: 'Не проверен' }], total: 1, page: 1, pageSize: 50 } }));
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await openDeclarationPart(page,'ГОСТы/Тех.регламент');
  const field = page.getByRole('combobox', { name: 'Технические регламенты / стандарты', exact: true });
  const group = page.getByRole('group', { name: 'Регламенты и стандарты декларации' });
  await field.fill('ТЕСТ'); await page.getByRole('option', { name: /ГОСТ ТЕСТ-1/ }).click();
  await expect(group.locator('.MuiAutocomplete-tag')).toHaveCount(1);
  await field.fill('ТР вручную');
  await expect(group.locator('.MuiAutocomplete-tag')).toHaveCount(1);
  await field.press('Enter');
  await expect(group.locator('.MuiAutocomplete-tag')).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Проверка нормативных документов');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.regulations).toEqual(['ГОСТ ТЕСТ-1 «Тест»', 'ТР вручную']);
});

test('normative directory imports a selected source result, preserves edits on refresh and supplies a declaration', async ({ page }) => {
  test.setTimeout(60000);
  await fixtures(page);
  const source = { sourceKey: 'gost:11111111-1111-4111-8111-111111111111', kind: 'Standard' as const, designation: 'ГОСТ ТЕСТ-2026', name: 'Масла моторные. Тестовая запись', status: 'Действует', sourceUrl: 'https://protect.gost.ru/gost/details/11111111-1111-4111-8111-111111111111' };
  let rows: NormativeDocument[] = []; let sourceFailure = false; const imports: Record<string, unknown>[] = [];
  await page.route('**/normative-documents**', async route => {
    const request = route.request(); const url = new URL(request.url()); const operation = url.pathname.split('/normative-documents')[1].replace(/^\//, '');
    const json = (value: unknown, status = 200) => route.fulfill({ json: value, status });
    if (operation === 'source') return sourceFailure ? json({ detail: 'Каталог Росстандарта недоступен. Повторите позже.' }, 503) : json({ items: [source], total: 1, page: 1, pageSize: 20, checkedAt: '2026-11-03T09:00:00Z', provider: 'Росстандарт · публичный каталог' });
    if (operation === 'import') {
      imports.push(request.postDataJSON()); const existing = rows.some(x => x.sourceKey === source.sourceKey);
      if (!existing) rows.push({ ...source, id: 'normative-1', firmId: '11111111-1111-4111-8111-111111111111', notes: '', sourceProvider: 'Росстандарт · публичный каталог', sourceDesignation: source.designation, sourceName: source.name, sourceStatus: source.status, sourceCheckedAt: '2026-11-03T09:00:00Z', isManuallyEdited: false, updatedAt: '2026-11-03T09:00:00Z', updatedBy: 'SuperViktor', revision: 'revision-1' });
      return json({ added: existing ? 0 : 1, existing: existing ? 1 : 0 });
    }
    if (operation === 'normative-1/refresh') { rows[0] = { ...rows[0], sourceStatus: 'Заменен', sourceCheckedAt: '2026-11-03T10:00:00Z', revision: 'revision-3' }; return json(rows[0]); }
    if (operation === 'normative-1' && request.method() === 'PUT') { rows[0] = { ...rows[0], ...request.postDataJSON(), isManuallyEdited: true, revision: 'revision-2' }; return json(rows[0]); }
    if (operation === 'normative-1' && request.method() === 'DELETE') { rows = []; return route.fulfill({ status: 204 }); }
    const term = (url.searchParams.get('query') ?? '').toLocaleLowerCase('ru');
    const items = rows.filter(x => `${x.designation} ${x.name}`.toLocaleLowerCase('ru').includes(term));
    return json({ items, total: items.length, page: 1, pageSize: 25 });
  });
  await login(page); await page.goto('/#/directories');
  await page.getByRole('tab', { name: 'ГОСТы и техрегламенты', exact: true }).click();
  await expect(page).toHaveURL(/tab=standards/);
  await expect(page.getByRole('button', { name: 'Добавить лабораторию' })).toBeHidden();
  await page.getByRole('button', { name: 'Загрузить из Росстандарта', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Загрузка из каталога Росстандарта', exact: true });
  await dialog.getByLabel('Обозначение или название').fill('ТЕСТ-2026');
  await dialog.getByRole('button', { name: 'Найти в Росстандарте', exact: true }).click();
  await dialog.getByRole('button', { name: 'Сохранить в справочник', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Добавлено: 1');
  expect(imports[0]).toEqual({ kind: 'Standard', query: 'ТЕСТ-2026', page: 1, sourceKeys: [source.sourceKey] });
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.getByText(source.designation, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Изменить', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Редактирование нормативного документа', exact: true });
  await dialog.getByLabel('Наименование нормативного документа').fill('Моё описание моторных масел');
  await dialog.getByLabel('Примечание').fill('Проверить применимость перед выпуском');
  await dialog.getByRole('button', { name: 'Сохранить документ', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Обновить сведения', exact: true }).click();
  await expect(page.getByText(/Статус в источнике: Заменен/)).toBeVisible();
  await expect(page.getByText('Моё описание моторных масел', { exact: true })).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'normative-directory-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'normative-directory-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await openDeclarationPart(page,'ГОСТы/Тех.регламент');
  const field = page.getByRole('combobox', { name: 'Технические регламенты / стандарты', exact: true });
  await field.fill('моторных');
  await page.getByRole('option', { name: /ГОСТ ТЕСТ-2026/ }).click();
  await expect(page.getByRole('group', { name: 'Регламенты и стандарты декларации' }).locator('.MuiAutocomplete-tag')).toHaveCount(1);
  await expect(page.getByText('ГОСТ ТЕСТ-2026 «Моё описание моторных масел»', { exact: true })).toBeVisible();
  await field.fill('ТР вручную'); await field.press('Enter');
  await expect(page.getByText('ТР вручную', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Проверка справочника ГОСТов');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page).toHaveURL(/declarations\/44444444/);
  await page.goto('/#/directories?tab=standards');
  sourceFailure = true;
  await page.getByRole('button', { name: 'Загрузить из Росстандарта', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Загрузка из каталога Росстандарта', exact: true });
  await dialog.getByLabel('Обозначение или название').fill('недоступный');
  await dialog.getByRole('button', { name: 'Найти в Росстандарте', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('недоступен');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.getByText('Моё описание моторных масел', { exact: true })).toBeVisible();
});

test('normative directory lets a user create and remove a manual technical regulation', async ({ page }) => {
  await fixtures(page); let row: Record<string, unknown> | null = null;
  await page.route('**/normative-documents**', route => {
    const request = route.request();
    if (request.method() === 'POST') { row = { ...request.postDataJSON(), id: 'manual-normative', firmId: '11111111-1111-4111-8111-111111111111', sourceKey: null, isManuallyEdited: true, revision: 'revision-1' }; return route.fulfill({ json: row }); }
    if (request.method() === 'DELETE') { row = null; return route.fulfill({ status: 204 }); }
    return route.fulfill({ json: { items: row ? [row] : [], total: row ? 1 : 0, page: 1, pageSize: 25 } });
  });
  await login(page); await page.goto('/#/directories?tab=standards');
  await page.getByRole('button', { name: 'Добавить вручную', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Новый нормативный документ', exact: true });
  await editor.getByLabel('Тип документа').click(); await page.getByRole('option', { name: 'Технический регламент', exact: true }).click();
  await editor.getByRole('textbox', { name: /^Обозначение/ }).fill('ТР ТЕСТ 01');
  await editor.getByLabel('Наименование нормативного документа').fill('Ручной регламент');
  await editor.getByRole('button', { name: 'Сохранить документ', exact: true }).click();
  await expect(editor).toBeHidden(); await expect(page.getByText('Ручной регламент', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  const removal = page.getByRole('dialog', { name: 'Удалить документ из справочника?', exact: true });
  await expect(removal).toContainText('ранее сохранённых декларациях сохранятся');
  await removal.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByText('Ручной регламент', { exact: true })).toBeHidden();
});

test('certificate authentication signs the server challenge, shows verification errors and retries', async ({ page }) => {
  const fixture = await fixtures(page); await installCertificatePluginFixture(page);
  const content = 'CertFlow certificate authentication\nPurpose: login\nNonce: synthetic-unique-server-value';
  let fail = true; const proofs: Record<string, unknown>[] = [];
  await page.route('**/api/auth/certificate/challenge', route => route.fulfill({ json: { id: 'certificate-challenge', content, expiresAt: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/auth/certificate/login', route => {
    proofs.push(route.request().postDataJSON());
    return fail ? route.fulfill({ status: 503, json: { detail: 'Установите серверный КриптоПро CAdESCOM.' } }) : route.fulfill({ json: fixture.authenticate() });
  });
  await page.goto('/'); await page.getByRole('tab', { name: 'По ЭЦП', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти по ЭЦП', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Найти сертификаты', exact: true }).click();
  await expect(page.getByRole('combobox', { name: /^Сертификат ЭЦП/ })).toContainText('Тестовый пользователь');
  await page.getByRole('button', { name: 'Войти по ЭЦП', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Установите серверный КриптоПро CAdESCOM.');
  expect(proofs[0]).toEqual({ challengeId: 'certificate-challenge', signature: 'synthetic-certificate-proof' });
  expect(await page.evaluate(() => (window as unknown as Record<string, string[]>).certificateSignedMessages)).toEqual([content]);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'certificate-login-desktop.png'), fullPage: true, animations: 'disabled' });
  fail = false; await page.getByRole('button', { name: 'Войти по ЭЦП', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Общий обзор' })).toBeVisible();
  expect(proofs).toHaveLength(2);
});

test('certificate authentication profile links with password and allows removing a credential', async ({ page }) => {
  await fixtures(page); await installCertificatePluginFixture(page);
  const content = 'CertFlow certificate authentication\nPurpose: link';
  const credential = { id: 'credential-1', thumbprint: 'A'.repeat(40), subject: 'CN=Тестовый пользователь', issuer: 'CN=Тестовый УЦ', validFrom: '2026-01-01T00:00:00Z', validUntil: '2099-01-01T00:00:00Z', createdAt: '2026-11-02T00:00:00Z' };
  let linked = false; let removed = false; const requests: Record<string, unknown>[] = [];
  await page.route('**/api/auth/certificates/', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: linked ? [credential] : [] });
    const body = route.request().postDataJSON(); requests.push(body);
    if (body.currentPassword !== 'test12345-') return route.fulfill({ status: 400, json: { detail: 'Текущий пароль неверен.' } });
    linked = true; return route.fulfill({ json: credential });
  });
  await page.route('**/api/auth/certificates/challenge', route => route.fulfill({ json: { id: 'link-challenge', content, expiresAt: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/auth/certificates/credential-1/remove', route => { removed = true; return route.fulfill({ status: 204 }); });
  await login(page); await page.goto('/#/settings?tab=profile');
  await page.getByRole('button', { name: 'Привязать сертификат', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Привязать сертификат ЭЦП', exact: true });
  await dialog.getByRole('button', { name: 'Найти сертификаты', exact: true }).click();
  await dialog.getByLabel('Текущий пароль').fill('wrong');
  await dialog.getByRole('button', { name: 'Привязать', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Текущий пароль неверен.');
  await dialog.getByLabel('Текущий пароль').fill('test12345-');
  await dialog.getByRole('button', { name: 'Привязать', exact: true }).click();
  await expect(dialog).toBeHidden(); await expect(page.getByText('Привязан', { exact: true })).toBeVisible();
  expect(requests[1]).toEqual({ challengeId: 'link-challenge', signature: 'synthetic-certificate-proof', currentPassword: 'test12345-' });
  expect(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain('test12345-');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'certificate-profile-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Отвязать', exact: true }).click();
  const removal = page.getByRole('dialog', { name: 'Отвязать сертификат ЭЦП', exact: true });
  await expect(removal).toContainText('Все ваши сеансы будут завершены');
  await removal.getByLabel('Текущий пароль').fill('test12345-');
  await removal.getByRole('button', { name: 'Отвязать и выйти', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти в ЗNAK', exact: true })).toBeVisible();
  expect(removed).toBe(true);
});

test('certificate authentication fits phones and keeps password login available when plugin is missing', async ({ page }) => {
  await fixtures(page); await installCertificatePluginFixture(page, true);
  await page.goto('/'); await page.getByRole('tab', { name: 'По ЭЦП', exact: true }).click();
  await page.getByRole('button', { name: 'Найти сертификаты', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('КриптоПро недоступен');
  for (const width of [320, 390, 844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'certificate-login-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('tab', { name: 'По паролю', exact: true }).click();
  await page.getByRole('textbox', { name: 'Логин', exact: true }).fill('SuperViktor');
  await page.getByLabel('Пароль', { exact: true }).fill('test12345-');
  await page.getByRole('button', { name: 'Войти в ЗNAK', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Общий обзор' })).toBeVisible();
});

test('laboratory registry keeps the CSV source and confirms manual changes before saving', async ({ page }) => {
  await fixtures(page);
  const firmId='11111111-1111-4111-8111-111111111111';
  const original={key:'Россия:123',rowNumber:2,recordKind:'Laboratory',country:'Россия',nationalId:'123',name:'Испытательная лаборатория из CSV',registryStatus:'действует',accreditationStatus:'действует',accreditationNumber:'RA.TEST.21',registeredAt:'2020-01-15',validUntil:null,legalAddress:'Юридический адрес из CSV',activityAddress:'Адрес испытаний из CSV',headName:'Руководитель CSV',phone:'+7 111 000-00-00',scope:'Масла и смазочные материалы; ТР ТС 030/2012',registryUrl:''};
  let lab={id:'88888888-8888-4888-8888-888888888888',firmId,name:original.name,accreditationNumber:original.accreditationNumber,address:original.activityAddress,recordKind:'Laboratory',revision:randomUUID(),details:{country:original.country,type:'Accredited',accreditationStatus:'Active',validFrom:original.registeredAt,validUntil:null,scope:original.scope,registryUrl:'',phone:original.phone,email:'',manuallyCheckedAt:null,verificationNote:'',nationalRegistryId:original.nationalId,registryStatus:original.registryStatus,headName:original.headName,legalAddress:original.legalAddress,shortName:''},registrySource:{fileName:'conformityAuthority.CSV',sha256:'fixture-sha',importedAtUtc:'2026-10-29T12:00:00Z',original},manuallyEditedFields:[] as string[]};
  const writes: Record<string,unknown>[]=[];
  await page.route('**/laboratories/**',route=>{
    const request=route.request();const url=new URL(request.url());
    if(request.method()==='PUT'){
      const body=request.postDataJSON();writes.push(body);lab={...lab,...body,revision:randomUUID(),registrySource:lab.registrySource,manuallyEditedFields:['details.phone','details.shortName']};
      return route.fulfill({json:lab});
    }
    const items=url.pathname.includes(firmId)?[lab]:[];
    return route.fulfill({json:{items,total:items.length,page:1,pageSize:25}});
  });
  await login(page);await page.goto('/#/directories');await page.getByRole('tab',{name:'Лаборатории',exact:true}).click();
  await expect(page.getByRole('table',{name:'Справочник лабораторий'})).toContainText('RA.TEST.21');
  await page.getByRole('button',{name:`Редактировать ${original.name}`,exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Редактирование лаборатории',exact:true});
  await expect(editor.getByLabel('Юридический адрес лаборатории')).toHaveValue(original.legalAddress);
  await editor.getByLabel('Телефон лаборатории',{exact:true}).fill('+7 МОЙ НОМЕР');
  await editor.getByLabel('Краткое обозначение лаборатории',{exact:true}).fill('ИЛ МАСЛА');
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click();
  const warning=page.getByRole('dialog',{name:'Ручное изменение данных реестра',exact:true});
  await expect(warning.getByText(/на свой страх и риск/)).toBeVisible();
  await expect(warning.getByRole('button',{name:'Сохранить мои изменения',exact:true})).toBeDisabled();
  expect(writes).toHaveLength(0);
  await warning.getByRole('button',{name:'Вернуться к редактированию'}).click();
  expect(writes).toHaveLength(0);await expect(editor.getByLabel('Телефон лаборатории',{exact:true})).toHaveValue('+7 МОЙ НОМЕР');
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click();
  await warning.getByRole('checkbox').check();
  await page.screenshot({path:path.resolve('..','artifacts','screenshots','laboratory-manual-warning.png'),animations:'disabled'});
  await warning.getByRole('button',{name:'Сохранить мои изменения',exact:true}).click();await expect(warning).toBeHidden();await expect(editor).toBeHidden();
  expect(writes).toHaveLength(1);expect(writes[0].acceptRegistryOverride).toBe(true);
  await expect(page.getByText('CSV + правки',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:`Редактировать ${original.name}`,exact:true}).click();
  await editor.getByText('Исходная запись CSV',{exact:true}).click();
  await expect(editor.getByText(original.phone,{exact:true})).toBeVisible();
  await expect(editor.getByLabel('Телефон лаборатории',{exact:true})).toHaveValue('+7 МОЙ НОМЕР');
  await editor.getByRole('button',{name:'Отмена',exact:true}).click();
  await page.setViewportSize({width:390,height:844});await page.emulateMedia({colorScheme:'dark'});
  await expect(page.getByText('ИЛ МАСЛА',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:path.resolve('..','artifacts','screenshots','laboratory-registry-mobile.png'),fullPage:true,animations:'disabled'});
});

test('declaration builder derives progress from entered data and preserves source fields after saving', async ({ page }) => {
  const fixture=await fixtures(page); await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await expect(page.getByRole('tablist', { name: 'Разделы декларации' })).toHaveCount(0);
  await openDeclarationPart(page,'Заявитель');
  await page.getByRole('textbox',{name:'Полное наименование',exact:true}).fill('Заявитель конструктора');
  await page.getByRole('textbox',{name:'Адрес',exact:true}).fill('Адрес заявителя');
  await expect(page.locator('.builder-progress-label')).toContainText('1 из 6');
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await expect.poll(()=> (fixture.getSaved()?.applicant as { name:string })?.name).toBe('Заявитель конструктора');
  await expect(page).toHaveURL(/declarations\/44444444/);
  await page.reload(); await expect(page.locator('.builder-sheet')).toContainText('Заявитель конструктора');
  await page.setViewportSize({width:320,height:844}); expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('saves a foreign manufacturer branch and calculates the validity end date', async ({ page }) => {
  const fixture = await fixtures(page);
  await login(page);
  await page.goto(`/#/declarations/${fixture.getDeclarations()[0].id}`);
  await openDeclarationPart(page, 'Изготовитель');
  await page.getByRole('button', { name: 'Вручную', exact: true }).click();
  await page.getByRole('combobox', { name: 'Страна', exact: true }).fill('KR');
  await page.getByRole('option', { name: /\(KR\)$/ }).click();
  await expect(page.getByText('Код страны KR', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Добавить площадку или филиал', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Добавить площадку или филиал' });
  await dialog.getByRole('combobox', { name: 'Тип адреса' }).click();
  await page.getByRole('option', { name: 'Филиал', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Страна площадки' }).fill('CN');
  await page.getByRole('option', { name: 'Китай (CN)', exact: true }).click();
  await dialog.getByLabel('Адрес площадки').fill('Шанхай, улица Примерная');
  await dialog.getByRole('combobox', { name: 'Идентификатор адреса' }).click();
  await page.getByRole('option', { name: 'Координаты', exact: true }).click();
  await dialog.getByLabel('Широта').fill('91');
  await dialog.getByLabel('Долгота').fill('121,47');
  await dialog.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Укажите широту');
  await dialog.getByLabel('Широта').fill('31,23');
  await dialog.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Срок действия', exact: true }).click();
  await page.getByLabel('Дата принятия', { exact: true }).fill('2028-02-29');
  await page.getByRole('button', { name: '+1 год', exact: true }).click();
  await expect(page.getByLabel('Действует до', { exact: true })).toHaveValue('2029-02-28');
  await page.getByLabel('Дата принятия', { exact: true }).fill('2026-11-16');
  await page.getByRole('button', { name: '+5 лет', exact: true }).click();
  await expect(page.getByLabel('Действует до', { exact: true })).toHaveValue('2031-11-15');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()).toMatchObject({
    validUntil: '2031-11-15',
    workspace: { manufacturerCountryCode: 'KR', manufacturerSites: [{ kind: 'Branch', country: 'Китай', countryCode: 'CN', address: 'Шанхай, улица Примерная', identifier: { latitude: '31.23', longitude: '121.47' } }] },
  });

  await page.reload();
  await openDeclarationPart(page, 'Изготовитель');
  await page.getByRole('button', { name: 'Изменить адрес 1', exact: true }).click();
  const saved = page.getByRole('dialog', { name: 'Изменить адрес изготовителя' });
  await expect(saved.getByText('Код страны CN', { exact: true })).toBeVisible();
  await expect(saved.getByLabel('Широта')).toHaveValue('31.23');
  await expect(saved.getByLabel('Долгота')).toHaveValue('121.47');
});

test('records why a customs document is missing and reloads the explanation', async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await fixtures(page);
  await login(page);
  await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
  await openDeclarationPart(page, 'Отбор / Испытания (ПИ) / Анализ пр-ва');
  await page.getByRole('button', { name: 'Добавить направление', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить таможенный документ', exact: true }).click();
  await page.getByLabel('Номер доказательного документа', { exact: true }).fill('ДТ-01');
  await page.getByRole('combobox', { name: /^Тип документа/ }).click();
  await page.getByRole('option', { name: 'Нет документа', exact: true }).click();
  await expect(page.getByLabel('Номер доказательного документа', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Файл доказательного документа', exact: true })).toHaveCount(0);
  const reason = page.getByLabel('Причина отсутствия таможенного документа');
  const explanation = 'Образцы отобраны на территории страны испытаний.';
  await reason.fill(explanation);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.evidence).toMatchObject({ directions: [{ customsDocuments: [{
    kind: 'Missing', description: explanation, number: '', date: null, issuer: '', attachmentId: null,
  }] }] });

  await page.reload();
  await openDeclarationPart(page, 'Отбор / Испытания (ПИ) / Анализ пр-ва');
  await expect(reason).toHaveValue(explanation);
});

test('declaration builder saves structured batch details and shipping documents', async ({ page }) => {
  test.setTimeout(60_000);
  const fixture = await fixtures(page);
  await login(page);
  await page.goto(`/#/declarations/${fixture.getDeclarations()[0].id}`);
  await openDeclarationPart(page, 'Продукция');
  await expect(page.getByLabel('Количество в партии')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Объект декларирования' }).click();
  await page.getByRole('option', { name: 'Партия', exact: true }).click();
  await page.getByLabel('Количество в партии').fill('150');
  await page.getByLabel('Единица измерения').fill('штук');
  await page.getByLabel('Идентификатор партии (GS1)').fill('BATCH-150');

  for (const [name, number, date] of [
    ['Контракт', 'CT-15', '2025-10-21'],
    ['Инвойс', 'INV-42', '2026-10-19'],
  ]) {
    await page.getByRole('button', { name: 'Добавить документ', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    const row = page.getByRole('group', { name: /^Документ \d+$/ }).last();
    await expect(row.getByLabel('Наименование документа')).toHaveValue(name);
    await row.getByLabel('Номер документа').fill(number);
    await row.getByLabel('Дата документа').fill(date);
  }

  const printText = 'Партия 150 штук. Контракт № CT-15 от 21.10.2025, Инвойс № INV-42 от 19.10.2026';
  await expect(page.getByText(printText, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Срок действия', exact: true }).click();
  await page.getByLabel('Действует до', { exact: true }).fill('2029-10-18');
  await page.getByRole('checkbox', { name: 'Срок не установлен' }).check();
  await expect(page.getByLabel('Действует до', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Действует до', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.product).toMatchObject({
    productionType: 'Batch',
    batchQuantity: '150',
    batchUnit: 'штук',
    batchIdentifier: 'BATCH-150',
    shippingDocuments: [
      { name: 'Контракт', number: 'CT-15', date: '2025-10-21' },
      { name: 'Инвойс', number: 'INV-42', date: '2026-10-19' },
    ],
  });
  await expect.poll(() => fixture.getSaved()).toMatchObject({
    validUntil: null,
    workspace: { validityNotEstablished: true },
  });

  await page.reload();
  await openDeclarationPart(page, 'Заявка/Документы');
  const application = page.locator('#declaration-case-application');
  await expect(application.getByRole('heading', { name: 'Товаросопроводительные документы' })).toBeVisible();
  await expect(application).toContainText('Контракт № CT-15 от 21.10.2025, Инвойс № INV-42 от 19.10.2026');
  await openDeclarationPart(page, 'Продукция');
  await expect(page.getByText(printText, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Удалить документ 1', exact: true }).click();
  await expect(page.getByLabel('Номер документа')).toHaveValue('INV-42');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.product).toMatchObject({
    shippingDocuments: [{ name: 'Инвойс', number: 'INV-42', date: '2026-10-19' }],
  });
});

test('declaration builder saves the current revision before export and handles export failures without FGIS', async ({ page }) => {
  const fixture=await fixtures(page); const exports:string[]=[]; let submissions=0;
  await page.route('**/export/*',route=>{exports.push(route.request().url());return route.fulfill({contentType:'application/octet-stream',body:'UI export fixture'});});
  await page.route('**/fgis/send',route=>{submissions++;return route.fulfill({status:503});});
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await page.getByRole('textbox',{name:'Название декларации',exact:true}).fill('Генерация из актуальной формы');
  const download=page.waitForEvent('download'); await page.getByRole('button',{name:'Word',exact:true}).click();
  expect((await download).suggestedFilename()).toBe('CF-26-NEW.docx'); expect(fixture.getSaved()?.title).toBe('Генерация из актуальной формы');
  expect(exports.at(-1)).toContain('/export/docx?revision=2'); expect(submissions).toBe(0);
  await page.route('**/export/pdf?*',route=>route.fulfill({status:503,json:{detail:'Генератор временно недоступен'}}));
  await page.getByRole('button',{name:'PDF',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Генератор временно недоступен'})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Название декларации',exact:true})).toHaveValue('Генерация из актуальной формы');
});

test('declaration builder protects viewer fields while allowing saved Word export', async ({ page }) => {
  await fixtures(page,false,{},'Viewer'); await login(page); await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
  await openDeclarationPart(page,'Заявитель');
  await expect(page.getByRole('textbox',{name:'Полное наименование',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Текст на листе',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Word',exact:true})).toBeEnabled();
});

test('ЗNAK identity and layouts cover the whole workspace on desktop and small phones', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await fixtures(page); await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/login');
  await expect(page.getByRole('button', { name: 'Войти в ЗNAK', exact: true })).toBeVisible();
  await expect(page).toHaveTitle('Вход — ЗNAK');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-login-desktop.png'), fullPage: true, animations: 'disabled' });
  await login(page);
  await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'znaq');
  const screens = [
    ['overview', '/#/'], ['certification', '/#/certification'], ['registry', '/#/declarations'], ['editor', '/#/declarations/new'], ['instruction', '/#/instruction'],
    ['directories', '/#/directories'], ['appearance', '/#/settings?tab=appearance'], ['settings', '/#/settings'],
    ['team', '/#/team'], ['catalog', '/#/catalog'], ['marking', '/#/marking'],
    ['chz', '/#/marking?tab=chz'], ['dmkod', '/#/marking?tab=dmkod'], ['plan', '/#/development-plan'],
  ];
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1050 : 844 });
    for (const [name, url] of screens) {
      await page.goto(url);
      if (name === 'editor') await createDeclarationDraft(page);
      await expect(page.getByRole('status', { name: 'Загрузка', exact: true })).toHaveCount(0, { timeout: 15000 });
      await expect(page.locator('#main-content').getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.getByRole('status', { name: 'Загрузка', exact: true })).toHaveCount(0);
      if (name === 'chz') await expect(page.locator('.integration-theme').first()).toBeVisible();
      if (name === 'dmkod') await expect(page.locator('[data-integration="dmkod"]').first()).toBeVisible();
      await expect(page).toHaveTitle(/ЗNAK/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} / ${width}: horizontal overflow`).toBe(true);
      await expect(page.locator('#main-content')).not.toContainText('CertFlow');
      if (width !== 320) await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', `znaq-${name}-${width}.png`), fullPage: true, animations: 'disabled' });
      if (width === 1440 && name === 'overview') await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-product-preview.png'), animations: 'disabled' });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/#/directories'); await page.getByRole('button', { name: 'Добавить компанию', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-dialog.png'), animations: 'disabled' });
  expect(errors).toEqual([]);
  await page.goto('/branding/znaq-brand-sheet.svg');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-brand-identity.png'), animations: 'disabled' });
});

test('ЗNAK dark mode keeps brand controls and document generation usable', async ({ page }) => {
  test.setTimeout(60000);
  await fixtures(page); await page.emulateMedia({ colorScheme: 'dark' }); await login(page);
  await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'znaq');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-overview-dark.png'), fullPage: true, animations: 'disabled' });
  await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await expect(page.locator('.builder-sheet')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Word', exact: true })).toBeEnabled();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-editor-dark.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await expect(page.getByRole('link', { name: 'ЗNAK — на главную', exact: true }).last()).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'znaq-mobile-navigation.png'), animations: 'disabled' });
});

async function fixtures(page: Page, lookupConfigured = false, declarationOverrides: Record<string, unknown> = {}, role = 'Admin', showOverwriteWarning = false, profile: { displayName?: string; firmName?: string } = {}) {
  const firm = { id: '11111111-1111-4111-8111-111111111111', name: profile.firmName ?? 'Моя компания', inn: '', role };
  const user = { id: '33333333-3333-4333-8333-333333333333', userName: 'SuperViktor', displayName: profile.displayName ?? 'Виктор', email: '', firms: [firm, { ...firm, id: '22222222-2222-4222-8222-222222222222', name: 'Вектор Импорт' }] };
  if (!showOverwriteWarning) await page.addInitScript(id => localStorage.setItem(`certflow.dadata-overwrite-warning.v1.${id}`, 'hidden'), user.id);
  let signedIn = false;
  let personalKey = false; let keyVerified = false; let failCheck = false;
  const keyState = () => ({ enabled: true, hasPersonalKey: personalKey, isConfigured: personalKey || lookupConfigured, source: personalKey ? 'Personal' : lookupConfigured ? 'Server' : 'None', updatedAt: personalKey ? '2026-10-20T10:00:00Z' : null, verifiedAt: keyVerified ? '2026-10-20T10:00:00Z' : null });
  const rows = ['Оборудование для упаковки', 'Одежда второго слоя', 'Светильники светодиодные', 'Мебель для офиса', 'Оборудование насосное', 'Текстиль домашний'].map((title, i) => ({ id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`, reference: `CF-26-${100 + i}`, title, kind: 'Декларация ТР ЕАЭС', status: ['Draft', 'InReview', 'Ready'][i % 3], applicant: 'ООО «Атлас Импорт»', manufacturer: 'Atlas Manufacturing', product: title, tnVed: '8422400008', registrationNumber: '', validUntil: '2027-10-14', updatedAt: '2026-10-15T08:00:00Z', isSample: true, revision: 2 }));
  const party = { name: '', inn: '', ogrn: '', kpp: '', country: 'Россия', address: '', email: '', phone: '', signatory: '', position: '' };
  if (typeof declarationOverrides.status === 'string') rows[0].status = declarationOverrides.status;
  if (typeof declarationOverrides.revision === 'number') rows[0].revision = declarationOverrides.revision;
  let savedBody: Record<string, unknown> | null = null;
  const statusRequests: { id: string; status: string; revision: number; reason?: string }[] = []; let statusFailure = false;
  const declarationEvents = new Map<string, Record<string, unknown>[]>();
  const declarationData = (row = rows[0]) => ({ ...row, ...(savedBody ?? {}), applicant: { ...party, ...((savedBody?.applicant as object) ?? {}) }, manufacturer: { ...party, ...((savedBody?.manufacturer as object) ?? {}) },
    product: { name: '', identification: '', tnVed: '', okpd2: '', gtin: '', productionType: 'Serial', batchDetails: '', storageConditions: '', ...((savedBody?.product as object) ?? {}) },
    regulations: savedBody?.regulations ?? [], additionalInfo: '', adoptedAt: null, validUntil: null, scheme: '1д', reports: [], attachments: [], missingRequirements: ['заявитель'], ...declarationOverrides,
    status: row.status, revision: row.revision, events: declarationEvents.get(row.id) ?? declarationOverrides.events ?? [] });
  let markingSettings = { profile: 'Sandbox', omsId: '', connectionId: '', participantInn: '', updatedAtUtc: null as string | null };
  const markingLinks: Record<string, unknown>[] = [];
  const batches = new Map<string, { body: Record<string, unknown>; metadata: Record<string, unknown> }>();
  const batchSubmissions: Record<string, unknown>[] = []; let loseBatchResponse = false;
  const organizations: Record<string, unknown>[] = []; let directoryFailure = false; let directoryRefreshes = 0;
  const identityMatch = (firmId: string, inn: string, ogrn: string, kpp: string) => {
    const rows = organizations.filter(o => o.firmId === firmId && String(o.kpp ?? '').trim() === kpp.trim());
    return (inn.trim() ? rows.find(o => o.inn === inn.trim()) ?? rows.find(o => !o.inn && !!ogrn.trim() && o.ogrn === ogrn.trim()) : rows.find(o => !!ogrn.trim() && o.ogrn === ogrn.trim())) ?? null;
  };
  let directoryDeletions = 0; let directoryDeletionFailure = false;
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const p = url.pathname.replace(/\/$/, '');
    if (!p.startsWith('/api/')) return route.continue();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p.endsWith('/declarations/preview')) return json(printLayoutFixture(request.postDataJSON()));
    if (p.startsWith('/api/document-fonts/')) return route.fulfill({ contentType: 'font/ttf', path: path.resolve('..', 'src/Modules/Certification/CertFlow.Certification.Infrastructure/Fonts', p.split('/').at(-1)! + '.ttf') });
    const auth = { accessToken: 'ui-test-token', expiresAt: '2099-01-01T00:00:00Z', user };
    if (p === '/api/auth/refresh') return signedIn ? json(auth) : json({ detail: 'Войдите в аккаунт.' }, 401);
    if (p === '/api/auth/login') {
      if (request.postDataJSON().password !== 'test12345-') return json({ detail: 'Неверный логин или пароль.' }, 401);
      signedIn = true; return json(auth);
    }
    if (p === '/api/auth/logout') { signedIn = false; return route.fulfill({ status: 204 }); }
    if (p === '/api/auth/certificates' && request.method() === 'GET') return json([]);
    if (!signedIn) return json({}, 401);
    if (p.endsWith('/print-fields')) return json([{ key: 'Заявитель', label: 'Заявитель', text: 'Тестовый заявитель' }]);
    if (p.endsWith('/instruction')) return json({ content: '', revision: '00000000-0000-0000-0000-000000000000' });
    if (p.endsWith('/marking/settings')) {
      if (request.method() === 'PUT') markingSettings = { ...markingSettings, ...request.postDataJSON(), updatedAtUtc: '2026-10-20T10:00:00Z' };
      return json(markingSettings);
    }
    if (p.endsWith('/marking/connections')) return json({ profile: 'Sandbox', chz: null, dmKod: [] });
    if (p.endsWith('/marking/links')) {
      if (request.method() === 'POST') markingLinks.push({ ...request.postDataJSON(), id: '55555555-5555-4555-8555-555555555555', declarationReference: rows[0].reference, declarationTitle: rows[0].title, registrationNumber: '', productName: 'Моторное масло', createdAtUtc: '2026-10-20T10:00:00Z' });
      return json(request.method() === 'POST' ? markingLinks.at(-1) : markingLinks);
    }
    if (p.endsWith('/honest-sign/session')) return json({ isAuthenticated: true, hasHonestSignSession: false, certificateThumbprint: null, honestSignSessionExpiresAtUtc: null });
    if (p.endsWith('/marking/dmkod/session')) return json({ isAuthenticated: true, hasDmKodSession: false, environment: request.headers()['x-dmkod-environment'] ?? 'TEST' });
    if (p.endsWith('/marking/documents') && request.method() === 'POST') return json({ id: request.postDataJSON().id, replayed: false });
    if (p.endsWith('/marking/batches')) {
      if (request.method() === 'POST') {
        const body = request.postDataJSON(); batchSubmissions.push(body);
        const replayed = batches.has(body.id); const linkId = '66666666-6666-4666-8666-666666666666';
        if (!replayed) {
          const link = { ...body, id: linkId, declarationReference: rows[0].reference, declarationTitle: rows[0].title, registrationNumber: '', gtin: body.gtin, provider: 'ChZ', environment: 'Sandbox', productName: rows[0].title, codesDocumentId: body.id, createdAtUtc: '2026-10-20T10:00:00Z' };
          markingLinks.push(link); batches.set(body.id, { body, metadata: { id: body.id, title: body.title, uploadedAtUtc: '2026-10-20T10:00:00Z', compositionConfirmed: true, codes: body.codes.length, boxes: 0, pallets: 0, declarations: [link] } });
        }
        if (loseBatchResponse) { loseBatchResponse = false; return route.abort('failed'); }
        return json({ id: body.id, linkId, replayed });
      }
      const search = url.searchParams.get('search') ?? ''; const declaration = url.searchParams.get('declarationId');
      const items = [...batches.values()].filter(b => (!declaration || b.body.declarationId === declaration) && (!search || `${b.body.title} ${b.body.gtin} ${b.body.batchNumber}`.includes(search))).map(b => b.metadata);
      return json({ items, total: items.length, page: 1, pageSize: 10 });
    }
    if (p.includes('/marking/batches/')) {
      const [id, operation] = p.split('/marking/batches/')[1].split('/'); const batch = batches.get(id);
      if (!batch) return json({ message: 'Партия не найдена.' }, 404);
      if (operation === 'codes') { const values = batch.body.codes as string[]; return json({ items: values.map((code, i) => ({ sequenceNumber: i + 1, code, status: 'Printed', boxSscc: null, palletSscc: null })), total: values.length, page: 1, pageSize: 50 }); }
      if (operation === 'download') return route.fulfill({ contentType: 'text/plain', body: (batch.body.codes as string[]).join('\r\n') + '\r\n' });
      return json(batch.metadata);
    }
    if (p === '/api/me/integrations/dadata') {
      if (request.method() === 'PUT') { personalKey = true; keyVerified = false; }
      if (request.method() === 'DELETE') { personalKey = false; keyVerified = false; }
      return json(keyState());
    }
    if (p === '/api/me/integrations/dadata/check') { keyVerified = !failCheck; return failCheck ? json({ detail: 'DaData отклонила доступ. Проверьте API-ключ.' }, 503) : json(keyState()); }
    if (p.endsWith('/integrations')) return json([
      { id: 'fgis', name: 'ФГИС Росаккредитации', status: 'NotConfigured', description: 'Черновики и статусы' },
      { id: 'marking', name: 'Честный знак', status: 'NotConfigured', description: 'Маркировка' },
      { id: 'erp', name: '1С / ERP', status: 'NotConfigured', description: 'Товары и поставки' },
      { id: 'organizations', name: 'DaData — реквизиты компаний', status: lookupConfigured || personalKey ? 'Configured' : 'NotConfigured', description: 'Поиск реквизитов' },
    ]);
    if (p.endsWith('/dashboard')) return json({ total: rows.filter(r => r.status !== 'Archived').length, draft: rows.filter(r => r.status === 'Draft').length, inReview: rows.filter(r => r.status === 'InReview').length, ready: rows.filter(r => r.status === 'Ready').length, registered: rows.filter(r => r.status === 'Registered').length, expiring: 0, suspended: 0, organizations: 2, recent: rows.filter(r => r.status !== 'Archived'), expiringDocuments: [], activity: [{ declarationId: rows[0].id, reference: rows[0].reference, title: rows[0].title, occurredAt: rows[0].updatedAt, actor: 'Виктор', description: 'Обновлены сведения документа' }] });
    if (p.endsWith('/organizations/refresh-schedule')) return json({ enabled: true, hour: 3, timeZoneId: 'Europe/Minsk' });
    if (p.endsWith('/organizations/match')) return json({ organization: identityMatch(p.split('/')[3], url.searchParams.get('inn') ?? '', url.searchParams.get('ogrn') ?? '', url.searchParams.get('kpp') ?? '') });
    if (/\/organizations\/[^/]+\/changes$/.test(p)) {
      const org = organizations.find(o => o.id === p.split('/').at(-2) && o.firmId === p.split('/')[3]);
      if (!org) return json({ detail: 'Не найдена' }, 404);
      return json({ id: org.id, name: org.name, checkedAt: org.registryCheckedAt ?? '2026-10-21T00:00:00Z', changes: org.registryChanges ?? [], detailsAvailable: true, error: org.registryError ?? '' });
    }
    if (/\/organizations\/[^/]+\/refresh$/.test(p)) {
      directoryRefreshes++;
      const org = organizations.find(o => o.id === p.split('/').at(-2) && o.firmId === p.split('/')[3]);
      if (!org) return json({ detail: 'Не найдена' }, 404);
      org.registryAttemptedAt = '2026-10-21T00:00:00Z'; org.registryError = directoryFailure ? 'DaData недоступна. Повторите позже.' : '';
      if (!directoryFailure) {
        const incoming: Record<string, unknown> = { name: 'Обновлённая компания', phone: '', email: '', registrationAuthority: '', signatory: '', position: '' };
        if (url.searchParams.get('overwriteManualFields') !== 'true')
          for (const key of (org.manuallyEditedFields as string[] | undefined) ?? []) delete incoming[key];
        Object.assign(org, incoming, { hasRegistryChanges: false, registryCheckedAt: org.registryAttemptedAt, registryStatus: 'ACTIVE' });
      }
      return json(org);
    }
    if (p.endsWith('/organizations') || /\/organizations\/[^/]+$/.test(p)) {
      const firmId = p.split('/')[3];
      if (request.method() === 'DELETE') {
        directoryDeletions++;
        if (role === 'Viewer') return json({ detail: 'Недостаточно прав.' }, 403);
        if (directoryDeletionFailure) return json({ detail: 'Не удалось удалить компанию. Повторите позже.' }, 503);
        const index = organizations.findIndex(o => o.firmId === firmId && o.id === p.split('/').at(-1));
        if (index < 0) return json({ detail: 'Компания не найдена.' }, 404);
        organizations.splice(index, 1); return route.fulfill({ status: 204 });
      }
      if (request.method() === 'POST' || request.method() === 'PUT') {
        const body = request.postDataJSON(); const id = request.method() === 'PUT' ? p.split('/').at(-1) : undefined;
        const matched = identityMatch(firmId, body.inn ?? '', body.ogrn ?? '', body.kpp ?? '');
        const existing = id ? organizations.find(o => o.firmId === firmId && o.id === id) : matched;
        if (id && !existing) return json({ detail: 'Компания не найдена.' }, 404);
        if (!id && existing && body.existingOrganizationId !== existing.id) return json({ detail: 'Компания с такими ИНН и КПП уже есть в справочнике.' }, 409);
        if (!id && body.existingOrganizationId && existing?.id !== body.existingOrganizationId) return json({ detail: 'Состав справочника изменился.' }, 409);
        if (organizations.some(o => o.firmId === firmId && o.id !== existing?.id && (o.kpp ?? '') === (body.kpp ?? '') && ((body.inn && o.inn === body.inn) || (body.ogrn && o.ogrn === body.ogrn)))) return json({ detail: 'Компания с такими ИНН и КПП уже есть в справочнике.' }, 409);
        const org = { ...body, kind: existing && !id && existing.kind !== body.kind ? 'Both' : body.kind, id: existing?.id ?? randomUUID(), firmId };
        delete org.existingOrganizationId;
        if (existing) Object.assign(existing, org); else organizations.push(org);
        return json(org);
      }
      return json(organizations.filter(o => o.firmId === firmId));
    }
    if (p.endsWith('/laboratories/search')) return json({ items: [], total: 0, page: 1, pageSize: 25 });
    if (p.endsWith('/laboratories')) return json([]);
    if (p.endsWith('/declarations') && request.method() === 'POST') {
      savedBody = request.postDataJSON();
      Object.assign(rows[0], { reference: 'CF-26-NEW', status: 'Draft', revision: 1, isSample: false });
      return json(declarationData());
    }
    if (/\/declarations\/[^/]+$/.test(p) && request.method() === 'PUT') {
      savedBody = request.postDataJSON();
      const row = rows.find(r => r.id === p.split('/').at(-1)) ?? rows[0];
      Object.assign(row, { title: savedBody!.title, revision: row.revision + 1 });
      return json(declarationData(row));
    }
    if (/\/declarations\/[^/]+\/status$/.test(p) && request.method() === 'POST') {
      const row = rows.find(r => r.id === p.split('/').at(-2)); const body = request.postDataJSON();
      if (role === 'Viewer') return json({ detail: 'Недостаточно прав.' }, 403);
      if (!row) return json({ detail: 'Декларация не найдена.' }, 404);
      statusRequests.push({ id: row.id, ...body });
      if (statusFailure) return json({ detail: 'Не удалось изменить статус. Повторите позже.' }, 503);
      if (body.revision !== row.revision) return json({ detail: 'Документ изменился. Обновите страницу.' }, 409);
      row.status = body.status; row.revision++; row.updatedAt = new Date().toISOString();
      declarationEvents.set(row.id, [...(declarationEvents.get(row.id) ?? []), { occurredAt: row.updatedAt, actor: 'Виктор', description: `Статус: ${body.status === 'Archived' ? 'В архиве' : body.status}${body.reason ? `. ${body.reason}` : ''}` }]);
      return json(declarationData(row));
    }
    if (p.endsWith('/declarations')) {
      const search = (url.searchParams.get('search') ?? '').toLowerCase();
      const status = url.searchParams.get('status'); const list = rows.filter(r => `${r.reference} ${r.title}`.toLowerCase().includes(search) && (status ? r.status === status : r.status !== 'Archived'));
      const page = Number(url.searchParams.get('page') ?? 1); const pageSize = Number(url.searchParams.get('pageSize') ?? 10);
      return json({ items: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pageSize });
    }
    if (p.includes('/declarations/')) return json(declarationData(rows.find(r => r.id === p.split('/declarations/')[1].split('/')[0]) ?? rows[0]));
    return json({ detail: 'UI fixture has no handler' }, 404);
  });
  page.on('pageerror', error => console.error('Browser runtime:', error.message));
  return { authenticate: () => { signedIn = true; return { accessToken: 'ui-test-token', expiresAt: '2099-01-01T00:00:00Z', user }; }, getDeclarations: () => rows, getStatusRequests: () => statusRequests, failStatusChanges: (value: boolean) => { statusFailure = value; }, getSaved: () => savedBody, getOrganizations: () => organizations, getDirectoryRefreshes: () => directoryRefreshes, getDirectoryDeletions: () => directoryDeletions, failDirectoryDeletion: (value: boolean) => { directoryDeletionFailure = value; }, failDirectory: (value: boolean) => { directoryFailure = value; }, seedOrganization: (data: Record<string, unknown>) => organizations.push({ ...party, autoRefresh: true, kind: 'Both', id: '77777777-7777-4777-8777-000000000000', firmId: firm.id, ...data }), failCheck: (value: boolean) => { failCheck = value; }, loseBatchResponseOnce: () => { loseBatchResponse = true; }, batchSubmissions };
}
async function login(page: Page, displayName = 'Виктор') {
  await page.goto('/#/certification'); await page.getByRole('textbox', { name: 'Логин', exact: true }).fill('SuperViktor');
  await page.getByLabel('Пароль', { exact: true }).fill('test12345-'); await page.getByRole('button', { name: 'Войти в ЗNAK' }).click();
  await expect(page.getByRole('heading', { name: `Добрый день, ${displayName}` })).toBeVisible();
}

const okpd2Leaf = { code: '01.11.11.110', name: 'Пшеница озимая твердая', section: 'A', index: 'A01.11.11.110', value: 'Пшеница озимая твердая' };
async function okpd2Fixtures(page: Page, configured = true) {
  const state = await fixtures(page);
  await page.route('**/classifiers/okpd2/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/settings')) return route.fulfill({ json: { enabled: true, isConfigured: configured, hasPersonalKey: false, source: configured ? 'Server' : 'None', updatedAt: null, verifiedAt: null } });
    return route.fulfill({ json: { items: [okpd2Leaf], retrievedAt: '2026-11-03T09:00:00Z', fromCache: false } });
  });
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Продукция');
  return state;
}

test('OKPD2 previews and saves the selected code while preserving other product fields on desktop and mobile', async ({ page }) => {
  const state = await okpd2Fixtures(page);
  await page.getByLabel('Наименование продукции', { exact: true }).fill('Моя пшеница');
  await page.getByLabel('Код ТН ВЭД', { exact: true }).fill('1001190000');
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Искать по названию продукции', exact: true }).click();
  await dialog.getByRole('button', { name: /01.11.11.110 Пшеница/ }).click();
  await expect(dialog.getByRole('region', { name: 'Выбранный код ОКПД2' })).toContainText('01.11.11.110');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'okpd2-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeInViewport();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'okpd2-mobile.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('01.11.11.110');
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('Моя пшеница');
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('1001190000');
  await page.setViewportSize({ width: 1440, height: 1050 });
  await openDeclarationPart(page, 'Основные');
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Проверка ОКПД2');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => state.getSaved()?.product).toMatchObject({ okpd2: '01.11.11.110', name: 'Моя пшеница', tnVed: '1001190000' });
});

test('OKPD2 supports section filters and exact lookup and clears selection when the query changes', async ({ page }) => {
  await okpd2Fixtures(page);
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  const input = dialog.getByRole('textbox', { name: 'Код или название продукции', exact: true });
  await input.fill('пшеница');
  await dialog.getByRole('button', { name: /01.11.11.110 Пшеница/ }).click();
  const filtered = page.waitForRequest(r => r.url().includes('/okpd2/search?') && new URL(r.url()).searchParams.get('section') === 'A');
  await dialog.getByRole('combobox', { name: /^Раздел ОКПД2/ }).click();
  await page.getByRole('option', { name: 'Раздел A', exact: true }).click(); await filtered;
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeDisabled();
  await input.fill('01.11.11.110');
  await expect(dialog.getByRole('button', { name: /01.11.11.110 Пшеница/ })).toBeVisible();
  const exact = page.waitForRequest(r => r.url().includes('/okpd2/find?') && new URL(r.url()).searchParams.get('code') === '01.11.11.110');
  await dialog.getByRole('combobox', { name: /^Способ поиска/ }).click();
  await page.getByRole('option', { name: 'Точный код', exact: true }).click();
  expect(new URL((await exact).url()).searchParams.has('section')).toBe(false);
  await expect(dialog.getByRole('combobox', { name: /^Раздел ОКПД2/ })).toHaveAttribute('aria-disabled', 'true');
  await dialog.getByRole('button', { name: /01.11.11.110 Пшеница/ }).click();
  await input.fill('01');
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('');
});

test('OKPD2 distinguishes provider errors from empty results and keeps manual input available', async ({ page }) => {
  await okpd2Fixtures(page); let fail = true;
  await page.route('**/classifiers/okpd2/search?**', route => fail
    ? route.fulfill({ status: 503, json: { detail: 'Достигнут лимит запросов DaData.' } })
    : route.fulfill({ json: { items: [], retrievedAt: '2026-11-03T09:00:00Z', fromCache: false } }));
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  await dialog.getByRole('textbox', { name: 'Код или название продукции', exact: true }).fill('калоши');
  await expect(dialog.getByRole('alert')).toContainText('Достигнут лимит');
  await expect(dialog).not.toContainText('Ничего не найдено');
  fail = false; await dialog.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Ничего не найдено');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByLabel('ОКПД2', { exact: true }).fill('95.23.10.133');
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('95.23.10.133');
});

test('OKPD2 missing key explains configuration and does not send searches', async ({ page }) => {
  await okpd2Fixtures(page, false); const searches: string[] = [];
  page.on('request', r => { if (r.url().includes('/okpd2/search?')) searches.push(r.url()); });
  await page.getByLabel('ОКПД2', { exact: true }).fill('95.23.10.133');
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  await expect(dialog.getByRole('alert')).toContainText('Добавьте API-ключ');
  await expect(dialog.getByRole('textbox', { name: 'Код или название продукции', exact: true })).toBeDisabled();
  expect(searches).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('95.23.10.133');
});

test('OKPD2 ignores a slow response for an earlier query', async ({ page }) => {
  await okpd2Fixtures(page);
  let releaseOld!: () => void; const gate = new Promise<void>(resolve => { releaseOld = resolve; });
  let finishOld!: () => void; const oldCompleted = new Promise<void>(resolve => { finishOld = resolve; });
  await page.route('**/classifiers/okpd2/search?**', async route => {
    const old = new URL(route.request().url()).searchParams.get('query') === 'старый';
    if (old) await gate;
    await route.fulfill({ json: { items: [{ ...okpd2Leaf, name: old ? 'Старый результат' : 'Новый результат' }], retrievedAt: '2026-11-03T09:00:00Z', fromCache: false } });
    if (old) finishOld();
  });
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Подбор кода ОКПД2', exact: true });
  const oldStarted = page.waitForRequest(r => r.url().includes('/okpd2/search?') && new URL(r.url()).searchParams.get('query') === 'старый');
  await dialog.getByRole('textbox', { name: 'Код или название продукции', exact: true }).fill('старый'); await oldStarted;
  await dialog.getByRole('textbox', { name: 'Код или название продукции', exact: true }).fill('новый');
  await expect(dialog.getByRole('button', { name: /Новый результат/ })).toBeVisible();
  releaseOld(); await oldCompleted;
  await expect(dialog.getByRole('button', { name: /Новый результат/ })).toBeVisible();
  await expect(dialog).not.toContainText('Старый результат');
});

test('OKPD2 lookup is unavailable in a read-only declaration', async ({ page }) => {
  await fixtures(page, false, {}, 'Viewer'); await login(page);
  await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
  await openDeclarationPart(page, 'Продукция');
  await expect(page.getByLabel('ОКПД2', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true })).toHaveCount(0);
});

const tnVedLeaf = { code: '0101210000', text: 'лошади: чистопородные племенные животные', tariff: '0%', detailsUrl: 'https://www.tws.by/tws/tnved' };
const tnVedOther = { code: '0101291000', text: 'лошади: прочие: убойные', tariff: '5%', detailsUrl: '' };
async function tnVedFixtures(page: Page, configured = true, total = 2, existingDraft = false) {
  const state = await fixtures(page);
  await page.route('**/classifiers/tnved/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/settings')) return route.fulfill({ json: { isConfigured: configured, provider: 'Локальный справочник', codeCount: 13294, dataDate: '2026-10-30', sourceFile: 'TWS_TNVED_2026-10-30.xlsx', importedAt: '2026-10-30T12:00:00Z' } });
    const query = url.searchParams.get('query') ?? ''; const current = Number(url.searchParams.get('page') ?? '1');
    const codes = query ? [tnVedLeaf] : current === 1 ? [tnVedLeaf, tnVedOther] : [{ ...tnVedLeaf, code: '0201100001', text: 'Код на второй странице' }];
    return route.fulfill({ json: { items: codes, total: query ? 1 : total, page: current, pageSize: 25 } });
  });
  await login(page);
  await page.goto(`/#/declarations/${existingDraft ? state.getDeclarations()[0].id : 'new'}`);
  if (!existingDraft) await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Продукция');
}

test('TN VED local directory previews leading-zero codes and fills only the product code', async ({ page }) => {
  await tnVedFixtures(page);
  await page.getByLabel('Наименование продукции', { exact: true }).fill('Моя продукция');
  await page.getByLabel('ОКПД2', { exact: true }).fill('01.43.10');
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  await expect(dialog).toContainText('Данные на 30.10.2026');
  await expect(dialog).not.toContainText('ТКС');
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: /чистопородные племенные животные/ }).click();
  await expect(dialog.getByRole('region', { name: 'Выбранный код ТН ВЭД' })).toContainText('0101 21 000 0');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'tnved-local-desktop.png') });
  await dialog.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('0101210000');
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('Моя продукция');
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('01.43.10');
});

test('TN VED adds a directory code to manually entered declaration codes without replacing them', async ({ page }) => {
  await tnVedFixtures(page, true, 2, true);
  const codes = page.getByLabel('Код ТН ВЭД', { exact: true });
  await codes.fill('6201; 6202');
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  await dialog.getByRole('button', { name: /чистопородные племенные животные/ }).click();
  await dialog.getByRole('button', { name: 'Добавить код', exact: true }).click();
  await expect(codes).toHaveValue('6201, 6202, 0101210000');
  const saved = page.waitForRequest(request => request.method() === 'PUT' && /\/declarations\/[^/]+$/.test(new URL(request.url()).pathname));
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  expect((await saved).postDataJSON().product.tnVed).toBe('6201, 6202, 0101210000');
});

test('TN VED flags an unknown typed code and clears the warning after replacing it with a valid prefix', async ({ page }) => {
  await tnVedFixtures(page, true, 2, true);
  await page.route('**/classifiers/tnved/search?**', route => {
    const query = new URL(route.request().url()).searchParams.get('query');
    const items = query === '6201' || query === '6202' ? [{ ...tnVedLeaf, code: `${query}000001` }] : [];
    return route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 1 } });
  });
  const field = page.getByLabel('Код ТН ВЭД', { exact: true });
  await field.fill('6201, 0000');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(/В справочнике ТН ВЭД не найдены коды: 0000/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeEnabled();
  await field.fill('6201, 6202');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByText(/Введите до 30 кодов/)).toBeVisible();
});

test('EAEU groups are tied to selected regulations and can be corrected after a regulation is removed', async ({ page }) => {
  const state = await fixtures(page);
  await login(page);
  await page.goto(`/#/declarations/${state.getDeclarations()[0].id}`);
  await openDeclarationPart(page, 'ГОСТы/Тех.регламент');
  const normative = page.getByRole('combobox', { name: 'Технические регламенты / стандарты' });
  const add = page.getByRole('button', { name: 'Добавить группу ЕАЭС' });
  await expect(add).toBeDisabled();
  for (const document of ['ГОСТ 12345-2020', 'ТР ТС 007/2011', 'ТР ТС 017/2011']) {
    await normative.fill(document);
    await normative.press('Enter');
  }
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Добавить группу продукции ЕАЭС' });
  await dialog.getByRole('combobox', { name: /Технический регламент группы/ }).click();
  await expect(page.getByRole('option', { name: 'ГОСТ 12345-2020' })).toHaveCount(0);
  await page.getByRole('option', { name: 'ТР ТС 017/2011' }).click();
  await dialog.getByLabel('Код группы').fill('017.002.08');
  await dialog.getByRole('textbox', { name: /Наименование группы/ }).fill('Изделия костюмные');
  await dialog.getByRole('button', { name: 'Применить', exact: true }).click();
  const groups = page.getByRole('region', { name: 'Группы продукции ЕАЭС' });
  await expect(groups).toContainText('017.002.08 · Изделия костюмные');
  await normative.press('Backspace');
  await expect(groups).toContainText('Регламент этой группы убран из декларации.');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => state.getSaved()?.workspace).toMatchObject({ productGroups: [{ regulation: 'ТР ТС 017/2011', code: '017.002.08', name: 'Изделия костюмные' }] });
  await groups.getByRole('button', { name: 'Изменить', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить группу продукции ЕАЭС' });
  await edit.getByRole('combobox', { name: /Технический регламент группы/ }).click();
  await page.getByRole('option', { name: 'ТР ТС 007/2011' }).click();
  await edit.getByLabel('Код группы').fill('007.001');
  await edit.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(groups).not.toContainText('Регламент этой группы убран из декларации.');
});

test('TN VED local search uses the product name and resets selection on input changes', async ({ page }) => {
  await tnVedFixtures(page);
  await page.getByLabel('Наименование продукции', { exact: true }).fill('Лошади племенные');
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  const request = page.waitForRequest(request => request.url().includes('/tnved/search?') && new URL(request.url()).searchParams.get('query') === 'Лошади племенные');
  await dialog.getByRole('button', { name: 'Искать по названию продукции', exact: true }).click(); await request;
  await dialog.getByRole('button', { name: /чистопородные племенные животные/ }).click();
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeEnabled();
  await dialog.getByRole('textbox', { name: 'Код или название товара', exact: true }).fill('0101');
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('');
});

test('TN VED local results paginate and return to page one for a new query', async ({ page }) => {
  await tnVedFixtures(page, true, 52);
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  await dialog.getByRole('button', { name: 'Go to page 2', exact: true }).click();
  await expect(dialog).toContainText('Код на второй странице');
  const request = page.waitForRequest(request => request.url().includes('/tnved/search?') && new URL(request.url()).searchParams.get('query') === '0101');
  await dialog.getByRole('textbox', { name: 'Код или название товара', exact: true }).fill('0101');
  expect(new URL((await request).url()).searchParams.get('page')).toBe('1');
  await expect(dialog).not.toContainText('Код на второй странице');
});

test('TN VED local search distinguishes errors from empty results and keeps manual input available', async ({ page }) => {
  await tnVedFixtures(page);
  let fail = true;
  await page.route('**/classifiers/tnved/search?**', route => fail ? route.fulfill({ status: 500, json: { detail: 'Не удалось выполнить поиск.' } }) : route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 25 } }));
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  await expect(dialog).toContainText('Не удалось выполнить поиск.');
  await expect(dialog).not.toContainText('Ничего не найдено');
  fail = false; await dialog.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(dialog).toContainText('Ничего не найдено');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByLabel('Код ТН ВЭД', { exact: true }).fill('8479');
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('8479');
});

test('TN VED local picker fits a mobile screen in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await tnVedFixtures(page);
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  await dialog.getByRole('button', { name: /чистопородные племенные животные/ }).click();
  await expect(dialog.getByRole('button', { name: 'Подставить код', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'tnved-local-mobile-dark.png') });
  await dialog.getByRole('button', { name: 'Подставить код', exact: true }).click();
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('0101210000');
});

test('TN VED local search ignores older responses without applying a code', async ({ page }) => {
  await tnVedFixtures(page); let releaseOld!: () => void;
  const oldResponse = new Promise<void>(resolve => { releaseOld = resolve; });
  await page.route('**/classifiers/tnved/search?**', async route => {
    const old = new URL(route.request().url()).searchParams.get('query') === 'старый';
    if (old) await oldResponse;
    await route.fulfill({ json: { items: [{ ...tnVedLeaf, text: old ? 'Старый результат' : 'Новый результат' }], total: 1, page: 1, pageSize: 25 } });
  });
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Подбор кода ТН ВЭД/ });
  const oldRequest = page.waitForRequest(request => request.url().includes('/tnved/search') && new URL(request.url()).searchParams.get('query') === 'старый');
  await dialog.getByRole('textbox', { name: 'Код или название товара', exact: true }).fill('старый'); await oldRequest;
  await dialog.getByRole('textbox', { name: 'Код или название товара', exact: true }).fill('новый');
  await expect(dialog.getByRole('button', { name: /Новый результат/ })).toBeVisible();
  const oldFinished = page.waitForResponse(response => response.url().includes('/tnved/search') && new URL(response.url()).searchParams.get('query') === 'старый');
  releaseOld(); await oldFinished;
  await expect(dialog).not.toContainText('Старый результат');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('');
});
test('login distinguishes an unavailable server from incorrect credentials and can recover', async ({ page }) => {
  await fixtures(page);
  let unavailable = true;
  await page.route('**/api/auth/login', route => unavailable ? route.fulfill({ status: 502, body: '' }) : route.fallback());
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Логин', exact: true }).fill('SuperViktor');
  await page.getByLabel('Пароль', { exact: true }).fill('test12345-');
  await page.getByRole('button', { name: 'Войти в ЗNAK' }).click();
  await expect(page.getByRole('alert')).toContainText('Сервис входа сейчас недоступен');
  await expect(page.getByRole('alert')).not.toContainText('Неверный логин или пароль');
  unavailable = false;
  await page.getByLabel('Пароль', { exact: true }).fill('incorrect-password');
  await page.getByRole('button', { name: 'Войти в ЗNAK' }).click();
  await expect(page.getByRole('alert')).toContainText('Неверный логин или пароль');
  await page.getByLabel('Пароль', { exact: true }).fill('test12345-');
  await page.getByRole('button', { name: 'Войти в ЗNAK' }).click();
  await expect(page.getByRole('heading', { name: 'Общий обзор' })).toBeVisible();
});

test('declaration archive requires confirmation and keeps documents accessible in the archive and history', async ({ page }) => {
  const fixture = await fixtures(page); await login(page);
  await page.getByRole('link', { name: 'Декларации', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Декларации', exact: true })).toBeVisible();
  const title = 'Оборудование для упаковки'; const row = page.getByRole('row').filter({ hasText: title });
  await row.getByRole('button', { name: 'Действия CF-26-100', exact: true }).click();
  await page.getByRole('menuitem', { name: 'В архив', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Отправить в архив?' });
  await expect(dialog).toContainText(title); await expect(dialog).toContainText('Данные, файлы и история сохранятся');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(dialog).toBeHidden(); expect(fixture.getStatusRequests()).toHaveLength(0);
  await row.getByRole('button', { name: 'Действия CF-26-100', exact: true }).click();
  await page.getByRole('menuitem', { name: 'В архив', exact: true }).click();
  await dialog.getByLabel('Комментарий к архивированию').fill('Работа завершена');
  await dialog.getByRole('button', { name: 'Отправить в архив', exact: true }).click();
  await expect(dialog).toBeHidden(); await expect(row).toHaveCount(0);
  expect(fixture.getStatusRequests()).toEqual([expect.objectContaining({ status: 'Archived', revision: 2, reason: 'Работа завершена' })]);
  await page.goto('/#/declarations?status=Registered&expiring=true');
  await page.getByRole('button', { name: 'Архив', exact: true }).click();
  await expect(page).toHaveURL(/status=Archived/); await expect(page).not.toHaveURL(/expiring/);
  await expect(row).toBeVisible(); await page.reload(); await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Действия CF-26-100', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'В архив', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Открыть документ', exact: true }).click();
  await expect(page.getByRole('button', { name: 'В архив', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Название декларации', exact: true })).toBeDisabled();
  await openDeclarationPart(page, 'История изменений');
  await expect(page.getByText('Статус: В архиве. Работа завершена', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть архив', exact: true }).click();
  await expect(page).toHaveURL(/status=Archived/);
});

for (const status of ['InReview', 'Suspended']) {
  test(`declaration archive is available from the ${status} editor and respects unsaved changes`, async ({ page }) => {
    const fixture = await fixtures(page, false, { status }, 'Manager'); await login(page);
    await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
    const archive = page.getByRole('button', { name: 'В архив', exact: true }); await expect(archive).toBeEnabled();
    if (status === 'InReview') {
      const title = page.getByRole('textbox', { name: 'Название декларации', exact: true });
      await expect(title).toHaveValue('Оборудование для упаковки');
      await title.fill('Несохранённые изменения'); await expect(archive).toBeDisabled();
      await title.fill('Оборудование для упаковки'); await expect(archive).toBeEnabled();
      await page.getByRole('button', { name: 'Изменить статус', exact: true }).click();
      await page.getByRole('menuitem', { name: 'В архив', exact: true }).click();
    } else {
      await page.setViewportSize({ width: 390, height: 844 }); await archive.click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'declaration-archive-mobile.png'), animations: 'disabled' });
    }
    const dialog = page.getByRole('dialog', { name: 'Отправить в архив?' });
    await dialog.getByRole('button', { name: 'Отправить в архив', exact: true }).click();
    await expect(dialog).toBeHidden(); await expect(page.getByRole('button', { name: 'Открыть архив', exact: true })).toBeVisible();
    await expect(archive).toHaveCount(0); expect(fixture.getDeclarations()[0].status).toBe('Archived');
  });
}

test('declaration archive displays errors and blocks repeated confirmation while submitting', async ({ page }) => {
  const fixture = await fixtures(page); fixture.failStatusChanges(true); await login(page);
  await page.getByRole('link', { name: 'Декларации', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Декларации', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Действия CF-26-100', exact: true }).click();
  await page.getByRole('menuitem', { name: 'В архив', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Отправить в архив?' });
  await dialog.getByRole('button', { name: 'Отправить в архив', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Не удалось изменить статус');
  expect(fixture.getDeclarations()[0].status).toBe('Draft'); fixture.failStatusChanges(false);
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/declarations/*/status', async route => { await held; await route.fallback(); });
  await dialog.getByRole('button', { name: 'Отправить в архив', exact: true }).click();
  try {
    await expect(dialog.getByRole('button', { name: 'Отправляем…', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Отмена', exact: true })).toBeDisabled();
  } finally { release(); }
  await expect(dialog).toBeHidden(); expect(fixture.getStatusRequests()).toHaveLength(2);
});

test('declaration archive can be read by a viewer who cannot archive documents', async ({ page }) => {
  const fixture = await fixtures(page, false, {}, 'Viewer'); await login(page);
  await page.getByRole('link', { name: 'Декларации', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Декларации', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Действия CF-26-100', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'В архив', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape'); fixture.getDeclarations()[0].status = 'Archived';
  await page.getByRole('button', { name: 'Архив', exact: true }).click();
  await page.getByRole('link', { name: 'Оборудование для упаковки', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Открыть архив', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Восстановить/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'В архив', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toHaveCount(0);
  expect(fixture.getStatusRequests()).toHaveLength(0);
});

for (const stage of ['Draft', 'Ready'] as const) {
  test(`leaving an incomplete declaration saves data and ${stage} together`, async ({ page }) => {
    const fixture = await fixtures(page);
    await login(page);
    const id = fixture.getDeclarations()[0].id;
    await page.goto(`/#/declarations/${id}`);
    const title = page.getByRole('textbox', { name: 'Название декларации', exact: true });
    await title.fill('Неполная декларация');
    await page.getByRole('button', { name: 'К реестру деклараций', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Сохранить изменения?' });
    const save = dialog.getByRole('button', { name: stage === 'Ready' ? 'Готова к отправке во ФГИС' : 'Сохранить как черновик' });
    await page.route(`**/declarations/${id}`, route => route.fulfill({ status: 409, json: { detail: 'Повторите сохранение' } }), { times: 1 });
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Повторите сохранение');
    await expect(page).toHaveURL(new RegExp(id));
    await save.click();
    await expect(page).toHaveURL(/#\/declarations$/);
    expect(fixture.getSaved()).toMatchObject({ title: 'Неполная декларация', fgisStage: stage });
  });
}

test('a sent declaration only offers a copy in the editor', async ({ page }) => {
  const fixture = await fixtures(page, false, { fgisStage: 'Sent' });
  await login(page);
  await page.goto(`/#/declarations/${fixture.getDeclarations()[0].id}`);
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Сохранить|Отправить черновик|В архив|Изменить статус/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Название декларации' })).toHaveCount(0);
});

test('declaration copy from the editor opens a new draft with a persistent source link', async ({ page }) => {
  const fixture = await fixtures(page, false, {}, 'Manager');
  const [source] = fixture.getDeclarations();
  const copy = {
    ...source, ...emptyDeclaration(), id: '55555555-5555-4555-8555-000000000000', reference: 'CF-26-COPY',
    title: `${source.title} — копия`, status: 'Draft', revision: 1, attachments: [], events: [], missingRequirements: [],
    workspace: { sections: {}, files: [], copySource: { id: source.id, reference: source.reference } },
  };
  let requests = 0;
  await page.route(`**/declarations/${source.id}/copy`, route => {
    expect(route.request().method()).toBe('POST');
    requests++;
    return route.fulfill({ json: copy });
  });
  await page.route(`**/declarations/${copy.id}`, route => route.fulfill({ json: copy }));
  await login(page);
  await page.goto(`/#/declarations/${source.id}`);
  await page.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(page.getByRole('heading', { name: copy.title, exact: true })).toBeVisible();
  expect(requests).toBe(1);

  await page.reload();
  const sourceLink = page.getByRole('link', { name: `Исходная декларация ${source.reference}`, exact: true });
  await expect(sourceLink).toBeVisible();
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Несохранённое название');
  await expect(page.getByRole('button', { name: 'Создать копию', exact: true })).toBeDisabled();
  await sourceLink.click();
  const leave = page.getByRole('dialog', { name: 'Сохранить изменения?' });
  await leave.getByRole('button', { name: 'Отмена' }).click();
  await expect(page).toHaveURL(new RegExp(copy.id));
  await sourceLink.click();
  await leave.getByRole('button', { name: 'Выйти без сохранения' }).click();
  await expect(page.getByRole('heading', { name: source.title, exact: true })).toBeVisible();
});

test('declaration archive returns to a valid page after the last row on a page is archived', async ({ page }) => {
  const fixture = await fixtures(page); const rows = fixture.getDeclarations();
  for (let i = 0; i < 5; i++) rows.push({ ...rows[0], id: `66666666-6666-4666-8666-${String(i).padStart(12, '0')}`, reference: `CF-26-P${i}`, title: `Проверка страницы ${i}` });
  await login(page); await page.goto('/#/declarations?page=2');
  await page.getByRole('button', { name: 'Действия CF-26-P4', exact: true }).click();
  await page.getByRole('menuitem', { name: 'В архив', exact: true }).click();
  await page.getByRole('dialog', { name: 'Отправить в архив?' }).getByRole('button', { name: 'Отправить в архив', exact: true }).click();
  await expect(page).toHaveURL(/page=1/);
  await expect(page.getByRole('table', { name: 'Реестр деклараций' }).getByRole('row')).toHaveCount(11);
  expect(fixture.getStatusRequests()).toHaveLength(1);
});

test('declaration selects a ChZ product with preview and preserves fields missing from NK', async ({ page }) => {
  const state = await fixtures(page);
  let lookupHeaders: Record<string, string> = {};
  await page.route('**/catalog/permits/by-product', route => route.fulfill({ json: { documents: [], errors: [], retrievedAtUtc: '2026-10-29T10:00:00Z' } }));
  await page.route('**/catalog/products/lookup?*', route => {
    lookupHeaders = route.request().headers();
    return route.fulfill({ json: [{ gtin: '05011846021161', name: 'Масло моторное 5W-30', brand: 'Oil Brand', tnved: '2710198200', identification: 'Торговая марка: Oil Brand; Модель: Premium', okpd2: '', storageConditions: '', status: 'published' }] });
  });
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Декларация на моторное масло');
  await openDeclarationPart(page, 'Продукция');
  await page.getByLabel('ОКПД2', { exact: true }).fill('19.20.29.110');
  await page.getByLabel('Общие условия хранения продукции').fill('Хранить в закрытой таре');
  await page.getByLabel('Сведения о партии / изделии').fill('Партия 17');
  await page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true }).click();
  await page.getByLabel('GTIN для поиска в ЧЗ').fill('5011846021161');
  await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Масло моторное 5W-30');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'declaration-product-search.png'), fullPage: true });
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Подставить данные товара' }).click();
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('Масло моторное 5W-30');
  await expect(page.getByLabel('GTIN', { exact: true })).toHaveValue('05011846021161');
  await expect(page.getByLabel('Код ТН ВЭД', { exact: true })).toHaveValue('2710198200');
  await expect(page.getByLabel('ОКПД2', { exact: true })).toHaveValue('19.20.29.110');
  await expect(page.getByLabel('Общие условия хранения продукции')).toHaveValue('Хранить в закрытой таре');
  await expect(page.getByLabel('Сведения о партии / изделии')).toHaveValue('Партия 17');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => state.getSaved()?.product).toMatchObject({ name: 'Масло моторное 5W-30', gtin: '05011846021161', okpd2: '19.20.29.110', batchDetails: 'Партия 17' });
  expect(lookupHeaders.authorization).toBe('Bearer ui-test-token');
});

test('declaration ChZ lookup distinguishes unavailable service from missing card and clears stale results', async ({ page }) => {
  await fixtures(page);
  let fail = true;
  await page.route('**/catalog/products/lookup?*', route => fail
    ? route.fulfill({ status: 502, json: { message: 'Национальный каталог временно недоступен' } })
    : route.fulfill({ json: [] }));
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Продукция');
  await page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true }).click();
  await page.getByLabel('GTIN для поиска в ЧЗ').fill('05011846021161');
  await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Национальный каталог временно недоступен');
  await expect(page.getByRole('button', { name: 'Заполнить товар вручную', exact: true })).toHaveCount(0);
  fail = false; await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('доступная карточка не найдена');
  await page.getByLabel('GTIN для поиска в ЧЗ').fill('5011846021161');
  await expect(page.getByRole('button', { name: 'Заполнить товар вручную', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await page.getByRole('button', { name: 'Заполнить товар вручную', exact: true }).click();
  await expect(page.getByLabel('GTIN', { exact: true })).toHaveValue('05011846021161');
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('');
});

test('declaration selects a related NK declaration without INN and explicitly imports its fields and source', async ({ page }) => {
  test.slow();
  const state = await fixtures(page);
  let permitRequest: Record<string, unknown> | undefined;
  await page.route('**/catalog/products/lookup?*', route => route.fulfill({ json: [{ gtin: '05011846021161', name: 'Товар из карточки', brand: '', tnved: '2710', identification: '', okpd2: '', storageConditions: '', status: 'published' }] }));
  const permit = { attributeId: 23557, number: 'ЕАЭС TEST-1', fromDate: '2026-10-01', toDate: '2027-10-01', productName: 'Масло из выбранной декларации', applicantName: 'Новый заявитель НК', manufacturerName: 'Завод НК', tnved: '2710198200', identification: 'Масло 5W-30, артикул 123', regulations: 'ТР ТС 030/2012', status: 'Действует', statusGroup: 1, active: null, updatedAt: null };
  await page.route('**/catalog/permits/by-product', route => { permitRequest = route.request().postDataJSON(); return route.fulfill({ json: { documents: [permit, { ...permit, number: 'ЕАЭС TEST-2' }, { ...permit, attributeId: 23561, number: 'Сертификат OTHER' }], errors: [], retrievedAtUtc: '2026-10-29T10:00:00Z' } }); });
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Подстановка декларации НК');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await openDeclarationPart(page, 'Заявитель');
  await page.getByLabel('Полное наименование', { exact: true }).first().fill('Старый заявитель');
  await page.getByLabel('ИНН', { exact: true }).first().fill('7707083893');
  await page.getByLabel('Телефон', { exact: true }).first().fill('Старый телефон');
  await openDeclarationPart(page, 'Изготовитель');
  await page.getByLabel('Полное наименование', { exact: true }).fill('Завод НК');
  await page.getByLabel('Адрес', { exact: true }).last().fill('Сохранённый адрес завода');
  await openDeclarationPart(page, 'Продукция');
  await page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Выбрать товар из ЧЗ', exact: true });
  await dialog.getByLabel('GTIN для поиска в ЧЗ').fill('5011846021161'); await dialog.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await dialog.getByRole('combobox', { name: /^Декларация из ЧЗ/ }).click();
  await expect(page.getByRole('option', { name: /Сертификат OTHER/ })).toHaveCount(0);
  await page.getByRole('option', { name: /ЕАЭС TEST-2/ }).click();
  expect(permitRequest).toEqual({ gtin: '05011846021161' });
  await expect(dialog.getByRole('region', { name: 'Предпросмотр декларации из ЧЗ' })).toContainText('Новый заявитель НК');
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue('');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'declaration-related-nk-mobile.png'), animations: 'disabled', timeout: 8000 });
  await dialog.getByRole('button', { name: 'Подставить товар и выбранную декларацию', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Наименование продукции', { exact: true })).toHaveValue(permit.productName);
  await expect(page.getByRole('region', { name: 'Декларация-источник из НК' })).toContainText('ЕАЭС TEST-2');
  await openDeclarationPart(page, 'Заявитель');
  await expect(page.getByRole('textbox', { name: 'Полное наименование', exact: true }).first()).toHaveValue('Новый заявитель НК');
  await expect(page.getByRole('textbox', { name: 'ИНН', exact: true }).first()).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Телефон', exact: true }).first()).toHaveValue('');
  await openDeclarationPart(page, 'Изготовитель');
  await expect(page.getByRole('textbox', { name: 'Адрес', exact: true })).toHaveValue('Сохранённый адрес завода');
  await openDeclarationPart(page, 'Основные');
  await expect(page.getByLabel('Дата принятия', { exact: true })).toHaveValue('2026-10-01');
  await expect(page.getByLabel('Действует до', { exact: true })).toHaveValue('2027-10-01');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => state.getSaved()?.evidence).toMatchObject({ catalogDeclaration: { number: 'ЕАЭС TEST-2', ownerInn: null } });
  await expect(page).toHaveURL(/declarations\/[a-f0-9-]+$/);
  await expect(page.getByText('Есть изменения', { exact: true })).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' }); await openDeclarationPart(page, 'Продукция');
  await expect(page.getByRole('region', { name: 'Декларация-источник из НК' })).toContainText('ЕАЭС TEST-2');
});

test('related NK declaration lookup distinguishes a failure from pending registry data and clears selection on GTIN changes', async ({ page }) => {
  await fixtures(page); let fail = true;
  await page.route('**/catalog/products/lookup?*', route => route.fulfill({ json: [{ gtin: '05011846021161', name: 'Масло', brand: '', tnved: '2710', identification: '', okpd2: '', storageConditions: '', status: 'published' }] }));
  await page.route('**/catalog/permits/by-product', route => fail
    ? route.fulfill({ status: 502, json: { message: 'Сведения НК временно недоступны' } })
    : route.fulfill({ json: { documents: [], errors: [{ code: '18', number: 'ЕАЭС PENDING', message: 'Запрос направлен', registryRequestPending: true, statusGroup: 9 }], retrievedAtUtc: '2026-10-29T10:00:00Z' } }));
  await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page); await openDeclarationPart(page, 'Продукция');
  await page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true }).click(); const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GTIN для поиска в ЧЗ').fill('05011846021161'); await dialog.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await expect(dialog).toContainText('Сведения НК временно недоступны');
  await expect(dialog.getByRole('button', { name: 'Подставить данные товара', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('combobox', { name: 'Декларация из ЧЗ', exact: true })).toHaveCount(0);
  fail = false; await dialog.getByRole('button', { name: 'Повторить загрузку деклараций', exact: true }).click();
  await expect(dialog).toContainText('НК запросил сведения в государственном реестре');
  await expect(dialog).not.toContainText('НК не вернул связанных деклараций');
  await dialog.getByLabel('GTIN для поиска в ЧЗ').fill('04021799149677');
  await expect(dialog.getByText('ЕАЭС PENDING', { exact: false })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Подставить данные товара', exact: true })).toHaveCount(0);
});

test('standalone NK card creation needs no declaration and does not save or link one', async ({ page }) => {
  const state = await fixtures(page);
  let externalCard: Record<string, unknown> | null = null;
  let orderRequests = 0; let linkWrites = 0; let externalWrites = 0;
  page.on('request', request => { if (request.url().includes('/orders/')) orderRequests++; if (request.url().includes('/marking/links') && request.method() === 'POST') linkWrites++; if (/\/(cards|send)(\?|$)/.test(request.url()) && request.method() === 'POST') externalWrites++; });
  await page.route('**/honest-sign/**', route => {
    const p = new URL(route.request().url()).pathname;
    if (p.endsWith('/session')) return route.fulfill({ json: { isAuthenticated: true, hasHonestSignSession: true, certificateThumbprint: 'A'.repeat(40), honestSignSessionExpiresAtUtc: '2099-01-01T00:00:00Z' } });
    if (p.endsWith('/connectivity')) return route.fulfill({ json: { isAvailable: true } });
    if (p.endsWith('/catalog/product-groups')) return route.fulfill({ json: [{ code: 43, name: 'Моторные масла' }] });
    if (p.endsWith('/catalog/products')) return route.fulfill({ json: { items: [], page: 1, pageSize: 50, total: 0, hasNextPage: false, fromDate: '2000-01-01', toDate: '2026-10-28' } });
    if (p.endsWith('/categories')) return route.fulfill({ json: [{ id: 100, name: 'Моторные масла', parentId: 0, level: 1, isActive: true }] });
    if (p.endsWith('/attributes')) return route.fulfill({ json: [] });
    if (p.endsWith('/submissions')) return route.fulfill({ json: { items: [], hasNextPage: false } });
    if (p.endsWith('/drafts')) { externalCard = route.request().postDataJSON(); return route.fulfill({ json: { id: '88888888-8888-4888-8888-888888888888', gtin: '05011846021161', state: 'Draft', feedId: null, draftVersion: 'version-1', sendToModeration: false, createdAtUtc: '2026-10-28T10:00:00Z' } }); }
    if (p.endsWith('/status')) return route.fulfill({ json: { submissionId: '88888888-8888-4888-8888-888888888888', feedId: null, submissionState: 'Draft', status: 'Draft', receivedAtUtc: null, updatedAtUtc: null, errors: [] } });
    if (p.endsWith('/card')) return route.fulfill({ json: { submissionId: '88888888-8888-4888-8888-888888888888', gtin: '05011846021161', goodId: 0, status: 'draft', detailedStatuses: ['draft'], isSigned: false, canOrderCodes: false, canIntroduce: false, canEdit: true, canModerate: false, canSign: false, draft: externalCard, blockingOperation: null } });
    return route.fulfill({ status: 404, json: { message: 'Unconfigured catalog test route' } });
  });
  await login(page); await page.goto('/#/catalog');
  await expect(page.getByRole('heading', { name: 'Честный знак', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.getByRole('button', { name: 'Добавить новый товар', exact: true }).first().click();
  await expect(page.locator('#catalog-name')).toHaveValue('');
  await page.locator('#catalog-productGroup').fill('43');
  await page.locator('#catalog-productGroup').press('Enter');
  await expect(page.getByRole('textbox', { name: 'Название декларации', exact: true })).toHaveCount(0);
  expect(externalCard).toBeNull();
  await page.locator('#catalog-name').fill('Новое масло Premium');
  await page.locator('#catalog-gtin').fill('05011846021161');
  await page.locator('#catalog-tnved').fill('2710198200');
  await page.locator('#catalog-brand').fill('Oil Brand');
  await page.getByRole('button', { name: 'Подобрать категории' }).click();
  await page.getByRole('combobox', { name: 'Категория НК *', exact: true }).fill('100');
  await page.getByRole('combobox', { name: 'Категория НК *', exact: true }).press('Enter');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'standalone-catalog.png'), fullPage: true });
  await page.getByRole('button', { name: 'Сохранить в ЗNAK', exact: true }).click();
  await expect.poll(() => externalCard).toMatchObject({ name: 'Новое масло Premium', gtin: '05011846021161', categoryId: 100, brand: 'Oil Brand', sendToModeration: false });
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Сохранён в ЗNAK');
  expect(state.getSaved()).toBeNull(); expect(linkWrites).toBe(0); expect(orderRequests).toBe(0); expect(externalWrites).toBe(0);
  await expect(page).toHaveURL(/#\/catalog$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.marking-surface')).toHaveClass(/dark/);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'standalone-catalog-dark-mobile.png'), animations: 'disabled', timeout: 8000 });
});

test('declaration has no NK creation even through an old URL and separate catalog offers certificate login', async ({ page }) => {
  const state = await fixtures(page);
  await login(page); await page.goto('/#/declarations/new?catalog=create'); await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Продукция');
  await expect(page.getByRole('button', { name: 'Сохранить и создать карточку в ЧЗ', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true })).toBeVisible();
  expect(state.getSaved()?.product).toMatchObject({ name: '', gtin: '' });
  await page.goto('/#/catalog');
  await expect(page.locator('#honest-sign-certificate')).toBeVisible();
  expect(state.getSaved()?.product).toMatchObject({ name: '', gtin: '' });
});

test('viewer cannot create cards in the separate ChZ catalog', async ({ page }) => {
  await fixtures(page, false, {}, 'Viewer'); await login(page);
  await page.goto('/#/catalog');
  await expect(page.getByRole('alert')).toContainText('доступны специалисту или администратору');
  await expect(page.locator('#catalog-name')).toHaveCount(0);
  await expect(page.locator('#honest-sign-certificate')).toHaveCount(0);
});

test('registered declaration cannot import or create an NK product', async ({ page }) => {
  await fixtures(page, false, { status: 'Registered' });
  await login(page); await page.goto('/#/declarations/44444444-4444-4444-8444-000000000000');
  await openDeclarationPart(page, 'Продукция');
  await expect(page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить и создать карточку в ЧЗ', exact: true })).toHaveCount(0);
});

test('marking links connect a declaration to a GTIN and batch', async ({ page }) => {
  await fixtures(page); await login(page); await page.goto('/#/marking');
  await page.getByRole('combobox', { name: 'Декларация для товара' }).click();
  await page.getByRole('option', { name: /CF-26-100/ }).click();
  await page.getByLabel('GTIN товара').fill('05011846021161');
  await page.getByLabel('ID внешнего заказа').fill('synthetic-order-17');
  await page.getByLabel('Номер партии (необязательно)').fill('OIL-17');
  await page.getByRole('button', { name: 'Связать с декларацией' }).click();
  await expect(page.getByText('Связь с декларацией сохранена.')).toBeVisible();
  await expect(page.getByText(/Партия OIL-17 · Заказ synthetic-order-17/)).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'marking-links.png'), fullPage: true });
});

test('marking settings show active external sessions and save company identifiers', async ({ page }) => {
  await fixtures(page);
  await page.route('**/marking/connections', route => route.fulfill({ json: { profile: 'Sandbox', chz: { dateModified: '2026-10-20T10:00:00Z', expiresAtUtc: '2099-01-01T10:00:00Z' }, dmKod: [{ environment: 'TEST', dateModified: '2026-10-20T10:00:00Z', accessTokenExpiresAtUtc: '2099-01-01T10:00:00Z', honestSignConnectedAtUtc: null }] } }));
  await login(page); await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await expect(page.getByLabel('Успешные подключения')).toContainText('Честный знак · Наша марка');
  await page.getByLabel('ИНН участника ЧЗ').fill('7707083893');
  await page.getByLabel('OMS ID', { exact: true }).fill('11111111-1111-4111-8111-111111111111');
  await page.getByLabel('Connection ID', { exact: true }).fill('22222222-2222-4222-8222-222222222222');
  await page.getByRole('button', { name: 'Сохранить настройки ЧЗ' }).click();
  await expect(page.getByText('Настройки сохранены. Выполните вход по сертификату в разделе «ЧЗ и Наша марка».')).toBeVisible();
});

test('code batch import preserves GS and requires physical confirmation', async ({ page }) => {
  await fixtures(page); let imported: Record<string, unknown> | undefined;
  await page.route('**/marking/batches', route => { if (route.request().method() === 'POST') imported = route.request().postDataJSON(); return route.fallback(); });
  await login(page); await page.goto('/#/marking');
  await page.getByRole('link', { name: 'Партии и коды' }).click();
  await page.getByRole('combobox', { name: 'Декларация партии' }).click(); await page.getByRole('option', { name: /CF-26-100/ }).click();
  await expect(page).toHaveURL(/declarationId=44444444-4444-4444-8444-000000000000/);
  await expect(page.getByLabel('Название партии')).not.toHaveValue('');
  await page.getByLabel('GTIN партии').fill('05011846021161');
  await page.getByLabel('Полные коды Data Matrix').fill('010501184602116121SYNTHETIC<GS>93TEST');
  await expect(page.getByRole('button', { name: 'Сохранить партию и связать с декларацией' })).toBeDisabled();
  await page.getByLabel('Коды нанесены, физический результат и состав партии проверены').check();
  await page.getByRole('button', { name: 'Сохранить партию и связать с декларацией' }).click();
  await expect(page.getByText(/Состав партии сохранён и связан с декларацией/)).toBeVisible();
  expect(imported?.codes).toEqual(['010501184602116121SYNTHETIC\u001d93TEST']);
  expect(imported?.physicalOutcomesConfirmed).toBe(true);
});

async function fillBatch(page: Page) {
  await login(page); await page.goto('/#/marking'); await page.getByRole('link', { name: 'Партии и коды' }).click();
  await page.getByRole('combobox', { name: 'Декларация партии' }).click(); await page.getByRole('option', { name: /CF-26-100/ }).click();
  await expect(page).toHaveURL(/declarationId=44444444-4444-4444-8444-000000000000/);
  await expect(page.getByRole('combobox', { name: 'Декларация партии' })).toContainText('CF-26-100');
  await page.getByLabel('Название партии').fill('Масло · партия OIL-42'); await page.getByLabel('GTIN партии').fill('05011846021161');
}

test('batch file import, journal and download preserve full code and GS on mobile in dark theme', async ({ page }) => {
  await fixtures(page); await fillBatch(page);
  const fullCode = '010501184602116121SYNTHETIC\u001d93tail,"x"';
  await page.getByLabel('Файл с кодами партии').setInputFiles({ name: 'codes.csv', mimeType: 'text/csv', buffer: Buffer.from('\uFEFFcode\r\n"' + fullCode.replaceAll('"', '""') + '"\r\n') });
  await expect(page.getByText('Загружено кодов: 1. Проверьте состав перед сохранением.')).toBeVisible();
  await page.getByLabel('Коды нанесены, физический результат и состав партии проверены').check();
  await page.getByRole('button', { name: 'Сохранить партию и связать с декларацией' }).click();
  const dialog = page.getByRole('dialog', { name: 'Масло · партия OIL-42', exact: true });
  await expect(dialog.getByRole('table', { name: 'Состав кодов партии' })).toBeVisible();
  await expect(dialog.getByText(fullCode.replaceAll('\u001d', '<GS>'), { exact: true })).toBeVisible();
  const downloadEvent = page.waitForEvent('download'); await dialog.getByRole('button', { name: 'Скачать полные коды TXT' }).click();
  const file = await downloadEvent; expect(fs.readFileSync((await file.path())!, 'utf8')).toBe(fullCode + '\r\n');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('textbox', { name: 'Поиск партии, GTIN или документа' }).fill('OIL-42'); await page.getByRole('button', { name: 'Найти', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click(); await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Масло · партия OIL-42', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'marking-batches-dark-mobile.png'), fullPage: true });
});

test('unknown batch outcome retries identical frozen request without duplicate and can recover after reload', async ({ page }) => {
  const fixture = await fixtures(page); fixture.loseBatchResponseOnce(); await fillBatch(page);
  await page.getByLabel('Полные коды Data Matrix').fill('010501184602116121SYNTHETIC<GS>93TAIL');
  await page.getByLabel('Коды нанесены, физический результат и состав партии проверены').check();
  await page.getByRole('button', { name: 'Сохранить партию и связать с декларацией' }).click();
  await expect(page.getByRole('button', { name: 'Проверить и повторить сохранение' })).toBeVisible();
  await expect(page.getByLabel('GTIN партии')).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Декларация партии' })).toBeDisabled();
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage)); expect(stored).not.toContain('SYNTHETIC');
  await page.getByRole('button', { name: 'Проверить и повторить сохранение' }).click();
  await expect(page.getByRole('dialog', { name: 'Масло · партия OIL-42' })).toBeVisible();
  expect(fixture.batchSubmissions).toHaveLength(2); expect(fixture.batchSubmissions[0]).toEqual(fixture.batchSubmissions[1]);
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  fixture.loseBatchResponseOnce(); await page.getByLabel('Полные коды Data Matrix').fill('010501184602116121SECOND<GS>93TAIL'); await page.getByLabel('Коды нанесены, физический результат и состав партии проверены').check();
  await page.getByRole('button', { name: 'Сохранить партию и связать с декларацией' }).click(); await expect(page.getByRole('button', { name: 'Проверить и повторить сохранение' })).toBeVisible();
  await page.reload(); await page.getByRole('button', { name: 'Проверить сохранение', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Масло · партия OIL-42' })).toBeVisible(); expect(fixture.batchSubmissions).toHaveLength(3);
});

test('viewer sees batch journal but cannot import or request raw codes', async ({ page }) => {
  await fixtures(page, false, {}, 'Viewer'); let rawRequests = 0;
  const row = { id: '77777777-7777-4777-8777-777777777777', title: 'Партия для наблюдателя', uploadedAtUtc: '2026-10-20T10:00:00Z', compositionConfirmed: true, codes: 10, boxes: 0, pallets: 0, declarations: [] };
  await page.route('**/marking/batches*', route => route.fulfill({ json: { items: [row], total: 1, page: 1, pageSize: 10 } }));
  await page.route('**/marking/batches/**', route => { if (route.request().url().endsWith('/codes')) rawRequests++; return route.fulfill({ json: row }); });
  await login(page); await page.goto('/#/marking'); await page.getByRole('link', { name: 'Партии и коды' }).click();
  await expect(page.getByLabel('Полные коды Data Matrix')).toHaveCount(0); await page.getByRole('button', { name: 'Открыть партию' }).click();
  await expect(page.getByText('Просмотр полных кодов и скачивание доступны специалисту или администратору компании.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Скачать полные коды TXT' })).toHaveCount(0); expect(rawRequests).toBe(0);
});

test('DMkod login uses the company API and TEST context without retaining password', async ({ page }) => {
  await fixtures(page); let sent: { body: unknown; headers: Record<string, string>; url: string } | undefined;
  await page.route('**/marking/dmkod/auth/sign-in', route => { const r = route.request(); sent = { body: r.postDataJSON(), headers: r.headers(), url: r.url() }; return route.fulfill({ status: 400, json: { message: 'Тестовый ответ: неверный пароль DMkod.' } }); });
  await login(page); await page.goto('/#/marking'); await page.getByRole('link', { name: 'Наша марка', exact: true }).click();
  await page.getByLabel('Имя пользователя', { exact: true }).fill('synthetic-operator'); await page.getByLabel('Пароль', { exact: true }).fill('synthetic-secret');
  await page.getByRole('button', { name: 'Войти в DMkod', exact: true }).click();
  await expect(page.getByText('Тестовый ответ: неверный пароль DMkod.')).toBeVisible();
  expect(sent?.url).toContain('/api/firms/11111111-1111-4111-8111-111111111111/marking/');
  expect(sent?.headers.authorization).toBe('Bearer ui-test-token'); expect(sent?.headers['x-dmkod-environment']).toBe('TEST');
  expect(sent?.body).toEqual({ username: 'synthetic-operator', password: 'synthetic-secret' });
  expect(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain('synthetic-secret');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'marking-dmkod.png'), fullPage: true });
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'marking-dmkod-dark-mobile.png'), fullPage: true });
});

test('company switch during certificate signing prevents authentication submission', async ({ page }) => {
  await fixtures(page); let submissions = 0;
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const cert = { HasPrivateKey: async () => true, SubjectName: 'CN=Synthetic test', IssuerName: 'Test', Thumbprint: 'A'.repeat(40), ValidFromDate: '2026-01-01', ValidToDate: '2099-01-01' };
    const certs = { Count: 1, Find: async () => certs, Item: async () => cert };
    w.cadesplugin = { CreateObjectAsync: async (kind: string) => {
      if (kind === 'CAdESCOM.Store') return { Certificates: certs, Open: async () => {}, Close: async () => {} };
      if (kind === 'CADESCOM.CPAttribute') return { propset_Name: async () => {}, propset_Value: async () => {} };
      if (kind === 'CAdESCOM.CPSigner') return { propset_Certificate: async () => {}, propset_CheckCertificate: async () => {}, propset_Options: async () => {}, AuthenticatedAttributes2: { Add: async () => {} } };
      return { propset_ContentEncoding: async () => {}, propset_Content: async () => {}, SignCades: () => new Promise(resolve => { w.testSigningStarted = true; w.testReleaseSigning = () => { w.testSigningFinished = true; resolve('synthetic-signature'); }; }) };
    } };
  });
  await page.route('**/honest-sign/auth/challenge', route => route.fulfill({ json: { uuid: 'test-challenge', data: 'test-data' } }));
  await page.route('**/honest-sign/auth/sign-in', route => { submissions++; return route.fulfill({ json: {} }); });
  await login(page); await page.goto('/#/marking'); await page.getByRole('link', { name: 'Честный знак', exact: true }).click();
  await page.getByRole('link', { name: 'Национальный каталог', exact: true }).click();
  await page.getByRole('combobox', { name: 'Сертификат', exact: true }).selectOption('A'.repeat(40));
  await page.getByRole('button', { name: 'Войти по сертификату', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).testSigningStarted)).toBe(true);
  await page.getByRole('combobox', { name: 'Компания', exact: true }).selectOption('22222222-2222-4222-8222-222222222222');
  await expect(page).toHaveURL(/#\/crpt$/);
  await page.evaluate(() => ((window as unknown as Record<string, () => void>).testReleaseSigning)());
  await expect.poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).testSigningFinished)).toBe(true);
  // Drain the continuation after the mock plugin resolves.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(submissions).toBe(0);
});

test('NK permit lookup preserves pending registry status and supports owner GTIN lookup', async ({ page }) => {
  const state = await fixtures(page); const searches: { path: string; body: unknown }[] = [];
  let failLookup = false;
  await page.route('**/honest-sign/**', route => {
    const p = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ json: body });
    if (p.endsWith('/session')) return json({ isAuthenticated: true, hasHonestSignSession: true, certificateThumbprint: 'A'.repeat(40), honestSignSessionExpiresAtUtc: '2099-01-01T00:00:00Z' });
    if (p.endsWith('/catalog/product-groups')) return json([{ code: 43, name: 'Моторные масла' }]);
    if (p.endsWith('/catalog/products')) return json({ items: [], page: 1, pageSize: 50, total: 0, hasNextPage: false, fromDate: '2000-01-01', toDate: '2026-10-28' });
    if (p.includes('/catalog/permits/')) {
      searches.push({ path: p, body: route.request().postDataJSON() });
      if (failLookup) return route.fulfill({ status: 502, json: { message: 'НК временно недоступен' } });
      return json({ documents: p.endsWith('/by-product') ? [{ attributeId: 23561, number: 'Сертификат TEST', fromDate: '2026-10-28', toDate: null, productName: 'Масло', applicantName: 'ООО Заявитель', manufacturerName: 'Завод TEST', tnved: '2710', identification: null, regulations: null, status: 'Действует', statusGroup: 1, active: null, updatedAt: null }] : [], errors: p.endsWith('/by-document') ? [{ code: '18', number: 'ЕАЭС TEST', message: 'Запрос направлен', registryRequestPending: true, statusGroup: 9 }] : [], retrievedAtUtc: '2026-10-28T12:00:00Z' });
    }
    return json({});
  });
  await login(page); await page.goto('/#/catalog');
  await page.getByRole('tab', { name: 'Разрешительные документы', exact: true }).click();
  expect(searches).toHaveLength(0);
  await page.getByLabel('Номер документа', { exact: true }).fill('ЕАЭС TEST');
  await page.getByLabel('Дата регистрации', { exact: true }).fill('2026-10-28');
  await page.getByRole('button', { name: 'Проверить в НК', exact: true }).click();
  await expect(page.getByText(/НК запросил сведения в государственном реестре/)).toBeVisible();
  expect(searches[0].body).toEqual({ documents: [{ attributeId: 23557, number: 'ЕАЭС TEST', date: '2026-10-28' }] });
  await page.getByLabel('Способ поиска').selectOption('product');
  await page.getByLabel('GTIN', { exact: true }).fill('05011846021161');
  await page.getByRole('button', { name: 'Проверить в НК', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Сертификат соответствия: Сертификат TEST' })).toBeVisible();
  await expect(page.getByText('Завод TEST', { exact: true })).toBeVisible();
  expect(searches[1].body).toEqual({ gtin: '05011846021161' });
  await page.getByLabel('ИНН владельца карточки').fill('7707083893');
  await page.getByRole('button', { name: 'Проверить в НК', exact: true }).click();
  await expect.poll(() => searches.length).toBe(3);
  expect(searches[2].body).toEqual({ gtin: '05011846021161', inn: '7707083893' });
  failLookup = true;
  await page.getByRole('button', { name: 'Проверить в НК', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Разрешительные документы', exact: true }).getByRole('alert')).toContainText('НК временно недоступен');
  await expect(page.getByText('Завод TEST', { exact: true })).toHaveCount(0);
  expect(state.getSaved()).toBeNull();
});

test('motor oil catalog prefills product and declaration permit using loaded category attributes', async ({ page }) => {
  await fixtures(page, false, { registrationNumber: 'ЕАЭС N TEST-123', adoptedAt: '2026-10-15', product: { name: 'Масло 5W-30', gtin: '05011846021161', tnVed: '2710198200' } });
  await page.route('**/honest-sign/**', route => {
    const p = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ json: body });
    if (p.endsWith('/session')) return json({ isAuthenticated: true, hasHonestSignSession: true, certificateThumbprint: 'A'.repeat(40), honestSignSessionExpiresAtUtc: '2099-01-01T00:00:00Z' });
    if (p.endsWith('/participants/product-groups')) return json(['autofluids']);
    if (p.endsWith('/connectivity')) return json({ isAvailable: true });
    if (p.endsWith('/orders/search')) return json({ items: [], totalItems: 0 });
    if (p.endsWith('/catalog/submissions')) return json({ items: [], hasNextPage: false });
    if (p.endsWith('/catalog/product-groups')) return json([{ code: 43, name: 'Моторные масла' }]);
    if (p.endsWith('/catalog/products')) return json({ items: [], page: 1, pageSize: 50, total: 0, hasNextPage: false, fromDate: '2000-01-01', toDate: '2026-10-28' });
    if (p.endsWith('/categories')) return json([{ id: 100, name: 'Моторные масла', parentId: 0, level: 1, isActive: true }]);
    if (p.endsWith('/attributes')) return json([{ id: 23557, name: 'Декларация о соответствии', groupName: 'Разрешительные документы', fieldType: 'string', requirement: 'o', isMultiple: false, multiplicityType: null, presetOnly: false, options: [], valueTypes: [], dependencies: [], isFirstLayer: true, isSecondLayer: false, hasUnsupportedDictionary: false }]);
    return json({});
  });
  await login(page); await page.goto('/#/marking');
  await page.getByRole('combobox', { name: 'Декларация для товара' }).click(); await page.getByRole('option', { name: /CF-26-100/ }).click();
  await page.getByRole('link', { name: 'Честный знак', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Национальный каталог', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Добавить новый товар', exact: true }).first().click();
  await page.locator('#catalog-productGroup').fill('43');
  await page.locator('#catalog-productGroup').press('Enter');
  await page.getByRole('button', { name: 'Подставить данные декларации' }).click();
  await expect(page.getByLabel('Полное наименование товара *', { exact: true })).toHaveValue('Масло 5W-30');
  await page.getByRole('button', { name: 'Подобрать категории' }).click();
  await page.getByRole('combobox', { name: 'Категория НК *', exact: true }).fill('100');
  await page.getByRole('combobox', { name: 'Категория НК *', exact: true }).press('Enter');
  await page.getByRole('button', { name: /^Разрешительные документы/ }).click();
  await expect(page.getByRole('group', { name: 'Декларация о соответствии' })).toBeVisible();
  await page.getByRole('button', { name: 'Подставить данные декларации' }).click();
  await expect(page.locator('#catalog-attribute-23557-0')).toHaveValue('ЕАЭС N TEST-123');
  await expect(page.locator('#catalog-attribute-23557-0-date')).toHaveValue('2026-10-15');
  await expect(page.locator('#catalog-gtin')).toHaveValue('05011846021161');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'marking-catalog-declaration.png'), fullPage: true });
});
test('login screen and overview desktop rendering', async ({ page }) => {
  await fixtures(page); const screenshots = path.resolve('..', 'artifacts', 'screenshots'); fs.mkdirSync(screenshots, { recursive: true });
  await page.goto('/'); await expect(page.getByRole('heading', { name: 'С возвращением' })).toBeVisible();
  await page.screenshot({ path: path.join(screenshots, 'ui-login.png'), fullPage: true, animations: 'disabled' });
  await login(page); await expect(page.getByRole('table')).toBeVisible();
  await page.screenshot({ path: path.join(screenshots, 'ui-overview.png'), fullPage: true, animations: 'disabled' });
  await page.reload(); await expect(page.getByRole('heading', { name: 'Добрый день, Виктор' })).toBeVisible();
});
test('search, filtering and responsive registry', async ({ page }) => {
  await fixtures(page); await login(page); await page.getByRole('link', { name: 'Декларации', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Декларации', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Поиск деклараций' }).fill('Одежда');
  await expect(page.getByRole('link', { name: 'Одежда второго слоя', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Мебель для офиса', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Поиск деклараций' }).fill('');
  await expect(page.getByRole('link', { name: 'Мебель для офиса', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Черновики', exact: true }).click();
  await expect(page.getByText('Черновик', { exact: true })).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Открыть меню' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'ui-mobile.png'), fullPage: true, animations: 'disabled' });
});
test('new declaration validates title and sends entered data', async ({ page }) => {
  const fixture = await fixtures(page); await login(page); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page);
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(page.getByText('Укажите название документа')).toBeVisible();
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Проверка пользовательской формы');
  await openDeclarationPart(page, 'Продукция'); await page.getByLabel('Наименование продукции', { exact: true }).fill('Упаковочная машина');
  await page.getByLabel('Код ТН ВЭД', { exact: true }).fill('8422400008');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(page.getByText('Декларация сохранена')).toBeVisible();
  expect(fixture.getSaved()?.title).toBe('Проверка пользовательской формы');
  expect(fixture.getSaved()?.product).toMatchObject({ name: 'Упаковочная машина', tnVed: '8422400008' });
});

const lookupCandidate = { name: 'ООО «Тестовый заявитель»', inn: '7707083893', ogrn: '1027700132195', kpp: '773601001', address: 'Москва, адрес из источника', type: 'LEGAL', branchType: 'MAIN', status: 'ACTIVE', managerName: 'Иванов Иван Иванович', managerPosition: 'Генеральный директор', dataInvalid: false, shortName: 'Тестовый заявитель', legalForm: 'Общество с ограниченной ответственностью', registrationDate: '2003-01-01', registrationAuthority: 'Тестовая налоговая инспекция', standardizedAddress: 'г Москва, тестовый адрес' };

async function identityLookup(page: Page, candidate = lookupCandidate, side = 0) {
  await page.route('**/organizations/lookup', route => route.fulfill({ json: { items: [candidate], retrievedAt: '2026-10-27T10:00:00Z', fromCache: false } }));
  await login(page); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page); await openDeclarationPart(page, side === 1 ? 'Изготовитель' : 'Заявитель');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const dialog = organizationLookupSurface(page);
  await dialog.getByLabel('ИНН или ОГРН / ОГРНИП').fill(candidate.inn || candidate.ogrn);
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  return dialog;
}

test('organization identity saves a new company without any overwrite warning', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true); const dialog = await identityLookup(page);
  await dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' })).toBeHidden();
  expect(fixture.getOrganizations()).toHaveLength(1); expect(fixture.getOrganizations()[0]).toMatchObject({ inn: lookupCandidate.inn, kpp: lookupCandidate.kpp });
});

test('organization identity adds a new directory card after an INN-only lookup without overwrite warnings', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  await page.route('**/organizations/lookup', route => route.fulfill({ json: { items: [lookupCandidate], retrievedAt: '2026-10-27T10:00:00Z', fromCache: false } }));
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить компанию' }).click();
  const editor = page.getByRole('dialog', { name: 'Новая компания' });
  await editor.getByLabel('ИНН', { exact: true }).fill(lookupCandidate.inn);
  await editor.getByLabel('КПП', { exact: true }).fill(lookupCandidate.kpp);
  await editor.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).click();
  const lookup = organizationLookupSurface(page);
  await lookup.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  await expect(lookup).toBeHidden();
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: lookupCandidate.name })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Реквизиты формы будут заменены' })).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' })).toBeHidden();
  expect(fixture.getOrganizations()).toHaveLength(1);
});

test('organization identity keeps different KPP branches separate without overwrite confirmation', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  fixture.seedOrganization({ ...lookupCandidate, name: 'Головная организация', phone: 'Ручной телефон' });
  const candidate = { ...lookupCandidate, name: 'Другой филиал', kpp: '540602001', branchType: 'BRANCH' };
  const dialog = await identityLookup(page, candidate);
  await dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }).click();
  await expect(dialog).toBeHidden(); expect(fixture.getOrganizations()).toHaveLength(2);
  expect(fixture.getOrganizations()[0]).toMatchObject({ name: 'Головная организация', phone: 'Ручной телефон', kpp: lookupCandidate.kpp });
  await expect(page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' })).toBeHidden();
});

for (const individual of [false, true]) {
  test(`organization identity confirms replacement only for an existing ${individual ? 'individual without KPP' : 'INN and KPP pair'}`, async ({ page }) => {
    const fixture = await fixtures(page, true, {}, 'Admin', true);
    const candidate = individual ? { ...lookupCandidate, inn: '500100732259', ogrn: '304500116000157', kpp: '', type: 'INDIVIDUAL' } : lookupCandidate;
    fixture.seedOrganization({ ...candidate, name: 'Существующая карточка', kind: 'Applicant', phone: 'Ручной телефон' });
    const dialog = await identityLookup(page, candidate, 1);
    const save = dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }); await save.click();
    const warning = page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' });
    await expect(warning).toContainText('Существующая карточка'); await expect(warning).toContainText(`ИНН ${candidate.inn}`);
    await expect(warning).toContainText(candidate.kpp ? `КПП ${candidate.kpp}` : 'КПП не указан');
    await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
    expect(fixture.getOrganizations()[0].phone).toBe('Ручной телефон'); expect(fixture.getOrganizations()).toHaveLength(1);
    await save.click(); await warning.getByRole('button', { name: 'Продолжить', exact: true }).click();
    await expect(dialog).toBeHidden(); expect(fixture.getOrganizations()).toHaveLength(1);
    expect(fixture.getOrganizations()[0]).toMatchObject({ id: '77777777-7777-4777-8777-000000000000', kind: 'Both', phone: '' });
  });
}

test('organization identity lookup failure does not blindly save and can be retried', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true); const dialog = await identityLookup(page); let failed = true;
  await page.route('**/organizations/match?*', route => failed ? route.fulfill({ status: 503, json: { detail: 'Проверка справочника недоступна' } }) : route.fallback());
  const save = dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }); await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Проверка справочника недоступна'); expect(fixture.getOrganizations()).toHaveLength(0);
  failed = false; await save.click(); await expect(dialog).toBeHidden(); expect(fixture.getOrganizations()).toHaveLength(1);
});

test('organization identity handles a concurrent insert without silent replacement', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true); const dialog = await identityLookup(page); let concurrent = true;
  await page.route('**/organizations/match?*', async route => {
    if (!concurrent) return route.fallback(); concurrent = false;
    fixture.seedOrganization({ ...lookupCandidate, name: 'Создана в другой сессии', phone: 'Сохраняемый телефон' });
    await route.fulfill({ json: { organization: null } });
  });
  const save = dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }); await save.click();
  await expect(dialog.getByRole('alert')).toContainText('уже есть в справочнике');
  expect(fixture.getOrganizations()).toHaveLength(1); expect(fixture.getOrganizations()[0].phone).toBe('Сохраняемый телефон');
  await save.click(); const warning = page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' });
  await expect(warning).toContainText('Создана в другой сессии'); await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
  expect(fixture.getOrganizations()[0].phone).toBe('Сохраняемый телефон');
});

test('organization identity rejects manual duplicates and changing a branch into another existing pair', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  fixture.seedOrganization({ ...lookupCandidate });
  fixture.seedOrganization({ ...lookupCandidate, id: '77777777-7777-4777-8777-000000000001', name: 'Другой филиал', kpp: '540602001' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить компанию' }).click();
  const editor = page.getByRole('dialog', { name: 'Новая компания' });
  await editor.getByRole('textbox', { name: 'Полное наименование', exact: true }).fill('Новый дубль');
  await editor.getByLabel('ИНН', { exact: true }).fill(lookupCandidate.inn); await editor.getByLabel('КПП', { exact: true }).fill(lookupCandidate.kpp);
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(editor.getByRole('alert').last()).toContainText('уже есть в справочнике'); expect(fixture.getOrganizations()).toHaveLength(2);
  await editor.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать Другой филиал', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Редактирование компании' }); await edit.getByLabel('КПП', { exact: true }).fill(lookupCandidate.kpp);
  await edit.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(edit.getByRole('alert').last()).toContainText('уже есть в справочнике'); expect(fixture.getOrganizations()[1].kpp).toBe('540602001');
});

test('organization identity applies a first lookup to an empty form without a replacement warning', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true); const dialog = await identityLookup(page);
  await dialog.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click(); await expect(dialog).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Реквизиты формы будут заменены' })).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Ручные данные будут перезаписаны' })).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Полное наименование', exact: true }).first()).toHaveValue(lookupCandidate.name);
  expect(fixture.getOrganizations()).toHaveLength(0);
});

test('company change flag previews old and new values before requesting an update', async ({ page }) => {
  const fixture = await fixtures(page, true);
  const changes = [
    { field: 'name', oldValue: lookupCandidate.name, newValue: 'Новое наименование компании', isManual: false },
    { field: 'address', oldValue: 'Старый адрес', newValue: 'Новый адрес с длинным названием улицы и корпуса '.repeat(8), isManual: false },
    { field: 'phone', oldValue: 'Ручной телефон', newValue: '', isManual: true },
    { field: 'registrationDate', oldValue: null, newValue: '2003-01-01', isManual: true },
    { field: 'registryStatus', oldValue: 'ACTIVE', newValue: 'LIQUIDATED', isManual: false },
    { field: 'dataInvalid', oldValue: 'false', newValue: 'true', isManual: false }
  ];
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', phone: 'Ручной телефон', address: 'Старый адрес', hasRegistryChanges: true, registryChanges: changes });
  await login(page); await page.goto('/#/directories');
  const flag = page.getByRole('button', { name: `Есть изменения в ${lookupCandidate.name}`, exact: true });
  await flag.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Изменения в компании', exact: true });
  await expect(dialog).toBeVisible();
  const table = dialog.getByRole('table', { name: 'Сравнение реквизитов компании' });
  await expect(table.getByRole('row').filter({ hasText: 'Полное наименование' })).toContainText(lookupCandidate.name);
  await expect(table.getByRole('row').filter({ hasText: 'Полное наименование' })).toContainText('Новое наименование компании');
  await expect(table.getByRole('row').filter({ hasText: 'Телефон' })).toContainText('Не указано');
  await expect(table.getByRole('row').filter({ hasText: 'Телефон' })).toContainText('Ручное поле');
  await expect(table.getByRole('row').filter({ hasText: 'Дата регистрации' })).toContainText('01.01.2003');
  await expect(table.getByRole('row').filter({ hasText: 'Статус организации' })).toContainText('Действующая');
  await expect(table.getByRole('row').filter({ hasText: 'Статус организации' })).toContainText('Ликвидирована');
  expect(fixture.getDirectoryRefreshes()).toBe(0);
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click(); await expect(flag).toBeVisible();
  await flag.click(); await dialog.getByRole('button', { name: 'Обновить компанию', exact: true }).click();
  const choice = page.getByRole('dialog', { name: 'Перезаписать ручные поля?' });
  await expect(choice).toBeVisible(); expect(fixture.getDirectoryRefreshes()).toBe(0);
  await choice.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 }); await flag.click();
  await expect(table).toBeHidden();
  await expect(dialog.getByText('Новое наименование компании', { exact: true }).filter({ visible: true })).toBeVisible();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'organization-changes-mobile.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  expect(fixture.getOrganizations()[0]).toMatchObject({ name: lookupCandidate.name, phone: 'Ручной телефон', hasRegistryChanges: true });
});

test('viewer can inspect company changes and retry a failed preview without updating', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Viewer');
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', hasRegistryChanges: true, registryChanges: [{ field: 'name', oldValue: lookupCandidate.name, newValue: 'Новое имя для просмотра', isManual: false }] });
  await login(page); await page.goto('/#/directories');
  await page.route('**/organizations/*/changes', async route => { await page.unroute('**/organizations/*/changes'); await route.fulfill({ status: 503, json: { detail: 'Не удалось загрузить сравнение' } }); });
  await page.getByRole('button', { name: /^Есть изменения в / }).click();
  const dialog = page.getByRole('dialog', { name: 'Изменения в компании', exact: true });
  await expect(dialog.getByRole('alert')).toContainText('Не удалось загрузить сравнение');
  await dialog.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(dialog.getByText('Новое имя для просмотра', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Обновить компанию', exact: true })).toHaveCount(0);
  expect(fixture.getDirectoryRefreshes()).toBe(0);
});

test('refresh always asks whether to preserve manual fields and cancellation sends no request', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  const key = 'certflow.dadata-overwrite-warning.v1.33333333-3333-4333-8333-333333333333';
  await page.addInitScript(key => localStorage.setItem(key, 'hidden'), key);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', phone: 'Ручной телефон', email: 'manual@example.com', registrationAuthority: 'Вручную', signatory: 'Подписант', manuallyEditedFields: ['phone', 'email', 'registrationAuthority', 'signatory'], hasRegistryChanges: true });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  const refresh = () => page.getByRole('button', { name: /^Обновить / }).click();
  const warning = page.getByRole('dialog', { name: 'Перезаписать ручные поля?' });
  await expect(page.getByText('Есть изменения', { exact: true })).toBeVisible();
  await refresh(); await expect(warning).toBeVisible();
  await expect(warning.getByRole('checkbox')).toHaveCount(0);
  expect(fixture.getDirectoryRefreshes()).toBe(0);
  await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
  expect(fixture.getOrganizations()[0].phone).toBe('Ручной телефон'); expect(fixture.getDirectoryRefreshes()).toBe(0);
  await refresh();
  await warning.getByRole('button', { name: 'Сохранить ручные поля', exact: true }).click();
  await expect.poll(() => fixture.getDirectoryRefreshes()).toBe(1);
  expect(fixture.getOrganizations()[0]).toMatchObject({ name: 'Обновлённая компания', phone: 'Ручной телефон', email: 'manual@example.com', registrationAuthority: 'Вручную', signatory: 'Подписант' });
  await expect(page.getByText('Есть изменения', { exact: true })).toBeHidden();
  await refresh(); await expect(warning).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'dadata-overwrite-warning-mobile.png'), fullPage: true, animations: 'disabled' });
  await warning.getByRole('button', { name: 'Перезаписать', exact: true }).click();
  await expect.poll(() => fixture.getDirectoryRefreshes()).toBe(2);
  expect(fixture.getOrganizations()[0]).toMatchObject({ phone: '', email: '', registrationAuthority: '', signatory: '' });
  await page.reload(); await refresh();
  await expect(warning).toBeVisible(); expect(fixture.getDirectoryRefreshes()).toBe(2);
  await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
});

test('ordinary manual edits save without a warning and refresh asks for a choice', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', phone: 'Старый телефон' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: `Редактировать ${lookupCandidate.name}`, exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Редактирование компании' });
  await editor.getByLabel('Телефон', { exact: true }).fill('+7 999 123-45-67');
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Перезаписать ручные поля?' });
  await expect(editor).toBeHidden(); await expect(warning).toBeHidden();
  expect(fixture.getOrganizations()[0].phone).toBe('+7 999 123-45-67');
  await page.getByRole('button', { name: `Обновить ${lookupCandidate.name}`, exact: true }).click();
  await expect(warning).toBeVisible(); await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
  expect(fixture.getOrganizations()[0].phone).toBe('+7 999 123-45-67'); expect(fixture.getDirectoryRefreshes()).toBe(0);
});

test('lookup replacement waits for overwrite confirmation and cancellation preserves manual form values', async ({ page }) => {
  await fixtures(page, true, {}, 'Admin', true);
  await page.route('**/organizations/lookup', route => route.fulfill({ json: { items: [{ ...lookupCandidate, registrationAuthority: '' }], retrievedAt: '2026-10-21T10:00:00Z', fromCache: false } }));
  await login(page); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page); await openDeclarationPart(page, 'Заявитель');
  const authority = page.getByLabel('Регистрирующий орган', { exact: true }).first(); const phone = page.getByLabel('Телефон', { exact: true }).first();
  await authority.fill('Ручной орган'); await phone.fill('+7 999 111-22-33');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const lookup = organizationLookupSurface(page);
  await lookup.getByLabel('ИНН или ОГРН / ОГРНИП').fill(lookupCandidate.inn);
  await lookup.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Реквизиты формы будут заменены' });
  await warning.getByRole('button', { name: 'Отмена', exact: true }).click();
  await lookup.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(authority).toHaveValue('Ручной орган'); await expect(phone).toHaveValue('+7 999 111-22-33');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  await lookup.getByLabel('ИНН или ОГРН / ОГРНИП').fill(lookupCandidate.inn);
  await lookup.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  await warning.getByRole('button', { name: 'Продолжить', exact: true }).click(); await expect(lookup).toBeHidden();
  await expect(authority).toHaveValue(''); await expect(phone).toHaveValue('');
});

test('manual phone and registration authority can be entered but are replaced by another empty lookup', async ({ page }) => {
  const fixture = await fixtures(page, true); let requests = 0;
  await page.route('**/organizations/lookup', route => { requests++; return route.fulfill({ json: { items: [{ ...lookupCandidate, registrationAuthority: '' }], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } }); });
  await login(page); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page); await openDeclarationPart(page, 'Заявитель');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const dialog = organizationLookupSurface(page);
  await dialog.getByLabel('ИНН или ОГРН / ОГРНИП').fill(lookupCandidate.inn);
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await dialog.getByLabel('Телефон', { exact: true }).fill('+375 29 123-45-67');
  await dialog.getByLabel('Регистрирующий орган', { exact: true }).fill('Инспекция, указанная вручную');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'manual-organization-details.png'), fullPage: true, animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }).click(); await expect(dialog).toBeHidden();
  expect(fixture.getOrganizations()[0]).toMatchObject({ phone: '+375 29 123-45-67', registrationAuthority: 'Инспекция, указанная вручную' });
  expect(fixture.getOrganizations()[0].manuallyEditedFields).toEqual(expect.arrayContaining(['phone', 'registrationAuthority']));
  await expect(page.getByLabel('Телефон', { exact: true }).first()).toHaveValue('+375 29 123-45-67');
  await expect(page.getByLabel('Регистрирующий орган', { exact: true }).first()).toHaveValue('Инспекция, указанная вручную');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  await expect(dialog.getByLabel('Регистрирующий орган', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Телефон', { exact: true })).toHaveValue('');
  await dialog.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  await expect(page.getByLabel('Регистрирующий орган', { exact: true }).first()).toHaveValue('');
  expect(requests).toBe(2);
});

test('builder saves manual company details and reuses them by OGRN separately from the registry', async ({ page }) => {
  test.setTimeout(60000);
  const fixture = await fixtures(page, true);
  const ogrn = '1077761726790';
  const phone = '+7 999 123-45-67';
  const email = 'directory-contacts@example.com';
  const name = 'Заявитель с ручными контактами';
  const registrySearches: string[] = [];
  await page.route('**/organizations/lookup', route => {
    registrySearches.push(route.request().postDataJSON().query);
    return route.fulfill({ json: { items: [], retrievedAt: '2026-11-19T12:00:00Z', fromCache: false } });
  });
  await login(page);
  await page.goto('/#/declarations/new');
  await createDeclarationDraft(page, 'Макет с новыми реквизитами');
  await page.getByRole('button', { name: 'Вручную', exact: true }).click();
  await page.getByLabel('Полное наименование', { exact: true }).fill(name);
  await page.getByLabel('ОГРН / ОГРНИП', { exact: true }).fill(ogrn);
  await page.getByLabel('Телефон', { exact: true }).fill(phone);
  await page.getByLabel('Электронная почта', { exact: true }).fill(email);
  const addCompany = page.getByRole('button', { name: 'Добавить в справочник', exact: true });
  await addCompany.click();
  await expect.poll(() => fixture.getOrganizations()[0]).toMatchObject({ kind: 'Applicant', name, ogrn, phone, email });
  await expect(addCompany).toHaveCount(0);

  await page.goto('/#/declarations/new');
  await createDeclarationDraft(page, 'Макет с повторной подстановкой');
  const directory = page.getByRole('combobox', { name: 'Подставить из справочника' });
  await directory.fill(ogrn);
  await expect(page.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await page.getByRole('button', { name: 'Реестр DaData', exact: true }).click();
  const registry = organizationLookupSurface(page);
  await expect(registry.getByLabel('ИНН или ОГРН / ОГРНИП')).toHaveValue(ogrn);
  expect(registrySearches).toEqual([]);
  await registry.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(registry.getByText(/Организация не найдена/)).toBeVisible();
  expect(registrySearches).toEqual([ogrn]);
  await registry.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(directory).toHaveValue(ogrn);
  await directory.press('ArrowDown');
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await openDeclarationPart(page, 'Заявитель');
  await expect(page.getByLabel('Телефон', { exact: true })).toHaveValue(phone);
  await expect(page.getByLabel('Электронная почта', { exact: true })).toHaveValue(email);
  expect(registrySearches).toEqual([ogrn]);

  await openDeclarationPart(page, 'Изготовитель');
  await directory.fill(ogrn);
  await expect(page.getByText('В справочнике нет совпадений', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Вручную', exact: true }).click();
  await page.getByLabel('Полное наименование', { exact: true }).fill(name);
  await page.getByLabel('ОГРН / ОГРНИП', { exact: true }).fill(ogrn);
  await expect(addCompany).toHaveCount(0);
  await expect(page.getByText(/Компания уже есть в справочнике/)).toBeVisible();

  const foreignName = 'Изготовитель из Казахстана';
  await page.getByLabel('Полное наименование', { exact: true }).fill(foreignName);
  await page.getByLabel('ОГРН / ОГРНИП', { exact: true }).clear();
  await page.getByRole('combobox', { name: 'Страна', exact: true }).fill('Казахстан');
  await page.getByRole('option', { name: 'Казахстан (KZ)', exact: true }).click();
  await addCompany.click();
  await expect.poll(() => fixture.getOrganizations()[1]).toMatchObject({ kind: 'Manufacturer', name: foreignName, country: 'Казахстан', ogrn: '' });
  await page.getByRole('button', { name: 'Справочник', exact: true }).click();
  await directory.fill(foreignName);
  await page.getByRole('option', { name: new RegExp(foreignName) }).click();
  await expect(page.getByRole('combobox', { name: 'Страна', exact: true })).toHaveValue('Казахстан');
  expect(registrySearches).toEqual([ogrn]);
});

test('directory lookup keeps source provenance while tracking manual additions made before and after applying it', async ({ page }) => {
  const fixture = await fixtures(page, true);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', name: 'Старая карточка' });
  await page.route('**/organizations/lookup', route => route.fulfill({ json: { items: [lookupCandidate], retrievedAt: '2026-10-21T10:00:00Z', fromCache: false } }));
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать Старая карточка', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Редактирование компании' });
  await editor.getByRole('button', { name: 'Найти по ИНН / ОГРН', exact: true }).click();
  const lookup = organizationLookupSurface(page);
  await lookup.getByLabel('Телефон', { exact: true }).fill('+7 999 333-44-55');
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click(); await expect(lookup).toBeHidden();
  await editor.getByLabel('Электронная почта', { exact: true }).fill('manual-after-lookup@example.com');
  await editor.getByLabel('Дата регистрации организации', { exact: true }).fill('2005-01-02');
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(editor).toBeHidden();
  const saved = fixture.getOrganizations()[0];
  expect(saved.replaceFromDaData).toBe(true);
  expect(saved.manuallyEditedFields).toEqual(expect.arrayContaining(['phone', 'email', 'registrationDate']));
  expect(saved.manuallyEditedFields).not.toContain('name'); expect(saved.manuallyEditedFields).not.toContain('address');
});

test('company details can be manually edited in the directory and reused after reload', async ({ page }) => {
  const fixture = await fixtures(page, true);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', phone: '', registrationAuthority: '' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: `Редактировать ${lookupCandidate.name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Редактирование компании' });
  await dialog.getByRole('textbox', { name: 'Полное наименование', exact: true }).fill('Уточнённое название компании');
  await dialog.getByLabel('Телефон', { exact: true }).fill('+7 999 888-77-66');
  await dialog.getByLabel('Регистрирующий орган', { exact: true }).fill('Регистрирующий орган от пользователя');
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Редактировать Уточнённое название компании', exact: true }).click();
  await expect(dialog.getByLabel('Телефон', { exact: true })).toHaveValue('+7 999 888-77-66');
  await expect(dialog.getByLabel('Регистрирующий орган', { exact: true })).toHaveValue('Регистрирующий орган от пользователя');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('link', { name: 'Сводка', exact: true }).click(); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Заявитель');
  await page.getByRole('combobox', { name: 'Подставить из справочника' }).first().fill('Уточнённое название');
  await page.getByRole('option', { name: /Уточнённое название/ }).click();
  await expect(page.getByLabel('Телефон', { exact: true }).first()).toHaveValue('+7 999 888-77-66');
  await expect(page.getByLabel('Регистрирующий орган', { exact: true }).first()).toHaveValue('Регистрирующий орган от пользователя');
});

test('directory company deletion requires confirmation and updates saved lists', async ({ page }) => {
  const fixture = await fixtures(page, true);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия' });
  fixture.seedOrganization({ id: '77777777-7777-4777-8777-000000000001', name: 'Компания, которую сохраняем' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: `Удалить ${lookupCandidate.name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Удалить компанию?' });
  await expect(dialog).toContainText(lookupCandidate.name);
  await expect(dialog).toContainText('Реквизиты в ранее созданных декларациях сохранятся');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(dialog).toBeHidden(); expect(fixture.getDirectoryDeletions()).toBe(0);
  await expect(page.getByRole('row').filter({ hasText: lookupCandidate.name })).toBeVisible();
  await page.getByRole('button', { name: `Удалить ${lookupCandidate.name}`, exact: true }).click();
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: lookupCandidate.name })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Компания, которую сохраняем' })).toBeVisible();
  expect(fixture.getDirectoryDeletions()).toBe(1); expect(fixture.getOrganizations()).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: lookupCandidate.name })).toHaveCount(0);
  await page.getByRole('link', { name: 'Декларации', exact: true }).click();
  await page.getByRole('link', { name: 'Новая декларация', exact: true }).click();
  await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Заявитель');
  await page.getByRole('combobox', { name: 'Подставить из справочника' }).first().fill(lookupCandidate.name);
  await expect(page.getByRole('option', { name: /Тестовый заявитель/ })).toHaveCount(0);
});

test('directory company deletion shows errors and prevents repeated submissions while retrying', async ({ page }) => {
  const fixture = await fixtures(page, true); fixture.seedOrganization({ ...lookupCandidate, country: 'Россия' });
  fixture.failDirectoryDeletion(true);
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: `Удалить ${lookupCandidate.name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Удалить компанию?' });
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Не удалось удалить компанию');
  expect(fixture.getOrganizations()).toHaveLength(1); expect(fixture.getDirectoryDeletions()).toBe(1);
  fixture.failDirectoryDeletion(false);
  let releaseDelete!: () => void;
  const held = new Promise<void>(resolve => { releaseDelete = resolve; });
  await page.route('**/organizations/*', async route => {
    if (route.request().method() === 'DELETE') await held;
    await route.fallback();
  });
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  try {
    await expect(dialog.getByRole('button', { name: 'Удаляем…', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Отмена', exact: true })).toBeDisabled();
  } finally { releaseDelete(); }
  await expect(dialog).toBeHidden(); await expect(page.getByText('Компании не найдены', { exact: true })).toBeVisible();
  expect(fixture.getDirectoryDeletions()).toBe(2);
});

test('directory company deletion is scoped to the selected firm and works for a manager on mobile', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Manager');
  fixture.seedOrganization({ name: 'Компания первого пространства' });
  fixture.seedOrganization({ id: '77777777-7777-4777-8777-000000000001', firmId: '22222222-2222-4222-8222-222222222222', name: 'Компания второго пространства' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: 'Удалить Компания первого пространства', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Удалить компанию?' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Компания', exact: true }).selectOption('22222222-2222-4222-8222-222222222222');
  await expect(dialog).toBeHidden(); expect(fixture.getDirectoryDeletions()).toBe(0);
  await expect(page.getByRole('heading', { name: 'Добрый день, Виктор' })).toBeVisible();
  await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Удалить Компания второго пространства', exact: true }).click();
  await expect(dialog).toContainText('Компания второго пространства');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'directory-delete-mobile.png'), fullPage: true, animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(dialog).toBeHidden(); await expect(page.getByText('Компании не найдены', { exact: true })).toBeVisible();
  expect(fixture.getOrganizations().map(org => org.name)).toEqual(['Компания первого пространства']);
});

test('DaData result can be saved directly to the directory and reused by name INN and KPP without another lookup', async ({ page }) => {
  test.slow();
  const fixture = await fixtures(page, true); let requests = 0;
  await page.route('**/organizations/lookup', route => { requests++; return route.fulfill({ json: { items: [lookupCandidate], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } }); });
  await login(page); await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Заявитель');
  await page.getByLabel('Телефон', { exact: true }).first().fill('+7 999 1234567');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const dialog = organizationLookupSurface(page);
  await dialog.getByLabel('ИНН или ОГРН / ОГРНИП').fill(lookupCandidate.inn);
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Подставить руководителя как подписанта' }).check();
  await dialog.getByLabel('Телефон', { exact: true }).fill('+7 999 1234567');
  await dialog.getByRole('button', { name: 'Сохранить в справочник и подставить' }).click();
  await expect(dialog).toBeHidden();
  expect(fixture.getOrganizations()).toHaveLength(1);
  expect(fixture.getOrganizations()[0]).toMatchObject({ inn: lookupCandidate.inn, kpp: lookupCandidate.kpp, autoRefresh: true, signatory: lookupCandidate.managerName, phone: '+7 999 1234567' });
  await page.reload(); await openDeclarationPart(page, 'Заявитель');
  const selector = page.getByRole('combobox', { name: 'Подставить из справочника' }).first();
  for (const search of ['Тестовый заявитель', lookupCandidate.inn, lookupCandidate.kpp]) {
    await selector.fill(search);
    await page.getByRole('option', { name: /Тестовый заявитель/ }).click();
    await expect(page.getByRole('textbox', { name: 'Полное наименование', exact: true }).first()).toHaveValue(lookupCandidate.name);
  }
  await expect(page.getByLabel('Телефон', { exact: true }).first()).toHaveValue('+7 999 1234567');
  expect(requests).toBe(1);
  await expect(selector).toHaveValue(lookupCandidate.name);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Декларация сохранена', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'К реестру деклараций', exact: true }).click();
  await expect(page).toHaveURL(/#\/declarations$/);
  const company = page.getByRole('combobox', { name: 'Компания', exact: true });
  await company.selectOption('22222222-2222-4222-8222-222222222222');
  await expect(company).toHaveValue('22222222-2222-4222-8222-222222222222');
  await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page); await openDeclarationPart(page, 'Заявитель');
  await expect(selector).toHaveValue('');
  await selector.fill(lookupCandidate.inn);
  await expect(page.getByText('В справочнике нет совпадений', { exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: /Тестовый заявитель/ })).toHaveCount(0);
});

test('directory shows check schedule replaces manual contacts by choice and reports failed refreshes', async ({ page }) => {
  const fixture = await fixtures(page, true);
  fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', email: 'saved@example.com', signatory: 'Мой подписант' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await expect(page.getByText(/ежедневно в 03:00 \(Europe\/Minsk\)/)).toBeVisible();
  await page.getByRole('button', { name: `Обновить ${lookupCandidate.name}`, exact: true }).click();
  await page.getByRole('dialog', { name: 'Перезаписать ручные поля?' }).getByRole('button', { name: 'Перезаписать', exact: true }).click();
  await expect(page.getByText('Обновлённая компания', { exact: true })).toBeVisible();
  await expect(page.getByText(/Проверено/)).toBeVisible();
  expect(fixture.getOrganizations()[0]).toMatchObject({ email: '', signatory: '' });
  fixture.failDirectory(true);
  await page.getByRole('button', { name: 'Обновить Обновлённая компания', exact: true }).click();
  await page.getByRole('dialog', { name: 'Перезаписать ручные поля?' }).getByRole('button', { name: 'Сохранить ручные поля', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Обновлённая компания' }).getByRole('alert')).toContainText('DaData недоступна');
  await page.getByRole('button', { name: 'Редактировать Обновлённая компания' }).click();
  await page.getByRole('checkbox', { name: /Проверять изменения в DaData каждую ночь/ }).uncheck();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Проверка изменений выключена')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('certflow.theme', 'dark'));
  await page.reload(); await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Обновить Обновлённая компания', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'directory-refresh-mobile.png'), fullPage: true, animations: 'disabled' });
});

test('viewer can read directory freshness but cannot refresh or save companies', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Viewer'); fixture.seedOrganization({ ...lookupCandidate, country: 'Россия', registryCheckedAt: '2026-10-20T10:00:00Z', registryStatus: 'ACTIVE' });
  await login(page); await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await expect(page.getByText('Действующая', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Обновить / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Добавить компанию' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Удалить / })).toHaveCount(0);
});

test('DaData directory preview selects branch and replaces prior contacts after explicit apply', async ({ page }) => {
  await fixtures(page, true); await login(page);
  let requests = 0; let saved: Record<string, unknown> | null = null;
  await page.route('**/organizations/lookup', route => { requests++; return route.fulfill({ json: { items: [lookupCandidate, { ...lookupCandidate, name: 'Филиал тестового заявителя', kpp: '540602001', branchType: 'BRANCH' }], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } }); });
  await page.route('**/organizations/', async route => {
    if (route.request().method() === 'POST') { saved = route.request().postDataJSON(); return route.fulfill({ json: { ...saved, id: '99999999-9999-4999-8999-999999999999' } }); }
    return route.fulfill({ json: [] });
  });
  await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить компанию' }).click();
  await page.getByRole('textbox', { name: 'Полное наименование', exact: true }).fill('Введено вручную');
  await page.getByLabel('Электронная почта', { exact: true }).fill('office@example.com');
  await page.getByLabel('Телефон', { exact: true }).fill('+7 000 000-00-00');
  await page.getByLabel('ФИО подписанта', { exact: true }).fill('Уполномоченный сотрудник');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).click();
  const dialog = organizationLookupSurface(page);
  await dialog.getByLabel('ИНН или ОГРН / ОГРНИП').fill('123');
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(dialog.getByText('Введите ИНН из 10 или 12 цифр либо ОГРН / ОГРНИП из 13 или 15 цифр.')).toBeVisible();
  expect(requests).toBe(0);
  await dialog.getByLabel('ИНН или ОГРН / ОГРНИП').fill('7707083893');
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Подставить реквизиты' })).toBeDisabled();
  await dialog.getByRole('radio', { name: /Филиал тестового заявителя/ }).check();
  await expect(dialog.getByText('Проверьте найденные реквизиты')).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'dadata-preview-desktop.png') });
  expect(saved).toBeNull();
  await dialog.getByRole('button', { name: 'Подставить реквизиты' }).click();
  await expect(page.getByRole('textbox', { name: 'Полное наименование', exact: true })).toHaveValue('Филиал тестового заявителя');
  await expect(page.getByLabel('КПП', { exact: true })).toHaveValue('540602001');
  await expect(page.getByLabel('Электронная почта', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('ФИО подписанта', { exact: true })).toHaveValue('');
  expect(saved).toBeNull();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Запись сохранена')).toBeVisible();
  expect(saved).toMatchObject({ name: 'Филиал тестового заявителя', kpp: '540602001', phone: '', signatory: '' });
});

test('DaData declaration lookup handles empty and failed responses and requires explicit manager selection', async ({ page }) => {
  const fixture = await fixtures(page, true); await login(page);
  let mode: 'empty' | 'error' | 'success' = 'empty';
  await page.route('**/organizations/lookup', route => mode === 'error'
    ? route.fulfill({ status: 503, json: { detail: 'Достигнут лимит запросов DaData.' } })
    : route.fulfill({ json: { items: mode === 'empty' ? [] : [lookupCandidate], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } }));
  await page.getByRole('link', { name: 'Новая декларация' }).click(); await createDeclarationDraft(page);
  await page.getByRole('textbox', { name: 'Название декларации', exact: true }).fill('Автозаполнение заявителя');
  await openDeclarationPart(page, 'Заявитель');
  await page.getByLabel('ИНН', { exact: true }).first().fill('7707083893');
  await page.getByLabel('ФИО подписанта', { exact: true }).fill('Старый подписант');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const dialog = organizationLookupSurface(page);
  await expect(dialog.getByLabel('ИНН или ОГРН / ОГРНИП')).toHaveValue('7707083893');
  await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(dialog.getByText(/Организация не найдена/)).toBeVisible();
  mode = 'error'; await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(dialog.getByText('Достигнут лимит запросов DaData.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Подставить реквизиты' })).toBeDisabled();
  mode = 'success'; await dialog.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(dialog.getByText(lookupCandidate.name, { exact: true })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Подставить руководителя как подписанта' })).not.toBeChecked();
  await dialog.getByRole('checkbox', { name: 'Подставить руководителя как подписанта' }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'dadata-preview-mobile.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Подставить реквизиты' }).click();
  await expect(page.getByLabel('ФИО подписанта', { exact: true })).toHaveValue(lookupCandidate.managerName);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Декларация сохранена')).toBeVisible();
  expect(fixture.getSaved()?.applicant).toMatchObject({ name: lookupCandidate.name, inn: lookupCandidate.inn, signatory: lookupCandidate.managerName });
});

test('replacing the applicant clears the previous branch filter and keeps or replaces the address by choice', async ({ page }) => {
  const fixture = await fixtures(page, true, {}, 'Admin', true);
  await login(page);
  const searches: { query: string; kpp?: string }[] = [];
  await page.route('**/organizations/lookup', route => {
    const request = route.request().postDataJSON();
    searches.push(request);
    return route.fulfill({ json: { items: request.query === lookupCandidate.ogrn ? [lookupCandidate] : [], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } });
  });
  await page.getByRole('link', { name: 'Новая декларация', exact: true }).click();
  await createDeclarationDraft(page, 'Замена заявителя');
  await openDeclarationPart(page, 'Заявитель');
  const oldAddress = 'Адрес заявителя по документам';
  const printAddress = 'Место нахождения и адрес деятельности для макета';
  await page.getByLabel('ОГРН / ОГРНИП', { exact: true }).first().fill('1077761726790');
  await page.getByLabel('КПП', { exact: true }).first().fill('770701001');
  await page.getByLabel('Адрес', { exact: true }).first().fill(oldAddress);
  await page.getByLabel('Адрес для печатной формы', { exact: true }).fill(printAddress);
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const lookup = organizationLookupSurface(page);
  await expect(lookup.getByText(/Организация не найдена/)).toBeVisible();
  await lookup.getByLabel('ИНН или ОГРН / ОГРНИП').fill(lookupCandidate.ogrn);
  await expect(lookup.getByLabel('КПП филиала (необязательно)')).toHaveValue('');
  await lookup.getByRole('button', { name: 'Найти организацию', exact: true }).click();
  await expect(lookup.getByRole('radio', { name: /Сохранить текущий адрес/ })).toBeChecked();
  expect(searches.at(-1)).toEqual({ query: lookupCandidate.ogrn });
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  await expect(page.getByLabel('КПП', { exact: true }).first()).toHaveValue(lookupCandidate.kpp);
  await expect(page.getByLabel('Адрес', { exact: true }).first()).toHaveValue(oldAddress);
  await expect(page.getByLabel('Адрес для печатной формы', { exact: true })).toHaveValue(printAddress);

  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  await lookup.getByRole('radio', { name: /Использовать найденный адрес/ }).check();
  await lookup.getByRole('button', { name: 'Подставить реквизиты', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(page.getByLabel('Адрес', { exact: true }).first()).toHaveValue(lookupCandidate.address);
  await expect(page.getByLabel('Адрес для печатной формы', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Декларация сохранена')).toBeVisible();
  expect(fixture.getSaved()?.applicant).toMatchObject({ ogrn: lookupCandidate.ogrn, kpp: lookupCandidate.kpp, address: lookupCandidate.address });
});

test('personal DaData key can be configured in account and used to fill OGRN requisites like the video', async ({ page }) => {
  const fixture = await fixtures(page); await login(page);
  let requestedIdentifier = '';
  await page.route('**/organizations/lookup', route => {
    requestedIdentifier = route.request().postDataJSON().query;
    return route.fulfill({ json: { items: [lookupCandidate], retrievedAt: '2026-10-20T10:00:00Z', fromCache: false } });
  });
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await page.getByLabel('API-ключ DaData', { exact: true }).fill('ui-test-personal-key-0123456789');
  await page.getByRole('button', { name: 'Сохранить и проверить', exact: true }).click();
  await expect(page.getByText('Доступ подтверждён', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Новый API-ключ DaData')).toHaveValue('');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'dadata-personal-account.png'), animations: 'disabled' });
  await page.getByRole('link', { name: 'Перейти к новой декларации', exact: true }).click();
  await createDeclarationDraft(page, 'Подстановка по ОГРН');
  await openDeclarationPart(page, 'Заявитель');
  await page.getByLabel('ОГРН / ОГРНИП', { exact: true }).first().fill('1027700132195');
  await page.getByRole('button', { name: 'Найти по ИНН / ОГРН' }).first().click();
  const dialog = organizationLookupSurface(page);
  await expect(dialog.getByText(lookupCandidate.name, { exact: true })).toBeVisible();
  expect(requestedIdentifier).toBe('1027700132195');
  await dialog.getByRole('checkbox', { name: 'Подставить руководителя как подписанта' }).check();
  await dialog.getByRole('checkbox', { name: 'Использовать адрес, приведённый DaData к стандартному виду' }).check();
  await dialog.getByRole('button', { name: 'Подставить реквизиты' }).click();
  await expect(page.getByLabel('ИНН', { exact: true }).first()).toHaveValue(lookupCandidate.inn);
  await expect(page.getByLabel('КПП', { exact: true }).first()).toHaveValue(lookupCandidate.kpp);
  await expect(page.getByLabel('Дата регистрации организации', { exact: true }).first()).toHaveValue('2003-01-01');
  await expect(page.getByLabel('Сокращённое наименование', { exact: true }).first()).toHaveValue(lookupCandidate.shortName);
  await expect(page.getByLabel('Регистрирующий орган', { exact: true }).first()).toHaveValue(lookupCandidate.registrationAuthority);
  await expect(page.getByLabel('Адрес', { exact: true }).first()).toHaveValue(lookupCandidate.standardizedAddress);
  await page.getByLabel('Адрес', { exact: true }).first().fill('Адрес, исправленный вручную');
  const printAddress = page.getByRole('textbox', { name: 'Адрес для печатной формы', exact: true });
  const addressFragment = 'Место нахождения и адрес места осуществления деятельности';
  await printAddress.fill('Адрес по документам заявителя');
  await page.getByLabel('Электронная почта', { exact: true }).first().fill('manual@example.com');
  await expect(printAddress).toHaveValue('Адрес по документам заявителя');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Декларация сохранена')).toBeVisible();
  expect(fixture.getSaved()?.applicant).toMatchObject({ registrationDate: '2003-01-01', managerName: lookupCandidate.managerName, signatory: lookupCandidate.managerName, address: 'Адрес, исправленный вручную', email: 'manual@example.com' });
  expect(fixture.getSaved()?.workspace).toMatchObject({ printOverrides: { [addressFragment]: 'Адрес по документам заявителя' } });
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Удалить личный ключ', exact: true }).click();
  await expect(page.getByText('Ключ не добавлен', { exact: true })).toBeVisible();
  await page.reload(); await expect(page.getByLabel('API-ключ DaData', { exact: true })).toHaveValue('');
});

test('theme selection persists, follows the system and applies to forms on mobile', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await fixtures(page); await login(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-overview-dark.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await page.getByRole('tab', { name: 'Оформление', exact: true }).click();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-appearance-dark.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: /Как в системе/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: /^Светлая/ }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'Общий обзор', exact: true }).click();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-overview-light.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(page.getByLabel('API-ключ DaData', { exact: true })).toBeVisible();
  await expect(page.getByLabel('API-ключ DaData', { exact: true }).locator('..')).toHaveCSS('background-color', 'rgb(25, 43, 46)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-settings-mobile-dark.png'), fullPage: true, animations: 'disabled' });
});

test('development information is in the plan and old integration links lead to settings', async ({ page }) => {
  await fixtures(page); await login(page);
  await page.getByRole('link', { name: 'План разработки', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'План разработки', exact: true })).toBeVisible();
  await expect(page.getByLabel('API-ключ DaData', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Развернуть все' }).click();
  await expect(page.getByText('Зачем вам это нужно', { exact: true })).toHaveCount(9);
  await page.getByRole('button', { name: 'Свернуть все' }).click();
  await page.getByRole('group', { name: 'Направления разработки' }).getByRole('button', { name: 'ЧЗ и Наша марка', exact: true }).click();
  await expect(page.locator('.integration-guide')).toHaveCount(3);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-development-plan.png'), fullPage: true, animations: 'disabled' });
  await page.goto('/#/integrations');
  await expect(page.getByRole('tab', { name: 'Интеграции', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Зачем вам это нужно', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'О модуле', exact: true }).nth(1).click();
  await expect(page.locator('#integration-marking')).toHaveClass(/Mui-expanded/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('connection is successful only after verification and loses success after a failed recheck', async ({ page }) => {
  const fixture = await fixtures(page); await login(page);
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  const summary = page.getByRole('region', { name: 'Успешные подключения' });
  await expect(summary.getByText('0 подключено', { exact: true })).toBeVisible();
  fixture.failCheck(true);
  await page.getByLabel('API-ключ DaData', { exact: true }).fill('ui-fixture-key-0123456789');
  await page.getByRole('button', { name: 'Сохранить и проверить' }).click();
  await expect(page.getByText('Личный ключ сохранён', { exact: true })).toBeVisible();
  await expect(summary.getByText('0 подключено', { exact: true })).toBeVisible();
  fixture.failCheck(false);
  await page.getByRole('button', { name: 'Проверить сохранённый ключ' }).click();
  await expect(summary.getByText('1 подключено', { exact: true })).toBeVisible();
  await page.reload(); await expect(summary.getByText('1 подключено', { exact: true })).toBeVisible();
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'redesign-connections-verified-fixture.png'), fullPage: true, animations: 'disabled' });
  fixture.failCheck(true);
  await page.getByRole('button', { name: 'Проверить сохранённый ключ' }).click();
  await expect(page.getByText('DaData отклонила доступ. Проверьте API-ключ.', { exact: true })).toBeVisible();
  await expect(summary.getByText('0 подключено', { exact: true })).toBeVisible();
  await page.reload(); await expect(summary.getByText('0 подключено', { exact: true })).toBeVisible();
});

test('all color themes support both modes with readable tokens and persistent selection', async ({ page }) => {
  await fixtures(page); await login(page);
  await page.goto('/#/settings?tab=appearance');
  const palettes = [['znaq', 'ЗNAK'], ['sapphire', 'Сапфир'], ['ocean', 'Океан'], ['sage', 'Шалфей'], ['sandstone', 'Песчаник'], ['graphite', 'Графит'], ['dragonfly', 'Стрекозы']] as const;
  for (const mode of ['light', 'dark'] as const) {
    await page.getByRole('group', { name: 'Режим интерфейса' }).getByRole('button', { name: mode === 'light' ? /^Светлая/ : /^Тёмная/ }).click();
    for (const [id, title] of palettes) {
      const option = page.getByRole('button', { name: `Тема ${title}`, exact: true });
      await option.click();
      await expect(option).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-color-theme', id);
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
      const contrast = await page.evaluate(() => {
        const styles = getComputedStyle(document.documentElement);
        const rgb = (name: string) => {
          const hex = styles.getPropertyValue(name).trim().slice(1, 7);
          return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
        };
        const ratio = (text: string, background: string) => { const a = rgb(text), b = rgb(background); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
        return [ratio('--text', '--canvas'), ratio('--muted', '--surface'), ratio('--faint', '--surface'), ratio('--accent', '--surface'), ratio('--on-accent', '--accent'), ratio('--sidebar-muted', '--sidebar'), ratio('--sidebar-text', '--sidebar')];
      });
      for (const ratio of contrast) expect(ratio, `${title} / ${mode}: text contrast`).toBeGreaterThanOrEqual(4.5);
    }
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'dragonfly');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'design-themes-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Тема Океан', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'design-themes-mobile.png'), fullPage: true, animations: 'disabled' });
});

test('color theme menu is keyboard accessible, syncs tabs and preserves the mode', async ({ page, context }) => {
  await fixtures(page); await login(page);
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  const other = await context.newPage();
  await fixtures(other); await login(other);
  const picker = page.getByRole('button', { name: 'Выбрать цветовую тему' });
  await picker.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Цветовая тема' })).toBeVisible();
  await page.getByRole('menuitemradio', { name: 'Шалфей' }).focus(); await page.keyboard.press('Enter');
  await expect(picker).toBeFocused();
  for (const tab of [page, other]) {
    await expect(tab.locator('html')).toHaveAttribute('data-color-theme', 'sage');
    await expect(tab.locator('html')).toHaveAttribute('data-theme', 'dark');
  }
  await other.close();
});

test('personal palettes reach marking components and their dialog portals', async ({ page }) => {
  await fixtures(page); await login(page);
  await page.getByRole('button', { name: 'Выбрать цветовую тему' }).click();
  await page.getByRole('menuitemradio', { name: 'Океан' }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.goto('/#/marking?tab=dmkod');
  const integration = page.locator('[data-integration="dmkod"]').first();
  await expect(integration).toBeVisible();
  expect(await integration.evaluate(element => getComputedStyle(element).getPropertyValue('--primary').trim())).toBe('#77d5e3');
  const portal = page.locator('#marking-portals');
  expect(await portal.evaluate(element => getComputedStyle(element).getPropertyValue('--primary').trim())).toBe('#77d5e3');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'design-marking-ocean-dark.png'), fullPage: true, animations: 'disabled' });
});

test('theme defaults recover from corrupt storage and remain usable when saving is denied', async ({ page }) => {
  await fixtures(page);
  await page.addInitScript(() => { localStorage.setItem('certflow.color-theme', 'invalid-palette'); localStorage.setItem('certflow.theme', 'invalid-mode'); });
  await page.emulateMedia({ colorScheme: 'dark' }); await login(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'znaq');
  await page.goto('/#/settings?tab=appearance');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Storage disabled', 'SecurityError'); }; });
  await page.getByRole('button', { name: 'Тема Песчаник', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'sandstone');
  await expect(page.getByText('Браузер не разрешил сохранить оформление.', { exact: false })).toBeVisible();
});

test('mobile document cards, navigation and reduced motion remain usable at 320px', async ({ page }) => {
  await fixtures(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Логин', exact: true })).toBeVisible();
  await expect(page.locator('.login-dragonfly')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'login').toBe(true);
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'design-login-mobile.png'), fullPage: true, animations: 'disabled' });
  await login(page);
  for (const route of ['/', '/declarations', '/declarations/new', '/settings?tab=appearance', '/directories', '/development-plan']) {
    await page.goto(`/#${route}`);
    if (route === '/declarations/new') await createDeclarationDraft(page);
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), route).toBe(true);
  }
  await page.goto('/#/declarations');
  await expect(page.getByRole('link', { name: 'Оборудование для упаковки', exact: true })).toBeVisible();
  await page.getByLabel('Выбрать все на странице', { exact: true }).check();
  await expect(page.getByText('Выбрано: 6', { exact: true })).toBeVisible();
  await page.getByLabel('Выбрать все на странице', { exact: true }).uncheck();
  expect(await page.locator('.document-table .MuiChip-label').evaluateAll(labels => labels.every(label => label.scrollWidth <= label.clientWidth)), 'mobile statuses are fully readable').toBe(true);
  const registryUrl = page.url();
  await page.getByRole('link', { name: 'К содержимому' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
  expect(page.url()).toBe(registryUrl);
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  const drawer = page.locator('#mobile-navigation');
  await drawer.getByRole('link', { name: 'Общий обзор', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Открыть меню' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('heading', { name: 'Общий обзор' })).toBeVisible();
  await page.goto('/#/certification');
  const transform = await page.locator('.stat-card').first().evaluate(element => getComputedStyle(element).transform);
  expect(transform).toBe('none');
  await page.goto('/#/declarations');
  await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'design-registry-320.png'), fullPage: true, animations: 'disabled' });
});

test.describe('touch phones and the dragonfly theme', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('dragonflies are optional, support both modes and keep phone controls readable', async ({ page }) => {
    test.slow();
    await fixtures(page);
    await page.goto('/');
    await expect(page.getByRole('textbox', { name: 'Логин', exact: true })).toBeVisible();
    await expect(page.locator('.login-main img')).toHaveCount(0);
    expect(await page.getByLabel('Логин', { exact: true }).evaluate(input => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
    await page.getByRole('button', { name: 'Выбрать цветовую тему' }).tap();
    await page.getByRole('menuitemradio', { name: 'Стрекозы' }).tap();
    await login(page);
    await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'dragonfly');
    for (const mode of ['light', 'dark'] as const) {
      if (mode === 'dark') await page.getByRole('button', { name: 'Включить тёмную тему' }).tap();
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
      expect(await page.locator('.workspace').evaluate(element => getComputedStyle(element, '::before').maskImage)).toContain('dragonfly.svg');
      for (const route of ['/', '/declarations', '/declarations/new', '/directories', '/settings?tab=appearance', '/catalog', '/marking?tab=dmkod']) {
        await page.goto(`/#${route}`);
        if (route === '/declarations/new') await createDeclarationDraft(page);
        await expect(page.locator('main h1').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} / ${mode}`).toBe(true);
      }
      await page.goto('/#/declarations');
      await expect(page.getByRole('link', { name: 'Оборудование для упаковки', exact: true })).toBeVisible();
      await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', `dragonflies-phone-${mode}.png`), fullPage: true, animations: 'disabled' });
    }
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-color-theme', 'dragonfly');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Открыть меню' }).tap();
    await page.locator('#mobile-navigation').getByRole('link', { name: 'Общий обзор', exact: true }).tap();
    await expect(page.getByRole('heading', { name: 'Общий обзор' })).toBeVisible();
    await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'dragonflies-overview-dark.png'), fullPage: true, animations: 'disabled' });
  });

  test('login opens without a forced keyboard and fits narrow and landscape phones', async ({ page }) => {
    await fixtures(page); await page.goto('/');
    await expect(page.getByRole('textbox', { name: 'Логин', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Логин', exact: true })).not.toBeFocused();
    for (const viewport of [{ width: 320, height: 740 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.locator('.login-story')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Войти в ЗNAK' })).toBeVisible();
      await page.getByRole('tab', { name: 'По ЭЦП', exact: true }).tap();
      await expect(page.getByRole('button', { name: 'Найти сертификаты', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole('tab', { name: 'По паролю', exact: true }).tap();
      await expect(page.getByLabel('Пароль', { exact: true })).toBeVisible();
    }
  });
});

test.describe('responsive layout', () => {
  test.use({ hasTouch: true });

  test('pages fit phones, tablets and desktop with long names and populated data', async ({ page }) => {
    test.setTimeout(150000);
    const displayName = 'Александр Александрович — специалист по международной сертификации';
    const fixture = await fixtures(page, false, {}, 'Admin', false, { displayName, firmName: 'Международная компания по сертификации и испытаниям оборудования' });
    fixture.seedOrganization({ name: 'ОрганизацияСОченьДлиннымНаименованием'.repeat(3), address: 'Республика Беларусь, Минск, улица Испытательная, административный корпус 14', country: 'Беларусь', inn: '7707083893' });
    const longName = 'ИспытательнаяЛабораторияСпециальногоОборудования'.repeat(2);
    await page.route(/\/api\/firms\/[^/]+\/laboratories\/search\?/, route => route.fulfill({ json: { items: [{ id: '88888888-8888-4888-8888-888888888888', firmId: '11111111-1111-4111-8111-111111111111', name: longName, accreditationNumber: 'RA.RU.21.АБ12345678901234567890', address: 'Минск, испытательный центр оборудования и промышленной продукции, корпус 22', details: { type: 'Accredited', country: 'Беларусь' } }], total: 1, page: 1, pageSize: 25 } }));
    await page.route(/\/api\/firms\/[^/]+\/team\/?$/, route => route.fulfill({ json: [{ id: '99999999-9999-4999-8999-999999999999', displayName, userName: 'certification.specialist.with.a.long.login', email: 'international.certification.department.long.address@example.com', role: 'Admin' }] }));
    await login(page, displayName);
    const failures: unknown[] = [];
    for (const width of [320, 390, 600, 768, 950, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 600 ? 844 : 1000 });
      await page.emulateMedia({ colorScheme: width === 390 || width === 768 || width === 1024 ? 'dark' : 'light' });
      for (const route of ['/', '/declarations', '/declarations/new', '/declarations/44444444-4444-4444-8444-000000000000', '/directories', '/team', '/settings', '/settings?tab=appearance', '/settings?tab=profile', '/development-plan', '/catalog', '/marking?tab=chz', '/marking?tab=dmkod', '/marking?tab=documents']) {
        await page.goto(`/#${route}`);
        if (route === '/declarations/new') await createDeclarationDraft(page);
        await expect(page.locator('main h1').first()).toBeVisible();
        await expect(page.locator('main .MuiCircularProgress-root')).toHaveCount(0);
        const overflow = await page.evaluate(() => {
          if (document.documentElement.scrollWidth <= innerWidth) return null;
          return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('main *, header *')].filter(element => { const rect = element.getBoundingClientRect(); return rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1); }).slice(0, 6).map(element => ({ tag: element.tagName, class: element.getAttribute('class')?.slice(0, 100), text: element.textContent?.slice(0, 60) })) };
        });
        if (overflow) failures.push({ route, ...overflow });
      }
      await page.goto('/#/directories');
      await page.getByRole('tab', { name: /Лаборатории/ }).click();
      await expect(page.getByRole('table', { name: 'Справочник лабораторий' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `laboratories / ${width}`).toBe(true);
      await page.getByRole('tab', { name: 'Архив компаний' }).click();
      await expect(page.getByRole('tab', { name: 'Архив компаний' })).toHaveAttribute('aria-selected', 'true');
    }
    expect(failures).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/team');
    await expect(page.getByRole('table', { name: 'Участники команды' })).toBeVisible();
    await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', 'responsive-team-phone.png'), fullPage: true, animations: 'disabled' });
  });

  test('phone dialogs keep their actions visible when long forms scroll', async ({ page }) => {
    test.setTimeout(60000);
    await fixtures(page); await login(page);
    for (const viewport of [{ width: 320, height: 480 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await page.goto('/#/directories');
      await page.getByRole('button', { name: 'Добавить компанию', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Новая компания', exact: true });
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
      await expect(dialog.getByRole('button', { name: 'Сохранить', exact: true })).toBeInViewport({ ratio: 1 });
      await dialog.getByLabel('Должность руководителя', { exact: true }).scrollIntoViewIfNeeded();
      expect(await dialog.locator('.MuiDialogContent-root').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await expect(dialog.getByRole('button', { name: 'Сохранить', exact: true })).toBeInViewport({ ratio: 1 });
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await page.screenshot({ path: path.resolve('..', 'artifacts', 'screenshots', `responsive-company-dialog-${viewport.width}.png`), animations: 'disabled' });
      await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(dialog).toBeHidden();
      await page.goto('/#/team');
      await page.getByRole('button', { name: 'Добавить участника', exact: true }).click();
      const teamDialog = page.getByRole('dialog', { name: 'Новый участник', exact: true });
      await expect(teamDialog.getByRole('button', { name: 'Добавить участника', exact: true })).toBeInViewport({ ratio: 1 });
      await teamDialog.getByLabel(/Начальный пароль/).scrollIntoViewIfNeeded();
      await expect(teamDialog.getByRole('button', { name: 'Добавить участника', exact: true })).toBeInViewport({ ratio: 1 });
      await teamDialog.getByRole('button', { name: 'Отмена', exact: true }).click();
    }
  });
});


test('builder groups case fields and opens appendices without losing additional text', async ({ page }) => {
  const fixture = await fixtures(page); await login(page); await page.goto('/#/declarations/new'); await createDeclarationDraft(page);
  for (const title of ['Данные дела', 'Испытания и основания', 'Файлы и приложения', 'Публикация']) await expect(page.getByRole('tab', { name: title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Дополнительная информация', exact: true }).click();
  const context = page.getByRole('complementary', { name: 'Выбранный фрагмент', exact: true });
  await expect(context.getByRole('heading', { name: 'Сведения о продукции', exact: true })).toBeVisible();
  await context.getByLabel('Дополнительные сведения', { exact: true }).fill('Дополнительные характеристики товара');
  await context.getByLabel('Дополнительный текст к декларации', { exact: true }).fill('Текст для печатной формы');
  await openDeclarationPart(page, 'Продукция');
  await context.getByLabel('Общие условия хранения продукции', { exact: true }).fill('Хранить в сухом помещении');
  await page.getByRole('button', { name: '+ Приложение', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Файлы и приложения', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.locator('#declaration-case-appendices').getByLabel('Приложение Продукция', { exact: true }).fill('Модели А и Б');
  await page.getByRole('tab', { name: 'Данные дела', exact: true }).click();
  await page.locator('#declaration-case-foreign > summary').click();
  await page.getByLabel('Сведения об иностранных документах и переводах', { exact: true }).fill('Перевод документа изготовителя');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()?.additionalInfo).toBe('Дополнительные характеристики товара');
  expect(fixture.getSaved()).toMatchObject({ product: { storageConditions: 'Хранить в сухом помещении' }, workspace: { sections: { declaration: { content: 'Текст для печатной формы' }, 'appendix-products': { content: 'Модели А и Б' }, foreign: { content: 'Перевод документа изготовителя' } } } });
  await page.locator('.builder-case-heading').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '../artifacts/screenshots/declaration-case-blocks.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('copies only the chosen party from a declaration of another kind by its internal number', async ({ page }) => {
  test.setTimeout(60_000);
  const baseline = emptyDeclaration();
  const applicantPrintAddress = 'Место нахождения и адрес места осуществления деятельности';
  const destinationProduct = { ...baseline.product, name: 'Продукция получателя' };
  const destinationFile = { attachmentId: randomUUID(), kind: 'Other', section: 'scans' as const, description: '', includeInFgis: false };
  const unrelatedPrintText = { 'соответствует требованиям': 'Сохранить ручной текст регламента' };
  const destinationWorkspace = {
    ...emptyWorkspace(),
    files: [destinationFile],
    authorizedRepresentativeAgreementNumber: 'Договор получателя',
    printOverrides: { ...unrelatedPrintText, 'Контактные сведения': 'Старый печатный телефон' },
  };
  const fixture = await fixtures(page, false, {
    kind: 'Декларация ГОСТ Р',
    product: destinationProduct,
    manufacturer: { ...baseline.manufacturer, name: 'Прежний изготовитель', address: 'Прежний адрес' },
    workspace: destinationWorkspace,
  });
  const [destinationRow, , sourceRow] = fixture.getDeclarations();
  const source: Declaration = {
    ...baseline,
    ...sourceRow,
    status: 'Ready',
    registryUrl: '',
    createdAt: sourceRow.updatedAt,
    attachments: [],
    events: [],
    missingRequirements: [],
    applicant: { ...baseline.applicant, name: 'Заявитель из ТР ЕАЭС', phone: '+7 999 123-45-67', email: 'custom@example.com', signatory: 'Иван Иванов' },
    manufacturer: { ...baseline.manufacturer, name: 'Изготовитель из ТР ЕАЭС', country: 'Китай', address: 'Адрес производства' },
    product: { ...baseline.product, name: 'Продукция источника' },
    workspace: {
      ...emptyWorkspace(),
      files: [{ ...destinationFile, attachmentId: randomUUID() }],
      authorizedRepresentativeAgreementNumber: 'Договор источника',
      manufacturerCountryCode: 'CN',
      manufacturerAddressIdentifier: { gln: '1234567890005' },
      manufacturerSites: [{ kind: 'Production', name: 'Площадка из источника', country: 'Китай', countryCode: 'CN', address: 'Новый адрес', identifier: null }],
      printOverrides: { [applicantPrintAddress]: 'Особый адрес для печати', 'соответствует требованиям': 'Текст источника' },
    },
  };
  await page.route(`**/declarations/${source.id}`, route => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: source });
  });

  async function copyParty() {
    await page.getByRole('button', { name: 'Скопировать из другого макета', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Скопировать из другого макета', exact: true });
    await dialog.getByRole('combobox', { name: 'Исходный макет', exact: true }).fill(source.reference.toLowerCase());
    await page.getByRole('option', { name: new RegExp(source.reference) }).click();
    await dialog.getByRole('button', { name: 'Скопировать реквизиты', exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  await login(page);
  await page.goto(`/#/declarations/${destinationRow.id}`);
  await openDeclarationPart(page, 'Заявитель');
  await copyParty();
  await expect(page.getByRole('textbox', { name: 'Телефон', exact: true })).toHaveValue(source.applicant.phone);
  await expect(page.getByRole('textbox', { name: 'Адрес для печатной формы', exact: true })).toHaveValue('Особый адрес для печати');

  await openDeclarationPart(page, 'Изготовитель');
  await expect(page.getByRole('textbox', { name: 'Полное наименование', exact: true })).toHaveValue('Прежний изготовитель');
  await copyParty();
  await expect(page.getByText('Место производства · Площадка из источника', { exact: true })).toBeVisible();
  await expect(page.getByText('GLN 1234567890005', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => fixture.getSaved()).toMatchObject({
    kind: 'Декларация ГОСТ Р',
    applicant: source.applicant,
    manufacturer: source.manufacturer,
    product: destinationProduct,
    workspace: {
      files: [destinationFile],
      authorizedRepresentativeAgreementNumber: destinationWorkspace.authorizedRepresentativeAgreementNumber,
      manufacturerCountryCode: source.workspace?.manufacturerCountryCode,
      manufacturerAddressIdentifier: source.workspace?.manufacturerAddressIdentifier,
      manufacturerSites: source.workspace?.manufacturerSites,
    },
  });
  expect((fixture.getSaved()?.workspace as Declaration['workspace'])?.printOverrides).toEqual({
    [applicantPrintAddress]: 'Особый адрес для печати',
    ...unrelatedPrintText,
  });
});

test('saves the source before applying chosen fields to editable declarations', async ({ page }) => {
  test.setTimeout(60_000);
  const fixture = await fixtures(page);
  const [source, first, locked, second] = fixture.getDeclarations();
  const sourceRevision = source.revision;
  const firstRevision = first.revision;
  const requests: unknown[] = [];
  await page.route(`**/declarations/${source.id}/apply-fields`, route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    expect(fixture.getSaved()).toMatchObject({
      applicant: { phone: '+7 900 111-22-33' },
      workspace: { authorizedRepresentativeAgreementNumber: 'ДУ-18' },
    });
    if (requests.length === 1) {
      first.revision++;
      return route.fulfill({ status: 409, json: { detail: 'Один из макетов изменился. Повторите выбор.' } });
    }
    return route.fulfill({ json: { count: 2 } });
  });

  await login(page);
  await page.goto(`/#/declarations/${source.id}`);
  await openDeclarationPart(page, 'Заявитель');
  await page.getByRole('textbox', { name: 'Телефон', exact: true }).fill('+7 900 111-22-33');
  await openDeclarationPart(page, 'Заявка/Документы');
  await page.getByRole('textbox', { name: 'Номер договора уполномоченного лица', exact: true }).fill('ДУ-18');
  await page.getByRole('button', { name: 'Обновить поля в других макетах', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Обновить поля в других макетах', exact: true });
  const fields = dialog.getByRole('combobox', { name: 'Поля для обновления', exact: true });
  const targets = dialog.getByRole('combobox', { name: 'Макеты для обновления', exact: true });
  const submit = dialog.getByRole('button', { name: 'Обновить выбранные макеты', exact: true });
  await expect(submit).toBeDisabled();
  await fields.fill('Телефон');
  await page.getByRole('option', { name: 'Заявитель — Телефон', exact: true }).click();
  await fields.fill('Номер договора');
  await page.getByRole('option', { name: 'Заявка и договор — Номер договора уполномоченного лица', exact: true }).click();
  await expect(dialog.getByText('+7 900 111-22-33', { exact: true })).toBeVisible();
  await expect(dialog.getByText('ДУ-18', { exact: true })).toBeVisible();

  await targets.fill(locked.reference);
  await expect(page.getByText('Редактируемые макеты не найдены', { exact: true })).toBeVisible();
  async function chooseTarget(reference: string) {
    await targets.fill(reference);
    await page.getByRole('option', { name: new RegExp(reference) }).click();
  }
  await chooseTarget(first.reference);
  await chooseTarget(second.reference);
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('Один из макетов изменился');
  await dialog.getByRole('button', { name: 'Обновить список', exact: true }).click();
  await expect(submit).toBeDisabled();
  await chooseTarget(first.reference);
  await chooseTarget(second.reference);
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Обновлено 2 из 2 выбранных макетов', { exact: true })).toBeVisible();

  const transfer = (revision: number) => ({ revision: sourceRevision + 1,
    items: [{ id: first.id, revision }, { id: second.id, revision: second.revision }],
    fields: ['applicant.phone', 'application.authorizedRepresentativeAgreementNumber'],
  });
  expect(requests).toEqual([transfer(firstRevision), transfer(firstRevision + 1)]);
});

test('Selected product codes are marked in the TN VED directory and removed individually', async ({
  page,
}) => {
  await tnVedFixtures(page, true, 2, true);
  const field = page.getByLabel('Код ТН ВЭД', { exact: true });
  await field.fill('6201, 0101210000');
  await page.getByRole('button', { name: 'Подобрать код ТН ВЭД', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Подбор кода ТН ВЭД' });
  const marked = d.getByRole('button', { name: /чистопородные племенные животные/ });
  await expect(marked).toBeDisabled();
  await expect(marked).toContainText('Уже в декларации');
  await d.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('button', { name: 'Убрать код ТН ВЭД 6201' }).click();
  await expect(field).toHaveValue('0101210000');
});
test('Selected product code is highlighted in the OKPD2 picker and can be removed', async ({
  page,
}) => {
  await okpd2Fixtures(page);
  const field = page.getByLabel('ОКПД2', { exact: true });
  await field.fill('01.11.11.110');
  await page.getByRole('button', { name: 'Подобрать код ОКПД2', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Подбор кода ОКПД2' });
  const marked = d.getByRole('button', { name: /01.11.11.110 Пшеница/ });
  await expect(marked).toHaveAttribute('aria-pressed', 'true');
  await expect(marked).toContainText('Сейчас в декларации');
  await d.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('button', { name: 'Убрать код ОКПД2 01.11.11.110' }).click();
  await expect(field).toHaveValue('');
});
test('Selected product GTIN is retained when reopening the catalog', async ({ page }) => {
  await fixtures(page);
  await page.route('**/catalog/permits/by-product', (route) =>
    route.fulfill({ json: { documents: [], errors: [], retrievedAtUtc: '2026-10-29T10:00:00Z' } }),
  );
  await page.route('**/catalog/products/lookup?*', (route) =>
    route.fulfill({
      json: [
        {
          gtin: '05011846021161',
          name: 'Масло «Тест»',
          identification: '',
          tnved: '',
          okpd2: '',
          storageConditions: '',
          status: 'published',
        },
      ],
    }),
  );
  await login(page);
  await page.goto('/#/declarations/new');
  await createDeclarationDraft(page);
  await openDeclarationPart(page, 'Продукция');
  await page.getByRole('button', { name: 'Выбрать товар из ЧЗ', exact: true }).click();
  await page.getByLabel('GTIN для поиска в ЧЗ').fill('5011846021161');
  await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await page.getByRole('button', { name: 'Подставить данные товара' }).click();
  await expect(page.getByRole('region', { name: 'Товар в декларации' })).toContainText(
    'Масло «Тест»',
  );
  await page.getByRole('button', { name: 'Сменить товар из ЧЗ' }).click();
  await expect(page.getByLabel('GTIN для поиска в ЧЗ')).toHaveValue('05011846021161');
  await page.getByRole('button', { name: 'Найти в ЧЗ', exact: true }).click();
  await expect(page.getByText('GTIN в декларации', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByLabel('GTIN', { exact: true }).fill('');
  await expect(page.getByRole('region', { name: 'Товар в декларации' })).toHaveCount(0);
});
