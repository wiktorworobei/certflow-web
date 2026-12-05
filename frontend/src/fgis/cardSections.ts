import { isRecord, type Card } from './registryData.ts';

type Row = [string, string];
export type ViewSection = {
  title: string;
  rows: Row[];
  table?: { columns: string[]; rows: string[][] };
  empty?: string;
  group?: string;
};
export type ViewTab = { id: string; title: string; sections: ViewSection[] };

const record = (value: unknown): Card => (isRecord(value) ? value : {});
const records = (value: unknown): Card[] =>
  Array.isArray(value)
    ? value.filter(isRecord)
    : isRecord(value) && Object.keys(value).length
      ? [value]
      : [];

function text(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ');
  if (isRecord(value))
    return first(
      value.fullName,
      value.name,
      value.title,
      value.label,
      value.fullAddress,
      value.fileName,
      value.value,
      value.code,
      value.number,
      code(value.id),
    );
  return '';
}

function first(...values: unknown[]): string {
  for (const value of values) {
    const result = text(value);
    if (result) return result;
  }
  return '';
}

// Only the code/name pairs checked in docs/fgis-view-fields.md are used as a fallback.
function code(value: unknown, names: Record<string, string> = {}): string {
  if (Array.isArray(value))
    return value
      .map((item) => code(item, names))
      .filter(Boolean)
      .join(', ');
  const id = text(value);
  return id ? (Object.hasOwn(names, id) ? names[id] : 'ID ' + id) : '';
}

// Calendar dates in SRD must not move to the previous day in another time zone.
function date(value: unknown, withTime = false): string {
  if (Array.isArray(value))
    return value
      .map((item) => date(item, withTime))
      .filter(Boolean)
      .join(', ');
  const raw = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})[\d:.Z+-]*)?$/.exec(raw);
  if (!match) return raw;
  return match[3] + '.' + match[2] + '.' + match[1] + (withTime && match[4] ? ' ' + match[4] : '');
}

function optional(...fields: [string, unknown][]): Row[] {
  return fields.map(([label, value]): Row => [label, text(value)]).filter(([, value]) => !!value);
}

function section(title: string, rows: Row[]): ViewSection {
  return { title, rows };
}

function table(title: string, columns: string[], rows: string[][]): ViewSection {
  return { title, rows: [], table: { columns, rows } };
}

function person(p: Card) {
  return [p.surname, p.firstName, p.patronymic ?? p.patronimyc].map(text).filter(Boolean).join(' ');
}

function status(item: Card, row: Card = {}) {
  const id = first(item.idStatus, row.idStatus);
  const matching = !text(row.idStatus) || id === text(row.idStatus);
  return first(
    item.statusName,
    item.status,
    matching ? row.statusName : '',
    matching ? row.status : '',
    code(id, { 20: 'Черновик' }),
  );
}

function declaration(card: Card, row: Card): ViewSection[] {
  const header = cardHeader(card, row);
  const sections = [
    section('', [
      ['Статус декларации', header.status],
      ['Регистрационный номер декларации', header.number],
      ['Временный номер', header.temp],
      [
        'Свободное распространение продукции не ограничено законодательством РФ',
        text(card.noSanction),
      ],
      ['Опубликовать в открытой части единого реестра', text(card.showInOpenPart)],
      ['Дата регистрации декларации', header.registered],
      ['Дата окончания действия декларации', header.expires],
      [
        'Дата и время создания черновика декларации',
        date(first(card.draftCreationDate, row.declDraftDate), true),
      ],
      ...optional(
        ['Дата подачи', date(card.submissionDate)],
        ['Дата публикации', date(card.publishDate)],
        ['Номер заменяемой декларации', card.declarationReplacedNum],
        ['Номер декларации, зарегистрированной взамен', card.declarationRegInsteadNum],
      ),
    ]),
  ];
  const signer = optional(
    ['ФИО', person(card)],
    ['Должность', card.functions],
    ['СНИЛС', card.snils],
  );
  if (signer.length) sections.push(section('Подписант', signer));
  const annexes = records(card.annexes);
  if (annexes.length)
    sections.push(
      table(
        'Приложения',
        ['Наименование', 'Порядковый номер', 'Количество листов'],
        annexes.map((a) => [
          first(a.name, a.title),
          first(a.number, a.orderNumber),
          first(a.sheetsCount, a.pages),
        ]),
      ),
    );
  return sections;
}

