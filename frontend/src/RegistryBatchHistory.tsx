import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  MenuItem,
  Pagination,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowForwardRounded, DescriptionOutlined, RefreshRounded } from '@mui/icons-material';
import { EmptyState, ErrorState, Loading, Section } from './common';
import {
  downloadRegistryFile,
  marketplaceApi,
  type RegistrySection,
  type RegistryRequestSummary,
} from './marketplaceApi';
import { dateTime, errorMessage } from './types';
import { registrySections } from './registryLookup';
import { authenticatedFetch } from './authenticatedFetch';
import { store } from './store';
import { captureRequestScope, isRequestScopeCurrent } from './requestScope';
import { readBatchReport, type BatchRow } from './registryBatchReport';
import { RegistryBatchTable } from './RegistryBatchTable';
import './registryBatch.css';

const names: Record<string, string> = {
  PENDING: 'Ожидает обработки',
  RUNNING: 'Обрабатывается',
  SUCCESS: 'Готово',
  FAILED: 'Ошибка обработки',
};
type Props = {
  firmId: string;
  requestId: string;
  onSelect: (id: string) => void;
  canFetch: boolean;
  production: boolean;
};
const validId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const sectionName = (key: string) =>
  registrySections.find(([id]) => id === key.toLowerCase())?.[1] || key;
type Preview = { rows: BatchRow[]; errors: boolean; section: RegistrySection; changes: boolean };

function RequestFiles({
  firmId,
  requestId,
  selected,
  production,
}: Pick<Props, 'firmId' | 'requestId' | 'production'> & { selected?: RegistryRequestSummary }) {
  const status = marketplaceApi.useRegistryRequestStatusQuery(
    { firmId, requestId },
    { refetchOnMountOrArgChange: true },
  );
  const data = status.currentData;
  const [working, setWorking] = useState<'download' | 'preview' | ''>('');
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  const waiting = !!data && ['PENDING', 'RUNNING'].includes(data.status) && !status.error;
  const { refetch, isFetching } = status;
  useEffect(() => {
    if (!waiting || isFetching) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    const timer = window.setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [waiting, isFetching, refetch]);
  const section = registrySections.find(
    ([id]) => id === (selected?.section || data?.section)?.toLowerCase(),
  )?.[0];
  const changes = (selected?.kind || data?.kind)?.toLowerCase() === 'check-status';
  async function file(errors: boolean, show: boolean) {
    if (active.current || (show && !section)) return;
    const controller = new AbortController();
    active.current = controller;
    const scope = captureRequestScope(store.getState().session);
    const current = () =>
      !controller.signal.aborted &&
      isRequestScopeCurrent(scope, store.getState().session) &&
      scope.firmId === firmId;
    const part = errors ? 'errors' : 'result';
    const path = '/async/' + part + '/' + requestId;
    setWorking(show ? 'preview' : 'download');
    setProblem('');
    try {
      if (!current()) return;
      if (!show) {
        await downloadRegistryFile(firmId, path, requestId + '-' + part + '.jsonl.gz', 0);
        return;
      }
      setPreview(undefined);
      const response = await authenticatedFetch('/firms/' + firmId + '/marketplace' + path, {
        signal: controller.signal,
      });
      if (!current()) {
        await response.body?.cancel();
        return;
      }
      const rows = await readBatchReport(response, section!, errors, controller.signal);
      if (current()) setPreview({ rows, errors, section: section!, changes });
    } catch (e) {
      if (current() && !(e instanceof DOMException && e.name === 'AbortError')) {
        const message =
          e instanceof TypeError
            ? 'Проверьте соединение и формат архива.'
            : e instanceof Error
              ? e.message
              : errorMessage(e);
        setProblem(
          show ? 'Не удалось показать файл. ' + message + ' Скачайте оригинал JSONL.GZ.' : message,
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWorking('');
      }
    }
  }
  const actions = (
    <Section title="Готовность и файлы" subtitle={requestId}>
      {status.error && <Alert severity="warning">{errorMessage(status.error)}</Alert>}
      {data && !status.error && (
        <div aria-live="polite">
          <Chip
            color={
              data.status === 'SUCCESS' ? 'success' : data.status === 'FAILED' ? 'error' : 'default'
            }
            variant="outlined"
            label={names[data.status] || data.status}
            sx={{ mb: 2 }}
          />
          {waiting && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Готовность обновляется каждые 15 секунд, пока вкладка открыта.
            </Typography>
          )}
          {data.errorMessage && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {data.errorMessage}
            </Alert>
          )}
          <div className="registry-download-actions">
            <Button
              variant="contained"
              disabled={!!working || !data.resultAvailable || !section}
              onClick={() => void file(false, true)}
            >
              Показать результат
            </Button>
            {data.errorsAvailable && (
              <Button
                variant="outlined"
                disabled={!!working || !section}
                onClick={() => void file(true, true)}
              >
                Показать ошибки
              </Button>
            )}
            <Button
              disabled={!!working || !data.resultAvailable}
              onClick={() => void file(false, false)}
            >
              Скачать результат JSONL.GZ
            </Button>
            <Button
              disabled={!!working || !data.errorsAvailable}
              onClick={() => void file(true, false)}
            >
              Скачать ошибки JSONL.GZ
            </Button>
          </div>
          {!section && (
            <Alert severity="info">Выберите запрос в списке, чтобы определить его реестр.</Alert>
          )}
        </div>
      )}
      {working && <LinearProgress sx={{ mt: 2 }} />}
      {working === 'preview' && (
        <Button onClick={() => active.current?.abort()}>Отменить загрузку</Button>
      )}
      <Button
        sx={{ mt: 1 }}
        disabled={isFetching || !!working}
        startIcon={<RefreshRounded />}
        onClick={() => void refetch()}
      >
        Обновить статус запроса
      </Button>
      {isFetching && (
        <Typography role="status" variant="body2">
          Уточняем готовность…
        </Typography>
      )}
      {problem && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {problem}
        </Alert>
      )}
    </Section>
  );
  return (
    <>
      {actions}
      {preview && (
        <div className="batch-full">
          <Section>
            {preview.changes && !preview.errors && (
              <Alert severity="info">
                В файле только изменения за выбранный период. Отсутствие записи не подтверждает
                текущий статус.
              </Alert>
            )}
            <RegistryBatchTable {...preview} production={production} />
          </Section>
        </div>
      )}
    </>
  );
}

