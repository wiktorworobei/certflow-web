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
  Tab,
  Tabs,
  TextField,
} from '@mui/material';
import { AggregationWorkspace } from '../marking/components/honest-sign/AggregationWorkspace';
import { PRODUCT_GROUP_LABELS } from '../marking/components/honest-sign/constants';
import { participantsApiService } from '../marking/lib/honest-sign/participantsApiService';
import { cryptoProSignatureService } from '../marking/lib/honest-sign/cryptoProSignatureService';
import { toTrueApiInformationCode } from '../marking/lib/honest-sign/codeNormalization';
import { assertMarkingScope, captureMarkingScope } from '../marking/lib/workspace-scope';
import { CrptPackingDocuments, CrptPackingInspection } from './CrptPackingReads';
import type { CrptEnvironment } from './environment';
import {
  packingApi,
  packingDocumentNames,
  packingKinds,
  type PackingKind,
  type PackingDraft,
} from './packingApi';
import { parseTurnoverCodes, type TurnoverReceipt, type TurnoverState } from './turnover';
import { turnoverApi } from './turnoverApi';

type Props = {
  companyId: string;
  environment: CrptEnvironment;
  selectedThumbprint: string;
  onUnsavedChange: (dirty: boolean) => void;
};

const stateNames: Record<TurnoverState, string> = {
  Prepared: 'Подготовлен',
  Sending: 'Отправляется',
  Submitted: 'На обработке в ЧЗ',
  Accepted: 'Обработан успешно',
  Rejected: 'Отклонён',
  OutcomeUnknown: 'Результат неизвестен',
};
const groupName = (group: string) => PRODUCT_GROUP_LABELS[group] ?? group;
const normalizeCode = (code: string) => toTrueApiInformationCode(code).replace(/^\]d2/, '');
function readCodes(text: string, limit: number) {
  const values = parseTurnoverCodes(text, limit).map(normalizeCode);
  if (new Set(values).size !== values.length) throw new Error('В списке есть повторяющиеся коды.');
  return values;
}

type PackingAction =
  { type: 'prepare' } | { type: 'open' | 'submit' | 'refresh' | 'reconcile'; id: string };

