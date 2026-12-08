import { useRef } from 'react';
import { Autocomplete, Button, createFilterOptions, TextField, Typography } from '@mui/material';
import { CheckCircleRounded, CheckRounded, EditOutlined } from '@mui/icons-material';
import { emptyParty, type Organization, type Party } from './types';
import './declarationPartyDirectory.css';

const partyFields = Object.keys(emptyParty()) as (keyof Party)[];
const filterCompanies = createFilterOptions<Organization>({
  stringify: (org) => [org.name, org.shortName, org.inn, org.ogrn, org.kpp].join(' '),
});

function identifiers(org: Organization) {
  return (
    [org.inn && `ИНН ${org.inn}`, org.ogrn && `ОГРН ${org.ogrn}`, org.kpp && `КПП ${org.kpp}`]
      .filter(Boolean)
      .join(' · ') || [org.country, org.address].filter(Boolean).join(' · ')
  );
}

export function DeclarationPartyDirectory({
  rows,
  current,
  matchesIdentity,
  readOnly,
  loading,
  query,
  onQuery,
  onApply,
}: {
  rows: Organization[];
  current: Party;
  matchesIdentity: boolean;
  readOnly: boolean;
  loading: boolean;
  query?: string;
  onQuery: (query?: string) => void;
  onApply: (org: Organization) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Declarations store a snapshot, not an organisation ID. Never imply that
  // manually changed details still match the directory after a save or reload.
  const selected =
    rows.find((org) =>
      partyFields.every((key) => (org[key] ?? '').trim() === (current[key] ?? '').trim()),
    ) ?? null;
  return (
    <div className="party-directory">
      <Autocomplete
        disabled={readOnly}
        loading={loading}
        loadingText="Загружаем справочник…"
        options={rows}
        value={selected}
        isOptionEqualToValue={(org, value) => org.id === value.id}
        getOptionLabel={(org) => org.name}
        filterOptions={filterCompanies}
        clearOnBlur={false}
        openOnFocus
        clearText="Очистить поиск"
        openText="Показать организации"
        closeText="Скрыть список"
        inputValue={query ?? selected?.name ?? ''}
        onInputChange={(_, value, reason) => {
          if (reason === 'input' || reason === 'clear') onQuery(value);
        }}
        onClose={(_, reason) => {
          if (
            reason === 'selectOption' ||
            (selected && (reason === 'escape' || (reason === 'blur' && !query)))
          )
            onQuery();
        }}
        onChange={(_, org) => {
          if (org) onApply(org);
        }}
        renderOption={({ key: _key, ...props }, org, state) => (
          <li {...props} key={org.id}>
            <div className="party-directory-option">
              <strong>{org.name}</strong>
              <Typography variant="body2" color="text.secondary">
                {identifiers(org)}
              </Typography>
            </div>
            {state.selected && <CheckRounded color="success" fontSize="small" />}
          </li>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            inputRef={input}
            label="Подставить из справочника"
            placeholder="Название, ИНН, ОГРН или КПП"
          />
        )}
        noOptionsText="В справочнике нет совпадений"
      />
      {selected ? (
        <div className="party-directory-selected">
          <div role="status">
            <span>
              <CheckCircleRounded fontSize="inherit" /> Выбрано из справочника
            </span>
            <strong>{selected.name}</strong>
            <small>{identifiers(selected)}</small>
          </div>
          {!readOnly && (
            <Button
              type="button"
              size="small"
              onClick={() => {
                onQuery('');
                input.current?.focus();
              }}
            >
              Сменить
            </Button>
          )}
        </div>
      ) : matchesIdentity ? (
        <p className="party-directory-edited" role="status">
          <EditOutlined fontSize="small" />
          Реквизиты в декларации отличаются от карточки в справочнике.
        </p>
      ) : (
        !readOnly && (
          <p className="builder-context-note">
            Выберите компанию, чтобы подставить реквизиты и контакты.
          </p>
        )
      )}
    </div>
  );
}
