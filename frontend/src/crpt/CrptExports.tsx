import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  TextField,
} from '@mui/material';
import { providerId, trueApi, downloadExport, type ProviderRow } from './trueApi';
import { ProviderResult } from './ProviderResult';

type Definition = {
  kind: string;
  fields: { name: string; required: boolean; type: string }[];
  supportsXlsx: boolean;
  supportsRussianColumns: boolean;
};
type List = { list: ProviderRow[] };
const names: Record<string, string> = {
  DOCUMENTS_ERRORS: 'Ошибки обработки документов',
  FILTERED_CIS_REPORT: 'Коды участника',
  VSD_BALANCES_REPORT: 'Остатки по ВСД',
  CIS_ACS: 'Движение кодов по агентской схеме',
  ACS_DOCUMENTS: 'Документы по агентской схеме',
  VIOLATIONS: 'Отклонения',
  'ppr-1955-1-gismt': 'Оптовые и розничные продажи',
  'ppr-1955-2-gismt': 'Оборачиваемость товара',
  'ppr-1955-3-gismt': 'Розничные продажи по адресам',
  'ppr-1955-4-gismt': 'Средневзвешенная цена по GTIN',
  'ppr-1955-5-gismt': 'GTIN без производителя',
  'receipt-error': 'Ошибки в чеках',
  'upd-error': 'Ошибки в УПД',
  'product-cards': 'Карточки товаров',
  'brand-2-inn': 'Товарные знаки',
  'put-in-circulation-gismt': 'Ввод в оборот',
  'put-in-circulation-gismt-mod': 'Ввод в оборот по местам деятельности',
  'participant_remains-gismt': 'Остатки товаров',
  'virtual-warehouse': 'Виртуальный склад',
  taxes: 'Акцизы',
  'check-doc-excise': 'Расчёт акциза',
  'emitted-applied-cis-gismt': 'Эмиссия и нанесение КМ',
  'paid-cis-gismt': 'Начисления за КМ',
  'abnormal-prices-gismt': 'Аномальные цены',
  'transfer-report-gismt': 'Переданные товары',
  'gismt-participant-withdrawal-circulation': 'Вывод из оборота',
  'agents-sales-gismt': 'Продажи агентов',
  'rd-gismt': 'Разрешительные документы',
  'document-error-gismt': 'Ошибки прямой подачи',
  'outgoing-documents-gismt': 'Исходящие документы',
  'bad-rd-gismt': 'Недействительные разрешительные документы',
  'status-and-list-rd-gismt': 'Статусы разрешительных документов',
};
const size = 20;
export function CrptExports({
  productGroup,
  onDirty,
}: {
  productGroup: string;
  onDirty: (value: boolean) => void;
}) {
  const [kind, setKind] = useState('');
  const [filters, setFilters] = useState('');
  const [documentIds, setDocumentIds] = useState('');
  const [gtin, setGtin] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [xlsx, setXlsx] = useState(false);
  const [russian, setRussian] = useState(false);
  const [dataset, setDataset] = useState('MISSING_RD_BY_INN');
  const [task, setTask] = useState('');
  const [page, setPage] = useState(0);
  const [partPage, setPartPage] = useState(0);
  const scope = { productGroup };
  const catalog = useQuery({
    queryKey: ['true-catalog', productGroup],
    queryFn: ({ signal }) => trueApi<Definition[]>('exports/catalog', scope, undefined, signal),
  });
  const definition = catalog.data?.find((row) => row.kind === kind) ?? catalog.data?.[0];
  const selected = definition?.kind ?? '';
  const dates = ['ACS_DOCUMENTS', 'CIS_ACS', 'VIOLATIONS', 'FILTERED_CIS_REPORT'].includes(
    selected,
  );
  const tasks = useQuery({
    queryKey: ['true-tasks', productGroup, page],
    queryFn: ({ signal }) => trueApi<List>('exports', { ...scope, page, size }, undefined, signal),
  });
  const path = task ? 'exports/' + providerId(task) : '';
  const results = useQuery({
    queryKey: ['true-results', productGroup, task, partPage],
    enabled: !!task,
    queryFn: ({ signal }) =>
      trueApi<List>(path + '/results', { ...scope, page: partPage, size }, undefined, signal),
  });
  const choose = (id: string) => {
    setTask(id);
    setPartPage(0);
  };
  const operation = useMutation({
    mutationFn: async (action: string) => {
      if (action === 'quota') return trueApi('exports/quota', { ...scope, kind: selected });
      if (action === 'statistics')
        return trueApi('exports/statistics', undefined, { ...scope, dataset });
      if (action === 'detail') return trueApi(path, scope);
      let params: unknown;
      try {
        params = JSON.parse(filters.trim() || '{}');
      } catch {
        throw new Error('Проверьте синтаксис фильтров JSON.');
      }
      if (!params || typeof params !== 'object' || Array.isArray(params))
        throw new Error('Укажите фильтры в виде объекта JSON.');
      return trueApi('exports', undefined, {
        ...scope,
        kind: selected,
        documentIds: selected === 'DOCUMENTS_ERRORS' ? documentIds.trim().split(/\s+/) : undefined,
        gtin: gtin.trim() || undefined,
        status: status.trim().toUpperCase() || undefined,
        filters: params,
        dateFrom: (dates && from) || undefined,
        dateTo: (dates && to) || undefined,
        downloadFormat: xlsx ? 'XLSX' : undefined,
        russianColumns: russian || undefined,
      });
    },
    onSuccess: (response, action) => {
      if (action === 'create') {
        onDirty(false);
        setPage(0);
        void tasks.refetch();
        if (typeof response.id === 'string') choose(response.id);
      }
    },
  });
  const file = useMutation({
    mutationFn: async ({
      row,
      remove,
      part,
    }: {
      row: ProviderRow;
      remove?: boolean;
      part?: string;
    }) => {
      const id = String(row.id);
      const base = path + '/results/' + providerId(id);
      const query = { ...scope, page: partPage, size };
      if (remove) {
        await trueApi(base + '/delete', undefined, { ...query, confirmResultId: id });
        await results.refetch();
      } else
        await downloadExport(
          base + '/file',
          {
            ...query,
            filePartId: part,
            downloadFormat: row.downloadFormat === 'XLSX' ? 'XLSX' : undefined,
          },
          'export-' + id + (part ? '-' + part : '') + '.zip',
        );
    },
  });
  const busy = operation.isPending || file.isPending;
  const error = catalog.error ?? tasks.error ?? results.error ?? operation.error ?? file.error;
  const list = tasks.data?.list ?? [];
  const files = results.data?.list ?? [];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <TextField
          select
          size="small"
          label="Вид выгрузки"
          disabled={!definition || busy}
          value={selected}
          onChange={(e) => {
            setKind(e.target.value);
            setFilters('');
            setDocumentIds('');
            setGtin('');
            setStatus('');
            setFrom('');
            setTo('');
            setXlsx(false);
            setRussian(false);
            operation.reset();
            onDirty(false);
          }}
        >
          {!definition && <MenuItem value="">Выберите вид выгрузки</MenuItem>}
          {catalog.data?.map((item) => (
            <MenuItem key={item.kind} value={item.kind}>
              {names[item.kind] ?? item.kind}
            </MenuItem>
          ))}
        </TextField>
        <div className="crpt-toolbar">
          <Button disabled={!definition || busy} onClick={() => operation.mutate('quota')}>
            Проверить квоту
          </Button>
          {definition?.supportsXlsx && (
            <FormControlLabel
              control={<Checkbox checked={xlsx} onChange={(_, value) => setXlsx(value)} />}
              label="XLSX"
            />
          )}
          {definition?.supportsRussianColumns && (
            <FormControlLabel
              control={<Checkbox checked={russian} onChange={(_, value) => setRussian(value)} />}
              label="Заголовки на русском"
            />
          )}
        </div>
        {selected === 'FILTERED_CIS_REPORT' && (
          <>
            <TextField
              size="small"
              label="GTIN"
              value={gtin}
              disabled={busy}
              inputProps={{ maxLength: 14, inputMode: 'numeric' }}
              onChange={(event) => {
                setGtin(event.target.value);
                onDirty(true);
              }}
            />
            <TextField
              size="small"
              label="Статус КИ"
              placeholder="INTRODUCED"
              value={status}
              disabled={busy}
              onChange={(event) => {
                setStatus(event.target.value);
                onDirty(true);
              }}
            />
          </>
        )}
        {dates && (
          <>
            <TextField
              type="date"
              disabled={busy}
              size="small"
              label="Дата с"
              InputLabelProps={{ shrink: true }}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                onDirty(true);
              }}
            />
            <TextField
              type="date"
              disabled={busy}
              size="small"
              label="Дата по"
              InputLabelProps={{ shrink: true }}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                onDirty(true);
              }}
            />
          </>
        )}
      </div>
      {selected === 'DOCUMENTS_ERRORS' ? (
        <TextField
          fullWidth
          required
          multiline
          minRows={2}
          label="Идентификаторы документов"
          helperText="По одному идентификатору ГИС МТ на строку."
          disabled={busy}
          value={documentIds}
          onChange={(e) => {
            setDocumentIds(e.target.value);
            onDirty(true);
            operation.reset();
          }}
        />
      ) : (
        !!definition?.fields.length && (
          <TextField
            multiline
            minRows={2}
            fullWidth
            label="Фильтры выгрузки в JSON"
            value={filters}
            disabled={busy}
            onChange={(e) => {
              setFilters(e.target.value);
              onDirty(true);
              operation.reset();
            }}
            placeholder="{}"
            helperText={definition.fields
              .filter(
                (f) =>
                  selected !== 'FILTERED_CIS_REPORT' || !['status', 'includeGtin'].includes(f.name),
              )
              .map((f) => f.name + (f.required ? ' *' : ''))
              .join(', ')}
          />
        )
      )}
      <div className="crpt-toolbar">
        <Button
          variant="contained"
          disabled={!definition || busy || (selected === 'DOCUMENTS_ERRORS' && !documentIds.trim())}
          onClick={() => operation.mutate('create')}
        >
          Создать выгрузку
        </Button>
        <TextField
          select
          size="small"
          label="Статистика"
          value={dataset}
          disabled={busy}
          onChange={(e) => setDataset(e.target.value)}
          sx={{ minWidth: 225 }}
        >
          <MenuItem value="MISSING_RD_BY_INN">GTIN без документов</MenuItem>
          <MenuItem value="RD_STATUS_BY_INN">Статусы разрешений</MenuItem>
          <MenuItem value="ANALYTICAL_VIOLATIONS_NAMES">Виды отклонений</MenuItem>
        </TextField>
        <Button disabled={busy} onClick={() => operation.mutate('statistics')}>
          Получить статистику
        </Button>
      </div>
      {error && <Alert severity="error">{error.message}</Alert>}
      {operation.data && <ProviderResult data={operation.data} />}
      {(busy || tasks.isFetching || results.isFetching || catalog.isFetching) && <LinearProgress />}
      <div className="crpt-panel-heading">
        <h2>Задания на выгрузку</h2>
        <Button
          disabled={busy}
          onClick={() => {
            void tasks.refetch();
            if (task) void results.refetch();
            if (catalog.isError) void catalog.refetch();
          }}
        >
          Обновить
        </Button>
      </div>
      {tasks.isSuccess && !list.length && <p>На этой странице заданий нет.</p>}
      {list.map((row) => (
        <div key={String(row.id)} className="crpt-toolbar">
          <Button
            variant={row.id === task ? 'contained' : 'outlined'}
            disabled={busy}
            onClick={() => {
              choose(String(row.id));
              operation.reset();
              file.reset();
            }}
          >
            {String(row.name ?? row.id)}
          </Button>
          <span>
            {String(row.currentStatus ?? '')} · {String(row.createDate ?? '')}
          </span>
        </div>
      ))}
      <Pager
        page={page}
        count={list.length}
        disabled={busy}
        change={(p) => {
          choose('');
          setPage(p);
        }}
      />
      {task && (
        <>
          <div className="crpt-toolbar">
            <h3>Результаты задания {task}</h3>
            <Button onClick={() => operation.mutate('detail')} disabled={busy}>
              Подробнее
            </Button>
          </div>
          {results.isSuccess && !files.length && <p>Файлы ещё не сформированы.</p>}
          {files.map((row) => {
            const parts = Array.isArray(row.resultFileParts)
              ? (row.resultFileParts as ProviderRow[])
              : [];
            const available = row.available === 'AVAILABLE';
            return (
              <div className="crpt-toolbar" key={String(row.id)}>
                <span>
                  {String(row.id)} ·{' '}
                  {available ? 'Готов' : String(row.downloadStatus ?? 'В обработке')}
                </span>
                {available && (
                  <>
                    <Button disabled={busy} onClick={() => file.mutate({ row })}>
                      Скачать ZIP
                    </Button>
                    {parts.map((part, index) => (
                      <Button
                        disabled={busy}
                        key={String(part.id)}
                        onClick={() => file.mutate({ row, part: String(part.id) })}
                      >
                        Часть {String(part.fileNumber ?? index + 1)}
                      </Button>
                    ))}
                    <Button
                      color="error"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Безвозвратно удалить файл выгрузки ' + String(row.id) + ' из ГИС МТ?',
                          )
                        )
                          file.mutate({ row, remove: true });
                      }}
                    >
                      Удалить файл
                    </Button>
                  </>
                )}
              </div>
            );
          })}
          <Pager page={partPage} count={files.length} disabled={busy} change={setPartPage} />
        </>
      )}
    </div>
  );
}
function Pager({
  page,
  count,
  disabled,
  change,
}: {
  page: number;
  count: number;
  disabled: boolean;
  change: (page: number) => void;
}) {
  if (!page && count < size) return null;
  return (
    <div className="crpt-toolbar">
      <Button disabled={!page || disabled} onClick={() => change(page - 1)}>
        Назад
      </Button>
      <span>Страница {page + 1}</span>
      <Button disabled={count < size || disabled} onClick={() => change(page + 1)}>
        Далее
      </Button>
    </div>
  );
}
