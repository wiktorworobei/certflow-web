import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import { assertMarkingScope, captureMarkingScope } from '../marking/lib/workspace-scope';
import { downloadFile } from './spreadsheet';
import { codesCsv, getSuzReceivingProducts, type SuzOrder } from './suz';
import { suzApi } from './suzApi';

type Props = {
  order: SuzOrder;
  busy: boolean;
  run: (fn: () => Promise<void>) => void;
  error: string;
  onClose: () => void;
};

type Download = { gtin: string; name: string; codes: string[] };

export function SuzMultiDownload({ order, busy, run, error, onClose }: Props) {
  const [lines, setLines] = useState(() =>
    getSuzReceivingProducts(order).map((product) => ({
      gtin: product.gtin!,
      max: Math.min(product.availableCodes ?? 10000, 10000),
      amount: '',
    })),
  );
  const [files, setFiles] = useState<Download[]>([]);
  const [started, setStarted] = useState(false);
  const selected = lines.filter((line) => line.amount !== '');
  const valid =
    selected.length > 0 &&
    selected.every(
      (line) =>
        /^[0-9]+$/.test(line.amount) && Number(line.amount) > 0 && Number(line.amount) <= line.max,
    );
  const receive = () =>
    run(async () => {
      const scope = captureMarkingScope();
      setStarted(true);
      for (const { gtin, amount } of selected) {
        assertMarkingScope(scope);
        const result = await suzApi.codes({
          requestId: crypto.randomUUID(),
          orderId: order.orderId,
          gtin,
          quantity: Number(amount),
        });
        assertMarkingScope(scope);
        const codes = result.codes;
        if (result.state !== 'Accepted' || !codes?.length)
          throw new Error(result.message || 'Проверьте выданные блоки по GTIN ' + gtin);
        let name = gtin;
        try {
          const card = await suzApi.catalogItem(gtin, false);
          const title = card.name
            .trim()
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
            .slice(0, 130);
          if (card.gtin === gtin && title && !/archiv/i.test(card.status)) name += ' - ' + title;
        } catch {
          // The issued block remains available if the optional catalog lookup failed.
        }
        assertMarkingScope(scope);
        setFiles((previous) => [...previous, { gtin, name, codes }]);
        if (codes.length !== Number(amount))
          throw new Error(gtin + ' — получено ' + codes.length + ' из ' + amount + ' кодов.');
      }
    });
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <DialogTitle>Получить коды для нескольких GTIN</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {!started && (
            <>
              <p>
                Укажите количество новых кодов для нужных позиций. Пустые строки будут пропущены.
              </p>
              {lines.map((line, index) => (
                <TextField
                  key={line.gtin}
                  size="small"
                  label={line.gtin}
                  helperText={'От 1 до ' + line.max}
                  value={line.amount}
                  inputProps={{ inputMode: 'numeric' }}
                  onChange={(event) =>
                    setLines((previous) =>
                      previous.map((entry, i) =>
                        i === index ? { ...entry, amount: event.target.value } : entry,
                      ),
                    )
                  }
                />
              ))}
            </>
          )}
          {started && (
            <p>
              Сохранено блоков — {files.length} из {selected.length}. Полученные файлы доступны в
              документах с кодами.
            </p>
          )}
          {error && (
            <Alert severity="warning">
              {error} Выдача остановлена. Перед новым запросом проверьте выданные блоки.
            </Alert>
          )}
          {files.map((file) => (
            <Button
              key={file.gtin}
              onClick={() =>
                downloadFile(file.name + '.csv', codesCsv(file.codes), 'text/csv;charset=utf-8')
              }
            >
              Скачать {file.name}.csv · {file.codes.length} кодов
            </Button>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>
          Закрыть
        </Button>
        {!started && (
          <Button variant="contained" disabled={busy || !valid} onClick={receive}>
            Получить новые блоки
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
