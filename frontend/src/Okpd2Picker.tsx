import { useEffect, useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, DialogActions, DialogContent, DialogTitle, IconButton, InputAdornment, LinearProgress, Link, List, ListItemButton, MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { CheckCircleOutlineRounded, CloseRounded, MenuBookOutlined, SearchRounded } from '@mui/icons-material';
import { dateTime, errorMessage } from './types';
import { okpd2Api, type Okpd2Code } from './okpd2Api';
import { ClassifierPickerDialog } from './ClassifierPickerDialog';
import { useInsideMarkingDialog } from '@marking/components/ui/dialog';
import { loadLocalOkpd2, searchLocalOkpd2 } from './classifiers/okpd2';
import type { Okpd2Level } from './classifiers/okpd2Format';

interface BaseProps {
  firmId: string; value: string; productName?: string; disabled?: boolean;
  inDeclaration?: boolean;
}
type PickerCode = Pick<Okpd2Code, 'code' | 'name' | 'value'> & Partial<Pick<Okpd2Code, 'section'>>;
type Props = BaseProps & (
  | { catalogOptions?: undefined; fromClassifier?: never; localCatalog?: false; onSelect: (code: Okpd2Code) => void }
  | { catalogOptions: readonly PickerCode[]; fromClassifier?: boolean; localCatalog?: false; onSelect: (code: PickerCode) => void }
  | { localCatalog: true; catalogOptions?: never; fromClassifier?: never; level?: Okpd2Level; onSelect?: (code: PickerCode) => void }
);

const normalizeSearch = (value: string) => value.trim().toLocaleLowerCase('ru-RU').replaceAll('ё', 'е');

export function Okpd2Picker(props: Props) {
  const { firmId, disabled = false } = props;
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [firmId, disabled]);
  return <>
    <Button type="button" size="small" variant="outlined" startIcon={<MenuBookOutlined/>} disabled={disabled} onClick={() => setOpen(true)}>Подобрать код ОКПД2</Button>
    {open && <Okpd2Dialog key={firmId} {...props} onClose={() => setOpen(false)}/>}
  </>;
}

