import { test, expect, type Page } from '@playwright/test';

const first = '33333333-3333-4333-8333-333333333333';
const second = '11111111-1111-4111-8111-111111111111';
async function workspace(page: Page, isProjectAdmin: boolean) {
  const firms = [
    { id: first, name: 'Реформат', inn: '', role: 'Admin' },
    { id: second, name: 'Пример', inn: '', role: 'Admin' },
  ];
  const user = { id: '22222222-2222-4222-8222-222222222222', userName: 'admin', displayName: 'Администратор', email: '', isProjectAdmin, homeFirmId: first, firms: isProjectAdmin ? firms : firms.slice(0,1) };
  const writes: string[] = [];
  const archived = new Set<string>();
  const row = (c:typeof firms[number])=>({...c, isActive:!archived.has(c.id),isMain:c.id===first,memberCount:0});
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json({ user, accessToken: 'test', expiresAt: '2099-01-01T00:00:00Z' });
    if(path.endsWith('/companies')) {
      if(req.method()==='POST'){
        const company = {id:'44444444-4444-4444-8444-444444444444',role:'Admin',...req.postDataJSON()};
        firms.push(company);
        return json(row(company));
      }
      return json(firms.map(row));
    }
    if(path.includes('/companies/') && !path.endsWith('/members')){
      const id=path.split('/companies/')[1].split('/')[0];
      if(req.method()==='DELETE') archived.add(id); else archived.delete(id);
      return route.fulfill({status:204});
    }
    if (req.method()==='POST' && (path.endsWith('/members') || path.endsWith('/team/'))) {
      expect(req.postDataJSON()).not.toHaveProperty('targetFirmId');
      writes.push(path);
      return json({id:'member'});
    }
    if (path.endsWith('/team/') || path.endsWith('/integrations')) return json([]);
    if (path.endsWith('/marking/connections')) return json({dmKod:[], honestSign:null});
    if (path.endsWith('/marking/settings')) return json({profile:'Sandbox',omsId:'',connectionId:'',participantInn:''});
    if (path.includes('/marketplaces')) return json([]);
    if (path.includes('/integrations/dadata')) return json({enabled:false});
    if (path.endsWith('/profile')) {
      const company = firms.find(f => path.includes(f.id))!;
      if (req.method() === 'PUT') {
        writes.push(path);
        const data = req.postDataJSON();
        expect(data.original.id).toBe(company.id);
        Object.assign(company, { name: data.name, inn: data.inn });
      }
      return json({id: company.id, name: company.name, inn: company.inn});
    }
    return json({items:[],total:0,unreadCount:0});
  });
  return {firms,writes};
}

test('Company profile: project admin edits only the selected company', async ({page}) => {
  const {firms,writes} = await workspace(page,true);
  await page.goto('/#/team');
  const company = page.getByRole('combobox',{name:'Компания',exact:true});
  await company.selectOption(second);
  await page.getByRole('button',{name:'Редактировать компанию'}).click();
  const dialog = page.getByRole('dialog',{name:'Редактировать компанию'});
  await expect(dialog.getByLabel(/^Название компании/)).toHaveValue('Пример');
  await dialog.getByLabel(/^Название компании/).fill('Новая компания');
  await dialog.getByLabel('ИНН',{exact:true}).fill('1234');
  const save = dialog.getByRole('button',{name:'Сохранить изменения'});
  await expect(save).toBeDisabled();
  await dialog.getByLabel('ИНН',{exact:true}).fill('0123456789');
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(company.locator('option:checked')).toHaveText('Новая компания');
  expect(firms[0].name).toBe('Реформат');
  expect(writes).toEqual(['/api/firms/'+second+'/profile']);
  await page.goto('/#/settings?tab=company');
  await expect(page.getByLabel('ИНН',{exact:true})).toHaveValue('0123456789');
  await company.selectOption(first);
  await expect(page.getByLabel(/^Название компании/)).toHaveValue('Реформат');
  await expect(page.getByLabel('ИНН',{exact:true})).toHaveValue('');
});

