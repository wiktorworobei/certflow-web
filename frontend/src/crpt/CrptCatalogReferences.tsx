import { useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, TextField } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import type { CatalogProduct } from '../marking/lib/honest-sign/catalogTypes';
import { captureCrptEnvironment, assertCrptEnvironment } from './environment';

const root = '/api/honest-sign/catalog';
const tools = {
  lookup: 'Поиск карточек',
  marking: 'Принадлежность к маркировке',
  versions: 'Версии карточек',
  documents: 'Поиск разрешительного документа',
  photos: 'Фотографии товара',
};
const modes = {
  public: 'Открытые',
  brief: 'Краткие',
  own: 'Собственные',
  granted: 'По разрешению субаккаунта',
};
const split = (value: string) => value.split(/[\s,;]+/).filter(Boolean);
type Photo = { id: string; type: string };

export function CrptCatalogReferences({ selected }: { selected: CatalogProduct[] }) {
  const [tool, setTool] = useState<keyof typeof tools>('lookup');
  const [mode, setMode] = useState('public');
  const [codes, setCodes] = useState(selected.map((row) => row.gtin).join('\n'));
  const [ids, setIds] = useState('');
  const [tnved, setTnved] = useState('');
  const [offset, setOffset] = useState('0');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [attribute, setAttribute] = useState('23557');
  const [number, setNumber] = useState('');
  const [model, setModel] = useState('');
  const [searchRegistrationDate, setSearchRegistrationDate] = useState(false);
  const [goodId, setGoodId] = useState(String(selected[0]?.goodId ?? ''));
  const [width, setWidth] = useState('600');
  const [height, setHeight] = useState('600');
  const [noBackground, setNoBackground] = useState(false);
  const query = useMutation({
    mutationFn: async () => {
      const gtins = split(codes);
      const goodIds = split(ids);
      const tnveds = split(tnved);
      try {
        if (tool === 'lookup') {
          if (gtins.length + goodIds.length === 1 && (mode === 'public' || mode === 'brief')) {
            return (
              await apiClient.get<unknown>(root + '/lookup', {
                params: { gtin: gtins[0], goodId: goodIds[0], brief: mode === 'brief' },
              })
            ).data;
          }
          return (await apiClient.post<unknown>(root + '/lookup/batch', { mode, gtins, goodIds }))
            .data;
        }
        if (tool === 'marking')
          return (await apiClient.post<unknown>(root + '/mark-check', { gtins, tnveds })).data;
        if (tool === 'versions')
          return (
            await apiClient.get<unknown>(root + '/versions', {
              params: { offset, brandId: brand || undefined, categoryId: category || undefined },
            })
          ).data;
        if (tool === 'documents')
          return (
            await apiClient.post<unknown>(root + '/permits/suggestions', {
              attributeId: Number(attribute),
              number: number.trim(),
              model: attribute === '23555' && model.trim() ? model.trim() : undefined,
              searchRegistrationDate,
            })
          ).data;
        return (
          await apiClient.get<Photo[]>(`${root}/products/${encodeURIComponent(goodId)}/photos`)
        ).data;
      } catch (error) {
        throw toHttpError('Не удалось получить сведения из НК.', error);
      }
    },
  });
  const photo = useMutation({
    mutationFn: async (id: string) => {
      const scope = captureCrptEnvironment();
      try {
        const { data } = await apiClient.get<Blob>(
          `${root}/products/${encodeURIComponent(goodId)}/photos/${encodeURIComponent(id)}`,
          { params: { width, height, noBackground }, responseType: 'blob' },
        );
        assertCrptEnvironment(scope);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(data);
        link.download = `НК-${goodId}-${width}x${height}.${data.type.split('/')[1]}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } catch (error) {
        throw toHttpError('Не удалось получить фото.', error);
      }
    },
  });
  const busy = query.isPending || photo.isPending;
  return (
    <section className="crpt-panel">
      <div className="crpt-panel-heading">
        <h2>Справочники Национального каталога</h2>
      </div>
      <form
        className="crpt-access-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) {
            photo.reset();
            query.mutate();
          }
        }}
        onChange={() => {
          query.reset();
          photo.reset();
        }}
      >
        <TextField
          select
          size="small"
          label="Операция"
          value={tool}
          disabled={busy}
          onChange={(e) => {
            setTool(e.target.value as keyof typeof tools);
            query.reset();
            photo.reset();
          }}
        >
          {Object.entries(tools).map(([key, title]) => (
            <MenuItem key={key} value={key}>
              {title}
            </MenuItem>
          ))}
        </TextField>
        {tool === 'lookup' && (
          <TextField
            select
            size="small"
            label="Карточки"
            value={mode}
            disabled={busy}
            onChange={(e) => {
              setMode(e.target.value);
              query.reset();
            }}
          >
            {Object.entries(modes).map(([key, title]) => (
              <MenuItem key={key} value={key}>
                {title}
              </MenuItem>
            ))}
          </TextField>
        )}
        {(tool === 'lookup' || tool === 'marking') && (
          <TextField
            multiline
            minRows={2}
            label="GTIN"
            value={codes}
            disabled={busy}
            onChange={(e) => setCodes(e.target.value)}
            helperText={
              tool === 'lookup'
                ? 'До 25 GTIN и идентификаторов карточек суммарно'
                : 'До 100 GTIN и кодов ТН ВЭД суммарно'
            }
          />
        )}
        {tool === 'lookup' && (
          <TextField
            multiline
            size="small"
            label="Идентификаторы карточек НК"
            value={ids}
            disabled={busy}
            onChange={(e) => setIds(e.target.value)}
          />
        )}
        {tool === 'marking' && (
          <TextField
            multiline
            size="small"
            label="Коды ТН ВЭД"
            value={tnved}
            disabled={busy}
            onChange={(e) => setTnved(e.target.value)}
          />
        )}
        {tool === 'versions' && (
          <div className="crpt-toolbar">
            <TextField
              size="small"
              type="number"
              inputProps={{ min: 0 }}
              required
              label="Смещение"
              value={offset}
              disabled={busy}
              onChange={(e) => setOffset(e.target.value)}
            />
            <TextField
              size="small"
              type="number"
              inputProps={{ min: 1 }}
              label="Код бренда"
              value={brand}
              disabled={busy}
              onChange={(e) => setBrand(e.target.value)}
            />
            <TextField
              size="small"
              type="number"
              inputProps={{ min: 1 }}
              label="Код категории"
              value={category}
              disabled={busy}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
        )}
        {tool === 'documents' && (
          <>
            <TextField
              select
              label="Вид документа"
              size="small"
              value={attribute}
              disabled={busy}
              onChange={(e) => {
                setAttribute(e.target.value);
                setSearchRegistrationDate(false);
                query.reset();
              }}
            >
              <MenuItem value="23555">Регистрационное удостоверение</MenuItem>
              <MenuItem value="23557">Декларация о соответствии</MenuItem>
              <MenuItem value="23561">Сертификат соответствия</MenuItem>
              <MenuItem value="23765">Свидетельство о государственной регистрации</MenuItem>
            </TextField>
            <TextField
              required
              size="small"
              label={searchRegistrationDate ? 'Полный номер документа' : 'Номер или часть номера'}
              value={number}
              disabled={busy}
              onChange={(e) => setNumber(e.target.value)}
            />
            {attribute === '23555' && (
              <TextField
                size="small"
                label="Модель или часть названия"
                value={model}
                disabled={busy}
                onChange={(e) => setModel(e.target.value)}
              />
            )}
            <FormControlLabel
              control={
                <Checkbox
                  checked={searchRegistrationDate}
                  disabled={busy}
                  onChange={(e) => setSearchRegistrationDate(e.target.checked)}
                />
              }
              label="Найти дату регистрации по полному номеру документа"
            />
          </>
        )}
        {tool === 'photos' && (
          <TextField
            required
            size="small"
            label="Идентификатор собственной карточки НК"
            inputProps={{ pattern: '[0-9]+' }}
            value={goodId}
            disabled={busy}
            onChange={(e) => setGoodId(e.target.value)}
          />
        )}
        <Button variant="contained" type="submit" disabled={busy}>
          {query.isPending ? 'Запрашиваем…' : 'Получить сведения'}
        </Button>
      </form>
      {(query.isError || photo.isError) && (
        <Alert severity="error">{query.error?.message || photo.error?.message}</Alert>
      )}
      {query.isSuccess &&
        (tool === 'photos' ? (
          <div className="crpt-access-form">
            <div className="crpt-toolbar">
              <TextField
                type="number"
                size="small"
                label="Ширина, пикс."
                inputProps={{ min: 100, max: 1000 }}
                value={width}
                onChange={(e) => setWidth(e.target.value)}
              />
              <TextField
                type="number"
                size="small"
                label="Высота, пикс."
                inputProps={{ min: 100, max: 1000 }}
                value={height}
                onChange={(e) => setHeight(e.target.value)}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={noBackground}
                    onChange={(e) => setNoBackground(e.target.checked)}
                  />
                }
                label="Убрать фон"
              />
            </div>
            {(query.data as Photo[]).length === 0 && <p>Доступных фотографий нет.</p>}
            {(query.data as Photo[]).map((item, index) => (
              <Button
                key={item.id}
                disabled={
                  busy || [width, height].some((v) => !/^\d+$/.test(v) || +v < 100 || +v > 1000)
                }
                onClick={() => photo.mutate(item.id)}
              >
                Скачать фото {index + 1} · {item.type}
              </Button>
            ))}
          </div>
        ) : (
          <CatalogReferenceResult value={query.data} />
        ))}
    </section>
  );
}

function CatalogReferenceResult({ value }: { value: unknown }) {
  const rows = Array.isArray(value) ? value : [value];
  if (!rows.length) return <p>По запросу ничего не найдено.</p>;
  return (
    <div className="crpt-table-wrap">
      {rows.map((row, i) => (
        <details key={i} open={rows.length === 1}>
          <summary>
            {String(
              row?.good_name || row?.number || row?.gtin || row?.good_id || `Результат ${i + 1}`,
            )}
          </summary>
          <table className="crpt-table">
            <tbody>
              {Object.entries(row && typeof row === 'object' ? row : { Значение: row }).map(
                ([field, entry]) => (
                  <tr key={field}>
                    <th>{field}</th>
                    <td>
                      {typeof entry === 'object' && entry !== null ? (
                        <pre className="crpt-xml">{JSON.stringify(entry, null, 2)}</pre>
                      ) : (
                        String(entry ?? '—')
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </details>
      ))}
    </div>
  );
}
