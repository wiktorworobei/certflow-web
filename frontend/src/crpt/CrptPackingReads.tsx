import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, LinearProgress, TextField } from '@mui/material';
import { toTrueApiInformationCode } from '../marking/lib/honest-sign/codeNormalization';
import {
  packingApi,
  packingDocumentNames,
  type PackingMember,
  type PackingCursor,
} from './packingApi';

function Members({ rows }: { rows: PackingMember[] }) {
  return (
    <ul>
      {rows.map((row) => (
        <li className="crpt-mono" key={row.cis}>
          {row.cis}
          {row.members.length > 0 && (
            <details>
              <summary>Вложения · {row.members.length}</summary>
              <Members rows={row.members} />
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export function CrptPackingInspection({ group }: { group: string }) {
  const [code, setCode] = useState('');
  const inspect = useMutation({
    mutationFn: () => packingApi.inspect(group, toTrueApiInformationCode(code)),
  });
  const result = inspect.data;
  return (
    <section className="crpt-panel">
      <h3>Состав и история кода</h3>
      <form
        className="crpt-suz-dialog-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim() && !inspect.isPending) inspect.mutate();
        }}
      >
        <TextField
          autoComplete="off"
          disabled={inspect.isPending}
          size="small"
          label="Отсканируйте или введите код"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            inspect.reset();
          }}
        />
        <div>
          <Button variant="contained" type="submit" disabled={!code.trim() || inspect.isPending}>
            Проверить код
          </Button>
        </div>
      </form>
      {inspect.isPending && <LinearProgress />}
      {inspect.isError && <Alert severity="error">{inspect.error.message}</Alert>}
      {result && (
        <>
          {result.codeInfo.errorMessage && (
            <Alert severity="warning">{result.codeInfo.errorMessage}</Alert>
          )}
          <h4>{result.codeInfo.productName ?? result.codeInfo.requestedCode}</h4>
          <p>
            {[
              result.codeInfo.gtin,
              result.codeInfo.packageType,
              result.codeInfo.status,
              result.codeInfo.ownerInn,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>Родительская упаковка · {result.parent ?? 'нет данных'}</p>
          {result.members === null ? (
            <p>Честный знак не вернул состав.</p>
          ) : result.members.length === 0 ? (
            <p>Вложений нет.</p>
          ) : (
            <details open>
              <summary>Прямые вложения · {result.members.length}</summary>
              <Members rows={result.members} />
            </details>
          )}
          <h4>История вложений</h4>
          {result.events.length ? (
            <div className="crpt-table-wrap">
              <table className="crpt-table">
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Операция</th>
                    <th>Родитель</th>
                  </tr>
                </thead>
                <tbody>
                  {result.events.map((row, i) => (
                    <tr key={i}>
                      <td>{row.operationDate ?? '—'}</td>
                      <td>{row.operationType}</td>
                      <td>{row.parent ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>Событий нет.</p>
          )}
        </>
      )}
    </section>
  );
}

export function CrptPackingDocuments({
  companyId,
  environment,
  group,
}: {
  companyId: string;
  environment: string;
  group: string;
}) {
  const [cursors, setCursors] = useState<PackingCursor[]>([]);
  const [number, setNumber] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const cursor = cursors.at(-1) ?? null;
  const list = useQuery({
    queryKey: ['packing-documents', companyId, environment, group, filters, cursor],
    queryFn: ({ signal }) => packingApi.list(group, filters, cursor, signal),
  });
  const detail = useMutation({
    mutationFn: (id: string) => packingApi.get(group, id),
  });
  const composition = useMutation({
    mutationFn: (id: string) => packingApi.composition(group, id),
  });
  const atk = useMutation({ mutationFn: (id: string) => packingApi.currentAtk(group, id) });
  const reset = () => {
    detail.reset();
    composition.reset();
    atk.reset();
  };
  const error = list.error ?? detail.error ?? composition.error ?? atk.error;
  const busy = list.isFetching || detail.isPending || composition.isPending || atk.isPending;
  const item = detail.data;
  const next = list.data?.nextCursor;
  return (
    <section className="crpt-panel">
      <div className="crpt-panel-heading">
        <h3>Исходящие документы ГИС МТ</h3>
        <Button
          disabled={busy}
          onClick={() => {
            reset();
            void list.refetch();
          }}
        >
          Обновить
        </Button>
      </div>
      <form
        className="crpt-filters"
        onSubmit={(e) => {
          e.preventDefault();
          reset();
          setCursors([]);
          setFilters({
            ...(number.trim() && { number: number.trim() }),
            ...(status.trim() && { status: status.trim().toUpperCase() }),
            ...(from && { dateFrom: from + 'T00:00:00+03:00' }),
            ...(to && { dateTo: to + 'T23:59:59.999+03:00' }),
          });
        }}
      >
        <TextField
          label="Номер документа"
          className="crpt-search"
          size="small"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
        <TextField
          label="Статус ГИС МТ"
          size="small"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        />
        <TextField
          type="date"
          label="С даты"
          InputLabelProps={{ shrink: true }}
          size="small"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          type="date"
          label="По дату"
          InputLabelProps={{ shrink: true }}
          size="small"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button
          variant="outlined"
          type="submit"
          disabled={busy || Boolean(from && to && from > to)}
        >
          Найти
        </Button>
      </form>
      {busy && <LinearProgress />}
      {error && <Alert severity="error">{error.message}</Alert>}
      {list.data &&
        (list.data.items.length ? (
          <div className="crpt-table-wrap">
            <table className="crpt-table">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Документ</th>
                  <th>Статус</th>
                  <th>Действие</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((row) => (
                  <tr key={row.documentId}>
                    <td>
                      {row.documentDateUtc
                        ? new Date(row.documentDateUtc).toLocaleString('ru')
                        : '—'}
                    </td>
                    <td>
                      {packingDocumentNames[row.type ?? '']}
                      <small className="crpt-mono">{row.documentId}</small>
                    </td>
                    <td>{row.status}</td>
                    <td>
                      <Button
                        disabled={busy}
                        onClick={() => {
                          reset();
                          detail.mutate(row.documentId);
                        }}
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
          <p>Документов по заданным условиям нет.</p>
        ))}
      <div className="crpt-pagination">
        <Button
          disabled={busy || cursors.length === 0}
          onClick={() => {
            reset();
            setCursors(cursors.slice(0, -1));
          }}
        >
          Назад
        </Button>
        <span>{cursors.length + 1}</span>
        <Button
          disabled={busy || !next}
          onClick={() => {
            if (next) {
              reset();
              setCursors([...cursors, next]);
            }
          }}
        >
          Далее
        </Button>
      </div>
      {item && (
        <div className="crpt-suz-dialog-fields">
          <h4>
            {item.documentId} · {item.status}
          </h4>
          <p>
            {item.senderName} · ИНН {item.senderInn}
          </p>
          {item.errors.map((message, i) => (
            <Alert severity="error" key={i}>
              {message}
            </Alert>
          ))}
          {item.status === 'CHECKED_OK' && item.type === 'AGGREGATION_DOCUMENT' && (
            <Button disabled={busy} onClick={() => composition.mutate(item.documentId)}>
              Сверить состав набора
            </Button>
          )}
          {item.status === 'CHECKED_OK' && item.type === 'ATK_AGGREGATION' && (
            <Button disabled={busy} onClick={() => atk.mutate(item.documentId)}>
              Показать действующий АТК
            </Button>
          )}
          {atk.data && <p>Текущий АТК · {atk.data.currentAtk ?? 'общий АТК не найден'}</p>}
          {composition.data?.sets.map((row) => (
            <Alert
              key={row.kin}
              severity={
                row.actualCount === null
                  ? 'info'
                  : row.missingCount || row.unexpectedCount
                    ? 'warning'
                    : 'success'
              }
            >
              {row.kin} · По документу {row.expectedCount}.{' '}
              {row.actualCount === null
                ? 'Честный знак не вернул состав.'
                : 'Фактически ' +
                  row.actualCount +
                  ', отсутствует ' +
                  row.missingCount +
                  ', лишних ' +
                  row.unexpectedCount +
                  '.'}
            </Alert>
          ))}
        </div>
      )}
    </section>
  );
}