function Okpd2Dialog(props: Props & { onClose: () => void }) {
  const { firmId, value, productName, catalogOptions, fromClassifier, onClose } = props;
  const localCatalog = props.localCatalog === true;
  const local = localCatalog || catalogOptions !== undefined;
  const referenceOnly = localCatalog && !props.onSelect;
  const titleId = useId(); const theme = useTheme(); const mobile = useMediaQuery(theme.breakpoints.down('sm'));
  const nested = useInsideMarkingDialog();
  const Option = nested ? 'option' : MenuItem;
  const initialQuery = localCatalog ? (value.trim() || productName?.trim().slice(0, 300) || '') : local ? '' : value.trim();
  const [query, setQuery] = useState(initialQuery);
  const [debounced, setDebounced] = useState(value.trim());
  const [section, setSection] = useState(''); const [exact, setExact] = useState(false);
  const [selectedKey, setSelectedKey] = useState(local || props.inDeclaration ? value.trim() : '');
  const classifier = useQuery({ queryKey: ['local-okpd2'], queryFn: loadLocalOkpd2, enabled: localCatalog, staleTime: Infinity, retry: false });
  const settings = okpd2Api.useOkpd2SettingsQuery(firmId, { skip: local, refetchOnMountOrArgChange: true });
  const available = localCatalog ? Boolean(classifier.data) : local || settings.currentData?.isConfigured === true;
  useEffect(() => {
    if (local) return;
    const timer = window.setTimeout(() => setDebounced(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [local, query]);
  const waiting = query.trim() !== debounced;
  const search = okpd2Api.useOkpd2SearchQuery({ firmId, query: debounced, section: exact ? '' : section, exact }, { skip: local || !available || waiting || !debounced });
  const data = !local && available && !waiting && !!debounced ? search.currentData : undefined;
  const loading = !local && available && (waiting || (!!debounced && search.isFetching));
  const searchError = !local && available && !waiting && !!debounced ? search.error : undefined;
  const normalized = normalizeSearch(query);
  const digits = /^[\d.\s]+$/u.test(normalized) ? normalized.replace(/\D/gu, '') : '';
  const words = normalized.split(/\s+/u);
  const filteredOptions = normalized ? catalogOptions?.filter(code => {
    if (digits) return code.code.replace(/\D/gu, '').includes(digits);
    const text = normalizeSearch(`${code.code} ${code.name}`);
    return words.every(word => text.includes(word));
  }) : catalogOptions;
  const level = props.localCatalog ? props.level : undefined;
  const classifierItems = useMemo(() => classifier.data ? searchLocalOkpd2(classifier.data, query, level) : undefined, [classifier.data, query, level]);
  const items: readonly PickerCode[] | undefined = localCatalog ? classifierItems : filteredOptions ?? data?.items;
  const itemKey = (code: PickerCode) => local ? code.value : code.code;
  const selected = items?.find(code => itemKey(code) === selectedKey);
  function changeQuery(next: string) { setQuery(next); setSelectedKey(''); }
  function apply() {
    if (props.disabled || !selected) return;
    if (props.localCatalog) props.onSelect?.(selected);
    else if (props.catalogOptions) props.onSelect(selected);
    else {
      const code = data?.items.find(item => item.code === selected.code);
      if (code) props.onSelect(code);
    }
    onClose();
  }
  return <ClassifierPickerDialog onClose={onClose} maxWidth="md" mobile={mobile} titleId={titleId} title={
    <DialogTitle id={`${titleId}-heading`} sx={{ pr: 7 }}>
      <Stack direction="row" alignItems="center" spacing={1}><MenuBookOutlined color="primary"/><span id={titleId}>Подбор кода ОКПД2</span></Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: .75 }}>
        {local
          ? localCatalog || fromClassifier ? 'Коды из классификатора ОКПД2.' : 'Коды из списка Национального каталога.'
          : 'Найдите продукцию в справочнике DaData и выберите подходящий код.'}
      </Typography>
      <IconButton aria-label="Закрыть подбор ОКПД2" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRounded/></IconButton>
    </DialogTitle>}>
    <DialogContent dividers sx={{ p: { xs: 2, sm: 3 } }}>
      {!local && settings.isFetching && !settings.currentData && <LinearProgress aria-label="Проверка подключения DaData"/>}
      {!local && settings.error && <Alert severity="error" action={<Button color="inherit" onClick={() => void settings.refetch()}>Повторить</Button>}>{errorMessage(settings.error)}</Alert>}
      {localCatalog && classifier.isFetching && <LinearProgress aria-label="Загрузка справочника ОКПД2"/>}
      {localCatalog && classifier.isError && <Alert severity="error" action={<Button color="inherit" onClick={() => void classifier.refetch()}>Повторить</Button>}>Не удалось загрузить справочник ОКПД2.</Alert>}
      {!local && settings.currentData?.isConfigured === false && <Alert severity="info" sx={{ mb: 2 }}>
        {settings.currentData.enabled ? <>Добавьте API-ключ DaData в <Link href="#/settings" target={nested ? '_blank' : undefined} rel={nested ? 'noreferrer' : undefined} onClick={onClose}>настройках</Link>.</> : 'Поиск DaData отключён администратором сервера.'} Код ОКПД2 можно ввести вручную в поле продукции.
      </Alert>}
      <Stack spacing={1.5} sx={{ mt: 1, mb: 2 }}>
        <TextField autoFocus fullWidth label="Код или название продукции" placeholder={local ? undefined : 'Например: калоши или 95.23.10.133'} value={query} disabled={!available}
          onChange={event => changeQuery(event.target.value)} inputProps={{ maxLength: 300 }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!local) setDebounced(query.trim()); } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded/></InputAdornment>,
            endAdornment: query ? <InputAdornment position="end"><IconButton size="small" aria-label="Очистить поиск ОКПД2" onClick={() => changeQuery('')}><CloseRounded/></IconButton></InputAdornment> : undefined }}/>
        {!local && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField select label="Способ поиска" value={exact ? 'exact' : 'suggest'} disabled={!available} sx={{ flex: 1, minWidth: 0 }} SelectProps={{ native: nested }}
            onChange={event => { setExact(event.target.value === 'exact'); setSelectedKey(''); }}>
            <Option value="suggest">По коду или названию</Option><Option value="exact">Точный код</Option>
          </TextField>
          <TextField select label="Раздел ОКПД2" value={section} disabled={!available || exact} sx={{ flex: 1, minWidth: 0 }} SelectProps={{ displayEmpty: true, native: nested }} InputLabelProps={{ shrink: true }}
            onChange={event => { setSection(event.target.value); setSelectedKey(''); }}>
            <Option value="">Все разделы</Option>
            {Array.from('ABCDEFGHIJKLMNOPQRSTU').map(letter => <Option key={letter} value={letter}>Раздел {letter}</Option>)}
          </TextField>
        </Stack>}
        {!local && !!productName?.trim() && <Button type="button" variant="outlined" disabled={!available} sx={{ alignSelf: 'flex-start' }} onClick={() => { setExact(false); changeQuery(productName.trim().slice(0, 300)); }}>Искать по названию продукции</Button>}
      </Stack>
      <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 1.5 }}>
        {loading ? 'Ищем коды…' : localCatalog && !query.trim() ? 'Введите код или название продукции' : local ? `Показано: ${items?.length ?? 0}` : data ? `Получено подсказок: ${data.items.length}` : 'Введите код или название продукции'}
      </Typography>
      <Box sx={{ height: 3 }}>{loading && <LinearProgress aria-label="Поиск кодов ОКПД2"/>}</Box>
      {searchError && <Alert severity="error" sx={{ my: 1.5 }} action={<Button color="inherit" onClick={() => void search.refetch()}>Повторить</Button>}>{errorMessage(searchError)}</Alert>}
      {!loading && !searchError && items?.length === 0 && (!localCatalog || query.trim()) && <Alert severity="info">
        {local ? 'Ничего не найдено. Уточните код или название продукции.' : 'Ничего не найдено. Уточните код, название или раздел продукции.'}
      </Alert>}
      <List aria-label="Найденные коды ОКПД2" disablePadding sx={{ maxHeight: { xs: 280, sm: 340 }, overflowY: 'auto', borderRadius: 2 }}>
        {!loading && !searchError && items?.map(code => <ListItemButton key={itemKey(code)} selected={selected === code} aria-pressed={selected === code}
          onClick={() => setSelectedKey(itemKey(code))} sx={{ gap: 1.5, py: 1.5, alignItems: 'flex-start', borderBottom: '1px solid', borderColor: 'divider' }}>
          <CheckCircleOutlineRounded color={selected === code ? 'primary' : 'disabled'} sx={{ mt: .25 }}/>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="div" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{code.code}</Typography>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{code.name}</Typography>
            {props.inDeclaration && code.code === value.trim() && <Typography variant="caption" color="primary" fontWeight={600} component="div">Сейчас в декларации</Typography>}
            {code.section && <Typography variant="caption" color="text.secondary">Раздел {code.section}</Typography>}
          </Box>
        </ListItemButton>)}
      </List>
      {selected && <Box component="section" aria-label="Выбранный код ОКПД2" sx={{ mt: 2, p: 2, border: '1px solid', borderColor: 'primary.main', borderRadius: 2 }}>
        <Typography fontWeight={700}>{selected.code}</Typography>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{selected.name}</Typography>
      </Box>}
      {data && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
        DaData · Получено {dateTime(data.retrievedAt)}{data.fromCache ? ' · Из кеша' : ''}. Показано до 20 подсказок; уточните запрос для других результатов.
      </Typography>}
    </DialogContent>
    <DialogActions sx={{ px: 3, py: 2, flexWrap: 'wrap', gap: 1 }}>
      <Button type="button" onClick={onClose}>{referenceOnly ? 'Закрыть' : 'Отмена'}</Button>
      {!referenceOnly && <Button type="button" variant="contained" disabled={!selected || !available || loading || !!searchError} onClick={apply}>Подставить код</Button>}
    </DialogActions>
  </ClassifierPickerDialog>;
}
