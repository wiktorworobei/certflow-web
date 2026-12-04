import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, TextField, Typography } from '@mui/material';
import { api } from '../store';
import { useWorkspace } from '../common';
import type { Declaration, DeclarationRow } from '../types';
import { errorMessage } from '../types';
import { fromProject, type Values } from './registryData';

export function ProjectDeclaration({
  values,
  onApply,
  disabled,
}: {
  values: Values;
  onApply: (next: Values) => void;
  disabled: boolean;
}) {
  const { firmId } = useWorkspace();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DeclarationRow | null>(null);
  const [source, setSource] = useState<Declaration>();
  useEffect(() => {
    const timeout = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);
  const rows = api.useDeclarationsQuery(
    { firmId, filters: { search: query, page: 1, pageSize: 20 } },
    { skip: !open },
  );
  const card = api.useDeclarationQuery(
    { firmId, id: selected?.id ?? '' },
    {
      skip: !selected || !!source,
      refetchOnMountOrArgChange: true,
    },
  );
  const document = card.currentData;

  if (source)
    return (
      <div className="fgis-project-values">
        <Typography variant="body2" fontWeight={600}>
          Заполнено из {source.reference}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Сверьте коды с исходными данными. Поля без подтверждённого кода остались пустыми.
        </Typography>
        <dl className="fgis-card-grid">
          <div>
            <dt>Тип и схема</dt>
            <dd>
              {source.kind} · {source.scheme}
            </dd>
          </div>
          <div>
            <dt>Выпуск</dt>
            <dd>
              {
                { Serial: 'Серийный выпуск', Batch: 'Партия', Single: 'Единичное изделие' }[
                  source.product.productionType
                ]
              }
            </dd>
          </div>
          <div>
            <dt>Регламенты</dt>
            <dd>{source.regulations?.join(', ') || '—'}</dd>
          </div>
          <div>
            <dt>Группы ЕАЭС</dt>
            <dd>{source.workspace?.productGroups?.map((group) => group.name).join(', ') || '—'}</dd>
          </div>
          <div>
            <dt>Страна изготовителя</dt>
            <dd>{source.manufacturer.country || '—'}</dd>
          </div>
          <div>
            <dt>ТН ВЭД / ОКПД2 / GTIN</dt>
            <dd>
              {[source.product.tnVed, source.product.okpd2, source.product.gtin]
                .map((value) => value || '—')
                .join(' / ')}
            </dd>
          </div>
        </dl>
      </div>
    );
  return (
    <div className="fgis-project-picker">
      <Autocomplete<DeclarationRow>
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        disabled={disabled}
        value={selected}
        onChange={(_, value) => setSelected(value)}
        onInputChange={(_, text, reason) => setSearch(reason === 'input' ? text : '')}
        options={rows.currentData?.items ?? []}
        filterOptions={(items) => items}
        loading={rows.isFetching}
        loadingText="Ищем декларации…"
        noOptionsText="Декларации не найдены"
        getOptionLabel={(row) =>
          [row.reference, row.title || row.product].filter(Boolean).join(' · ')
        }
        isOptionEqualToValue={(option, value) => option.id === value.id}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Декларация из проекта"
            placeholder="Номер или наименование"
          />
        )}
      />
      <Button
        variant="outlined"
        disabled={
          disabled || !document || document.id !== selected?.id || card.isFetching || !!card.error
        }
        onClick={() => {
          if (!document) return;
          onApply(fromProject(document, values));
          setSource(document);
        }}
      >
        Заполнить пустые поля
      </Button>
      {(rows.error || card.error) && (
        <Alert severity="error">{errorMessage(rows.error ?? card.error)}</Alert>
      )}
    </div>
  );
}