export function RegistryRequestHistory({
  firmId,
  requestId,
  onSelect,
  canFetch,
  production,
}: Props) {
  const [section, setSection] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const history = marketplaceApi.useRegistryHistoryQuery(
    { firmId, section: section || undefined, kind: kind || undefined, page },
    { refetchOnMountOrArgChange: true },
  );
  const list = history.currentData;
  const selected = list?.items.find((x) => x.requestId === requestId);
  const clear = () => {
    if (requestId) onSelect('');
  };
  return (
    <div className="registry-history-layout">
      <Section
        title="Запросы компании"
        subtitle="Выберите пакет, чтобы посмотреть результат, ошибки или скачать исходный файл."
        actions={
          <Button onClick={() => void history.refetch()} disabled={history.isFetching}>
            Обновить список
          </Button>
        }
      >
        <div className="registry-input-grid">
          <TextField
            select
            label="Реестр в истории"
            value={section}
            onChange={(e) => {
              setSection(e.target.value);
              setPage(1);
              clear();
            }}
          >
            <MenuItem value="">Все реестры</MenuItem>
            {registrySections.map(([id, name]) => (
              <MenuItem key={id} value={id}>
                {name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Задача в истории"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(1);
              clear();
            }}
          >
            <MenuItem value="">Все задачи</MenuItem>
            <MenuItem value="find-doc">Поиск документов</MenuItem>
            <MenuItem value="check-status">Изменения статусов</MenuItem>
          </TextField>
        </div>
        {history.error ? (
          <ErrorState error={history.error} retry={history.refetch} />
        ) : !list ? (
          <Loading />
        ) : !list.items.length ? (
          <EmptyState
            title="Запросов пока нет"
            text="Создайте пакетную проверку или измените фильтры."
          />
        ) : (
          <>
            <div className="registry-task-list">
              {list.items.map((request) => (
                <button
                  type="button"
                  key={request.requestId}
                  className={
                    'registry-task-row' + (requestId === request.requestId ? ' is-active' : '')
                  }
                  aria-pressed={requestId === request.requestId}
                  aria-label={'Открыть запрос ' + request.requestId}
                  onClick={() => onSelect(request.requestId)}
                >
                  <DescriptionOutlined />
                  <span>
                    <strong>
                      {request.kind === 'find-doc' ? 'Поиск документов' : 'Изменения статусов'}
                    </strong>
                    <span>
                      {sectionName(request.section)} · {dateTime(request.createdAtUtc)}
                    </span>
                    <code>{request.requestId}</code>
                    {!request.usesCurrentConnection && (
                      <span>Создан с прежними настройками доступа</span>
                    )}
                  </span>
                  <ArrowForwardRounded />
                </button>
              ))}
            </div>
            <Box className="registry-pagination">
              <Typography variant="body2" color="text.secondary">
                Всего запросов — {list.total}
              </Typography>
              {list.total > 10 && (
                <Pagination
                  size="small"
                  page={page}
                  count={Math.ceil(list.total / 10)}
                  onChange={(_, n) => {
                    setPage(n);
                    clear();
                  }}
                />
              )}
            </Box>
          </>
        )}
      </Section>
      {!requestId ? (
        <Section title="Готовность и файлы">
          <EmptyState
            title="Откройте запрос"
            text="Здесь появятся статус обработки и файлы для скачивания."
          />
        </Section>
      ) : !validId.test(requestId) ? (
        <Alert severity="warning">Неверный ID запроса. Выберите запрос из истории.</Alert>
      ) : !canFetch ? (
        <Alert severity="info">Для чтения результатов настройте подключение маркетплейса.</Alert>
      ) : selected?.usesCurrentConnection === false ? (
        <Alert severity="warning">
          Запрос создан с прежними настройками подключения. Создайте новый запрос с текущим ключом.
        </Alert>
      ) : list ? (
        <RequestFiles
          key={requestId}
          firmId={firmId}
          requestId={requestId}
          selected={selected}
          production={production}
        />
      ) : null}
    </div>
  );
}