function contacts(p: Card, includeEmpty = false): Row[] {
  const entries = records(p.contacts);
  const rows: Row[] = [];
  for (const [kind, label, fallback] of [
    ['1', 'Номер телефона', p.phone],
    ['4', 'Адрес электронной почты', p.email],
    ['5', 'Сайт', p.website],
  ] as const) {
    const group = entries.filter((c) => text(c.idContactType) === kind);
    for (const c of group) rows.push([label, text(c.value)]);
    if (!group.length && (text(fallback) || (includeEmpty && kind !== '5')))
      rows.push([label, text(fallback)]);
  }
  for (const c of entries.filter((c) => !['1', '4', '5'].includes(text(c.idContactType)))) {
    rows.push([
      first(
        c.contactTypeName,
        c.contactType,
        ['Контакт', code(c.idContactType)].filter(Boolean).join(' '),
      ),
      text(c.value),
    ]);
  }
  return rows;
}

function addresses(p: Card, label: string, fallback = ''): Row[] {
  const entries = records(p.addresses ?? p.address);
  if (!entries.length) entries.push(p);
  return entries.flatMap((a): Row[] => [
    [
      first(a.addrTypeName, a.addressTypeName, label),
      first(
        a.fullAddress,
        a.address,
        a === p ? p.addresses : '',
        entries.length === 1 ? fallback : '',
      ),
    ],
    ...optional(
      [
        'Страна',
        first(a.countryName, a.country, a.oksmName, code(a.idCodeOksm, { 643: 'Россия' })),
      ],
      ['GLN', a.gln],
      ['Иной идентификатор', a.otherGln],
      ['Координаты ГЛОНАСС', a.glonass],
    ),
  ]);
}

function party(card: Card, row: Card, applicant: boolean): ViewSection[] {
  const same = card.manufIsApplicant ?? record(card.manufacturer).manufIsApplicant;
  const p = record(applicant || same === true ? card.applicant : card.manufacturer);
  // The misspelling "manufacter" is present in the list response.
  const summary = (suffix: string) =>
    applicant || same === true
      ? text(row['applicant' + suffix])
      : first(row['manufacter' + suffix], row['manufacturer' + suffix]);
  const type = first(
    p.legalSubjectTypeName,
    p.legalSubjectType,
    summary('LegalSubjectType'),
    code(
      p.idLegalSubjectType ??
        (applicant ? row.idApplicantLegalSubjectType : row.idManufacterLegalSubjectType),
      { 2: 'Индивидуальный предприниматель', 3: 'Иностранное лицо' },
    ),
  );
  const ogrn = first(p.ogrn, summary('Ogrn'));
  const ip =
    text(p.idLegalSubjectType) === '2' ||
    /^(ип|индивидуальный предприниматель)$/i.test(type) ||
    (!type && /^\d{15}$/.test(ogrn));
  const name = first(p.fullName, p.name, summary('Name'));
  const basic: Row[] = applicant
    ? [
        ['Тип заявителя', type],
        [
          'Тип декларанта',
          first(
            p.applicantTypeName,
            p.applicantType,
            row.applicantType,
            code(p.idApplicantType, { 5: 'Исполнитель' }),
          ),
        ],
      ]
    : [
        ['Совпадает с заявителем', text(same)],
        ['Тип изготовителя', type],
      ];
  if (!ip || (name && name !== person(p))) basic.push(['Полное наименование', name]);
  basic.push(
    ...optional(
      ['Сокращённое наименование', p.shortName],
      ['Организационно-правовая форма', p.nameLegalForm],
    ),
  );
  if (applicant || ogrn)
    basic.push([
      ip
        ? 'Основной государственный регистрационный номер индивидуального предпринимателя (ОГРНИП)'
        : 'Основной государственный регистрационный номер (ОГРН)',
      ogrn,
    ]);
  const inn = first(p.inn, summary('Inn'));
  if (applicant || inn) basic.push(['Идентификационный номер налогоплательщика (ИНН)', inn]);
  basic.push(...optional(['КПП', p.kpp]));
  if (ip || person(p))
    basic.push(
      ['Фамилия', text(p.surname)],
      ['Имя', text(p.firstName)],
      ['Отчество', text(p.patronymic)],
    );
  basic.push(...optional(['Должность руководителя', p.headPosition], ['СНИЛС', p.snils]));
  const sections = [
    section('', basic),
    section(
      'Адрес',
      addresses(p, ip ? 'Адрес места жительства' : 'Адрес места нахождения', summary('Address')),
    ),
  ];
  const contactRows = contacts(p, applicant);
  if (contactRows.length) sections.push(section('Контактные данные', contactRows));
  if (applicant || first(p.regOrganName, p.regDate, p.ogrnAssignDate, p.addlRegInfo)) {
    sections.push(
      section('Сведения о государственной регистрации', [
        [
          ip
            ? 'Наименование органа, зарегистрировавшего гражданина в качестве индивидуального предпринимателя'
            : 'Наименование регистрирующего органа',
          text(p.regOrganName),
        ],
        [ip ? 'Дата регистрации в качестве ИП' : 'Дата регистрации', date(p.regDate)],
        [ip ? 'Дата присвоения ОГРНИП' : 'Дата присвоения ОГРН', date(p.ogrnAssignDate)],
        ...optional(['Дополнительные сведения', p.addlRegInfo]),
      ]),
    );
  }
  const responsible = optional(
    ['Фамилия', p.responsibleSurname],
    ['Имя', p.responsibleFirstName],
    ['Отчество', p.responsiblePatronymic],
    ['Должность', p.responsiblePosition],
    ['Наименование документа', p.responsibleDocName],
    ['Дата документа', date(p.responsibleDocDate)],
    ['Номер документа', p.responsibleDocNumber],
  );
  responsible.push(...contacts({ contacts: p.responsibleContacts }));
  if (responsible.length) sections.push(section('Ответственное лицо', responsible));
  const sites = records(applicant ? card.applicantFilials : card.manufacturerFilials);
  if (sites.length || !applicant) {
    const siteRows: Row[] = sites.flatMap((site): Row[] => [
      ...addresses(site, applicant ? 'Адрес филиала' : 'Адрес производства продукции'),
      ['Полное наименование', first(site.fullName, site.name)],
      ...contacts(site),
    ]);
    if (!sites.length)
      siteRows.push(
        ['Адрес производства продукции', ''],
        ['Полное наименование', summary('FilialFullNames')],
      );
    sections.push(section(applicant ? 'Филиалы заявителя' : 'Производственные площадки', siteRows));
  }
  return sections;
}

