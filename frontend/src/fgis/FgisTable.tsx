import { useState } from 'react';
import {
  Button,
  InputAdornment,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  useMediaQuery,
} from '@mui/material';
import { FilterListRounded, SearchRounded } from '@mui/icons-material';
import { date } from '../types';
import { validId } from './declarations';
import './fgis-table.css';

type FgisTableProps = {
  rows: Record<string, unknown>[];
  onOpen: (id: string) => void;
  disabled: boolean;
};

function text(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function declarationRow(row: Record<string, unknown>) {
  const id = text(row.id, row.idDeclaration);
  const temporary = text(row.declTempNumber);
  const applicant = text(row.applicantName);
  const inn = text(row.applicantInn);
  const manufacturer = text(row.manufacterName, row.manufacturerName);
  const product = text(row.productFullName);
  const code = text(row.idStatus);
  const status = text(row.statusName, typeof row.status === 'string' && row.status);
  // In the list response declNumber can repeat declTempNumber even after registration.
  const number = text(row.number, row.customDeclNumber, row.declNumber, temporary);
  return {
    id,
    number: number && number === temporary ? `Временный № ${number}` : number,
    applicant,
    inn,
    manufacturer,
    product,
    status: status || (code === '20' ? 'Черновик' : code),
    flags: text(row.recordFlags),
    registered: text(row.declDate).slice(0, 10),
    expires: text(row.declEndDate).slice(0, 10),
    search: [
      id,
      number,
      temporary,
      text(row.declNumber),
      text(row.customDeclNumber),
      applicant,
      inn,
      manufacturer,
      product,
    ],
  };
}

const columns = [
  { key: 'status', label: 'Статус декларации', width: '112' },
  { key: 'number', label: 'Номер декларации', width: '16%' },
  { key: 'registered', label: 'Дата регистрации декларации', width: '116' },
  { key: 'expires', label: 'Дата окончания действия декларации', width: '121' },
  { key: 'applicant', label: 'Заявитель', width: '16%' },
  { key: 'manufacturer', label: 'Изготовитель', width: '16%' },
  { key: 'product', label: 'Полное наименование продукции', width: undefined },
] as const;
type Column = (typeof columns)[number]['key'];
const searchColumns = ['number', 'applicant', 'manufacturer', 'product'] as const;
type SearchColumn = (typeof searchColumns)[number];
const emptyFilters = {
  query: '',
  number: '',
  applicant: '',
  manufacturer: '',
  product: '',
  status: '',
  flags: '',
  registeredFrom: '',
  registeredTo: '',
  expiresFrom: '',
  expiresTo: '',
};
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const contains = (value: string, term: string) =>
  value.toLowerCase().includes(term.trim().toLowerCase());
const inRange = (value: string, from: string, to: string) =>
  (!from && !to) || (!!value && (!from || value >= from) && (!to || value <= to));

export function FgisTable({ rows, onOpen, disabled }: FgisTableProps) {
  const wide = useMediaQuery('(min-width: 1580px)');
  const [filtersOpen, setFiltersOpen] = useState(wide);
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<{ key: Column; direction: 'asc' | 'desc' } | null>(null);
  const hasFilters = Object.values(filters).some((value) => value.trim());
  const data = rows.map(declarationRow);
  const visible = data.filter(
    (row) =>
      (!filters.query.trim() || row.search.some((field) => contains(field, filters.query))) &&
      searchColumns.every((key) => contains(row[key], filters[key])) &&
      (!filters.status || filters.status === row.status) &&
      (!filters.flags || filters.flags === row.flags) &&
      inRange(row.registered, filters.registeredFrom, filters.registeredTo) &&
      inRange(row.expires, filters.expiresFrom, filters.expiresTo),
  );
  if (sort) {
    visible.sort((a, b) => {
      const left = a[sort.key],
        right = b[sort.key];
      if (!left || !right) return Number(!!right) - Number(!!left);
      return collator.compare(left, right) * (sort.direction === 'asc' ? 1 : -1);
    });
  }

  function control(key: keyof typeof emptyFilters) {
    return {
      value: filters[key],
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
      ) => setFilters({ ...filters, [key]: event.target.value }),
    };
  }
  function columnSearch(key: SearchColumn) {
    const label = columns.find((column) => column.key === key)!.label;
    return (
      <label className="fgis-column-search" key={key}>
        <SearchRounded aria-hidden="true" />
        <input
          type="search"
          aria-label={`Поиск по столбцу «${label}»`}
          placeholder={label}
          {...control(key)}
        />
      </label>
    );
  }
  return (
    <TableContainer className="fgis-table">
      <div className="fgis-table-search">
        <TextField
          type="search"
          size="small"
          label="Поиск на текущей странице"
          placeholder="Номер, заявитель, изготовитель или продукция"
          {...control('query')}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchRounded fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        <span role="status">
          {hasFilters &&
            (visible.length
              ? `Найдено ${visible.length} из ${rows.length}`
              : 'На этой странице ничего не найдено')}
        </span>
        <div className="fgis-table-tools">
          <Button
            size="small"
            disabled={!hasFilters && !sort}
            onClick={() => {
              setFilters(emptyFilters);
              setSort(null);
            }}
          >
            Сбросить
          </Button>
          <Button
            size="small"
            startIcon={<FilterListRounded />}
            aria-expanded={filtersOpen}
            aria-controls="fgis-list-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            Фильтры
          </Button>
        </div>
      </div>
      <div className="fgis-grid-layout">
        <aside
          id="fgis-list-filters"
          className="fgis-list-filters"
          hidden={!filtersOpen}
          aria-label="Фильтры текущей страницы"
        >
          <strong>На текущей странице</strong>
          <div className="fgis-narrow-controls">
            {searchColumns.map(columnSearch)}
            <label>
              Сортировка
              <select
                value={sort ? `${sort.key}:${sort.direction}` : ''}
                onChange={(event) => {
                  const [key, direction] = event.target.value.split(':');
                  setSort(
                    key
                      ? { key: key as Column, direction: direction === 'asc' ? 'asc' : 'desc' }
                      : null,
                  );
                }}
              >
                <option value="">Как во ФГИС</option>
                {columns.flatMap(({ key, label }) => [
                  <option key={key + '-asc'} value={key + ':asc'}>
                    {label} ↑
                  </option>,
                  <option key={key + '-desc'} value={key + ':desc'}>
                    {label} ↓
                  </option>,
                ])}
              </select>
            </label>
          </div>
          {(['status', 'flags'] as const).map((key) => (
            <label key={key}>
              {key === 'status' ? 'Статус' : 'Отметка ФГИС'}
              <select {...control(key)}>
                <option value="">Все</option>
                {[...new Set(data.map((row) => row[key]).filter(Boolean))].map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(['registered', 'expires'] as const).map((key) => (
            <fieldset key={key}>
              <legend>{key === 'registered' ? 'Дата регистрации' : 'Окончание действия'}</legend>
              <label>
                С<input type="date" max={filters[`${key}To`]} {...control(`${key}From`)} />
              </label>
              <label>
                По
                <input type="date" min={filters[`${key}From`]} {...control(`${key}To`)} />
              </label>
            </fieldset>
          ))}
        </aside>
        <Table aria-label="Декларации ФГИС" size="small">
          <TableHead>
            <TableRow>
              {columns.map(({ key, label, width }) => {
                const active = sort?.key === key;
                const field = searchColumns.find((item) => item === key);
                return (
                  <TableCell
                    key={key}
                    width={width}
                    sortDirection={active ? sort.direction : false}
                  >
                    <span className="fgis-column-title">{label}</span>
                    <TableSortLabel
                      active={active}
                      direction={active ? sort.direction : 'asc'}
                      aria-label={`Сортировать на текущей странице по столбцу «${label}»`}
                      onClick={() =>
                        setSort(
                          !active
                            ? { key, direction: 'asc' }
                            : sort.direction === 'asc'
                              ? { key, direction: 'desc' }
                              : null,
                        )
                      }
                    >
                      {label}
                    </TableSortLabel>
                    <div className="fgis-column-filter">{field && columnSearch(field)}</div>
                  </TableCell>
                );
              })}
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.map((row, index) => {
              const { id, number, applicant, inn, manufacturer, product, status } = row;
              return (
                <TableRow key={id || `row-${index}`} hover>
                  <TableCell data-label="Статус">
                    {status ? <span className="fgis-status">{status}</span> : '—'}
                    {row.flags && <div className="fgis-subline">{row.flags}</div>}
                  </TableCell>
                  <TableCell data-label="Номер декларации">
                    <div>{number || '—'}</div>
                    {validId(id) ? (
                      <Button
                        className="fgis-open"
                        aria-label={`Открыть декларацию ${id}`}
                        disabled={disabled}
                        size="small"
                        onClick={() => onOpen(id)}
                      >
                        ID {id}
                      </Button>
                    ) : (
                      id && <div className="fgis-subline">ID {id}</div>
                    )}
                  </TableCell>
                  <TableCell data-label="Дата регистрации">{date(row.registered)}</TableCell>
                  <TableCell data-label="Окончание действия">{date(row.expires)}</TableCell>
                  <TableCell data-label="Заявитель">
                    {applicant || '—'}
                    {inn && <div className="fgis-subline">ИНН {inn}</div>}
                  </TableCell>
                  <TableCell data-label="Изготовитель">{manufacturer || '—'}</TableCell>
                  <TableCell data-label="Продукция">
                    <span className="fgis-product" title={product}>
                      {product || '—'}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </TableContainer>
  );
}
