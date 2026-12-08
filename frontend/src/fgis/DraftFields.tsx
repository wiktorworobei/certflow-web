import { useId, useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  TextField,
} from '@mui/material';
import {
  CloseRounded,
  ExpandMoreRounded,
  FactCheckOutlined,
  DescriptionOutlined,
} from '@mui/icons-material';
import { useFormContext } from 'react-hook-form';
import type { SaveDeclaration } from '../types';
import { draftCodeHints, draftKey, draftSections, projectDraftValues } from './projectDraft';
import { fieldError, fields, type Field, type Values } from './registryData';
import './draft-fields.css';

const sections: Record<string, { title: string; note?: string }> = {
  applicant: {
    title: 'Заявитель',
    note: 'Данные подписанта можно проверить в разделе «Срок действия».',
  },
  manufacturer: {
    title: 'Изготовитель',
    note: 'Производственные площадки остаются в деле. Добавьте их в кабинете ФГИС.',
  },
  product: {
    title: 'Продукция',
    note: 'Коды ТН ВЭД, ОКПД2 и GTIN нужно добавить в кабинете ФГИС.',
  },
  regulations: {
    title: 'Основные сведения',
    note: 'Укажите только известные ID из справочников ФГИС. Несколько ID разделяйте запятыми.',
  },
  evidence: {
    title: 'Основания и испытания',
    note: 'В черновик передаётся статус испытаний. Лаборатории, протоколы и скан-копии нужно добавить в кабинете ФГИС.',
  },
  dates: {
    title: 'Подписант и публикация',
    note: 'ФГИС присвоит номер и дату регистрации декларации.',
  },
};

const byName = new Map(fields.map((field) => [field.name, field]));

type Props = {
  section: string;
  document: SaveDeclaration;
  readOnly: boolean;
  disabled: boolean;
};

export function DraftFields(props: Props) {
  const [open, setOpen] = useState(false);
  const { section, document, readOnly, disabled } = props;
  const names = draftSections[section];
  if (!names) return null;
  const values = projectDraftValues(document);
  const inputs = names.map((name) => byName.get(name)!);
  const invalid = inputs.some((field) => fieldError(field, values[field.name]));
  const filled = inputs.filter(({ name }) => values[name].trim()).length;
  const label = readOnly ? 'Посмотреть поля ФГИС' : 'Заполнить поля ФГИС';

  return (
    <>
      <Button
        className="draft-fields-trigger"
        type="button"
        fullWidth
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={label}
        onClick={() => setOpen(true)}
      >
        <FactCheckOutlined fontSize="small" />
        <span>{label}</span>
        <span className="draft-fields-count" data-invalid={invalid}>
          {invalid ? 'Проверить' : `${filled} / ${inputs.length}`}
        </span>
      </Button>
      {open && <DraftDialog {...props} inputs={inputs} onClose={() => setOpen(false)} />}
    </>
  );
}

function fieldGroups(section: string, inputs: Field[]) {
  if (section === 'applicant' || section === 'manufacturer') {
    const person = (field: Field) => /\.(surname|firstName|patronymic|snils)$/.test(field.name);
    return [
      { title: 'Регистрация и контакты', items: inputs.filter((field) => !person(field)) },
      { title: 'Руководитель или ИП', items: inputs.filter(person) },
    ];
  }
  return [
    { title: section === 'dates' ? 'Данные подписанта' : 'Дополнительные поля', items: inputs },
  ];
}

