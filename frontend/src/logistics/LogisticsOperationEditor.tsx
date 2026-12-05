import { isDesktop } from '../desktopRuntime';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import {
  ArrowBackRounded,
  CheckRounded,
  DescriptionOutlined,
  DownloadRounded,
  OpenInNewRounded,
  QrCodeScannerRounded,
  SaveOutlined,
} from '@mui/icons-material';
import { PageTitle, useNotify, useWorkspace } from '../common';
import { parseBatchCodes } from '../marking/lib/batch-file';
import { formatDataMatrixCodeForDisplay } from '../marking/lib/honest-sign/codeNormalization';
import { dateTime, errorMessage } from '../types';
import { LogisticsInvoiceDialog } from './LogisticsInvoiceDialog';
import { LogisticsSources } from './LogisticsSources';
import {
  logisticsApi,
  logisticsTypeLabels,
  type LogisticsDraft,
  type LogisticsOperation,
  type LogisticsType,
  type LogisticsWarehouse,
} from './logisticsApi';

const draftTitles: Record<LogisticsType, string> = {
  Receipt: 'Новая приёмка',
  Shipment: 'Новая отгрузка',
  Withdrawal: 'Новое выбытие',
  Transfer: 'Новое перемещение',
};
const postConsequences: Record<LogisticsType, string> = {
  Receipt: 'Коды появятся в остатках выбранного склада.',
  Shipment: 'Коды будут сняты с остатков выбранного склада.',
  Transfer:
    'Коды перейдут со склада отправления на склад назначения. Общий остаток компании сохранится.',
  Withdrawal: isDesktop
    ? 'Коды будут сняты с остатков выбранного склада.'
    : 'Коды будут сняты с остатков выбранного склада. Документ Честного знака оформляется отдельно.',
};

function originalDraft(record: LogisticsOperation): LogisticsDraft {
  return {
    type: record.type,
    warehouseId: record.warehouseId,
    destinationWarehouseId: record.destinationWarehouseId ?? null,
    number: record.number,
    documentNumber: record.documentNumber ?? '',
    counterparty: record.counterparty ?? '',
    reason: record.reason ?? '',
    notes: record.notes ?? '',
    declarationId: record.declarationId ?? null,
    markingBatchId: record.markingBatchId ?? null,
    markingProfile: record.markingProfile ?? null,
    codes: record.codes,
    version: record.version,
  };
}

interface Props {
  warehouses: LogisticsWarehouse[];
  initialDraft: LogisticsDraft;
  operation?: LogisticsOperation;
  onClose: () => void;
  onCreated: (id: string) => void;
}

