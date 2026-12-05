import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { FileOpenOutlined } from '@mui/icons-material';
import { invoke, isDesktop } from './desktopRuntime';

export function LocalFgisButton({ compact = false }: { compact?: boolean }) {
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!isDesktop) return null;
  return (
    <Stack spacing={1}>
      <Button
        variant={compact ? 'text' : 'outlined'}
        size={compact ? 'small' : 'medium'}
        aria-label="ФГИС и JSON без входа в проект"
        title="ФГИС и JSON без входа в проект"
        sx={compact ? { whiteSpace: 'nowrap', fontSize: 12, px: 0.5 } : undefined}
        disabled={busy}
        startIcon={<FileOpenOutlined />}
        onClick={async () => {
          setError(false);
          setBusy(true);
          try {
            await invoke('open_local_editor');
          } catch {
            setError(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        {compact ? 'ФГИС и JSON' : 'ФГИС и JSON без входа в проект'}
      </Button>
      {error && <Alert severity="error">Не удалось открыть локальное окно ФГИС.</Alert>}
    </Stack>
  );
}
