import draft from './draft.json' with { type: 'json' };
import type { SaveDeclaration, Party } from '../types';

export const validId = (id: string) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));

export type Card = Record<string, unknown>;
export const isRecord = (value: unknown): value is Card =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function readList(data: unknown) {
  if (
    !isRecord(data) ||
    !Array.isArray(data.items) ||
    !data.items.every(isRecord) ||
    typeof data.total !== 'number' ||
    !Number.isSafeInteger(data.total) ||
    data.total < 0
  )
    return null;
  return { rows: data.items, total: data.total };
}

export type Field = {
  name: string;
  label: string;
  kind?: 'id' | 'ids' | 'date' | 'address' | 'country' | 'gln' | 'phone' | 'email' | 'website';
  wide?: boolean;
  source?: string;
  fromProject?: (document: SaveDeclaration) => string | null | undefined;
  listKey?: string;
};

const blank: Card = {
  ...draft,
  idObjectDeclType: null,
  idDeclType: null,
  idTechnicalReglaments: [],
  idGroups: [],
  idDeclScheme: null,
  applicant: { ...draft.applicant, addresses: [], idApplicantType: null, idLegalSubjectType: null },
};

const countryCodes: Record<string, string> = {
  ru: '643',
  россия: '643',
  'российская федерация': '643',
  by: '112',
  беларусь: '112',
  'республика беларусь': '112',
  kz: '398',
  казахстан: '398',
  am: '051',
  армения: '051',
  kg: '417',
  кыргызстан: '417',
  киргизия: '417',
  cn: '156',
  китай: '156',
  tr: '792',
  турция: '792',
};

function namePart(name: string | undefined, index: number) {
  const parts = name?.trim().split(/\s+/);
  if (
    !parts ||
    parts.length < 2 ||
    parts.length > 3 ||
    !parts.every((part) => /^[А-ЯЁа-яё]{2,}(?:-[А-ЯЁа-яё]+)*$/u.test(part))
  )
    return '';
  return parts[index] ?? '';
}

const names = [
  ['surname', 'Фамилия'],
  ['firstName', 'Имя'],
  ['patronymic', 'Отчество'],
] as const;

function partyFields(key: 'applicant' | 'manufacturer'): Field[] {
  const applicant = key === 'applicant';
  const who = applicant ? 'заявителя' : 'изготовителя';
  function party(
    name: string,
    label: string,
    local: keyof Party,
    props: Partial<Field> = {},
  ): Field {
    return {
      name: key + '.' + name,
      label,
      source: key + '.' + local,
      fromProject: (d) => d[key][local],
      ...props,
    };
  }
  return [
    {
      name: key + '.idLegalSubjectType',
      label: 'Тип ' + who + ' · ID',
      kind: 'id',
      listKey: applicant ? 'applicantLegalSubjectType' : 'manufacterLegalSubjectType',
      ...(applicant && {
        source: 'applicant.legalForm',
        fromProject: (d: SaveDeclaration) =>
          /^(ип|индивидуальный предприниматель)$/i.test(d.applicant.legalForm?.trim()) ? '2' : '',
      }),
    },
    ...(applicant
      ? [
          {
            name: 'applicant.idApplicantType',
            label: 'Тип декларанта · ID',
            kind: 'id' as const,
            listKey: 'applicantType',
          },
        ]
      : []),
    party('fullName', 'Наименование ' + who, 'name', { wide: true }),
    party('shortName', 'Сокращённое наименование', 'shortName'),
    party('nameLegalForm', 'Организационно-правовая форма', 'legalForm'),
    party('inn', 'ИНН ' + who, 'inn'),
    party('ogrn', 'ОГРН / ОГРНИП ' + who, 'ogrn'),
    party('kpp', 'КПП ' + who, 'kpp'),
    party('addresses', 'Адрес ' + who, 'address', { kind: 'address', wide: true }),
    party('country', 'Код страны по ОКСМ', 'country', {
      kind: 'country',
      fromProject: (d) => {
        if (!d[key].address?.trim()) return '';
        // The project country selector uses ISO alpha-2, SRD expects numeric OKSM.
        const country =
          (!applicant && d.workspace?.manufacturerCountryCode?.trim()) || d[key].country?.trim();
        return /^\d{3}$/.test(country) ? country : (countryCodes[country?.toLowerCase()] ?? '');
      },
    }),
    ...(applicant
      ? []
      : [
          {
            name: 'manufacturer.gln',
            label: 'GLN адреса изготовителя',
            kind: 'gln' as const,
            source: 'workspace.manufacturerAddressIdentifier.gln',
            fromProject: (d: SaveDeclaration) => d.workspace?.manufacturerAddressIdentifier?.gln,
          },
        ]),
    party('phone', 'Телефон ' + who, 'phone', { kind: 'phone' }),
    party('email', 'Электронная почта ' + who, 'email', { kind: 'email' }),
    { name: key + '.website', label: 'Сайт ' + who, kind: 'website' },
    party('regOrganName', 'Регистрирующий орган', 'registrationAuthority', { wide: true }),
    party('regDate', 'Дата регистрации ' + who, 'registrationDate', { kind: 'date' }),
    { name: key + '.ogrnAssignDate', label: 'Дата присвоения ОГРН / ОГРНИП', kind: 'date' },
    ...names.map(([name, label], index) => ({
      name: key + '.' + name,
      label,
      source: key + '.managerName',
      fromProject: (d: SaveDeclaration) => {
        const person = d[key];
        const entrepreneur = person.name?.match(/^(?:ИП|индивидуальный предприниматель)\s+(.+)$/i);
        return namePart(entrepreneur?.[1] || person.managerName, index);
      },
    })),
    party('headPosition', 'Должность руководителя', 'managerPosition'),
    { name: key + '.snils', label: 'СНИЛС' },
    { name: key + '.addlRegInfo', label: 'Дополнительные сведения о регистрации', wide: true },
  ];
}