test('Company profile: company administrators cannot open the editor',async ({page})=>{
  const {writes} = await workspace(page,false);
  await page.goto('/#/team');
  await expect(page.getByRole('heading',{name:'Команда'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Редактировать компанию'})).toHaveCount(0);
  await page.goto('/#/settings?tab=company');
  await expect(page.getByRole('heading',{name:'Настройки',exact:true})).toBeVisible();
  await expect(page.getByRole('tab',{name:'Компании',exact:true})).toHaveCount(0);
  await expect(page.getByLabel(/^Название компании/)).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('Project admin can create, remove and restore a company without leaving settings',async({page})=>{
  await workspace(page,true);
  await page.goto('/#/settings?tab=company');
  const select=page.getByRole('combobox',{name:'Компания',exact:true});
  await expect(page.getByRole('button',{name:'Удалить · Реформат'})).toHaveCount(0);
  await page.getByRole('button',{name:'Создать компанию'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel(/^Название компании/).fill('Новая фирма');
  await dialog.getByRole('button',{name:'Создать компанию'}).click();
  await expect(select.locator('option')).toHaveCount(3);
  await page.getByRole('button',{name:'Редактировать · Новая фирма'}).click();
  await expect(page.getByLabel(/^Название компании/)).toHaveValue('Новая фирма');
  await page.getByRole('button',{name:'Удалить · Новая фирма'}).click();
  await dialog.getByRole('button',{name:'Удалить компанию'}).click();
  await expect(select).toHaveValue(first);
  await expect(select.locator('option')).toHaveCount(2);
  await page.getByRole('button',{name:/Удалённые · 1/}).click();
  await page.getByRole('button',{name:'Восстановить · Новая фирма'}).click();
  await dialog.getByRole('button',{name:'Восстановить компанию'}).click();
  await expect(select.locator('option')).toHaveCount(3);
  await expect(page).toHaveURL(/settings[?]tab=company$/);
});

for (const project of [true,false]) test('New member company choice, project admin = '+project, async({page})=>{
  const {writes} = await workspace(page,project);
  await page.goto('/#/team');
  await page.getByRole('button',{name:'Добавить участника'}).click();
  const dialog=page.getByRole('dialog');
  const field=dialog.getByRole('combobox',{name:/Компания/});
  if(project) {
    await field.click();
    await page.getByRole('option',{name:'Пример'}).click();
  } else {
    await expect(field).toBeDisabled();
    await expect(field).toContainText('Реформат');
  }
  await dialog.getByLabel(/^Имя и фамилия/).fill('Тест');
  await dialog.getByLabel(/^Логин/).fill('tester-001');
  await dialog.getByLabel(/Пароль|Временный пароль|Начальный пароль/i).fill('Local-QA-2026!');
  await dialog.getByRole('button',{name:'Добавить участника'}).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual(['/api/firms/'+first+(project?'/companies/'+second+'/members':'/team/')]);
  await expect(page.getByRole('combobox',{name:'Компания',exact:true})).toHaveValue(first);
});

test('Switching firms keeps the current route and tab, removing company-specific records',async({page})=>{
  await workspace(page,true);
  const select=page.getByRole('combobox',{name:'Компания',exact:true});
  await page.goto('/#/settings?tab=appearance');
  await select.selectOption(second);
  await expect(page.getByRole('tab',{name:/Внешний вид|Оформление/})).toHaveAttribute('aria-selected','true');
  await expect(page).toHaveURL(/settings[?]tab=appearance$/);
  await page.goto('/#/crpt?environment=production&service=documents&documentTab=withdrawal&logisticsOperationId=4677');
  await select.selectOption(first);
  await expect(select).toHaveValue(first);
  await expect(page).toHaveURL(/crpt[?]environment=production&service=documents&documentTab=withdrawal$/);
  await page.goto('/#/settings?tab=profile');
  await select.selectOption(second);
  await expect(page).toHaveURL(/settings[?]tab=profile$/);
  await expect(page.getByRole('tab',{name:/Профиль/})).toHaveAttribute('aria-selected','true');
});

const teammate = {
  id: '55555555-5555-4555-8555-555555555555',
  userName: 'team.member',
  displayName: 'Тестовый участник',
  email: 'member@example.org',
  role: 'Manager',
  isProjectAdmin: false,
};

async function editTeammate(page: Page, project: boolean, protectedMember = false) {
  await workspace(page, project);
  let current = first;
  let editedName = teammate.displayName;
  const changes: Record<string, string>[] = [];
  await page.route('**/api/firms/*/team/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'PUT') {
      expect(path).toBe('/api/firms/' + first + '/team/' + teammate.id);
      const data = req.postDataJSON();
      changes.push(data);
      current = data.targetFirmId ?? current;
      editedName = data.displayName;
      return route.fulfill({ json: { ...teammate, ...data } });
    }
    const row = protectedMember ? { ...teammate, role: 'Admin', isProjectAdmin: true } : teammate;
    return route.fulfill({ json: path.includes(current) ? [{ ...row, displayName: editedName }] : [] });
  });
  await page.goto('/#/team');
  const edit = page.getByRole('button', { name: 'Редактировать · Тестовый участник' });
  await edit.click();
  const dialog = page.getByRole('dialog');
  const company = dialog.getByRole('combobox', { name: /^Компания/ });
  return { changes, edit, dialog, company };
}

test('Moving an existing member refreshes both teams without switching the admin workspace', async ({page}) => {
  const {changes, edit, dialog, company} = await editTeammate(page, true);
  await expect(company).toContainText('Реформат');
  await company.click();
  await page.getByRole('option', {name:'Пример'}).click();
  await expect(dialog.getByText(/Все его сеансы завершатся/)).toBeVisible();
  await expect(dialog.getByRole('tab', {name:'Честный знак'})).toBeDisabled();
  await dialog.getByLabel(/^Имя и фамилия/).fill('Новый профиль');
  await dialog.getByRole('button', {name:'Перевести участника'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toHaveCount(0);
  expect(changes).toEqual([{displayName:'Новый профиль',email:teammate.email,role:'Manager',targetFirmId:second}]);
  const selected = page.getByRole('combobox', {name:'Компания',exact:true});
  await expect(selected).toHaveValue(first);
  await selected.selectOption(second);
  await expect(page.getByRole('button', { name: 'Редактировать · Новый профиль' })).toBeVisible();
});

test('Local admin can edit a profile only within the assigned company', async ({page}) => {
  const {changes, dialog, company} = await editTeammate(page, false);
  await expect(company).toBeDisabled();
  await dialog.getByLabel(/^Имя и фамилия/).fill('Обновлённое имя');
  await dialog.getByRole('button', {name:'Сохранить профиль'}).click();
  await expect(dialog).toHaveCount(0);
  expect(changes).toEqual([{displayName:'Обновлённое имя',email:teammate.email,role:'Manager'}]);
});

test('A project administrator stays in the primary company', async ({page}) => {
  const {changes, dialog, company} = await editTeammate(page, true, true);
  await expect(company).toBeDisabled();
  await expect(dialog.getByRole('combobox',{name:/^Роль/})).toBeDisabled();
  await expect(dialog.getByRole('button',{name:'Перевести участника'})).toHaveCount(0);
  expect(changes).toEqual([]);
});

for (const project of [true, false]) test('Member removal, cancel and restore, project admin = ' + project, async ({page}) => {
  await workspace(page, project);
  const target = project ? second : first;
  const root = '/api/firms/' + target + '/team/';
  const calls: string[] = [];
  let removed = false;
  await page.route('**/api/firms/*/team/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'GET') {
      return route.fulfill({ json: path === root + (removed ? 'removed' : '') ? [teammate] : [] });
    }
    calls.push(req.method() + ' ' + path);
    removed = req.method() === 'DELETE';
    return route.fulfill({ status: 204 });
  });
  await page.goto('/#/team');
  if (project) await page.getByRole('combobox', {name:'Компания',exact:true}).selectOption(second);
  const button = page.getByRole('button', {name:'Удалить · Тестовый участник'});
  await button.click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText(project ? 'Пример' : 'Реформат');
  await expect(confirm).toContainText(teammate.userName);
  await confirm.getByRole('button', {name:'Отмена'}).click();
  await expect(confirm).toHaveCount(0);
  expect(calls).toEqual([]);
  await button.click();
  await confirm.getByRole('button', {name:'Удалить участника'}).click();
  await expect(page.getByText('Участников пока нет')).toBeVisible();
  await page.getByRole('tab', {name:'Удалённые'}).click();
  await expect(page.getByRole('button', {name:'Редактировать · Тестовый участник'})).toHaveCount(0);
  await page.getByRole('button', {name:'Восстановить · Тестовый участник'}).click();
  await confirm.getByRole('button', {name:'Восстановить доступ'}).click();
  await expect(page.getByText('Удалённых участников нет')).toBeVisible();
  await page.getByRole('tab', {name:'Активные'}).click();
  await expect(button).toBeVisible();
  expect(calls).toEqual(['DELETE ' + root + teammate.id, 'POST ' + root + teammate.id + '/restore']);
});

test('Local administrators cannot edit project administrators or remove themselves', async ({page}) => {
  await workspace(page,false);
  await page.route('**/api/firms/*/team/**', route => route.fulfill({ json: [
    {...teammate, role:'Admin', isProjectAdmin:true},
    {...teammate, role:'Admin', id:'22222222-2222-4222-8222-222222222222', displayName:'Мой профиль'},
  ] }));
  await page.goto('/#/team');
  await expect(page.getByText('Только для администратора проекта')).toBeVisible();
  await expect(page.getByRole('button',{name:'Редактировать · Мой профиль'})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Удалить · /})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Редактировать · Тестовый участник'})).toHaveCount(0);
});
