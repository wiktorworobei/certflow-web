import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { emptyDeclaration, type Declaration, type SaveDeclaration } from '../src/types';
import { emptyWorkspace } from '../src/workspaceTypes';
import { openDeclarationPart, printLayoutFixture } from './declaration-builder-helpers';

const id = '10000000-0000-4000-8000-000000000017';
const path = '/api/firms/' + id + '/declarations/' + id;

async function editor(page: Page, role: 'Admin' | 'Viewer' = 'Admin') {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const empty = emptyDeclaration();
  const document: Declaration = {
    ...empty,
    id,
    reference: 'Д-17',
    title: 'Декларация на текстильные изделия',
    revision: 1,
    status: 'Draft',
    applicant: {
      ...empty.applicant,
      name: 'ООО «Тестовый заявитель»',
      managerName: 'Иванова Мария Сергеевна',
      address: 'г. Москва, ул. Тестовая, д. 1',
      inn: '7701234567',
    },
    manufacturer: { ...empty.manufacturer, name: 'Фабрика', managerName: 'Петров Иван Андреевич' },
    workspace: { ...emptyWorkspace(), fgisFields: { manufacturer_surname: 'Орлов' } },
    registrationNumber: '',
    registryUrl: '',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    attachments: [],
    events: [],
    missingRequirements: [],
    isSample: false,
  };
  const writes: SaveDeclaration[] = [];
  const company = { ...document.applicant, id, firmId: id, kind: 'Applicant', isArchived: false };
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const p = url.pathname.replace(/\/$/, '');
    if (!p.startsWith('/api/')) return route.continue();
    if (p === '/api/auth/refresh')
      return route.fulfill({
        json: {
          accessToken: 'mock-session',
          expiresAt: '2099-01-01T00:00:00Z',
          user: {
            id,
            userName: 'test',
            displayName: 'Тест',
            firms: [{ id, name: 'Тест', role }],
          },
        },
      });
    if (p.endsWith('/organizations'))
      return route.fulfill({
        json: [
          company,
          {
            ...company,
            id: '10000000-0000-4000-8000-000000000018',
            inn: '7701234568',
            name: 'ООО «Второй заявитель»',
            managerName: 'Павлов Антон Игоревич',
          },
        ],
      });
    if (p.endsWith('/laboratories/search'))
      return route.fulfill({
        json: {
          items: [
            {
              id,
              firmId: id,
              name: 'Лаборатория образцов',
              address: 'Москва',
              accreditationNumber: 'RA.TEST.17',
            },
          ],
        },
      });
    if (p.endsWith('/normative-documents'))
      return route.fulfill({
        json: {
          items: [
            {
              designation: 'ТР ТС 017/2011',
              name: 'О безопасности продукции лёгкой промышленности',
            },
          ],
        },
      });
    if (p.endsWith('/declarations/preview'))
      return route.fulfill({ json: printLayoutFixture(request.postDataJSON()) });
    if (p === path) {
      if (request.method() === 'PUT') {
        const data = request.postDataJSON();
        writes.push(data);
        Object.assign(document, data, { revision: document.revision + 1 });
      }
      return route.fulfill({ json: document });
    }
    if (p === path + '/fgis')
      return route.fulfill({
        json: {
          revision: document.revision,
          missingRequirements: [],
          preparationIsCurrent: false,
          selectedFiles: 0,
        },
      });
    if (p.endsWith('/dadata'))
      return route.fulfill({ json: { enabled: false, isConfigured: false } });
    if (p.includes('/document-fonts/')) return route.fulfill({ status: 204 });
    return route.fulfill({ json: [] });
  });
  await page.goto('/#/declarations/' + id);
  await expect(page.locator('.builder-sheet').first()).toContainText(document.applicant.name, {
    timeout: 30_000,
  });
  return writes;
}

