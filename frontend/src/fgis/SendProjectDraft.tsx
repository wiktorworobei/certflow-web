import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFormContext } from 'react-hook-form';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { SendOutlined, FactCheckOutlined } from '@mui/icons-material';
import { useWorkspace } from '../common';
import { isDesktop } from '../desktopRuntime';
import { fgisApi } from '../fgisApi';
import { fgisCabinetCardUrl } from '../fgisTransfer';
import { api, store } from '../store';
import { pendingDraft, receiptKeyFor } from './ClaimReview';
import { errorMessage, type Declaration, type SaveDeclaration } from '../types';
import {
  createdDraftId,
  DesktopRequestError,
  failureMessage,
  parseToken,
  pretty,
  sendRequest,
  validId,
} from './declarations';
import { importDraft, type ImportedDraft } from './importDraft';
import { SessionCookieField, useFgisSession } from './FgisSession';
import { validSessionCookie } from './sessionCookie';
import { checkDraftExtension, createExtensionDraft } from './extensionDraft';
import { SaveDraftJson } from './SaveDraftJson';
import { projectDraftBody, projectDraftOmissions, projectDraftValues } from './projectDraft';
import { apiField, fieldError, fields, groups, type Values } from './registryData';
import './send-project-draft.css';

type Props = {
  autoOpen?: boolean;
  document: Declaration;
  disabled: boolean;
  onReview: (open: boolean) => void;
  onLinked: (linked: Declaration) => void;
};

const staleMessage =
  'Декларация изменилась. Закройте окно и проверьте новую версию перед отправкой.';
const codeFields = fields.filter((field) => ['id', 'ids', 'country'].includes(field.kind ?? ''));
const checkLink = (id: string) => '/certification/fgis?draftId=' + id;
const statusAllowsDraft = (document: Declaration) =>
  ['Draft', 'InReview', 'Ready'].includes(document.status) &&
  !document.fgisClaim &&
  document.fgisStage !== 'Sent' &&
  !document.workspace?.fgisDraft?.documentId;

