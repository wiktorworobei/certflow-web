import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Pagination,
  TextField,
} from '@mui/material';
import {
  AddRounded,
  ArrowBackRounded,
  DownloadRounded,
  ExpandMoreRounded,
  OpenInNewRounded,
  RefreshRounded,
} from '@mui/icons-material';
import { EmptyState, ErrorState, Loading, useNotify, useWorkspace } from '../common';
import { crmApi } from '../crm/crmApi';
import { dealPath } from '../crm/CrmRegisters';
import { download } from '../store';
import { dateTime, errorMessage } from '../types';
import { FiscalUpload, guidPattern } from './FiscalUpload';
import {
  fiscalFilePath,
  fiscalProfile,
  fiscalStateLabels,
  operatorWebUrl,
  providerName,
  taxApi,
  type FiscalConnection,
  type FiscalDocument,
  type TaxKind,
} from './taxApi';

export function FiscalDocuments({ kind, dealId }: { kind: TaxKind; dealId?: string }) {
  const { firmId, canEdit } = useWorkspace();
  const [page, setPage] = useState(1);
  const [create, setCreate] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const validDeal = !dealId || guidPattern.test(dealId);
  const deal = crmApi.useCrmDealQuery(
    { firmId, id: dealId ?? '' },
    { skip: !dealId || !validDeal },
  );
  const list = taxApi.useFiscalDocumentsQuery(
    { firmId, kind, page, dealId },
    { skip: !validDeal, refetchOnMountOrArgChange: true },
  );
  const connection = taxApi.useFiscalConnectionQuery(firmId, { refetchOnMountOrArgChange: true });
  if (!validDeal) return <Alert severity="warning">Некорректная ссылка на сделку.</Alert>;
  if (dealId && deal.isError) return <ErrorState error={deal.error} retry={deal.refetch} />;
  if (list.isError) return <ErrorState error={list.error} retry={list.refetch} />;
  if (connection.isError) return <ErrorState error={connection.error} retry={connection.refetch} />;
  const data = list.currentData,
    settings = connection.currentData;
  if (!data || !settings || (dealId && !deal.currentData)) return <Loading />;
  const upd = kind === 'upd',
    ready = upd ? settings.diadocReady : settings.externReady;
  return (
    <>
      {deal.currentData && (
        <Button
          component={Link}
          to={dealPath(deal.currentData.id)}
          startIcon={<ArrowBackRounded />}
        >
          {deal.currentData.title}
        </Button>
      )}
      <section className="tax-panel">
        <div className="tax-head">
          <div>
            <h2>{upd ? 'Журнал УПД' : 'Журнал отчётности'}</h2>
            <p>
              {providerName(kind)} · {fiscalProfile(settings.profile)}
            </p>
          </div>
          <div className="tax-actions">
            <Button
              startIcon={<RefreshRounded />}
              disabled={list.isFetching}
              onClick={list.refetch}
            >
              Обновить журнал
            </Button>
            {canEdit && (
              <Button
                variant="contained"
                startIcon={<AddRounded />}
                onClick={() => setCreate(true)}
              >
                {upd ? 'Новый УПД' : 'Новый отчёт'}
              </Button>
            )}
          </div>
        </div>
        {!ready && (
          <Alert
            severity="info"
            action={
              <Button component={Link} to="/tax?tab=settings">
                Подключения
              </Button>
            }
          >
            Черновики сохраняются в ЗNAK. Для передачи через {providerName(kind)} укажите реквизиты
            подключения.
          </Alert>
        )}
        {!data.items.length ? (
          <EmptyState title={upd ? 'УПД пока нет' : 'Отчётов пока нет'}>
            {page > 1 && <Button onClick={() => setPage(1)}>Первая страница</Button>}
          </EmptyState>
        ) : (
          <ul className="tax-records">
            {data.items.map((doc) => (
              <li key={doc.id}>
                <button
                  className="tax-row"
                  type="button"
                  aria-expanded={open === doc.id}
                  onClick={() => setOpen(open === doc.id ? null : doc.id)}
                >
                  <span className="tax-record-title">
                    <strong>{doc.title}</strong>
                    <small>{doc.fileName}</small>
                  </span>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={doc.state === 'Warning' ? 'warning' : doc.state === 'Rejected' ? 'error' : doc.state === 'Accepted' ? 'success' : 'default'}
                    label={fiscalStateLabels[doc.state] ?? doc.state}
                  />
                  <small>{dateTime(doc.updatedAtUtc)}</small>
                  <ExpandMoreRounded />
                </button>
                {open === doc.id && (
                  <DocumentDetail
                    doc={doc}
                    connection={settings}
                    fetching={list.isFetching}
                    refresh={list.refetch}
                    onRemoved={() => {
                      setOpen(null);
                      setPage(1);
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {data.total > data.pageSize && (
          <Pagination
            className="tax-pagination"
            count={Math.ceil(data.total / data.pageSize)}
            page={page}
            onChange={(_, next) => setPage(next)}
          />
        )}
      </section>
      {canEdit && create && (
        <FiscalUpload
          kind={kind}
          profile={settings.profile}
          deal={
            deal.currentData ? { id: deal.currentData.id, name: deal.currentData.title } : undefined
          }
          onClose={() => setCreate(false)}
          onSaved={() => {
            setPage(1);
            setCreate(false);
          }}
        />
      )}
    </>
  );
}
type DialogAction = 'send' | 'sync' | 'rename' | 'delete';
function DocumentDetail({
  doc,
  connection,
  fetching,
  refresh,
  onRemoved,
}: {
  doc: FiscalDocument;
  connection: FiscalConnection;
  fetching: boolean;
  refresh: () => { unwrap: () => Promise<unknown> };
  onRemoved: () => void;
}) {
  const { firmId, canEdit } = useWorkspace();
  const notify = useNotify();
  const upd = doc.kind === 'upd';
  const [confirm, setConfirm] = useState<DialogAction | null>(null);
  const [expectedVersion, setExpectedVersion] = useState(doc.version);
  const [title, setTitle] = useState(doc.title);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [exchange, op] = taxApi.useFiscalExchangeMutation();
  const [edit, change] = taxApi.useEditFiscalDocumentMutation();
  const busy = op.isLoading || change.isLoading;
  const webUrl = doc.kind === 'report' ? operatorWebUrl(doc.webUrl) : undefined;
  // Readiness flags describe the active profile only. The server pins earlier documents to their own connection.
  const ready =
    doc.profile !== connection.profile || (upd ? connection.diadocReady : connection.externReady);
  const saveFile = async (tail: string, name: string) => {
    setError('');
    setDownloading(true);
    try {
      await download(fiscalFilePath(firmId, doc.id) + tail, name);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setDownloading(false);
    }
  };
  const trigger = (action: DialogAction) => {
    setError('');
    setConfirm(action);
    setExpectedVersion(doc.version);
    setTitle(doc.title);
  };
  const labels = {
    send: upd ? 'Отправить УПД' : 'Передать в Экстерн',
    sync: 'Запросить статус',
    rename: 'Переименовать',
    delete: 'Удалить черновик',
  };
  const apply = async () => {
    if (!confirm || busy || fetching) return;
    setError('');
    try {
      if (confirm === 'send' || confirm === 'sync')
        await exchange({ firmId, id: doc.id, version: expectedVersion, action: confirm }).unwrap();
      else {
        await edit({
          firmId,
          id: doc.id,
          version: expectedVersion,
          title: confirm === 'rename' ? title.trim() : undefined,
        }).unwrap();
      }
      setConfirm(null);
      if (confirm === 'delete') onRemoved();
      notify(
        confirm === 'send'
          ? 'Документ передан оператору'
          : confirm === 'sync'
            ? 'Статус обновлён'
            : confirm === 'delete'
              ? 'Черновик удалён'
              : 'Название сохранено',
      );
    } catch (reason) {
      setConfirm(null);
      setError(errorMessage(reason));
      // Operator failures can also advance the persisted concurrency version.
      try {
        await refresh().unwrap();
      } catch {
        /* The list handles a failed refresh. */
      }
    }
  };
  return (
    <div className="tax-detail">
      <dl>
        <div>
          <dt>Получатель</dt>
          <dd>
            {upd ? 'Ящик Диадока' : 'ИФНС'} · {doc.recipient}
          </dd>
        </div>
        <div>
          <dt>Контур документа</dt>
          <dd>{fiscalProfile(doc.profile)}</dd>
        </div>
        {doc.dealId && (
          <div>
            <dt>CRM</dt>
            <dd>
              <Link to={dealPath(doc.dealId)}>Карточка сделки</Link>
            </dd>
          </div>
        )}
      </dl>
      {doc.operatorStatus && <p>Ответ оператора · {doc.operatorStatus}</p>}
      <div className="tax-actions">
        <Button
          size="small"
          disabled={downloading}
          startIcon={<DownloadRounded />}
          onClick={() => void saveFile('/file', doc.fileName)}
        >
          Скачать XML
        </Button>
        {upd && (
          <Button
            size="small"
            disabled={downloading}
            onClick={() => void saveFile('/file?signature=true', doc.fileName + '.sig')}
          >
            Скачать подпись
          </Button>
        )}
        {canEdit && doc.editable && (
          <>
            <Button size="small" onClick={() => trigger('rename')}>
              Переименовать
            </Button>
            <Button size="small" color="error" onClick={() => trigger('delete')}>
              Удалить черновик
            </Button>
          </>
        )}
      </div>
      {doc.receipts?.length > 0 && (
        <div className="tax-receipts">
          <h3>Квитанции и документы оператора</h3>
          {doc.receipts.map((row) => (
            <div key={row.id}>
              <span>{row.name}</span>
              {row.canDownload ? (
                <Button
                  size="small"
                  disabled={downloading}
                  onClick={() => void saveFile(`/receipts/${row.id}`, row.name)}
                >
                  Скачать квитанцию
                </Button>
              ) : (
                <small>Файл пока недоступен</small>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="tax-actions">
        {webUrl && (
          <Button
            component="a"
            href={webUrl}
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<OpenInNewRounded />}
            variant="outlined"
          >
            Открыть в Экстерне
          </Button>
        )}
        {canEdit && (
          <Button
            variant="contained"
            disabled={!ready || fetching || busy}
            onClick={() => trigger(doc.state === 'Draft' ? 'send' : 'sync')}
          >
            {doc.state === 'Draft' ? labels.send : labels.sync}
          </Button>
        )}
      </div>
      {error && <Alert severity="error">{error}</Alert>}
      {confirm && (
        <Dialog
          open
          fullWidth
          maxWidth="xs"
          aria-label={labels[confirm]}
          onClose={() => {
            if (!busy) setConfirm(null);
          }}
        >
          <DialogTitle>{labels[confirm]}</DialogTitle>
          <DialogContent>
            <p>{doc.title}</p>
            {confirm === 'rename' ? (
              <TextField
                autoFocus
                fullWidth
                label="Название документа"
                value={title}
                inputProps={{ maxLength: 160 }}
                onChange={(e) => setTitle(e.target.value)}
              />
            ) : confirm === 'delete' ? (
              <p>Черновик и загруженные файлы будут удалены из журнала компании.</p>
            ) : (
              <>
                <p>
                  <strong>
                    {providerName(doc.kind)} · {fiscalProfile(doc.profile)}
                  </strong>
                </p>
                <p>
                  {upd ? 'Ящик покупателя' : 'ИФНС'} · {doc.recipient}
                </p>
                <p>
                  {confirm === 'sync'
                    ? 'ЗNAK запросит состояние документа у оператора.'
                    : upd
                      ? 'Диадок отправит покупателю исходный XML и загруженную подпись продавца.'
                      : 'Экстерн получит черновик. Проверка, подписание и отправка в ИФНС выполняются в кабинете Экстерна.'}
                </p>
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => setConfirm(null)}>
              Отмена
            </Button>
            <Button
              color={confirm === 'delete' ? 'error' : 'primary'}
              variant="contained"
              disabled={busy || fetching || (confirm === 'rename' && !title.trim())}
              onClick={() => void apply()}
            >
              {labels[confirm]}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
}
