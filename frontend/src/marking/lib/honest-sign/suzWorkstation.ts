// This random profile identifier selects settings. It is not a credential.
const storageKey = 'znak.suz.workstation.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let current: string | undefined;

export function suzWorkstationId(): string {
  let stored: string | null;
  try {
    stored = localStorage.getItem(storageKey);
    if (!current && (!stored || !uuid.test(stored))) {
      localStorage.setItem(storageKey, crypto.randomUUID());
      stored = localStorage.getItem(storageKey);
    }
    if (!stored || !uuid.test(stored)) throw new Error();
  } catch {
    throw new Error(
      'Для входа в ЧЗ разрешите браузеру сохранять данные этого сайта и обновите страницу.',
    );
  }
  // Never finish a signature or retry an HTTP request with another profile's settings.
  if (current && current !== stored)
    throw new Error(
      'Настройки рабочего места изменились. Обновите страницу и выберите устройство СУЗ заново.',
    );
  current = stored;
  return stored;
}