const oilRegulation = 'О требованиях к смазочным материалам, маслам и специальным жидкостям';
const isOilRegulation = (d: SaveDeclaration) =>
  d.kind === 'Декларация ТР ЕАЭС' &&
  d.regulations?.length === 1 &&
  d.regulations[0].trim().toLowerCase().endsWith(oilRegulation.toLowerCase());

export const groups: { title: string; fields: Field[] }[] = [
  {
    title: 'Основные сведения',
    fields: [
      {
        name: 'idDeclType',
        label: 'Тип декларации · ID',
        kind: 'id',
        listKey: 'declType',
        source: 'kind',
        fromProject: (d) => (d.kind === 'Декларация ТР ЕАЭС' ? '2' : ''),
      },
      {
        name: 'idTechnicalReglaments',
        label: 'Технические регламенты · ID',
        kind: 'ids',
        listKey: 'technicalReglaments',
        source: 'regulations',
        fromProject: (d) => (isOilRegulation(d) ? '34' : ''),
        wide: true,
      },
      {
        name: 'idGroups',
        label: 'Группы продукции ЕАЭС · ID',
        kind: 'ids',
        wide: true,
        listKey: 'group',
        source: 'workspace.productGroups',
        fromProject: (d) =>
          isOilRegulation(d) &&
          d.workspace?.productGroups?.length === 1 &&
          d.workspace.productGroups[0].regulation?.trim() === d.regulations[0].trim() &&
          d.workspace.productGroups[0].name?.trim() === 'Масла гидравлические'
            ? '1416'
            : '',
      },
      {
        name: 'idDeclScheme',
        label: 'Схема декларирования · ID',
        kind: 'id',
        listKey: 'declSchema',
        source: 'scheme',
        fromProject: (d) =>
          isOilRegulation(d) && d.scheme === '2д' && d.product.productionType === 'Batch'
            ? '11'
            : '',
      },
      {
        name: 'idObjectDeclType',
        label: 'Тип объекта декларирования · ID',
        kind: 'id',
        listKey: 'declObjectType',
        source: 'product.productionType',
        fromProject: (d) => (d.product.productionType === 'Batch' ? '2' : ''),
      },
    ],
  },
  { title: 'Заявитель', fields: partyFields('applicant') },
  { title: 'Изготовитель', fields: partyFields('manufacturer') },
  {
    title: 'Сведения о продукции',
    fields: [
      {
        name: 'product.fullName',
        label: 'Наименование продукции',
        wide: true,
        source: 'product.name',
        fromProject: (d) => d.product.name,
      },
      {
        name: 'product.identification',
        label: 'Идентификация продукции',
        wide: true,
        source: 'product.identification',
        fromProject: (d) => d.product.identification,
      },
      { name: 'product.marking', label: 'Маркировка' },
      {
        name: 'product.usageScope',
        label: 'Общие сведения об области применения продукции',
        wide: true,
      },
      {
        name: 'product.batchId',
        label: 'Номер партии',
        source: 'product.batchIdentifier',
        fromProject: (d) => (d.product.productionType === 'Batch' ? d.product.batchIdentifier : ''),
      },
      {
        name: 'product.batchSize',
        label: 'Размер партии',
        source: 'product.batchQuantity + product.batchUnit',
        fromProject: (d) =>
          d.product.productionType === 'Batch' && d.product.batchQuantity?.trim()
            ? [d.product.batchQuantity.trim(), d.product.batchUnit?.trim()]
                .filter(Boolean)
                .join(' ')
            : '',
      },
      {
        name: 'product.storageCondition',
        label: 'Общие условия хранения продукции',
        source: 'product.storageConditions',
        fromProject: (d) => d.product.storageConditions,
      },
      { name: 'product.usageCondition', label: 'Общие условия эксплуатации продукции', wide: true },
    ],
  },
  {
    title: 'Исследования, испытания, измерения',
    fields: [
      {
        name: 'idStatusTestingLabs',
        label: 'Статус испытаний · ID',
        kind: 'id',
        listKey: 'statusTestingLabs',
      },
    ],
  },
  {
    title: 'Декларация о соответствии',
    fields: [
      { name: 'declRegDate', label: 'Дата регистрации декларации', kind: 'date' },
      ...names.map(([name, label], index) => ({
        name,
        label: label + ' подписанта',
        source: 'applicant.signatory',
        fromProject: (d: SaveDeclaration) => namePart(d.applicant.signatory, index),
      })),
      {
        name: 'functions',
        label: 'Должность подписанта',
        source: 'applicant.position',
        fromProject: (d) => d.applicant.position,
      },
      { name: 'snils', label: 'СНИЛС подписанта' },
      {
        name: 'declEndDate',
        label: 'Окончание действия',
        kind: 'date',
        source: 'validUntil',
        fromProject: (d) => (d.workspace?.validityNotEstablished ? null : d.validUntil),
      },
    ],
  },
];

