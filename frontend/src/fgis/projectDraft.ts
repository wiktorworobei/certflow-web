import type { Declaration, SaveDeclaration } from '../types';
import { formBody, fromProject, initialValues, type Card, type Values } from './registryData';

export function projectDraftValues(document: SaveDeclaration): Values {
  return fromProject(document, initialValues(null));
}

export function projectDraftBody(document: SaveDeclaration, values: Values = {}): Card {
  // An explicit empty input clears the original value. Only fields from the SRD form
  // are serialized, so local IDs, old registration data and file references stay local.
  return formBody(null, { ...projectDraftValues(document), ...values });
}

/** Sections with local data but no confirmed writable structure in the draft example. */
export function projectDraftOmissions(document: Declaration): string[] {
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
