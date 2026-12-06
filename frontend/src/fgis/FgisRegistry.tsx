import { useFgisSession } from './FgisSession';
import { isExpiredToken } from './tokenExpiry';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Button,
  LinearProgress,
  Paper,
  TablePagination,
  TextField,
  Typography,
} from '@mui/material';
import { AddRounded, OpenInNewRounded, RefreshRounded, SearchRounded } from '@mui/icons-material';
import { EmptyState, useWorkspace } from '../common';
import { failureMessage, listBody, sendRequest, validId } from './declarations';
import { type Card, isRecord, readList } from './registryData';
import { FgisTable } from './FgisTable';
import { FgisCard } from './FgisCard';
import './registry.css';

interface RegistryProps {
  token: string;
  onLogin: () => void;
  initialId?: string;
}

function RegistryLinks() {
  const { canEdit } = useWorkspace();
  return (
    <>
      {canEdit && (
        <Button component={RouterLink} to="/declarations/new" startIcon={<AddRounded />}>
          Новая декларация
        </Button>
      )}
      <Button
        href="https://srd.fsa.gov.ru/srd"
        target="_blank"
        rel="noopener noreferrer"
        endIcon={<OpenInNewRounded />}
        variant="outlined"
      >
        Перейти в кабинет ФГИС
      </Button>
    </>
  );
}

export function FgisRegistry({ token, onLogin, initialId = '' }: RegistryProps) {
  const draftId = validId(initialId) ? initialId : '';
  if (!token)
    return (
      <Paper variant="outlined">
        <EmptyState
          title="Подключите кабинет ФГИС"
          text={
            draftId
              ? `Для проверки черновика с ID ${draftId} укажите токен или откройте кабинет ФГИС. Подписание доступно в кабинете.`
              : 'Для загрузки деклараций укажите действующий Bearer-токен на вкладке «Вход». Проверить и подписать декларацию можно в кабинете ФГИС.'
          }
        >
          <div className="fgis-registry-links">
            <Button variant="contained" onClick={onLogin}>
              Указать токен
            </Button>
            <RegistryLinks />
          </div>
        </EmptyState>
      </Paper>
    );
  return <Registry token={token} initialId={draftId} />;
}

