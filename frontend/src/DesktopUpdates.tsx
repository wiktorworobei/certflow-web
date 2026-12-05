import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Paper,
  Snackbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { SystemUpdateAltRounded, TerminalRounded } from '@mui/icons-material';
import { devToolsHint, openDevTools } from './desktopDevTools';
import { invoke } from './desktopRuntime';
import { desktopVersion, remember, remembered, saveWindow } from './desktopRelease';
import './desktop-updates.css';

type Release = { current: string; version: string | null; notes: string | null };
type Phase =
  | 'idle'
  | 'checking'
  | 'offline'
  | 'latest'
  | 'saving'
  | 'required'
  | 'failed'
  | 'installing'
  | 'started';
const UpdateButton = createContext<ReactNode>(null);
export function DesktopUpdateButton() {
  return useContext(UpdateButton);
}

export function DesktopUpdates({ children }: { children: ReactNode }) {
  const [release, setRelease] = useState<Release>(() => ({
    current: desktopVersion,
    version: remembered()?.version ?? null,
    notes: null,
  }));
  const [phase, setPhase] = useState<Phase>('checking');
  const [lastChecked, setLastChecked] = useState('');
  const [started, setStarted] = useState(false);
  const locked = useRef(false);
  const forced = useRef(false);
  const grace = useRef<number | undefined>(undefined);
  const block = useCallback(() => {
    window.clearTimeout(grace.current);
    grace.current = undefined;
    const entry = remembered();
    if (entry && entry.deadline > Date.now()) remember({ ...entry, deadline: Date.now() });
    setPhase('required');
  }, []);
  const check = useCallback(
    async (reason: 'startup' | 'manual' | 'poll' | 'retry') => {
      if (locked.current || (forced.current && reason !== 'retry')) return;
      locked.current = true;
      setPhase('checking');
      try {
        const next = await invoke<Release>('check_update');
        setLastChecked(
          new Date().toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }),
        );
        setRelease(next);
        forced.current = Boolean(next.version);
        if (!next.version) {
          remember();
          setStarted(true);
          setPhase(reason === 'manual' ? 'latest' : 'idle');
        } else {
          // Never silently close a form or interrupt an SRD submission. Only an
          // already-running session gets a fixed window to save changes.
          const save = reason !== 'startup' && reason !== 'retry';
          remember({ version: next.version, deadline: Date.now() + (save ? saveWindow : 0) });
          if (save) {
            setPhase('saving');
            grace.current = window.setTimeout(block, saveWindow);
          } else block();
        }
      } catch {
        if (remembered() || forced.current) {
          forced.current = true;
          setPhase('failed');
        } else {
          // An outage alone must not lock out users of the offline JSON editor.
          setStarted(true);
          setPhase(reason === 'manual' ? 'offline' : 'idle');
        }
      } finally {
        locked.current = false;
      }
    },
    [block],
  );
  useEffect(() => {
    const first = window.setTimeout(() => void check('startup'), 0);
    const timer = window.setInterval(() => void check('poll'), 6 * 60 * 60 * 1000);
    const onFocus = () => {
      if (
        forced.current &&
        !locked.current &&
        grace.current !== undefined &&
        (remembered()?.deadline ?? Infinity) <= Date.now()
      )
        block();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(grace.current);
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [block, check]);
  async function install() {
    if (phase !== 'required' || locked.current || !release.version) return;
    locked.current = true;
    setPhase('installing');
    try {
      await invoke('install_update', { version: release.version });
      setPhase('started');
    } catch {
      locked.current = false;
      setPhase('failed');
    }
  }
  const checking = phase === 'checking';
  const progress = phase === 'installing' || phase === 'started';
  const label =
    (checking ? 'Проверяем обновления' : 'Проверить обновления') + ' · ЗNAK ' + release.current;
  const button = (
    <>
      <Tooltip describeChild title={devToolsHint}>
        <IconButton
          aria-label="Открыть DevTools"
          aria-keyshortcuts="F12 Control+Shift+I"
          size="small"
          sx={{ color: 'var(--muted)', width: 32, height: 32 }}
          onClick={() => openDevTools(invoke)}
        >
          <TerminalRounded sx={{ fontSize: 19 }} />
        </IconButton>
      </Tooltip>
      <Tooltip
        describeChild
        title={
          lastChecked ? (
            <>
              {label}
              <br />
              Последняя успешная проверка · {lastChecked}
            </>
          ) : (
            label
          )
        }
      >
        <button
          type="button"
          className="desktop-update-button"
          aria-label={label}
          aria-busy={checking}
          data-available={!!release.version}
          onClick={() => (phase === 'saving' ? block() : void check('manual'))}
        >
          <SystemUpdateAltRounded />
          <span>{release.current}</span>
        </button>
      </Tooltip>
    </>
  );
  return (
    <UpdateButton.Provider value={button}>
      {started ? children : checking && <LinearProgress aria-label="Проверка версии ЗNAK" />}
      {(phase === 'saving' || phase === 'latest' || phase === 'offline') && (
        <Snackbar
          open
          autoHideDuration={phase === 'saving' ? null : 6500}
          onClose={(_, reason) => {
            if (phase !== 'saving' && reason !== 'clickaway') setPhase('idle');
          }}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          className="desktop-update-notice"
        >
          {phase === 'saving' ? (
            <Paper elevation={5} className="desktop-update-card" role="status">
              <Typography fontWeight={700}>
                Обязательное обновление ЗNAK {release.version}
              </Typography>
              <p>
                Сохраните работу во всех окнах. Через 5 минут продолжить можно будет только после
                обновления.
              </p>
              <div className="desktop-update-actions">
                <Button variant="contained" onClick={block}>
                  Обновить
                </Button>
              </div>
            </Paper>
          ) : (
            <Alert
              severity={phase === 'offline' ? 'warning' : 'success'}
              onClose={() => setPhase('idle')}
            >
              {phase === 'offline'
                ? 'Не удалось проверить обновления. Проверьте подключение и повторите попытку.'
                : `Установлена актуальная версия ЗNAK ${release.current}. Проверено ${lastChecked}.`}
            </Alert>
          )}
        </Snackbar>
      )}
      <Dialog
        open={forced.current && phase !== 'saving'}
        disableEscapeKeyDown
        maxWidth="xs"
        fullWidth
        aria-labelledby="desktop-update-title"
      >
        <DialogTitle id="desktop-update-title">
          Требуется обновление ЗNAK до {release.version}
        </DialogTitle>
        <DialogContent>
          {phase === 'failed' ? (
            <Alert severity="error">
              Не удалось проверить или установить обновление. Проверьте подключение. Текущая версия
              сохранена.
            </Alert>
          ) : progress || checking ? (
            <>
              <Typography>
                {checking
                  ? 'Проверяем версию…'
                  : phase === 'started'
                    ? 'Запускаем установщик…'
                    : 'Загружаем и проверяем обновление…'}
              </Typography>
              <LinearProgress sx={{ mt: 2 }} aria-label="Установка обновления" />
            </>
          ) : (
            <>
              <Typography variant="body2">
                Для продолжения установите новую версию. ЗNAK закроет все окна, включая редактор
                ФГИС. Несохранённые изменения будут потеряны.
              </Typography>
              {release.notes && <p className="desktop-update-notes">{release.notes}</p>}
            </>
          )}
        </DialogContent>
        {!progress && !checking && (
          <DialogActions>
            {phase === 'failed' ? (
              <Button variant="contained" onClick={() => void check('retry')}>
                Повторить проверку
              </Button>
            ) : (
              <Button variant="contained" onClick={() => void install()}>
                Закрыть окна и обновить
              </Button>
            )}
          </DialogActions>
        )}
      </Dialog>
    </UpdateButton.Provider>
  );
}