export function LogisticsOperationEditor({
  warehouses,
  initialDraft,
  operation,
  onClose,
  onCreated,
}: Props) {
  const { firmId, firm, canEdit } = useWorkspace();
  const notify = useNotify();
  const [record, setRecord] = useState(operation);
  const [requestId] = useState(() => crypto.randomUUID());
  const [baseline, setBaseline] = useState(() => (record ? originalDraft(record) : initialDraft));
  const [draft, setDraft] = useState(baseline);
  const [codeText, setCodeText] = useState(() =>
    baseline.codes.map(formatDataMatrixCodeForDisplay).join('\n'),
  );
  const [scan, setScan] = useState('');
  const [codeError, setCodeError] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const scanInput = useRef<HTMLInputElement>(null);
  const alive = useRef(false);
  const [save, saving] = logisticsApi.useSaveLogisticsDraftMutation();
  const [post, posting] = logisticsApi.usePostLogisticsOperationMutation();
  const posted = record?.status === 'Posted';
  const invoiceShipment = canEdit && posted && record.type === 'Shipment' ? record : null;
  const readOnly = !canEdit || posted;
  const busy = saving.isLoading || posting.isLoading;
  const batch = logisticsApi.useLogisticsBatchSourceQuery(
    { firmId, id: draft.markingBatchId ?? '', declarationId: draft.declarationId || undefined },
    { skip: !draft.markingBatchId || readOnly },
  );
  const linkedBatch = batch.currentData;
  const prepared = !linkedBatch
    ? draft
    : {
        ...draft,
        declarationId: linkedBatch.declarationId,
        markingProfile: linkedBatch.markingProfile,
      };
  const baselineCodes = useMemo(
    () => baseline.codes.map(formatDataMatrixCodeForDisplay).join('\n'),
    [baseline.codes],
  );
  const changedMetadata = (Object.keys(draft) as (keyof LogisticsDraft)[]).some(
    (key) => key !== 'codes' && draft[key] !== baseline[key],
  );
  const dirty = !readOnly && (changedMetadata || codeText !== baselineCodes || !!scan);
  const codeCount = codeText.split(/\r?\n/).filter((value) => value.trim()).length;
  const canSave =
    !readOnly &&
    !busy &&
    !!prepared.warehouseId &&
    (prepared.type !== 'Transfer' ||
      (!!prepared.destinationWarehouseId &&
        prepared.destinationWarehouseId !== prepared.warehouseId)) &&
    (!prepared.markingBatchId || !!prepared.declarationId);
  const reportingLink =
    !isDesktop && record && posted && record.type === 'Withdrawal'
      ? `/crpt?${new URLSearchParams({
          service: 'documents',
          documentTab: 'withdrawal',
          ...(record.markingProfile && { environment: record.markingProfile.toLowerCase() }),
          logisticsOperationId: record.id,
        })}`
      : null;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (changes: Partial<LogisticsDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setError('');
  };
  const setRecordState = (saved: LogisticsOperation) => {
    const next = originalDraft(saved);
    setRecord(saved);
    setBaseline(next);
    setDraft(next);
    setCodeText(next.codes.map(formatDataMatrixCodeForDisplay).join('\n'));
  };
  const addScan = () => {
    if (!scan.trim()) return;
    try {
      const codes = parseBatchCodes(codeText);
      const input = parseBatchCodes(scan);
      if (input.length !== 1) throw new Error('В поле сканера ожидается один код.');
      if (codes.includes(input[0])) throw new Error('Этот код уже добавлен.');
      setCodeText([...codes, input[0]].map(formatDataMatrixCodeForDisplay).join('\n'));
      setScan('');
      setCodeError('');
    } catch (reason) {
      setCodeError(reason instanceof Error ? reason.message : errorMessage(reason));
      scanInput.current?.select();
    }
    scanInput.current?.focus();
  };
  const saveDraft = async () => {
    if (!canSave) return;
    if (scan.trim()) {
      setCodeError('Добавьте отсканированный код в список или очистите поле.');
      scanInput.current?.focus();
      return;
    }
    setCodeError('');
    setError('');
    let codes: string[];
    try {
      codes = parseBatchCodes(codeText);
    } catch (reason) {
      setCodeError(reason instanceof Error ? reason.message : errorMessage(reason));
      return;
    }
    try {
      const result = await save({
        firmId,
        id: record?.id,
        data: { ...prepared, codes, requestId: record ? undefined : requestId },
      }).unwrap();
      if (!alive.current) return;
      setRecordState(result);
      notify('Черновик сохранён');
      if (!record) onCreated(result.id);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };
  const postOperation = async () => {
    if (!record || readOnly || dirty || busy) return;
    setError('');
    try {
      const result = await post({ firmId, id: record.id, version: record.version }).unwrap();
      if (!alive.current) return;
      setRecordState(result);
      notify('Складская операция проведена');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setConfirm(false);
    }
  };

  return (
    <>
      <Button
        className="logistics-back"
        startIcon={<ArrowBackRounded />}
        disabled={busy}
        onClick={() => {
          if (!dirty || window.confirm('Выйти из операции без сохранения изменений?')) onClose();
        }}
      >
        К операциям
      </Button>
      <PageTitle
        title={
          record ? `${logisticsTypeLabels[record.type]} ${record.number}` : draftTitles[draft.type]
        }
        subtitle={posted && record.postedAt ? `Проведено ${dateTime(record.postedAt)}` : undefined}
      >
        <Chip
          className={posted ? 'logistics-status logistics-status-posted' : 'logistics-status'}
          label={posted ? 'Проведено на складе' : 'Черновик'}
          size="small"
        />
        {(operation?.turnoverReceiptId || record?.turnoverReceiptId) && (
          <Chip label="Документ маркировки связан" size="small" variant="outlined" />
        )}
        {invoiceShipment && (
          <Button
            variant="contained"
            startIcon={<DescriptionOutlined />}
            onClick={() => setInvoiceOpen(true)}
          >
            Создать инвойс
          </Button>
        )}
        {record && (
          <Button
            component={Link}
            to={`/crm?operationId=${encodeURIComponent(record.id)}`}
            variant="outlined"
            endIcon={<OpenInNewRounded />}
            onClick={(event) => {
              if (busy || (dirty && !window.confirm('Перейти в CRM без сохранения изменений?')))
                event.preventDefault();
            }}
          >
            Сделка в CRM
          </Button>
        )}
        {canEdit && reportingLink && (
          <Button
            component={Link}
            to={reportingLink}
            variant="outlined"
            endIcon={<OpenInNewRounded />}
          >
            Документ Честного знака
          </Button>
        )}
      </PageTitle>
      <form
        className="logistics-editor"
        onSubmit={(event) => {
          event.preventDefault();
          void saveDraft();
        }}
      >
        <Paper className="logistics-card">
          <Typography variant="h6" component="h2">
            Склад и документы
          </Typography>
          <div className="logistics-fields">
            <TextField
              select
              label={draft.type === 'Transfer' ? 'Склад отправления' : 'Склад'}
              required
              disabled={readOnly || busy}
              value={draft.warehouseId}
              onChange={(event) =>
                change({
                  warehouseId: event.target.value,
                  destinationWarehouseId:
                    event.target.value === draft.destinationWarehouseId
                      ? null
                      : draft.destinationWarehouseId,
                })
              }
            >
              <MenuItem value="" disabled>
                Выберите склад
              </MenuItem>
              {warehouses.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.name} · {item.code}
                </MenuItem>
              ))}
            </TextField>
            {draft.type === 'Transfer' && (
              <TextField
                select
                label="Склад назначения"
                required
                disabled={readOnly || busy}
                value={draft.destinationWarehouseId || ''}
                onChange={(event) => change({ destinationWarehouseId: event.target.value })}
              >
                {warehouses
                  .filter((item) => item.id !== draft.warehouseId)
                  .map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.name} · {item.code}
                    </MenuItem>
                  ))}
              </TextField>
            )}
            <TextField
              label="Номер операции"
              placeholder="Присвоится при сохранении"
              value={draft.number}
              disabled={readOnly || busy}
              inputProps={{ maxLength: 64 }}
              onChange={(event) => change({ number: event.target.value })}
            />
            {draft.type !== 'Transfer' && (
              <TextField
                label={draft.type === 'Receipt' ? 'Поставщик' : 'Контрагент'}
                value={draft.counterparty}
                disabled={readOnly || busy}
                inputProps={{ maxLength: 200 }}
                onChange={(event) => change({ counterparty: event.target.value })}
              />
            )}
            <TextField
              className="logistics-wide"
              label={
                draft.type === 'Transfer'
                  ? 'Номер внутреннего документа'
                  : 'Номер УПД или документа'
              }
              value={draft.documentNumber}
              disabled={readOnly || busy}
              inputProps={{ maxLength: 120 }}
              onChange={(event) => change({ documentNumber: event.target.value })}
            />
            {draft.type === 'Withdrawal' && (
              <TextField
                className="logistics-wide"
                label="Причина выбытия"
                value={draft.reason}
                disabled={readOnly || busy}
                inputProps={{ maxLength: 200 }}
                helperText={readOnly ? undefined : 'Укажите перед проведением.'}
                onChange={(event) => change({ reason: event.target.value })}
              />
            )}
            <TextField
              className="logistics-wide"
              label="Комментарий"
              value={draft.notes}
              multiline
              minRows={2}
              disabled={readOnly || busy}
              inputProps={{ maxLength: 1000 }}
              onChange={(event) => change({ notes: event.target.value })}
            />
          </div>
          <LogisticsSources
            firmId={firmId}
            draft={prepared}
            disabled={busy}
            readOnly={readOnly}
            selectedBatch={linkedBatch}
            onChange={change}
          />
          {batch.isError && (
            <Alert
              severity="error"
              action={<Button onClick={() => void batch.refetch()}>Повторить</Button>}
            >
              Не удалось загрузить коды партии. Чтобы внести часть партии, отсканируйте или вставьте
              коды.
            </Alert>
          )}
        </Paper>
        <Paper className="logistics-card">
          <div className="logistics-card-heading">
            <Typography variant="h6" component="h2">
              Коды маркировки
            </Typography>
            <Chip
              label={record && readOnly ? record.codeCount : codeCount}
              size="small"
              variant="outlined"
            />
          </div>
          {!readOnly && (
            <>
              <div className="logistics-scan-row">
                <TextField
                  label="Сканер Data Matrix"
                  size="small"
                  value={scan}
                  placeholder="Сканируйте код и нажмите Enter"
                  inputRef={scanInput}
                  autoComplete="off"
                  disabled={busy}
                  onChange={(event) => setScan(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addScan();
                    }
                  }}
                />
                <Button
                  variant="outlined"
                  startIcon={<QrCodeScannerRounded />}
                  disabled={busy || !scan.trim()}
                  onClick={addScan}
                >
                  Добавить
                </Button>
              </div>
              {linkedBatch && (
                <Button
                  startIcon={<DownloadRounded />}
                  disabled={busy || !linkedBatch.codes.length}
                  onClick={() => {
                    if (
                      codeText.trim() &&
                      !window.confirm('Заменить текущий список всеми кодами выбранной партии?')
                    )
                      return;
                    setCodeText(linkedBatch.codes.map(formatDataMatrixCodeForDisplay).join('\n'));
                    setCodeError('');
                  }}
                >
                  Загрузить коды партии ({linkedBatch.codeCount})
                </Button>
              )}
            </>
          )}
          {readOnly && !record?.codes.length ? (
            <Typography color="text.secondary" variant="body2">
              Состав кодов доступен специалистам компании.
            </Typography>
          ) : (
            <TextField
              className="logistics-code-field"
              label={readOnly ? 'Состав операции' : 'Один код в строке'}
              value={codeText}
              onChange={(event) => {
                setCodeText(event.target.value);
                setCodeError('');
              }}
              multiline
              minRows={7}
              maxRows={13}
              fullWidth
              disabled={busy}
              InputProps={{ readOnly }}
              helperText={
                readOnly ? undefined : 'Можно вставить список или добавить коды сканером.'
              }
              error={!!codeError}
            />
          )}
          {codeError && <Alert severity="error">{codeError}</Alert>}
        </Paper>
        {error && (
          <Alert className="logistics-wide" severity="error">
            {error}
          </Alert>
        )}
        {!readOnly && (
          <div className="logistics-editor-actions logistics-wide">
            <Button
              type="submit"
              variant={record ? 'outlined' : 'contained'}
              startIcon={<SaveOutlined />}
              disabled={!canSave || (!!record && !dirty)}
            >
              {saving.isLoading ? 'Сохраняем…' : 'Сохранить черновик'}
            </Button>
            {record && (
              <Button
                type="button"
                variant="contained"
                startIcon={<CheckRounded />}
                disabled={
                  busy ||
                  dirty ||
                  record.codeCount === 0 ||
                  (record.type === 'Withdrawal' && !record.reason?.trim())
                }
                onClick={() => setConfirm(true)}
              >
                Провести на складе
              </Button>
            )}
          </div>
        )}
      </form>
      {invoiceShipment && (
        <LogisticsInvoiceDialog
          open={invoiceOpen}
          shipment={invoiceShipment}
          firm={firm}
          onClose={() => setInvoiceOpen(false)}
        />
      )}
      <Dialog
        open={confirm}
        onClose={() => {
          if (!busy) setConfirm(false);
        }}
        aria-labelledby="logistics-confirm-title"
      >
        <DialogTitle id="logistics-confirm-title">Провести складскую операцию?</DialogTitle>
        <DialogContent>
          <DialogContentText>{postConsequences[draft.type]}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)} disabled={busy}>
            Отмена
          </Button>
          <Button variant="contained" onClick={() => void postOperation()} disabled={busy}>
            {posting.isLoading ? 'Проводим…' : 'Провести'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
