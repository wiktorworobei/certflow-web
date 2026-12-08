import type { Declaration, SaveDeclaration } from '../types';
import { normalizeDraft } from './draftContract.ts';
import {
  fieldError,
  fields,
  formBody,
  fromProject,
  initialValues,
  type Card,
  type Values,
} from './registryData.ts';

// The project stores only additional inputs and explicit overrides. The transport
// object is always rebuilt from the Draft schema, never merged with workspace data.
const partyExtras = [
  'idLegalSubjectType',
  'surname',
  'firstName',
  'patronymic',
  'snils',
  'ogrnAssignDate',
  'addlRegInfo',
  'country',
  'website',
];
export const draftSections: Record<string, string[]> = {
  applicant: ['applicant.idApplicantType', ...partyExtras.map((key) => 'applicant.' + key)],
  manufacturer: partyExtras.map((key) => 'manufacturer.' + key),
  product: ['product.marking', 'product.usageCondition', 'product.usageScope'],
  regulations: [
    'idDeclType',
    'idTechnicalReglaments',
    'idGroups',
    'idDeclScheme',
    'idObjectDeclType',
  ],
  evidence: ['idStatusTestingLabs'],
  dates: ['surname', 'firstName', 'patronymic', 'snils'],
};
const extraNames = Object.values(draftSections).flat();
export const draftKey = (name: string) => name.replaceAll('.', '_');

export function replacePartyFields(
  existing: Values = {},
  side: 'applicant' | 'manufacturer',
  source: Values = {},
  sourceSide = side,
) {
  const next = { ...existing };
  const names =
    side === 'applicant'
      ? [...draftSections.applicant, ...draftSections.dates]
      : draftSections.manufacturer;
  for (const name of names) {
    const key = draftKey(name);
    delete next[key];
    const value = source[draftKey(name.replace(side + '.', sourceSide + '.'))];
    if (typeof value === 'string') next[key] = value;
  }
  return next;
}

export function draftCodeHints(source: SaveDeclaration): Values {
  return {
    idDeclType: source.kind,
    idDeclScheme: source.scheme,
    idObjectDeclType: { Serial: 'Серийный выпуск', Batch: 'Партия', Single: 'Единичное изделие' }[
      source.product.productionType
    ],
    idTechnicalReglaments: source.regulations.join(', '),
    idGroups: source.workspace?.productGroups?.map((group) => group.name).join(', ') ?? '',
    'applicant.country': source.applicant.country,
    'manufacturer.country': source.manufacturer.country,
  };
}

export function projectDraftValues(
  document: SaveDeclaration,
  saved = document.workspace?.fgisFields,
): Values {
  const values = fromProject(document, initialValues(null));
  for (const name of extraNames) {
    const value = saved?.[draftKey(name)];
    if (typeof value === 'string') values[name] = value;
  }
  return values;
}

export function projectDraftBody(document: SaveDeclaration, values: Values = {}): Card {
  // An explicit empty input clears the original value. Only fields from the SRD form
  // are serialized, so local IDs, old registration data and file references stay local.
  const filled: Values = { ...projectDraftValues(document), ...values, declRegDate: '' };
  for (const field of fields) {
    const issue = fieldError(field, filled[field.name]);
    if (issue) throw new Error(field.label + ' — ' + issue);
  }
  const body = formBody(null, filled);
  const saved = document.workspace?.fgisFields;
  body.noSanction = saved?.noSanction === 'true';
  body.showInOpenPart = saved?.showInOpenPart !== 'false';
  const same =
    !!filled['applicant.fullName'] &&
    ['fullName', 'inn', 'ogrn', 'addresses', 'country'].every(
      (key) => filled['applicant.' + key].trim() === filled['manufacturer.' + key].trim(),
    ) &&
    (!!filled['applicant.inn'] || !!filled['applicant.ogrn'] || saved?.manufIsApplicant === 'true');
  body.manufIsApplicant = same;
  for (const key of ['applicant', 'manufacturer']) (body[key] as Card).manufIsApplicant = same;
  return normalizeDraft(body);
}

/** Sections with local data but no confirmed writable structure in the draft example. */
export function projectDraftOmissions(
  document: SaveDeclaration & Partial<Pick<Declaration, 'attachments'>>,
): string[] {
  const { product, evidence, workspace } = document;
  const omitted: string[] = [];
  if (product.tnVed || product.okpd2 || product.gtin) omitted.push('Коды ТН ВЭД, ОКПД2 и GTIN');
  if (product.batchDetails) omitted.push('Дополнительные сведения о партии');
  if (workspace?.manufacturerSites?.length) omitted.push('Производственные площадки и филиалы');
  const address = workspace?.manufacturerAddressIdentifier;
  if (address?.latitude || address?.longitude) omitted.push('Координаты изготовителя');
  if (document.reports?.length || evidence?.directions?.length)
    omitted.push('Лаборатории, отбор образцов и протоколы испытаний');
  if (evidence?.directions?.some((direction) => direction.customsDocuments?.length))
    omitted.push('Таможенные документы');
  if (evidence?.standards || evidence?.legalBasis)
    omitted.push('Стандарты и нормативное основание');
  if (
    evidence?.documents?.length ||
    product.shippingDocuments?.length ||
    workspace?.authorizedRepresentativeAgreementNumber
  )
    omitted.push('Договоры и подтверждающие документы');
  if (document.attachments?.length || workspace?.files?.length) omitted.push('Файлы и скан-копии');
  if (document.additionalInfo) omitted.push('Дополнительная информация о декларации');
  return omitted;
}
