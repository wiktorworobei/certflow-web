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
import { EditOutlined } from '@mui/icons-material';
import { useWorkspace } from '../common';
import { date } from '../types';
import { ProjectDeclaration } from './ProjectDeclaration';
import { failureMessage, pretty, sendRequest, validId } from './declarations';
import {
  type Card,
  type Values,
  apiField,
  fieldError,
  fields,
  formBody,
  groups,
  initialValues,
  isRecord,
} from './registryData';

interface Props {
  card: Card | null;
  row?: Card;
  token: string;
  onClose: () => void;
  onSaved: (createdId?: string) => void;
}

const [main, applicant, manufacturer, product, tests, declaration] = groups;
const documents = { title: 'Документы', fields: [] };
const scans = { title: 'Скан-копии документов', fields: [] };
const customs = { title: 'Сведения о таможенном декларировании', fields: [] };
const status = { title: 'Изменение статуса', fields: [] };
const history = { title: 'История изменений', fields: [] };
const editSteps = [main, applicant, manufacturer, product, tests, documents, scans, declaration];
const viewTabs = [
  main,
  declaration,
  applicant,
  manufacturer,
  customs,
  product,
  tests,
  documents,
  status,
  scans,
  history,
];

type Section = (typeof groups)[number];
const related = new Map<Section, [string, string]>([
  [applicant, ['Филиалы заявителя', 'applicantFilials']],
  [manufacturer, ['Площадки изготовителя', 'manufacturerFilials']],
  [tests, ['Испытания и протоколы', 'testingLabs']],
  [documents, ['Документы', 'documents']],
  [scans, ['Скан-копии документов', 'scanCopy']],
  [declaration, ['Приложения', 'annexes']],
  [status, ['Изменение статуса', 'statusChanges']],
  [history, ['История изменений', 'changes']],
]);

function hasData(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasData);
  if (isRecord(value)) return Object.values(value).some(hasData);
  return value != null && value !== '';
}

function RelatedFields({
  card,
  section,
  editing,
}: {
  card: Card | null;
  section: Section;
  editing: boolean;
}) {
  const entry = related.get(section);
  if (!entry) return null;
  const [title, key] = entry;
  const data = card?.[key];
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
        <Typography color="text.secondary">
          {card
            ? 'В карточке нет данных для этого раздела.'
            : 'В новом черновике этот раздел пока пуст.'}
        </Typography>
      )}
      {editing && (
        <Typography variant="body2" color="text.secondary">
          {card && 'Существующие записи сохранятся без изменений. '}Добавить записи можно в кабинете
          ФГИС.
        </Typography>
      )}
    </>
  );
}

