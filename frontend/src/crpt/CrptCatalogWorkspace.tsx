import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Menu,
  MenuItem,
  Tab,
  Tabs,
  TextField,
} from '@mui/material';
import {
  AddRounded,
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  ChevronLeftRounded,
  ChevronRightRounded,
  ContentCopyOutlined,
  DownloadRounded,
  ExpandMoreRounded,
  Inventory2Outlined,
  OpenInNewRounded,
  RefreshRounded,
  SearchRounded,
  ViewColumnOutlined,
} from '@mui/icons-material';
import {
  useCatalogProductGroups,
  useCatalogProducts,
  useCatalogProductsForSigning,
  catalogKeys,
} from '../marking/hooks/use-honest-sign-catalog';
import { catalogApiService } from '../marking/lib/honest-sign/catalogApiService';
import {
  catalogProductStatuses,
  isCatalogProductReadyForSigning,
} from '../marking/lib/honest-sign/catalogProductView';
import { catalogProviderActions } from '../marking/lib/honest-sign/catalogWorkflowOutcome';
import type {
  CatalogCardAction,
  CatalogCardRequest,
  CatalogProduct,
  CatalogProductFilters,
  CatalogSubmission,
} from '../marking/lib/honest-sign/catalogTypes';
import { CatalogCardForm } from '../marking/components/honest-sign/CatalogCardForm';
import { CatalogCardWorkflow } from '../marking/components/honest-sign/CatalogCardWorkflow';
import { CatalogProductStatus } from '../marking/components/honest-sign/CatalogProductStatus';
import { CatalogPermitsPanel } from '../marking/components/honest-sign/CatalogPermitsPanel';
import { CatalogSubmissionHistory } from '../marking/components/honest-sign/CatalogSubmissionHistory';
import { CatalogErrorDetails } from '../marking/components/honest-sign/CatalogErrorDetails';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../marking/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../marking/components/ui/alert-dialog';
import { cryptoProSignatureService } from '../marking/lib/honest-sign/cryptoProSignatureService';
import { CrptBatchPanel } from './CrptBatchPanel';
import { CrptAccessPanel } from './CrptAccessPanel';
import { CrptCatalogReferences } from './CrptCatalogReferences';
import { assertCrptEnvironment, captureCrptEnvironment, type CrptEnvironment } from './environment';
import { exportSheet, cardsToRows, similarCard } from './spreadsheet';
import { crptApi } from './api';

const columns = [
  ['gtin', 'GTIN'],
  ['name', 'Наименование товара'],
  ['brand', 'Бренд'],
  ['tnved', 'ТН ВЭД'],
  ['status', 'Статус карточки'],
  ['updatedAt', 'Обновление'],
] as const;
const awaitingSignatureLabel = 'Ожидает подписания';
type Column = (typeof columns)[number][0];
type Editor = { title: string; card?: CatalogCardRequest; batch?: boolean };
type Outcome = { gtin: string; message: string; error?: boolean; failure?: Error };
type ProductAction =
  | { kind: 'open'; product?: CatalogProduct; focusAction?: CatalogCardAction }
  | { kind: 'similar' | 'set' | 'export' };

