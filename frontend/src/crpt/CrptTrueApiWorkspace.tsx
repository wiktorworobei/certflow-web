import { useEffect, useState } from 'react';
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Tab,
  Tabs,
  TextField,
} from '@mui/material';
import { participantsApiService } from '../marking/lib/honest-sign/participantsApiService';
import {
  normalizeDataMatrixCode,
  toTrueApiInformationCode,
} from '../marking/lib/honest-sign/codeNormalization';
import { PRODUCT_GROUP_LABELS } from '../marking/components/honest-sign/constants';
import { CatalogErrorDetails } from '../marking/components/honest-sign/CatalogErrorDetails';
import type { CrptEnvironment } from './environment';
import { CrptExports } from './CrptExports';
import { ProviderResult } from './ProviderResult';
import { providerId, readUpd, trueApi, type ProviderRow } from './trueApi';

type Props = {
  companyId: string;
  environment: CrptEnvironment;
  onUnsavedChange: (dirty: boolean) => void;
};
const sections = {
  codes: 'Поиск КИ',
  history: 'История кода',
  eaeu: 'Проверка ЕАЭС',
  documents: 'Документ ГИС МТ',
  edo: 'ЭДО',
  upd: 'Проверка УПД',
  exports: 'Выгрузки',
};
type Section = keyof typeof sections;