export function CrptPackingWorkspace({
  companyId,
  environment,
  selectedThumbprint,
  onUnsavedChange,
}: Props) {
  const client = useQueryClient();
  const [tab, setTab] = useState('form');
  const [selectedGroup, setGroup] = useState('');
  const [kind, setKind] = useState<PackingKind>('PRODUCT_SET');
  const [parent, setParent] = useState('');
  const [children, setChildren] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const [transport, setTransport] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<TurnoverReceipt | null>(null);
  const [externalId, setExternalId] = useState('');
  const [page, setPage] = useState(1);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const groups = useQuery({
    queryKey: ['suz-groups', companyId, environment],
    queryFn: () => participantsApiService.getParticipantProductGroups(),
  });
  const group = groups.data?.includes(selectedGroup) ? selectedGroup : (groups.data?.[0] ?? '');
  const journalKey = ['packing-journal', companyId, environment];
  const journal = useQuery({
    queryKey: [...journalKey, page],
    enabled: tab === 'journal',
    queryFn: ({ signal }) => turnoverApi.page('Packing', page, signal),
  });
  const custom = kind.startsWith('ATK_');
  const needsParent = kind !== 'ATK_AGGREGATE';
  const needsChildren = !kind.endsWith('DISAGGREGATE');
  const maxCodes = custom ? 30000 : 10000;
  const dirty = Boolean(parent || children || partNumber || transport);
  useEffect(() => {
    onUnsavedChange(dirty);
    return () => onUnsavedChange(false);
  }, [dirty, onUnsavedChange]);

  const gtin = /^01(\d{14})21/.exec(normalizeCode(parent))?.[1] ?? '';
  const card = useMutation({ mutationFn: packingApi.setCard });
  const upload = useMutation({
    mutationFn: async ({ file, single }: { file: File; single: boolean }) => {
      if (file.size > 20 * 1024 * 1024 || !/\.(txt|csv)$/i.test(file.name))
        throw new Error('Выберите файл CSV или TXT до 20 МБ.');
      const codes = readCodes(await file.text(), maxCodes);
      if (single && codes.length !== 1)
        throw new Error('Файл упаковки должен содержать ровно один код.');
      return codes.join('\n');
    },
    onSuccess: (value, { single }) => {
      setTransport(false);
      if (single) {
        setParent(value);
        card.reset();
      } else setChildren(value);
    },
  });
  const task = useMutation({
    mutationFn: async (action: PackingAction) => {
      const scope = captureMarkingScope();
      if (action.type === 'prepare') {
        const parentCode = needsParent ? normalizeCode(parent) : '';
        const childCodes = needsChildren ? readCodes(children, maxCodes) : [];
        if (needsParent && !parentCode) throw new Error('Введите код упаковки.');
        if (childCodes.includes(parentCode))
          throw new Error('Уберите код родительской упаковки из списка вложений.');
        const draft: PackingDraft = {
          productGroup: group,
          kind,
          parentCode,
          childCodes,
          ...(kind === 'BOX' && { transportConfirmed: transport }),
          ...(kind === 'PRODUCT_SET' && partNumber.trim() && { partNumber: partNumber.trim() }),
        };
        const key = JSON.stringify(draft);
        if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
        return packingApi.prepare(draft, attempt.current.id);
      }
      if (action.type === 'refresh') return turnoverApi.refresh(action.id);
      if (action.type === 'reconcile') return turnoverApi.reconcile(action.id, externalId.trim());
      const current = await turnoverApi.get(action.id);
      assertMarkingScope(scope);
      if (current.operation !== 'Packing') throw new Error('Откройте документ упаковки.');
      if (action.type === 'open' || current.state !== 'Prepared') return current;
      if (
        !confirmed ||
        !receipt ||
        current.id !== receipt.id ||
        current.payloadHash !== receipt.payloadHash ||
        !current.documentJson ||
        current.documentJson !== receipt.documentJson ||
        !selectedThumbprint ||
        current.certificateThumbprint?.toUpperCase() !== selectedThumbprint.toUpperCase()
      )
        throw new Error('Документ или сертификат изменился. Откройте документ заново.');
      const signature = await cryptoProSignatureService.signDetached({
        thumbprint: selectedThumbprint,
        message: current.documentJson,
        cadesType: 'bes',
      });
      assertMarkingScope(scope);
      return turnoverApi.submit(current.id, {
        certificateThumbprint: selectedThumbprint,
        payloadHash: current.payloadHash,
        signature: cryptoProSignatureService.normalizeDetachedSignature(signature.pkcs7),
      });
    },
    onSuccess: (record, action) => {
      setReceipt(record);
      setConfirmed(false);
      setExternalId('');
      if (action.type === 'prepare') {
        setParent('');
        setChildren('');
        setPartNumber('');
        setTransport(false);
        attempt.current = null;
        card.reset();
        setPage(1);
      }
    },
    onSettled: () => void client.invalidateQueries({ queryKey: journalKey }),
  });
  const busy = task.isPending || upload.isPending || card.isPending;
  const uploadButton = (single: boolean, label: string) => (
    <Button component="label" variant="outlined" disabled={busy}>
      {label}
      <input
        hidden
        disabled={busy}
        type="file"
        accept=".csv,.txt"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) upload.mutate({ file, single });
        }}
      />
    </Button>
  );
  const uncertain = receipt?.state === 'OutcomeUnknown' || receipt?.state === 'Sending';
  return (
    <div className="crpt-suz">
      <Tabs
        value={tab}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="Операции с упаковками"
        onChange={(_, value: string) => {
          if (!busy) {
            task.reset();
            setTab(value);
          }
        }}
      >
        <Tab value="form" label="Упаковка и АТК" />
        <Tab value="inspect" label="Проверка состава" />
        <Tab value="journal" label="Мои документы" />
        <Tab value="documents" label="Исходящие в ЧЗ" />
        <Tab value="sscc" label="Складские SSCC" />
      </Tabs>
      {groups.isPending && <LinearProgress />}
      {groups.isError && (
        <Alert
          severity="error"
          action={<Button onClick={() => void groups.refetch()}>Повторить</Button>}
        >
          {groups.error.message}
        </Alert>
      )}
      {groups.data?.length === 0 && (
        <Alert severity="warning">Участнику не назначены товарные группы.</Alert>
      )}
      {tab !== 'sscc' && tab !== 'journal' && group && (
        <TextField
          select
          size="small"
          label="Товарная группа"
          fullWidth
          disabled={busy}
          value={group}
          onChange={(e) => {
            setGroup(e.target.value);
            setTransport(false);
            task.reset();
          }}
        >
          {groups.data?.map((item) => (
            <MenuItem key={item} value={item}>
              {groupName(item)}
            </MenuItem>
          ))}
        </TextField>
      )}
      {tab === 'form' && (
        <section className="crpt-panel">
          <h3>Новый документ упаковки</h3>
          <div className="crpt-suz-dialog-fields">
            <TextField
              select
              value={kind}
              label="Операция"
              size="small"
              disabled={busy}
              onChange={(e) => {
                setKind(e.target.value as PackingKind);
                task.reset();
                card.reset();
                setTransport(false);
              }}
            >
              {Object.entries(packingKinds).map(([id, label]) => (
                <MenuItem key={id} value={id}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
            {needsParent && (
              <>
                <TextField
                  label={
                    custom
                      ? 'Код АТК'
                      : kind === 'PRODUCT_SET'
                        ? 'Код набора (КИН)'
                        : 'Код упаковки'
                  }
                  size="small"
                  autoComplete="off"
                  disabled={busy}
                  value={parent}
                  onChange={(e) => {
                    setParent(e.target.value);
                    card.reset();
                    setTransport(false);
                  }}
                />
                <div className="crpt-toolbar">
                  {uploadButton(
                    true,
                    kind === 'PRODUCT_SET' ? 'Загрузить КИН из файла' : 'Загрузить код упаковки',
                  )}
                  {kind === 'PRODUCT_SET' && (
                    <Button disabled={!gtin || busy} onClick={() => card.mutate(gtin)}>
                      Состав по карточке НК
                    </Button>
                  )}
                </div>
              </>
            )}
            {kind === 'PRODUCT_SET' && (
              <>
                {card.isError && <Alert severity="warning">{card.error.message}</Alert>}
                {card.data && (
                  <div>
                    <strong>
                      {card.data.productName ?? 'Состав набора'} · {card.data.gtin}
                    </strong>
                    {card.data.items.map((x) => (
                      <p key={x.gtin}>
                        {x.gtin} · {x.quantity || 'переменное количество'}
                      </p>
                    ))}
                  </div>
                )}
                <TextField
                  size="small"
                  label="Номер партии набора (при наличии)"
                  value={partNumber}
                  disabled={busy}
                  onChange={(e) => setPartNumber(e.target.value)}
                />
              </>
            )}
            {needsChildren && (
              <>
                <TextField
                  multiline
                  minRows={5}
                  maxRows={12}
                  label="Коды вложений"
                  disabled={busy}
                  value={children}
                  onChange={(e) => {
                    setChildren(e.target.value);
                    setTransport(false);
                  }}
                  helperText={
                    'Сканируйте или вставьте по одному коду в строке. До ' +
                    maxCodes.toLocaleString('ru') +
                    ' кодов.'
                  }
                />
                <div className="crpt-toolbar">
                  {uploadButton(false, 'Загрузить вложения CSV/TXT')}
                </div>
              </>
            )}
            {kind === 'BOX' && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={transport}
                    disabled={busy}
                    onChange={(e) => setTransport(e.target.checked)}
                  />
                }
                label="Подтверждаю уникальность кода КИТУ и фактический состав упаковки"
              />
            )}
          </div>
          {upload.isError && <Alert severity="error">{upload.error.message}</Alert>}
          {busy && <LinearProgress />}
          <Button
            variant="contained"
            disabled={
              busy ||
              !group ||
              (needsParent && !parent.trim()) ||
              (needsChildren && !children.trim()) ||
              (kind === 'BOX' && !transport)
            }
            onClick={() => task.mutate({ type: 'prepare' })}
          >
            Проверить и подготовить
          </Button>
        </section>
      )}
      {tab === 'inspect' && group && <CrptPackingInspection key={group} group={group} />}
      {tab === 'documents' && group && (
        <CrptPackingDocuments
          key={group}
          group={group}
          companyId={companyId}
          environment={environment}
        />
      )}
      {tab === 'sscc' && groups.data && (
        <section className="crpt-panel">
          <AggregationWorkspace
            companyId={companyId}
            productGroups={groups.data}
            selectedThumbprint={selectedThumbprint}
          />
        </section>
      )}
      {tab === 'journal' && (
        <section className="crpt-panel">
          <div className="crpt-panel-heading">
            <h3>Мои документы упаковки</h3>
            <Button onClick={() => void journal.refetch()} disabled={journal.isFetching}>
              Обновить
            </Button>
          </div>
          {journal.isFetching && <LinearProgress />}
          {journal.isError && <Alert severity="error">{journal.error.message}</Alert>}
          {journal.data &&
            (journal.data.items.length ? (
              <div className="crpt-table-wrap">
                <table className="crpt-table">
                  <thead>
                    <tr>
                      <th>Дата</th>
                      <th>Документ</th>
                      <th>Группа</th>
                      <th>Кодов</th>
                      <th>Статус</th>
                      <th>Действие</th>
                    </tr>
                  </thead>
                  <tbody>
                    {journal.data.items.map((item) => (
                      <tr key={item.id}>
                        <td>{new Date(item.createdAtUtc).toLocaleString('ru')}</td>
                        <td>
                          {packingDocumentNames[item.documentType]}
                          <small>{item.externalDocumentId}</small>
                        </td>
                        <td>{groupName(item.productGroup)}</td>
                        <td>{item.codesCount}</td>
                        <td>{stateNames[item.state]}</td>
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
            ) : (
              <p>Документов упаковки пока нет.</p>
            ))}
          <div className="crpt-pagination">
            <Button disabled={page === 1 || journal.isFetching} onClick={() => setPage(page - 1)}>
              Назад
            </Button>
            <span>{page}</span>
            <Button
              disabled={!journal.data?.hasNextPage || journal.isFetching}
              onClick={() => setPage(page + 1)}
            >
              Далее
            </Button>
          </div>
        </section>
      )}
      {!receipt && task.isError && <Alert severity="error">{task.error.message}</Alert>}
      {receipt && (
        <Dialog
          open
          fullWidth
          maxWidth="md"
          onClose={() => {
            if (!busy) setReceipt(null);
          }}
        >
          <DialogTitle>
            {packingDocumentNames[receipt.documentType]} · {stateNames[receipt.state]}
          </DialogTitle>
          <DialogContent>
            <p>
              {groupName(receipt.productGroup)} · ИНН {receipt.participantInn} · Кодов{' '}
              {receipt.codesCount}
            </p>
            {receipt.externalDocumentId && (
              <p className="crpt-mono">
                {receipt.externalDocumentId} · {receipt.externalStatus}
              </p>
            )}
            {receipt.error && !uncertain && <Alert severity="error">{receipt.error}</Alert>}
            {receipt.statusCheckError && (
              <Alert severity="warning">
                Не удалось обновить статус. Повторите проверку позже.
              </Alert>
            )}
            {receipt.documentJson && (
              <>
                <pre className="crpt-document-json">{receipt.documentJson}</pre>
                <FormControlLabel
                  control={
                    <Checkbox
                      disabled={busy}
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                  }
                  label={
                    'Подтверждаю состав документа и отправку в ' +
                    (environment === 'production' ? 'рабочий контур' : 'песочницу')
                  }
                />
              </>
            )}
            {uncertain && (
              <>
                <Alert severity="warning">
                  Проверьте исходящие документы в Честном знаке и укажите номер для сверки состава.
                </Alert>
                <TextField
                  fullWidth
                  disabled={busy}
                  label="Номер документа в ЧЗ"
                  value={externalId}
                  onChange={(e) => setExternalId(e.target.value)}
                />
              </>
            )}
            {task.isError && <Alert severity="error">{task.error.message}</Alert>}
            {busy && <LinearProgress />}
          </DialogContent>
          <DialogActions>
            <Button
              disabled={busy}
              onClick={() => {
                task.reset();
                setReceipt(null);
              }}
            >
              Закрыть
            </Button>
            {receipt.externalDocumentId && (
              <Button
                disabled={busy}
                onClick={() => task.mutate({ type: 'refresh', id: receipt.id })}
              >
                Обновить статус
              </Button>
            )}
            {uncertain && (
              <Button
                disabled={busy || !externalId.trim()}
                onClick={() => task.mutate({ type: 'reconcile', id: receipt.id })}
              >
                Сверить
              </Button>
            )}
            {receipt.documentJson && (
              <Button
                variant="contained"
                disabled={busy || !confirmed || !selectedThumbprint}
                onClick={() => task.mutate({ type: 'submit', id: receipt.id })}
              >
                Подписать и отправить
              </Button>
            )}
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
}