function ReviewDraft({
  source,
  values,
  preview,
  contractError,
  update,
  busy,
}: {
  source: Declaration;
  values: Values;
  preview: string;
  contractError: string;
  update: (values: Values) => void;
  busy: boolean;
}) {
  const omitted = projectDraftOmissions(source);
  const missing = codeFields.filter((field) => !values[field.name]).length;
  const errors = fields.filter((field) => fieldError(field, values[field.name]));
  const hints: Record<string, string> = {
    idDeclType: source.kind,
    idDeclScheme: source.scheme,
    idObjectDeclType: { Serial: 'Серийный выпуск', Batch: 'Партия', Single: 'Единичное изделие' }[
      source.product.productionType
    ],
    idTechnicalReglaments: source.regulations.join(', '),
    idGroups: source.workspace?.productGroups?.map((group) => group.name).join(', ') ?? '',
    'applicant.country': source.applicant.country,
    'manufacturer.country': source.manufacturer.country,
  };
  return (
    <>
      <dl className="project-draft-summary">
        <div>
          <dt>Заявитель</dt>
          <dd>{source.applicant.name || 'Не указан'}</dd>
        </div>
        <div>
          <dt>Изготовитель</dt>
          <dd>{source.manufacturer.name || 'Не указан'}</dd>
        </div>
        <div>
          <dt>Наименование продукции</dt>
          <dd>{source.product.name || 'Не указано'}</dd>
        </div>
      </dl>
      <details className="project-draft-details">
        <summary>Коды справочников ФГИС{missing > 0 && ' · без кода ' + missing}</summary>
        <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
          Уточните коды для этой отправки. Если код неизвестен, поле останется пустым. Несколько ID
          разделите запятыми.
        </Typography>
        <div className="project-draft-codes">
          {codeFields.map((field) => {
            const error = fieldError(field, values[field.name]);
            const label =
              field.kind === 'country'
                ? field.label +
                  (field.name.startsWith('applicant.') ? ' заявителя' : ' изготовителя')
                : field.label;
            return (
              <TextField
                key={field.name}
                disabled={busy}
                label={label}
                value={values[field.name]}
                inputProps={{ inputMode: field.kind === 'ids' ? 'text' : 'numeric' }}
                onChange={(event) => update({ ...values, [field.name]: event.target.value })}
                error={!!error}
                helperText={error || hints[field.name] || apiField(field)}
              />
            );
          })}
        </div>
      </details>
      <details className="project-draft-details">
        <summary>Поля из декларации и их названия во ФГИС</summary>
        {groups.map((group) => {
          const present = group.fields.filter((field) => !!values[field.name]);
          return (
            present.length > 0 && (
              <div key={group.title}>
                <Typography variant="subtitle2" sx={{ mt: 1.5 }}>
                  {group.title}
                </Typography>
                <dl className="project-draft-summary">
                  {present.map((field) => (
                    <div key={field.name}>
                      <dt>
                        {field.label}
                        <small>{apiField(field)}</small>
                      </dt>
                      <dd>{values[field.name]}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )
          );
        })}
      </details>
      {omitted.length > 0 && (
        <Alert severity="warning" role="note">
          Проверьте в кабинете перед подписанием. В запрос не попадут следующие данные
          <ul>
            {omitted.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </Alert>
      )}
      {errors.length > 0 ? (
        <Alert severity="error">
          {errors.map((field) => (
            <div key={field.name}>
              {field.label} — {fieldError(field, values[field.name])}
            </div>
          ))}
        </Alert>
      ) : contractError ? (
        <Alert severity="error">{contractError}</Alert>
      ) : (
        <details className="project-draft-details">
          <summary>Тело запроса POST /draft</summary>
          <pre>{preview}</pre>
        </details>
      )}
    </>
  );
}

export function SendProjectDraft({
  autoOpen = false,
  document,
  disabled,
  onReview,
  onLinked,
}: Props) {
  const { canEdit, firmId } = useWorkspace();
  const { token, sessionCookie, setCredentials } = useFgisSession();
  const form = useFormContext<SaveDeclaration>() as ReturnType<
    typeof useFormContext<SaveDeclaration>
  > | null;
  const watch = form?.watch;
  const isDirty = !!form?.formState.isDirty;
  const [markStage] = api.useSetFgisStageMutation();
  const [claim] = fgisApi.useClaimFgisDraftMutation();
  const receiptKey = receiptKeyFor(firmId, document.id);
  const pendingReceipt = () =>
    document.workspace?.fgisDraft?.documentId ? '' : (pendingDraft(receiptKey)?.id ?? '');
  const attempt = useRef<{ attemptId: string; revision: number } | null>(null);
  const refresh = () => store.dispatch(api.util.invalidateTags(['Declarations']));
  const [read] = api.useLazyDeclarationQuery();
  const [record] = fgisApi.useRecordFgisDraftMutation();
  const [source, setSource] = useState<Declaration>();
  const [edited, setEdited] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [input, setInput] = useState('');
  const [cookie, setCookie] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentId, setSentId] = useState(pendingReceipt);
  const [unlinked, setUnlinked] = useState(!!sentId);
  const [uncertain, setUncertain] = useState<'missing-id' | 'unknown'>();
  const [choice, setChoice] = useState<'extension' | 'server'>();
  const [connected, setConnected] = useState<boolean>();
  const [probe, setProbe] = useState(0);
  const [imported, setImported] = useState<ImportedDraft>();
  const [importError, setImportError] = useState('');
  const [confirmedFile, setConfirmedFile] = useState(false);
  const extension = !isDesktop && (choice ? choice === 'extension' : !!connected);
  const [waiting, setWaiting] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    if (isDesktop || !source || sentId || uncertain) return;
    const controller = new AbortController();
    void checkDraftExtension(controller.signal).then((available) => {
      if (!controller.signal.aborted) setConnected(available);
    });
    return () => controller.abort();
  }, [source, probe, sentId, uncertain]);
  useEffect(() => {
    if (!source || !watch) return;
    const subscription = watch(() => setEdited(true));
    return () => subscription.unsubscribe();
  }, [source, watch]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);
  const linkedId = document.workspace?.fgisDraft?.documentId;
  const knownId = sentId || linkedId;
  const changed = edited || (!!source && source.revision !== document.revision);
  const current = useRef({ changed, canEdit, disabled, document, firmId });
  current.current = { changed, canEdit, disabled, document, firmId };
  let preview = '';
  let contractError = '';
  if (source && !imported) {
    try {
      preview = pretty(projectDraftBody(source, values));
    } catch (reason) {
      contractError = errorMessage(reason);
    }
  }
  const invalid = !!contractError;
  const bearer = parseToken(input);
  const blocked =
    busy ||
    disabled ||
    changed ||
    (!isDesktop && !choice && connected === undefined) ||
    !!importError ||
    (imported ? !confirmedFile : invalid) ||
    (extension ? !connected : !bearer || !validSessionCookie(cookie)) ||
    !canEdit ||
    !statusAllowsDraft(document) ||
    !source ||
    !!sentId ||
    !!uncertain;

  function returnToForm() {
    setImported(undefined);
    setImportError('');
    setConfirmedFile(false);
    setError('');
  }

  async function loadJson(file: File) {
    if (!source || busy || inFlight.current || !isDesktop) return;
    returnToForm();
    setBusy(true);
    try {
      setImported(await importDraft(file, source));
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : 'Не удалось открыть JSON.');
    } finally {
      setBusy(false);
    }
  }

  function prepare() {
    if (inFlight.current || disabled || !canEdit) return;
    const snapshot = form ? { ...document, ...structuredClone(form.getValues()) } : document;
    setEdited(false);
    setConnected(undefined);
    setChoice(undefined);
    setValues(projectDraftValues(snapshot));
    setSource(snapshot);
    onReview(true);
    setInput(token);
    setCookie(sessionCookie);
    if (!unlinked) setError('');
  }

  const opened = useRef(false);
  useEffect(() => {
    if (autoOpen && !opened.current) {
      opened.current = true;
      prepare();
    }
  }, [autoOpen]);

  async function recordError(snapshot: Declaration) {
    if (!attempt.current) return;
    try {
      const updated = await markStage({
        firmId,
        id: snapshot.id,
        ...attempt.current,
        fgisStage: 'Error',
      }).unwrap();
      if (mounted.current) {
        attempt.current = null;
        onLinked(updated);
        setSource(updated);
        setEdited(false);
      }
    } catch {
      if (mounted.current)
        setError(
          (message) =>
            message +
            ' Не удалось записать статус ошибки в проекте. Обновите список и проверьте ФГИС.',
        );
    }
  }

  async function linkDraft(snapshot: Declaration, id: string) {
    try {
      const linked = await record({
        firmId,
        id: snapshot.id,
        revision: attempt.current?.revision ?? snapshot.revision,
        attemptId: attempt.current?.attemptId ?? pendingDraft(receiptKey)?.attemptId,
        documentId: id,
        assignedNumber: '',
      }).unwrap();
      try {
        localStorage.removeItem(receiptKey);
      } catch {
        /* The server holds the receipt. */
      }
      if (mounted.current) {
        onLinked(linked);
        setUnlinked(false);
        setError('');
      }
    } catch (reason) {
      refresh();
      if (mounted.current) {
        setUnlinked(true);
        setError('Черновик создан, но его ID не сохранился в проекте. ' + errorMessage(reason));
      }
    }
  }

  async function submit(retryLink = false) {
    if (inFlight.current || !source || !canEdit || (retryLink ? !unlinked || !sentId : blocked))
      return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    pending.current = controller;
    let sending: 'extension' | 'server' | undefined;
    let reserved = false;
    async function reserve() {
      if (!source || controller.signal.aborted) throw new Error(staleMessage);
      const attemptId = crypto.randomUUID();
      const result = await claim({
        firmId,
        id: source.id,
        revision: source.revision,
        attemptId,
      }).unwrap();
      if (!Number.isSafeInteger(result?.revision) || result.revision <= source.revision)
        throw new Error('Сервер не подтвердил разрешение на отправку. Обновите карточку.');
      attempt.current = { attemptId, revision: result.revision };
      const state = current.current;
      if (
        controller.signal.aborted ||
        !mounted.current ||
        state.firmId !== firmId ||
        !state.canEdit ||
        state.changed ||
        state.disabled
      ) {
        if (state.firmId === firmId) await recordError(source);
        throw new Error(staleMessage);
      }
      reserved = true;
    }
    const stillCurrent = (fresh: Declaration) =>
      fresh.id === source.id && fresh.revision === source.revision && statusAllowsDraft(fresh);
    try {
      const fresh = await read({ firmId, id: source.id }, false).unwrap();
      if (controller.signal.aborted) return;
      if (!retryLink && pendingReceipt()) {
        setError('Созданный черновик ожидает привязки. Откройте окно заново.');
        return;
      }
      if (retryLink && fresh.workspace?.fgisDraft?.documentId === sentId) {
        try {
          localStorage.removeItem(receiptKey);
        } catch {
          /* Already linked. */
        }
        onLinked(fresh);
        setUnlinked(false);
        return;
      }
      if (retryLink) {
        const expected =
          attempt.current?.revision ?? pendingDraft(receiptKey)?.revision ?? source.revision;
        if (
          fresh.id !== source.id ||
          fresh.revision !== expected ||
          fresh.workspace?.fgisDraft?.documentId
        )
          return setError(staleMessage);
        await linkDraft(fresh, sentId);
        return;
      }
      if (fresh.fgisClaim) {
        setError('Отправка этой декларации уже начата. Проверьте результат в карточке проекта.');
        return;
      }
      if (!stillCurrent(fresh)) {
        setError(staleMessage);
        return;
      }
      const body = imported?.body ?? preview;
      if (!body) throw new Error(contractError || 'Проверьте JSON черновика ФГИС.');
      let id: string;
      if (extension) {
        sending = 'extension';
        setChoice('extension');
        if (!(await checkDraftExtension(controller.signal))) {
          if (!controller.signal.aborted) {
            setConnected(false);
            setError('Расширение не ответило. Подключите эту вкладку заново.');
          }
          return;
        }
        if (controller.signal.aborted) return;
        setWaiting(true);
        const result = await createExtensionDraft(
          {
            body,
            declarationId: source.id,
            revision: source.revision,
            reference: source.reference,
          },
          async () => {
            const latest = await read({ firmId, id: source.id }, false).unwrap();
            const state = current.current;
            if (
              state.changed ||
              !state.canEdit ||
              state.disabled ||
              state.firmId !== firmId ||
              !stillCurrent(state.document) ||
              !stillCurrent(latest)
            )
              throw new Error(staleMessage);
            setWaiting(false);
            await reserve();
          },
          controller.signal,
        );
        if (!mounted.current || result.outcome === 'cancelled') return;
        if (result.outcome === 'rejected' && result.status !== 408) {
          setError(
            `ФГИС отклонила запрос (HTTP ${result.status}). Проверьте сообщение в окне расширения.`,
          );
          await recordError(fresh);
          return;
        }
        if (result.outcome !== 'created') {
          setUncertain(result.outcome === 'missing-id' ? 'missing-id' : 'unknown');
          refresh();
          return;
        }
        id = result.id;
      } else {
        await reserve();
        sending = 'server';
        if (isDesktop) setCredentials(bearer, cookie);
        const { data } = await sendRequest(
          firmId,
          bearer,
          'draft',
          '',
          body,
          controller.signal,
          cookie,
        );
        if (controller.signal.aborted) return;
        if (!isDesktop) setCredentials(bearer, '');
        id = createdDraftId(data);
      }
      setInput('');
      setCookie('');
      if (!validId(id)) {
        setUncertain('missing-id');
        refresh();
        return;
      }
      // Keep the receipt and attempt together so a retry cannot create another draft.
      try {
        localStorage.setItem(receiptKey, JSON.stringify({ id, ...attempt.current }));
      } catch {
        /* The dialog still allows retry. */
      }
      setSentId(id);
      await linkDraft(source, id);
    } catch (reason) {
      if (!controller.signal.aborted) {
        const message =
          reason instanceof Error
            ? reason.message
            : sending === 'server'
              ? failureMessage(reason)
              : errorMessage(reason);
        setError(message);
      }
      if (reserved) {
        const upstream = (reason as { data?: { upstreamStatus?: number } })?.data?.upstreamStatus;
        const rejected =
          reason instanceof DesktopRequestError
            ? !reason.uncertain
            : !!upstream && upstream >= 400 && upstream < 500 && upstream !== 408;
        if (rejected) await recordError(source);
        else {
          if (mounted.current) setUncertain('unknown');
          refresh();
        }
      }
    } finally {
      pending.current = null;
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        setWaiting(false);
      }
    }
  }

  function close() {
    if (busy) return;
    if (!unlinked) returnToForm();
    if (uncertain || unlinked || document.fgisClaim) refresh();
    onReview(false);
    setInput('');
    setCookie('');
    setSource(undefined);
    setValues({});
  }

  if (!canEdit && !linkedId) return null;
  const finished = !!sentId || !!uncertain;
  return (
    <>
      {!autoOpen &&
        (knownId && !unlinked ? (
          <Button
            component={Link}
            to={checkLink(knownId)}
            disabled={isDirty || disabled}
            variant="outlined"
            startIcon={<FactCheckOutlined />}
          >
            Проверить во ФГИС
          </Button>
        ) : (
          (statusAllowsDraft(document) || unlinked) && (
            <Button
              disabled={disabled || busy}
              onClick={prepare}
              variant="contained"
              startIcon={<SendOutlined />}
            >
              {unlinked
                ? 'Связать черновик ' + sentId
                : uncertain
                  ? 'Проверить отправку во ФГИС'
                  : 'Отправить черновик во ФГИС'}
            </Button>
          )
        ))}
      {source && (
        <Dialog open onClose={close} maxWidth="md" fullWidth aria-labelledby="project-draft-title">
          <DialogTitle id="project-draft-title">Отправка черновика во ФГИС</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Typography variant="subtitle2">
                {source.reference} · {source.title}
              </Typography>
              {!finished && document.fgisClaim && (
                <Alert severity="warning">
                  Отправка уже начата. Откройте карточку проекта, чтобы проверить результат.
                </Alert>
              )}
              {!finished && source.fgisStage === 'Error' && (
                <Alert severity="warning">
                  После прошлой ошибки проверьте список ФГИС, чтобы не отправить декларацию дважды.
                </Alert>
              )}
              {finished ? (
                <>
                  {sentId ? (
                    <Alert severity="success">Создан черновик ФГИС · ID {sentId}</Alert>
                  ) : (
                    <Alert severity="warning">
                      {uncertain === 'unknown'
                        ? 'Не удалось узнать результат отправки. Черновик мог быть создан.'
                        : 'ФГИС приняла запрос без ID.'}{' '}
                      Повторная отправка заблокирована. Проверьте реестр ФГИС и откройте карточку в
                      проекте для сверки.
                    </Alert>
                  )}
                  {isDirty && (
                    <Alert severity="info">
                      Закройте окно и сохраните правки в проекте, чтобы перейти в реестр ФГИС.
                    </Alert>
                  )}
                  {sentId && (
                    <Typography>
                      {unlinked && <>Повторите только привязку ID к проекту. </>}Сверьте сведения в
                      реестре и перейдите в кабинет ФГИС для подписания. Черновик ещё не подписан и
                      не зарегистрирован.
                    </Typography>
                  )}
                  <Button
                    component="a"
                    href={fgisCabinetCardUrl(sentId) ?? 'https://srd.fsa.gov.ru/srd'}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="outlined"
                  >
                    Открыть кабинет ФГИС
                  </Button>
                </>
              ) : (
                <>
                  {imported || importError ? (
                    <Stack spacing={1}>
                      {importError && <Alert severity="error">{importError}</Alert>}
                      {imported && (
                        <>
                          <Alert severity="info">
                            Источник — файл «{imported.name}». Во ФГИС уйдёт только JSON из файла.
                            Данные формы останутся без изменений.
                          </Alert>
                          <dl className="project-draft-summary">
                            <div>
                              <dt>Заявитель</dt>
                              <dd>{imported.applicant || 'Не указан'}</dd>
                            </div>
                            <div>
                              <dt>ИНН заявителя</dt>
                              <dd>{imported.inn || 'Не указан'}</dd>
                            </div>
                            <div>
                              <dt>Изготовитель</dt>
                              <dd>{imported.manufacturer || 'Не указан'}</dd>
                            </div>
                            <div>
                              <dt>Продукция</dt>
                              <dd>{imported.product || 'Не указана'}</dd>
                            </div>
                          </dl>
                          {imported.differences.length > 0 && (
                            <Alert severity="warning">
                              Сведения из файла отличаются от формы. Проверьте следующие поля —{' '}
                              {imported.differences.join(', ')}.
                            </Alert>
                          )}
                          <details className="project-draft-details">
                            <summary>Тело запроса из файла</summary>
                            <pre>{imported.body}</pre>
                          </details>
                          <FormControlLabel
                            control={
                              <Checkbox
                                disabled={busy}
                                checked={confirmedFile}
                                onChange={(e) => setConfirmedFile(e.target.checked)}
                              />
                            }
                            label={`Подтверждаю отправку файла и привязку ID ФГИС к декларации ${source.reference}`}
                          />
                        </>
                      )}
                      <Button disabled={busy} onClick={returnToForm}>
                        Вернуться к форме
                      </Button>
                    </Stack>
                  ) : (
                    <>
                      <Typography variant="body2" color="text.secondary">
                        Проверьте данные из формы. Можно отправить неполный черновик и дополнить его
                        во ФГИС перед подписанием.
                      </Typography>
                      {isDirty && (
                        <Alert severity="info">
                          В черновик войдут несохранённые правки. Сохраните их в проекте отдельно.
                        </Alert>
                      )}
                      <ReviewDraft
                        source={source}
                        values={values}
                        preview={preview}
                        contractError={contractError}
                        update={setValues}
                        busy={busy}
                      />
                    </>
                  )}
                  {!isDesktop && (
                    <ToggleButtonGroup
                      fullWidth
                      exclusive
                      color="primary"
                      disabled={busy}
                      aria-label="Способ отправки"
                      value={extension ? 'extension' : 'server'}
                      onChange={(_, value) => {
                        if (value) {
                          setChoice(value);
                          setError('');
                        }
                      }}
                    >
                      <ToggleButton value="extension">Через расширение</ToggleButton>
                      <ToggleButton value="server">Через сервер</ToggleButton>
                    </ToggleButtonGroup>
                  )}
                  {extension ? (
                    <Stack spacing={1}>
                      <Typography variant="body2">
                        Запрос уйдёт с этого компьютера напрямую во ФГИС. Введите токен и
                        подтвердите создание черновика в отдельном окне расширения. В проект
                        вернётся только ID.
                      </Typography>
                      {connected ? (
                        <Alert severity="info" role="status">
                          {waiting
                            ? 'Ожидаем подтверждения в окне расширения. Оставьте эту вкладку открытой.'
                            : busy
                              ? 'Ожидаем результат отправки.'
                              : 'Расширение ЗNAK подключено.'}
                        </Alert>
                      ) : (
                        <>
                          <Typography variant="body2">
                            Распакуйте ZIP и загрузите папку через «Загрузить распакованное
                            расширение» в режиме разработчика браузера. На этой странице нажмите
                            значок «ЗNAK → ФГИС» и выберите «Подключить эту вкладку ЗNAK». Если
                            расширение уже установлено, обновите его и заново подключите вкладку.
                          </Typography>
                          <Stack direction="row" flexWrap="wrap" gap={1}>
                            <Button
                              component="a"
                              href={`${import.meta.env.BASE_URL}fgis-extension.zip?v=1.2.2`}
                              download
                            >
                              Скачать расширение
                            </Button>
                            <Button
                              variant="outlined"
                              disabled={connected === undefined}
                              onClick={() => {
                                setError('');
                                setConnected(undefined);
                                setProbe((n) => n + 1);
                              }}
                            >
                              {connected === undefined
                                ? 'Проверяем подключение…'
                                : 'Проверить подключение'}
                            </Button>
                          </Stack>
                        </>
                      )}
                    </Stack>
                  ) : (
                    <>
                      <TextField
                        label="Bearer-токен"
                        type="password"
                        autoComplete="off"
                        value={input}
                        disabled={busy}
                        onChange={(event) => {
                          setChoice('server');
                          if (bearer && bearer !== parseToken(event.target.value)) setCookie('');
                          setInput(event.target.value);
                        }}
                        inputProps={{ spellCheck: false, autoCapitalize: 'none' }}
                        error={!!input.trim() && !bearer}
                        helperText={
                          isDesktop
                            ? 'Токен передаётся с этого компьютера напрямую во ФГИС. Проект получит только ID черновика.'
                            : 'Токен передаётся через сервер проекта в ФГИС. В браузере он хранится только в памяти вкладки.'
                        }
                      />
                      {isDesktop && (
                        <SessionCookieField value={cookie} onChange={setCookie} disabled={busy} />
                      )}
                    </>
                  )}
                </>
              )}
              {(error || (!finished && changed)) && (
                <Alert severity="error">{error || staleMessage}</Alert>
              )}
            </Stack>
          </DialogContent>
          <DialogActions disableSpacing sx={{ flexWrap: 'wrap', gap: 1 }}>
            <Button
              onClick={() => (waiting ? pending.current?.abort() : close())}
              disabled={busy && !waiting}
            >
              {finished ? 'Закрыть' : 'Отмена'}
            </Button>
            {unlinked && (
              <Button onClick={() => void submit(true)} disabled={busy}>
                Повторить привязку
              </Button>
            )}
            {!finished && isDesktop && (
              <Button component="label" variant="outlined" disabled={busy || changed}>
                Загрузить JSON
                <input
                  type="file"
                  hidden
                  accept=".json,application/json"
                  disabled={busy || changed}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void loadJson(file);
                  }}
                />
              </Button>
            )}
            {!finished && !imported && !importError && (
              <SaveDraftJson
                getSource={() => source}
                reference={source.reference}
                values={values}
                disabled={invalid || changed || busy}
              />
            )}
            {finished ? (
              <Button
                variant="contained"
                component={Link}
                disabled={busy || isDirty}
                to={sentId ? checkLink(sentId) : '/certification/fgis'}
              >
                Проверить во ФГИС
              </Button>
            ) : (
              <Button variant="contained" disabled={blocked} onClick={() => void submit()}>
                {waiting
                  ? 'Ждём подтверждения…'
                  : busy
                    ? 'Отправляем…'
                    : extension
                      ? 'Продолжить в расширении'
                      : 'Отправить черновик'}
              </Button>
            )}
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