export function CrptTrueApiWorkspace({ companyId, environment, onUnsavedChange }: Props) {
  const [section, setSection] = useState<Section>('codes');
  const [group, setGroup] = useState('');
  const [dirty, setDirty] = useState(false);
  const busy = useIsMutating() > 0;
  const groups = useQuery({
    queryKey: ['suz-groups', companyId, environment],
    queryFn: () => participantsApiService.getParticipantProductGroups(),
  });
  const selected = groups.data?.includes(group) ? group : (groups.data?.[0] ?? '');
  const requiresGroup = !['upd', 'history'].includes(section);
  useEffect(() => {
    onUnsavedChange(dirty);
    return () => onUnsavedChange(false);
  }, [dirty, onUnsavedChange]);
  const change = (apply: () => void) => {
    if (busy || (dirty && !window.confirm('Закрыть текущую форму и сбросить введённые данные?')))
      return;
    setDirty(false);
    apply();
  };
  return (
    <div className="crpt-suz">
      <Tabs
        value={section}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label="Инструменты ГИС МТ"
        onChange={(_, value: Section) => change(() => setSection(value))}
      >
        {Object.entries(sections).map(([key, title]) => (
          <Tab key={key} value={key} label={title} disabled={busy} />
        ))}
      </Tabs>
      <section className="crpt-panel">
        {requiresGroup && (
          <>
            {groups.isPending && <LinearProgress />}
            {groups.isError && (
              <Alert
                severity="error"
                action={<Button onClick={() => void groups.refetch()}>Повторить</Button>}
              >
                {groups.error.message}
              </Alert>
            )}
            {groups.isSuccess && !selected && (
              <Alert severity="info">У участника нет подключённых товарных групп.</Alert>
            )}
            {selected && (
              <TextField
                select
                size="small"
                label="Товарная группа"
                value={selected}
                disabled={busy}
                sx={{ width: 'min(100%, 440px)', mb: 2 }}
                onChange={(e) => change(() => setGroup(e.target.value))}
              >
                {groups.data?.map((item) => (
                  <MenuItem key={item} value={item}>
                    {PRODUCT_GROUP_LABELS[item] ?? item}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </>
        )}
        {section === 'exports'
          ? selected && <CrptExports key={selected} productGroup={selected} onDirty={setDirty} />
          : (!requiresGroup || selected) && (
              <ToolForm
                key={section + (requiresGroup ? selected : '')}
                section={section}
                productGroup={selected}
                onDirty={setDirty}
              />
            )}
      </section>
    </div>
  );
}

function ToolForm({
  section,
  productGroup,
  onDirty,
}: {
  section: Exclude<Section, 'exports'>;
  productGroup: string;
  onDirty: (dirty: boolean) => void;
}) {
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [country, setCountry] = useState(112);
  const [status, setStatus] = useState('');
  const [gtin, setGtin] = useState('');
  const [checkPermits, setCheckPermits] = useState(false);
  const [upd, setUpd] = useState<{ id: string; content: string }>();
  const [page, setPage] = useState('1');
  const scope = { productGroup };
  const upload = useMutation({
    mutationFn: readUpd,
    onSuccess: (data) => {
      setUpd(data);
      setId(data.id);
      onDirty(true);
    },
  });
  const result = useMutation({
    mutationFn: async (action: string): Promise<ProviderRow> => {
      switch (action) {
        case 'search':
        case 'next':
          return trueApi('codes/search', undefined, {
            ...scope,
            gtin: gtin.trim() || undefined,
            status: status.trim().toUpperCase() || undefined,
            ...(action === 'next' ? cursor : {}),
          });
        case 'history':
          return trueApi('codes/history', undefined, { code: toTrueApiInformationCode(code) });
        case 'authenticity':
          return trueApi('eaeu/authenticity', undefined, {
            ...scope,
            code: normalizeDataMatrixCode(code),
            country,
          });
        case 'check':
          return trueApi('eaeu/export-check', undefined, {
            ...scope,
            country,
            codes: code
              .split(/\r?\n/)
              .filter((x) => x.trim())
              .map(toTrueApiInformationCode),
          });
        case 'body':
          return trueApi('documents/' + providerId(id) + '/body', {
            ...scope,
            page: Number(page),
            limit: 1000,
          });
        case 'codes':
          return trueApi('documents/' + providerId(id) + '/codes', scope);
        case 'receipt':
          return trueApi('edo/' + providerId(id) + '/receipt', scope);
        case 'reprocess':
          return trueApi('edo/' + providerId(id) + '/reprocess', scope, {});
        case 'validate':
          return trueApi('upd/validate', undefined, { ...upd, checkPermits });
        case 'status':
          return trueApi('upd/' + providerId(id) + '/status');
        default:
          throw new Error('Выберите операцию.');
      }
    },
    onSuccess: () => onDirty(false),
  });
  const cursor: ProviderRow | undefined = result.data?.nextCursor as ProviderRow | undefined;
  const busy = result.isPending || upload.isPending;
  const error = result.error ?? upload.error;
  const action = (name: string, label: string, disabled = false, confirm?: string) => (
    <Button
      disabled={busy || disabled}
      variant={confirm ? 'outlined' : 'contained'}
      onClick={() => {
        if (!confirm || window.confirm(confirm)) result.mutate(name);
      }}
    >
      {label}
    </Button>
  );
  return (
    <div className="space-y-4">
      <fieldset
        disabled={busy}
        className="space-y-4 min-w-0"
        onChange={() => {
          result.reset();
          onDirty(true);
        }}
      >
        {section === 'codes' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="GTIN"
                size="small"
                value={gtin}
                onChange={(e) => setGtin(e.target.value)}
                inputProps={{ maxLength: 14, inputMode: 'numeric' }}
              />
              <TextField
                label="Статус КИ"
                size="small"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                placeholder="INTRODUCED"
              />
            </div>
            <div className="crpt-toolbar">
              {action('search', 'Найти коды')}
              {cursor && action('next', 'Следующая страница')}
            </div>
          </>
        )}
        {section === 'history' && (
          <>
            <TextField
              fullWidth
              size="small"
              label="КИ или код маркировки"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            {action('history', 'Показать движение', !code.trim())}
          </>
        )}
        {section === 'eaeu' && (
          <>
            <TextField
              select
              label="Страна ЕАЭС"
              size="small"
              fullWidth
              disabled={busy}
              value={country}
              onChange={(e) => {
                setCountry(Number(e.target.value));
                result.reset();
              }}
            >
              <MenuItem value={112}>Беларусь</MenuItem>
              <MenuItem value={398}>Казахстан</MenuItem>
              <MenuItem value={51}>Армения</MenuItem>
              <MenuItem value={417}>Кыргызстан</MenuItem>
            </TextField>
            <TextField
              multiline
              minRows={4}
              fullWidth
              label="Коды"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              helperText="Для проверки подлинности введите один полный КМ из Беларуси или Казахстана. Для проверки вывоза укажите до 1000 КИ, по одному в строке."
            />
            <div className="crpt-toolbar">
              {action(
                'authenticity',
                'Проверить подлинность',
                !code.trim() ||
                  code.trim().includes('\n') ||
                  !(country === 112 || (country === 398 && productGroup === 'shoes')),
              )}
              {action('check', 'Проверить возможность вывоза', !code.trim())}
            </div>
          </>
        )}
        {['documents', 'edo', 'upd'].includes(section) && (
          <>
            {section === 'upd' && (
              <div className="crpt-toolbar">
                <Button component="label" variant="outlined" disabled={busy}>
                  Загрузить XML УПД
                  <input
                    hidden
                    type="file"
                    accept=".xml"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) {
                        setUpd(undefined);
                        setId('');
                        upload.mutate(file);
                      }
                    }}
                  />
                </Button>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={checkPermits}
                      onChange={(_, value) => setCheckPermits(value)}
                    />
                  }
                  label="Проверить разрешительные документы"
                />
              </div>
            )}
            <TextField
              fullWidth
              size="small"
              label={section === 'documents' ? 'Идентификатор документа' : 'ИдФайл'}
              value={id}
              helperText={
                section === 'edo'
                  ? 'Для фиксации укажите полный идентификатор с префиксом FIX_.'
                  : section === 'upd'
                    ? 'Выберите исходный XML в Windows-1251 или укажите ИдФайл для проверки статуса.'
                    : undefined
              }
              onChange={(e) => setId(e.target.value)}
            />
            <div className="crpt-toolbar">
              {section === 'documents' && (
                <>
                  <TextField
                    type="number"
                    label="Страница"
                    value={page}
                    onChange={(e) => setPage(e.target.value)}
                    size="small"
                    inputProps={{ min: 1 }}
                    sx={{ width: 114 }}
                  />
                  {action('body', 'Открыть документ', !id.trim() || Number(page) < 1)}
                  {action('codes', 'Получить коды', !id.trim())}
                </>
              )}
              {section === 'edo' && (
                <>
                  {action('receipt', 'Получить квитанцию', !id.trim())}
                  {action(
                    'reprocess',
                    'Повторить обработку',
                    !id.trim(),
                    'Повторно отправить на обработку исходящий документ ' + id + '?',
                  )}
                </>
              )}
              {section === 'upd' && (
                <>
                  {action('validate', 'Отправить на проверку', !upd || upd.id !== id)}
                  {action('status', 'Узнать статус', !id.trim())}
                </>
              )}
            </div>
          </>
        )}
      </fieldset>
      {busy && <LinearProgress />}
      {error && (
        <Alert severity="error">
          {error.message}
          <CatalogErrorDetails error={error} />
        </Alert>
      )}
      {result.data && <ProviderResult data={result.data} />}
    </div>
  );
}
