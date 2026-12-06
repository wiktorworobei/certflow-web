import { useId, useState, useSyncExternalStore } from 'react';
import { Button, Checkbox, FormControlLabel, Paper } from '@mui/material';
import { ExpandMoreRounded, HistoryRounded } from '@mui/icons-material';
import {
  clearJournal,
  journalEntries,
  journalLimit,
  journalResult,
  subscribeJournal,
} from './journalStore';
import './request-journal.css';

const labels = {
  list: 'Список деклараций',
  read: 'Получение по ID',
  draft: 'Создание черновика',
  edit: 'Редактирование',
};
const channels = { desktop: 'Приложение', server: 'Сервер ЗNAK', extension: 'Расширение' };
const timestamp = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const date = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' });

export function RequestJournal() {
  const entries = useSyncExternalStore(subscribeJournal, journalEntries);
  const [open, setOpen] = useState(false);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const panel = useId();
  const errors = entries.filter((entry) => !['success', 'cancelled'].includes(entry.outcome));
  const rows = errorsOnly ? errors : entries;
  return (
    <Paper component="section" variant="outlined" className="fgis-journal">
      <button
        type="button"
        className="fgis-journal-toggle"
        aria-label="Журнал запросов ФГИС"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        <HistoryRounded fontSize="small" />
        <strong>Журнал запросов ФГИС</strong>
        <span className="fgis-journal-count">{entries.length}</span>
        <ExpandMoreRounded className="fgis-journal-chevron" />
      </button>
      <div hidden={!open} id={panel}>
        {open && (
          <>
            <div className="fgis-journal-toolbar">
              <p>
                Последние {journalLimit} запросов в этом сеансе. При выходе или смене компании
                журнал очищается.
              </p>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={errorsOnly}
                    onChange={(e) => setErrorsOnly(e.target.checked)}
                  />
                }
                label="Только ошибки"
              />
              <Button
                size="small"
                disabled={!entries.length}
                onClick={() => {
                  clearJournal();
                  setErrorsOnly(false);
                }}
              >
                Очистить журнал
              </Button>
            </div>
            {rows.length ? (
              <div className="fgis-journal-scroll" tabIndex={0}>
                <table aria-label="Запросы к ФГИС">
                  <thead>
                    <tr>
                      <th>Время</th>
                      <th>Метод</th>
                      <th>Операция</th>
                      <th>Канал</th>
                      <th>Результат</th>
                      <th>Длительность</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((entry) => (
                      <tr key={entry.sequence}>
                        <td>
                          <time dateTime={new Date(entry.time).toISOString()}>
                            {date.format(entry.time)} · {timestamp.format(entry.time)}
                          </time>
                        </td>
                        <td>
                          <code>{entry.operation === 'read' ? 'GET' : 'POST'}</code>
                        </td>
                        <td>{labels[entry.operation]}</td>
                        <td>{entry.transport ? channels[entry.transport] : '—'}</td>
                        <td>
                          <span className="fgis-journal-status" data-outcome={entry.outcome}>
                            {entry.status ? 'HTTP ' + entry.status + ' · ' : ''}
                            {journalResult(entry)}
                          </span>
                        </td>
                        <td>{entry.elapsed.toLocaleString('ru-RU')} мс</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="fgis-journal-empty">
                {errorsOnly ? 'Ошибок нет.' : 'Здесь появятся результаты запросов к ФГИС.'}
              </p>
            )}
          </>
        )}
      </div>
    </Paper>
  );
}