async function openFields(page: Page, section = 'Заявитель') {
  await page.getByRole('button', { name: 'Заполнить поля ФГИС', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'ФГИС · ' + section, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function exportDraft(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Сохранить JSON', exact: true }).click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}

test('Справочники отмечают выбранный регламент и лабораторию текущего протокола', async ({
  page,
}) => {
  await editor(page);
  await openDeclarationPart(page, 'ГОСТы/Тех.регламент');
  const regulations = page.getByRole('combobox', { name: 'Технические регламенты / стандарты' });
  await regulations.click();
  const regulation = page.getByRole('option', { name: /ТР ТС 017/ });
  await regulation.click();
  await regulations.click();
  await expect(regulation).toHaveAttribute('aria-selected', 'true');
  await regulations.press('Escape');
  const dialog = await openFields(page, 'Основные сведения');
  await expect(dialog).toContainText('ТР ТС 017/2011');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await openDeclarationPart(page, 'Отбор / Испытания (ПИ) / Анализ пр-ва');
  await page.getByRole('button', { name: 'Добавить протокол', exact: true }).click();
  const lab = page.getByRole('combobox', { name: 'Лаборатория из справочника', exact: true });
  await lab.fill('образцов');
  const option = page.getByRole('option', { name: /RA.TEST.17/ });
  await option.click();
  await expect(lab).toHaveValue('Лаборатория образцов · RA.TEST.17');
  await lab.click();
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await lab.press('Escape');
  await page
    .getByRole('textbox', { name: 'Наименование лаборатории', exact: true })
    .fill('Другая лаборатория');
  await lab.click();
  await expect(option).toHaveAttribute('aria-selected', 'false');
});

test('Отмена и Escape не меняют документ, экспорт и автосохранение', async ({ page }) => {
  await page.clock.install();
  const writes = await editor(page);
  const sheet = page.locator('.builder-sheet').first();
  const initialText = await sheet.innerText();
  const original = await exportDraft(page);
  expect(original.applicant.surname).toBe('Иванова');
  for (const close of ['Отмена', 'Escape']) {
    const dialog = await openFields(page);
    const surname = dialog.getByRole('textbox', { name: 'Фамилия', exact: true });
    await expect(surname).toHaveValue('Иванова');
    await surname.fill('Иваненко');
    await page.clock.fastForward(61_000);
    if (close === 'Escape') await surname.press('Escape');
    else await dialog.getByRole('button', { name: close, exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.clock.fastForward(61_000);
    await expect(page.getByText('Есть изменения', { exact: true })).toHaveCount(0);
    expect(await sheet.innerText()).toBe(initialText);
    expect(await exportDraft(page)).toEqual(original);
    expect(writes).toHaveLength(0);
  }
});

test('Применение, хранение отдельно от Word и возврат к данным заявителя', async ({ page }) => {
  const writes = await editor(page);
  const dialog = await openFields(page);
  const surname = dialog.getByRole('textbox', { name: 'Фамилия', exact: true });
  await expect(surname).toHaveValue('Иванова');
  await surname.fill('Сидорова');
  await dialog.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Есть изменения', { exact: true })).toBeVisible();
  expect(writes).toHaveLength(0);
  const draft = await exportDraft(page);
  expect(draft.applicant).toMatchObject({ surname: 'Сидорова', firstName: 'Мария' });
  expect(draft.manufacturer.surname).toBe('Орлов');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].applicant.managerName).toBe('Иванова Мария Сергеевна');
  expect(writes[0].workspace?.fgisFields).toEqual({
    applicant_surname: 'Сидорова',
    manufacturer_surname: 'Орлов',
  });
  await expect(page.getByText('Есть изменения', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Подставить из справочника' })).toHaveValue(
    'ООО «Тестовый заявитель»',
  );
  await openFields(page);
  await expect(surname).toHaveValue('Сидорова');
  await dialog.getByRole('button', { name: 'Подставить из декларации', exact: true }).click();
  await expect(surname).toHaveValue('Иванова');
  await dialog.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].workspace?.fgisFields).toEqual({ manufacturer_surname: 'Орлов' });
  expect((await exportDraft(page)).applicant.surname).toBe('Иванова');
});

test('На узком экране фрагмент документа открывает поля нужной стороны', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await editor(page);
  await page
    .getByRole('button', { name: 'Редактировать: Изготовитель', exact: true })
    .first()
    .click();
  const dialog = await openFields(page, 'Изготовитель');
  await expect(dialog.getByRole('textbox', { name: 'Фамилия', exact: true })).toHaveValue('Орлов');
  await expect(dialog.getByRole('textbox', { name: 'Имя', exact: true })).toHaveValue('Иван');
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Отмена', exact: true })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Применить', exact: true })).toBeInViewport();
});

