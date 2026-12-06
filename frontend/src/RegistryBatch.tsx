import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from '@mui/material';
import { DescriptionOutlined, RefreshRounded, UploadFileOutlined } from '@mui/icons-material';
import { Section } from './common';
import { marketplaceApi, type RegistrySection } from './marketplaceApi';
import { registrySections, lookupError, validRegistryResponse } from './registryLookup';
import { normalizeRegistryNumber } from './registryAssessment';
import { parseRegistryBatch, readRegistryFile } from './registryBatchInput';
import { batchRow, type BatchRow } from './registryBatchReport';
import { RegistryBatchTable, saveBatchCsv } from './RegistryBatchTable';
import { captureRequestScope, isRequestScopeCurrent } from './requestScope';
import { store } from './store';
import { errorMessage } from './types';
import './registryBatch.css';

type Props = {
  firmId: string;
  production: boolean;
  asynchronous: boolean;
  onCreated: (requestId: string) => void;
};
export function RegistryBatch({ firmId, production, asynchronous, onCreated }: Props) {
  const [section, setSection] = useState<RegistrySection>('rds');
  const [kind, setKind] = useState('find-doc');
  const [scope, setScope] = useState('list');
  const [days, setDays] = useState('1');
  const [input, setInput] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'file' | 'request' | ''>('');
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [find] = marketplaceApi.useRegistryFindMutation();
  const [check] = marketplaceApi.useRegistryCheckStatusesMutation();
  const [lookup] = marketplaceApi.useRegistryLookupMutation();
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  const ids = kind === 'check-status';
  const subscription = ids && scope === 'subscription';
  const batch = useMemo(() => parseRegistryBatch(input, section, kind), [input, section, kind]);
  const count = ids ? batch.documentIds.length : batch.items.length;
  const invalidDays =
    ids && (!Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 14);
  const tooMany = !asynchronous && count > 50;
  const valid = !invalidDays && (subscription || (count > 0 && !batch.errors.length && !tooMany));
  function reset() {
    setRows([]);
    setError('');
  }
  function edit(value: string) {
    reset();
    setFileName('');
    setInput(value);
  }
  async function load(file: File) {
    if (active.current) return;
    const operation = new AbortController();
    active.current = operation;
    setBusy('file');
    reset();
    try {
      const text = await readRegistryFile(file);
      if (!operation.signal.aborted) {
        setInput(text);
        setFileName(file.name);
      }
    } catch (e) {
      if (!operation.signal.aborted) {
        setInput('');
        setFileName('');
        setError(e instanceof Error ? e.message : 'Не удалось прочитать список.');
      }
    } finally {
      if (active.current === operation) {
        active.current = null;
        setBusy('');
      }
    }
  }
  async function submit() {
    if (!valid || active.current) return;
    const operation = new AbortController();
    active.current = operation;
    const session = captureRequestScope(store.getState().session);
    const current = () =>
      active.current === operation &&
      isRequestScopeCurrent(session, store.getState().session) &&
      session.firmId === firmId;
    setBusy('request');
    reset();
    try {
      if (!current()) return;
      if (asynchronous) {
        const receipt = await (
          ids
            ? check({
                firmId,
                section,
                daysBack: Number(days),
                documentIds: subscription ? undefined : batch.documentIds,
              })
            : find({ firmId, section, items: batch.items })
        ).unwrap();
        if (current()) onCreated(receipt.requestId);
        return;
      }
      const results: BatchRow[] = [];
      for (const query of batch.items) {
        if (operation.signal.aborted || !current()) break;
        let row: BatchRow;
        try {
          const result = await lookup({ firmId, section, query }).unwrap();
          if (!current()) return;
          if (!validRegistryResponse(result, section))
            throw new Error('Некорректный ответ реестра.');
          if (
            !result.document.numberDoc ||
            normalizeRegistryNumber(result.document.numberDoc).replaceAll(' ', '') !==
              normalizeRegistryNumber(query.numberDoc).replaceAll(' ', '')
          ) {
            row = batchRow(
              {
                ...query,
                reason: 'Реестр вернул другой номер или не указал его. Сверьте документ вручную.',
              },
              section,
              true,
            );
          } else row = batchRow(result, section);
        } catch (e) {
          if (!current()) return;
          const message = e instanceof Error ? e.message : lookupError(e, section);
          row = batchRow({ ...query, reason: message }, section, true);
          if (![400, 404, 409, 422].includes(Number((e as { status?: number })?.status))) {
            operation.abort();
            setError('Проверка остановлена. ' + message);
          }
        }
        results.push(row);
        setRows([...results]);
      }
    } catch (e) {
      if (current())
        setError(errorMessage(e) + ' Перед повторной отправкой проверьте историю запросов.');
    } finally {
      if (active.current === operation) {
        active.current = null;
        setBusy('');
      }
    }
  }
  const template = ids
    ? 'ID документа'
    : section === 'reaeu'
      ? 'Номер документа;Дата регистрации'
      : 'Номер документа;Дата регистрации;ИНН заявителя';
  return (
    <Section
      title="Проверить список документов"
      subtitle={
        asynchronous
          ? 'Один пакет для одного реестра. Обработка продолжится на стороне реестра после закрытия приложения.'
          : 'До 50 документов за запуск. Каждый уникальный номер с указанными реквизитами проверяется отдельным запросом. Сохраните результат до закрытия раздела.'
      }
    >
      {asynchronous && (
        <div className="registry-choice-grid" role="group" aria-label="Задача пакетной проверки">
          <button
            type="button"
            disabled={!!busy}
            className={'registry-choice' + (!ids ? ' is-active' : '')}
            aria-pressed={!ids}
            onClick={() => {
              if (ids) {
                setKind('find-doc');
                edit('');
              }
            }}
          >
            <DescriptionOutlined />
            <strong>Найти по номерам</strong>
            <span>Получить сведения о документах и добавить их в подписку организации.</span>
          </button>
          <button
            type="button"
            disabled={!!busy}
            className={'registry-choice' + (ids ? ' is-active' : '')}
            aria-pressed={ids}
            onClick={() => {
              if (!ids) {
                setKind('check-status');
                setScope('list');
                edit('');
              }
            }}
          >
            <RefreshRounded />
            <strong>Проверить изменения статусов</strong>
            <span>По списку ID или подписке организации за последние 1–14 дней.</span>
          </button>
        </div>
      )}
      <div className="registry-input-grid">
        <TextField
          select
          disabled={!!busy}
          label="Реестр пакета"
          value={section}
          onChange={(e) => {
            reset();
            setSection(e.target.value as RegistrySection);
          }}
        >
          {registrySections.map(([id, name]) => (
            <MenuItem key={id} value={id}>
              {name}
            </MenuItem>
          ))}
        </TextField>
        {ids && (
          <TextField
            disabled={!!busy}
            label="За сколько дней"
            value={days}
            type="number"
            inputProps={{ min: 1, max: 14 }}
            onChange={(e) => {
              setDays(e.target.value);
              reset();
            }}
            error={invalidDays}
            helperText={invalidDays ? 'Укажите от 1 до 14 дней.' : undefined}
          />
        )}
      </div>
      {ids && (
        <RadioGroup
          row
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            reset();
          }}
          aria-label="Какие документы проверить"
        >
          <FormControlLabel
            disabled={!!busy}
            value="list"
            control={<Radio />}
            label="Список ID документов"
          />
          <FormControlLabel
            disabled={!!busy}
            value="subscription"
            control={<Radio />}
            label="Подписка организации"
          />
        </RadioGroup>
      )}
      {subscription ? (
        <Alert severity="info">
          Проверяются все документы выбранного реестра из подписки организации. Введённый список не
          отправляется.
        </Alert>
      ) : (
        <>
          <div className="batch-import">
            <div>
              <strong>Список из Excel</strong>
              <Typography variant="body2" color="text.secondary">
                Первый лист XLSX, CSV или TXT до 10 МБ. Можно вставить строки из таблицы в поле
                ниже.
              </Typography>
            </div>
            <div>
              <Button
                component="label"
                variant="outlined"
                disabled={!!busy}
                startIcon={<UploadFileOutlined />}
              >
                Загрузить файл
                <input
                  hidden
                  type="file"
                  disabled={!!busy}
                  aria-label="Загрузить файл"
                  accept=".xlsx,.csv,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void load(f);
                  }}
                />
              </Button>
              <Button
                onClick={() => saveBatchCsv('\uFEFF' + template + '\r\n', 'registry-template.csv')}
              >
                Шаблон CSV
              </Button>
            </div>
          </div>
          {busy === 'file' && <LinearProgress aria-label="Читаем список" />}
          {fileName && (
            <Typography className="batch-filename" variant="caption">
              {fileName}
            </Typography>
          )}
          <TextField
            fullWidth
            disabled={!!busy}
            multiline
            minRows={4}
            maxRows={10}
            label={ids ? 'ID документов, по одному в строке' : 'Документы, по одному в строке'}
            value={input}
            onChange={(e) => edit(e.target.value)}
            helperText={
              ids
                ? section === 'reaeu'
                  ? 'UUID или ID ЕАЭС из 24 шестнадцатеричных символов.'
                  : 'Положительные числовые ID из реестра РФ.'
                : 'Номер | дата регистрации' +
                  (section === 'reaeu' ? '' : ' | ИНН') +
                  '. Достаточно номера. Даты в формате ДД.ММ.ГГГГ или ГГГГ-ММ-ДД.'
            }
          />
          <div className="batch-counters" aria-live="polite">
            <span>
              Строк <b>{batch.total}</b>
            </span>
            <span>
              К проверке <b>{count}</b>
            </span>
            <span>
              Повторы <b>{batch.duplicates}</b>
            </span>
            <span>
              Ошибки <b>{batch.errors.length}</b>
            </span>
            <Button disabled={!!busy || !input} onClick={() => edit('')}>
              Очистить список
            </Button>
          </div>
          {!!batch.duplicates && (
            <Typography variant="body2">
              Повторяющиеся строки будут отправлены один раз. Строки с разными датами или ИНН
              считаются отдельно.
            </Typography>
          )}
          {!!batch.errors.length && (
            <Alert severity="warning">
              <strong>Исправьте список перед отправкой</strong>
              {batch.errors.slice(0, 8).map(({ line, message }, i) => (
                <div key={i}>
                  Строка {line} — {message}
                </div>
              ))}
              {batch.errors.length > 8 && 'Показаны первые восемь ошибок.'}
            </Alert>
          )}
          {tooMany && (
            <Alert severity="warning">
              Для одиночного поиска разделите список на части по 50 документов. Для больших списков
              нужен доступ «Маркетплейс».
            </Alert>
          )}
        </>
      )}
      <div className="registry-form-actions">
        <Button variant="contained" disabled={!valid || !!busy} onClick={() => void submit()}>
          {busy === 'request'
            ? 'Проверяем…'
            : asynchronous
              ? 'Создать пакетный запрос'
              : 'Проверить по одному'}
        </Button>
        {asynchronous ? (
          <span>До 100 000 строк. Готовые файлы появятся в разделе «Запросы и результаты».</span>
        ) : (
          busy === 'request' && (
            <Button onClick={() => active.current?.abort()}>Остановить после текущего</Button>
          )
        )}
      </div>
      {ids && (
        <Typography variant="body2" color="text.secondary">
          Ответ содержит только изменения за выбранный период. Для проверки текущего статуса найдите
          документ по номеру.
        </Typography>
      )}
      {error && <Alert severity="warning">{error}</Alert>}
      {!asynchronous && (busy === 'request' || !!rows.length) && (
        <div role="status">
          Проверено {rows.length} из {count}
          <LinearProgress
            sx={{ mt: 1 }}
            variant="determinate"
            value={count ? (100 * rows.length) / count : 0}
          />
        </div>
      )}
      {!!rows.length && (
        <RegistryBatchTable rows={rows} section={section} production={production} />
      )}
    </Section>
  );
}