export const fields = groups.flatMap((group) => group.fields);
export type Values = Record<string, string>;

function arrayField(field: Field) {
  switch (field.kind) {
    case 'phone':
    case 'email':
    case 'website':
      return {
        key: 'contacts',
        selector: 'idContactType',
        code: { phone: 1, email: 4, website: 5 }[field.kind],
        leaf: 'value',
      };
    case 'address':
    case 'country':
    case 'gln':
      return {
        key: 'addresses',
        selector: 'idAddrType',
        code: 2,
        leaf: { address: 'fullAddress', country: 'idCodeOksm', gln: 'gln' }[field.kind],
      };
  }
}

export function apiField(field: Field) {
  const nested = arrayField(field);
  return nested
    ? `${field.name.split('.')[0]}.${nested.key}[${nested.selector}=${nested.code}].${nested.leaf}`
    : field.name;
}

export function fromProject(document: SaveDeclaration, values: Values) {
  const next = { ...values };
  for (const field of fields) {
    const value = field.fromProject?.(document)?.trim();
    if (value && !values[field.name].trim())
      next[field.name] = field.kind === 'date' ? value.slice(0, 10) : value;
  }
  return next;
}

function initialValue(source: Card, field: Field) {
  const [key, nested] = field.name.split('.');
  const section = source[key];
  const entry = arrayField(field);
  if (entry && isRecord(section)) {
    const rows = section[entry.key];
    const row =
      Array.isArray(rows) && rows.find((item) => Number(item?.[entry.selector]) === entry.code);
    if (row && field.kind === 'country' && typeof row[entry.leaf] === 'number')
      return String(row[entry.leaf]).padStart(3, '0');
    return row ? String(row[entry.leaf] ?? '') : '';
  }
  const value = nested && isRecord(section) ? section[nested] : section;
  if (field.kind === 'ids') return Array.isArray(value) ? value.join(', ') : '';
  if (field.kind === 'date') return typeof value === 'string' ? value.slice(0, 10) : '';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

export function initialValues(card: Card | null): Values {
  return Object.fromEntries(
    fields.map((field) => [field.name, initialValue(card ?? blank, field)]),
  );
}

export function fieldError(field: Field, raw: string) {
  const value = raw.trim();
  if (!value) return '';
  if (field.kind === 'country' && (!/^\d{3}$/.test(value) || value === '000'))
    return 'Укажите трёхзначный код ОКСМ.';
  if (
    field.kind === 'date' &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)
  )
    return 'Укажите существующую дату.';
  if (field.kind === 'email' && !/^[^\s@]+@[^\s@]+$/.test(value))
    return 'Проверьте адрес электронной почты.';
  if (field.kind === 'id' && !validId(value)) return 'Укажите целое число больше нуля.';
  if (field.kind === 'ids' && !value.split(',').every((part) => validId(part.trim())))
    return 'Укажите числовые ID через запятую.';
  return '';
}

