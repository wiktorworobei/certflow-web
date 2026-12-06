import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  Menu,
  MenuItem,
  Snackbar,
  LinearProgress,
  Pagination,
  TextField,
  Typography,
} from '@mui/material';
import { CheckRounded, NotificationsNoneRounded, RefreshRounded } from '@mui/icons-material';
import { ErrorState, Loading, Section, useWorkspace } from './common';
import { dateTime, errorMessage } from './types';
import { registryMonitoringApi, type RegistryWatch } from './registryMonitoringApi';
import { registrySections, registryCard } from './registryLookup';
import type { RegistrySection } from './marketplaceApi';
import { store } from './store';
import { captureRequestScope, isRequestScopeCurrent } from './requestScope';
import './registryChecks.css';
import './registryWatch.css';

export function RegistryNotificationBell() {
  const { firmId } = useWorkspace();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const query = registryMonitoringApi.useRegistryNotificationsQuery(
    { firmId, unreadOnly: true, pageSize: 6 },
    { pollingInterval: 60000, skip: !firmId },
  );
  const [read, state] = registryMonitoringApi.useReadRegistryNotificationMutation();
  const [error, setError] = useState('');
  const count = query.currentData?.unreadCount ?? 0;
  const [popup, setPopup] = useState(false);
  const previous = useRef<{ count: number; first?: string } | null>(null);
  const first = query.currentData?.items?.[0]?.id;
  useEffect(() => {
    if (!query.currentData) return;
    const last = previous.current;
    previous.current = { count, first };
    if (!count) setPopup(false);
    else if (last && count > last.count && first && first !== last.first) setPopup(true);
  }, [query.currentData, count, first]);
  const refresh = query.refetch;
  useEffect(() => {
    if (!firmId) return;
    function sync() {
      if (document.visibilityState === 'visible') void refresh();
    }
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
    };
  }, [firmId, refresh]);
  return (
    <>
      <IconButton
        className="registry-notification-bell"
        aria-label={`Уведомления реестра${count ? `: ${count} непрочитанных` : ''}`}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => {
          setAnchor(e.currentTarget);
          setPopup(false);
          setError('');
        }}
      >
        <Badge badgeContent={count} max={99} color="error">
          <NotificationsNoneRounded fontSize="small" />
        </Badge>
      </IconButton>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        PaperProps={{ sx: { width: 430, maxWidth: 'calc(100vw - 24px)', p: 1 } }}
      >
        <Box sx={{ p: 1.5 }}>
          <Typography variant="subtitle1">Изменения статусов деклараций</Typography>
          <Typography variant="caption" color="text.secondary">
            Непрочитанных · {count}
          </Typography>
        </Box>
        {query.error && (
          <Box sx={{ p: 1 }}>
            <ErrorState error={query.error} retry={query.refetch} />
          </Box>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {!query.isLoading && !query.error && !query.currentData?.items?.length && (
          <Typography sx={{ px: 1.5, py: 2 }} color="text.secondary">
            Новых уведомлений нет.
          </Typography>
        )}
        {query.currentData?.items?.map((item) => (
          <MenuItem
            key={item.id}
            component={RouterLink}
            to={`/declarations/${item.declarationId}`}
            onClick={async () => {
              try {
                await read({ firmId, id: item.id }).unwrap();
                setAnchor(null);
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
            sx={{
              whiteSpace: 'normal',
              display: 'block',
              borderTop: '1px solid var(--border)',
              py: 1.5,
            }}
          >
            <Typography variant="subtitle2">{item.title}</Typography>
            <Typography variant="body2" sx={{ my: 0.7, overflowWrap: 'anywhere' }}>
              {item.message}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {dateTime(item.occurredAtUtc)}
            </Typography>
          </MenuItem>
        ))}
        <Box sx={{ p: 1, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            component={RouterLink}
            to="/registries?tab=monitoring"
            onClick={() => setAnchor(null)}
          >
            Все уведомления
          </Button>
          <Button
            disabled={!count || state.isLoading}
            onClick={async () => {
              try {
                await read({ firmId }).unwrap();
                setAnchor(null);
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            Прочитать все
          </Button>
        </Box>
      </Menu>
      <Snackbar
        open={popup && !!count && !anchor}
        autoHideDuration={7500}
        onClose={() => setPopup(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert severity="info" variant="filled" onClose={() => setPopup(false)}>
          Новые уведомления реестра · {count} непрочитанных
          <Button
            component={RouterLink}
            to="/registries?tab=monitoring"
            color="inherit"
            size="small"
            onClick={() => setPopup(false)}
          >
            Посмотреть
          </Button>
        </Alert>
      </Snackbar>
    </>
  );
}

export function RegistryWatchPanel({ id }: { id: string }) {
  const { firmId, canEdit } = useWorkspace();
  const watch = registryMonitoringApi.useRegistryWatchQuery({ firmId, id });
  const summary = registryMonitoringApi.useRegistryMonitoringSummaryQuery(firmId);
  const [save, saveState] = registryMonitoringApi.useSaveRegistryWatchMutation();
  const [run, runState] = registryMonitoringApi.useRunRegistryCheckMutation();
  const [section, setSection] = useState<RegistrySection | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const data = watch.currentData;
  const busy = saveState.isLoading || runState.isLoading;
  const changed =
    data &&
    ((section ?? data.section) !== data.section ||
      (date ?? data.regDate ?? '') !== (data.regDate ?? '') ||
      (enabled ?? data.enabled) !== data.enabled);
  return (
    <Box sx={{ mt: 3, pt: 3, borderTop: '1px solid var(--border)' }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        Ежедневная проверка статуса
      </Typography>
      {watch.isLoading ? (
        <Loading />
      ) : watch.error ? (
        <ErrorState error={watch.error} retry={watch.refetch} />
      ) : (
        data && (
          <>
            {!data.eligible ? (
              <Typography color="text.secondary">
                Проверка начнётся после учёта регистрации декларации и указания регистрационного
                номера.
              </Typography>
            ) : (
              <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Плановое время ежедневной проверки{' '}
                  {String(summary.currentData?.hour ?? 6).padStart(2, '0')}:00 (
                  {summary.currentData?.timeZoneId ?? 'Europe/Minsk'}). Изменения появятся в
                  уведомлениях.
                </Typography>
                {summary.currentData && !summary.currentData.enabled && (
                  <Alert severity="info">Ежедневная проверка отключена на сервере.</Alert>
                )}
                {summary.currentData && !summary.currentData.connectionConfigured && (
                  <Alert severity="info" sx={{ my: 2 }}>
                    Для автоматической проверки нужен API-ключ компании.{' '}
                    <Button component={RouterLink} to="/registries?tab=connection">
                      Подключить реестр
                    </Button>
                  </Alert>
                )}
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={enabled ?? data.enabled}
                      disabled={!canEdit || busy}
                      onChange={(_, value) => setEnabled(value)}
                    />
                  }
                  label="Проверять эту декларацию ежедневно"
                />
                <div className="registry-input-grid">
                  <TextField
                    select
                    label="Реестр для ежедневной проверки"
                    value={section ?? data.section}
                    disabled={!canEdit || busy}
                    onChange={(e) => setSection(e.target.value as RegistrySection)}
                  >
                    {registrySections
                      .filter(([key]) => key !== 'rss')
                      .map(([key, name]) => (
                        <MenuItem key={key} value={key}>
                          {name}
                        </MenuItem>
                      ))}
                  </TextField>
                  <TextField
                    type="date"
                    label="Дата регистрации для проверки (необязательно)"
                    InputLabelProps={{ shrink: true }}
                    value={date ?? data.regDate ?? ''}
                    disabled={!canEdit || busy}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
                {canEdit && (
                  <div className="registry-form-actions">
                    <Button
                      variant="outlined"
                      disabled={!changed || busy}
                      onClick={async () => {
                        setError('');
                        try {
                          await save({
                            firmId,
                            id,
                            enabled: enabled ?? data.enabled,
                            section: section ?? data.section,
                            regDate: (date ?? data.regDate) || null,
                            revision: data.revision,
                          }).unwrap();
                          setSection(null);
                          setDate(null);
                          setEnabled(null);
                        } catch (e) {
                          setError(errorMessage(e));
                        }
                      }}
                    >
                      Сохранить настройки проверки
                    </Button>
                    <Button
                      startIcon={<RefreshRounded />}
                      disabled={!!changed || busy || !summary.currentData?.connectionConfigured}
                      onClick={async () => {
                        setError('');
                        try {
                          await run({ firmId, id }).unwrap();
                        } catch (e) {
                          setError(errorMessage(e));
                        }
                      }}
                    >
                      {runState.isLoading ? 'Проверяем…' : 'Проверить сейчас'}
                    </Button>
                  </div>
                )}
                <WatchStatus data={data} />
                {error && (
                  <Alert severity="error" sx={{ mt: 2 }}>
                    {error}
                  </Alert>
                )}
              </>
            )}
          </>
        )
      )}
    </Box>
  );
}

function WatchStatus({ data }: { data: RegistryWatch }) {
  const url = registryCard(data.section, data.registryUrl?.split('/').pop());
  const environment =
    data.sourceEnvironment === 'Production'
      ? 'рабочий контур'
      : data.sourceEnvironment === 'Development'
        ? 'тестовый контур'
        : 'контур не указан';
  const failed = !!data.lastError;
  return (
    <div className="registry-watch-status">
      <Typography variant="caption" color="text.secondary">
        {registrySections.find(([section]) => section === data.section)?.[1]}
      </Typography>
      {failed && data.statusLabel && (
        <Typography variant="caption">Последний известный статус</Typography>
      )}
      {data.statusLabel && (
        <>
          <Chip size="small" variant="outlined" label={data.statusLabel} />
          {data.statusInRussiaLabel && (
            <Chip size="small" variant="outlined" label={`В РФ · ${data.statusInRussiaLabel}`} />
          )}
        </>
      )}
      {url && url === data.registryUrl && (
        <Button component="a" href={url} target="_blank" rel="noopener noreferrer" size="small">
          Карточка реестра
        </Button>
      )}
      <Typography variant="caption" color="text.secondary">
        {data.checkedAtUtc
          ? `Успешная проверка · ${dateTime(data.checkedAtUtc)} · ${environment}`
          : 'Успешных проверок пока нет.'}
      </Typography>
      {!data.lastError && data.attemptedAtUtc && data.attemptedAtUtc !== data.checkedAtUtc && (
        <Typography variant="caption">
          Последняя попытка · {dateTime(data.attemptedAtUtc)}
        </Typography>
      )}
      {data.lastError && (
        <Alert severity="warning">
          Последняя попытка {data.attemptedAtUtc ? dateTime(data.attemptedAtUtc) : ''} ·{' '}
          {data.lastError}
        </Alert>
      )}
    </div>
  );
}

function ChangeNotices() {
  const { firmId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const notices = registryMonitoringApi.useRegistryNotificationsQuery(
    { firmId, page, unreadOnly, pageSize: 10 },
    { pollingInterval: 60000 },
  );
  const [read, state] = registryMonitoringApi.useReadRegistryNotificationMutation();
  const [error, setError] = useState('');
  const data = notices.currentData;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize || 10)));
  useEffect(() => {
    if (data && page > pages) setPage(pages);
  }, [data, page, pages]);
  async function mark(id?: string) {
    if (state.isLoading) return;
    setError('');
    try {
      await read({ firmId, id }).unwrap();
      if (!id && unreadOnly) setPage(1);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <Section
      title="Уведомления об изменениях"
      subtitle="Отметки о прочтении видны только вам. Уведомления обновляются каждую минуту."
    >
      <div className="registry-watch-bar">
        <FormControlLabel
          control={
            <Checkbox
              checked={unreadOnly}
              onChange={(_, value) => {
                setPage(1);
                setUnreadOnly(value);
                setError('');
              }}
            />
          }
          label="Только непрочитанные"
        />
        {data && (
          <Typography variant="body2" color="text.secondary">
            Непрочитанных · {data.unreadCount}
          </Typography>
        )}
        <Button
          startIcon={<CheckRounded />}
          disabled={!data?.unreadCount || state.isLoading}
          onClick={() => void mark()}
        >
          Прочитать все
        </Button>
      </div>
      {error && <Alert severity="error">{error}</Alert>}
      {notices.error ? (
        <ErrorState error={notices.error} retry={notices.refetch} />
      ) : !data ? (
        <Loading />
      ) : !data.items.length ? (
        <Typography variant="body2" color="text.secondary">
          {unreadOnly ? 'Непрочитанных уведомлений нет.' : 'Изменений статусов пока не обнаружено.'}
        </Typography>
      ) : (
        data.items.map((item) => (
          <div
            key={item.id}
            className={'registry-monitor-notice' + (item.isRead ? '' : ' is-unread')}
          >
            <div>
              <Typography variant="subtitle2">{item.title}</Typography>
              <Typography variant="body2" sx={{ my: 0.7 }}>
                {item.message}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {dateTime(item.occurredAtUtc)} · {item.isRead ? 'Прочитано' : 'Новое'}
              </Typography>
            </div>
            <div>
              <Button
                component={RouterLink}
                to={'/declarations/' + item.declarationId}
                onClick={() => {
                  if (!item.isRead) void mark(item.id);
                }}
              >
                Открыть декларацию
              </Button>
              {!item.isRead && (
                <Button disabled={state.isLoading} onClick={() => void mark(item.id)}>
                  Прочитано
                </Button>
              )}
            </div>
          </div>
        ))
      )}
      {pages > 1 && (
        <Pagination
          count={pages}
          page={page}
          onChange={(_, v) => setPage(v)}
          size="small"
          siblingCount={0}
          sx={{ mt: 2 }}
        />
      )}
    </Section>
  );
}

type WatchAction = 'check' | 'pause' | 'enable';
type WatchProgress = {
  done: number;
  total: number;
  errors: string[];
  unchanged: number;
  stopped: boolean;
};
const actionTitle: Record<WatchAction, string> = {
  check: 'Проверка статусов',
  pause: 'Приостановка мониторинга',
  enable: 'Включение мониторинга',
};

function useWatchActions() {
  const { firmId, canEdit } = useWorkspace();
  const [save] = registryMonitoringApi.useSaveRegistryWatchMutation();
  const [run] = registryMonitoringApi.useRunRegistryCheckMutation();
  const [active, setActive] = useState<WatchAction>();
  const [progress, setProgress] = useState<WatchProgress>();
  const [stopping, setStopping] = useState(false);
  const activeJob = useRef<{ cancelled: boolean } | null>(null);
  useEffect(
    () => () => {
      activeJob.current = null;
    },
    [firmId, canEdit],
  );
  function stop() {
    if (!activeJob.current) return;
    activeJob.current.cancelled = true;
    setStopping(true);
  }
  async function execute(action: WatchAction, items: RegistryWatch[]) {
    if (!canEdit || !items.length || activeJob.current) return;
    const scope = captureRequestScope(store.getState().session);
    if (scope.firmId !== firmId) return;
    const job = { cancelled: false };
    activeJob.current = job;
    const current = () => {
      const session = store.getState().session;
      const role = session.user?.firms.find((f) => f.id === firmId)?.role;
      return (
        job === activeJob.current &&
        isRequestScopeCurrent(scope, session) &&
        (role === 'Admin' || role === 'Manager')
      );
    };
    setActive(action);
    setStopping(false);
    let done = 0,
      unchanged = 0;
    const errors: string[] = [];
    const report = () =>
      setProgress({
        done,
        total: items.length,
        errors: [...errors],
        unchanged,
        stopped: job.cancelled && done < items.length,
      });
    report();
    try {
      // The server protects each declaration with its own lease and settings revision.
      // Do not replay a failed check or send the next one after the workspace changes.
      for (const item of items) {
        if (!current() || job.cancelled) break;
        const id = item.declarationId;
        try {
          if (!item.eligible || !item.registrationNumber)
            throw new Error('Нет регистрационного номера.');
          if (action === 'check') {
            const result = await run({ firmId, id, deferRefresh: true }).unwrap();
            if (result.lastError) throw new Error(result.lastError);
            if (!result.checkedAtUtc || result.declarationId !== id)
              throw new Error('Сервер не подтвердил проверку.');
          } else {
            const enabled = action === 'enable';
            if (enabled === item.enabled) unchanged++;
            else {
              const result = await save({
                firmId,
                id,
                section: item.section,
                regDate: item.regDate,
                revision: item.revision,
                enabled,
                deferRefresh: true,
              }).unwrap();
              if (result.declarationId !== id || result.enabled !== enabled)
                throw new Error('Сервер не подтвердил изменение.');
            }
          }
        } catch (e) {
          errors.push(
            item.registrationNumber + ' · ' + (e instanceof Error ? e.message : errorMessage(e)),
          );
          const code = (e as { status?: unknown })?.status;
          if (
            code === 401 ||
            code === 403 ||
            code === 429 ||
            code === 'FETCH_ERROR' ||
            code === 'TIMEOUT_ERROR'
          )
            job.cancelled = true;
        }
        done++;
        if (current()) report();
      }
    } finally {
      // Refresh the page and notification counter once, including after a partial run.
      if (isRequestScopeCurrent(scope, store.getState().session)) {
        store.dispatch(
          registryMonitoringApi.util.invalidateTags(
            action === 'check'
              ? ['RegistryMonitoring', 'RegistryNotifications']
              : ['RegistryMonitoring'],
          ),
        );
      }
      if (activeJob.current === job) {
        activeJob.current = null;
        setActive(undefined);
        setStopping(false);
      }
    }
  }
  return { active, progress, execute, stop, stopping, clear: () => setProgress(undefined) };
}

function WatchedDeclarations({ connected }: { connected: boolean }) {
  const { firmId, canEdit } = useWorkspace();
  const [page, setPage] = useState(1);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const { active, progress, execute, stop, stopping, clear } = useWatchActions();
  useEffect(() => {
    if (input.trim() === search) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(input.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [input, search]);
  const watches = registryMonitoringApi.useRegistryWatchesQuery(
    { firmId, page, search: search || undefined },
    { pollingInterval: active ? 0 : 60000 },
  );
  const data = watches.currentData;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize || 20)));
  useEffect(() => {
    if (data && page > pages) {
      setSelected([]);
      setPage(pages);
    }
  }, [data, page, pages]);
  const items = data?.items ?? [];
  const choices = items.filter((item) => item.eligible && item.registrationNumber);
  const chosen = choices.filter((item) => selected.includes(item.declarationId));
  const all = chosen.length > 0 && chosen.length === choices.length;
  const searching = input.trim() !== search;
  const locked = !!active || searching || watches.isFetching || !!watches.error;
  const changePage = (next: number) => {
    setPage(next);
    setSelected([]);
    clear();
  };
  const launch = (action: WatchAction, entries: RegistryWatch[]) => {
    if (locked || !canEdit || (action === 'check' && !connected)) return;
    void execute(action, entries);
  };
  return (
    <Section
      title="Декларации под наблюдением"
      subtitle="В списке зарегистрированные декларации ЗNAK. Выбор действует на текущей странице. Разовая проверка не меняет расписание или рабочий статус."
    >
      <div className="registry-watch-bar registry-watch-search">
        <TextField
          label="Поиск по названию или номеру"
          type="search"
          disabled={!!active}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setSelected([]);
            clear();
          }}
          inputProps={{ maxLength: 250 }}
        />
        {data && !searching && (
          <Typography variant="body2" color="text.secondary">
            Найдено · {data.total}
          </Typography>
        )}
        <Button
          onClick={() => void watches.refetch()}
          disabled={!!active || searching || watches.isFetching}
          startIcon={<RefreshRounded />}
        >
          Обновить список
        </Button>
      </div>
      {canEdit && !!choices.length && !searching && !watches.error && (
        <div className="registry-watch-group">
          <div className="registry-watch-bar">
            <FormControlLabel
              control={
                <Checkbox
                  checked={all}
                  disabled={locked}
                  indeterminate={!all && chosen.length > 0}
                  onChange={(_, on) => {
                    setSelected(on ? choices.map((row) => row.declarationId) : []);
                    clear();
                  }}
                />
              }
              label="Выбрать все на странице"
            />
            <Typography variant="body2">Выбрано · {chosen.length}</Typography>
          </div>
          {!!chosen.length && (
            <div className="registry-watch-bar">
              <Button
                variant="contained"
                disabled={locked || !connected}
                onClick={() => launch('check', chosen)}
              >
                Проверить выбранные
              </Button>
              <Button
                variant="outlined"
                disabled={locked || chosen.every((item) => item.enabled)}
                onClick={() => launch('enable', chosen)}
              >
                Включить мониторинг
              </Button>
              <Button
                variant="outlined"
                disabled={locked || chosen.every((item) => !item.enabled)}
                onClick={() => launch('pause', chosen)}
              >
                Приостановить мониторинг
              </Button>
            </div>
          )}
        </div>
      )}
      {progress && (
        <div className="registry-watch-progress" role="status">
          <div className="registry-watch-bar">
            <strong>
              {active ? actionTitle[active] : progress.stopped ? 'Остановлено' : 'Готово'}
            </strong>
            <span>
              Обработано {progress.done} из {progress.total}
            </span>
            <span>Ошибок {progress.errors.length}</span>
            {progress.unchanged > 0 && <span>Без изменений {progress.unchanged}</span>}
            {active && (
              <Button onClick={stop} disabled={stopping}>
                {stopping ? 'Завершаем текущий запрос…' : 'Остановить'}
              </Button>
            )}
            {!active && <Button onClick={clear}>Скрыть итог</Button>}
          </div>
          {active && (
            <LinearProgress variant="determinate" value={(100 * progress.done) / progress.total} />
          )}
          {progress.errors.length > 0 && (
            <Alert severity="warning">
              {progress.errors.map((error, index) => (
                <div key={index}>{error}</div>
              ))}
            </Alert>
          )}
        </div>
      )}
      {searching || watches.isLoading || (!data && watches.isFetching) ? (
        <Loading />
      ) : watches.error ? (
        <ErrorState error={watches.error} retry={watches.refetch} />
      ) : !items.length ? (
        <Typography color="text.secondary">
          {search
            ? 'По этому запросу ничего не найдено.'
            : 'Зарегистрированных деклараций пока нет.'}
        </Typography>
      ) : (
        items.map((item) => (
          <div className="registry-monitor-document" key={item.declarationId}>
            <div className="registry-watch-card">
              {canEdit && (
                <Checkbox
                  checked={selected.includes(item.declarationId) && item.eligible}
                  disabled={locked || !item.eligible || !item.registrationNumber}
                  inputProps={{
                    'aria-label': 'Выбрать ' + (item.registrationNumber || item.title),
                  }}
                  onChange={(_, on) => {
                    setSelected((previous) =>
                      on
                        ? [...previous, item.declarationId]
                        : previous.filter((id) => id !== item.declarationId),
                    );
                    clear();
                  }}
                />
              )}
              <div>
                <Button
                  component={RouterLink}
                  to={'/declarations/' + item.declarationId}
                  sx={{ p: 0, justifyContent: 'flex-start', textAlign: 'left' }}
                >
                  {item.title || 'Открыть декларацию'}
                </Button>
                <Typography variant="body2" sx={{ my: 1 }}>
                  {item.registrationNumber || 'Регистрационный номер не указан'}
                </Typography>
                <WatchStatus data={item} />
              </div>
            </div>
            <div>
              <Chip
                size="small"
                label={!item.eligible ? 'Нужен номер' : item.enabled ? 'Ежедневно' : 'На паузе'}
                variant="outlined"
              />
              {canEdit && (
                <Button
                  disabled={locked || !item.eligible || !connected}
                  onClick={() => launch('check', [item])}
                >
                  Проверить сейчас
                </Button>
              )}
            </div>
          </div>
        ))
      )}
      {pages > 1 && (
        <Pagination
          disabled={!!active || searching}
          count={pages}
          page={page}
          onChange={(_, next) => changePage(next)}
          size="small"
          siblingCount={0}
          sx={{ mt: 2 }}
        />
      )}
    </Section>
  );
}

export function RegistryMonitoringDashboard() {
  const { firmId, authEpoch, workspaceEpoch, canEdit } = useWorkspace();
  const summary = registryMonitoringApi.useRegistryMonitoringSummaryQuery(firmId, {
    pollingInterval: 60000,
  });
  const data = summary.currentData;
  const scope = [firmId, authEpoch, workspaceEpoch, canEdit].join(':');
  return (
    <>
      <Section
        title="Автоматическая проверка зарегистрированных деклараций"
        subtitle="Сервер сверяет статусы по расписанию, даже когда ЗNAK закрыт. Изменения появятся в уведомлениях сотрудников компании."
      >
        {summary.isLoading ? (
          <Loading />
        ) : summary.error ? (
          <ErrorState error={summary.error} retry={summary.refetch} />
        ) : (
          data && (
            <>
              <div className="registry-monitor-summary">
                <div>
                  <strong>{String(data.hour).padStart(2, '0')}:00</strong>
                  <span>Ежедневно · {data.timeZoneId}</span>
                </div>
                <div>
                  <strong>{data.registeredDocuments}</strong>
                  <span>Зарегистрировано с номером</span>
                </div>
                <div>
                  <strong>{data.checkedDocuments}</strong>
                  <span>Проверено хотя бы раз</span>
                </div>
                <div>
                  <strong>{data.failedDocuments}</strong>
                  <span>Ошибок последней проверки</span>
                </div>
              </div>
              {!data.enabled && (
                <Alert severity="info">Автоматическая проверка отключена на сервере.</Alert>
              )}
              {!data.connectionConfigured && (
                <Alert severity="info">
                  Для проверки статуса нужен ключ реестров компании.{' '}
                  <Button component={RouterLink} to="/registries?tab=connection">
                    Подключить реестр
                  </Button>
                </Alert>
              )}
              {data.connectionConfigured && (
                <Typography variant="body2" color="text.secondary">
                  {data.environment === 'Production'
                    ? 'Рабочий контур.'
                    : 'Тестовый контур. Статус нужно подтвердить в рабочем реестре.'}
                  {data.enabled && (
                    <>
                      {' '}
                      Следующая проверка по местному времени устройства ·{' '}
                      {dateTime(data.nextRunUtc)}.
                    </>
                  )}
                </Typography>
              )}
            </>
          )
        )}
      </Section>
      <ChangeNotices key={'notices' + scope} />
      <WatchedDeclarations
        key={'watches' + scope}
        connected={!!data?.connectionConfigured && !summary.error}
      />
    </>
  );
}