// Show the shared, already mapped values without creating a second editable copy.
function SharedFields({
  section,
  inputs,
  values,
}: {
  section: string;
  inputs: Field[];
  values: Values;
}) {
  const shared = fields.filter(
    (field) =>
      (section === 'dates'
        ? ['functions', 'declEndDate'].includes(field.name)
        : field.name.startsWith(section + '.')) &&
      !inputs.includes(field) &&
      values[field.name]?.trim(),
  );
  if (!shared.length) return null;
  return (
    <details className="draft-shared">
      <summary>
        <DescriptionOutlined fontSize="small" />
        <span>
          Из декларации · {shared.length}
          <strong>{values[shared[0].name]}</strong>
        </span>
        <ExpandMoreRounded />
      </summary>
      <dl>
        {shared.map(({ name, label }) => (
          <div key={name}>
            <dt>{label}</dt>
            <dd>{values[name]}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

type Edits = Record<string, string | undefined>;

function withEdits(saved: Values | undefined, edits: Edits) {
  const result = { ...saved };
  for (const [key, value] of Object.entries(edits)) {
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return result;
}

function DraftDialog({
  section,
  document,
  inputs,
  readOnly,
  disabled,
  onClose,
}: Props & { inputs: Field[]; onClose: () => void }) {
  const { getValues, setValue } = useFormContext<SaveDeclaration>();
  const [edits, setEdits] = useState<Edits>({});
  const titleId = useId();
  const saved = withEdits(document.workspace?.fgisFields, edits);
  const values = projectDraftValues(document, saved);
  const hints = draftCodeHints(document);
  const { title, note } = sections[section];
  const invalid = inputs.some((field) => fieldError(field, values[field.name]));
  const locked = readOnly || disabled;
  function change(key: string, value?: string) {
    setEdits((previous) => ({ ...previous, [key]: value }));
  }
  function apply() {
    if (locked || invalid) return;
    // A background save can refresh the document while this dialog is open.
    // Apply only the edited keys to the latest form, in a single form change.
    const current = getValues('workspace.fgisFields');
    const next = withEdits(current, edits);
    if (Object.keys(edits).some((key) => current?.[key] !== next[key])) {
      setValue('workspace.fgisFields', next, { shouldDirty: true });
    }
    onClose();
  }

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      className="draft-fields-dialog"
      onClose={onClose}
    >
      <div className="draft-fields-header">
        <DialogTitle id={titleId}>ФГИС · {title}</DialogTitle>
        <IconButton aria-label="Закрыть" onClick={onClose}>
          <CloseRounded />
        </IconButton>
      </div>
      <DialogContent dividers>
        <p className="draft-fields-intro">
          Эти поля дополняют черновик ФГИС. Печатная форма Word останется прежней.
        </p>
        <SharedFields section={section} inputs={inputs} values={values} />
        {fieldGroups(section, inputs).map((group) => (
          <section className="draft-fields-group" key={group.title}>
            <h3>{group.title}</h3>
            <div className="draft-fields-grid">
              {group.items.map((field) => {
                const { name, label, kind } = field;
                const key = draftKey(name);
                const error = fieldError(field, values[name]);
                const automatic = field.fromProject && !Object.hasOwn(saved, key);
                const date = kind === 'date';
                const hint = hints[name];
                const fullWidth = field.wide && !name.endsWith('.addlRegInfo');
                return (
                  <div
                    key={name}
                    className={
                      fullWidth || group.items.length === 1 ? 'draft-field-wide' : undefined
                    }
                  >
                    <TextField
                      label={label}
                      value={values[name]}
                      disabled={locked}
                      type={date ? 'date' : 'text'}
                      InputLabelProps={{ shrink: true }}
                      inputProps={{
                        inputMode: kind === 'country' || kind === 'id' ? 'numeric' : undefined,
                      }}
                      multiline={field.wide && !kind}
                      minRows={fullWidth && !kind ? 2 : undefined}
                      onChange={(event) => change(key, event.target.value)}
                      error={!!error}
                      helperText={
                        error ||
                        (hint
                          ? `В декларации — ${hint}`
                          : automatic && values[name]
                            ? 'Из декларации'
                            : undefined)
                      }
                    />
                    {field.fromProject && !automatic && !readOnly && (
                      <Button
                        className="draft-field-reset"
                        type="button"
                        size="small"
                        disabled={disabled}
                        onClick={() => change(key)}
                      >
                        Подставить из декларации
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {section === 'dates' && (
          <section className="draft-fields-group">
            <h3>Публикация</h3>
            <FormControlLabel
              label="Свободное распространение продукции не ограничено законодательством РФ"
              control={
                <Checkbox
                  disabled={locked}
                  checked={saved.noSanction === 'true'}
                  onChange={(_, checked) => change('noSanction', String(checked))}
                />
              }
            />
            <FormControlLabel
              label="Опубликовать в открытой части единого реестра"
              control={
                <Checkbox
                  disabled={locked}
                  checked={saved.showInOpenPart !== 'false'}
                  onChange={(_, checked) => change('showInOpenPart', String(checked))}
                />
              }
            />
          </section>
        )}
        {note && <p className="draft-fields-note">{note}</p>}
      </DialogContent>
      <DialogActions>
        {!readOnly && (
          <span role="status">
            {invalid ? 'Исправьте отмеченные поля' : 'Можно заполнить частично'}
          </span>
        )}
        <Button type="button" onClick={onClose}>
          {readOnly ? 'Готово' : 'Отмена'}
        </Button>
        {!readOnly && (
          <Button type="button" variant="contained" disabled={disabled || invalid} onClick={apply}>
            Применить
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
