import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFormContext } from 'react-hook-form';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { SendOutlined, FactCheckOutlined } from '@mui/icons-material';
import { useWorkspace } from '../common';
import { fgisApi } from '../fgisApi';
import { api } from '../store';
import { errorMessage, type Declaration, type SaveDeclaration } from '../types';
import { failureMessage, parseToken, pretty, sendRequest, validId } from './declarations';
import { useFgisSession } from './FgisSession';
import { SaveDraftJson } from './SaveDraftJson';
import { projectDraftBody, projectDraftOmissions, projectDraftValues } from './projectDraft';
import { apiField, fieldError, fields, groups, isRecord, type Values } from './registryData';
import './send-project-draft.css';

type Props = {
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
  !document.workspace?.fgisDraft?.documentId;

function ReviewDraft({
  source,
  values,
  update,
}: {
  source: Declaration;
  values: Values;
  update: (values: Values) => void;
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
      ) : (
        <details className="project-draft-details">
          <summary>Тело запроса POST /draft</summary>
          <pre>{pretty(projectDraftBody(source, values))}</pre>
        </details>
      )}
    </>
  );
}

export function SendProjectDraft({ document, disabled, onReview, onLinked }: Props) {
  const { canEdit, firmId } = useWorkspace();
  const { token, setToken } = useFgisSession();
  const {
    getValues,
    watch,
    formState: { isDirty },
  } = useFormContext<SaveDeclaration>();
  const [read] = api.useLazyDeclarationQuery();
  const [record] = fgisApi.useRecordFgisDraftMutation();
  const [source, setSource] = useState<Declaration>();
  const [edited, setEdited] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentId, setSentId] = useState('');
  const [unlinked, setUnlinked] = useState(false);
  const [acceptedWithoutId, setAcceptedWithoutId] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    if (!source) return;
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
  const invalid = fields.some((field) => fieldError(field, values[field.name] ?? ''));
  const bearer = parseToken(input);
  const blocked =
    busy ||
    disabled ||
    changed ||
    !bearer ||
    !canEdit ||
    !statusAllowsDraft(document) ||
    !source ||
    !!sentId ||
    acceptedWithoutId ||
    invalid;

  function prepare() {
    if (inFlight.current || disabled || !canEdit) return;
    const snapshot = { ...document, ...structuredClone(getValues()) };
    setEdited(false);
    setValues(projectDraftValues(snapshot));
    setSource(snapshot);
    onReview(true);
    setInput(token);
    if (!unlinked) setError('');
  }

  async function linkDraft(snapshot: Declaration, id: string) {
    try {
      const linked = await record({
        firmId,
        id: snapshot.id,
        revision: snapshot.revision,
        documentId: id,
        assignedNumber: '',
      }).unwrap();
      if (mounted.current) {
        onLinked(linked);
        setUnlinked(false);
        setError('');
      }
    } catch (reason) {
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
    let sending = false;
    try {
      const fresh = await read({ firmId, id: source.id }, false).unwrap();
      if (controller.signal.aborted) return;
      if (retryLink && fresh.workspace?.fgisDraft?.documentId === sentId) {
        onLinked(fresh);
        setUnlinked(false);
        return;
      }
      if (
        fresh.revision !== source.revision ||
        !statusAllowsDraft(fresh) ||
        fresh.id !== source.id
      ) {
        setError(staleMessage);
        return;
      }
      if (retryLink) {
        await linkDraft(fresh, sentId);
        return;
      }
      const body = JSON.stringify(projectDraftBody(source, values));
      sending = true;
      const { data } = await sendRequest(firmId, bearer, 'draft', '', body, controller.signal);
      if (controller.signal.aborted) return;
      setToken(bearer);
      setInput('');
      const id = isRecord(data) ? String(data.id ?? '') : '';
      if (!validId(id)) {
        setAcceptedWithoutId(true);
        return;
      }
      setSentId(id);
      await linkDraft(source, id);
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(sending ? failureMessage(reason) : errorMessage(reason));
    } finally {
      pending.current = null;
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    onReview(false);
    setInput('');
    setSource(undefined);
    setValues({});
  }

  if (!canEdit && !linkedId) return null;
  const success = !!sentId || acceptedWithoutId;
  return (
    <>
      {knownId && !unlinked ? (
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
              : acceptedWithoutId
                ? 'Проверить отправку во ФГИС'
                : 'Отправить черновик во ФГИС'}
          </Button>
        )
      )}
      {source && (
        <Dialog open onClose={close} maxWidth="md" fullWidth aria-labelledby="project-draft-title">
          <DialogTitle id="project-draft-title">Отправка черновика во ФГИС</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Typography variant="subtitle2">
                {source.reference} · {source.title}
              </Typography>
              {success ? (
                <>
                  {sentId ? (
                    <Alert severity="success">Создан черновик ФГИС · ID {sentId}</Alert>
                  ) : (
                    <Alert severity="warning">
                      ФГИС приняла запрос без ID. Проверьте список деклараций перед повторной
                      отправкой.
                    </Alert>
                  )}
                  {isDirty && (
                    <Alert severity="info">
                      Закройте окно и сохраните правки в проекте, чтобы перейти в реестр ФГИС.
                    </Alert>
                  )}
                  <Typography>
                    Сверьте сведения в реестре и перейдите в кабинет ФГИС для подписания. Черновик
                    ещё не подписан и не зарегистрирован.
                  </Typography>
                </>
              ) : (
                <>
                  <Typography variant="body2" color="text.secondary">
                    Проверьте данные из формы. Можно отправить неполный черновик и дополнить его во
                    ФГИС перед подписанием.
                  </Typography>
                  {isDirty && (
                    <Alert severity="info">
                      В черновик войдут несохранённые правки. Сохраните их в проекте отдельно.
                    </Alert>
                  )}
                  <ReviewDraft source={source} values={values} update={setValues} />
                  <TextField
                    label="Bearer-токен"
                    type="password"
                    autoComplete="off"
                    value={input}
                    disabled={busy}
                    onChange={(event) => setInput(event.target.value)}
                    inputProps={{ spellCheck: false, autoCapitalize: 'none' }}
                    error={!!input.trim() && !bearer}
                    helperText="Токен передаётся через сервер проекта в ФГИС. В браузере он хранится только в памяти вкладки."
                  />
                </>
              )}
              {(error || (!success && changed)) && (
                <Alert severity="error">{error || staleMessage}</Alert>
              )}
            </Stack>
          </DialogContent>
          <DialogActions disableSpacing sx={{ flexWrap: 'wrap', gap: 1 }}>
            <Button onClick={close} disabled={busy}>
              {success ? 'Закрыть' : 'Отмена'}
            </Button>
            {unlinked && (
              <Button onClick={() => void submit(true)} disabled={busy}>
                Повторить привязку
              </Button>
            )}
            {!success && (
              <SaveDraftJson
                getSource={() => source}
                reference={source.reference}
                values={values}
                disabled={invalid || changed || busy}
              />
            )}
            {success ? (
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
                {busy ? 'Отправляем…' : 'Отправить черновик'}
              </Button>
            )}
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
