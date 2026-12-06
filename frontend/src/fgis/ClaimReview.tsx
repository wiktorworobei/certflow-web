import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../common';
import { fgisApi } from '../fgisApi';
import { api } from '../store';
import { dateTime, errorMessage, type Declaration } from '../types';
import { validId } from './declarations';
import { DraftReconciliation } from './DraftReconciliation';
import { useFgisSession } from './FgisSession';

export const receiptKeyFor = (firmId: string, id: string) =>
  'znak.pendingFgis.' + firmId + '.' + id;

// A lost response from the project server must never cause a second SRD POST.
export function pendingDraft(key: string) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    if (validId(raw)) return { id: raw }; // 3.1.4
    const saved = JSON.parse(raw);
    if (typeof saved?.id === 'string' && validId(saved.id) && typeof saved.attemptId === 'string')
      return {
        id: saved.id as string,
        attemptId: saved.attemptId as string,
        revision: saved.revision as number,
      };
  } catch {
    /* Private storage may be unavailable. */
  }
}

export function ClaimReview({ document }: { document: Declaration }) {
  const { firmId, canEdit } = useWorkspace();
  const { token, sessionCookie } = useFgisSession();
  const claim = document.fgisClaim!;
  const key = receiptKeyFor(firmId, document.id);
  const pending = pendingDraft(key);
  const ownReceipt = pending?.revision === document.revision && !!pending.attemptId;
  const [id, setId] = useState(pending?.id ?? '');
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [record, recording] = fgisApi.useRecordFgisDraftMutation();
  const [release, releasing] = api.useSetFgisStageMutation();
  const { refetch, isFetching } = api.useDeclarationQuery(
    { firmId, id: document.id },
    { pollingInterval: 15000 },
  );
  const busy = recording.isLoading || releasing.isLoading || isFetching;
  const reviewAllowed = now >= Date.parse(claim.reviewAfterUtc);
  useEffect(() => {
    if (reviewAllowed) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [reviewAllowed]);

  useEffect(() => {
    const reconnect = () => void refetch();
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [refetch]);

  async function finish() {
    if (busy || !canEdit || (!ownReceipt && (!reviewAllowed || !checked))) return;
    const common = { firmId, id: document.id, revision: document.revision };
    setError('');
    try {
      if (id.trim()) {
        if (!validId(id.trim())) return setError('Укажите числовой ID черновика ФГИС.');
        await record({
          ...common,
          documentId: id.trim(),
          assignedNumber: '',
          ...(ownReceipt ? { attemptId: pending?.attemptId } : { reviewed: true }),
        }).unwrap();
      } else {
        await release({ ...common, fgisStage: 'Error', reviewed: true }).unwrap();
      }
      try {
        localStorage.removeItem(key);
      } catch {
        /* Already committed. */
      }
    } catch (reason) {
      setError(errorMessage(reason));
      void refetch();
    }
  }

  return (
    <Stack spacing={2} sx={{ maxWidth: 760, my: 3 }}>
      <Alert severity="warning">
        Отправка во ФГИС начата {dateTime(claim.startedAtUtc)} · {claim.startedBy}. Повторная
        отправка заблокирована до подтверждения результата.
      </Alert>
      <Stack direction="row" spacing={1} flexWrap="wrap">
        <Button component={Link} to="/certification/fgis" variant="outlined">
          Открыть реестр ФГИС
        </Button>
        <Button disabled={busy} onClick={() => void refetch()}>
          Обновить статус
        </Button>
      </Stack>
      {canEdit && !ownReceipt && (
        <DraftReconciliation
          document={document}
          token={token}
          cookie={sessionCookie}
          onSelect={
            reviewAllowed && !busy
              ? (value) => {
                  setChecked(false);
                  setError('');
                  setId(value);
                }
              : undefined
          }
        />
      )}
      {canEdit &&
        (ownReceipt ? (
          <>
            <Typography>
              ФГИС вернула ID {pending?.id}. Можно повторить сохранение ID без отправки черновика.
            </Typography>
            <Button variant="contained" disabled={busy} onClick={() => void finish()}>
              Повторить привязку
            </Button>
          </>
        ) : !reviewAllowed ? (
          <Typography>
            Если ответ не придёт, с {dateTime(claim.reviewAfterUtc)} можно будет сверить результат
            вручную. Блокировка не снимается автоматически.
          </Typography>
        ) : (
          <>
            <Typography>
              Сначала убедитесь, что отправка на другом компьютере завершилась. Проверьте реестр
              ФГИС. Если черновик найден, укажите его ID. Оставьте поле пустым, только если черновик
              не создан.
            </Typography>
            <TextField
              label="ID черновика ФГИС"
              value={id}
              disabled={busy}
              onChange={(e) => {
                setChecked(false);
                setId(e.target.value);
              }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  disabled={busy}
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
              }
              label={
                id.trim()
                  ? 'Я сверил ID и данные декларации в реестре ФГИС'
                  : 'Отправка завершена, я проверил реестр ФГИС и черновика нет'
              }
            />
            <Button variant="contained" disabled={!checked || busy} onClick={() => void finish()}>
              {id.trim()
                ? 'Привязать ID без повторной отправки'
                : 'Снять блокировку и отметить ошибку'}
            </Button>
          </>
        ))}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}