function products(card: Card, row: Card): ViewSection[] {
  const p = record(card.product);
  const sections = [
    section('', [
      ['Общее наименование продукции', first(p.fullName, row.productFullName)],
      ['Общие условия хранения продукции', text(p.storageCondition)],
      [
        'Происхождение продукции',
        first(p.productOrigin, p.productOriginName, row.productOrig, code(p.idProductOrigin)),
      ],
      ...optional(
        ['Идентификация продукции', p.identification],
        ['Маркировка', p.marking],
        ['Область применения', p.usageScope],
        ['Условия эксплуатации', p.usageCondition],
        ['Номер партии', p.batchId],
        ['Размер партии', p.batchSize],
      ),
    ]),
  ];
  const items = records(p.identifications);
  // List values are aggregates, never attribute them to a particular item in a multi-item response.
  const summary = items.length > 1 ? {} : row;
  if (!items.length) items.push({});
  items.forEach((item, i) => {
    const title = 'Сведения об обозначении, идентификации и дополнительная информация о продукции';
    sections.push(
      section(items.length > 1 ? title + ' · ' + (i + 1) : title, [
        [
          'Код ТН ВЭД ЕАЭС',
          first(
            item.tnVed,
            item.tnved,
            item.tnVedCode,
            item.okpdTnved,
            summary.productIdentificationOkpdTnved,
          ),
        ],
        [
          'Наименование (обозначение) продукции',
          first(item.name, item.fullName, item.productName, summary.productIdentificationName),
        ],
        [
          'Торговая марка',
          first(item.trademark, item.tradeMark, summary.productIdentificationTrademark),
        ],
        [
          'Иная информация о продукции',
          first(item.otherInfo, item.additionalInfo, item.otherInformation),
        ],
        ...optional(
          ['Модель', item.model],
          ['Артикул', item.article],
          ['Код ОКПД2', item.okpd2],
          ['GTIN', first(item.gtin, summary.productIdentificationGtin)],
        ),
      ]),
    );
  });
  return sections;
}

