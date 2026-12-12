import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  ArrowForwardRounded,
  CodeRounded,
  DescriptionOutlined,
  ExtensionOutlined,
  FileDownloadOutlined,
  KeyOutlined,
  LoginRounded,
  OpenInNewRounded,
  VpnKeyOffOutlined,
} from '@mui/icons-material';
import { Registry } from './Registry';
import { PageTitle } from '../common';
import { tokenFormatIssue } from '../fgis/tokenExpiry';
import { DesktopEsiaLogin } from '../fgis/DesktopEsiaLogin';
import { srdLogin } from '../fgis/cabinet';
import { useSearchParams } from 'react-router-dom';
import { SessionCookieField, useFgisSession } from '../fgis/FgisSession';
import { validSessionCookie } from '../fgis/sessionCookie';
import { checkDraftExtension } from '../fgis/extensionDraft';
import { desktopVersion, isDesktop } from '../desktopRuntime';
import { parseToken, validId } from '../fgis/declarations';
import { FgisMethods } from '../fgis/FgisMethods';
import { FgisRegistry } from '../fgis/FgisRegistry';
import { TokenStatus, useExpiredToken } from '../fgis/TokenStatus';
import { ConnectionCheck } from '../fgis/ConnectionCheck';
import { RequestJournal } from '../fgis/RequestJournal';
import '../fgis/fgis.css';

