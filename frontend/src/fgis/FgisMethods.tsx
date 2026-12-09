import { useFgisSession } from './FgisSession';
import { useExpiredToken } from './TokenStatus';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { LockOutlined, PlayArrowRounded } from '@mui/icons-material';
import { useWorkspace } from '../common';
import { isDesktop } from '../desktopRuntime';
import { formBody, initialValues, isRecord } from './registryData';
import {
  createdDraftId,
  declarationsUrl,
  failureMessage,
  methods,
  pretty,
  requestError,
  sendRequest,
  template,
  validId,
  type FgisResult,
  type Operation,
} from './declarations';

function Verb({ verb }: { verb: 'GET' | 'POST' }) {
  return <span className={`fgis-verb fgis-${verb}`}>{verb}</span>;
}

interface Props {
  token: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onLogin: () => void;
}

export function FgisMethods({ token, busy, setBusy, onLogin }: Props) {
  const { sessionCookie, credentialScope } = useFgisSession();
  const expired = useExpiredToken(token);
  const { firmId, canEdit } = useWorkspace();
  const [operation, setOperation] = useState<Operation>('list');
  const [id, setId] = useState('');
  const [bodies, setBodies] = useState<Partial<Record<Operation, string>>>({});
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<FgisResult>();
  const [failure, setFailure] = useState('');
  const pending = useRef<AbortController | null>(null);
  const response = useRef<HTMLDivElement>(null);
  const method = methods[operation];
  const needsId = method.path === '{id}';
  const write = operation === 'draft' || operation === 'edit';
  const path = needsId && validId(id) ? id : method.path;
  const body = bodies[operation] ?? template(operation, id);
  const validation = requestError(operation, id, body);
  const blocked = busy || !token || expired || !!validation || (write && !canEdit);

  function clearResponse() {
    setFailure('');
    setResult(undefined);
  }
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    clearResponse();
    setConfirm(false);
  }, [token]);
  // Only an explicit renewal for the same cabinet may retain unsent API edits.
  useEffect(() => {
    setId('');
    setBodies({});
  }, [credentialScope]);
  useEffect(() => {
    if (expired) setConfirm(false);
  }, [expired]);
  useEffect(() => {
    if (result || failure) response.current?.scrollIntoView({ block: 'nearest' });
  }, [result, failure]);

  async function execute() {
    if (blocked || pending.current) return;
    setConfirm(false);
    clearResponse();
    setBusy(true);
    const controller = new AbortController();
    pending.current = controller;
    try {
      const data = await sendRequest(
        firmId,
        token,
        operation,
        id,
        body,
        controller.signal,
        sessionCookie,
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(failureMessage(error));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="fgis-methods">
      <div role="group" aria-label="Методы деклараций" className="fgis-operations">
        {(Object.keys(methods) as Operation[]).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === operation}
            disabled={busy}
            onClick={() => {
              if (key !== operation) {
                clearResponse();
                setOperation(key);
              }
            }}
          >
            <Verb verb={methods[key].verb} />
            {methods[key].title}
          </button>
        ))}
      </div>
      <Paper variant="outlined" className="fgis-request">
        <Typography variant="h5" component="h2">
          {method.title}
        </Typography>
        <div className="fgis-endpoint">
          <Verb verb={method.verb} />
          <code>
            {declarationsUrl}/{path}
          </code>
        </div>
        <div className="fgis-auth-line">
          <LockOutlined fontSize="inherit" />
          <code>Authorization: Bearer {token ? '••••••••' : '<токен>'}</code>
          <Button size="small" onClick={onLogin} disabled={busy}>
            {token ? 'Сменить токен' : 'Указать токен'}
          </Button>
        </div>
        <p>{method.description}</p>
        <Typography variant="body2" color="text.secondary">
          {isDesktop
            ? 'Запрос уходит с этого компьютера прямо во ФГИС. Сервер проекта не получает токен.'
            : 'Запрос передаётся через сервер проекта.'}{' '}
          {operation === 'list' &&
            'Для получения списка используется POST с параметрами отбора в теле JSON.'}
        </Typography>
        {needsId && (
          <TextField
            label="ID декларации"
            value={id}
            disabled={busy}
            inputProps={{ inputMode: 'numeric' }}
            sx={{ maxWidth: 300 }}
            onChange={(e) => {
              clearResponse();
              setId(e.target.value.trim());
            }}
          />
        )}
        {operation !== 'read' && (
          <div className="fgis-editor">
            <div className="fgis-row">
              <label htmlFor="fgis-body">Тело запроса</label>
              <Button
                size="small"
                disabled={busy || bodies[operation] === undefined}
                onClick={() => {
                  clearResponse();
                  setBodies({ ...bodies, [operation]: undefined });
                }}
              >
                Вернуть шаблон
              </Button>
            </div>
            <textarea
              id="fgis-body"
              spellCheck={false}
              rows={10}
              value={body}
              disabled={busy}
              onChange={(e) => {
                clearResponse();
                setBodies({ ...bodies, [operation]: e.target.value });
              }}
            />
          </div>
        )}
        {validation && (!needsId || id) && <Alert severity="error">{validation}</Alert>}
        <details key={operation} className="fgis-example">
          <summary>Формат ответа</summary>
          <p>{method.response}</p>
          {method.sample && <pre>{pretty(method.sample)}</pre>}
        </details>
        <div className="fgis-actions">
          <Button
            variant="contained"
            startIcon={<PlayArrowRounded />}
            disabled={blocked}
            onClick={() => (write ? setConfirm(true) : void execute())}
          >
            {busy ? 'Выполняем запрос…' : 'Выполнить запрос'}
          </Button>
          {write && !canEdit ? (
            <span>У вас есть доступ только к чтению.</span>
          ) : (
            !token && <span>Нажмите «Указать токен», чтобы подключить СРД.</span>
          )}
        </div>
        <div ref={response} aria-live="polite">
          {failure && <Alert severity="error">{failure}</Alert>}
          {result && (
            <div className="fgis-result">
              <div className="fgis-row">
                <Typography variant="h6" component="h3">
                  Ответ ФГИС
                </Typography>
                <strong>HTTP {result.status}</strong>
              </div>
              {result.data != null ? (
                <pre>{pretty(result.data)}</pre>
              ) : (
                <p>Ответ получен без тела.</p>
              )}
              {operation === 'draft' && createdDraftId(result.data) && (
                <Button
                  onClick={() => {
                    setId(createdDraftId(result.data));
                    setOperation('read');
                    clearResponse();
                  }}
                >
                  Подставить ID в запрос карточки
                </Button>
              )}
              {operation === 'read' &&
                canEdit &&
                isRecord(result.data) &&
                result.data.idDeclaration === Number(id) &&
                result.data.block !== true && (
                  <Button
                    onClick={() => {
                      if (!isRecord(result.data)) return;
                      const edit = pretty(formBody(result.data, initialValues(result.data)));
                      setBodies({ ...bodies, edit });
                      setOperation('edit');
                      clearResponse();
                    }}
                  >
                    Заполнить запрос редактирования из карточки
                  </Button>
                )}
            </div>
          )}
        </div>
      </Paper>
      <Dialog open={confirm} onClose={() => setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {operation === 'draft' ? 'Создать черновик во ФГИС?' : `Изменить декларацию № ${id}?`}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            Запрос будет отправлен в рабочий кабинет Росаккредитации. Проверьте, что вы заменили
            данные шаблона и указали все необходимые реквизиты.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)}>Отмена</Button>
          <Button variant="contained" disabled={blocked} onClick={execute}>
            Отправить
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