function customs(card: Card, row: Card): ViewSection[] {
  const labs = records(card.testingLabs);
  const groups = labs.length ? labs : [card];
  return groups.map((lab, index) => {
    const data = record(lab.customs ?? lab.customsDeclaration);
    const documents = records(lab.customsDocuments ?? data.documents);
    if (!documents.length) documents.push(data);
    const rows: Row[] = [
      [
        'Продукция, ввезена для проведения исследований и испытаний в качестве проб (образцов) для целей подтверждения соответствия?',
        first(data.isImported, lab.isImported, lab.importedSamples, lab.isSamplesImported),
      ],
    ];
    for (const doc of documents) {
      rows.push(
        [
          'Тип документа, подтверждающего таможенное оформление',
          first(
            doc.documentType,
            doc.type,
            doc.kind,
            lab.customsDocumentType,
            code(doc.idDocumentType),
          ),
        ],
        ...optional(
          ['Номер документа', first(doc.number, doc.docNumber)],
          ['Дата документа', date(doc.date ?? doc.docDate)],
        ),
        [
          'Сведения о причинах, по которым таможенная декларация или иные документы, используемые в качестве таможенной декларации, в соответствии с правом Евразийского экономического союза, законодательством Российской Федерации не оформлялись',
          first(doc.reason, data.reason, lab.customsReason, lab.noCustomsDeclarationReason),
        ],
      );
    }
    if (groups.length === 1)
      rows.push(...optional(['Номер таможенной декларации', row.customDeclNumber]));
    return section(labs.length ? 'Лаборатория ' + (index + 1) : '', rows);
  });
}

function scan(item: Card) {
  return first(
    item.fileName,
    item.scanCopy,
    item.file,
    item.files,
    item.attachment,
    item.attachments,
    code(item.idFile),
  );
}

function tests(card: Card, row: Card): ViewSection[] {
  const sections = [
    section('', [
      [
        'Испытания продукции',
        first(card.statusTestingLabs, row.statusTestingLabs, code(card.idStatusTestingLabs)),
      ],
    ]),
  ];
  const labs = records(card.testingLabs);
  const summary = labs.length > 1 ? {} : row;
  if (!labs.length) labs.push({});
  labs.forEach((lab, index) => {
    const prefix = labs.length > 1 ? 'Лаборатория ' + (index + 1) + ' · ' : '';
    sections.push(
      section(prefix + 'Испытательная лаборатория', [
        [
          'Наименование испытательной лаборатории',
          first(lab.fullName, lab.name, lab.laboratoryName, lab.labName, summary.testLabName),
        ],
        [
          'Адрес места осуществления деятельности производственной лаборатории',
          first(lab.fullAddress, lab.address, lab.addresses, lab.laboratoryAddress),
        ],
        ...optional([
          'Номер аккредитации',
          first(lab.accreditationNumber, lab.accredNumber, summary.testLabAccredNumber),
        ]),
      ]),
    );
    const protocols = records(lab.protocols ?? lab.testProtocols ?? lab.testingProtocols);
    const rows = protocols.map((p) => [
      first(p.number, p.protocolNumber),
      date(p.date ?? p.protocolDate),
      scan(p),
      first(p.standards, p.selectedStandards, p.complianceStandards),
      first(p.mark, p.note, p.flags),
    ]);
    if (!rows.length && first(summary.testLabProtocolNumber, summary.testLabProtocolDate))
      rows.push([
        text(summary.testLabProtocolNumber),
        date(summary.testLabProtocolDate),
        '',
        '',
        '',
      ]);
    sections.push(
      table(
        prefix + 'Протокол исследования (испытания) и измерения',
        [
          'Номер протокола',
          'Дата протокола',
          'Скан-копия протокола',
          'Выбранные стандарты',
          'Отметка',
        ],
        rows,
      ),
    );
  });
  return sections;
}

const scheme = 'Документы, предусмотренные схемой сертификации';
const submitted = 'Документы, представленные заявителем';
const documentKinds: Record<string, string> = {
  commonDocuments: 'Иные документы',
  applicantOtherDocuments: 'Иные документы, представленные заявителем',
  componentCertificates: 'Сертификаты на составные части изделия',
  foreignManufacturerContract: 'Договор с иностранным изготовителем',
  productTypeApplicationDecision: 'Решение по заявке на исследование типа продукции',
  productTypeCertificates: 'Сертификаты типа продукции',
  productTypeContract: 'Договор на исследование типа продукции',
  productionControlResults: 'Результаты проведения производственного контроля',
  qmsCertificates: 'Сертификаты системы менеджмента качества',
  vehicleChassisTypeApproval: 'Одобрение типа транспортного средства или шасси',
  reportsOnTypeApprovalUnderUNRegulation: 'Сообщения об утверждении типа по Правилам ООН',
  protocolTestingTechnicalService: 'Протокол испытаний технической службы',
  complianceStandards: 'Стандарты',
};

