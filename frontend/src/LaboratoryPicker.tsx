import { useEffect, useState } from 'react';
import { Autocomplete, TextField, Typography } from '@mui/material';
import { CheckRounded } from '@mui/icons-material';
import { api } from './store';
import { useWorkspace } from './common';
import type { Laboratory } from './types';

type LabIdentity = Pick<Laboratory, 'name' | 'accreditationNumber' | 'address'>;
const describe = (lab: LabIdentity) =>
  [lab.name, lab.accreditationNumber].filter(Boolean).join(' · ');

export function LaboratoryPicker({
  label,
  current,
  disabled,
  onPick,
}: {
  label: string;
  current: LabIdentity | null;
  disabled: boolean;
  onPick: (lab: Laboratory) => void;
}) {
  const { firmId } = useWorkspace();
  const [query, setQuery] = useState<string>();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Laboratory>();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query?.trim() || ''), 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setPicked(undefined);
    setQuery(undefined);
    setSearch('');
  }, [firmId]);

  const result = api.useLaboratorySearchQuery({
    firmId,
    search,
    recordKind: 'Laboratory',
    pageSize: 50,
  });
  const rows = result.currentData?.items ?? [];
  // A report holds a snapshot. A manual edit must not keep a stale directory selection.
  const matches = (lab: Laboratory) =>
    lab.firmId === firmId &&
    lab.name === current?.name &&
    lab.accreditationNumber === current.accreditationNumber &&
    lab.address === current.address;
  const selected = rows.find(matches) ?? (picked && matches(picked) ? picked : null);
  const options =
    selected && !query && !rows.some((row) => row.id === selected.id) ? [selected, ...rows] : rows;
  const waiting = (query?.trim() || '') !== search;

  return (
    <Autocomplete
      options={waiting ? [] : options}
      value={selected}
      inputValue={query ?? (current?.name ? describe(current) : '')}
      disabled={disabled}
      loading={waiting || result.isFetching}
      loadingText="Поиск лабораторий…"
      openOnFocus
      selectOnFocus
      filterOptions={(items) => items}
      getOptionLabel={(lab) => describe(lab)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onInputChange={(_, value, reason) => {
        if (reason === 'input' || reason === 'clear') setQuery(value);
      }}
      onClose={() => setQuery(undefined)}
      onBlur={() => setQuery(undefined)}
      clearText="Очистить поиск"
      onChange={(_, lab) => {
        if (lab && lab.firmId === firmId) {
          setPicked(lab);
          setQuery(undefined);
          onPick(lab);
        }
      }}
      renderOption={({ key: _key, ...props }, lab, state) => (
        <li {...props} key={lab.id}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ overflowWrap: 'anywhere' }}>{lab.name}</Typography>
            <Typography variant="caption" color="text.secondary">
              {lab.accreditationNumber || 'Без аттестата'} · {lab.details?.country} ·{' '}
              {lab.registrySource ? 'CSV' : 'Вручную'}
              {lab.manuallyEditedFields?.length ? ' + ручные правки' : ''}
            </Typography>
          </div>
          {state.selected && <CheckRounded color="success" fontSize="small" />}
        </li>
      )}
      noOptionsText={result.error ? 'Не удалось загрузить справочник' : 'Лаборатории не найдены'}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          helperText={
            result.error
              ? 'Ошибка загрузки. Повторите поиск.'
              : current?.name && query === undefined
                ? 'В документе — ' + describe(current)
                : 'Поиск по названию, аттестату, стране, ТР или области. Показаны первые 50 совпадений.'
          }
        />
      )}
    />
  );
}
