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
  LinearProgress,
  Paper,
  Snackbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { SystemUpdateAltRounded } from '@mui/icons-material';
import { invoke } from './desktopRuntime';
import './desktop-updates.css';

type Release = { current: string; version: string | null; notes: string | null };
type Notice = 'available' | 'latest' | 'offline' | 'confirm' | 'installing' | 'failed' | 'started';
const interval = 6 * 60 * 60 * 1000;
const UpdateButton = createContext<ReactNode>(null);

// The web build has no update provider. The Windows provider lives across
// sign-in and company changes, so there is only one timer and one prompt.
export function DesktopUpdateButton() {
  return useContext(UpdateButton);
}

export function DesktopUpdates({ children }: { children: ReactNode }) {
  const [release, setRelease] = useState<Release>({ current: '3.1.0', version: null, notes: null });
  const [notice, show] = useState<Notice>();
  const [checking, setChecking] = useState(false);
  const locked = useRef(false);
  const check = useCallback(async (manual: boolean) => {
    if (locked.current) return;
    locked.current = true;
    setChecking(true);
    if (manual) show(undefined);
    try {
      const next = await invoke<Release>('check_update');
      setRelease(next);
      show(next.version ? 'available' : manual ? 'latest' : undefined);
    } catch {
      if (manual) show('offline');
    } finally {
      locked.current = false;
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void check(false), 0);
    const timer = window.setInterval(() => void check(false), interval);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [check]);

  const close = () => {
    if (notice === 'installing' || notice === 'started') return;
    locked.current = false;
    show(undefined);
  };
  const confirm = () => {
    if (locked.current || !release.version) return;
    locked.current = true;
    show('confirm');
  };
  const installing = useRef(false);
  async function install() {
    if (notice !== 'confirm' || !release.version || installing.current) return;
    installing.current = true;
    show('installing');
    try {
      await invoke('install_update', { version: release.version });
      show('started');
    } catch {
      installing.current = false;
      show('failed');
    }
  }

  const label = checking ? 'Проверяем обновления' : 'Проверить обновления';
  const button = (
    <Tooltip title={label + ' · ЗNAK ' + release.current}>
      <button
        type="button"
        className="desktop-update-button"
        aria-label={label + ' · ЗNAK ' + release.current}
        aria-busy={checking}
        data-available={!!release.version}
        onClick={() => void check(true)}
      >
        <SystemUpdateAltRounded />
        <span>{release.current}</span>
      </button>
    </Tooltip>
  );
  const available = notice === 'available';
  const progress = notice === 'installing' || notice === 'started';
  return (
    <UpdateButton.Provider value={button}>
      {children}
      {(available || notice === 'latest' || notice === 'offline') && (
        <Snackbar
          open
          autoHideDuration={available ? null : 6500}
          onClose={(_, reason) => {
            if (reason !== 'clickaway') close();
          }}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          className="desktop-update-notice"
        >
          {available ? (
            <Paper elevation={5} className="desktop-update-card" role="status">
              <Typography variant="subtitle1" fontWeight={700}>
                Доступна версия ЗNAK {release.version}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Установлена версия {release.current}
              </Typography>
              {release.notes && <p className="desktop-update-notes">{release.notes}</p>}
              <div className="desktop-update-actions">
                <Button onClick={close}>Позже</Button>
                <Button variant="contained" onClick={confirm} disabled={checking}>
                  Обновить
                </Button>
              </div>
            </Paper>
          ) : (
            <Alert severity={notice === 'offline' ? 'warning' : 'success'} onClose={close}>
              {notice === 'offline'
                ? 'Не удалось проверить обновления. Проверьте подключение и повторите попытку.'
                : 'Установлена актуальная версия ЗNAK ' + release.current + '.'}
            </Alert>
          )}
        </Snackbar>
      )}
      <Dialog
        open={notice === 'confirm' || progress || notice === 'failed'}
        onClose={close}
        maxWidth="xs"
        fullWidth
        aria-labelledby="desktop-update-title"
        aria-describedby="desktop-update-description"
      >
        <DialogTitle id="desktop-update-title">Обновление ЗNAK до {release.version}</DialogTitle>
        <DialogContent>
          <Typography id="desktop-update-description" variant="body2" component="div">
            {notice === 'failed' ? (
              <Alert severity="error">
                Не удалось установить обновление. Текущая версия сохранена. Повторите проверку
                позже.
              </Alert>
            ) : progress ? (
              <>
                {notice === 'started'
                  ? 'Запускаем установщик…'
                  : 'Загружаем и проверяем обновление…'}
                <LinearProgress sx={{ mt: 2 }} aria-label="Установка обновления" />
              </>
            ) : (
              'Приложение закроет все окна ЗNAK, включая редактор ФГИС. Несохранённые изменения будут потеряны. Сохраните документы и дождитесь завершения отправки деклараций.'
            )}
          </Typography>
        </DialogContent>
        {!progress && (
          <DialogActions>
            <Button autoFocus onClick={close}>
              {notice === 'failed' ? 'Закрыть' : 'Отмена'}
            </Button>
            {notice === 'confirm' && (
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
