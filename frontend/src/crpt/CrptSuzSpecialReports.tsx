import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  TextField,
} from '@mui/material';
import { PRODUCT_GROUP_LABELS } from '../marking/components/honest-sign/constants';
import { normalizeDataMatrixCode } from '../marking/lib/honest-sign/codeNormalization';
import { cryptoProSignatureService } from '../marking/lib/honest-sign/cryptoProSignatureService';
import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import { assertMarkingScope, captureMarkingScope } from '../marking/lib/workspace-scope';
import { utilisationHistoryKey } from './CrptUtilisationHistory';
import type { CrptEnvironment } from './environment';
import { turnoverApi } from './turnoverApi';
import type { TurnoverReceipt } from './turnover';

const kinds = {
  RESORT: { label: 'Пересорт', groups: ['beer'] },
  DIVISIONMARK: { label: 'Нанесение после разделения', groups: ['radio'] },
  REMARK: { label: 'Перемаркировка', groups: ['chemistry'] },
  SPLITMARK: {
    label: 'Нанесение после расформирования набора',
    groups: ['chemistry', 'radio', 'toys'],
  },
  DROPOUT: { label: 'Отбраковка кодов', groups: null },
  AGGREGATION: { label: 'Агрегация в СУЗ', groups: null },
  SURPLUS_POSTING: { label: 'Принятие КИ к учёту', groups: ['beer'] },
};
const dropoutReasons = {
  DEFECT: 'Брак',
  EXPIRY: 'Истёк срок годности',
  QA_SAMPLES: 'Лабораторные образцы',
  PRODUCT_RECALL: 'Отзыв с рынка',
  COMPLAINTS: 'Рекламации',
  PRODUCT_TESTING: 'Тестирование продукта',
  DEMO_SAMPLES: 'Демонстрационные образцы',
  OTHER: 'Другие причины',
  DAMAGE_LOSS: 'Утрата товаров',
  DESTRUCTION: 'Уничтожение товаров',
  LIQUIDATION: 'Ликвидация предприятия',
  CONFISCATION: 'Конфискация товаров',
  OWN_USE_EXCISE: 'Собственные нужды с уплатой акциза',
};
type Kind = keyof typeof kinds;
const emptyUnit = () => ({ id: crypto.randomUUID(), parent: '', codes: '', capacity: '' });
type Unit = ReturnType<typeof emptyUnit>;

function buildAggregationUnits(units: Unit[]) {
  const parents = new Set<string>();
  const contents = new Set<string>();
  const result = units.map(({ parent, codes, capacity }, index) => {
    const serial = parent.trim();
    if (!serial || parents.has(serial))
      throw new Error(`Укажите уникальный код агрегата в строке ${index + 1}.`);
    parents.add(serial);
    const values = readCodes(codes);
    const max = capacity ? Number(capacity) : values.length;
    if (!Number.isInteger(max) || max < values.length || max > 2147483647)
      throw new Error(`Вместимость агрегата ${serial} должна быть не меньше числа вложений.`);
    for (const code of values) {
      if (contents.has(code)) throw new Error('Вложенный код повторяется в отчёте.');
      if (code.includes('\x1e')) throw new Error('Каждое вложение укажите отдельной строкой.');
      contents.add(code);
    }
    return {
      unitSerialNumber: serial,
      aggregationType: 'AGGREGATION',
      aggregatedItemsCount: values.length,
      aggregationUnitCapacity: max,
      sntins: values,
    };
  });
  if (contents.size > 30_000) throw new Error('В одном отчёте допускается до 30 000 вложений.');
  if (result.some((unit) => contents.has(unit.unitSerialNumber)))
    throw new Error('Код агрегата встречается среди вложений отчёта.');
  return result;
}
type SpecialReceipt = Omit<TurnoverReceipt, 'operation'> & { operation: 'SuzReport' };
type Props = {
  companyId: string;
  environment: CrptEnvironment;
  productGroups: string[];
  selectedThumbprint: string;
  onUnsavedChange: (dirty: boolean) => void;
};
const labels: Record<string, string> = {
  Prepared: 'Подготовлен',
  Sending: 'Отправляется',
  Submitted: 'Передан в СУЗ',
  Accepted: 'Обработан',
  Rejected: 'Отклонён',
  OutcomeUnknown: 'Результат отправки неизвестен',
};
const allowed = (kind: Kind, productGroups: string[]) =>
  kinds[kind].groups?.filter((group) => productGroups.includes(group)) ?? productGroups;
