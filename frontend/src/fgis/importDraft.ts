import type { Declaration } from '../types';
import template from './draft.json';
import { fieldError, fields, initialValues, isRecord } from './registryData';

const limit = 10 * 1024 * 1024;
const privateKey =
  /^(?:__proto__|constructor|prototype|(?:session|set)?cookie|authorization|password|bearer|secret|apikey|privatekey|(?:access|refresh|fgis|id)?token)$/i;

// JSON.parse accepts repeated keys. Detect those in the original text so the
// reviewed object and the request body cannot be interpreted differently.
function parse(text: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Не удалось прочитать JSON. Проверьте формат файла.');
  }
  const stack: Set<string>[] = [];
  const tokens = /["{}\[\]]/g;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    if (match[0] === '{' || match[0] === '[') {
      if (stack.length >= 48) throw new Error('Слишком много уровней вложенности JSON.');
      stack.push(new Set());
    } else if (match[0] !== '"') stack.pop();
    else {
      let end = tokens.lastIndex;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      tokens.lastIndex = ++end;
      while (/\s/.test(text[end] ?? '')) end++;
      const part: string = JSON.parse(text.slice(match.index, tokens.lastIndex));
      if (text[end] !== ':') {
        if (/^\s*(?:Authorization:\s*)?Bearer\s+\S+/i.test(part))
          throw new Error('Удалите токен из файла перед загрузкой.');
        continue;
      }
      const keys = stack[stack.length - 1];
      if (keys.has(part)) throw new Error('В JSON есть повторяющиеся поля.');
      if (privateKey.test(part.replace(/[-_ ]/g, '')) || part === '__proto__')
        throw new Error('Файл содержит служебные поля или данные доступа.');
      keys.add(part);
    }
  }
  return value;
}

export type ImportedDraft = Awaited<ReturnType<typeof importDraft>>;

export async function importDraft(file: File, source: Declaration) {
  if (!file.size || file.size > limit) throw new Error('Выберите непустой файл JSON до 10 МБ.');
  const body = (await file.text()).replace(/^\uFEFF/, '');
  const card = parse(body);
  if (!isRecord(card) || Object.keys(card).some((name) => !Object.hasOwn(template, name)))
    throw new Error('Выберите один черновик, выгруженный кнопкой «Сохранить JSON» в ЗNAK.');
  if (
    card.idDeclaration != null ||
    card.idStatus != null ||
    card.number != null ||
    card.tempNumber != null ||
    card.publishDate != null ||
    card.declRegDate != null ||
    card.assignRegNumber !== false ||
    card.awaitForApprove !== false ||
    card.awaitOperatorCheck !== false ||
    !isRecord(card.declStage) ||
    card.declStage.idStage !== 0 ||
    (card.statusChanges != null &&
      (!Array.isArray(card.statusChanges) || card.statusChanges.length))
  )
    throw new Error('Нужен новый черновик без ID, номера и признаков регистрации.');
  const { applicant, manufacturer, product } = card;
  if (!isRecord(applicant) || !isRecord(manufacturer) || !isRecord(product))
    throw new Error('Проверьте структуру заявителя, изготовителя и продукции в файле.');
  for (const party of [applicant, manufacturer]) {
    for (const name of ['contacts', 'addresses']) {
      const values = party[name];
      if (values != null && (!Array.isArray(values) || !values.every(isRecord)))
        throw new Error('Проверьте структуру адресов и контактов.');
    }
  }
  const values = initialValues(card);
  for (const field of fields) {
    const issue = fieldError(field, values[field.name]);
    if (issue) throw new Error(field.label + ' — ' + issue);
  }
  const differences: string[] = [];
  const normalize = (v: unknown) =>
    String(v ?? '')
      .trim()
      .toLocaleLowerCase('ru-RU');
  function compare(label: string, a: unknown, b: unknown) {
    if (normalize(a) !== normalize(b)) differences.push(label);
  }
  const reference = file.name.match(/^(.+)-fgis-draft(?: \(\d+\))?\.json$/i)?.[1];
  if (reference) compare('номер проекта в имени файла', reference, source.reference);
  compare('заявитель', applicant.fullName, source.applicant.name);
  compare('ИНН заявителя', applicant.inn, source.applicant.inn);
  compare('изготовитель', manufacturer.fullName, source.manufacturer.name);
  compare('ИНН изготовителя', manufacturer.inn, source.manufacturer.inn);
  compare('продукция', product.fullName, source.product.name);
  return {
    name: file.name,
    body,
    differences,
    applicant: String(applicant.fullName ?? ''),
    inn: String(applicant.inn ?? ''),
    manufacturer: String(manufacturer.fullName ?? ''),
    product: String(product.fullName ?? ''),
  };
}
