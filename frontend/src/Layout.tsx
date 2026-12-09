import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import {
  Avatar,
  Button,
  Divider,
  Drawer,
  IconButton,
  Menu,
  MenuItem,
  Select,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import {
  ArrowForwardRounded,
  CheckRounded,
  CloseRounded,
  CorporateFareOutlined,
  DarkModeOutlined,
  GroupOutlined,
  KeyboardArrowDownRounded,
  LightModeOutlined,
  LogoutRounded,
  MenuRounded,
  RouteOutlined,
  SettingsOutlined,
  SpaceDashboardOutlined,
} from '@mui/icons-material';
import { authRequest, selectFirm } from './store';
import { signOutEverywhereInBrowser } from './workspaceAccess';
import { Loading, useWorkspace } from './common';
import { useAppearance } from './theme';
import { ColorThemeMenu } from './ColorThemeMenu';
import { DesktopUpdateButton } from './DesktopUpdates';
import { Brand, BrandMark } from './Brand';
import { RegistryNotificationBell } from './RegistryMonitoring';
import {
  markingHome,
  moduleLabels,
  moduleLinks,
  routeModule,
  type ModuleRoute,
} from './moduleNavigation';
import { ModuleSectionNav } from './ModuleSectionNav';
export { Brand } from './Brand';

const pageTitles: Record<string, string> = {
  '/overview': 'Общий обзор',
  '/team': 'Команда',
  '/development-plan': 'План разработки',
  '/settings': 'Настройки',
};

export function ThemeSwitch() {
  const { mode, setPreference } = useAppearance();
  const label = mode === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему';
  return (
    <Tooltip title={label}>
      <IconButton
        aria-label={label}
        onClick={() => setPreference(mode === 'light' ? 'dark' : 'light')}
        className="theme-switch"
      >
        {mode === 'light' ? (
          <DarkModeOutlined fontSize="small" />
        ) : (
          <LightModeOutlined fontSize="small" />
        )}
      </IconButton>
    </Tooltip>
  );
}

export function Layout() {
  const { user, firm, firmId, isAdmin, canEdit } = useWorkspace();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileMenu, setProfileMenu] = useState<HTMLElement | null>(null);
  const drawerLayout = useMediaQuery('(max-width:950px)');
  const phone = useMediaQuery('(max-width:700px)');
  useEffect(() => {
    if (!drawerLayout) setMobileOpen(false);
  }, [drawerLayout]);
  async function logout() {
    try {
      await authRequest('logout');
    } finally {
      signOutEverywhereInBrowser();
    }
  }
  const pathname = location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const currentModule = routeModule(pathname);
  const links = currentModule
    ? moduleLinks(currentModule, pathname, new URLSearchParams(location.search), canEdit)
    : [];
  const page =
    pageTitles[pathname] ??
    links.find((item) => item.active)?.label ??
    (currentModule ? moduleLabels[currentModule] : 'Общий обзор');
  const section = pathname + ':' + page;
  const previousSection = useRef(section);
  useLayoutEffect(() => {
    if (previousSection.current !== section && navigationType !== 'POP' && !location.hash) {
      window.scrollTo(0, 0);
    }
    previousSection.current = section;
  }, [section, navigationType, location.hash]);
  useEffect(() => {
    const title =
      page === 'Сводка' && currentModule ? `Сводка · ${moduleLabels[currentModule]}` : page;
    document.title = `${title} — ЗNAK`;
  }, [page, currentModule]);
  const navClass = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'nav-item active' : 'nav-item';
  // Remove links to a specific company's records before mounting the next workspace.
  const [pendingFirm, setPendingFirm] = useState<{ id: string; from: string }>();
  useLayoutEffect(() => {
    if (!pendingFirm || location.key === pendingFirm.from) return;
    dispatch(selectFirm(pendingFirm.id));
    setPendingFirm(undefined);
  }, [pendingFirm, dispatch, location]);

  const companySelect = user && user.firms.length > 0 && (
    <Select
      native
      value={firmId}
      size="small"
      inputProps={{ 'aria-label': 'Компания' }}
      className={phone ? 'drawer-firm-select' : 'firm-select'}
      onChange={(event) => {
        const nextId = event.target.value;
        setMobileOpen(false);
        const params = new URLSearchParams(location.search);
        const previous = params.toString();
        if (
          pathname === '/crpt' &&
          params.has('logisticsOperationId') &&
          !params.has('documentTab')
        ) {
          params.set('documentTab', 'withdrawal');
        }
        for (const key of [
          'accountId',
          'batchId',
          'dealId',
          'declarationId',
          'draftId',
          'itemCode',
          'logisticsOperationId',
          'operationId',
          'request',
          'taskId',
          'warehouseId',
          'inn',
          'kpp',
        ]) {
          params.delete(key);
        }
        const target =
          pathname.startsWith('/declarations/') && pathname !== '/declarations/new'
            ? '/declarations'
            : location.pathname;
        if (target !== location.pathname || previous !== params.toString()) {
          setPendingFirm({ id: nextId, from: location.key });
          navigate(
            { pathname: target, search: params.toString(), hash: location.hash },
            { replace: true },
          );
        } else {
          dispatch(selectFirm(nextId));
        }
      }}
    >
      {user.firms.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </Select>
  );
  const sidebar = (
    <aside className="sidebar-inner">
      <div className="sidebar-masthead">
        <NavLink
          className="brand"
          aria-label="ЗNAK — на главную"
          to="/overview"
          onClick={() => setMobileOpen(false)}
        >
          <Brand />
        </NavLink>
        {drawerLayout && (
          <IconButton aria-label="Закрыть меню" onClick={() => setMobileOpen(false)}>
            <CloseRounded />
          </IconButton>
        )}
      </div>
      {phone && companySelect && (
        <div className="workspace-label">
          <span className="workspace-label-icon">
            <CorporateFareOutlined />
          </span>
          <div className="drawer-company">
            <span>Компания</span>
            {companySelect}
          </div>
        </div>
      )}
      <div className="sidebar-module">
        <span className="sidebar-caption">МОДУЛЬ</span>
        <Select<ModuleRoute | ''>
          size="small"
          fullWidth
          displayEmpty
          value={currentModule ?? ''}
          inputProps={{ 'aria-label': 'Модуль ЗNAK' }}
          renderValue={(route) => (
            <span className="module-picker-value">
              {route ? moduleLabels[route] : 'Выбрать модуль'}
            </span>
          )}
          MenuProps={{ PaperProps: { className: 'module-picker-menu' } }}
          onChange={(event) => {
            navigate(event.target.value === '/crpt' ? markingHome : event.target.value);
            setMobileOpen(false);
          }}
        >
          {Object.entries(moduleLabels).map(([route, name]) => (
            <MenuItem key={route} value={route}>
              {name}
              {route === currentModule && <CheckRounded fontSize="small" aria-hidden="true" />}
            </MenuItem>
          ))}
        </Select>
      </div>
      <div className="sidebar-caption">ПРОЕКТ</div>
      <nav className="sidebar-nav" aria-label="Меню проекта">
        <NavLink to="/overview" className={navClass} onClick={() => setMobileOpen(false)}>
          <SpaceDashboardOutlined />
          <span>Общий обзор</span>
        </NavLink>
        {isAdmin && (
          <NavLink to="/team" className={navClass} onClick={() => setMobileOpen(false)}>
            <GroupOutlined />
            <span>Команда</span>
          </NavLink>
        )}
        <NavLink to="/development-plan" className={navClass} onClick={() => setMobileOpen(false)}>
          <RouteOutlined />
          <span>План разработки</span>
        </NavLink>
        <NavLink to="/settings" className={navClass} onClick={() => setMobileOpen(false)}>
          <SettingsOutlined />
          <span>Настройки</span>
        </NavLink>
      </nav>
    </aside>
  );
  return (
    <div className="app-layout">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          const main = document.getElementById('main-content');
          main?.focus();
          main?.scrollIntoView({ block: 'start' });
        }}
      >
        К содержимому
      </a>
      {drawerLayout ? (
        <Drawer
          id="mobile-navigation"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          PaperProps={{
            sx: { width: 'min(288px, calc(100vw - 32px))', bgcolor: 'var(--sidebar)' },
          }}
        >
          {sidebar}
        </Drawer>
      ) : (
        <div className="desktop-sidebar">{sidebar}</div>
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            {drawerLayout && (
              <IconButton
                className="mobile-menu"
                aria-label="Открыть меню"
                aria-expanded={mobileOpen}
                aria-controls={mobileOpen ? 'mobile-navigation' : undefined}
                onClick={() => setMobileOpen(true)}
              >
                <MenuRounded />
              </IconButton>
            )}
            <NavLink className="mobile-brand" aria-label="ЗNAK — на главную" to="/overview">
              <BrandMark />
              <span>ЗNAK</span>
            </NavLink>
            <span className="breadcrumb-home">
              {currentModule ? moduleLabels[currentModule] : 'Пространство'}
            </span>
            <span className="breadcrumb-divider">/</span>
            <span className="breadcrumb-page">{page}</span>
          </div>
          <div className="topbar-right">
            <DesktopUpdateButton />
            {!phone && companySelect}
            {(currentModule === '/certification' || pathname === '/overview') && firm && (
              <RegistryNotificationBell key={firmId} />
            )}
            <ColorThemeMenu />
            <ThemeSwitch />
            <div className="topbar-separator" />
            <Button
              color="inherit"
              aria-label="Меню профиля"
              aria-haspopup="menu"
              aria-expanded={!!profileMenu}
              onClick={(e) => setProfileMenu(e.currentTarget)}
              className="profile-button"
            >
              <Avatar className="profile-avatar">
                {(user?.displayName || user?.userName)?.slice(0, 1).toUpperCase()}
              </Avatar>
              <div>
                <strong>{user?.displayName || user?.userName}</strong>
                <span>
                  {isAdmin
                    ? 'Администратор'
                    : firm?.role === 'Manager'
                      ? 'Специалист'
                      : 'Наблюдатель'}
                </span>
              </div>
              <KeyboardArrowDownRounded fontSize="small" />
            </Button>
          </div>
        </header>
        <Menu anchorEl={profileMenu} open={!!profileMenu} onClose={() => setProfileMenu(null)}>
          <MenuItem
            onClick={() => {
              setProfileMenu(null);
              navigate('/settings?tab=profile');
            }}
          >
            <SettingsOutlined fontSize="small" sx={{ mr: 1.5 }} />
            Настройки профиля
          </MenuItem>
          <Divider />
          <MenuItem
            onClick={() => {
              setProfileMenu(null);
              void logout();
            }}
          >
            <LogoutRounded fontSize="small" sx={{ mr: 1.5 }} />
            Выйти
          </MenuItem>
        </Menu>
        <main tabIndex={-1} id="main-content" className="page-content">
          {firm ? (
            <>
              {currentModule && (
                <ModuleSectionNav
                  links={links}
                  currentLabel={page}
                  pathname={pathname}
                  search={location.search}
                />
              )}
              <Suspense key={firmId + ':' + (currentModule ?? 'project')} fallback={<Loading />}>
                <Outlet />
              </Suspense>
            </>
          ) : (
            <div className="empty-state">
              <Typography variant="h5">Нет доступных компаний</Typography>
              <Typography color="text.secondary">
                Администратор должен предоставить доступ к рабочему пространству.
              </Typography>
              <Button sx={{ mt: 2 }} onClick={() => void logout()}>
                Выйти <ArrowForwardRounded />
              </Button>
            </div>
          )}
        </main>
        <footer className="workspace-footer">
          <span className="footer-wordmark">ЗNAK</span>
          <span>CRM. Сертификация. Маркировка. Логистика.</span>
          <span className="footer-label">Точность имеет знак.</span>
        </footer>
      </div>
    </div>
  );
}
