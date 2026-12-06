export const desktopVersion = '3.1.11';
export const requiredKey = 'znak.requiredUpdate.' + desktopVersion;
export const saveWindow = 5 * 60 * 1000;
export type Required = { version: string; deadline: number };

// Shared only between windows of the same installed version, never with the server.
export function remembered(): Required | undefined {
  try {
    const entry = JSON.parse(localStorage.getItem(requiredKey) ?? 'null');
    if (
      typeof entry?.version === 'string' &&
      /^\d+\.\d+\.\d+$/.test(entry.version) &&
      Number.isFinite(entry.deadline)
    )
      return entry;
  } catch {
    /* A storage failure cannot cancel the in-memory update gate. */
  }
}

export function remember(entry?: Required) {
  try {
    if (entry) localStorage.setItem(requiredKey, JSON.stringify(entry));
    else localStorage.removeItem(requiredKey);
  } catch {
    /* In-memory enforcement still works. */
  }
}
