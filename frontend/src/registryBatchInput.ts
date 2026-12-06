import { unzipSync } from 'fflate';
import type { RegistryQuery, RegistrySection } from './marketplaceApi';
import { normalizeRegistryNumber } from './registryAssessment.ts';

export const registryBatchLimit = 100_000;
export const registryFileLimit = 10 * 1024 * 1024;
export interface RegistryBatch {
  items: RegistryQuery[];
  documentIds: (number | string)[];
  errors: { line: number; message: string }[];
  duplicates: number;
  total: number;
}

type Column = 'number' | 'date' | 'inn' | 'id';
const headers: Record<Column, RegExp> = {
  number:
    /^(?:номер|№)(?:документа|декларации|сертификата|документавреестре|дс|сс)?$|^(?:регистрационныйномер(?:документа)?|регномер|numberdoc|documentnumber|номердокументавреестре)$/,
  date: /^(?:дата(?:регистрации(?:документа)?)?|regdate|registrationdate)$/,
  inn: /^(?:инн(?:заявителя)?|applicantinn|inn)$/,
  id: /^(?:id(?:документа|документавреестре|записи)?|идентификатор(?:документа)?|documentid|objectid)$/,
};

function detectHeader(cells: string[]) {
  const columns = cells.map((value) => {
    const key = value.toLowerCase().replace(/[\s_.-]|\(необязательно\)/g, '');
    return (Object.keys(headers) as Column[]).find((name) => headers[name].test(key));
  });
  return columns.some(Boolean) ? columns : undefined;
}

// Reject broken quotes and extra columns rather than silently shifting dates or IDs.
function splitRow(line: string) {
  const cells: string[] = [];
  let cell = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === '\t' || char === ';' || char === '|' || char === ',') {
      cells.push(cell.trim());
      if (cells.length > 10) return;
      cell = '';
      closed = false;
    } else if (closed) {
      if (char.trim()) return;
    } else if (char === '"' && !cell.trim()) quoted = true;
    else cell += char;
  }
  if (quoted) return;
  cells.push(cell.trim());
  while (cells.length > 1 && !cells.at(-1)) cells.pop();
  return cells;
}

const dayMs = 86_400_000;
function parseDate(source: string, excel1904 = false) {
  // SpreadsheetML can store a date as an ISO timestamp. Registration is a
  // calendar field, so never shift it according to the importing PC's zone.
  if (
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(
      source,
    )
  )
    source = source.slice(0, 10);
  const local = /^(\d{1,2})[.](\d{1,2})[.](\d{4})$/.exec(source);
  if (local) source = local[3] + '-' + local[2].padStart(2, '0') + '-' + local[1].padStart(2, '0');
  else if (/^\d{5,7}(?:\.0+)?$/.test(source)) {
    const serial = Number(source);
    const value = new Date(Date.UTC(1899, 11, 30) + (serial + (excel1904 ? 1462 : 0)) * dayMs);
    source = value.toISOString().slice(0, 10);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source) || source.startsWith('0000')) return;
  const ms = Date.parse(source);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(source) ? source : undefined;
}

