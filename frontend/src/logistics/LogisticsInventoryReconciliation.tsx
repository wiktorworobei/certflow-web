import { useId, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TablePagination,
  TextField,
  Typography,
} from '@mui/material';
import { DownloadRounded } from '@mui/icons-material';
import { ErrorState, useWorkspace } from '../common';
import { exportSheet } from '../crpt/spreadsheet';
import { dateTime } from '../types';
import {
  logisticsApi,
  type LogisticsInventoryReconciliationResult,
  type LogisticsWarehouse,
} from './logisticsApi';

const maxCodes = 30_000;
const pageSize = 25;
const numberFormat = new Intl.NumberFormat('ru-RU');

const differenceColumns = ['Код маркировки', 'GTIN', 'По учёту', 'Фактически', 'Повторные сканы'];

function totals(result: LogisticsInventoryReconciliationResult): [string, number][] {
  return [
    ['По учёту', result.expectedCount],
    ['Фактически', result.countedCount],
    ['Совпало', result.matchedCount],
    ['Не найдено на складе', result.missingCount],
    ['Не числится на складе', result.unexpectedCount],
    ['Повторные сканы', result.duplicateScanCount],
  ];
}

function downloadReport(result: LogisticsInventoryReconciliationResult, firmName: string) {
  exportSheet(
    `ЗNAK-инвентаризация-${result.checkedAt.slice(0, 10)}.xlsx`,
    [
      ['Ведомость инвентаризации', '', '', '', ''],
      ['Компания', firmName],
      ['Склад', result.warehouse.name],
      ['Код склада', result.warehouse.code],
      ['Время сверки', result.checkedAt],
      ...totals(result).map(([label, count]) => [label, String(count)]),
      [],
      differenceColumns,
      ...result.differences.map((row) => [
        row.code,
        row.gtin,
        String(row.expected),
        String(row.counted),
        String(row.duplicateScans),
      ]),
    ],
    'Инвентаризация',
  );
}

function focusResult(heading: HTMLElement | null) {
  heading?.focus();
}

