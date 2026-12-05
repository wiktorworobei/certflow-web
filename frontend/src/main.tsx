import React from 'react';
import ReactDOM from 'react-dom/client';
import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { Provider } from 'react-redux';
import { HashRouter } from 'react-router-dom';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import { store, bootstrapSession } from './store';
import App from './App';
import { AppearanceProvider } from './theme';
import './styles.css';
import './layout.css';
import './responsive.css';
import './dragonfly.css';
import './znaq.css';
import './workspace-navigation.css';
import { installDesktopLinks, invoke, isDesktop, styleNonce } from './desktopRuntime';
import { installDevToolsShortcuts } from './desktopDevTools';
import { installWorkspaceTransport } from './desktopWorkspace';
import { DesktopUpdates } from './DesktopUpdates';

if (isDesktop) {
  installDevToolsShortcuts(invoke);
  installWorkspaceTransport();
  installDesktopLinks();
}
void bootstrapSession();
const workspace = (
  <React.StrictMode>
    <Provider store={store}>
      <AppearanceProvider>
        <HashRouter>
          {isDesktop ? (
            <DesktopUpdates>
              <App />
            </DesktopUpdates>
          ) : (
            <App />
          )}
        </HashRouter>
      </AppearanceProvider>
    </Provider>
  </React.StrictMode>
);
ReactDOM.createRoot(document.getElementById('root')!).render(
  isDesktop ? (
    <CacheProvider value={createCache({ key: 'css', nonce: styleNonce })}>
      {workspace}
    </CacheProvider>
  ) : (
    workspace
  ),
);
