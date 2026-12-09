import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import { captureMarkingScope, assertMarkingScope } from '../marking/lib/workspace-scope';

const root = '/api/honest-sign/true-api/';
export type ProviderRow = Record<string, unknown>;

export function providerId(value: string) {
  const id = value.trim();
  if (!id || id === '.' || id === '..' || /[\s%/\\]/.test(id))
    throw new Error('Проверьте идентификатор.');
  return encodeURIComponent(id);
}

export async function trueApi<T = ProviderRow>(
  path: string,
  params?: ProviderRow,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const scope = captureMarkingScope();
  try {
    const response = await apiClient.request<T>({
      url: root + path,
      method: body === undefined ? 'GET' : 'POST',
      params,
      data: body,
      signal,
      timeout: 310_000,
    });
    assertMarkingScope(scope);
    return response.data;
  } catch (error) {
    throw toHttpError('Не удалось получить ответ ГИС МТ.', error);
  }
}

export function saveProviderFile(data: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

export async function downloadExport(path: string, params: ProviderRow, name: string) {
  const scope = captureMarkingScope();
  try {
    const response = await apiClient.get<Blob>(root + path, {
      params,
      responseType: 'blob',
      timeout: 310_000,
    });
    assertMarkingScope(scope);
    saveProviderFile(response.data, name);
  } catch (error) {
    throw toHttpError('Не удалось скачать архив. Обновите результаты задания.', error);
  }
}

export async function readUpd(file: File) {
  if (file.size > 4_500_000) throw new Error('Выберите XML УПД размером до 4,5 МБ.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const xml = new DOMParser().parseFromString(
    new TextDecoder('windows-1251').decode(bytes),
    'application/xml',
  );
  const id = xml.documentElement.getAttribute('ИдФайл');
  if (xml.documentElement.localName !== 'Файл' || !id)
    throw new Error('Проверьте кодировку Windows-1251 и ИдФайл документа.');
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 32768)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  return { id, content: btoa(parts.join('')) };
}
