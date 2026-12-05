import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { RefreshRounded } from '@mui/icons-material';
import { authenticatedFetch } from './authenticatedFetch';
import { dateTime } from './types';

interface Sessions {
  total: number;
  uniqueUsers: number;
  expiresAfterSeconds: number;
  items: {
    instanceId: string;
    userId: string;
    userName: string;
    displayName: string;
    version: string;
    startedAtUtc: string;
    lastSeenAtUtc: string;
  }[];
}

export function DesktopSessions({ firmId }: { firmId: string }) {
  const [sessions, setSessions] = useState<Sessions>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    setPending(true);
    try {
      const response = await authenticatedFetch(`/firms/${firmId}/desktop-sessions`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data: Sessions = await response.json();
      if (!Array.isArray(data?.items) || data.total !== data.items.length) throw { status: 404 };
      if (current.current !== controller) return;
      setSessions(data);
      setError('');
    } catch (reason) {
      if (current.current !== controller) return;
      setSessions(undefined);
      const status = (reason as { status?: number })?.status;
      setError(
        status === 404 || status === 405
          ? 'Учёт подключений пока недоступен на сервере.'
          : status === 403
            ? 'Для просмотра подключений нужны права администратора компании.'
            : 'Не удалось загрузить подключения. Проверьте связь и повторите попытку.',
      );
    } finally {
      window.clearTimeout(timeout);
      if (current.current === controller) {
        current.current = null;
        setPending(false);
      }
    }
  }, [firmId]);

  useEffect(() => {
    const visibleRefresh = () => {
      if (!document.hidden) void refresh();
    };
    const first = window.setTimeout(visibleRefresh, 0);
    const timer = window.setInterval(visibleRefresh, 30_000);
    document.addEventListener('visibilitychange', visibleRefresh);
    window.addEventListener('online', visibleRefresh);
    return () => {
      current.current?.abort();
      current.current = null;
      window.clearInterval(timer);
      window.clearTimeout(first);
      document.removeEventListener('visibilitychange', visibleRefresh);
      window.removeEventListener('online', visibleRefresh);
    };
  }, [refresh]);

  return (
    <Paper component="section" aria-label="ЗNAK для Windows" className="table-card" sx={{ mt: 3 }}>
      <Box sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5}>
          <Typography component="h2" variant="h6">
            ЗNAK для Windows
          </Typography>
          {sessions && (
            <>
              <Chip
                size="small"
                color="primary"
                variant="outlined"
                label={`Экземпляров · ${sessions.total}`}
              />
              <Chip
                size="small"
                variant="outlined"
                label={`Пользователей · ${sessions.uniqueUsers}`}
              />
            </>
          )}
          <Button
            sx={{ ml: 'auto' }}
            size="small"
            startIcon={<RefreshRounded />}
            onClick={() => void refresh()}
            disabled={pending}
          >
            Обновить
          </Button>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Подключения к этой компании из приложения версии 3.1.1 и выше. Список обновляется каждые
          30 секунд.
          {sessions &&
            ` Без связи дольше ${sessions.expiresAfterSeconds} с экземпляр исчезает из списка.`}
        </Typography>
        {error ? (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : (
          !sessions?.total && (
            <Typography role="status" variant="body2" sx={{ mt: 2 }}>
              {sessions ? 'Сейчас нет активных подключений из Windows.' : 'Проверяем подключения…'}
            </Typography>
          )
        )}
      </Box>
      {!!sessions?.total && (
        <TableContainer className="responsive-table">
          <Table aria-label="Активные экземпляры ЗNAK для Windows" size="small">
            <TableHead>
              <TableRow>
                <TableCell>ПОЛЬЗОВАТЕЛЬ</TableCell>
                <TableCell>ЛОГИН</TableCell>
                <TableCell>ВЕРСИЯ</TableCell>
                <TableCell>НАЧАЛО СЕАНСА</TableCell>
                <TableCell>ПОСЛЕДНЯЯ СВЯЗЬ</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sessions.items.map((item) => (
                <TableRow key={item.userId + ':' + item.instanceId}>
                  <TableCell className="responsive-table-title">
                    <strong>{item.displayName || item.userName}</strong>
                  </TableCell>
                  <TableCell data-label="Логин">{item.userName}</TableCell>
                  <TableCell data-label="Версия">{item.version}</TableCell>
                  <TableCell data-label="Начало сеанса">{dateTime(item.startedAtUtc)}</TableCell>
                  <TableCell data-label="Последняя связь">{dateTime(item.lastSeenAtUtc)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Paper>
  );
}
