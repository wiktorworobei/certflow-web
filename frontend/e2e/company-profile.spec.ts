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
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path.startsWith('/api/auth/')) return json({ user, accessToken: 'test', expiresAt: '2099-01-01T00:00:00Z' });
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
  await expect(page.getByRole('tab',{name:'Компания',exact:true})).toHaveCount(0);
  await expect(page.getByLabel(/^Название компании/)).toHaveCount(0);
  expect(writes).toEqual([]);
});
