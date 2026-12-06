import type { RegistrySection, RegistryVerification } from './marketplaceApi';

export const registrySections = [
  ['rds', 'Декларации РФ'],
  ['rss', 'Сертификаты РФ'],
  ['reaeu', 'Документы ЕАЭС'],
] as const;
export const publicRegistry = {
  rds: 'https://pub.fsa.gov.ru/rds/declaration',
  rss: 'https://pub.fsa.gov.ru/rss/certificate',
  reaeu: 'https://tech.eaeunion.org/tech/registers/35-1/ru/registryList/conformityDocs',
};

export function registryCard(section: RegistrySection, id: unknown) {
  if (typeof id !== 'string' && (typeof id !== 'number' || !Number.isSafeInteger(id))) return;
  const raw = String(id).trim();
  if (section === 'reaeu' ? !/^[a-f\d]{24}$/i.test(raw) : !/^[1-9]\d{0,18}$/.test(raw)) return;
  return publicRegistry[section] + '/view/' + raw;
}

export function officialCard(result: RegistryVerification) {
  const { section, document: doc, registryUrl } = result;
  const id = section === 'reaeu' ? doc.objectId : doc.id;
  const link = registryCard(section, id);
  if (link) return link;
  const fromLink = registryCard(section, registryUrl?.split('/').pop());
  return fromLink && registryUrl === fromLink ? fromLink : undefined;
}

export function lookupError(error: unknown, section: RegistrySection, project = false) {
  const { status, data } = (error || {}) as {
    status?: number | string;
    data?: { upstreamStatusCode?: number };
  };
  const upstream = data?.upstreamStatusCode;
  const refine = section === 'reaeu' ? 'дату регистрации' : 'дату регистрации и ИНН заявителя';
  switch (upstream || status) {
    case 400:
    case 422:
      return 'Проверьте формат номера, ' + refine + '.';
    case 401:
      return upstream
        ? 'Реестр не принял ключ компании. Обратитесь к администратору.'
        : 'Войдите в ЗNAK заново.';
    case 403:
      return upstream
        ? 'Ключ компании не даёт доступа к этому реестру.'
        : 'Нет доступа к проверке. Обратитесь к администратору компании.';
    case 404:
      return project && !upstream
        ? 'Не удалось найти карточку. Обновите декларацию и проверьте доступ к реестру.'
        : 'Документ не найден. Проверьте выбранный реестр, номер, ' +
            refine +
            '. Отсутствие записи не подтверждает недействительность документа.';
    case 409:
      return project && !upstream
        ? 'Декларация изменилась. Обновите карточку перед проверкой.'
        : 'Найдено несколько записей. Уточните ' + refine + '.';
    case 429:
      return 'Превышен лимит запросов. Повторите проверку позже.';
    case 503:
      return 'Проверка недоступна. Проверьте подключение реестров компании или повторите запрос позже.';
    case 504:
    case 'TIMEOUT_ERROR':
      return 'Время ожидания ответа истекло. Статус документа не подтверждён.';
    default:
      return 'Не удалось получить ответ реестра. Статус документа не подтверждён. Повторите проверку позже.';
  }
}

const optionalString = (v: unknown) => v == null || typeof v === 'string';
const strings = (v: unknown) =>
  v == null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
export function validRegistryResponse(value: RegistryVerification, section: RegistrySection) {
  const doc = value?.document;
  return (
    value?.section === section &&
    !!doc &&
    typeof doc === 'object' &&
    !Array.isArray(doc) &&
    typeof value.checkedAtUtc === 'string' &&
    Number.isFinite(Date.parse(value.checkedAtUtc)) &&
    [
      value.statusLabel,
      value.statusInRussiaLabel,
      value.registryUrl,
      doc.manufacturerName,
      doc.manufacturerAddress,
      doc.regDate,
      doc.endDate,
      doc.updated,
      doc.numberDoc,
      doc.objectId,
      doc.idDocTypeEAEU,
    ].every(optionalString) &&
    [
      doc.id,
      doc.idStatus,
      doc.idDocType,
      doc.idStatusInRF,
      doc.idStatusEAEU,
      doc.idDocReplaced,
      doc.idDocRegInstead,
    ].every((x) => optionalString(x) || typeof x === 'number') &&
    [doc.techRegs, doc.productGroups, doc.productSingleLists, doc.manufacturerFilialsAddress].every(
      strings,
    ) &&
    (doc.products == null ||
      (Array.isArray(doc.products) &&
        doc.products.every(
          (p) =>
            p &&
            typeof p === 'object' &&
            optionalString(p.productName) &&
            strings(p.tnveds) &&
            strings(p.okpds),
        ))) &&
    (doc.statusChanges == null ||
      (Array.isArray(doc.statusChanges) &&
        doc.statusChanges.every(
          (c) =>
            c &&
            typeof c === 'object' &&
            optionalString(c.beginDate) &&
            strings(c.basisSolutions) &&
            (c.idStatus == null || typeof c.idStatus === 'number'),
        )))
  );
}
