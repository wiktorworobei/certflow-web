import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  TextField,
} from '@mui/material';
import { useNotify } from '../common';
import { assertRequestScope, captureRequestScope } from '../requestScope';
import { store } from '../store';
import { errorMessage } from '../types';
import { fileBase64, guidPattern } from './FiscalUpload';
import {
  sendDiadocDocument,
  type DiadocBox,
  type DiadocContext,
  type DiadocSendInput,
} from './diadocApi';
import { fiscalProfile } from './taxApi';

const mib = 1024 * 1024;

export function DiadocSendDialog({
  connection,
  mailbox,
  onClose,
  onSent,
}: {
  connection: DiadocContext;
  mailbox: DiadocBox;
  onClose: () => void;
  onSent: () => void;
}) {
  const notify = useNotify();
  const [recipient, setRecipient] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [requestSignature, setRequestSignature] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [pending, setPending] = useState(false);
  const [retryDelay, setRetryDelay] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<DiadocSendInput | null>(null);
  const recipientBoxId = recipient.trim();
  const invalidFile = file && (file.size === 0 || file.size > 10 * mib || file.name.length > 240);
  const invalidSignature = signature && (signature.size === 0 || signature.size > mib);
  const validRecipient = guidPattern.test(recipientBoxId);
  const ready = validRecipient && !!file && !!signature && !invalidFile && !invalidSignature;
  const profile = fiscalProfile(connection.profile);

  useEffect(() => {
    if (!retryDelay) return;
    const timer = window.setTimeout(() => setRetryDelay(0), retryDelay * 1000);
    return () => window.clearTimeout(timer);
  }, [retryDelay]);

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="diadoc-send-title"
      onClose={() => !busy && onClose()}
    >
      <form
        noValidate
        aria-busy={busy}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!ready || !file || !signature || busy || retryDelay) return;
          if (!reviewing) {
            setReviewing(true);
            return;
          }
          setError('');
          setBusy(true);
          const scope = captureRequestScope(store.getState().session);
          try {
            if (!request.current) {
              const [contentBase64, signatureBase64] = await Promise.all([
                fileBase64(file),
                fileBase64(signature),
              ]);
              request.current = {
                recipientBoxId,
                fileName: file.name,
                contentBase64,
                signatureBase64,
                needRecipientSignature: requestSignature,
              };
            }
            assertRequestScope(scope, store.getState().session);
            const result = await sendDiadocDocument(connection, request.current);
            if (result.pending) {
              setPending(true);
              setRetryDelay(Math.max(1, result.retryAfterSeconds ?? 5));
              return;
            }
            notify('Документ передан в Диадок.');
            onSent();
          } catch (reason) {
            setError(
              request.current ? errorMessage(reason) : 'Не удалось прочитать файл или подпись.',
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="diadoc-send-title">Новый документ</DialogTitle>
        <DialogContent>
          <fieldset
            disabled={reviewing}
            className="tax-form"
            style={{ display: reviewing ? 'none' : undefined }}
          >
            <p>
              {profile} · {mailbox.title || mailbox.boxId}
            </p>
            <TextField
              required
              autoFocus
              label="GUID ящика получателя"
              value={recipient}
              onChange={(event) => setRecipient(event.target.value)}
              error={!!recipient && !validRecipient}
              helperText={recipient && !validRecipient ? 'Введите GUID ящика Диадока.' : undefined}
            />
            <label className="tax-file">
              <strong>Файл неформализованного документа</strong>
              <input
                type="file"
                required
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
              <small>До 10 МиБ.</small>
            </label>
            {invalidFile && (
              <Alert severity="error">
                Выберите непустой файл до 10 МиБ с именем до 240 символов.
              </Alert>
            )}
            <label className="tax-file">
              <strong>Откреплённая подпись отправителя</strong>
              <input
                type="file"
                required
                onChange={(event) => setSignature(event.target.files?.[0] ?? null)}
              />
              <small>Готовая подпись CMS (PKCS#7) для выбранного файла, до 1 МиБ.</small>
            </label>
            {invalidSignature && (
              <Alert severity="error">Выберите непустую подпись до 1 МиБ.</Alert>
            )}
            <FormControlLabel
              control={
                <Checkbox
                  checked={requestSignature}
                  onChange={(event) => setRequestSignature(event.target.checked)}
                />
              }
              label="Запросить ответную подпись"
            />
          </fieldset>
          {reviewing && (
            <div className="tax-form">
              <div className="tax-detail">
                <dl>
                  <div>
                    <dt>Контур</dt>
                    <dd>{profile}</dd>
                  </div>
                  <div>
                    <dt>Ящик отправителя</dt>
                    <dd>{mailbox.title || mailbox.boxId}</dd>
                  </div>
                  <div>
                    <dt>Ящик получателя</dt>
                    <dd>{recipientBoxId}</dd>
                  </div>
                  <div>
                    <dt>Документ</dt>
                    <dd>{file?.name}</dd>
                  </div>
                  <div>
                    <dt>Файл подписи</dt>
                    <dd>{signature?.name}</dd>
                  </div>
                </dl>
              </div>
              {requestSignature && <p>У получателя будет запрошена ответная подпись.</p>}
              {pending ? (
                <Alert severity="info">
                  Диадок обрабатывает отправку.{' '}
                  {retryDelay > 0
                    ? `Повторная проверка будет доступна через ${retryDelay} сек.`
                    : 'Проверьте статус отправки.'}
                </Alert>
              ) : (
                connection.profile === 'Production' && (
                  <Alert severity="warning">
                    Документ будет отправлен получателю в рабочем контуре.
                  </Alert>
                )
              )}
              {error && <Alert severity="error">{error}</Alert>}
            </div>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>
            {pending ? 'Закрыть' : 'Отмена'}
          </Button>
          {reviewing && !pending && (
            <Button
              disabled={busy}
              onClick={() => {
                request.current = null;
                setError('');
                setReviewing(false);
              }}
            >
              Назад
            </Button>
          )}
          <Button type="submit" variant="contained" disabled={!ready || busy || retryDelay > 0}>
            {pending ? 'Проверить отправку' : reviewing ? 'Отправить в Диадок' : 'Продолжить'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
