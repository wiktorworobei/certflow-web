import { useFgisSession } from './FgisSession';
import { TokenStatus, useExpiredToken } from './TokenStatus';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  FormControlLabel,
  Switch,
  Tab,
  Tabs,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { EditOutlined, OpenInNewRounded } from '@mui/icons-material';
import { useWorkspace } from '../common';
import { DeclarationView } from './DeclarationView';
import { fgisCabinetCardUrl } from '../fgisTransfer';
import { failureMessage, pretty, sendRequest } from './declarations';
import {
  type Card,
  apiField,
  fieldError,
  fields,
  formBody,
  groups,
  initialValues,
  isRecord,
} from './registryData';

interface Props {
  card: Card;
  row?: Card;
  token: string;
  onClose: () => void;
  onSaved: () => void;
}

const [main, applicant, manufacturer, product, tests, declaration] = groups;
const documents = { title: 'Документы', fields: [] };
const scans = { title: 'Скан-копии документов', fields: [] };
const editSteps = [main, applicant, manufacturer, product, tests, documents, scans, declaration];
type Section = (typeof groups)[number];
const related = new Map<Section, [string, string]>([
  [applicant, ['Филиалы заявителя', 'applicantFilials']],
  [manufacturer, ['Площадки изготовителя', 'manufacturerFilials']],
  [tests, ['Испытания и протоколы', 'testingLabs']],
  [documents, ['Документы', 'documents']],
  [scans, ['Скан-копии документов', 'scanCopy']],
  [declaration, ['Приложения', 'annexes']],
]);

function hasData(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasData);
  if (isRecord(value)) return Object.values(value).some(hasData);
  return value != null && value !== '';
}

function RelatedFields({ card, section }: { card: Card; section: Section }) {
  const entry = related.get(section);
  if (!entry) return null;
  const [title, key] = entry;
  const data = card[key];
  if (!hasData(data) && section.fields.length) return null;
  return (
    <>
      {hasData(data) ? (
        <details className="fgis-source">
          <summary>
            {title}
            {Array.isArray(data) && ' · ' + data.length}
          </summary>
          <pre>{pretty(data)}</pre>
        </details>
      ) : (
        <Typography color="text.secondary">В карточке нет данных для этого раздела.</Typography>
      )}
      <Typography variant="body2" color="text.secondary">
        Существующие записи сохранятся без изменений. Добавить записи можно в кабинете ФГИС.
      </Typography>
    </>
  );
}

export function FgisCard(props: Props) {
  const { card, row, onClose } = props;
  const { canEdit } = useWorkspace();
  const mobile = useMediaQuery('(max-width: 620px)');
  const [editing, setEditing] = useState(false);
  const editable = canEdit && card.block !== true;
  const cabinetUrl = fgisCabinetCardUrl(String(card.idDeclaration ?? card.id));

  if (editing) return <FgisEditCard {...props} mobile={mobile} editable={editable} />;

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth={false}
      fullScreen={mobile}
      aria-labelledby="fgis-card-title"
      sx={{
        '& .MuiDialog-paper.MuiDialog-paper': {
          width: mobile ? '100%' : 'min(1680px, calc(100% - 48px))',
          height: mobile ? '100dvh' : 'calc(100dvh - 48px)',
          borderRadius: mobile ? 0 : undefined,
          maxWidth: 'none',
          maxHeight: 'none',
          m: 0,
          overflow: 'hidden',
        },
      }}
    >
      <DeclarationView
        card={card}
        row={row}
        titleId="fgis-card-title"
        onClose={onClose}
        actions={
          <>
            {cabinetUrl && (
              <Button
                href={cabinetUrl}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewRounded />}
                variant="outlined"
                size="small"
              >
                Открыть в ФГИС для подписи
              </Button>
            )}
            {editable && (
              <Button
                variant="contained"
                size="small"
                startIcon={<EditOutlined />}
                onClick={() => setEditing(true)}
              >
                Редактировать
              </Button>
            )}
          </>
        }
      />
    </Dialog>
  );
}

