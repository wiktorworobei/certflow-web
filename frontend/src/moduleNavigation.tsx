import {
  AccountBalanceOutlined,
  BusinessCenterOutlined,
  ChecklistOutlined,
  CorporateFareOutlined,
  DescriptionOutlined,
  FactCheckOutlined,
  GroupOutlined,
  HistoryOutlined,
  InboxOutlined,
  Inventory2Outlined,
  LocalShippingOutlined,
  QrCode2Rounded,
  ReceiptLongOutlined,
  SettingsOutlined,
  SpaceDashboardOutlined,
  WarehouseOutlined,
} from '@mui/icons-material';

export const moduleLabels = {
  '/certification': 'Сертификация',
  '/crpt': 'Маркировка',
  '/logistics': 'Логистика',
  '/crm': 'CRM',
  '/tax': 'ФНС и ЭДО',
} as const;
export type ModuleRoute = keyof typeof moduleLabels;
export type ModuleLink = {
  to: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  highlighted?: boolean;
};
export function crmSection(params: URLSearchParams) {
  if (params.has('operationId') || params.has('dealId')) return 'deals';
  if (params.has('accountId')) return 'accounts';
  if (params.has('taskId')) return 'tasks';
  const view = params.get('view');
  if (view === 'accounts' || view === 'tasks' || view === 'deals') return view;
  const create = params.get('new');
  if (create === 'account') return 'accounts';
  if (create === 'task' || params.has('dueBefore') || params.has('completed')) return 'tasks';
  if (create || (params.size && view !== 'summary')) return 'deals';
  return 'summary';
}
export function logisticsSection(params: URLSearchParams) {
  if (params.has('operationId') || params.has('new')) return 'operations';
  const view = params.get('view');
  if (view === 'inventory' || view === 'warehouses' || view === 'summary') return view;
  return params.size ? 'operations' : 'summary';
}
export function taxSection(params: URLSearchParams) {
  const tab = params.get('tab');
  if (tab === 'upd' || tab === 'diadoc' || tab === 'report' || tab === 'settings' || tab === 'summary')
    return tab;
  return params.size ? 'check' : 'summary';
}
export function isCrptSummary(params: URLSearchParams) {
  return (
    params.get('view') === 'summary' ||
    !['view', 'service', 'declarationId', 'logisticsOperationId', 'documentTab'].some((key) =>
      params.has(key),
    )
  );
}
const sectionContext: Partial<Record<ModuleRoute, string[]>> = {
  '/logistics': ['warehouseId', 'type', 'status', 'declarationId', 'batchId', 'itemCode'],
  '/tax': ['accountId', 'inn', 'kpp', 'dealId'],
  '/crpt': ['environment', 'declarationId', 'service', 'documentTab', 'logisticsOperationId'],
};
export function routeModule(path: string): ModuleRoute | undefined {
  if (['/', '/overview', '/settings', '/team', '/development-plan'].includes(path))
    return undefined;
  if (['/crpt', '/catalog', '/marking'].includes(path)) return '/crpt';
  if (path === '/crm' || path === '/logistics' || path === '/tax') return path;
  return '/certification';
}
export function moduleLinks(
  module: ModuleRoute,
  pathname: string,
  search: URLSearchParams,
  canEdit: boolean,
): ModuleLink[] {
  const internal = routeModule(pathname) === module;
  function section(
    param: string,
    value: string,
    active: string,
    label: string,
    icon: React.ReactNode,
  ): ModuleLink {
    const query = new URLSearchParams({ [param]: value });
    if (internal) {
      const keep =
        value === 'summary'
          ? module === '/crpt'
            ? ['environment']
            : []
          : (sectionContext[module] ?? []);
      for (const key of keep) {
        const current = search.get(key);
        if (current !== null && key !== param) query.set(key, current);
      }
    }
    return { to: `${module}?${query}`, label, icon, active: internal && active === value };
  }
  if (module === '/crm') {
    const view = crmSection(search);
    return [
      section('view', 'summary', view, 'Сводка', <SpaceDashboardOutlined />),
      section('view', 'deals', view, 'Сделки', <BusinessCenterOutlined />),
      section('view', 'accounts', view, 'Контрагенты', <GroupOutlined />),
      section('view', 'tasks', view, 'Задачи', <ChecklistOutlined />),
    ];
  }
  if (module === '/logistics') {
    const view = logisticsSection(search);
    return [
      section('view', 'summary', view, 'Сводка', <SpaceDashboardOutlined />),
      section('view', 'operations', view, 'Операции', <LocalShippingOutlined />),
      section('view', 'inventory', view, 'Остатки', <Inventory2Outlined />),
      section('view', 'warehouses', view, 'Склады', <WarehouseOutlined />),
    ];
  }
  if (module === '/tax') {
    const view = taxSection(search);
    return [
      section('tab', 'summary', view, 'Сводка', <SpaceDashboardOutlined />),
      section('tab', 'check', view, 'Проверка контрагентов', <FactCheckOutlined />),
      section('tab', 'upd', view, 'УПД и ЭДО', <ReceiptLongOutlined />),
      section('tab', 'diadoc', view, 'Диадок', <InboxOutlined />),
      section('tab', 'report', view, 'Отчётность', <DescriptionOutlined />),
      section('tab', 'settings', view, 'Настройки обмена', <SettingsOutlined />),
    ];
  }
  if (module === '/crpt') {
    const view = search.get('view');
    const service =
      search.get('service') ??
      (search.has('documentTab') || search.has('logisticsOperationId') ? 'documents' : null);
    const current =
      pathname === '/marking'
        ? ''
        : pathname === '/crpt' && isCrptSummary(search)
          ? 'summary'
          : view === 'connection' || view === 'journal'
            ? view
            : service === 'suz' || service === 'documents'
              ? service
              : 'catalog';
    return [
      section('view', 'summary', current, 'Сводка', <SpaceDashboardOutlined />),
      section('service', 'catalog', current, 'Национальный каталог', <Inventory2Outlined />),
      section('service', 'suz', current, 'Заказы кодов', <QrCode2Rounded />),
      section('service', 'documents', current, 'Документы маркировки', <DescriptionOutlined />),
      ...(canEdit
        ? [
            section('view', 'journal', current, 'История событий', <HistoryOutlined />),
            section('view', 'connection', current, 'Подключение', <SettingsOutlined />),
          ]
        : []),
    ];
  }
  return [
    { to: '/certification', label: 'Сводка', icon: <SpaceDashboardOutlined /> },
    { to: '/declarations', label: 'Декларации', icon: <DescriptionOutlined /> },
    {
      to: '/certification/fgis',
      label: 'ФГИС. Росаккредитация',
      icon: <AccountBalanceOutlined />,
      highlighted: true,
    },
    { to: '/registries', label: 'Проверка документов', icon: <FactCheckOutlined /> },
    { to: '/instruction', label: 'Инструкция', icon: <DescriptionOutlined /> },
    { to: '/directories', label: 'Справочники', icon: <CorporateFareOutlined /> },
  ].map((link) => ({
    ...link,
    active:
      internal &&
      (pathname === link.to || (link.to !== module && pathname.startsWith(link.to + '/'))),
  }));
}