function readCodes(text: string) {
  const codes = text
    .trim()
    .split(/\r\n|\r|\n/)
    .map(normalizeDataMatrixCode);
  if (codes.some((code) => !code)) throw new Error('Уберите пустые строки между кодами.');
  return codes;
}

function requireSpecial(receipt: TurnoverReceipt): SpecialReceipt {
  if (receipt.operation !== 'SuzReport') throw new Error('Документ принадлежит другой операции.');
  return { ...receipt, operation: 'SuzReport' };
}

async function read<T>(
  path: string,
  signal?: AbortSignal,
  params?: Record<string, string | number>,
) {
  try {
    return (await apiClient.get<T>(path, { signal, params })).data;
  } catch (error) {
    throw toHttpError('Не удалось получить отчёты СУЗ.', error);
  }
}

export function CrptSuzSpecialReports({
  companyId,
  environment,
  productGroups,
  selectedThumbprint,
  onUnsavedChange,
}: Props) {
  const client = useQueryClient();
  const [kind, setKind] = useState<Kind>(
    () =>
      (Object.keys(kinds) as Kind[]).find((x) => allowed(x, productGroups).length) ?? 'SPLITMARK',
  );
  const eligibleGroups = allowed(kind, productGroups);
  const [groupValue, setGroup] = useState('');
  const group = eligibleGroups.includes(groupValue) ? groupValue : (eligibleGroups[0] ?? '');
  const [newCodes, setNewCodes] = useState('');
  const [oldCodes, setOldCodes] = useState('');
  const [inn, setInn] = useState('');
  const [locationValue, setLocation] = useState('');
  const [reason, setReason] = useState('DEFECT');
  const [units, setUnits] = useState(() => [emptyUnit()]);
  const updateUnit = (id: string, patch: Partial<Unit>) =>
    setUnits((current) => current.map((unit) => (unit.id === id ? { ...unit, ...patch } : unit)));
  const [primaryName, setPrimaryName] = useState('');
  const [primaryNumber, setPrimaryNumber] = useState('');
  const [primaryDate, setPrimaryDate] = useState('');
  const [attributesJson, setAttributesJson] = useState('');
  const paired = kind !== 'DROPOUT' && kind !== 'AGGREGATION' && kind !== 'SURPLUS_POSTING';
  const [page, setPage] = useState(1);
  const [receipt, setReceipt] = useState<SpecialReceipt | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const prepareAttempt = useRef<{ body: string; requestId: string; timestamp: string } | null>(
    null,
  );
  const journalKey = ['crpt-suz-special', companyId, environment];
  const journal = useQuery({
    queryKey: [...journalKey, page],
    queryFn: ({ signal }) =>
      read<{ items: SpecialReceipt[]; hasNextPage: boolean }>('/api/honest-sign/turnover', signal, {
        operation: 'SuzReport',
        page,
      }),
  });
  const capabilities = useQuery({
    queryKey: ['crpt-turnover-capabilities', companyId, environment],
    queryFn: ({ signal }) => turnoverApi.capabilities(signal),
  });
  const effectiveInn = inn || capabilities.data?.participantInn || '';
  const dirty = Boolean(
    newCodes ||
    oldCodes ||
    locationValue ||
    inn ||
    units.some((unit) => unit.parent || unit.codes || unit.capacity) ||
    primaryName ||
    primaryNumber ||
    primaryDate ||
    attributesJson,
  );
  useEffect(() => onUnsavedChange(dirty), [onUnsavedChange, dirty]);

  const task = useMutation({
    mutationFn: async (
      action: { type: 'prepare' } | { type: 'open' | 'sign' | 'refresh'; id: string },
    ) => {
      const scope = captureMarkingScope();
      if (action.type === 'prepare') {
        const newRows = kind === 'AGGREGATION' ? [] : readCodes(newCodes);
        const oldRows = paired ? readCodes(oldCodes) : [];
        if (
          !group ||
          (kind !== 'AGGREGATION' && !newRows.length) ||
          newRows.length > 30_000 ||
          (paired && newRows.length !== oldRows.length)
        )
          throw new Error(
            paired
              ? 'Укажите товарную группу и одинаковое количество новых и исходных кодов. В отчёте допустимо до 30 000 пар.'
              : 'Укажите товарную группу и от 1 до 30 000 кодов.',
          );
        if ([...newRows, ...oldRows].some((code) => code.includes('\x1e')))
          throw new Error('Введите исходные и новые коды в отдельные поля.');
        const participantRequired =
          kind === 'RESORT' ||
          kind === 'SPLITMARK' ||
          kind === 'AGGREGATION' ||
          kind === 'SURPLUS_POSTING';
        if (participantRequired && !/^(?:\d{10}|\d{12})$/.test(effectiveInn.trim()))
          throw new Error('Укажите ИНН участника.');
        if ((kind === 'RESORT' || kind === 'SURPLUS_POSTING') && !locationValue.trim())
          throw new Error('Укажите КПП или идентификатор ФИАС.');
        const attributes = participantRequired
          ? {
              participantId: effectiveInn.trim(),
              ...(kind === 'RESORT'
                ? effectiveInn.trim().length === 10
                  ? { kpp: locationValue.trim() }
                  : { fiasId: locationValue.trim() }
                : {}),
            }
          : undefined;
        let body: Record<string, unknown> = {};
        if (paired) {
          body = {
            productGroup: group,
            utilisationType: kind,
            sntins: newRows.map((code, index) => `${code}\x1e${oldRows[index]}`),
            ...(attributes && { attributes }),
          };
        }
        if (kind === 'DROPOUT')
          body = { productGroup: group, dropoutReason: reason, sntins: newRows };
        if (kind === 'AGGREGATION') {
          body = {
            productGroup: group,
            participantId: effectiveInn.trim(),
            aggregationUnits: buildAggregationUnits(units),
          };
        }
        if ((kind === 'DROPOUT' || kind === 'AGGREGATION') && attributesJson.trim()) {
          try {
            body.attributes = JSON.parse(attributesJson);
          } catch {
            throw new Error('Проверьте JSON дополнительных атрибутов.');
          }
        }
        if (kind === 'SURPLUS_POSTING') {
          if (!primaryName.trim() || !primaryNumber.trim() || !primaryDate)
            throw new Error('Заполните реквизиты первичного документа.');
          body = {
            documentType: kind,
            documentVersion: '1.0',
            participantInn: effectiveInn.trim(),
            ...(effectiveInn.trim().length === 10
              ? { participantKpp: locationValue.trim() }
              : { participantFias: locationValue.trim() }),
            primaryDocumentCustomName: primaryName.trim(),
            primaryDocumentDate: primaryDate,
            primaryDocumentNumber: primaryNumber.trim(),
            codes: newRows,
          };
        }
        const key = JSON.stringify(body);
        if (prepareAttempt.current?.body !== key)
          prepareAttempt.current = {
            body: key,
            requestId: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
          };
        if (kind === 'SURPLUS_POSTING') body.documentDate = prepareAttempt.current.timestamp;
        const documentJson = JSON.stringify(body);
        try {
          return (
            await apiClient.post<SpecialReceipt>(
              '/api/honest-sign/suz/reports/prepare',
              {
                requestId: prepareAttempt.current.requestId,
                productGroup: group,
                kind,
                documentJson,
              },
              { timeout: 120_000 },
            )
          ).data;
        } catch (error) {
          throw toHttpError('Не удалось подготовить отчёт СУЗ.', error);
        }
      }
      if (action.type === 'refresh') return requireSpecial(await turnoverApi.refresh(action.id));
      const current = requireSpecial(await turnoverApi.get(action.id));
      assertMarkingScope(scope);
      if (action.type === 'open' || current.state !== 'Prepared') return current;
      if (
        !confirmed ||
        !receipt ||
        current.payloadHash !== receipt.payloadHash ||
        current.documentJson !== receipt.documentJson ||
        !current.documentJson ||
        !selectedThumbprint ||
        current.certificateThumbprint?.toUpperCase() !== selectedThumbprint.toUpperCase()
      ) {
        throw new Error(
          'Отчёт или сертификат изменился. Откройте отчёт заново и подтвердите подпись.',
        );
      }
      const signature = await cryptoProSignatureService.signDetached({
        thumbprint: selectedThumbprint,
        message: current.documentJson,
        cadesType: 'bes',
      });
      assertMarkingScope(scope);
      return requireSpecial(
        await turnoverApi.submit(current.id, {
          payloadHash: current.payloadHash,
          signature: cryptoProSignatureService.normalizeDetachedSignature(signature.pkcs7),
          certificateThumbprint: selectedThumbprint,
        }),
      );
    },
    onSuccess: (result, action) => {
      setReceipt(result);
      setConfirmed(false);
      if (action.type === 'prepare') {
        setNewCodes('');
        setOldCodes('');
        setLocation('');
        setInn('');
        setUnits([emptyUnit()]);
        setPrimaryName('');
        setPrimaryNumber('');
        setPrimaryDate('');
        setAttributesJson('');
        prepareAttempt.current = null;
      }
      void client.invalidateQueries({ queryKey: journalKey });
      void client.invalidateQueries({ queryKey: utilisationHistoryKey(companyId, environment) });
      void client.invalidateQueries({ queryKey: ['crpt-suz-receipts', companyId, environment] });
    },
  });
  const busy = task.isPending;

  return (
    <section className="crpt-panel">
      <div className="crpt-panel-heading">
        <div>
          <h2>Особые отчёты СУЗ</h2>
          <p>
            Вставьте по одному коду на строку.
            {paired && ' Строки с одинаковыми номерами образуют пару.'}
          </p>
        </div>
      </div>
      <div className="crpt-suz-fields">
        <TextField
          size="small"
          select
          label="Вид отчёта"
          value={kind}
          disabled={busy}
          onChange={(event) => {
            setKind(event.target.value as Kind);
            setGroup('');
            setLocation('');
            task.reset();
          }}
        >
          {Object.entries(kinds).map(([key, value]) => (
            <MenuItem key={key} value={key} disabled={!allowed(key as Kind, productGroups).length}>
              {value.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          select
          label="Товарная группа"
          value={group}
          disabled={busy || !eligibleGroups.length}
          onChange={(event) => setGroup(event.target.value)}
        >
          <MenuItem value="" disabled>
            Выберите группу
          </MenuItem>
          {eligibleGroups.map((item) => (
            <MenuItem key={item} value={item}>
              {PRODUCT_GROUP_LABELS[item] ?? item}
            </MenuItem>
          ))}
        </TextField>
        {kind === 'DROPOUT' && (
          <TextField
            select
            size="small"
            label="Причина выбытия"
            value={reason}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          >
            {Object.entries(dropoutReasons).map(([id, name]) => (
              <MenuItem key={id} value={id}>
                {name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {(kind === 'RESORT' ||
          kind === 'SPLITMARK' ||
          kind === 'AGGREGATION' ||
          kind === 'SURPLUS_POSTING') && (
          <TextField
            size="small"
            label="ИНН участника"
            value={effectiveInn}
            disabled={busy}
            onChange={(event) => setInn(event.target.value)}
          />
        )}
        {(kind === 'RESORT' || kind === 'SURPLUS_POSTING') && (
          <TextField
            size="small"
            label={effectiveInn.length === 12 ? 'Идентификатор ФИАС' : 'КПП'}
            value={locationValue}
            disabled={busy}
            onChange={(event) => setLocation(event.target.value)}
          />
        )}
        {kind === 'SURPLUS_POSTING' && (
          <>
            <TextField
              size="small"
              label="Название первичного документа"
              value={primaryName}
              disabled={busy}
              onChange={(event) => setPrimaryName(event.target.value)}
            />
            <TextField
              size="small"
              label="Номер первичного документа"
              value={primaryNumber}
              disabled={busy}
              onChange={(event) => setPrimaryNumber(event.target.value)}
            />
            <TextField
              size="small"
              type="date"
              InputLabelProps={{ shrink: true }}
              label="Дата первичного документа"
              value={primaryDate}
              disabled={busy}
              onChange={(event) => setPrimaryDate(event.target.value)}
            />
          </>
        )}
      </div>
      {kind === 'AGGREGATION' && (
        <>
          {units.map((unit, index) => (
            <div className="crpt-suz-dialog-fields" key={unit.id}>
              <TextField
                size="small"
                label={`Код агрегата ${index + 1}`}
                value={unit.parent}
                disabled={busy}
                onChange={(event) => updateUnit(unit.id, { parent: event.target.value })}
              />
              <TextField
                size="small"
                label={`Вместимость агрегата ${index + 1}`}
                value={unit.capacity}
                disabled={busy}
                inputProps={{ inputMode: 'numeric' }}
                helperText="По умолчанию равна числу вложений"
                onChange={(event) => updateUnit(unit.id, { capacity: event.target.value })}
              />
              <TextField
                multiline
                minRows={3}
                maxRows={8}
                label={`Коды вложений агрегата ${index + 1}`}
                value={unit.codes}
                disabled={busy}
                onChange={(event) => updateUnit(unit.id, { codes: event.target.value })}
              />
              {units.length > 1 && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    setUnits((current) => current.filter((entry) => entry.id !== unit.id))
                  }
                >
                  Убрать агрегат {index + 1}
                </Button>
              )}
            </div>
          ))}
          <Button
            disabled={busy || units.length >= 30_000}
            onClick={() => setUnits((current) => [...current, emptyUnit()])}
          >
            Добавить агрегат
          </Button>
        </>
      )}
      <div className="crpt-suz-dialog-fields">
        {kind !== 'AGGREGATION' && (
          <TextField
            multiline
            minRows={3}
            maxRows={8}
            label={paired ? 'Новые полные коды маркировки' : 'Полные коды маркировки'}
            value={newCodes}
            disabled={busy}
            onChange={(event) => setNewCodes(event.target.value)}
          />
        )}
        {paired && (
          <TextField
            multiline
            minRows={3}
            maxRows={8}
            label={
              kind === 'RESORT' || kind === 'DIVISIONMARK'
                ? 'Исходные полные коды маркировки'
                : 'Исходные коды идентификации'
            }
            value={oldCodes}
            disabled={busy}
            onChange={(event) => setOldCodes(event.target.value)}
          />
        )}
        {(kind === 'DROPOUT' || kind === 'AGGREGATION') && (
          <TextField
            multiline
            minRows={3}
            maxRows={8}
            label="Дополнительные атрибуты (JSON)"
            value={attributesJson}
            disabled={busy}
            onChange={(event) => setAttributesJson(event.target.value)}
          />
        )}
      </div>
      {!group && (
        <Alert severity="info">Для подключённых товарных групп этот вид отчёта недоступен.</Alert>
      )}
      {task.isError && !receipt && <Alert severity="error">{task.error.message}</Alert>}
      <Button
        variant="contained"
        disabled={
          busy ||
          !group ||
          (kind === 'AGGREGATION'
            ? units.some((unit) => !unit.parent.trim() || !unit.codes.trim())
            : !newCodes.trim()) ||
          (paired && !oldCodes.trim())
        }
        onClick={() => task.mutate({ type: 'prepare' })}
      >
        Подготовить отчёт
      </Button>
      {journal.isFetching && <LinearProgress />}
      {journal.isError && (
        <Alert
          severity="error"
          action={<Button onClick={() => void journal.refetch()}>Повторить</Button>}
        >
          {journal.error.message}
        </Alert>
      )}
      {!!journal.data?.items.length && (
        <div className="crpt-document-report">
          <h3>Журнал специальных отчётов</h3>
          <div className="crpt-table-wrap">
            <table className="crpt-table">
              <thead>
                <tr>
                  <th>Отчёт</th>
                  <th>Группа</th>
                  <th>Кодов или пар</th>
                  <th>Состояние</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {journal.data.items.map((item) => (
                  <tr key={item.id}>
                    <td>{kinds[item.documentType as Kind]?.label ?? item.documentType}</td>
                    <td>{PRODUCT_GROUP_LABELS[item.productGroup] ?? item.productGroup}</td>
                    <td>{item.codesCount}</td>
                    <td>{labels[item.state] ?? item.state}</td>
                    <td>
                      <Button
                        disabled={busy}
                        onClick={() => task.mutate({ type: 'open', id: item.id })}
                      >
                        Открыть
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {(page > 1 || journal.data?.hasNextPage) && (
        <div className="crpt-pagination">
          <span>Страница {page}</span>
          <div>
            <Button disabled={page <= 1 || journal.isFetching} onClick={() => setPage(page - 1)}>
              Назад
            </Button>
            <Button
              disabled={!journal.data?.hasNextPage || journal.isFetching}
              onClick={() => setPage(page + 1)}
            >
              Далее
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={!!receipt}
        onClose={
          busy
            ? undefined
            : () => {
                setReceipt(null);
                task.reset();
              }
        }
        fullWidth
        maxWidth="md"
      >
        <DialogTitle>
          {receipt?.state === 'Prepared'
            ? 'Проверка и подписание отчёта СУЗ'
            : 'Состояние отчёта СУЗ'}
        </DialogTitle>
        {receipt && (
          <DialogContent>
            <p>
              {labels[receipt.state] ?? receipt.state}
              {receipt.externalStatus && ` · ${receipt.externalStatus}`}
            </p>
            {receipt.externalDocumentId && (
              <p className="crpt-mono">{receipt.externalDocumentId}</p>
            )}
            {receipt.error && <Alert severity="warning">{receipt.error}</Alert>}
            {receipt.statusCheckError && (
              <Alert severity="warning">{receipt.statusCheckError}</Alert>
            )}
            {receipt.state === 'OutcomeUnknown' && (
              <Alert severity="warning">
                Проверьте результат в разделе «Квитанции СУЗ» по типу операции и датам.
              </Alert>
            )}
            {task.isError && <Alert severity="error">{task.error.message}</Alert>}
            {receipt.state === 'Prepared' && receipt.documentJson && (
              <>
                <pre className="crpt-document-json">{receipt.documentJson}</pre>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={confirmed}
                      disabled={busy}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                  }
                  label="Проверил отчёт и подтверждаю подписание и отправку в СУЗ"
                />
              </>
            )}
            {busy && <LinearProgress />}
          </DialogContent>
        )}
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => {
              setReceipt(null);
              task.reset();
            }}
          >
            Закрыть
          </Button>
          {receipt?.state === 'Prepared' && (
            <Button
              variant="contained"
              disabled={busy || !confirmed}
              onClick={() => task.mutate({ type: 'sign', id: receipt.id })}
            >
              Подписать и отправить
            </Button>
          )}
          {receipt?.externalDocumentId && (
            <Button
              disabled={busy}
              onClick={() => task.mutate({ type: 'refresh', id: receipt.id })}
            >
              Обновить статус
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </section>
  );
}
