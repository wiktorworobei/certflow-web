import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';

const operations: Record<string, string> = {
  'auth.challenge': 'Запрос для входа',
  'auth.sign-in.client': 'Вход в СУЗ',
  'auth.sign-in.bearer': 'Вход в ГИС МТ',
  'connectivity.ping': 'Проверка соединения',
  'participants.product-groups': 'Товарные группы участника',
  'catalog.products': 'Список карточек',
  'catalog.products.search': 'Поиск карточек',
  'catalog.product': 'Сведения о карточке',
  'catalog.product.public': 'Проверка публичных карточек',
  'catalog.feed.create': 'Создание карточки',
  'catalog.feed.update': 'Изменение карточки',
  'catalog.feed.status': 'Статус заявки по карточке',
  'catalog.feed.status.summary': 'Краткий статус заявки по карточке',
  'catalog.moderation': 'Отправка карточки на модерацию',
  'catalog.signing-data': 'Подготовка карточки к подписанию',
  'catalog.sign': 'Подписание карточки',
  'catalog.suz-product': 'Сведения о товаре для заказа',
  'catalog.gtin.generate': 'Создание GTIN',
  'catalog.gtin.existing': 'Список присвоенных GTIN',
  'catalog.categories': 'Категории товаров',
  'catalog.attributes': 'Характеристики категории',
  'catalog.brands': 'Список товарных знаков',
  'catalog.countries': 'Справочник стран',
  'catalog.dictionary': 'Значения справочника',
  'catalog.permits': 'Поиск разрешительных документов',
  'catalog.product-permits': 'Разрешительные документы по GTIN',
  'catalog.linked-accounts': 'Список субаккаунтов',
  'catalog.linked-accounts.prepare': 'Подготовка изменения доступа',
  'catalog.linked-accounts.sign': 'Изменение доступа к карточкам',
  'orders.create': 'Создание заказа',
  'orders.search': 'Поиск заказов',
  'orders.status': 'Статус заказа',
  'orders.codes': 'Получение кодов',
  'orders.codes.retry': 'Повторное получение блока',
  'orders.blocks': 'Список блоков заказа',
  'orders.close': 'Закрытие заказа',
  'codes.check': 'Проверка кодов',
  'codes.info': 'Сведения о кодах',
  'codes.search': 'Поиск кодов участника',
  'codes.movement': 'История движения кода',
  'codes.eaeu.authenticity': 'Проверка подлинности КМ ЕАЭС',
  'codes.eaeu.export': 'Проверка возможности вывоза',
  'eaeu.osu.products': 'Проверка карточек для отгрузки в ЕАЭС',
  'documents.body': 'Содержимое документа',
  'documents.codes': 'Коды документа',
  'documents.edo.receipt': 'Квитанция ЭДО',
  'documents.edo.reprocess': 'Повторная обработка документа ЭДО',
  'documents.validator.create': 'Предварительная проверка УПД',
  'documents.validator.status': 'Статус проверки УПД',
  'exports.create': 'Создание выгрузки',
  'exports.tasks': 'Список заданий на выгрузку',
  'exports.task': 'Статус выгрузки',
  'exports.results': 'Файлы выгрузки',
  'exports.quota': 'Квота выгрузок',
  'exports.report.quota': 'Квота отчётов',
  'exports.statistics': 'Статистика ГИС МТ',
  'exports.delete': 'Удаление файла выгрузки',
  'orders.products': 'Товары заказа',
  'orders.recovery': 'Восстановление заказов',
  'drafts.sign': 'Подписание черновика СУЗ',
  'drafts.delete': 'Удаление черновика СУЗ',
  'integration.connection.revoke': 'Отзыв подключения СУЗ',
  'reports.dropout': 'Отбраковка кодов',
  'reports.aggregation': 'Агрегация СУЗ',
  'reports.surplus': 'Принятие кодов к учёту',
  'documents.create': 'Отправка документа',
  'documents.search': 'Поиск документов',
  'documents.details': 'Сведения о документе',
  'documents.reconcile': 'Сверка документа',
  'reports.utilisation.submit': 'Отправка отчёта о нанесении',
  'reports.utilisation.status': 'Статус отчёта о нанесении',
};

export const providerLabels: Record<string, string> = {
  'national-catalog': 'Национальный каталог',
  markirovka: 'ГИС МТ',
  suz: 'СУЗ',
};
export const outcomeLabels = {
  Pending: 'Обращение начато',
  Received: 'Ответ получен',
  Rejected: 'Запрос отклонён',
  Unknown: 'Исход неизвестен',
};

export type ProviderEvent = {
  id: string;
  group: string;
  provider: string;
  operation: string;
  method: string;
  outcome: keyof typeof outcomeLabels;
  httpStatus: number | null;
  providerStatus: string | null;
  errorCode: string | null;
  reference: string | null;
  createdAtUtc: string;
  completedAtUtc: string | null;
};
export type EventPage = { items: ProviderEvent[]; operations?: string[]; hasNextPage: boolean };

export const eventTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: 'Europe/Moscow',
});
export const operationLabel = (code: string) => operations[code] ?? code;
export async function fetchProviderEvents(
  signal: AbortSignal,
  params: { page: number; group?: string; operation?: string },
) {
  try {
    return (await apiClient.get<EventPage>('/api/honest-sign/events', { signal, params })).data;
  } catch (error) {
    throw toHttpError('Не удалось загрузить историю событий.', error);
  }
}