function ReconciliationResult({ result }: { result: LogisticsInventoryReconciliationResult }) {
  const [page, setPage] = useState(0);
  const differences = result.differences.slice(page * pageSize, (page + 1) * pageSize);

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h6" component="h3" tabIndex={-1} ref={focusResult}>
          Результат сверки
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {result.warehouse.name} · {dateTime(result.checkedAt)}
        </Typography>
      </Box>
      <Box
        component="dl"
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))' },
          gap: 1.5,
        }}
      >
        {totals(result).map(([label, count]) => (
          <Box
            key={label}
            sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}
          >
            <Typography component="dt" variant="body2" color="text.secondary">
              {label}
            </Typography>
            <Typography component="dd" variant="h6" sx={{ m: 0 }}>
              {numberFormat.format(count)}
            </Typography>
          </Box>
        ))}
      </Box>
      {!result.missingCount && !result.unexpectedCount && (
        <Alert severity="success">Фактические остатки совпали с учётными.</Alert>
      )}
      {differences.length > 0 && (
        <Box>
          <div className="logistics-table-wrap responsive-table">
            <table
              className="logistics-table logistics-stock-table"
              aria-label="Расхождения по кодам"
            >
              <thead>
                <tr>
                  {differenceColumns.map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {differences.map((row) => (
                  <tr key={row.code}>
                    <td className="responsive-table-title">
                      <code>{row.code}</code>
                    </td>
                    <td data-label="GTIN">{row.gtin}</td>
                    <td data-label="По учёту">{row.expected}</td>
                    <td data-label="Фактически">{row.counted}</td>
                    <td data-label="Повторные сканы">{row.duplicateScans}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.differences.length > pageSize && (
            <TablePagination
              component="div"
              count={result.differences.length}
              page={page}
              rowsPerPage={pageSize}
              rowsPerPageOptions={[]}
              onPageChange={(_, next) => setPage(next)}
              labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
              getItemAriaLabel={(type) =>
                type === 'next' ? 'Следующая страница' : 'Предыдущая страница'
              }
            />
          )}
        </Box>
      )}
    </Stack>
  );
}

interface Props {
  warehouses: LogisticsWarehouse[];
  initialWarehouseId: string;
  onClose: () => void;
}

export function LogisticsInventoryReconciliation({
  warehouses,
  initialWarehouseId,
  onClose,
}: Props) {
  const titleId = useId();
  const { firmId, firm } = useWorkspace();
  const [warehouseId, setWarehouseId] = useState(() => {
    if (warehouses.some((warehouse) => warehouse.id === initialWarehouseId))
      return initialWarehouseId;
    return warehouses.length === 1 ? warehouses[0].id : '';
  });
  const [codeText, setCodeText] = useState('');
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [reconcile, { data: result, error, isLoading, reset }] =
    logisticsApi.useReconcileLogisticsInventoryMutation();
  const codes = useMemo(
    () =>
      codeText
        .replace(/^\uFEFF/, '')
        .split(/\r\n|\n|\r/)
        .filter((line) => line.trim()),
    [codeText],
  );
  const exceedsLimit = codes.length > maxCodes;
  const canCheck =
    !!warehouseId && !isLoading && !exceedsLimit && (codes.length > 0 || confirmEmpty);

  function resetCheck() {
    setConfirmEmpty(false);
    reset();
  }

  return (
    <Dialog
      open
      onClose={isLoading ? undefined : onClose}
      fullWidth
      maxWidth="md"
      aria-labelledby={titleId}
    >
      <DialogTitle id={titleId}>Инвентаризация</DialogTitle>
      <DialogContent aria-busy={isLoading}>
        {result ? (
          <ReconciliationResult result={result} />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Склад"
              select
              value={warehouseId}
              autoFocus={!warehouseId}
              size="small"
              disabled={isLoading}
              onChange={(event) => {
                setWarehouseId(event.target.value);
                resetCheck();
              }}
            >
              <MenuItem value="" disabled>
                Выберите склад
              </MenuItem>
              {warehouses.map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Фактические коды маркировки"
              value={codeText}
              autoFocus={!!warehouseId}
              multiline
              minRows={6}
              maxRows={12}
              disabled={isLoading}
              error={exceedsLimit}
              inputProps={{ autoComplete: 'off', autoCapitalize: 'none', spellCheck: false }}
              helperText={
                exceedsLimit
                  ? `За одну сверку можно проверить до ${numberFormat.format(maxCodes)} кодов.`
                  : 'Сканируйте с переносом строки или вставьте список, по одному коду в строке.'
              }
              onChange={(event) => {
                setCodeText(event.target.value);
                resetCheck();
              }}
            />
            {codes.length > 0 && (
              <Typography variant="body2" color="text.secondary">
                Строк с кодами · {numberFormat.format(codes.length)}
              </Typography>
            )}
            {warehouseId && codes.length === 0 && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={confirmEmpty}
                    onChange={(event) => setConfirmEmpty(event.target.checked)}
                  />
                }
                label="Подтверждаю, что склад пуст"
                disabled={isLoading}
              />
            )}
            {error && <ErrorState error={error} />}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Button onClick={onClose} disabled={isLoading}>
          Закрыть
        </Button>
        {result ? (
          <>
            <Button onClick={resetCheck}>Изменить пересчёт</Button>
            <Button
              variant="contained"
              startIcon={<DownloadRounded />}
              onClick={() => downloadReport(result, firm?.name ?? '')}
            >
              Скачать ведомость
            </Button>
          </>
        ) : (
          <Button
            variant="contained"
            disabled={!canCheck}
            onClick={() => void reconcile({ firmId, warehouseId, codes })}
          >
            {isLoading ? 'Сверяем…' : 'Сверить остатки'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
