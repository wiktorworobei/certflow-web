import type { RegistryVerification } from './marketplaceApi';

export type RegistryExpected = {
  numberDoc?: string;
  regDate?: string;
  endDate?: string;
  manufacturerName?: string;
  manufacturerAddress?: string;
  productName?: string;
  tnVed?: string;
  okpd2?: string;
  techRegs?: string[];
};
export type RegistryComparison = {
  label: string;
  expected: string;
  actual: string;
  state: 'match' | 'different' | 'unknown';
};
export type RegistryAssessment = {
  severity: 'success' | 'warning' | 'error' | 'info';
  title: string;
  notes: string[];
  rows: RegistryComparison[];
};

const clean = (s?: string | null) => (s ?? '').trim().replace(/\s+/gu, ' ');
const text = (s: string) =>
  clean(s)
    .toUpperCase()
    .replace(/[«»“”]/gu, '"');

// Keep the script of each letter: Cyrillic and Latin characters can be significant.
export function normalizeRegistryNumber(value: string) {
  return clean(value)
    .toUpperCase()
    .replace(/[‐‑‒–—−]/gu, '-')
    .replace(/№/gu, 'N')
    .replace(/\s*([./-])\s*/gu, '$1');
}
const numberKey = (value: string) => normalizeRegistryNumber(value).replace(/ /g, '');

const day = 86_400_000;
// Document dates are calendar dates. Preserve the original day even on zoned timestamps.
function calendar(value?: string | null) {
  const raw = clean(value);
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?)?$/i.exec(
      raw,
    );
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  const date = iso
    ? iso[1] + '-' + iso[2] + '-' + iso[3]
    : ru
      ? ru[3] + '-' + ru[2] + '-' + ru[1]
      : '';
  const ms = Date.parse(date);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date) ? date : '';
}

function checkedDay(utc: string) {
  const instant = Date.parse(utc);
  // Assess on the server's check date in Moscow, regardless of the workstation's time zone.
  return Number.isFinite(instant)
    ? new Date(instant + 3 * 3600_000).toISOString().slice(0, 10)
    : '';
}

function regulation(value: string) {
  const name = text(value);
  return /^(ТР\s+(?:ТС|ЕАЭС)\s+\d{3}\/\d{4})(?!\d)/u.exec(name)?.[1] || name;
}
const codes = (s: string) =>
  s
    .split(/[,;\r\n]+/)
    .map(clean)
    .filter(Boolean);
const codeKey = (s: string) => text(s).replace(/[. ]/g, '');

function compare(expected: RegistryExpected, { document: doc }: RegistryVerification) {
  const rows: RegistryComparison[] = [];
  function field(label: string, wanted?: string, found?: string | null, key = text) {
    if (!wanted || !clean(wanted)) return;
    const left = key(wanted);
    const right = key(found || '');
    rows.push({
      label,
      expected: clean(wanted),
      actual: clean(found) || 'Нет сведений',
      state: !left || !right ? 'unknown' : left === right ? 'match' : 'different',
    });
  }
  function list(label: string, wanted: string[], found: string[], key = text) {
    const values = wanted.map(clean).filter(Boolean);
    if (!values.length) return;
    const actual = [...new Set(found.map(clean).filter(Boolean))];
    const available = new Set(actual.map(key).filter(Boolean));
    rows.push({
      label,
      expected: values.join(', '),
      actual: actual.join(', ') || 'Нет сведений',
      state:
        !available.size || values.some((v) => !key(v))
          ? 'unknown'
          : values.every((v) => available.has(key(v)))
            ? 'match'
            : 'different',
    });
  }
  field('Номер документа', expected.numberDoc, doc.numberDoc, numberKey);
  field('Дата регистрации', expected.regDate, doc.regDate, calendar);
  field('Дата окончания действия', expected.endDate, doc.endDate, calendar);
  field('Изготовитель', expected.manufacturerName, doc.manufacturerName);
  field('Адрес изготовителя', expected.manufacturerAddress, doc.manufacturerAddress);
  const products = (doc.products ?? []).filter(Boolean);
  list(
    'Продукция',
    [expected.productName || ''],
    products.map((p) => p.productName || ''),
  );
  // A code from another product on the certificate cannot confirm the selected item.
  const product = text(expected.productName || '');
  const applicable = product
    ? products.filter((p) => text(p.productName || '') === product)
    : products;
  list(
    'ТН ВЭД',
    codes(expected.tnVed || ''),
    applicable.flatMap((p) => p.tnveds || []),
    codeKey,
  );
  list(
    'ОКПД2',
    codes(expected.okpd2 || ''),
    applicable.flatMap((p) => p.okpds || []),
    codeKey,
  );
  list('Технические регламенты', expected.techRegs || [], doc.techRegs || [], regulation);
  return rows;
}

