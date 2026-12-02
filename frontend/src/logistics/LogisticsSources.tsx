import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Autocomplete, Link as MuiLink, TextField } from '@mui/material';
import { api } from '../store';
import { logisticsApi, type LogisticsBatchSource, type LogisticsDraft } from './logisticsApi';

const guidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const safeLogisticsId = (value: string | null) =>
  value && guidPattern.test(value) ? value : '';

function useSearchTerm(value: string) {
  const [term, setTerm] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(value.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [value]);
  return term || undefined;
}

function batchLabel(batch: LogisticsBatchSource) {
  const number = batch.batchNumber ? `Партия ${batch.batchNumber}` : batch.reference || 'Партия';
  return [number, batch.productName, batch.gtin, batch.reference !== number ? batch.reference : '']
    .filter(Boolean)
    .join(' · ');
}
const batchKey = (id: string, declarationId: string | null) => `${id}:${declarationId ?? ''}`;

interface SourceFieldsProps {
  firmId: string;
  draft: LogisticsDraft;
  disabled: boolean;
  readOnly: boolean;
  selectedBatch?: LogisticsBatchSource;
  onChange: (changes: Partial<LogisticsDraft>) => void;
}

export function LogisticsSources({
  firmId,
  draft,
  disabled,
  readOnly,
  selectedBatch,
  onChange,
}: SourceFieldsProps) {
  const [declarationInput, setDeclarationInput] = useState('');
  const [batchInput, setBatchInput] = useState('');
  const declarationSearch = useSearchTerm(declarationInput);
  const batchSearch = useSearchTerm(batchInput);
  const declarations = api.useDeclarationsQuery(
    { firmId, filters: { search: declarationSearch, pageSize: 20 } },
    { skip: readOnly || !!draft.markingBatchId },
  );
  const declaration = api.useDeclarationQuery(
    { firmId, id: draft.declarationId || '' },
    { skip: !draft.declarationId },
  );
  const batches = logisticsApi.useLogisticsBatchSourcesQuery(
    { firmId, search: batchSearch },
    { skip: readOnly },
  );
  const declarationOptions = (declarations.currentData?.items ?? []).map((row) => ({
    id: row.id,
    label: `${row.registrationNumber || row.reference} · ${row.title}`,
  }));
  const declarationOption =
    declarationOptions.find((option) => option.id === draft.declarationId) ??
    (draft.declarationId
      ? {
          id: draft.declarationId,
          label: declaration.currentData
            ? `${declaration.currentData.registrationNumber || declaration.currentData.reference} · ${declaration.currentData.title}`
            : 'Связанная декларация',
        }
      : null);
  const batchOptions = (batches.currentData ?? []).map((batch) => ({
    batch,
    id: batchKey(batch.id, batch.declarationId),
    label: batchLabel(batch),
  }));
  const batchOption =
    batchOptions.find(
      (option) => option.id === batchKey(draft.markingBatchId ?? '', draft.declarationId),
    ) ??
    (draft.markingBatchId
      ? {
          batch: selectedBatch,
          id: batchKey(draft.markingBatchId, draft.declarationId),
          label: selectedBatch ? batchLabel(selectedBatch) : 'Связанная партия',
        }
      : null);
  const batchLink = new URLSearchParams({ tab: 'documents' });
  if (draft.declarationId) batchLink.set('declarationId', draft.declarationId);
  if (draft.markingBatchId) batchLink.set('batchId', draft.markingBatchId);
  const declarationLink = draft.declarationId ? `/declarations/${draft.declarationId}` : null;

  if (readOnly && !declarationLink && !draft.markingBatchId) return null;
  return (
    <section className="logistics-source-fields" aria-label="Связанные документы">
      {!readOnly && (
        <>
          <Autocomplete
            value={declarationOption}
            options={declarationOptions}
            filterOptions={(options) => options}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            loading={declarations.isFetching}
            loadingText="Ищем декларации…"
            noOptionsText="Декларации не найдены"
            disabled={disabled || !!draft.markingBatchId}
            onInputChange={(_event, value, reason) => {
              if (reason === 'input' || reason === 'clear') setDeclarationInput(value);
            }}
            onChange={(_event, value) => {
              onChange({ declarationId: value?.id ?? null });
              setDeclarationInput('');
            }}
            renderInput={(props) => (
              <TextField
                {...props}
                inputProps={{ ...props.inputProps, maxLength: 200 }}
                label="Декларация"
              />
            )}
          />
          <Autocomplete
            value={batchOption}
            options={batchOptions}
            filterOptions={(options) => options}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            loading={batches.isFetching}
            loadingText="Ищем партии…"
            noOptionsText="Партии маркировки не найдены"
            disabled={disabled}
            onInputChange={(_event, value, reason) => {
              if (reason === 'input' || reason === 'clear') setBatchInput(value);
            }}
            onChange={(_event, value) => {
              if (value?.batch) {
                onChange({
                  markingBatchId: value.batch.id,
                  declarationId: value.batch.declarationId,
                  markingProfile: value.batch.markingProfile,
                });
              } else if (!value) {
                onChange({ markingBatchId: null, markingProfile: null });
              }
              setBatchInput('');
            }}
            renderInput={(props) => (
              <TextField
                {...props}
                inputProps={{ ...props.inputProps, maxLength: 200 }}
                label="Партия маркировки"
              />
            )}
          />
          {(declarations.isError || batches.isError) && (
            <Alert severity="warning">Поиск связанных документов временно недоступен.</Alert>
          )}
        </>
      )}
      {(declarationLink || draft.markingBatchId) && (
        <div className="logistics-source-links">
          {declarationLink && (
            <MuiLink component={Link} to={declarationLink}>
              {readOnly ? declarationOption?.label : 'Открыть декларацию'}
            </MuiLink>
          )}
          {draft.markingBatchId && (
            <MuiLink component={Link} to={`/marking?${batchLink}`}>
              {readOnly && selectedBatch
                ? batchLabel(selectedBatch)
                : 'Открыть партию в маркировке'}
            </MuiLink>
          )}
        </div>
      )}
    </section>
  );
}