function Registry({ token, initialId }: { token: string; initialId: string }) {
  const { sessionCookie } = useFgisSession();
  const { firmId, canEdit } = useWorkspace();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(listBody.size);
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<ReturnType<typeof readList>>(null);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(true);
  const [id, setId] = useState(initialId);
  useEffect(() => {
    setId(initialId);
    setOpenError('');
  }, [initialId]);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const [notice, setNotice] = useState('');
  const [card, setCard] = useState<Card>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setOpening(false);
    setOpenError('');
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [firmId, token, sessionCookie]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setListError('');
    setList(null);
    const body = JSON.stringify({ ...listBody, page, size });
    const load = async () => {
      try {
        const { data } = await sendRequest(firmId, token, 'list', '', body, signal, sessionCookie);
        if (signal.aborted) return;
        const response = readList(data);
        if (!response) setListError('ФГИС вернула список в неожиданном формате.');
        else if (page > 0 && page * size >= response.total) setPage(0);
        else setList(response);
      } catch (error) {
        if (signal.aborted) return;
        setListError(failureMessage(error));
        const kind = error instanceof Error && 'kind' in error ? error.kind : undefined;
        if (kind === 'network' || kind === 'timeout') {
          window.addEventListener(
            'online',
            () => {
              if (!signal.aborted && !isExpiredToken(token)) setReload((value) => value + 1);
            },
            { once: true, signal },
          );
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [firmId, token, sessionCookie, page, size, reload]);

  async function openCard(target: string) {
    if (!validId(target) || pending.current) return;
    setOpening(true);
    setOpenError('');
    setNotice('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { data } = await sendRequest(
        firmId,
        token,
        'read',
        target,
        '',
        controller.signal,
        sessionCookie,
      );
      if (controller.signal.aborted) return;
      const received = isRecord(data) ? (data.idDeclaration ?? data.id) : undefined;
      if (!isRecord(data) || (received !== target && received !== Number(target))) {
        setOpenError('ФГИС не вернула карточку с запрошенным ID. Проверьте номер декларации.');
        return;
      }
      setCard(data);
    } catch (error) {
      if (!controller.signal.aborted) setOpenError(failureMessage(error));
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setOpening(false);
    }
  }

  function saved() {
    setCard(undefined);
    if (card) setNotice(`Изменения декларации с ID ${card.idDeclaration ?? card.id} сохранены.`);
    setReload((value) => value + 1);
  }

  return (
    <Paper variant="outlined" className="fgis-registry">
      <div className="fgis-registry-head">
        <Typography variant="h5" component="h2">
          Декларации {list && <span>{list.total}</span>}
        </Typography>
        <div>
          <Button
            startIcon={<RefreshRounded />}
            disabled={loading || opening}
            onClick={() => setReload((value) => value + 1)}
          >
            Обновить
          </Button>
          <RegistryLinks />
        </div>
      </div>
      <Typography className="fgis-registry-hint" variant="body2" color="text.secondary">
        {canEdit &&
          'Создайте декларацию в разделе «Декларации» и отправьте её в ФГИС как черновик. '}
        Проверьте данные здесь, затем подпишите декларацию в кабинете ФГИС.
      </Typography>
      <form
        className="fgis-lookup"
        onSubmit={(event) => {
          event.preventDefault();
          void openCard(id);
        }}
      >
        <TextField
          label="ID декларации"
          value={id}
          disabled={opening}
          inputProps={{ inputMode: 'numeric' }}
          error={!!id && !validId(id)}
          helperText={
            id && !validId(id)
              ? 'Укажите целое число больше нуля.'
              : initialId && id === initialId
                ? 'ID черновика из проекта. Нажмите «Открыть по ID».'
                : undefined
          }
          onChange={(event) => {
            setId(event.target.value.trim());
            setOpenError('');
          }}
        />
        <Button
          type="submit"
          variant="outlined"
          startIcon={<SearchRounded />}
          disabled={!validId(id) || opening}
        >
          Открыть по ID
        </Button>
      </form>
      {notice && (
        <Alert severity="success" onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}
      {openError && (
        <Alert severity="error" onClose={() => setOpenError('')}>
          {openError}
        </Alert>
      )}
      {listError && (
        <Alert
          severity="error"
          action={<Button onClick={() => setReload((value) => value + 1)}>Повторить</Button>}
        >
          {listError}
        </Alert>
      )}
      {(loading || opening) && (
        <LinearProgress aria-label={opening ? 'Открываем декларацию' : 'Загружаем декларации'} />
      )}
      {list &&
        (list.rows.length ? (
          <FgisTable rows={list.rows} onOpen={openCard} disabled={opening} />
        ) : (
          <EmptyState
            title="Деклараций пока нет"
            text="Можно открыть карточку по ID или обновить список."
          />
        ))}
      {list && list.total > 0 && (
        <TablePagination
          component="div"
          count={list.total}
          page={page}
          rowsPerPage={size}
          rowsPerPageOptions={[10, 25, 50]}
          onPageChange={(_, value) => setPage(value)}
          onRowsPerPageChange={(e) => {
            setSize(Number(e.target.value));
            setPage(0);
          }}
          labelRowsPerPage="Строк на странице"
          labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
          getItemAriaLabel={(type) =>
            type === 'next' ? 'Следующая страница' : 'Предыдущая страница'
          }
        />
      )}
      {card && (
        <FgisCard
          card={card}
          token={token}
          row={list?.rows.find(
            (row) => String(row.id ?? row.idDeclaration) === String(card.idDeclaration ?? card.id),
          )}
          onClose={() => setCard(undefined)}
          onSaved={saved}
        />
      )}
    </Paper>
  );
}
