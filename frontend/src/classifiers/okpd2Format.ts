export type Okpd2Level = 'full' | 'group';

export function isOkpd2AtLevel(code: string, level?: Okpd2Level) {
    if (level === 'full') return /^\d{2}\.\d{2}\.\d{2}\.\d{3}$/u.test(code);
    if (level === 'group') return /^\d{2}(?:\.\d{1,2}){0,2}$/u.test(code);
    return /^\d{2}(?:\.\d{1,2}){0,2}(?:\.\d{3})?$/u.test(code);
}
