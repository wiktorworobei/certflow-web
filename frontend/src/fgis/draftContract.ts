import template from './draft.json' with { type: 'json' };
import { formBody, initialValues, isRecord, type Card } from './registryData.ts';

const privateKey =
  /^(?:prototype|constructor|(?:session|set)?cookie|authorization|password|bearer|secret|apikey|privatekey|(?:access|refresh|x?fgis|id)?token)$/i;
const fixedNull = new Set([
  'idDeclaration',
  'idStatus',
  'number',
  'tempNumber',
  'declRegDate',
  'publishDate',
  'draftCreationDate',
]);
const fixedFalse = new Set(['assignRegNumber', 'awaitForApprove', 'awaitOperatorCheck']);
const dates = new Set([
  'regDate',
  'ogrnAssignDate',
  'declEndDate',
  'applicationSubmissionDate',
  'submissionDate',
  'responsibleDocDate',
]);

function fail(path: string): never {
  throw new Error('Проверьте поле «' + path + '» в JSON черновика ФГИС.');
}

function checkJson(value: unknown, depth = 0): void {
  if (typeof value === 'string') {
    if (/^\s*(?:Authorization:\s*)?Bearer\s+\S+/i.test(value))
      throw new Error('Удалите токен из файла перед загрузкой.');
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value))
  )
    return;
  if (typeof value !== 'object') throw new Error('Недопустимое значение в JSON черновика.');
  if (depth >= 48) throw new Error('Слишком много уровней вложенности JSON.');
  if (Array.isArray(value)) {
    for (const item of value) checkJson(item, depth + 1);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === '__proto__' || privateKey.test(key.replace(/[-_ ]/g, '')))
      throw new Error('Файл содержит служебные поля или данные доступа.');
    checkJson(item, depth + 1);
  }
}

// Inspect the original keys as JSON.parse silently accepts duplicates, including
// escaped spellings of the same key. Skip the contents of string values.
export function parseDraftJson(text: string): Card {
  const json = text.replace(/^\uFEFF/, '');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('Не удалось прочитать JSON. Проверьте формат файла.');
  }
  const stack: Set<string>[] = [];
  const tokens = /["{}\[\]]/g;
  for (let match = tokens.exec(json); match; match = tokens.exec(json)) {
    if (match[0] === '{' || match[0] === '[') {
      if (stack.length >= 48) throw new Error('Слишком много уровней вложенности JSON.');
      stack.push(new Set());
    } else if (match[0] !== '"') stack.pop();
    else {
      let end = tokens.lastIndex;
      while (json[end] !== '"') end += json[end] === '\\' ? 2 : 1;
      tokens.lastIndex = ++end;
      while (/\s/.test(json[end] ?? '')) end++;
      if (json[end] !== ':') continue;
      const key: string = JSON.parse(json.slice(match.index, tokens.lastIndex));
      const keys = stack[stack.length - 1];
      if (keys.has(key)) throw new Error('В JSON есть повторяющиеся поля.');
      keys.add(key);
    }
  }
  return normalizeDraft(value);
}

const positiveId = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function day(value: unknown, path: string, fallback: unknown) {
  if (value == null || value === '') return fallback;
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    fail(path);
  const date = value.slice(0, 10);
  if (new Date(date).toISOString().slice(0, 10) !== date) fail(path);
  return value.length === 10 ? value + 'T00:00:00.000Z' : value;
}

function object(input: unknown, output: Card, prefix = ''): Card {
  if (!isRecord(input)) fail(prefix.slice(0, -1));
  for (const [key, value] of Object.entries(input)) {
    const path = prefix + key;
    if (!Object.hasOwn(output, key))
      throw new Error('Неизвестное поле черновика «' + path + '». Проверьте формат файла.');
    const empty = output[key];
    if (fixedNull.has(path) || fixedFalse.has(path) || path === 'declStage.idStage') {
      if (value !== empty && !(fixedNull.has(path) && path.endsWith('Date') && value === ''))
        fail(path);
    } else if (path === 'statusChanges') {
      if (!Array.isArray(value) || value.length) fail(path);
    } else if (key === 'addresses') {
      if (!Array.isArray(value)) fail(path);
      output[key] = value.map((row, i) =>
        object(
          row,
          {
            ...template.applicant.addresses[0],
            idCodeOksm: null,
            fullAddress: null,
          },
          path + '[' + i + '].',
        ),
      );
    } else if (key === 'contacts' || key === 'responsibleContacts') {
      if (value === null && empty === null) continue;
      if (!Array.isArray(value)) fail(path);
      output[key] = value.map((row, i) => {
        const contact = object(
          row,
          { idContact: null, idContactType: null, value: null },
          path + '[' + i + '].',
        );
        if (!positiveId(contact.idContactType)) fail(path + '[' + i + '].idContactType');
        return contact;
      });
    } else if (path === 'documents.commonDocuments') {
      if (!isRecord(value)) fail(path);
      output[key] = structuredClone(value);
    } else if (prefix === 'documents.' || key === 'attorney' || key === 'certificationAuthority') {
      if (value !== null && !isRecord(value) && !Array.isArray(value)) fail(path);
      output[key] = structuredClone(value);
    } else if (Array.isArray(empty)) {
      if (!Array.isArray(value) || (/^id[A-Z]/.test(key) && !value.every(positiveId))) fail(path);
      // The Draft sample contains no entry schema for labs, protocols, sites,
      // scans and similar collections. Keep the supplied JSON intact.
      output[key] = structuredClone(value);
    } else if (isRecord(empty)) {
      object(value, empty, path + '.');
    } else if (typeof empty === 'boolean') {
      if (typeof value !== 'boolean') fail(path);
      output[key] = value;
    } else if (key === 'idCodeOksm') {
      const code = typeof value === 'string' && /^\d{3}$/.test(value) ? Number(value) : value;
      if (code !== null && (!positiveId(code) || Number(code) > 999)) fail(path);
      output[key] = code;
    } else if (/^id[A-Z]/.test(key) && key !== 'idMrpa') {
      if (value !== null && !positiveId(value)) fail(path);
      output[key] = value;
    } else if (dates.has(key)) {
      output[key] = day(value, path, empty);
    } else if (key === 'editApp' || key === 'glonass') {
      output[key] = structuredClone(value);
    } else {
      if (value !== null && typeof value !== 'string') fail(path);
      output[key] = value ?? empty;
    }
  }
  return output;
}

/** Complete missing fields from the blank form, never from the sample declaration. */
export function normalizeDraft(input: unknown): Card {
  if (!isRecord(input) || !Object.keys(input).length || 'items' in input)
    throw new Error('Здесь нужен JSON одного черновика ФГИС.');
  checkJson(input);
  return object(input, formBody(null, initialValues(null)));
}
