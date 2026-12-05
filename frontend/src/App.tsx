import { lazy, Suspense } from 'react';
import { useSelector } from 'react-redux';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { CircularProgress } from '@mui/material';
import type { RootState } from './store';
import { Loading, Notifications } from './common';
import { Layout } from './Layout';
import { isDesktop } from './desktopRuntime';
import { DesktopPresence } from './DesktopPresence';
import { FgisSession } from './fgis/FgisSession';
const Login = lazy(() => import('./pages/Login').then((module) => ({ default: module.Login })));
const Overview = lazy(() =>
  import('./pages/Overview').then((module) => ({ default: module.Overview })),
);
const WorkspaceOverview = lazy(() =>
  import('./pages/WorkspaceOverview').then((module) => ({ default: module.WorkspaceOverview })),
);
const Registry = lazy(() =>
  import('./pages/Registry').then((module) => ({ default: module.Registry })),
);
const Fgis = lazy(() => import('./pages/Fgis'));
const DeclarationEditor = lazy(() =>
  import('./pages/DeclarationEditor').then((module) => ({ default: module.DeclarationEditor })),
);
const NewDeclaration = lazy(() =>
  import('./pages/NewDeclaration').then((module) => ({ default: module.NewDeclaration })),
);
const Instruction = lazy(() =>
  import('./pages/Instruction').then((module) => ({ default: module.Instruction })),
);
const Directories = lazy(() =>
  import('./pages/Directories').then((module) => ({ default: module.Directories })),
);
const Settings = lazy(() =>
  import('./pages/Settings').then((module) => ({ default: module.Settings })),
);
const Team = lazy(() => import('./pages/Settings').then((module) => ({ default: module.Team })));
const DevelopmentPlan = lazy(() =>
  import('./pages/DevelopmentPlan').then((module) => ({ default: module.DevelopmentPlan })),
);
const Marking = lazy(() =>
  import('./pages/Marking').then((module) => ({ default: module.Marking })),
);
const Catalog = lazy(() =>
  import('./pages/Catalog').then((module) => ({ default: module.Catalog })),
);
const Crpt = lazy(() => import('./pages/Crpt').then((module) => ({ default: module.Crpt })));
const Logistics = lazy(() =>
  import('./pages/Logistics').then((module) => ({ default: module.Logistics })),
);
const Crm = lazy(() => import('./pages/Crm').then((module) => ({ default: module.Crm })));
const Taxes = lazy(() => import('./pages/Taxes').then((module) => ({ default: module.Taxes })));
const RegistryChecks = lazy(() =>
  import('./pages/RegistryChecks').then((module) => ({ default: module.RegistryChecks })),
);

export default function App() {
  const session = useSelector((s: RootState) => s.session);
  const { pathname, search, hash, state } = useLocation();
  const requestedRoute: unknown = state?.returnTo;
  const returnTo =
    typeof requestedRoute === 'string' && /^\/(?![\\/]|login(?:[/?#]|$))/i.test(requestedRoute)
      ? requestedRoute
      : '/overview';
  if (!session.ready)
    return (
      <div className="full-loading">
        <div className="brand-icon">C</div>
        <CircularProgress size={24} />
      </div>
    );
  return (
    <Notifications>
      {isDesktop && session.user && session.firmId && (
        <DesktopPresence key={session.workspaceEpoch} firmId={session.firmId} />
      )}
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route
            path="/login"
            element={
              session.user ? <Navigate to={returnTo} replace /> : <Login returnTo={returnTo} />
            }
          />
          <Route
            element={
              session.user ? (
                <Layout />
              ) : (
                <Navigate to="/login" replace state={{ returnTo: pathname + search + hash }} />
              )
            }
          >
            <Route index element={<Navigate to="/overview" replace />} />
            <Route path="overview" element={<WorkspaceOverview />} />
            <Route path="certification" element={<Overview />} />
            <Route element={<FgisSession key={session.user?.id + ':' + session.firmId} />}>
              <Route path="certification/fgis" element={<Fgis />} />
              <Route path="declarations" element={<Registry />} />
              <Route path="declarations/new" element={<NewDeclaration />} />
              <Route path="declarations/:id" element={<DeclarationEditor />} />
            </Route>
            <Route path="instruction" element={<Instruction />} />
            <Route
              path="directories"
              element={
                <Suspense fallback={<Loading />}>
                  <Directories />
                </Suspense>
              }
            />
            <Route
              path="development-plan"
              element={
                <Suspense fallback={<Loading />}>
                  <DevelopmentPlan />
                </Suspense>
              }
            />
            <Route path="integrations" element={<Navigate to="/settings" replace />} />
            <Route
              path="marking"
              element={
                <Suspense fallback={<Loading />}>
                  <Marking />
                </Suspense>
              }
            />
            <Route
              path="catalog"
              element={
                <Suspense fallback={<Loading />}>
                  <Catalog />
                </Suspense>
              }
            />
            <Route
              path="crpt"
              element={
                <Suspense fallback={<Loading />}>
                  <Crpt />
                </Suspense>
              }
            />
            <Route
              path="registries"
              element={
                <Suspense fallback={<Loading />}>
                  <RegistryChecks />
                </Suspense>
              }
            />
            <Route path="logistics" element={<Logistics />} />
            <Route path="crm" element={<Crm />} />
            <Route path="tax" element={<Taxes />} />
            <Route path="team" element={<Team />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </Notifications>
  );
}
