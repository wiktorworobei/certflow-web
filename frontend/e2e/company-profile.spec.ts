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
