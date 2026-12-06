import { useEffect, useMemo, useState } from 'react';
import { Button, LinearProgress, Stack, Typography } from '@mui/material';
import { useWorkspace } from '../common';
import { type Declaration } from '../types';
import { failureMessage, listBody, parseToken, sendRequest } from './declarations';
import { useFgisSession } from './FgisSession';
import { isExpiredToken } from './tokenExpiry';
import { readList } from './registryData';
import { reconcileDraft, type DraftCandidate } from './reconciliation';

type Props = {
  document: Declaration;
  token: string;
  cookie: string;
  startedAtUtc?: string;
  onSelect?: (id: string) => void;
};

type Result = {
  message: string;
  candidates?: DraftCandidate[];
  loading?: boolean;
  error?: boolean;
};

type Search = {
  key: string;
  started: number;
  controller: AbortController;
  promise: Promise<Result>;
  expires: number;
  users: number;
  cleanup?: number;
};

// Closing the send dialog immediately mounts ClaimReview. Carry one read-only
// search across this transition, without caching the token, cookie or full cards.
const recent = new WeakMap<object, Search>();

function subscribe(
  session: object,
  key: string,
  started: number,
  force: boolean,
  load: (signal: AbortSignal) => Promise<Result>,
  show: (value: Result) => void,
) {
  let search = recent.get(session);
  if (
    !search ||
    search.key !== key ||
    Math.abs(started - search.started) > 120000 ||
    search.controller.signal.aborted ||
    search.expires <= Date.now() ||
    (force && Number.isFinite(search.expires))
  ) {
    const controller = new AbortController();
    const entry: Search = {
      key,
      started,
      controller,
      users: 0,
      expires: Infinity,
      promise: load(controller.signal).finally(() => {
        entry.expires = Date.now() + 15000;
      }),
    };
    search = entry;
    recent.set(session, entry);
  }
  const active = search;
  window.clearTimeout(active.cleanup);
  active.users++;
  let alive = true;
  active.promise.then(
    (result) => {
      if (alive) show(result);
    },
    (reason) => {
      if (alive && !active.controller.signal.aborted)
        show({ error: true, message: 'Сверка не завершена. ' + failureMessage(reason) });
    },
  );
  return (offline = false) => {
    alive = false;
    active.users--;
    if (active.users) return;
    if (offline) active.controller.abort();
    active.cleanup = window.setTimeout(() => {
      if (!active.users && !Number.isFinite(active.expires)) active.controller.abort();
    }, 900);
  };
}
export function DraftReconciliation({ document, token, cookie, startedAtUtc, onSelect }: Props) {
  const { firmId, user, authEpoch, workspaceEpoch } = useWorkspace();
  const { inn, name: applicant } = document.applicant;
  const manufacturer = document.manufacturer.name;
  const product = document.product.name;
  const code = parseToken(token);
  const [opened] = useState(Date.now);
  const origin = Date.parse(startedAtUtc ?? document.fgisClaim?.startedAtUtc ?? '');
  const started = Number.isFinite(origin) ? origin : opened;
  const [retry, setRetry] = useState(0);
  // Keep old results out of the next account or document, including during effect cleanup.
  const scope = useMemo(
    () => ({ inn, applicant, manufacturer, product }),
    [
      inn,
      applicant,
      manufacturer,
      product,
      firmId,
      user?.id,
      authEpoch,
      workspaceEpoch,
      document.id,
      document.revision,
      code,
      cookie,
      started,
      retry,
    ],
  );
  const [result, setResult] = useState<Result & { scope: typeof scope }>();
  const current = result?.scope === scope ? result : undefined;
  const enough = (inn && (product || manufacturer)) || (applicant && manufacturer && product);

  const session = useFgisSession();
  const expired = isExpiredToken(code);
  const shared = code === session.token && cookie === session.sessionCookie ? session : scope;
  useEffect(() => {
    if (!code || !enough || expired) return;
    let stop: ((offline?: boolean) => void) | undefined;
    let timer: number;
    const show = (state: Result) => setResult({ ...state, scope });
    const offline = () => {
      window.clearTimeout(timer);
      stop?.(true);
      stop = undefined;
      show({ message: 'Нет сети. После подключения сверка возобновится автоматически.' });
    };
    async function load(signal: AbortSignal): Promise<Result> {
      const response = await sendRequest(
        firmId,
        code,
        'list',
        '',
        JSON.stringify(listBody),
        signal,
        cookie,
      );
      signal.throwIfAborted();
      const page = readList(response.data);
      if (!page)
        return {
          error: true,
          message: 'Не удалось прочитать список ФГИС. Проверьте реестр вручную.',
        };
      const { candidates, limited } = await reconcileDraft(
        scope,
        started,
        page.rows,
        async (id) => {
          const { data } = await sendRequest(firmId, code, 'read', id, '', signal, cookie);
          return data;
        },
        signal,
      );
      signal.throwIfAborted();
      return {
        candidates,
        message:
          (candidates.length
            ? 'Найдены похожие черновики. Сверьте данные в реестре перед привязкой ID.'
            : 'Среди проверенных карточек совпадений нет. Черновик мог ещё не появиться в реестре.') +
          (limited || page.total > page.rows.length ? ' Проверена только часть реестра.' : ''),
      };
    }
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!navigator.onLine) return offline();
        stop?.();
        show({ loading: true, message: 'Ищем похожие черновики в реестре ФГИС…' });
        stop = subscribe(shared, document.id, started, !!retry, load, show);
      }, 250);
    }
    schedule();
    window.addEventListener('offline', offline);
    window.addEventListener('online', schedule);
    return () => {
      window.clearTimeout(timer);
      stop?.();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', schedule);
    };
  }, [scope, firmId, code, cookie, started, enough, expired, shared, document.id, retry]);
  return (
    <Stack
      role="region"
      aria-label="Сверка с реестром ФГИС"
      spacing={1}
      sx={{ alignItems: 'flex-start' }}
    >
      <Typography variant="subtitle2">Сверка с реестром ФГИС</Typography>
      {current?.loading && <LinearProgress sx={{ width: '100%' }} />}
      <Typography variant="body2" role="status" color={current?.error ? 'error' : 'text.secondary'}>
        {!code || expired
          ? 'Для сверки нужен токен ФГИС. После входа откройте эту декларацию в проекте.'
          : !enough
            ? 'В черновике мало данных для сопоставления. Проверьте результат в реестре вручную.'
            : (current?.message ?? 'Подготовка сверки…')}
      </Typography>
      {current?.candidates?.map((candidate) => (
        <Stack key={candidate.id} spacing={0.5} sx={{ alignItems: 'flex-start' }}>
          <Typography variant="body2" fontWeight={600}>
            ID {candidate.id} ·{' '}
            {candidate.created !== null
              ? new Date(candidate.created).toLocaleString('ru-RU')
              : 'Время создания не подтверждено'}
          </Typography>
          <Typography variant="body2">Совпали {candidate.fields.join(', ')}.</Typography>
          {onSelect && (
            <Button size="small" variant="outlined" onClick={() => onSelect(candidate.id)}>
              Подставить ID {candidate.id} для проверки
            </Button>
          )}
        </Stack>
      ))}
      {code && !expired && enough && current && !current.loading && (
        <Button size="small" onClick={() => setRetry((n) => n + 1)}>
          Повторить сверку
        </Button>
      )}
    </Stack>
  );
}
