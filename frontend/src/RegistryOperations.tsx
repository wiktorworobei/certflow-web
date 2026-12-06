import { useState } from 'react';
import { Alert, Button, MenuItem, TextField, Typography } from '@mui/material';
import { CloudDownloadOutlined, DescriptionOutlined, RefreshRounded } from '@mui/icons-material';
import { Section } from './common';
import { dateTime, errorMessage } from './types';
import { downloadRegistryFile, marketplaceApi, type RegistryExport, type RegistrySection } from './marketplaceApi';
import { registrySections } from './registryLookup';

const message = (e: unknown) => e instanceof Error ? e.message : errorMessage(e);
const registryName = (key: string) => registrySections.find(([id]) => id === key.toLowerCase())?.[1] ?? key;

export function RegistryExports({ firmId }: { firmId: string }) {
  const [load, state] = marketplaceApi.useLazyRegistryManifestQuery(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [chosenDate, setChosenDate] = useState('');
  const dates = [...new Set(state.data?.deltasSinceFull?.map(x => x.coversDate).filter((date): date is string => !!date))].sort().reverse();
  const date = dates.includes(chosenDate) ? chosenDate : dates[0] ?? '';
  async function file(section: string, metadata: RegistryExport, delta: boolean) {
    setError(''); setBusy(true);
    try {
      if (!['rss', 'rds', 'reaeu'].includes(section) || delta && !/^\d{4}-\d{2}-\d{2}$/.test(metadata.coversDate ?? '')) throw new Error('В манифесте указан неизвестный реестр или дата.');
      const filename = `${section}-${delta ? `delta-${metadata.coversDate}` : 'full'}.jsonl.gz`;
      await downloadRegistryFile(firmId, `/sync/export/${filename}`, filename, metadata.sizeBytes);
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setError(message(e)); } finally { setBusy(false); }
  }
  function entry(section: RegistrySection, metadata: RegistryExport | null | undefined, delta = false) {
    return <article className="registry-export-card" key={section}><DescriptionOutlined/><h3>{registryName(section)}</h3>{metadata ? <><dl><div><dt>Записей</dt><dd>{metadata.recordCount?.toLocaleString('ru-RU') ?? '—'}</dd></div><div><dt>Размер</dt><dd>{metadata.sizeBytes == null ? '—' : `${(metadata.sizeBytes / 1024 / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ`}</dd></div></dl><Typography variant="caption" color="text.secondary">Подготовлено {metadata.generatedAt ? dateTime(metadata.generatedAt) : '—'}</Typography><details><summary>Контрольная сумма SHA-256</summary><code>{metadata.sha256 || 'Не указана'}</code></details><Button variant="outlined" startIcon={<CloudDownloadOutlined/>} disabled={busy} onClick={() => void file(section, metadata, delta)}>Скачать {delta ? 'изменения' : 'полную выгрузку'}</Button></> : <Typography color="text.secondary">Файл пока не доступен.</Typography>}</article>;
  }
  return <Section title="Полные выгрузки и изменения" subtitle="Для обновления своей базы реестров. Полные файлы могут быть большими; дельты содержат изменения за один день.">
    <div className="registry-form-actions"><Button variant="contained" startIcon={<RefreshRounded/>} disabled={state.isFetching} onClick={() => void load(firmId)}>{state.isFetching ? 'Проверяем файлы…' : state.data ? 'Обновить список файлов' : 'Получить список выгрузок'}</Button>{state.data && <span>Обновлено {state.data.updatedAt ? dateTime(state.data.updatedAt) : '—'}</span>}</div>
    {state.error && <Alert severity="error">{message(state.error)}</Alert>}{error && <Alert severity="error">{error}</Alert>}
    {state.data && <><Typography component="h3" variant="h6" sx={{ my: 2 }}>Полная база</Typography><div className="registry-export-grid">{entry('rss', state.data.rssFull)}{entry('rds', state.data.rdsFull)}{entry('reaeu', state.data.reaeuFull)}</div><div className="registry-delta-heading"><div><Typography component="h3" variant="h6">Изменения за день</Typography><Typography variant="body2" color="text.secondary">Доступные дельты за последние 7 дней.</Typography></div>{dates.length > 0 && <TextField select label="Дата изменений" value={date} onChange={e => setChosenDate(e.target.value)} sx={{ maxWidth: 240 }}>{dates.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>}</div>{dates.length ? <div className="registry-export-grid">{(['rss', 'rds', 'reaeu'] as const).map(section => entry(section, state.data?.deltasSinceFull?.find(x => x.section?.toLowerCase() === section && x.coversDate === date), true))}</div> : <Alert severity="info">В манифесте пока нет дельт.</Alert>}</>}
    <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>Стандартный лимит — 3 скачивания в день на метод. Файлы готовятся ежедневно; рекомендованное время скачивания — после 05:00.</Typography>
  </Section>;
}
