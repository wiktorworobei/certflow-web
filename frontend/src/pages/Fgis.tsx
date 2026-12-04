import { useState } from 'react';
import { Button, Chip, Paper, Tab, Tabs, TextField, Typography } from '@mui/material';
import {
  ArrowForwardRounded,
  CodeRounded,
  DescriptionOutlined,
  FileDownloadOutlined,
  KeyOutlined,
  LoginRounded,
  OpenInNewRounded,
  VpnKeyOffOutlined,
} from '@mui/icons-material';
import { PageTitle } from '../common';
import { CertificatePicker, useSigningCertificates } from '../CertificatePicker';
import { useSearchParams } from 'react-router-dom';
import { useFgisSession } from '../fgis/FgisSession';
import { parseToken, validId } from '../fgis/declarations';
import { FgisMethods } from '../fgis/FgisMethods';
import { FgisRegistry } from '../fgis/FgisRegistry';
import '../fgis/fgis.css';

function SignIn() {
  const [signature, setSignature] = useState(false);
  const certificates = useSigningCertificates();
  return (
    <section className="fgis-access-section">
      <Typography variant="h5" component="h2">
        Вход в личный кабинет
      </Typography>
      <p>Вход откроется в новой вкладке на сайте Росаккредитации.</p>
      <Tabs
        className="fgis-sign-in-tabs"
        variant="fullWidth"
        aria-label="Способ входа"
        value={signature ? 1 : 0}
        onChange={(_, tab) => setSignature(tab === 1)}
      >
        <Tab label="Логин и пароль" />
        <Tab label="Электронная подпись" />
      </Tabs>
      <div className="fgis-fields">
        <p>
          {signature
            ? 'Подключите носитель подписи. На Госуслугах выберите «Электронная подпись», затем сертификат и подтвердите вход.'
            : 'На Госуслугах выберите «Логин и пароль» под QR-кодом. Введите данные на сайте Госуслуг и подтвердите вход.'}
        </p>
        <Button
          component="a"
          href="https://srd.fsa.gov.ru/srd"
          target="_blank"
          rel="noopener noreferrer"
          variant="contained"
          endIcon={<OpenInNewRounded />}
        >
          {signature ? 'Войти в ФГИС по подписи' : 'Войти в ФГИС по паролю'}
        </Button>
        {signature && (
          <details className="fgis-source">
            <summary>Проверить сертификаты на компьютере</summary>
            <CertificatePicker state={certificates} />
          </details>
        )}
        <p className="fgis-note">
          Вход в кабинет действует на сайте ФГИС. Для работы с декларациями здесь нужен отдельный
          токен ФГИС.
        </p>
      </div>
    </section>
  );
}

export default function Fgis() {
  const [params] = useSearchParams();
  const draftId = params.get('draftId') ?? '';
  const { token: savedToken, setToken } = useFgisSession();
  const [tab, setTab] = useState<'login' | 'registry' | 'methods'>(
    savedToken ? 'registry' : 'login',
  );
  const [input, setInput] = useState(savedToken);
  function updateToken(value: string) {
    setInput(value);
    setToken(parseToken(value));
  }
  const token = parseToken(input);
  const invalid = !!input.trim() && !token;
  const [busy, setBusy] = useState(false);
  return (
    <div className="fgis-page">
      <PageTitle
        title="ФГИС. Росаккредитация"
        subtitle="Сервис регистрации деклараций о соответствии"
      >
        <Button
          component="a"
          href={`${import.meta.env.BASE_URL}znak-fgis-windows-x64.zip`}
          download="znak-fgis-windows-x64.zip"
          variant="contained"
          startIcon={<FileDownloadOutlined />}
          title="Windows x64 · ZIP, 2,5 МБ. Распакуйте архив и запустите znak-fgis.exe, чтобы открыть JSON и передать черновик во ФГИС."
        >
          Скачать приложение для Windows
        </Button>
        {input && (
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
          label="Декларации"
          disabled={busy}
        />
        <Tab
          value="methods"
          icon={<CodeRounded fontSize="small" />}
          iconPosition="start"
          label="Методы API"
        />
      </Tabs>
      {tab === 'login' && (
        <Paper variant="outlined" className="fgis-access">
          <SignIn />
          <section className="fgis-access-section fgis-token">
            <div className="fgis-token-heading">
              <div className="fgis-key">
                <KeyOutlined />
              </div>
              <Chip size="small" variant="outlined" label="Для тестирования" />
            </div>
            <Typography variant="h5" component="h2">
              Вход по токену ФГИС
            </Typography>
            <p>
              Вставьте токен с префиксом Bearer или без него. Сервер проекта передаст его во ФГИС в
              заголовке Authorization. Токен удалится при выходе из разделов деклараций и ФГИС,
              смене компании или перезагрузке страницы.
            </p>
            <form
              className="fgis-fields"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                if (token) setTab('registry');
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
                helperText={invalid ? 'Проверьте формат токена.' : undefined}
              />
              <Button
                variant="contained"
                endIcon={<ArrowForwardRounded />}
                disabled={!token}
                type="submit"
              >
                Открыть декларации
              </Button>
              <Button
                type="button"
                variant="text"
                disabled={invalid}
                onClick={() => setTab('methods')}
              >
                Перейти к методам
              </Button>
            </form>
            <p className="fgis-note">
              Запросы идут в рабочий кабинет. Описания методов доступны без токена.
            </p>
          </section>
        </Paper>
      )}
      {tab === 'registry' && (
        <FgisRegistry
          initialId={validId(draftId) ? draftId : undefined}
          token={token}
          onLogin={() => setTab('login')}
        />
      )}
      <div hidden={tab !== 'methods'}>
        <FgisMethods token={token} busy={busy} setBusy={setBusy} onLogin={() => setTab('login')} />
      </div>
    </div>
  );
}