function registryId(value: string, section: RegistrySection) {
  if (section !== 'reaeu') {
    const n = Number(value);
    return /^\d+$/.test(value) && n > 0 && Number.isSafeInteger(n) ? n : undefined;
  }
  if (/^[a-f\d]{24}$/i.test(value)) return value.toLowerCase();
  const id = value.replace(/^\{(.*)\}$|^\((.*)\)$/, '$1$2').toLowerCase();
  if (!/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/.test(id)) return;
  const compact = id.replace(/-/g, '');
  if (/^0+$/.test(compact)) return;
  return compact.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export function parseRegistryBatch(
  text: string,
  section: RegistrySection,
  kind: string,
): RegistryBatch {
  const result: RegistryBatch = { items: [], documentIds: [], errors: [], duplicates: 0, total: 0 };
  const seen = new Set<string | number>();
  const ids = kind === 'check-status';
  const error = (line: number, message: string) => result.errors.push({ line, message });
  if (text.length > 2 * registryFileLimit) {
    error(1, 'Список слишком большой. Разделите его на части.');
    return result;
  }
  let columns: Column[] | undefined;
  let first = true;
  let line = 0;
  // Process one physical line per record, including blank lines in error locations.
  for (const [raw] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    line++;
    const row = raw.replace(/[\r\n]+$/, '');
    if (!row.trim()) continue;
    const cells = row.length <= 4096 ? splitRow(row) : undefined;
    if (first && cells) {
      const detected = detectHeader(cells);
      if (detected) {
        const invalid =
          detected.some((x) => !x) ||
          new Set(detected).size !== detected.length ||
          (ids
            ? detected.length !== 1 || detected[0] !== 'id'
            : !detected.includes('number') || detected.includes('id'));
        if (invalid) {
          error(
            line,
            ids
              ? 'Оставьте один столбец ID документа.'
              : 'Проверьте заголовки столбцов. Нужен номер документа, дополнительно можно указать дату регистрации и ИНН.',
          );
          return result;
        }
        columns = detected as Column[];
        first = false;
        continue;
      }
    }
    first = false;
    result.total++;
    if (result.total > registryBatchLimit) {
      error(line, 'В одном пакете допускается до 100 000 записей. Разделите список на части.');
      break;
    }
    if (!cells || cells.length > (columns?.length ?? (ids ? 1 : 3))) {
      error(
        line,
        ids
          ? 'Укажите по одному ID в строке.'
          : 'Проверьте кавычки и количество столбцов. Формат «номер | дата | ИНН».',
      );
      continue;
    }
    if (ids) {
      const id = registryId(cells[0], section);
      if (id == null)
        error(
          line,
          section === 'reaeu'
            ? 'Укажите непустой UUID или ID ЕАЭС из 24 шестнадцатеричных символов.'
            : 'Укажите положительный целочисленный ID РФ без округления.',
        );
      else if (seen.has(id)) result.duplicates++;
      else {
        seen.add(id);
        result.documentIds.push(id);
      }
      continue;
    }
    const value = (column: Column, index: number) =>
      cells[columns ? columns.indexOf(column) : index] ?? '';
    const numberDoc = value('number', 0),
      date = value('date', 1),
      inn = value('inn', 2);
    if (!numberDoc || numberDoc.length > 500 || /[\p{Cc}\uFFFD]/u.test(numberDoc)) {
      error(line, 'Укажите номер документа длиной до 500 символов.');
      continue;
    }
    if (/^[=+@]|^-?[0-9]+(?:\.\d+)?[Ee][+-]?\d+$/.test(numberDoc)) {
      error(line, 'Сохраните номер документа как текст без формул и округления.');
      continue;
    }
    const regDate = date ? parseDate(date) : undefined;
    if (date && !regDate) {
      error(line, 'Укажите дату регистрации в формате ДД.ММ.ГГГГ или ГГГГ-ММ-ДД.');
      continue;
    }
    if (inn && (section === 'reaeu' || !/^(?:\d{10}|\d{12})$/.test(inn))) {
      error(
        line,
        section === 'reaeu'
          ? 'Для реестра ЕАЭС уберите ИНН.'
          : 'ИНН заявителя должен содержать 10 или 12 цифр.',
      );
      continue;
    }
    const key = JSON.stringify([normalizeRegistryNumber(numberDoc), regDate, inn]);
    if (seen.has(key)) result.duplicates++;
    else {
      seen.add(key);
      result.items.push({
        numberDoc,
        ...(regDate && { regDate }),
        ...(inn && { applicantInn: inn }),
      });
    }
  }
  return result;
}

class ImportError extends Error {}
const utf8 = new TextDecoder('utf-8', { fatal: true });

function xml(bytes: Uint8Array) {
  const source = utf8.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source))
    throw new ImportError('Файл Excel содержит неподдерживаемое объявление XML.');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.getElementsByTagNameNS('*', 'parsererror').length)
    throw new ImportError('Повреждена структура файла XLSX.');
  return doc;
}
function nodes(node: Document | Element, name: string) {
  return node.getElementsByTagNameNS('*', name);
}
function richText(node: Element) {
  return Array.from(nodes(node, 't'), (part) => part.textContent || '').join('');
}