function FgisEditCard({
  card,
  row,
  token,
  onClose,
  onSaved,
  mobile,
  editable,
}: Props & { mobile: boolean; editable: boolean }) {
  const { sessionCookie } = useFgisSession();
  const { firmId } = useWorkspace();
  const initial = useMemo(() => initialValues(card), [card]);
  const [values, setValues] = useState(initial);
  const [step, setStep] = useState(0);
  const group = editSteps[step];
  const [mapping, setMapping] = useState(false);
  const [confirm, setConfirm] = useState<'write' | 'discard' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [step]);

  const id = String(card.idDeclaration ?? card.id);
  const changed = fields.filter(
    (field) => values[field.name].trim() !== initial[field.name].trim(),
  );
  const dirty = changed.length > 0;
  const invalid = changed.some((field) => fieldError(field, values[field.name]));
  const expired = useExpiredToken(token);
  const disabled = busy || expired || invalid || !dirty || !editable;
  useEffect(() => {
    if (expired) setConfirm((current) => (current === 'write' ? null : current));
  }, [expired]);
  useEffect(() => {
    setError('');
  }, [token]);

  function close() {
    if (busy) return;
    if (dirty) setConfirm('discard');
    else onClose();
  }

  async function save() {
    if (disabled || pending.current) return;
    setConfirm(null);
    setBusy(true);
    setError('');
    const request = new AbortController();
    const { signal } = request;
    pending.current = request;
    try {
      if (card.lastUpdate) {
        const { data } = await sendRequest(firmId, token, 'read', id, '', signal, sessionCookie);
        if (signal.aborted) return;
        if (
          !isRecord(data) ||
          ((data.idDeclaration ?? data.id) !== id &&
            (data.idDeclaration ?? data.id) !== Number(id)) ||
          data.block === true ||
          data.lastUpdate !== card.lastUpdate
        ) {
          setError(
            'Декларация изменилась или заблокирована во ФГИС. Скопируйте свои правки и откройте карточку заново.',
          );
          return;
        }
      }
      const body = JSON.stringify(formBody(card, values));
      await sendRequest(firmId, token, 'edit', id, body, signal, sessionCookie);
      if (signal.aborted) return;
      onSaved();
    } catch (reason) {
      if (!signal.aborted) setError(failureMessage(reason));
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open
        onClose={close}
        maxWidth="xl"
        fullWidth
        fullScreen={mobile}
        className="fgis-card"
        aria-labelledby="fgis-card-title"
      >
        <DialogTitle id="fgis-card-title">Редактирование · ID {id}</DialogTitle>
        <div style={{ padding: '0 24px 8px' }}>
          <TokenStatus token={token} allowRenewal disabled={busy} />
        </div>
        <Tabs
          className="fgis-steps"
          value={step}
          onChange={(_, next) => setStep(next)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          aria-label="Разделы декларации"
        >
          {editSteps.map((part, index) => {
            const hasError = part.fields.some(
              (field) => changed.includes(field) && fieldError(field, values[field.name]),
            );
            return (
              <Tab
                key={part.title}
                id={'fgis-tab-' + index}
                aria-controls="fgis-active-section"
                icon={
                  <span className="fgis-step-number" aria-hidden="true">
                    {index + 1}
                  </span>
                }
                className={hasError ? 'fgis-step-error' : undefined}
                label={part.title}
              />
            );
          })}
        </Tabs>
        <DialogContent
          dividers
          ref={content}
          role="tabpanel"
          id="fgis-active-section"
          aria-labelledby={'fgis-tab-' + step}
        >
          {card.block === true && (
            <Alert severity="info">
              Карточка заблокирована во ФГИС и доступна только для просмотра.
            </Alert>
          )}
          <div className="fgis-card-tools">
            <FormControlLabel
              control={<Switch checked={mapping} onChange={(_, on) => setMapping(on)} />}
              label="Показать соответствие полей проекта и API"
            />
          </div>
          <section key={group.title} className={group === main ? 'fgis-main-fields' : undefined}>
            <Typography component="h3" variant="h6">
              {group.title}
            </Typography>
            <div className="fgis-card-grid">
              {group.fields.map((field) => {
                const value = values[field.name];
                const message = value !== initial[field.name] && fieldError(field, value);
                const name =
                  field.listKey && value === initial[field.name] && row?.[field.listKey]
                    ? String(row[field.listKey])
                    : '';
                const help = [
                  name,
                  field.kind === 'ids' && 'Несколько ID разделите запятыми',
                  mapping &&
                    (field.kind === 'phone' || field.kind === 'website') &&
                    'Код по аналогии с контактами органа аккредитации',
                  mapping && [field.source, apiField(field)].filter(Boolean).join(' → '),
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <TextField
                    key={field.name}
                    className={field.wide ? 'fgis-wide' : undefined}
                    label={field.label}
                    value={value}
                    disabled={busy}
                    type={field.kind === 'date' ? 'date' : 'text'}
                    InputLabelProps={field.kind === 'date' ? { shrink: true } : undefined}
                    inputProps={{ inputMode: field.kind === 'id' ? 'numeric' : undefined }}
                    multiline={field.wide && !field.kind}
                    maxRows={5}
                    error={!!message}
                    helperText={message || help || undefined}
                    onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                  />
                );
              })}
            </div>
          </section>
          <RelatedFields key={'related-' + group.title} card={card} section={group} />
        </DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        <DialogActions>
          {step > 0 && (
            <Button onClick={() => setStep(step - 1)} disabled={busy}>
              Назад
            </Button>
          )}
          {step < editSteps.length - 1 && (
            <Button variant="outlined" onClick={() => setStep(step + 1)} disabled={busy}>
              Далее
            </Button>
          )}
          <Button onClick={close} disabled={busy}>
            Отмена
          </Button>
          <Button variant="contained" disabled={disabled} onClick={() => setConfirm('write')}>
            {busy ? 'Отправляем…' : 'Сохранить изменения'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {confirm === 'discard' ? 'Закрыть без сохранения?' : `Изменить декларацию с ID ${id}?`}
        </DialogTitle>
        <DialogContent>
          {confirm === 'discard' ? (
            'Введённые изменения будут потеряны.'
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                Данные будут отправлены в рабочий кабинет Росаккредитации.
              </Typography>
              <dl className="fgis-confirm-list">
                {changed.map((field) => (
                  <div key={field.name}>
                    <dt>{field.label}</dt>
                    <dd>{values[field.name].trim() || 'Очистить поле'}</dd>
                  </div>
                ))}
              </dl>
              <details className="fgis-source">
                <summary>Тело запроса POST /{id}</summary>
                {confirm === 'write' && <pre>{pretty(formBody(card, values))}</pre>}
              </details>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Назад</Button>
          {confirm === 'discard' ? (
            <Button color="error" onClick={onClose}>
              Закрыть без сохранения
            </Button>
          ) : (
            <Button variant="contained" disabled={disabled} onClick={save}>
              Отправить
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
