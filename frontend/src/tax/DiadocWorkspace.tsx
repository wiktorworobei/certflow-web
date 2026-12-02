import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Chip, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { DownloadRounded, RefreshRounded, SendOutlined } from '@mui/icons-material';
import { EmptyState, ErrorState, Loading, useWorkspace } from '../common';
import { dateTime } from '../types';
import { DiadocSendDialog } from './DiadocSendDialog';
import {
  diadocApi,
  downloadDiadocDocument,
  type DiadocBox,
  type DiadocContext,
  type DiadocDirection,
  type DiadocDocument,
} from './diadocApi';
import { fiscalProfile, taxApi } from './taxApi';

export function DiadocWorkspace() {
  const { firmId } = useWorkspace();
  const connection = taxApi.useFiscalConnectionQuery(firmId, { refetchOnMountOrArgChange: true });
  const settings = connection.currentData;
  return (
    <section className="tax-panel" aria-labelledby="diadoc-title">
      <div className="tax-head">
        <div>
          <h2 id="diadoc-title">Диадок</h2>
          {settings && <p>{fiscalProfile(settings.profile)}</p>}
        </div>
        <Button component={Link} to="/tax?tab=settings">
          Подключение Диадока
        </Button>
      </div>
      {connection.isError ? (
        <ErrorState error={connection.error} retry={connection.refetch} />
      ) : !settings || connection.isFetching ? (
        <Loading />
      ) : !settings.diadocReady ? (
        <Alert severity="info">
          Администратор компании может указать реквизиты ящика и токен доступа в настройках обмена.
        </Alert>
      ) : (
        <DiadocMailbox
          key={`${firmId}:${settings.profile}:${settings.diadocBoxId}`}
          connection={{ firmId, profile: settings.profile, boxId: settings.diadocBoxId }}
        />
      )}
    </section>
  );
}

function DiadocMailbox({ connection }: { connection: DiadocContext }) {
  const boxes = diadocApi.useDiadocBoxesQuery(connection, { refetchOnMountOrArgChange: true });
  const mailbox = boxes.currentData?.items.find(
    (box) => box.boxId.toLowerCase() === connection.boxId.toLowerCase(),
  );
  if (boxes.isError) return <ErrorState error={boxes.error} retry={boxes.refetch} />;
  if (!boxes.currentData || boxes.isFetching) return <Loading />;
  if (!mailbox)
    return <Alert severity="warning">Настроенный ящик недоступен. Проверьте подключение.</Alert>;
  return <DiadocRegister connection={connection} mailbox={mailbox} />;
}

function DiadocRegister({
  connection,
  mailbox,
}: {
  connection: DiadocContext;
  mailbox: DiadocBox;
}) {
  const { canEdit } = useWorkspace();
  const [direction, setDirection] = useState<DiadocDirection>('inbound');
  const [cursors, setCursors] = useState<string[]>([]);
  const [compose, setCompose] = useState(false);
  const list = diadocApi.useDiadocDocumentsQuery(
    { ...connection, direction, cursor: cursors.at(-1) },
    { refetchOnMountOrArgChange: true },
  );
  const data = list.currentData;
  const nextCursor = data?.nextCursor;
  const canAdvance = !!nextCursor && !cursors.includes(nextCursor);
  return (
    <>
      <div className="diadoc-toolbar">
        <p>
          <strong>{mailbox.title || 'Ящик компании'}</strong>
          <small>
            {[mailbox.inn && `ИНН ${mailbox.inn}`, mailbox.kpp && `КПП ${mailbox.kpp}`]
              .filter(Boolean)
              .join(' · ') || mailbox.boxId}
          </small>
        </p>
        <div className="tax-actions">
          <Button startIcon={<RefreshRounded />} disabled={list.isFetching} onClick={list.refetch}>
            Обновить документы
          </Button>
          {canEdit && (
            <Button
              variant="contained"
              startIcon={<SendOutlined />}
              onClick={() => setCompose(true)}
            >
              Новый документ
            </Button>
          )}
        </div>
      </div>
      <ToggleButtonGroup
        size="small"
        exclusive
        aria-label="Направление документов"
        value={direction}
        onChange={(_, value: DiadocDirection | null) => {
          if (!value) return;
          setDirection(value);
          setCursors([]);
        }}
      >
        <ToggleButton value="inbound">Входящие</ToggleButton>
        <ToggleButton value="outbound">Исходящие</ToggleButton>
      </ToggleButtonGroup>
      {list.isError ? (
        <ErrorState error={list.error} retry={list.refetch} />
      ) : !data ? (
        <Loading />
      ) : data.items.length ? (
        <ul className="tax-records" aria-label="Документы Диадока">
          {data.items.map((row) => (
            <DiadocDocumentRow
              key={`${row.messageId}:${row.entityId}`}
              row={row}
              connection={connection}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          title={direction === 'inbound' ? 'Нет входящих документов' : 'Нет исходящих документов'}
        />
      )}
      {(cursors.length > 0 || canAdvance) && (
        <nav className="tax-actions diadoc-pagination" aria-label="Страницы документов">
          <Button
            disabled={!cursors.length || list.isFetching}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Назад
          </Button>
          <span>Страница {cursors.length + 1}</span>
          <Button
            disabled={!canAdvance || list.isFetching}
            onClick={() => {
              if (nextCursor) setCursors([...cursors, nextCursor]);
            }}
          >
            Далее
          </Button>
        </nav>
      )}
      {canEdit && compose && (
        <DiadocSendDialog
          connection={connection}
          mailbox={mailbox}
          onClose={() => setCompose(false)}
          onSent={() => {
            setCompose(false);
            setCursors([]);
            setDirection('outbound');
          }}
        />
      )}
    </>
  );
}

function DiadocDocumentRow({
  row,
  connection,
}: {
  row: DiadocDocument;
  connection: DiadocContext;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: unknown } | null>(null);
  const title = row.title || row.fileName || 'Документ';
  return (
    <li>
      <div className="diadoc-row">
        <div className="tax-record-title">
          <strong>{title}</strong>
          {row.fileName && row.fileName !== title && <small>{row.fileName}</small>}
          {row.counterparty && <small>Ящик контрагента · {row.counterparty}</small>}
        </div>
        <div className="diadoc-row-meta">
          {row.status && <Chip size="small" variant="outlined" label={row.status} />}
          {row.dateUtc && <time dateTime={row.dateUtc}>{dateTime(row.dateUtc)}</time>}
        </div>
        <Button
          size="small"
          startIcon={<DownloadRounded />}
          disabled={busy}
          aria-label={`Скачать ${row.fileName || title}`}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await downloadDiadocDocument(connection, row);
            } catch (reason) {
              setError({ reason });
            } finally {
              setBusy(false);
            }
          }}
        >
          Скачать
        </Button>
      </div>
      {error && <ErrorState error={error.reason} />}
    </li>
  );
}
