import { useEffect, useState } from 'react';
import { Autocomplete, Link, Stack, TextField, Typography } from '@mui/material';
import { CheckRounded } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { normativeApi, normativeLabel } from './normativeApi';

export function NormativeDocumentsField({
  firmId,
  value,
  onChange,
  disabled,
}: {
  firmId: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
}) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input]);
  const result = normativeApi.useNormativeSearchQuery(
    { firmId, query, page: 1, pageSize: 50 },
    { skip: disabled },
  );
  const waiting = input.trim() !== query;
  const rows = result.error || waiting ? [] : (result.currentData?.items ?? []);
  const options = [...new Set(rows.map(normativeLabel))];
  return (
    <Stack gap={0.75} role="group" aria-label="Регламенты и стандарты декларации">
      <Autocomplete
        multiple
        freeSolo
        options={options}
        filterOptions={(options) => options}
        value={value}
        disabled={disabled}
        ChipProps={{
          color: 'primary',
          variant: 'outlined',
          sx: {
            height: 'auto',
            minHeight: 30,
            '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 0.5 },
          },
        }}
        loading={result.isFetching || waiting}
        onInputChange={(_, text) => setInput(text)}
        onChange={(_, selected) => onChange([...new Set(selected)])}
        noOptionsText="В справочнике нет документов"
        renderOption={({ key, ...props }, option, state) => {
          const row = rows.find((x) => normativeLabel(x) === option);
          return (
            <li {...props} key={key}>
              <Stack sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography variant="body2">{option}</Typography>
                {row && (
                  <Typography variant="caption" color="text.secondary">
                    {row.status}
                    {row.isManuallyEdited ? ' · ручные сведения' : ''}
                  </Typography>
                )}
              </Stack>
              {state.selected && <CheckRounded color="success" fontSize="small" />}
            </li>
          );
        }}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Технические регламенты / стандарты"
            helperText={
              result.error
                ? 'Справочник недоступен. Можно ввести значение вручную и нажать Enter.'
                : 'Выберите сохранённый документ или введите значение и нажмите Enter. Применимость проверяет специалист.'
            }
          />
        )}
      />
      {!disabled && (
        <Link
          component={RouterLink}
          to="/directories?tab=standards"
          variant="caption"
          sx={{ alignSelf: 'flex-start' }}
        >
          Открыть справочник ГОСТов и техрегламентов
        </Link>
      )}
    </Stack>
  );
}
