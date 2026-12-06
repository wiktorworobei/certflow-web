import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { FileOpenOutlined } from '@mui/icons-material';
import { invoke, isDesktop } from './desktopRuntime';

export function LocalFgisButton() {
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!isDesktop) return null;
  return (
    <Stack spacing={1}>
      <Button
        variant="outlined"
        title="Импорт черновика из файла и сверка с проектом"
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
        Открыть редактор JSON
      </Button>
      {error && (
        <Alert severity="error">
          Не удалось открыть редактор. Проверьте сеанс ЗNAK и повторите попытку.
        </Alert>
      )}
    </Stack>
  );
}