test('Смена записи в справочнике обновляет печатный лист и исходные данные ФГИС', async ({
  page,
}) => {
  const writes = await editor(page);
  const company = page.getByRole('combobox', { name: 'Подставить из справочника' });
  await expect(company).toHaveValue('ООО «Тестовый заявитель»');
  await page.getByRole('button', { name: 'Сменить', exact: true }).click();
  await expect(page.getByRole('option', { name: /Тестовый заявитель/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('option', { name: /Второй заявитель/ }).click();
  await expect(company).toHaveValue('ООО «Второй заявитель»');
  await expect(
    page.getByRole('status').filter({ hasText: 'Выбрано из справочника' }),
  ).toContainText('Второй заявитель');
  await expect(page.locator('.builder-sheet').first()).toContainText('Второй заявитель');
  const dialog = await openFields(page);
  await expect(dialog.getByRole('textbox', { name: 'Фамилия', exact: true })).toHaveValue('Павлов');
  await expect(dialog).toContainText('Второй заявитель');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  expect((await exportDraft(page)).applicant).toMatchObject({
    fullName: 'ООО «Второй заявитель»',
    surname: 'Павлов',
  });
  await page.getByText('Реквизиты и подписант', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Телефон', exact: true }).fill('+7 000 000 00 00');
  await expect(page.getByText('Выбрано из справочника', { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: 'отличаются от карточки' }),
  ).toBeVisible();
  expect(writes).toHaveLength(0);
});

test('Просмотр ФГИС не разрешает редактирование читателю', async ({ page }) => {
  const writes = await editor(page, 'Viewer');
  await page.getByRole('button', { name: 'Посмотреть поля ФГИС' }).click();
  const dialog = page.getByRole('dialog', { name: 'ФГИС · Заявитель' });
  await expect(dialog.getByRole('textbox', { name: 'Фамилия', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Применить' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toHaveLength(0);
});

test('Продукция, проверка ID испытаний и флаги публикации объединяются в одном JSON', async ({
  page,
}) => {
  const writes = await editor(page);
  async function section(name: string, title = name) {
    await page.getByRole('button', { name, exact: true }).click();
    return openFields(page, title);
  }
  const product = await section('Продукция');
  await product.getByRole('textbox', { name: 'Маркировка', exact: true }).fill('Линия 17');
  await product.getByRole('button', { name: 'Применить' }).click();
  await expect(product).toBeHidden();

  const evidence = await section('Основания и испытания');
  const status = evidence.getByRole('textbox', { name: 'Статус испытаний · ID' });
  const apply = evidence.getByRole('button', { name: 'Применить' });
  await status.fill('0');
  await expect(evidence.getByText('Укажите целое число больше нуля.')).toBeVisible();
  await expect(apply).toBeDisabled();
  await status.fill('2');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(evidence).toBeHidden();

  const dates = await section('Срок действия', 'Подписант и публикация');
  const open = dates.getByRole('checkbox', { name: /Опубликовать в открытой части/ });
  const free = dates.getByRole('checkbox', { name: /Свободное распространение/ });
  await expect(open).toBeChecked();
  await expect(free).not.toBeChecked();
  await open.uncheck();
  await free.check();
  await dates.getByRole('button', { name: 'Применить' }).click();
  await expect(dates).toBeHidden();
  expect(await exportDraft(page)).toMatchObject({
    product: { marking: 'Линия 17' },
    idStatusTestingLabs: 2,
    showInOpenPart: false,
    noSanction: true,
    manufacturer: { surname: 'Орлов' },
  });
  expect(writes).toHaveLength(0);
});
