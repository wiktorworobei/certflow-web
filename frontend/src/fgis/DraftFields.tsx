import { Button, Checkbox, FormControlLabel, TextField, Typography } from '@mui/material';
import { useFormContext } from 'react-hook-form';
import type { SaveDeclaration } from '../types';
import { draftKey, draftSections, projectDraftValues } from './projectDraft';
import { fieldError, fields } from './registryData';

const notes: Record<string, string> = {
  applicant:
    'Проверьте ФИО заявителя. Сведения о подписанте задаются отдельно в разделе «Срок действия».',
  manufacturer:
    'Производственные площадки остаются в деле. Для ФГИС заполните адрес изготовителя в реквизитах.',
  product:
    'Коды ТН ВЭД, ОКПД2 и GTIN сохраняются в проекте. Добавьте их в кабинете ФГИС перед подписанием.',
  regulations:
    'Сверьте коды со справочниками ФГИС. Несколько ID укажите через запятую. Если код неизвестен, оставьте поле пустым.',
  evidence:
    'В Draft передаётся статус испытаний. Лаборатории, протоколы и скан-копии сохраняются в деле. Добавьте их в кабинете ФГИС.',
  dates:
    'ФИО подписанта подставляется из карточки заявителя. Номер и дату регистрации присвоит ФГИС.',
};

export function DraftFields({
  section,
  document,
  disabled,
}: {
  section: string;
  document: SaveDeclaration;
  disabled: boolean;
}) {
  const { getValues, setValue } = useFormContext<SaveDeclaration>();
  const names = draftSections[section];
  if (!names) return null;
  const values = projectDraftValues(document);
  const saved = document.workspace?.fgisFields ?? {};
  function change(key: string, value: string | undefined) {
    const next = { ...getValues('workspace.fgisFields') };
    if (value === undefined) delete next[key];
    else next[key] = value;
    setValue('workspace.fgisFields', next, { shouldDirty: true });
  }
  return (
    <div className="builder-field-group">
      <Typography component="h3">
        {section === 'regulations'
          ? 'Основные сведения'
          : section === 'dates'
            ? 'Подписант и публикация'
            : 'Черновик ФГИС'}
      </Typography>
      <p>{notes[section]}</p>
      <div className="builder-field-stack">
        {names.map((name) => {
          const field = fields.find((candidate) => candidate.name === name)!;
          const key = draftKey(name);
          const error = fieldError(field, values[name]);
          const date = field.kind === 'date';
          return (
            <div key={name}>
              <TextField
                fullWidth
                disabled={disabled}
                label={field.label}
                value={values[name]}
                type={date ? 'date' : 'text'}
                InputLabelProps={date ? { shrink: true } : undefined}
                multiline={field.wide && !field.kind}
                onChange={(event) => change(key, event.target.value)}
                error={!!error}
                helperText={error || undefined}
              />
              {field.fromProject && Object.hasOwn(saved, key) && !disabled && (
                <Button size="small" type="button" onClick={() => change(key, undefined)}>
                  Подставить из декларации
                </Button>
              )}
            </div>
          );
        })}
        {section === 'dates' && (
          <>
            <FormControlLabel
              label="Свободное распространение продукции не ограничено законодательством РФ"
              control={
                <Checkbox
                  disabled={disabled}
                  checked={saved.noSanction === 'true'}
                  onChange={(_, checked) => change('noSanction', String(checked))}
                />
              }
            />
            <FormControlLabel
              label="Опубликовать в открытой части единого реестра"
              control={
                <Checkbox
                  disabled={disabled}
                  checked={saved.showInOpenPart !== 'false'}
                  onChange={(_, checked) => change('showInOpenPart', String(checked))}
                />
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
