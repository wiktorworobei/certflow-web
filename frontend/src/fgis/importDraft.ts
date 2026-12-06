import type { Declaration } from '../types';
import { parseDraftJson } from './draftContract.ts';
import { fieldError, fields, initialValues, isRecord } from './registryData.ts';

const limit = 10 * 1024 * 1024;

export type ImportedDraft = Awaited<ReturnType<typeof importDraft>>;

export async function importDraft(file: File, source: Declaration) {
  if (!file.size || file.size > limit) throw new Error('Выберите непустой файл JSON до 10 МБ.');
  const card = parseDraftJson(await file.text());
  const { applicant, manufacturer, product } = card;
  if (!isRecord(applicant) || !isRecord(manufacturer) || !isRecord(product))
    throw new Error('Проверьте структуру заявителя, изготовителя и продукции в файле.');
  const body = JSON.stringify(card, null, 2);
  if (new TextEncoder().encode(body).length > limit)
    throw new Error('Размер готового JSON черновика превышает 10 МБ.');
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