// Common documents may be keyed by regulation and then by document category.
function documentEntries(data: unknown): Card[] {
  if (Array.isArray(data)) return data.flatMap(documentEntries);
  if (!isRecord(data)) return [];
  if (
    [
      'name',
      'fullName',
      'title',
      'documentName',
      'docName',
      'number',
      'docNumber',
      'documentNumber',
      'description',
      'date',
      'docDate',
      'documentDate',
      'fileName',
      'scanCopy',
      'file',
    ].some((key) => key in data)
  )
    return [data];
  return Object.values(data).flatMap(documentEntries);
}

function documentRows(d: Card): Row[] {
  return [
    [
      'Наименование документа',
      first(d.name, d.fullName, d.documentName, d.docName, d.title, d.description),
    ],
    ['Дата документа', date(d.date ?? d.documentDate ?? d.docDate)],
    ['Номер документа', first(d.number, d.documentNumber, d.docNumber)],
    ['Сканированный образ документа', scan(d)],
    ...optional(
      ['Категория документа', d.category],
      ['Технический регламент', d.technicalReglament],
      ['Наименование лица, выдавшего документ', d.issuer],
    ),
  ];
}

function documents(card: Card): ViewSection[] {
  const docs = record(card.documents);
  const sections: ViewSection[] = [];
  const conclusions = records(docs.productTypeResearchConclusion);
  if (!conclusions.length) conclusions.push({});
  for (const c of conclusions) {
    sections.push({
      group: scheme,
      title: 'Заключение об исследовании типа продукции',
      rows: [
        [
          'Страна места нахождения лица, выдавшего заключение',
          first(c.countryName, c.country, c.issuerCountry, code(c.idCodeOksm, { 643: 'Россия' })),
        ],
        [
          'Признак аккредитации лица, выдавшего заключение',
          first(c.isAccredited, c.accredited, c.issuerAccredited),
        ],
        ...documentRows(c).filter(([, value]) => !!value),
      ],
    });
  }
  for (const [key, title] of Object.entries(documentKinds)) {
    const entries = documentEntries(docs[key]);
    if (!entries.length && ['commonDocuments', 'applicantOtherDocuments'].includes(key))
      entries.push({});
    entries.forEach((doc, i) =>
      sections.push({
        group: key === 'commonDocuments' || key.startsWith('productType') ? scheme : submitted,
        title: entries.length > 1 ? title + ' · ' + (i + 1) : title,
        rows: documentRows(doc),
      }),
    );
  }
  return sections;
}

function scans(card: Card): ViewSection[] {
  const samples =
    'Договор с аккредитованным ОС (аккредитованной ИЛ и/или) письмо от аккредитованного лица, подтверждающих необходимое количество (вес и объем) ввозимых проб (образцов) продукции';
  const groups = new Map<string, string[][]>([
    [samples, []],
    ['Доказательственные материалы', []],
  ]);
  for (const item of records(card.scanCopy)) {
    const group = first(
      item.groupName,
      item.group,
      item.category,
      item.documentTypeName,
      item.typeName,
      code(item.idScanCopyType ?? item.idDocumentType),
      'Прочие документы',
    );
    const rows = groups.get(group) ?? [];
    rows.push([
      first(item.documentName, item.docName, item.name, item.description, item.title),
      scan(item),
    ]);
    groups.set(group, rows);
  }
  return Array.from(groups, ([title, rows]) =>
    table(title, ['Наименование документа', 'Скан-копия документа'], rows),
  );
}

function statuses(card: Card): ViewSection[] {
  const changes = records(card.statusChanges);
  if (!changes.length) changes.push({});
  return changes.map((change) =>
    section(status(change), [
      ['Следующий статус', status(change)],
      ['Дата начала установки статуса', date(change.beginDate)],
      ...optional(
        ['Дата окончания действия статуса', date(change.endDate)],
        ['Основание', change.basisSolutions],
        ['Причина', change.reason],
      ),
    ]),
  );
}