// GET includes server metadata absent from the documented edit body.
const readOnlyKeys = [
  'accreditationBody',
  'applicationDate',
  'applicationNumber',
  'block',
  'changePublishDate',
  'changes',
  'idApplicationStatus',
  'idDeclarationChecker',
  'idSigner',
  'idSignerEmployee',
  'isCanPublish',
  'isSrd',
  'lastUpdate',
  'unpublishedChanges',
  'violationPublishDate',
];

export function formBody(card: Card | null, values: Values): Card {
  const result: Card = structuredClone(card ?? blank);
  if (card) {
    for (const key of readOnlyKeys) delete result[key];
    result.awaitOperatorCheck ??= null;
    // SRD reads calendar dates without a time and writes them as UTC midnight.
    for (const name of ['declRegDate', 'declEndDate']) {
      const day = result[name];
      if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))
        result[name] = day + 'T00:00:00.000Z';
    }
    for (const party of [result.applicant, result.manufacturer]) {
      if (!isRecord(party)) continue;
      for (const name of ['regDate', 'ogrnAssignDate']) {
        const day = party[name];
        if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))
          party[name] = day + 'T00:00:00.000Z';
      }
    }
  }
  for (const field of fields) {
    if (!card && field.name === 'declRegDate') continue;
    const raw = values[field.name].trim();
    if (raw === initialValue(card ?? blank, field).trim()) continue;
    const [key, nested] = field.name.split('.');
    const section = result[key];
    const target = !nested ? result : isRecord(section) ? section : (result[key] = {} as Card);
    const property = nested || key;
    const entry = arrayField(field);
    if (entry) {
      const rows = Array.isArray(target[entry.key]) ? (target[entry.key] as Card[]) : [];
      const index = rows.findIndex((row) => Number(row?.[entry.selector]) === entry.code);
      if (!raw && entry.key === 'contacts') {
        if (index !== -1) rows.splice(index, 1);
      } else {
        const row =
          rows[index] ??
          (entry.key === 'contacts'
            ? { idContact: null, idContactType: entry.code }
            : { ...draft.applicant.addresses[0], idCodeOksm: null, fullAddress: null });
        row[entry.leaf] = raw && field.kind === 'country' && !card ? Number(raw) : raw || null;
        if (index === -1) rows.push(row);
      }
      target[entry.key] = rows;
    } else if (field.kind === 'ids') {
      target[property] = raw ? raw.split(',').map(Number) : [];
    } else if (field.kind === 'id') {
      target[property] = raw ? Number(raw) : null;
    } else if (field.kind === 'date') {
      target[property] = raw ? raw + 'T00:00:00.000Z' : null;
    } else {
      target[property] = raw || null;
    }
  }
  return result;
}