function extractSheet(bytes: Uint8Array) {
  let expanded = 0,
    entries = 0;
  const wanted = new Set<string>();
  const files = unzipSync(bytes, {
    filter(entry) {
      expanded += Math.max(entry.originalSize, entry.size);
      if (
        !Number.isSafeInteger(expanded) ||
        entry.originalSize < 0 ||
        entry.size < 0 ||
        ++entries > 2048 ||
        expanded > 48 * 1024 * 1024 ||
        entry.originalSize > 24 * 1024 * 1024
      )
        throw new ImportError(
          'Распакованный файл XLSX слишком большой. Разделите таблицу или сохраните её в CSV.',
        );
      if (
        !/^xl\/(?:worksheets\/[\w.-]+\.xml|sharedStrings\.xml|styles\.xml|workbook\.xml|_rels\/workbook\.xml\.rels)$/.test(
          entry.name,
        )
      )
        return false;
      if (wanted.has(entry.name))
        throw new ImportError('В файле Excel повторяются служебные разделы.');
      wanted.add(entry.name);
      return true;
    },
  });
  const book = xml(files['xl/workbook.xml']);
  const rels = xml(files['xl/_rels/workbook.xml.rels']);
  const first = nodes(book, 'sheet')[0];
  const id =
    first?.getAttribute('r:id') ??
    (first && Array.from(first.attributes).find((a) => a.localName === 'id')?.value);
  const rel = Array.from(nodes(rels, 'Relationship')).find(
    (el) => id && el.getAttribute('Id') === id,
  );
  const target = rel?.getAttribute('Target');
  const path = target?.startsWith('/') ? target.slice(1) : 'xl/' + target?.replace(/^\.\//, '');
  if (
    !target ||
    rel?.getAttribute('TargetMode') === 'External' ||
    !path.startsWith('xl/worksheets/') ||
    !files[path]
  )
    throw new ImportError('Первый лист Excel не найден. Проверьте файл XLSX.');
  if (first.getAttribute('state') && first.getAttribute('state') !== 'visible')
    throw new ImportError('Первый лист скрыт. Переместите нужный лист на первое место.');
  const date1904 = /^(1|true)$/i.test(nodes(book, 'workbookPr')[0]?.getAttribute('date1904') || '');
  const shared = files['xl/sharedStrings.xml']
    ? Array.from(nodes(xml(files['xl/sharedStrings.xml']), 'si'), richText)
    : [];
  // Reconstruct INNs and document numbers displayed with explicit leading zeroes.
  const widths: number[] = [];
  if (files['xl/styles.xml']) {
    const styles = xml(files['xl/styles.xml']);
    const formats = new Map<string, number>();
    for (const item of nodes(styles, 'numFmt')) {
      const pattern = item.getAttribute('formatCode')?.split(';')[0] || '';
      if (/^0{2,500}$/.test(pattern))
        formats.set(item.getAttribute('numFmtId') || '', pattern.length);
    }
    const xfs = nodes(styles, 'cellXfs')[0];
    if (xfs)
      for (const xf of nodes(xfs, 'xf'))
        widths.push(formats.get(xf.getAttribute('numFmtId') || '') || 0);
  }
  const rows = nodes(xml(files[path]), 'row');
  if (rows.length > registryBatchLimit + 1)
    throw new ImportError('На первом листе больше 100 000 строк с данными.');
  const out: string[] = [];
  let dateIndex = 1,
    firstLine = true,
    weight = 0,
    lastRow = 0;
  for (const row of rows) {
    const line = Number(row.getAttribute('r') ?? lastRow + 1);
    if (!Number.isInteger(line) || line <= lastRow || line > 1_048_576)
      throw new ImportError('Некорректная нумерация строк в Excel.');
    lastRow = line;
    const cells: string[] = [];
    for (const cell of nodes(row, 'c')) {
      const ref = cell.getAttribute('r');
      const match = ref ? /^([A-Z]+)\d+$/.exec(ref) : null;
      const index = ref
        ? match && match[1].length === 1
          ? match[1].charCodeAt(0) - 65
          : -1
        : cells.length;
      const type = cell.getAttribute('t') || 'n';
      if (nodes(cell, 'f').length || type === 'e')
        throw new ImportError(
          'Строка ' + line + '. Замените формулы и ошибки Excel текстовыми значениями.',
        );
      const raw = nodes(cell, 'v')[0]?.textContent || '';
      let value = type === 'inlineStr' ? richText(cell) : raw;
      if (type === 's') {
        if (!/^\d+$/.test(raw) || shared[Number(raw)] === undefined)
          throw new ImportError('Строка ' + line + '. Повреждён текст ячейки Excel.');
        value = shared[Number(raw)];
      }
      if (!value.trim()) continue;
      if (type === 'b')
        throw new ImportError(
          'Строка ' + line + '. Замените логическое значение реквизитом документа.',
        );
      if (index < 0 || index > 2 || cells[index] != null)
        throw new ImportError(
          'Строка ' + line + '. Оставьте только столбцы A–C с реквизитами документа.',
        );
      if (type === 'n') {
        // A nonzero fraction is the time of day and is meaningful only in
        // the known registration date column. Never round a numeric ID.
        if (index === dateIndex && /^\d{5,7}\.\d+$/.test(value)) value = value.split('.')[0];
        if (/^\d+\.0+$/.test(value)) value = value.split('.')[0];
        if (!/^\d{1,15}$/.test(value))
          throw new ImportError(
            'Строка ' +
              line +
              '. Сохраните номера и коды как текст, чтобы исключить округление Excel.',
          );
        const width = widths[Number(cell.getAttribute('s') || 0)];
        if (width) value = value.padStart(width, '0');
      }
      if (/[\r\n]/.test(value) || value.length > 2000)
        throw new ImportError(
          'Строка ' + line + '. Уберите переносы строк или длинный текст из ячеек.',
        );
      cells[index] = value.trim();
    }
    if (!cells.length) continue;
    const values = Array.from(cells, (x) => x || '');
    const header = firstLine && detectHeader(values);
    firstLine = false;
    if (header) dateIndex = header.indexOf('date');
    else if (values[dateIndex])
      values[dateIndex] = parseDate(values[dateIndex], date1904) || values[dateIndex];
    const text = values
      .map((v) => (/["|,;\t]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v))
      .join(' | ');
    weight += text.length + 1;
    if (weight > 2 * registryFileLimit)
      throw new ImportError('В таблице слишком много данных. Разделите файл на части.');
    out.push(text);
  }
  return out.join('\n');
}

export async function readRegistryFile(file: File): Promise<string> {
  if (!/\.(xlsx|csv|txt)$/i.test(file.name))
    throw new Error('Выберите файл XLSX, CSV или TXT. Для XLS сохраните копию в формате XLSX.');
  if (file.size > registryFileLimit)
    throw new Error('Размер файла превышает 10 МБ. Разделите список на части.');
  if (!file.size) throw new Error('Файл пуст.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (/\.xlsx$/i.test(file.name)) {
    try {
      text = extractSheet(bytes);
    } catch (e) {
      if (e instanceof ImportError) throw e;
      throw new Error(
        'Не удалось прочитать XLSX. Проверьте формат и снимите защиту файла паролем.',
      );
    }
  } else {
    if (bytes.includes(0) || (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3))
      throw new Error('Для CSV и TXT используйте текст в UTF-8 или Windows-1251.');
    try {
      text = utf8.decode(bytes);
    } catch {
      text = new TextDecoder('windows-1251').decode(bytes);
    }
  }
  if (!text.trim()) throw new Error('В списке нет данных.');
  return text;
}