function history(card: Card): ViewSection[] {
  const events = records(record(card.changes).items ?? card.changes ?? card.history);
  if (!events.length) events.push({});
  return events.map((event) => {
    const user = record(event.user);
    const company = record(event.company ?? user.company);
    const reason = first(
      event.reason,
      event.changeReason,
      event.changeTypeName,
      event.description,
      event.type,
    );
    const when = date(event.changeDate ?? event.dateTime ?? event.date ?? event.createdAt, true);
    const sectionData = section([reason, when].filter(Boolean).join(' · '), [
      ['Причина изменения', reason],
      ['Дата и время изменения', when],
      [
        'ФИО пользователя, внесшего изменения',
        first(
          event.userFullName,
          event.userName,
          event.fio,
          user.fullName,
          person(user),
          person(event),
        ),
      ],
      [
        'ИНН компании пользователя, внесшего изменения',
        first(event.companyInn, event.inn, company.inn, user.inn),
      ],
      [
        'ОГРН компании пользователя, внесшего изменения',
        first(event.companyOgrn, event.ogrn, company.ogrn, user.ogrn),
      ],
    ]);
    const details = records(event.changes ?? event.details);
    if (details.length)
      sectionData.table = {
        columns: ['Поле', 'Было', 'Стало'],
        rows: details.map((item) => [
          first(item.fieldName, item.field, item.path),
          text(item.oldValue),
          text(item.newValue),
        ]),
      };
    return sectionData;
  });
}

function matchingRow(card: Card, row: Card = {}) {
  const id = first(card.idDeclaration, card.id);
  return id && id === first(row.id, row.idDeclaration) ? row : {};
}

export function cardHeader(card: Card, source?: Card) {
  const row = matchingRow(card, source);
  const applicant = record(card.applicant);
  const temp = first(card.tempNumber, card.declTempNumber, row.declTempNumber, row.tempNumber);
  const number = first(card.number, card.declNumber, row.number, row.declNumber);
  return {
    id: first(card.idDeclaration, card.id),
    number: number === temp ? '' : number,
    temp,
    status: status(card, row),
    registered: date(first(card.declRegDate, card.declDate, row.declDate, row.declRegDate)),
    expires: date(first(card.declEndDate, row.declEndDate)),
    applicant: first(
      applicant.fullName,
      applicant.name,
      person(applicant),
      card.applicantName,
      row.applicantName,
    ),
    product: first(record(card.product).fullName, card.productFullName, row.productFullName),
  };
}

export function cardSections(card: Card, source?: Card): ViewTab[] {
  const row = matchingRow(card, source);
  const main = section('', [
    [
      'Тип декларации',
      first(
        card.declType,
        row.declType,
        code(card.idDeclType, {
          2: 'Декларация о соответствии требованиям технических регламентов ЕАЭС (ТС)',
        }),
      ),
    ],
    [
      'Технические регламенты',
      first(
        card.technicalReglaments,
        row.technicalReglaments,
        code(card.idTechnicalReglaments, {
          34: 'О требованиях к смазочным материалам, маслам и специальным жидкостям',
        }),
      ),
    ],
    [
      'Группа продукции ЕАЭС',
      first(
        card.groups,
        card.group,
        row.group,
        code(card.idGroups, { 1416: 'Масла гидравлические' }),
      ),
    ],
    [
      'Схема декларирования',
      first(
        card.declSchema,
        card.declScheme,
        row.declSchema,
        code(card.idDeclScheme, { 11: '2д' }),
      ),
    ],
    [
      'Тип объекта декларирования',
      first(card.declObjectType, row.declObjectType, code(card.idObjectDeclType, { 2: 'Партия' })),
    ],
    ...optional(['Дополнительный статус', first(card.recordFlags, row.recordFlags)]),
  ]);
  return [
    { id: 'main', title: 'Основные сведения', sections: [main] },
    { id: 'declaration', title: 'Декларация о соответствии', sections: declaration(card, row) },
    { id: 'applicant', title: 'Заявитель', sections: party(card, row, true) },
    { id: 'manufacturer', title: 'Изготовитель', sections: party(card, row, false) },
    { id: 'customs', title: 'Сведения о таможенном декларировании', sections: customs(card, row) },
    { id: 'product', title: 'Сведения о продукции', sections: products(card, row) },
    { id: 'tests', title: 'Исследования, испытания, измерения', sections: tests(card, row) },
    { id: 'documents', title: 'Документы', sections: documents(card) },
    { id: 'status', title: 'Изменение статуса', sections: statuses(card) },
    { id: 'scans', title: 'Скан-копии документов', sections: scans(card) },
    { id: 'history', title: 'История изменений', sections: history(card) },
  ];
}