function ExtensionSetup() {
  const [open, setOpen] = useState(false);
  const [probe, setProbe] = useState(0);
  const [connected, setConnected] = useState<boolean>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void checkDraftExtension(controller.signal).then((available) => {
      if (!controller.signal.aborted) setConnected(available);
    });
    return () => controller.abort();
  }, [open, probe]);
  return (
    <>
      <Button
        variant="contained"
        startIcon={<ExtensionOutlined />}
        onClick={() => {
          setConnected(undefined);
          setOpen(true);
        }}
      >
        Расширение для браузера
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="extension-setup-title"
      >
        <DialogTitle id="extension-setup-title">Расширение «ЗNAK → ФГИС»</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography variant="body2">
              Откройте декларацию проекта и выберите отправку через расширение. Данные уйдут с этого
              компьютера напрямую во ФГИС.
            </Typography>
            <Alert role="status" severity={connected ? 'success' : 'info'}>
              {connected === undefined
                ? 'Проверяем подключение…'
                : connected
                  ? 'Расширение подключено. Можно отправлять черновики.'
                  : 'Подключите расширение на этой вкладке. Если у вас старая версия, обновите её.'}
            </Alert>
            <Stack direction="row" gap={1} flexWrap="wrap">
              <Button
                component="a"
                variant="contained"
                startIcon={<FileDownloadOutlined />}
                href={`${import.meta.env.BASE_URL}fgis-extension.zip?v=1.2.2`}
                download
              >
                Скачать расширение
              </Button>
              <Button
                variant="outlined"
                disabled={connected === undefined}
                onClick={() => {
                  setConnected(undefined);
                  setProbe((n) => n + 1);
                }}
              >
                Проверить подключение
              </Button>
            </Stack>
            <Typography variant="subtitle2">Как подключить расширение</Typography>
            <Stack
              component="ol"
              spacing={1}
              sx={{ pl: 2.5, listStyle: 'decimal', typography: 'body2' }}
            >
              <li>Распакуйте ZIP в постоянную папку на компьютере.</li>
              <li>
                Откройте <code>chrome://extensions</code> в Chrome, <code>edge://extensions</code> в
                Edge или <code>browser://extensions</code> в Яндекс Браузере.
              </li>
              <li>
                Включите режим разработчика, нажмите «Загрузить распакованное расширение» и выберите
                папку с файлом manifest.json. Для обновления замените файлы в прежней папке и
                перезагрузите расширение.
              </li>
              <li>
                Обновите страницу ЗNAK. Нажмите значок расширения, выберите «Подключить эту вкладку
                ЗNAK» и разрешите доступ к сайту.
              </li>
            </Stack>
            <Typography variant="body2">
              В сохранённой декларации нажмите «Отправить черновик во ФГИС» → «Через расширение» →
              «Продолжить в расширении». Проверьте данные и введите токен только в окне расширения.
              Подписание выполняется в кабинете ФГИС.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Закрыть</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export default function Fgis() {
  const [params, setParams] = useSearchParams();
  const draftId = params.get('draftId') ?? '';
  const { token: savedToken, sessionCookie, setCredentials } = useFgisSession();
  const [initialTab] = useState(savedToken ? 'registry' : 'login');
  const requested = params.get('tab');
  const tab =
    requested && ['login', 'registry', 'project', 'methods'].includes(requested)
      ? requested
      : initialTab;
  const [showCredentials, setShowCredentials] = useState(false);
  function setTab(value: string) {
    setShowCredentials(false);
    setParams(
      (p) => {
        p.set('tab', value);
        if (value === 'project') p.delete('draftId');
        return p;
      },
      { replace: true },
    );
  }
  const [input, setInput] = useState(savedToken);
  useEffect(() => {
    setInput((current) => (parseToken(current) === savedToken ? current : savedToken));
  }, [savedToken]);
  function updateToken(value: string) {
    setInput(value);
    const next = parseToken(value);
    setCredentials(next, !value || (savedToken && savedToken !== next) ? '' : sessionCookie);
  }
  const invalidCookie = !validSessionCookie(sessionCookie);
  const token = invalidCookie ? '' : savedToken;
  const expired = useExpiredToken(token);
  const invalid = !!input.trim() && !parseToken(input);
  const [busy, setBusy] = useState(false);
  const tokenForm = (
    <section className="fgis-access-section fgis-token">
      <div className="fgis-token-heading">
        <div className="fgis-key">
          <KeyOutlined />
        </div>
        <Chip size="small" variant="outlined" label="API СРД" />
      </div>
      <Typography variant="h5" component="h2">
        Доступ к API СРД
      </Typography>
      <p>
        Вставьте токен с префиксом Bearer или без него.{' '}
        {isDesktop
          ? 'Приложение передаёт его только во ФГИС напрямую с этого компьютера.'
          : 'Сервер проекта передаст его во ФГИС в заголовке Authorization.'}{' '}
        Токен удалится при выходе из разделов деклараций и ФГИС, смене компании или перезагрузке
        страницы.
      </p>
      <form
        className="fgis-fields"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (token && !expired) setTab('registry');
        }}
      >
        <TextField
          type="password"
          label="Bearer-токен"
          value={input}
          autoComplete="off"
          inputProps={{ spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' }}
          onChange={(e) => updateToken(e.target.value)}
          error={invalid}
          helperText={invalid ? tokenFormatIssue(input) : undefined}
        />
        <TokenStatus token={savedToken} allowRenewal disabled={busy} />
        {isDesktop && (
          <SessionCookieField
            value={sessionCookie}
            onChange={(value) => setCredentials(savedToken, value)}
          />
        )}
        <Button
          variant="contained"
          endIcon={<ArrowForwardRounded />}
          disabled={!token || expired}
          type="submit"
        >
          Открыть декларации
        </Button>
        <ConnectionCheck token={token} disabled={!token || expired || busy} />
        <Button
          type="button"
          variant="text"
          disabled={invalid || invalidCookie}
          onClick={() => setTab('methods')}
        >
          Перейти к методам
        </Button>
      </form>
      <p className="fgis-note">
        Запросы идут в рабочий кабинет. Описания методов доступны без токена.
      </p>
    </section>
  );
  return (
    <div className="fgis-page">
      <PageTitle
        title="ФГИС. Росаккредитация"
        subtitle={
          isDesktop
            ? 'Запросы в СРД отправляются с этого компьютера'
            : 'Сервис регистрации деклараций о соответствии'
        }
      >
        {!isDesktop && tab !== 'login' && (
          <>
            <ExtensionSetup />
            <Button
              component="a"
              href={`${import.meta.env.BASE_URL}znak-fgis-windows-x64.zip?v=${desktopVersion}`}
              download="znak-fgis-windows-x64.zip"
              variant="outlined"
              startIcon={<FileDownloadOutlined />}
              title="Windows x64 · Распакуйте архив и запустите ZNAK-Setup.exe. Установленное приложение будет сообщать об обновлениях."
            >
              Скачать приложение для Windows
            </Button>
          </>
        )}
        {tab !== 'login' && (input || sessionCookie) && (
          <Button
            variant="outlined"
            startIcon={<VpnKeyOffOutlined />}
            disabled={busy}
            onClick={() => updateToken('')}
          >
            Очистить токен
          </Button>
        )}
      </PageTitle>
      <Tabs
        value={tab}
        aria-label="Разделы ФГИС"
        className="fgis-tabs"
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        onChange={(_, value) => setTab(value)}
      >
        <Tab
          icon={<LoginRounded fontSize="small" />}
          iconPosition="start"
          label="Вход"
          value="login"
          disabled={busy}
        />
        <Tab
          value="registry"
          icon={<DescriptionOutlined fontSize="small" />}
          iconPosition="start"
          label="Декларации ФГИС"
          disabled={busy}
        />
        <Tab value="project" label="Декларации проекта" disabled={busy} />
        <Tab
          value="methods"
          icon={<CodeRounded fontSize="small" />}
          iconPosition="start"
          label="Методы API"
        />
      </Tabs>
      {tab !== 'login' && !(tab === 'methods' && showCredentials) && token && (
        <Stack mb={2}>
          <TokenStatus token={token} allowRenewal disabled={busy} />
        </Stack>
      )}
      {tab === 'login' && (
        <Paper variant="outlined" className="fgis-login-card">
          <DesktopEsiaLogin
            onStart={() => updateToken('')}
            onSrdToken={(next) => {
              setCredentials(next, '');
              setTab('registry');
            }}
            onApiAccess={() => {
              setTab('methods');
              setShowCredentials(true);
            }}
          />
          <Button
            component="a"
            href={srdLogin}
            target="_blank"
            rel="noopener noreferrer"
            variant="outlined"
            fullWidth
            endIcon={<OpenInNewRounded />}
            sx={{ mt: 2 }}
          >
            Войти через ФГИС
          </Button>
        </Paper>
      )}
      {tab === 'project' && (
        <Registry project onLogin={() => setTab('login')} authenticated={!!token} />
      )}
      {tab === 'registry' && (
        <FgisRegistry
          initialId={validId(draftId) ? draftId : undefined}
          token={token}
          onLogin={() => setTab('login')}
        />
      )}
      {tab === 'methods' && showCredentials && (
        <Paper variant="outlined" className="fgis-login-card fgis-api-settings">
          {tokenForm}
        </Paper>
      )}
      <div hidden={tab !== 'methods' || showCredentials}>
        <FgisMethods
          token={token}
          busy={busy}
          setBusy={setBusy}
          onLogin={() => setShowCredentials(true)}
        />
      </div>
      {tab !== 'login' && <RequestJournal />}
    </div>
  );
}
