import { useState } from 'react';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { OpenInNewRounded, VerifiedUserOutlined } from '@mui/icons-material';
import { invoke, isDesktop } from '../desktopRuntime';
import { fgisCabinetCardUrl, requestFgis, type FgisTab } from '../fgisTransfer';
import { certificateSteps, srdLogin, srdRegistry } from './cabinet';

// Only inspect a tab on an explicit request. Inspection is useful for checking
// a receipt and never establishes or replaces a project/API session.
function CheckOpenCard() {
  const [tabs, setTabs] = useState<FgisTab[]>([]);
  const [selected, setSelected] = useState<number>();
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const [card, setCard] = useState<{ id: string; status?: string; number?: string }>();

  async function inspect(tabId?: number) {
    if (checking) return;
    setChecking(true);
    setNotice('');
    setCard(undefined);
    try {
      if (tabId === undefined) {
        setTabs([]);
        setSelected(undefined);
        const result = await requestFgis('status');
        const found = Array.isArray(result.tabs)
          ? result.tabs.filter(
              (tab) =>
                Number.isSafeInteger(tab?.id) && tab.id >= 0 && typeof tab.title === 'string',
            )
          : [];
        if (!found.length) {
          setNotice('Откройте декларацию на сайте ФГИС в этом же браузере и повторите проверку.');
          return;
        }
        if (found.length > 1) {
          setTabs(found);
          return;
        }
        tabId = found[0].id;
      }
      const { inspection } = await requestFgis('inspect', { tabId });
      const status = typeof inspection?.status === 'string' ? inspection.status.trim() : '';
      const number =
        typeof inspection?.registrationNumber === 'string'
          ? inspection.registrationNumber.trim()
          : '';
      if (
        !inspection ||
        !['edit', 'view'].includes(inspection.page) ||
        typeof inspection.documentId !== 'string' ||
        !fgisCabinetCardUrl(inspection.documentId) ||
        !(status || number)
      ) {
        setNotice(
          'Не удалось прочитать статус или номер. Откройте карточку декларации во ФГИС и дождитесь загрузки сведений.',
        );
        return;
      }
      setCard({ id: inspection.documentId, status, number });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось проверить вкладку ФГИС.');
    } finally {
      setChecking(false);
    }
  }
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2">
        Расширение «ЗNAK → ФГИС» может проверить номер и статус открытой декларации без ввода
        токена.
      </Typography>
      <Button variant="outlined" disabled={checking} onClick={() => void inspect()}>
        {checking ? 'Проверяем вкладку…' : 'Проверить открытую декларацию'}
      </Button>
      {tabs.length > 1 && (
        <>
          <TextField
            select
            label="Вкладка ФГИС"
            value={selected ?? ''}
            disabled={checking}
            onChange={(event) => {
              setSelected(Number(event.target.value));
              setNotice('');
              setCard(undefined);
            }}
          >
            {tabs.map((tab, index) => (
              <MenuItem key={tab.id} value={tab.id}>
                {index + 1}. {tab.title}
              </MenuItem>
            ))}
          </TextField>
          <Button
            disabled={selected === undefined || checking}
            onClick={() => void inspect(selected)}
          >
            Проверить выбранную вкладку
          </Button>
        </>
      )}
      {notice && <Alert severity="info">{notice}</Alert>}
      {card && (
        <Alert severity="success" role="status">
          Декларация ID {card.id}
          {card.number && ' · ' + card.number}
          {card.status && ' · ' + card.status}
        </Alert>
      )}
    </Stack>
  );
}

export function CertificateCabinet() {
  return (
    <>
      <p>{certificateSteps}</p>
      <Button
        component="a"
        variant="contained"
        href={srdLogin}
        target="_blank"
        rel="noopener noreferrer"
        startIcon={<VerifiedUserOutlined />}
        endIcon={<OpenInNewRounded />}
      >
        Войти в ФГИС по сертификату
      </Button>
    </>
  );
}

// Keep the provider session in the same window for login, list and card.
// An opened window never establishes credentials for the SRD API client.
export function CabinetButton({
  native,
  target,
  variant = 'outlined',
  children,
}: {
  native: boolean;
  target?: string;
  variant?: 'contained' | 'outlined';
  children: string;
}) {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = target === undefined || target === 'list' ? srdRegistry : fgisCabinetCardUrl(target);
  if (!native || !isDesktop)
    return (
      <Button
        component="a"
        variant={variant}
        href={url ?? srdRegistry}
        disabled={!url}
        target="_blank"
        rel="noopener noreferrer"
        endIcon={<OpenInNewRounded />}
      >
        {children}
      </Button>
    );
  async function open() {
    if (opening || !url) return;
    setOpening(true);
    setFailed(false);
    try {
      await invoke('open_fgis_cabinet', target ? { target } : {});
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  return (
    <>
      <Button
        variant={variant}
        disabled={opening || !url}
        onClick={() => void open()}
        endIcon={<OpenInNewRounded />}
      >
        {opening ? 'Открываем кабинет…' : children}
      </Button>
      {failed && (
        <Alert severity="warning">
          Не удалось открыть окно кабинета. Воспользуйтесь системным браузером.
        </Alert>
      )}
    </>
  );
}

export function CabinetAfterLogin({ draftId, native }: { draftId: string; native: boolean }) {
  const [id, setId] = useState(draftId);
  const url = fgisCabinetCardUrl(id.trim());
  return (
    <>
      <Stack spacing={1.5}>
        <Typography variant="subtitle2">После входа в кабинет</Typography>
        {native && (
          <Typography variant="body2">
            Оставьте окно кабинета открытым до конца работы. Если вы вошли через системный браузер,
            продолжайте работу в нём.
          </Typography>
        )}
        <TextField
          label="ID декларации в кабинете"
          value={id}
          onChange={(e) => setId(e.target.value)}
          inputProps={{ inputMode: 'numeric', maxLength: 20 }}
          error={!!id.trim() && !url}
          helperText={
            id.trim() && !url
              ? 'Введите положительный числовой ID.'
              : 'Оставьте пустым, чтобы открыть список.'
          }
        />
        <CabinetButton native={native} target={!id.trim() ? 'list' : url ? id.trim() : ''}>
          {url ? 'Открыть декларацию в кабинете' : 'Открыть список в кабинете'}
        </CabinetButton>
      </Stack>
      {!isDesktop && <CheckOpenCard />}
    </>
  );
}