export function CrptCatalogWorkspace({
  companyId,
  environment,
  selectedThumbprint,
  onUnsavedChange,
  onOpenHistory,
}: {
  companyId: string;
  environment: CrptEnvironment;
  selectedThumbprint: string;
  onUnsavedChange: (dirty: boolean) => void;
  onOpenHistory: (submissionId: string) => void;
}) {
  const client = useQueryClient();
  const [tab, setTab] = useState('products');
  const [historyDraftOnly, setHistoryDraftOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<CatalogProductFilters>({
    fromDate: '2000-01-01',
    toDate: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
  });
  const [search, setSearch] = useState('');
  const [detailStatus, setDetailStatus] = useState('all');
  const [gtinSearch, setGtinSearch] = useState('');
  const searchByGtin = search
    .trim()
    .split(/[\s,;]+/)
    .every((x) => /^\d{8}$|^\d{12,14}$/.test(x));
  const signingOnly = detailStatus === 'notsigned';
  const signingList = signingOnly && !gtinSearch;
  const lookup = useQuery({
    queryKey: [...catalogKeys.productLists(companyId), 'search', gtinSearch],
    queryFn: ({ signal }) => crptApi.search(gtinSearch, signal),
    enabled: !!gtinSearch,
  });
  const [permitOpen, setPermitOpen] = useState(false);
  const [permit, setPermit] = useState({ attributeId: '23557', number: '', date: '' });
  const [sort, setSort] = useState<Column>('updatedAt');
  const [ascending, setAscending] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Column[]>(columns.map((x) => x[0]));
  const [columnMenu, setColumnMenu] = useState<HTMLElement | null>(null);
  const [actionMenu, setActionMenu] = useState<HTMLElement | null>(null);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [detail, setDetail] = useState<{
    id: string;
    retry?: boolean;
    focusAction?: CatalogCardAction;
  } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [batch, setBatch] = useState<CatalogCardRequest[]>([]);
  const [childBusy, setChildBusy] = useState(false);
  useEffect(() => {
    const unsaved = dirty || batch.length > 0;
    onUnsavedChange(unsaved);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unsaved) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      onUnsavedChange(false);
    };
  }, [dirty, batch.length, onUnsavedChange]);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [confirmation, setConfirmation] = useState<'Moderate' | 'Sign' | null>(null);
  const [confirmSign, setConfirmSign] = useState(false);
  const groups = useCatalogProductGroups(companyId);
  const products = useCatalogProducts(companyId, page, filters, !signingOnly && !gtinSearch);
  const signingProducts = useCatalogProductsForSigning(
    companyId,
    filters,
    signingList && tab === 'products',
  );
  const productQuery = signingList ? signingProducts : products;
  const isLoadingProducts = gtinSearch ? lookup.isFetching : productQuery.isFetching;
  const opening = useRef(false);
  const items = gtinSearch ? (lookup.data ?? []) : (productQuery.data?.items ?? []);
  const filtered = useMemo(() => {
    const terms = search
      .toLocaleLowerCase('ru')
      .split(/[\s,;]+/)
      .filter(Boolean);
    return items
      .filter(
        (row) =>
          (!terms.length ||
            terms.some((term) =>
              `${row.gtin} ${row.name} ${row.brand} ${row.tnved}`
                .toLocaleLowerCase('ru')
                .includes(term),
            )) &&
          (signingOnly
            ? isCatalogProductReadyForSigning(row)
            : detailStatus === 'all' || catalogProductStatuses(row).includes(detailStatus)),
      )
      .sort(
        (a, b) =>
          (ascending ? 1 : -1) *
          String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), 'ru', { numeric: true }),
      );
  }, [items, search, signingOnly, detailStatus, sort, ascending]);
  const selected = filtered.filter((x) => selection.has(x.goodId));
  const canModerateSelected =
    selected.length > 0 &&
    selected.every((row) => Boolean(row.gtin) && catalogProviderActions(row).canModerate);
  const canSignSelected =
    Boolean(selectedThumbprint) &&
    selected.length > 0 &&
    selected.every(isCatalogProductReadyForSigning);
  const busy = formBusy || childBusy;
  const clearSelection = () => setSelection(new Set());
  const refresh = async () => {
    clearSelection();
    await client.invalidateQueries({ queryKey: catalogKeys.all(companyId) });
  };
  const startEditor = (value: Editor) => {
    setDirty(false);
    setEditor(value);
  };
  const close = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else {
      setEditor(null);
      setDetail(null);
    }
  };
  const track = async (row: CatalogProduct) =>
    row.submissionId
      ? { id: row.submissionId }
      : catalogApiService.trackProduct(row.goodId, row.gtin);
  const action = useMutation({
    mutationFn: async (request: ProductAction) => {
      const { kind } = request;
      if (opening.current) return;
      opening.current = true;
      const scope = captureCrptEnvironment();
      try {
        if (kind === 'set') {
          if (!selected.length) return;
          const first = await track(selected[0]);
          assertCrptEnvironment(scope);
          const card = await catalogApiService.card(first.id);
          assertCrptEnvironment(scope);
          if (!card.draft) throw new Error('Не удалось загрузить данные выбранного товара.');
          const base = similarCard(card.draft);
          startEditor({
            title: 'Создать набор из выбранных товаров',
            card: {
              ...base,
              isSet: true,
              categoryId: 0,
              isKit: false,
              isTechGtin: false,
              isSim: false,
              name: '',
              attributes: [],
              setGtins: selected.map((x) => ({ gtin: x.gtin, quantity: 1 })),
            },
          });
          return;
        }
        const cards: CatalogCardRequest[] = [];
        const rows =
          request.kind === 'open' && request.product
            ? [request.product]
            : kind === 'export'
              ? selected
              : selected.slice(0, 1);
        for (const row of rows) {
          const local = await track(row);
          assertCrptEnvironment(scope);
          if (kind === 'open') {
            setDirty(false);
            setDetail({ id: local.id, focusAction: request.focusAction });
            return;
          }
          const card = await catalogApiService.card(local.id);
          assertCrptEnvironment(scope);
          if (!card.draft)
            throw new Error(`Карточка ${row.gtin} пока недоступна для копирования или экспорта.`);
          if (kind === 'similar') {
            startEditor({ title: 'Создать подобный товар', card: similarCard(card.draft) });
            return;
          }
          cards.push(card.draft);
        }
        if (kind === 'export') exportSheet('ЗNAK-CRPT-карточки.xlsx', cardsToRows(cards));
      } finally {
        opening.current = false;
      }
    },
  });
  const bulk = useMutation({
    mutationFn: async (kind: 'Moderate' | 'Sign') => {
      if (kind === 'Sign' ? !canSignSelected : !canModerateSelected) {
        throw new Error('Действие недоступно для текущих статусов выбранных карточек.');
      }
      const scope = captureCrptEnvironment();
      setOutcomes([]);
      onDialogDone();
      if (kind === 'Sign' && selected.length > 1) {
        for (let offset = 0; offset < selected.length; offset += 10) {
          const rows = selected.slice(offset, offset + 10);
          const requestId = crypto.randomUUID();
          try {
            const ids: string[] = [];
            for (const row of rows) {
              assertCrptEnvironment(scope);
              ids.push((await track(row)).id);
            }
            assertCrptEnvironment(scope);
            const preparations = await crptApi.prepareSignBatch(ids);
            const items = [];
            for (const submissionId of ids) {
              assertCrptEnvironment(scope);
              const data = preparations.find((item) => item.submissionId === submissionId)?.data;
              if (
                !data ||
                !data.publicationAgreement ||
                data.certificateThumbprint.replace(/[^a-f0-9]/gi, '').toUpperCase() !==
                  selectedThumbprint.replace(/[^a-f0-9]/gi, '').toUpperCase()
              )
                throw new Error('Проверьте состав пакета и сертификат сессии.');
              const proof = await cryptoProSignatureService.signDetached({
                thumbprint: selectedThumbprint,
                message: data.xml,
                cadesType: 'bes',
              });
              items.push({
                submissionId,
                preparationId: data.preparationId,
                xml: data.xml,
                payloadHash: data.payloadHash,
                publicationAgreement: data.publicationAgreement,
                signature: cryptoProSignatureService.normalizeDetachedSignature(proof.pkcs7),
              });
            }
            assertCrptEnvironment(scope);
            const receipt = await crptApi
              .signBatch(requestId, selectedThumbprint, items)
              .catch(async (error) => {
                assertCrptEnvironment(scope);
                const stored = await crptApi.signBatchReceipt(requestId).catch(() => null);
                if (!stored) throw error;
                return stored;
              });
            assertCrptEnvironment(scope);
            setOutcomes((value) => [
              ...value,
              ...rows.map((row, index) => {
                const result = receipt.items.find((item) => item.submissionId === ids[index]);
                return {
                  gtin: row.gtin,
                  message:
                    result?.state === 'Accepted'
                      ? 'Подпись принята НК'
                      : result?.error || `Требуется сверка пакета ${requestId}`,
                  error: result?.state !== 'Accepted',
                };
              }),
            ]);
          } catch (error) {
            assertCrptEnvironment(scope);
            setOutcomes((value) => [
              ...value,
              {
                gtin: rows.map((row) => row.gtin).join(', '),
                message: error instanceof Error ? error.message : 'Ошибка подписи пакета',
                error: true,
                failure: error instanceof Error ? error : undefined,
              },
            ]);
            break;
          }
        }
        await refresh();
        return;
      }
      for (const row of selected) {
        assertCrptEnvironment(scope);
        try {
          const local = await track(row);
          assertCrptEnvironment(scope);
          const requestId = crypto.randomUUID();
          let result;
          if (kind === 'Moderate') result = await catalogApiService.moderate(local.id, requestId);
          else {
            const data = await catalogApiService.signingData(local.id, true);
            assertCrptEnvironment(scope);
            if (
              data.certificateThumbprint.replace(/[^a-f0-9]/gi, '').toUpperCase() !==
              selectedThumbprint.replace(/[^a-f0-9]/gi, '').toUpperCase()
            )
              throw new Error('Сертификат сессии изменился. Подключитесь повторно.');
            const proof = await cryptoProSignatureService.signDetached({
              thumbprint: selectedThumbprint,
              message: data.xml,
              cadesType: 'bes',
            });
            assertCrptEnvironment(scope);
            result = await catalogApiService.sign(local.id, {
              requestId,
              preparationId: data.preparationId,
              xml: data.xml,
              payloadHash: data.payloadHash,
              publicationAgreement: true,
              signature: cryptoProSignatureService.normalizeDetachedSignature(proof.pkcs7),
              certificateThumbprint: selectedThumbprint,
            });
          }
          assertCrptEnvironment(scope);
          setOutcomes((value) => [
            ...value,
            {
              gtin: row.gtin,
              message:
                result.state === 'Accepted'
                  ? kind === 'Sign'
                    ? 'Подпись принята НК'
                    : 'Запрос модерации принят НК'
                  : result.error || 'Результат требует сверки в журнале',
              error: result.state !== 'Accepted',
            },
          ]);
        } catch (e) {
          assertCrptEnvironment(scope);
          setOutcomes((value) => [
            ...value,
            {
              gtin: row.gtin,
              message: e instanceof Error ? e.message : 'Ошибка операции с карточкой.',
              error: true,
              failure: e instanceof Error ? e : undefined,
            },
          ]);
        }
      }
      await refresh();
    },
  });
  const addPermit = useMutation({
    mutationFn: async () => {
      const scope = captureCrptEnvironment();
      setPermitOpen(false);
      setOutcomes([]);
      for (const row of selected) {
        assertCrptEnvironment(scope);
        try {
          const tracked = await track(row);
          assertCrptEnvironment(scope);
          const card = await catalogApiService.card(tracked.id);
          assertCrptEnvironment(scope);
          if (!card.draft || !card.canEdit)
            throw new Error('Карточка недоступна для редактирования.');
          const model = await catalogApiService.attributes(
            card.draft.categoryId,
            undefined,
            card.draft.productGroupCode ?? undefined,
            card.draft.isSet,
          );
          assertCrptEnvironment(scope);
          const attributeId = Number(permit.attributeId);
          if (!model.some((x) => x.id === attributeId))
            throw new Error('Выбранный тип РД отсутствует в атрибутивной модели товара.');
          const result = await catalogApiService.update(tracked.id, {
            ...card.draft,
            requestId: crypto.randomUUID(),
            sendToModeration: false,
            attributes: [
              ...card.draft.attributes.filter(
                (x) =>
                  x.id !== attributeId ||
                  (x.gtin && x.gtin.padStart(14, '0') !== card.gtin.padStart(14, '0')),
              ),
              {
                id: attributeId,
                value: `${permit.number.trim()}:::${permit.date}`,
                valueType: null,
              },
            ],
          });
          assertCrptEnvironment(scope);
          setOutcomes((value) => [
            ...value,
            {
              gtin: row.gtin,
              message:
                result.state === 'Processing'
                  ? 'РД отправлен. Дождитесь обработки в НК.'
                  : result.error || 'Результат требует проверки',
              error: !['Processing', 'Accepted'].includes(result.state),
            },
          ]);
        } catch (e) {
          assertCrptEnvironment(scope);
          setOutcomes((value) => [
            ...value,
            {
              gtin: row.gtin,
              message: e instanceof Error ? e.message : 'Не удалось добавить РД.',
              error: true,
              failure: e instanceof Error ? e : undefined,
            },
          ]);
        }
      }
      await refresh();
    },
  });
  const onDialogDone = () => {
    setConfirmation(null);
    setConfirmSign(false);
  };
  const locked = busy || action.isPending || bulk.isPending || addPermit.isPending;
  const canConfirm =
    confirmation === 'Sign'
      ? canSignSelected && confirmSign
      : confirmation === 'Moderate' && canModerateSelected;
  const cabinet =
    environment === 'sandbox'
      ? 'https://markirovka.sandbox.crptech.ru/'
      : 'https://markirovka.crpt.ru/';
  function onSaved(receipt: CatalogSubmission) {
    setEditor(null);
    setDirty(false);
    setDetail({ id: receipt.id });
    clearSelection();
  }
  return (
    <div className="crpt-console">
      <Tabs
        value={tab}
        onChange={(_, value: string) => {
          if (locked) return;
          setHistoryDraftOnly(false);
          setTab(value);
        }}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label="Разделы ЗNAK.CRPT"
        className="crpt-console-tabs"
      >
        <Tab value="products" label="Каталог товаров" />
        <Tab value="history" label="Журнал операций" />
        <Tab value="batch" label={`Массовое создание${batch.length ? ` · ${batch.length}` : ''}`} />
        <Tab value="permits" label="Разрешительные документы" />
        <Tab value="access" label="Субаккаунты" />
        <Tab value="references" label="Справочники НК" />
        <Tab value="deletion" label="Удаление карточек" />
      </Tabs>
      {tab === 'products' && (
        <>
          <div className="crpt-catalog-intro">
            <div>
              <h2>Ваши товары в Национальном каталоге</h2>
              <p>Создавайте карточки, проверяйте статусы и управляйте выбранными товарами.</p>
            </div>
            <Chip label="Синхронизация с НК" variant="outlined" size="small" />
          </div>
          <section className="crpt-panel">
            <div className="crpt-toolbar crpt-main-toolbar">
              <Button
                variant="contained"
                startIcon={<AddRounded />}
                disabled={locked}
                onClick={() => startEditor({ title: 'Новая карточка товара' })}
              >
                Создать новую позицию
              </Button>
              <Button
                variant="outlined"
                endIcon={<ExpandMoreRounded />}
                disabled={!selected.length || locked}
                onClick={(e) => setActionMenu(e.currentTarget)}
              >
                Действия{selected.length ? ` · ${selected.length}` : ''}
              </Button>
              <Button
                variant={signingOnly ? 'contained' : 'outlined'}
                aria-pressed={signingOnly}
                disabled={locked}
                onClick={() => {
                  setDetailStatus(signingOnly ? 'all' : 'notsigned');
                  clearSelection();
                }}
              >
                {awaitingSignatureLabel}
              </Button>
              <Button
                variant="outlined"
                disabled={locked}
                onClick={() => {
                  setHistoryDraftOnly(true);
                  setTab('history');
                }}
              >
                Черновики
              </Button>
              <div className="crpt-toolbar-spacer" />
              <Button
                startIcon={<RefreshRounded />}
                disabled={isLoadingProducts || locked}
                onClick={() => void refresh()}
              >
                Запросить список карточек
              </Button>
              <Button
                startIcon={<DownloadRounded />}
                disabled={!selected.length || locked}
                onClick={() => action.mutate({ kind: 'export' })}
              >
                Экспорт XLSX
              </Button>
              <Button
                aria-label="Настроить столбцы"
                onClick={(e) => setColumnMenu(e.currentTarget)}
              >
                <ViewColumnOutlined />
              </Button>
            </div>
            <Menu anchorEl={actionMenu} open={!!actionMenu} onClose={() => setActionMenu(null)}>
              {[
                [
                  'Открыть / редактировать',
                  () => action.mutate({ kind: 'open' }),
                  selected.length !== 1,
                ],
                [
                  'Создать подобный товар',
                  () => action.mutate({ kind: 'similar' }),
                  selected.length !== 1,
                ],
                [
                  'Создать набор',
                  () => action.mutate({ kind: 'set' }),
                  !selected.length || selected.some((x) => !x.gtin),
                ],
                ...(canModerateSelected
                  ? [['Отправить на модерацию', () => setConfirmation('Moderate'), false]]
                  : []),
                ...(canSignSelected
                  ? [['Подписать и опубликовать', () => setConfirmation('Sign'), false]]
                  : []),
                ['Предоставить доступ другой компании', () => setTab('access'), !selected.length],
                ['Добавить разрешительный документ', () => setPermitOpen(true), !selected.length],
              ].map(([label, callback, disabled]) => (
                <MenuItem
                  key={String(label)}
                  disabled={Boolean(disabled)}
                  onClick={() => {
                    setActionMenu(null);
                    (callback as () => void)();
                  }}
                >
                  {String(label)}
                </MenuItem>
              ))}
            </Menu>
            <Menu anchorEl={columnMenu} open={!!columnMenu} onClose={() => setColumnMenu(null)}>
              {columns.map(([key, label]) => (
                <MenuItem
                  key={key}
                  onClick={() =>
                    setVisibleColumns((value) =>
                      value.includes(key)
                        ? value.length > 1
                          ? value.filter((x) => x !== key)
                          : value
                        : [...value, key],
                    )
                  }
                >
                  <Checkbox checked={visibleColumns.includes(key)} />
                  {label}
                </MenuItem>
              ))}
            </Menu>
            <div className="crpt-filters">
              <TextField
                select
                size="small"
                label="Статус в НК"
                value={filters.status ?? 'all'}
                onChange={(e) => {
                  setFilters((value) => ({
                    ...value,
                    status:
                      e.target.value === 'all'
                        ? undefined
                        : (e.target.value as CatalogProductFilters['status']),
                  }));
                  setPage(1);
                  clearSelection();
                }}
              >
                <MenuItem value="all">Все статусы</MenuItem>
                <MenuItem value="published">Опубликованные</MenuItem>
                <MenuItem value="draft">Черновики ЧЗ и модерация</MenuItem>
                <MenuItem value="archived">В архиве</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Состояние карточки"
                value={detailStatus}
                onChange={(e) => {
                  setDetailStatus(e.target.value);
                  setPage(1);
                  clearSelection();
                }}
              >
                <MenuItem value="all">Все состояния</MenuItem>
                <MenuItem value="draft">Черновик в ЧЗ</MenuItem>
                <MenuItem value="moderation">На модерации</MenuItem>
                <MenuItem value="notsigned">{awaitingSignatureLabel}</MenuItem>
                <MenuItem value="errors">Требует изменений</MenuItem>
                <MenuItem value="published">Опубликована</MenuItem>
                <MenuItem value="archived">В архиве</MenuItem>
              </TextField>
              <TextField
                size="small"
                className="crpt-search"
                label="GTIN, название или бренд"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (gtinSearch) setGtinSearch('');
                  if (filters.search) {
                    setFilters((value) => ({ ...value, search: undefined }));
                    setPage(1);
                  }
                  clearSelection();
                }}
                helperText={
                  signingList
                    ? 'Название и бренд — среди загруженных карточек. GTIN можно искать по всему НК.'
                    : 'Введите название, бренд или GTIN и нажмите «Найти» для поиска по всему каталогу.'
                }
                InputProps={{
                  startAdornment: <SearchRounded fontSize="small" sx={{ mr: 1, opacity: 0.5 }} />,
                }}
              />
              <Button
                disabled={
                  locked || lookup.isFetching || !search.trim() || (signingList && !searchByGtin)
                }
                onClick={() => {
                  if (searchByGtin) setGtinSearch(search.trim());
                  else setFilters((value) => ({ ...value, search: search.trim() }));
                  setPage(1);
                  clearSelection();
                }}
              >
                {searchByGtin || !search.trim() ? 'Найти GTIN в НК' : 'Найти в НК'}
              </Button>
              <TextField
                size="small"
                label="Обновлены с"
                type="date"
                value={filters.fromDate}
                InputLabelProps={{ shrink: true }}
                onChange={(e) => {
                  setFilters((value) => ({ ...value, fromDate: e.target.value }));
                  setPage(1);
                  clearSelection();
                }}
              />
              <TextField
                size="small"
                label="Обновлены по"
                type="date"
                value={filters.toDate}
                InputLabelProps={{ shrink: true }}
                onChange={(e) => {
                  setFilters((value) => ({ ...value, toDate: e.target.value }));
                  setPage(1);
                  clearSelection();
                }}
              />
            </div>
            {(isLoadingProducts || action.isPending || bulk.isPending || addPermit.isPending) && (
              <LinearProgress
                aria-label={signingList ? 'Поиск карточек для подписания' : undefined}
              />
            )}
            {(gtinSearch || filters.search) && (
              <Alert severity="info">
                {gtinSearch
                  ? 'Поиск указанных GTIN по всему каталогу.'
                  : 'Поиск по всему каталогу за выбранный период.'}{' '}
                <Button
                  size="small"
                  onClick={() => {
                    setGtinSearch('');
                    setFilters((value) => ({ ...value, search: undefined }));
                    setPage(1);
                    setSearch('');
                  }}
                >
                  Вернуться к списку
                </Button>
              </Alert>
            )}
            {lookup.isError && gtinSearch && <Alert severity="error">{lookup.error.message}</Alert>}
            {addPermit.isError && <Alert severity="error">{addPermit.error.message}</Alert>}
            {!gtinSearch && productQuery.isError && (
              <Alert severity="error">
                {productQuery.error.message}{' '}
                <Button
                  onClick={() =>
                    void (signingList && signingProducts.isFetchNextPageError
                      ? signingProducts.fetchNextPage()
                      : productQuery.refetch())
                  }
                >
                  Повторить
                </Button>
              </Alert>
            )}
            {action.isError && <Alert severity="error">{action.error.message}</Alert>}
            {bulk.isError && <Alert severity="error">{bulk.error.message}</Alert>}
            {!!selection.size && (
              <div className="crpt-selection">
                <strong>Выбрано {selection.size}</strong>
                <span>Выбор действует на текущей странице.</span>
                <Button size="small" onClick={clearSelection}>
                  Снять выделение
                </Button>
              </div>
            )}
            <div className="crpt-table-wrap">
              <table
                className="crpt-table crpt-card-register"
                aria-label="Карточки Национального каталога"
              >
                <thead>
                  <tr>
                    <th className="crpt-check-cell">
                      <Checkbox
                        size="small"
                        inputProps={{ 'aria-label': 'Выбрать все карточки на странице' }}
                        disabled={locked || !filtered.length}
                        checked={
                          !!filtered.length && filtered.every((x) => selection.has(x.goodId))
                        }
                        indeterminate={
                          filtered.some((x) => selection.has(x.goodId)) &&
                          !filtered.every((x) => selection.has(x.goodId))
                        }
                        onChange={(e) =>
                          setSelection(
                            e.target.checked ? new Set(filtered.map((x) => x.goodId)) : new Set(),
                          )
                        }
                      />
                      <div className="crpt-mobile-sort">
                        <TextField
                          select
                          size="small"
                          label="Сортировка"
                          value={sort}
                          onChange={(event) => {
                            setSort(event.target.value as Column);
                            setAscending(true);
                          }}
                        >
                          {columns.map(([key, label]) => (
                            <MenuItem key={key} value={key}>
                              {label}
                            </MenuItem>
                          ))}
                        </TextField>
                        <IconButton
                          aria-label={
                            ascending ? 'Сортировать по убыванию' : 'Сортировать по возрастанию'
                          }
                          onClick={() => setAscending(!ascending)}
                        >
                          {ascending ? <ArrowUpwardRounded /> : <ArrowDownwardRounded />}
                        </IconButton>
                      </div>
                    </th>
                    {columns
                      .filter(([key]) => visibleColumns.includes(key))
                      .map(([key, label]) => (
                        <th key={key}>
                          <button
                            type="button"
                            onClick={() => {
                              setSort(key);
                              setAscending(sort === key ? !ascending : true);
                            }}
                          >
                            {label}
                            {sort === key ? (
                              ascending ? (
                                <ArrowUpwardRounded />
                              ) : (
                                <ArrowDownwardRounded />
                              )
                            ) : null}
                          </button>
                        </th>
                      ))}
                    <th aria-label="Действия с карточкой" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const { canModerate, canSign } = catalogProviderActions(row);
                    const nextAction = canModerate ? 'Moderate' : canSign ? 'Sign' : undefined;
                    return (
                      <tr
                        key={row.goodId}
                        className={selection.has(row.goodId) ? 'crpt-row-selected' : ''}
                      >
                        <td className="crpt-check-cell">
                          <Checkbox
                            size="small"
                            inputProps={{ 'aria-label': `Выбрать ${row.gtin || row.name}` }}
                            checked={selection.has(row.goodId)}
                            disabled={locked}
                            onChange={(e) =>
                              setSelection((value) => {
                                const next = new Set(value);
                                if (e.target.checked) next.add(row.goodId);
                                else next.delete(row.goodId);
                                return next;
                              })
                            }
                          />
                        </td>
                        {visibleColumns.includes('gtin') && (
                          <td className="crpt-mono" data-label="GTIN">
                            {row.gtin || 'Назначается'}
                          </td>
                        )}
                        {visibleColumns.includes('name') && (
                          <td className="crpt-product-name crpt-card-title">{row.name}</td>
                        )}
                        {visibleColumns.includes('brand') && (
                          <td data-label="Бренд">{row.brand || '—'}</td>
                        )}
                        {visibleColumns.includes('tnved') && (
                          <td className="crpt-mono" data-label="ТН ВЭД">
                            {row.tnved || '—'}
                          </td>
                        )}
                        {visibleColumns.includes('status') && (
                          <td className="crpt-card-wide" data-label="Статус карточки">
                            <CatalogProductStatus product={row} />
                          </td>
                        )}
                        {visibleColumns.includes('updatedAt') && (
                          <td className="crpt-date" data-label="Обновление">
                            {row.updatedAt?.replace('T', ' ').slice(0, 16) || '—'}
                          </td>
                        )}
                        <td className="crpt-card-wide crpt-card-actions">
                          <div className="flex items-center gap-1">
                            {row.gtin && nextAction && (
                              <Button
                                size="small"
                                variant="outlined"
                                disabled={locked}
                                onClick={() =>
                                  action.mutate({
                                    kind: 'open',
                                    product: row,
                                    focusAction: nextAction,
                                  })
                                }
                              >
                                {nextAction === 'Moderate'
                                  ? 'Отправить на модерацию'
                                  : 'Подписать и опубликовать'}
                              </Button>
                            )}
                            <Button
                              size="small"
                              disabled={locked || !row.gtin}
                              onClick={() => action.mutate({ kind: 'open', product: row })}
                            >
                              Открыть
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!filtered.length &&
              !isLoadingProducts &&
              !(gtinSearch ? lookup.isError : productQuery.isError) && (
                <div className="crpt-empty">
                  <Inventory2Outlined />
                  <h3>
                    {signingOnly
                      ? search && signingProducts.hasNextPage && signingList
                        ? 'Среди загруженных карточек совпадений нет'
                        : 'Нет карточек, ожидающих подписания'
                      : search || detailStatus !== 'all'
                        ? 'На этой странице совпадений нет'
                        : 'Здесь будут ваши карточки'}
                  </h3>
                  {!signingOnly && (
                    <>
                      <p>
                        {search || detailStatus !== 'all'
                          ? 'Измените фильтры или перейдите на другую страницу.'
                          : 'Создайте новую позицию или запросите актуальный список из Национального каталога.'}
                      </p>
                      <Button
                        variant="outlined"
                        onClick={() => startEditor({ title: 'Новая карточка товара' })}
                      >
                        Создать карточку
                      </Button>
                    </>
                  )}
                </div>
              )}
            <div className="crpt-pagination">
              <span>
                {signingOnly ? 'Найдено' : 'На странице'}: {filtered.length}
                {!gtinSearch &&
                !signingList &&
                products.data?.total !== null &&
                products.data?.total !== undefined
                  ? ` · Всего в НК: ${products.data.total}`
                  : ''}
              </span>
              {signingList && signingProducts.hasNextPage && (
                <Button
                  variant="outlined"
                  disabled={signingProducts.isFetching || locked}
                  onClick={() => void signingProducts.fetchNextPage()}
                >
                  Показать ещё
                </Button>
              )}
              {!gtinSearch && !signingList && (
                <div>
                  <Button
                    aria-label="Предыдущая страница карточек"
                    disabled={page === 1 || products.isFetching || locked}
                    onClick={() => {
                      setPage((x) => x - 1);
                      clearSelection();
                    }}
                  >
                    <ChevronLeftRounded />
                  </Button>
                  <span>Страница {page}</span>
                  <Button
                    aria-label="Следующая страница карточек"
                    disabled={!products.data?.hasNextPage || products.isFetching || locked}
                    onClick={() => {
                      setPage((x) => x + 1);
                      clearSelection();
                    }}
                  >
                    <ChevronRightRounded />
                  </Button>
                </div>
              )}
            </div>
          </section>
          {!!outcomes.length && (
            <section className="crpt-panel crpt-outcomes">
              <h3>Результаты действий</h3>
              {outcomes.map((row, i) => (
                <Alert key={i} severity={row.error ? 'warning' : 'success'}>
                  <strong>{row.gtin}</strong> · {row.message}
                  {row.failure && <CatalogErrorDetails error={row.failure} />}
                </Alert>
              ))}
            </section>
          )}
          <div className="crpt-catalog-help">
            <ContentCopyOutlined />
            <p>
              Для создания по образцу выберите одну карточку и нажмите «Действия → Создать подобный
              товар». Новой карточке потребуется новый GTIN.
            </p>
          </div>
        </>
      )}
      <div hidden={tab !== 'batch'}>
        <CrptBatchPanel
          companyId={companyId}
          cards={batch}
          onChange={setBatch}
          onAdd={() => startEditor({ title: 'Добавить карточку в пакет', batch: true })}
          onBusyChange={setChildBusy}
        />
      </div>
      {tab === 'references' && <CrptCatalogReferences selected={selected} />}
      {tab === 'permits' && (
        <div className="crpt-panel">
          <CatalogPermitsPanel companyId={companyId} />
          <Alert severity="info">
            Чтобы внести РД в товар, откройте карточку в каталоге и заполните поля разрешительной
            документации. Декларация и сертификат имеют отдельные поля номера и даты.
          </Alert>
        </div>
      )}
      {tab === 'access' && (
        <CrptAccessPanel
          selectedGtins={selected.map((x) => x.gtin)}
          selectedThumbprint={selectedThumbprint}
          onBusyChange={setChildBusy}
        />
      )}
      {tab === 'history' && (
        <div className="crpt-panel">
          <CatalogSubmissionHistory
            companyId={companyId}
            initialDraftOnly={historyDraftOnly}
            onOpen={(id, retry) => {
              setDirty(false);
              setDetail({ id, retry });
            }}
          />
        </div>
      )}
      {tab === 'deletion' && (
        <section className="crpt-panel crpt-deletion">
          <h2>Удаление карточек из Национального каталога</h2>
          <p>По инструкции ЧЗ удаление выполняется в кабинете через импорт официального шаблона.</p>
          <Alert severity="info">
            Откройте «Национальный каталог → Товары → Импорт → Удаление карточек», выгрузите шаблон,
            заполните его и загрузите в Честный знак.
          </Alert>
          <h3>Перед отправкой проверьте условия</h3>
          <ul>
            <li>Карточка принадлежит вашей организации, не опубликована и не заблокирована.</li>
            <li>По ней не заказывались коды маркировки, отсутствует регистрация в ГС1 РУС.</li>
            <li>Карточка не входит в набор, который был опубликован или отправлен на модерацию.</li>
            <li>
              За последние 24 часа запрос на удаление не отправлялся; после запроса карточка не
              изменялась.
            </li>
          </ul>
          <p>
            Окончательное решение и результат обработки отображаются в кабинете ЧЗ. Для
            опубликованных и трансграничных карточек действуют ограничения.
          </p>
          <div className="crpt-toolbar">
            <Button
              variant="contained"
              component="a"
              href={cabinet}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNewRounded />}
            >
              Открыть {environment === 'sandbox' ? 'песочницу ЧЗ' : 'кабинет ЧЗ'}
            </Button>
            <Button
              disabled={!selected.length}
              onClick={() =>
                exportSheet('ЗNAK-CRPT-GTIN-для-сверки.xlsx', [
                  ['GTIN'],
                  ...selected.map((x) => [x.gtin]),
                ])
              }
            >
              Скачать выбранные GTIN для сверки
            </Button>
          </div>
          <small>
            Выгрузка GTIN служит для сверки. Для отправки используйте официальный шаблон из
            кабинета.
          </small>
        </section>
      )}
      <Dialog
        open={!!editor || !!detail}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogContent className="crpt-editor-dialog sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{editor?.title || 'Карточка товара'}</DialogTitle>
            <DialogDescription>
              {editor?.title.includes('подобный')
                ? 'Характеристики перенесены. Укажите новый GTIN и проверьте данные товара.'
                : `Национальный каталог · ${environment === 'sandbox' ? 'песочница ЧЗ' : 'рабочий контур'}`}
            </DialogDescription>
          </DialogHeader>
          {editor ? (
            !groups.data && groups.isError ? (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" onClick={() => void groups.refetch()}>
                    Повторить
                  </Button>
                }
              >
                {groups.error.message}
              </Alert>
            ) : groups.isPending ? (
              <LinearProgress />
            ) : (
              <CatalogCardForm
                key={editor.title}
                companyId={companyId}
                productGroups={groups.data ?? []}
                initialCard={editor.card}
                onDirtyChange={setDirty}
                onBusyChange={setFormBusy}
                onSubmitted={onSaved}
                onStage={
                  editor.batch
                    ? (request) => {
                        setBatch((value) => [...value, request]);
                        setDirty(false);
                        setEditor(null);
                      }
                    : undefined
                }
              />
            )
          ) : (
            detail && (
              <CatalogCardWorkflow
                key={detail.id}
                companyId={companyId}
                submissionId={detail.id}
                initialEditorOpen={detail.retry}
                focusAction={detail.focusAction}
                selectedThumbprint={selectedThumbprint}
                productGroups={groups.data ?? []}
                onDirtyChange={setDirty}
                onBusyChange={setFormBusy}
                onOpenHistory={onOpenHistory}
              />
            )
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Закрыть без сохранения?</AlertDialogTitle>
            <AlertDialogDescription>
              Несохранённые изменения карточки будут потеряны.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Продолжить редактирование</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDirty(false);
                setEditor(null);
                setDetail(null);
                setDiscard(false);
              }}
            >
              Закрыть карточку
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={!!confirmation}
        onOpenChange={(value) => {
          if (!value) onDialogDone();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmation === 'Sign'
                ? 'Подписать выбранные карточки?'
                : 'Отправить карточки на модерацию?'}
            </DialogTitle>
            <DialogDescription>
              Выбрано товаров: {selected.length}. Контур:{' '}
              {environment === 'sandbox' ? 'песочница ЧЗ' : 'промышленный'}.
            </DialogDescription>
          </DialogHeader>
          <p className="crpt-mono">{selected.map((x) => x.gtin).join(', ')}</p>
          {confirmation === 'Sign' && (
            <FormControlLabel
              control={
                <Checkbox
                  checked={confirmSign}
                  onChange={(e) => setConfirmSign(e.target.checked)}
                />
              }
              label="Подтверждаю сведения выбранных карточек и согласен на их публикацию"
            />
          )}
          <Button
            variant="contained"
            disabled={!canConfirm || locked}
            onClick={() => confirmation && bulk.mutate(confirmation)}
          >
            {confirmation === 'Sign' ? 'Подписать и опубликовать' : 'Отправить на модерацию'}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={permitOpen} onOpenChange={setPermitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Добавить РД в выбранные карточки</DialogTitle>
            <DialogDescription>
              Товаров: {selected.length}. Ранее заполненное значение выбранного типа документа будет
              заменено. Остальные типы РД сохраняются.
            </DialogDescription>
          </DialogHeader>
          <TextField
            select
            size="small"
            label="Тип разрешительного документа"
            value={permit.attributeId}
            onChange={(e) => setPermit((value) => ({ ...value, attributeId: e.target.value }))}
          >
            <MenuItem value="23557">Декларация о соответствии</MenuItem>
            <MenuItem value="23561">Сертификат соответствия</MenuItem>
            <MenuItem value="23555">Регистрационное удостоверение</MenuItem>
            <MenuItem value="23890">Регистрационное удостоверение в госреестре</MenuItem>
          </TextField>
          <TextField
            size="small"
            label="Номер РД"
            value={permit.number}
            onChange={(e) => setPermit((value) => ({ ...value, number: e.target.value }))}
          />
          <TextField
            size="small"
            type="date"
            label="Дата регистрации РД"
            InputLabelProps={{ shrink: true }}
            value={permit.date}
            onChange={(e) => setPermit((value) => ({ ...value, date: e.target.value }))}
          />
          <Button
            variant="contained"
            disabled={!permit.number.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(permit.date)}
            onClick={() => addPermit.mutate()}
          >
            Внести РД в {selected.length} карточки
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
