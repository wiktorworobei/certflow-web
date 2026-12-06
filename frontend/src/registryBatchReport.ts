import type { RegistrySection } from './marketplaceApi';
import { registryStatusName } from './registryAssessment.ts';

export type BatchRow = {
  id: string;
  number: string;
  status: string;
  inRussia: string;
  registered: string;
  end: string;
  maker: string;
  product: string;
  reason: string;
  inn: string;
  matches: string;
  checked: string;
};
const byteLimit = 64 * 1024 * 1024;
const lineLimit = 2 * 1024 * 1024;
const value = (input: unknown) =>
  typeof input === 'string'
    ? input.trim()
    : typeof input === 'number' && Number.isSafeInteger(input)
      ? String(input)
      : '';
const record = (input: unknown): input is Record<string, unknown> =>
  !!input && typeof input === 'object' && !Array.isArray(input);

export function batchRow(source: unknown, section: RegistrySection, errors = false): BatchRow {
  if (!record(source)) throw new Error('Вместо записи получен неизвестный формат.');
  const obj = record(source.document) ? source.document : source;
  const union = section === 'reaeu';
  const id = union ? value(obj.objectId) || value(obj.id) : value(obj.id);
  const number = value(obj.numberDoc);
  const reason =
    value(source.reason) ||
    value(source.errorMessage) ||
    (errors ? value(source.message) || 'Ошибка без описания' : '');
  if (
    !id &&
    !number &&
    !value(source.reason) &&
    !value(source.errorMessage) &&
    !value(source.message)
  )
    throw new Error('Нет номера или ID документа.');
  const products = Array.isArray(obj.products) ? obj.products : [obj.products];
  const product = products
    .filter(record)
    .map((p) => value(p.productName))
    .filter(Boolean)
    .join(', ');
  return {
    id,
    number,
    reason,
    status: reason
      ? 'Ошибка проверки'
      : registryStatusName(union ? obj.idStatusEAEU : obj.idStatus, union),
    inRussia: union && !reason ? registryStatusName(obj.idStatusInRF) : '',
    registered: value(obj.regDate),
    end: value(obj.endDate),
    maker: value(obj.manufacturerName),
    product,
    inn: value(obj.applicantInn),
    matches: value(source.matchCount),
    checked: value(source.checkedAtUtc),
  };
}

// WebView can supply already-decoded bytes. Sniff the magic number across chunk boundaries.
// Hold only the report fields and one partial line; never inflate arbitrary files into a string.
export async function readBatchReport(
  response: Response,
  section: RegistrySection,
  errors: boolean,
  signal: AbortSignal,
) {
  if (!response.ok || !response.body) throw new Error('Пустой ответ сервера.');
  const raw = response.body.getReader();
  let size = 0;
  const next = async () => {
    signal.throwIfAborted();
    const chunk = await raw.read();
    if (!chunk.done && (size += chunk.value.length) > byteLimit)
      throw new Error('Размер архива больше 64 МБ.');
    return chunk;
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const first: number[] = [];
    const head: Uint8Array[] = [];
    while (first.length < 2) {
      const chunk = await next();
      if (chunk.done) break;
      head.push(chunk.value);
      for (const b of chunk.value.subarray(0, 2 - first.length)) first.push(b);
    }
    const bytes = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        if (head.length) {
          controller.enqueue(new Uint8Array(head.shift()!));
          return;
        }
        const chunk = await next();
        if (chunk.done) controller.close();
        else controller.enqueue(new Uint8Array(chunk.value));
      },
      cancel() {
        return raw.cancel().catch(() => {});
      },
    });
    const gzip = first[0] === 31 && first[1] === 139;
    reader = (gzip ? bytes.pipeThrough(new DecompressionStream('gzip')) : bytes).getReader();
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    const rows: BatchRow[] = [];
    let lineNo = 0,
      expanded = 0,
      carry = '';
    function line(text: string) {
      lineNo++;
      if (text.length > lineLimit) throw new Error('Слишком длинная строка ' + lineNo + '.');
      if (!text.trim()) return;
      if (rows.length >= 100000) throw new Error('В файле больше 100 000 строк.');
      try {
        rows.push(batchRow(JSON.parse(text), section, errors));
      } catch {
        throw new Error('Не удалось распознать строку ' + lineNo + ' в JSONL.');
      }
    }
    let lastPaint = 0;
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      if ((expanded += chunk.value.length) > byteLimit)
        throw new Error('Распакованный файл больше 64 МБ.');
      const lines = (carry + utf8.decode(chunk.value, { stream: true })).split('\n');
      carry = lines.pop()!;
      if (carry.length > lineLimit) throw new Error('Слишком длинная строка результата.');
      for (const part of lines) line(part);
      if (rows.length - lastPaint >= 1500) {
        lastPaint = rows.length;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    signal.throwIfAborted();
    line(carry + utf8.decode());
    return rows;
  } finally {
    await reader?.cancel().catch(() => {});
    await raw.cancel().catch(() => {});
  }
}

// External cell values must be treated as text even when Excel recognises formulas.
function cell(text: string) {
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ');
  const safe = /^[\s\uFEFF]*[=+@-]/u.test(clean) ? "'" + clean : clean;
  return '"' + safe.replace(/"/g, '""') + '"';
}
export function csvReport(rows: BatchRow[], section: RegistrySection, production: boolean) {
  const header = [
    'Реестр',
    'Контур',
    'Номер',
    'ID',
    'Статус',
    'Статус в РФ (ЕАЭС)',
    'Дата регистрации',
    'Действует по',
    'Изготовитель',
    'Продукция',
    'ИНН заявителя',
    'Ошибка или примечание',
    'Совпадений',
    'Время проверки (UTC)',
  ];
  const lines = [header.map(cell).join(';')];
  for (const r of rows)
    lines.push(
      [
        section.toUpperCase(),
        production ? 'Рабочий' : 'Тестовый',
        r.number,
        r.id,
        r.status,
        r.inRussia,
        r.registered,
        r.end,
        r.maker,
        r.product,
        r.inn,
        r.reason,
        r.matches,
        r.checked,
      ]
        .map(cell)
        .join(';'),
    );
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
