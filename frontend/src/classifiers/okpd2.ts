import okpd2Url from './okpd2.txt?url&no-inline';
import { isOkpd2AtLevel, type Okpd2Level } from './okpd2Format';

const normalize = (value: string) => value.trim().toLocaleLowerCase('ru-RU').replaceAll('ё', 'е');
let loading: Promise<{ code: string; name: string; normalizedName: string; value: string }[]> | undefined;

export function loadLocalOkpd2() {
    loading ??= fetch(okpd2Url).then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.text()).split(/\r?\n/u).flatMap(line => {
            const [code, name] = line.split('\t', 2);
            return name && isOkpd2AtLevel(code)
                ? [{ code, name, normalizedName: normalize(name), value: code }]
                : [];
        });
    }).then(entries => {
        if (!entries.length) throw new Error('Empty OKPD2 classifier');
        return entries;
    }).catch(error => {
        loading = undefined;
        throw error;
    });
    return loading;
}

export function searchLocalOkpd2(
    entries: Awaited<ReturnType<typeof loadLocalOkpd2>>,
    query: string,
    level?: Okpd2Level,
) {
    const text = normalize(query);
    if (!text) return [];
    const codeQuery = /^[\d.\s]+$/u.test(text);
    const digits = codeQuery ? text.replace(/\D/gu, '') : '';
    if (codeQuery && !digits) return [];
    const words = text.split(/\s+/u);
    const matches = [];
    for (const entry of entries) {
        if (!isOkpd2AtLevel(entry.code, level)) continue;
        const found = codeQuery
            ? entry.code.replaceAll('.', '').startsWith(digits)
            : words.every(word => entry.normalizedName.includes(word));
        if (found) matches.push(entry);
        if (matches.length === 50) break;
    }
    return matches;
}
