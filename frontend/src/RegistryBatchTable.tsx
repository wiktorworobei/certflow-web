import { useMemo, useState } from 'react';
import { Alert, Button, Chip, MenuItem, Pagination, TextField, Typography } from '@mui/material';
import { DownloadRounded } from '@mui/icons-material';
import { registryCard } from './registryLookup';
import type { RegistrySection } from './marketplaceApi';
import { type BatchRow, csvReport } from './registryBatchReport';

export function saveBatchCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function RegistryBatchTable({
  rows,
  section,
  production,
  errors = false,
  changes = false,
}: {
  rows: BatchRow[];
  section: RegistrySection;
  production: boolean;
  errors?: boolean;
  changes?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const captions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const status = row.status + (row.inRussia ? ' · РФ — ' + row.inRussia : '');
      counts.set(status, 1 + (counts.get(status) || 0));
    }
    return [...counts.entries()];
  }, [rows]);
  const selected = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!filter || r.status + (r.inRussia ? ' · РФ — ' + r.inRussia : '') === filter) &&
        (!term ||
          [r.number, r.id, r.maker, r.product, r.inn, r.reason].some((v) =>
            v.toLowerCase().includes(term),
          )),
    );
  }, [query, filter, rows]);
  const count = Math.max(1, Math.ceil(selected.length / 25));
  const current = Math.min(page, count);
  if (!rows.length)
    return (
      <Alert severity="info">
        {errors
          ? 'В файле нет ошибок.'
          : changes
            ? 'В файле за указанный период нет изменений.'
            : 'Реестр вернул пустой файл.'}
      </Alert>
    );
  return (
    <section className="batch-report" aria-label="Таблица результатов">
      <div className="batch-report-heading">
        <div>
          <Typography component="h3" variant="h6">
            {errors ? 'Ошибки по строкам' : changes ? 'Изменения статусов' : 'Результаты проверки'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Показано {selected.length.toLocaleString('ru-RU')} из{' '}
            {rows.length.toLocaleString('ru-RU')} ·{' '}
            {production ? 'Рабочий контур' : 'Тестовый контур'}
          </Typography>
        </div>
        <Button
          variant="outlined"
          startIcon={<DownloadRounded />}
          disabled={!selected.length}
          onClick={() =>
            saveBatchCsv(
              csvReport(selected, section, production),
              section + (errors ? '-errors' : '-results') + '.csv',
            )
          }
        >
          Скачать CSV
        </Button>
      </div>
      {!production && (
        <Alert severity="info">
          Тестовые сведения не подтверждают статус документа в рабочем реестре.
        </Alert>
      )}
      {!errors && (
        <div className="batch-breakdown">
          {captions.slice(0, 12).map(([label, num]) => (
            <Chip
              key={label}
              variant={filter === label ? 'filled' : 'outlined'}
              color={filter === label ? 'primary' : 'default'}
              label={label + ' · ' + num}
              onClick={() => {
                setFilter(filter === label ? '' : label);
                setPage(1);
              }}
            />
          ))}
        </div>
      )}
      <div className="batch-tools">
        <TextField
          label="Поиск по результатам"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Номер, ID, продукция или изготовитель"
        />
        {!errors && (
          <TextField
            select
            label="Статус в реестре"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
          >
            <MenuItem value="">Все статусы</MenuItem>
            {captions.map(([status]) => (
              <MenuItem value={status} key={status}>
                {status}
              </MenuItem>
            ))}
          </TextField>
        )}
      </div>
      {!selected.length ? (
        <Alert severity="info">По заданным условиям ничего не найдено.</Alert>
      ) : (
        <div className="batch-table-frame">
          <table className="batch-results">
            <thead>
              <tr>
                <th>Документ</th>
                <th>{errors ? 'Причина' : 'Статус в реестре'}</th>
                <th>{errors ? 'ИНН заявителя' : 'Изготовитель и продукция'}</th>
                <th>{errors ? 'Совпадения' : 'Действует по'}</th>
              </tr>
            </thead>
            <tbody>
              {selected.slice((current - 1) * 25, current * 25).map((r, i) => {
                const url = registryCard(section, r.id);
                const name = r.number || r.id || 'Номер не указан';
                return (
                  <tr key={i}>
                    <td data-label="Документ">
                      {url ? (
                        <a target="_blank" rel="noopener noreferrer" href={url}>
                          {name}
                        </a>
                      ) : (
                        name
                      )}
                      {r.number && r.id && <small>ID {r.id}</small>}
                      {r.registered && <small>Регистрация · {r.registered}</small>}
                    </td>
                    <td data-label={errors ? 'Причина' : 'Статус в реестре'}>
                      {!errors && <strong>{r.status}</strong>}
                      {r.inRussia && <small>В РФ · {r.inRussia}</small>}
                      {r.reason && <div>{r.reason}</div>}
                    </td>
                    <td data-label={errors ? 'ИНН заявителя' : 'Изготовитель и продукция'}>
                      {errors ? (
                        r.inn || '—'
                      ) : (
                        <>
                          {r.maker || '—'}
                          {r.product && <small>{r.product}</small>}
                        </>
                      )}
                    </td>
                    <td data-label={errors ? 'Совпадения' : 'Действует по'}>
                      {(errors ? r.matches : r.end) || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {count > 1 && (
        <Pagination
          size="small"
          count={count}
          page={current}
          onChange={(_, p) => setPage(p)}
          siblingCount={0}
        />
      )}
      <Typography variant="caption" color="text.secondary">
        CSV включает все строки с учётом фильтров. Для сверки срока и реквизитов используйте
        «Проверить документ».
      </Typography>
    </section>
  );
}