// The two registries use different codes. See MarketplaceReference in MarketplaceContracts.cs.
const rf: Record<string, string> = {
  6: 'Действует',
  3: 'Возобновлён',
  16: 'Продлён',
  15: 'Приостановлен',
  14: 'Прекращён',
  11: 'Недействителен',
  1: 'Архивный',
  5: 'Выдано предписание',
  10: 'Направлено уведомление о прекращении',
};
const union: Record<string, string> = {
  '01': 'Действует',
  '02': 'Приостановлен',
  '03': 'Прекращён',
  '04': 'Продлён',
  '05': 'Возобновлён',
  '09': 'Истёк срок действия',
};
export function registryStatusName(id: unknown, eaeu = false) {
  if (id == null || String(id).trim() === '') return 'Нет данных';
  const dictionary = eaeu ? union : rf;
  const key = eaeu ? String(id).trim().padStart(2, '0') : String(id).trim();
  return Object.hasOwn(dictionary, key) ? dictionary[key] : 'Неизвестный код ' + key;
}
const active = new Set(['Действует', 'Продлён', 'Возобновлён']);
const inactive = new Set([
  'Приостановлен',
  'Прекращён',
  'Недействителен',
  'Архивный',
  'Истёк срок действия',
]);

export function assessRegistry(
  result: RegistryVerification,
  expected: RegistryExpected = {},
  today = checkedDay(result.checkedAtUtc),
): RegistryAssessment {
  const doc = result.document;
  const rows = compare(expected, result);
  const notes: string[] = [];
  let refusal = '';
  function status(
    area: string,
    dictionary: Record<string, string>,
    id: unknown,
    label?: string | null,
  ) {
    const code = clean(String(id ?? ''));
    const value = Object.hasOwn(dictionary, code) ? dictionary[code] : '';
    const reported = clean(label);
    if (inactive.has(value) || inactive.has(reported)) {
      refusal ||= area === 'в РФ' ? 'Действие в РФ не подтверждено' : 'Документ не действует';
      notes.push(
        'Статус ' + area + ' — ' + (inactive.has(value) ? value : reported).toLowerCase() + '.',
      );
    } else if (!value) {
      notes.push(
        'Статус ' +
          area +
          (code ? ' не распознан. Код ' + code + '.' : ' не подтверждён кодом реестра.'),
      );
    } else if (!active.has(value)) {
      notes.push(value + '. Уточните ограничения ' + area + '.');
    }
    if (value && reported && text(value) !== text(reported)) {
      notes.push(
        'Код и текст статуса ' + area + ' противоречат друг другу. Проверьте запись реестра.',
      );
    }
  }
  if (result.section === 'reaeu') {
    status('в ЕАЭС', union, doc.idStatusEAEU, result.statusLabel);
    status('в РФ', rf, doc.idStatusInRF, result.statusInRussiaLabel);
    // RegistryMonitoringService requires explicit confirmation (6) for use in Russia.
    if (doc.idStatusInRF === 3 || doc.idStatusInRF === 16)
      notes.push('Для документа ЕАЭС уточните действующий статус на территории РФ.');
  } else {
    status('в реестре РФ', rf, doc.idStatus, result.statusLabel);
  }

  const start = calendar(doc.regDate);
  const end = calendar(doc.endDate);
  const current = calendar(today);
  if (!clean(doc.numberDoc)) notes.push('Реестр не вернул номер документа.');
  if (!current) notes.push('Не удалось определить дату проверки.');
  if (!start)
    notes.push(
      clean(doc.regDate) ? 'Некорректная дата регистрации.' : 'Нет сведений о дате регистрации.',
    );
  if (!end)
    notes.push(
      clean(doc.endDate)
        ? 'Некорректная дата окончания действия.'
        : 'Срок действия не указан. Уточните его в реестре.',
    );
  if (start && end && start > end) {
    refusal = 'Даты документа противоречат друг другу';
    notes.push('Дата окончания действия раньше даты регистрации.');
  } else if (current && start && start > current) {
    refusal = 'Дата регистрации ещё не наступила';
    notes.push('Регистрация указана будущей датой.');
  } else if (current && end) {
    const remaining = (Date.parse(end) - Date.parse(current)) / day;
    if (remaining < 0) {
      refusal = 'Срок действия истёк';
      notes.push('Дата окончания действия уже прошла. Проверьте продление или замену документа.');
    } else if (remaining <= 30) {
      notes.push(
        remaining === 0
          ? 'Сегодня последний день действия документа.'
          : 'До окончания срока действия осталось ' + remaining + ' дн.',
      );
    }
  }
  const different = rows.some((row) => row.state === 'different');
  if (different) notes.push('Сверьте отличающиеся поля с оригиналом документа.');
  if (rows.some((row) => row.state === 'unknown'))
    notes.push('Для сравнения части реквизитов недостаточно сведений.');
  if (clean(expected.numberDoc) && rows[0].state === 'different')
    refusal = 'Реестр вернул другой номер документа';
  if (refusal) return { severity: 'error', title: refusal, notes, rows };
  if (notes.length)
    return {
      severity: 'warning',
      title: different ? 'Есть расхождения с реестром' : 'Требуется дополнительная проверка',
      notes,
      rows,
    };
  return { severity: 'success', title: 'Документ действует', notes, rows };
}
