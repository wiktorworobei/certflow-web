import { refreshIntegrationSession, store } from './store';
import { apiUrl } from './apiUrl';
import { assertRequestScope, captureRequestScope, requestMatchesFirm } from './requestScope';

export async function authenticatedFetch(
  path: string,
  init?: RequestInit,
  retryOnUnauthorized = true,
) {
  const original = store.getState().session;
  const scope = captureRequestScope(original);
  const ensureCurrent = () => assertRequestScope(scope, store.getState().session);
  if (!requestMatchesFirm(path, original.firmId))
    throw new Error('Запрос относится к другой компании.');
  const request = () => {
    ensureCurrent();
    return fetch(apiUrl(path), {
      ...init,
      credentials: 'include',
      headers: {
        ...init?.headers,
        Authorization: `Bearer ${store.getState().session.token}`,
        'X-Requested-With': 'CertFlow',
      },
    });
  };
  let response = await request();
  ensureCurrent();
  if (response.status === 401 && retryOnUnauthorized) {
    if (store.getState().session.token === original.token && !(await refreshIntegrationSession()))
      throw { status: 401 };
    response = await request();
    ensureCurrent();
  }
  if (!response.ok)
    throw { status: response.status, data: await response.json().catch(() => ({})) };
  return response;
}