function CardSummary({
  card,
  values,
  row,
  section,
}: {
  card: Card;
  values: Values;
  row?: Card;
  section: Section;
}) {
  const details = section.fields.flatMap((field) => {
    const label = field.listKey && row?.[field.listKey];
    const value = values[field.name];
    if (!label && !value) return [];
    return [
      [
        label ? field.label.replace(' · ID', '') : field.label,
        label
          ? [String(label), value && 'ID ' + value].filter(Boolean).join(' · ')
          : field.kind === 'date'
            ? date(value)
            : value,
      ],
    ];
  });
  const extra =
    section === product
      ? [
          ['Происхождение продукции', 'productOrig'],
          ['Торговая марка', 'productIdentificationTrademark'],
          ['ТН ВЭД и ОКПД2', 'productIdentificationOkpdTnved'],
          ['GTIN', 'productIdentificationGtin'],
        ]
      : section === tests
        ? [
            ['Лаборатория', 'testLabAccredNumber'],
            ['Номер протокола', 'testLabProtocolNumber'],
            ['Дата протокола', 'testLabProtocolDate'],
          ]
        : section === main
          ? [['Дополнительный статус', 'recordFlags']]
          : [];
  for (const [label, key] of extra) {
    if (row?.[key]) details.push([label, String(row[key])]);
  }
  const entry = related.get(section);
  return (
    <>
      {details.length > 0 ? (
        <dl className="fgis-card-grid fgis-view-grid">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : section === customs ? (
        <Typography color="text.secondary">
          Отдельные таможенные сведения в ответе ФГИС не определены. Сверьте данные в кабинете ФГИС.
        </Typography>
      ) : (
        section.fields.length > 0 &&
        !(entry && hasData(card[entry[1]])) && (
          <Typography color="text.secondary">В карточке нет данных для этого раздела.</Typography>
        )
      )}
      {section === main && (
        <details className="fgis-source">
          <summary>Все данные из ФГИС</summary>
          <pre>{pretty(card)}</pre>
        </details>
      )}
    </>
  );
}

export function FgisCard({ card, row, token, onClose, onSaved }: Props) {
  const { firmId, canEdit } = useWorkspace();
  const mobile = useMediaQuery('(max-width: 620px)');
  const initial = useMemo(() => initialValues(card), [card]);
  const [values, setValues] = useState(initial);
  const [editing, setEditing] = useState(!card);
  const [step, setStep] = useState(0);
  const sections = editing ? editSteps : viewTabs;
  const group = sections[step];
  const [mapping, setMapping] = useState(false);
  const [confirm, setConfirm] = useState<'write' | 'discard' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [editing, step]);

  const id = card ? String(card.idDeclaration) : '';
  const editable = canEdit && card?.block !== true;
  const changed = fields.filter(
    (field) => values[field.name].trim() !== initial[field.name].trim(),
  );
  const dirty = changed.length > 0;
  const invalid = changed.some((field) => fieldError(field, values[field.name]));
  const disabled = busy || invalid || !dirty || !editable;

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
      if (card?.lastUpdate) {
        const { data } = await sendRequest(firmId, token, 'read', id, '', signal);
        if (signal.aborted) return;
        if (
          !isRecord(data) ||
          data.idDeclaration !== card.idDeclaration ||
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
      const { data } = await sendRequest(firmId, token, card ? 'edit' : 'draft', id, body, signal);
      if (signal.aborted) return;
      const createdId = isRecord(data) ? String(data.id) : '';
      onSaved(!card && validId(createdId) ? createdId : undefined);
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
        <DialogTitle id="fgis-card-title">
          {card ? `${editing ? 'Редактирование' : 'Декларация'} · ID ${id}` : 'Новый черновик'}
        </DialogTitle>
        {card && !editing && (
          <div className="fgis-card-meta">
            <strong>
              {String(card.number || row?.number || 'Без регистрационного номера')}
              {initial.declRegDate && ' от ' + date(initial.declRegDate)}
              {initial.declEndDate && ' действует до ' + date(initial.declEndDate)}
            </strong>
            {!!(card.tempNumber || row?.declTempNumber) && (
              <span>Временный номер {String(card.tempNumber || row?.declTempNumber)}</span>
            )}
            {card.idStatus != null && (
              <span>
                Статус{' '}
                <b>
                  {String(
                    row?.statusName ||
                      (String(card.idStatus) === '20' ? 'Черновик' : card.idStatus),
                  )}
                </b>
              </span>
            )}
            {initial['applicant.fullName'] && (
              <span>
                Заявитель <b>{initial['applicant.fullName']}</b>
              </span>
            )}
            {initial['product.fullName'] && (
              <span>
                Продукция <b>{initial['product.fullName']}</b>
              </span>
            )}
          </div>
        )}
        <Tabs
          className="fgis-steps"
          value={step}
          onChange={(_, next) => setStep(next)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          aria-label="Разделы декларации"
        >
          {sections.map((part, index) => {
            const hasError =
              editing &&
              part.fields.some(
                (field) => changed.includes(field) && fieldError(field, values[field.name]),
              );
            return (
              <Tab
                key={part.title}
                id={'fgis-tab-' + index}
                aria-controls="fgis-active-section"
                icon={
                  editing ? (
                    <span className="fgis-step-number" aria-hidden="true">
                      {index + 1}
                    </span>
                  ) : undefined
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
          {card?.block === true && (
            <Alert severity="info">
              Карточка заблокирована во ФГИС и доступна только для просмотра.
            </Alert>
          )}
          {editing ? (
            <>
              {!card && <ProjectDeclaration values={values} onApply={setValues} disabled={busy} />}
              <div className="fgis-card-tools">
                <FormControlLabel
                  control={<Switch checked={mapping} onChange={(_, on) => setMapping(on)} />}
                  label="Показать соответствие полей проекта и API"
                />
              </div>
              <section
                key={group.title}
                className={group === main ? 'fgis-main-fields' : undefined}
              >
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
                        onChange={(event) =>
                          setValues({ ...values, [field.name]: event.target.value })
                        }
                      />
                    );
                  })}
                </div>
              </section>
            </>
          ) : (
            card && <CardSummary card={card} row={row} values={initial} section={group} />
          )}
          <RelatedFields key={group.title} card={card} section={group} editing={editing} />
        </DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        <DialogActions>
          {editing && step > 0 && (
            <Button onClick={() => setStep(step - 1)} disabled={busy}>
              Назад
            </Button>
          )}
          {editing && step < sections.length - 1 && (
            <Button variant="outlined" onClick={() => setStep(step + 1)} disabled={busy}>
              Далее
            </Button>
          )}
          <Button onClick={close} disabled={busy}>
            {editing ? 'Отмена' : 'Закрыть'}
          </Button>
          {editing ? (
            <Button variant="contained" disabled={disabled} onClick={() => setConfirm('write')}>
              {busy ? 'Отправляем…' : card ? 'Сохранить изменения' : 'Создать черновик'}
            </Button>
          ) : (
            editable && (
              <Button
                variant="contained"
                startIcon={<EditOutlined />}
                onClick={() => {
                  setStep(0);
                  setEditing(true);
                }}
              >
                Редактировать
              </Button>
            )
          )}
        </DialogActions>
      </Dialog>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {confirm === 'discard'
            ? 'Закрыть без сохранения?'
            : card
              ? `Изменить декларацию с ID ${id}?`
              : 'Создать черновик во ФГИС?'}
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
                <summary>Тело запроса POST /{id || 'draft'}</summary>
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
