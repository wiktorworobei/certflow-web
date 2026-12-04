import { useId, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TablePagination,
  TextField,
  Typography,
} from '@mui/material';
import { PrintOutlined } from '@mui/icons-material';
import {
  GS_SEPARATOR,
  normalizeDataMatrixCode,
} from '../marking/lib/honest-sign/codeNormalization';
import { date, type Firm } from '../types';
import type { LogisticsOperation } from './logisticsApi';

const currencies = ['RUB', 'BYN', 'EUR', 'USD', 'CNY', 'KZT'];
const pageSize = 25;
const moneyFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

interface InvoiceLine {
  gtin: string;
  quantity: number;
  name: string;
  price: string;
}

interface InvoiceFields {
  number: string;
  date: string;
  seller: string;
  sellerInn: string;
  buyer: string;
  currency: string;
  payment: string;
}

function postedDate(value: string) {
  const timestamp = new Date(/(Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`);
  if (Number.isNaN(timestamp.getTime())) return '';
  const localDate = new Date(timestamp.getTime() - timestamp.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 10);
}

function invoiceLines(codes: string[]): InvoiceLine[] {
  const quantities = new Map<string, number>();
  for (const raw of codes) {
    const code = normalizeDataMatrixCode(raw).replace(/^\]d2/, '');
    const content = code.startsWith(GS_SEPARATOR) ? code.slice(1) : code;
    const gtin = /^(?:01|\(01\))([0-9]{14})/.exec(content)?.[1];
    if (gtin) quantities.set(gtin, (quantities.get(gtin) ?? 0) + 1);
  }
  return [...quantities].map(([gtin, quantity]) => ({
    gtin,
    quantity,
    name: `Товар ${gtin}`,
    price: '',
  }));
}

function priceInMinorUnits(value: string): number | null {
  // With at most 30,000 shipment codes, nine whole digits keep all totals exact in minor units.
  const match = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

const formatMoney = (minorUnits: number) => moneyFormat.format(minorUnits / 100);

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const html = (value: string) => value.trim().replace(/[&<>"']/g, (char) => htmlEntities[char]);

function printableInvoice(
  fields: InvoiceFields,
  shipment: LogisticsOperation,
  lines: InvoiceLine[],
  total: number,
) {
  const number = html(fields.number);
  const shipmentNumber = html(shipment.number);
  const shippedOn = postedDate(shipment.postedAt || shipment.createdAt);
  const currency = html(fields.currency);
  const sellerInn = fields.sellerInn.trim() ? `<br>ИНН ${html(fields.sellerInn)}` : '';
  const payment = fields.payment.trim()
    ? `<section><strong>Условия оплаты и реквизиты</strong><p>${html(fields.payment)}</p></section>`
    : '';
  const rows = lines.map((line) => {
    const price = priceInMinorUnits(line.price) ?? 0;
    return `<tr><td>${html(line.name)}</td><td>${line.gtin}</td><td>${line.quantity}</td><td>${formatMoney(price)}</td><td>${formatMoney(price * line.quantity)}</td></tr>`;
  });
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>Инвойс ${number}</title>
  <style>
    @page { margin: 15mm; }
    body { font: 14px/1.5 system-ui, sans-serif; color: #111827; }
    main { max-width: 900px; margin: 24px auto; }
    h1 { margin: 0 0 4px; font-size: 24px; }
    header p { margin: 0; color: #475569; }
    section { margin: 18px 0; }
    p { margin: 4px 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 8px; border-bottom: 1px solid #cbd5e1; text-align: left; vertical-align: top; }
    td:first-child { overflow-wrap: anywhere; }
    tr { break-inside: avoid; }
    td:nth-child(n+3), th:nth-child(n+3) { text-align: right; }
    .total { text-align: right; margin-top: 12px; font-size: 16px; }
  </style>
</head>
<body><main>
  <header>
    <h1>Инвойс № ${number}</h1>
    <p>Дата инвойса: ${date(fields.date)}</p>
    <p>Отгрузка № ${shipmentNumber}${shippedOn ? ` от ${date(shippedOn)}` : ''}</p>
  </header>
  <section><strong>Продавец</strong><p>${html(fields.seller)}${sellerInn}</p></section>
  <section><strong>Покупатель</strong><p>${html(fields.buyer)}</p></section>
  <table>
    <thead><tr><th>Товар</th><th>GTIN</th><th>Кол-во, шт.</th><th>Цена, ${currency}</th><th>Сумма, ${currency}</th></tr></thead>
    <tbody>${rows.join('\n')}</tbody>
  </table>
  <p class="total"><strong>Итого ${formatMoney(total)} ${currency}</strong></p>
  ${payment}
</main></body>
</html>`;
}

export function LogisticsInvoiceDialog({
  open,
  shipment,
  firm,
  onClose,
}: {
  open: boolean;
  shipment: LogisticsOperation;
  firm?: Firm;
  onClose: () => void;
}) {
  const titleId = useId();
  const [fields, setFields] = useState<InvoiceFields>(() => ({
    number: shipment.number,
    date: postedDate(shipment.postedAt || shipment.createdAt),
    seller: firm?.name ?? '',
    sellerInn: firm?.inn ?? '',
    buyer: shipment.counterparty ?? '',
    currency: currencies[0],
    payment: '',
  }));
  const [lines, setLines] = useState(() => invoiceLines(shipment.codes));
  const [page, setPage] = useState(0);
  const [printError, setPrintError] = useState(false);

  if (!open) return null;

  const itemCount = lines.reduce((total, { quantity }) => total + quantity, 0);
  const completeCodes = itemCount > 0 && itemCount === shipment.codeCount;
  const total = lines.reduce(
    (sum, line) => sum + (priceInMinorUnits(line.price) ?? 0) * line.quantity,
    0,
  );
  const allPriced = lines.every(
    ({ name, price }) => name.trim() && priceInMinorUnits(price) !== null,
  );
  const canPrint = Boolean(
    completeCodes &&
    allPriced &&
    fields.number.trim() &&
    fields.date &&
    fields.seller.trim() &&
    fields.buyer.trim(),
  );
  const changeField = (field: keyof InvoiceFields, value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
  };
  const changeLine = (gtin: string, field: 'name' | 'price', value: string) => {
    setLines((current) =>
      current.map((line) => (line.gtin === gtin ? { ...line, [field]: value } : line)),
    );
  };
  const print = () => {
    if (!canPrint) return;
    const preview = window.open('', '_blank');
    if (!preview) {
      setPrintError(true);
      return;
    }
    setPrintError(false);
    preview.opener = null;
    preview.document.open();
    preview.document.write(printableInvoice(fields, shipment, lines, total));
    preview.document.close();
    preview.focus();
    preview.print();
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth aria-labelledby={titleId}>
      <DialogTitle id={titleId}>Инвойс по отгрузке</DialogTitle>
      <DialogContent dividers>
        <Box display="grid" gap={2}>
          <Typography variant="body2" color="text.secondary">
            Отгрузка {shipment.number}. Укажите цены, затем распечатайте инвойс или сохраните PDF.
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
            <TextField
              label="Номер инвойса"
              size="small"
              required
              value={fields.number}
              onChange={(event) => changeField('number', event.target.value)}
              inputProps={{ maxLength: 64 }}
            />
            <TextField
              label="Дата инвойса"
              size="small"
              required
              type="date"
              value={fields.date}
              onChange={(event) => changeField('date', event.target.value)}
              InputLabelProps={{ shrink: true }}
            />
            <TextField
              label="Продавец"
              size="small"
              required
              multiline
              maxRows={4}
              value={fields.seller}
              onChange={(event) => changeField('seller', event.target.value)}
              inputProps={{ maxLength: 500 }}
            />
            <TextField
              label="ИНН продавца"
              size="small"
              value={fields.sellerInn}
              onChange={(event) => changeField('sellerInn', event.target.value)}
              inputProps={{ maxLength: 32 }}
            />
            <TextField
              label="Покупатель"
              size="small"
              required
              multiline
              maxRows={4}
              value={fields.buyer}
              onChange={(event) => changeField('buyer', event.target.value)}
              inputProps={{ maxLength: 500 }}
            />
            <TextField
              select
              label="Валюта"
              size="small"
              value={fields.currency}
              onChange={(event) => changeField('currency', event.target.value)}
            >
              {currencies.map((currency) => (
                <MenuItem key={currency} value={currency}>
                  {currency}
                </MenuItem>
              ))}
            </TextField>
          </Box>
          {!completeCodes && (
            <Alert severity="error">
              Не удалось получить полный состав отгрузки. Обновите страницу.
            </Alert>
          )}
          {lines.length > 0 && (
            <Box>
              <div className="logistics-table-wrap responsive-table">
                <table className="logistics-table" aria-label="Позиции инвойса">
                  <thead>
                    <tr>
                      <th>GTIN</th>
                      <th>Товар</th>
                      <th>Кол-во, шт.</th>
                      <th>Цена за единицу</th>
                      <th>Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.slice(page * pageSize, (page + 1) * pageSize).map((line) => {
                      const price = priceInMinorUnits(line.price);
                      return (
                        <tr key={line.gtin}>
                          <td className="responsive-table-title" data-label="GTIN">
                            {line.gtin}
                          </td>
                          <td className="responsive-table-title" data-label="Товар">
                            <TextField
                              size="small"
                              fullWidth
                              value={line.name}
                              onChange={(event) =>
                                changeLine(line.gtin, 'name', event.target.value)
                              }
                              inputProps={{
                                'aria-label': `Название товара ${line.gtin}`,
                                maxLength: 200,
                              }}
                            />
                          </td>
                          <td data-label="Кол-во, шт.">{line.quantity}</td>
                          <td data-label="Цена за единицу">
                            <TextField
                              size="small"
                              fullWidth
                              value={line.price}
                              error={!!line.price && price === null}
                              onChange={(event) =>
                                changeLine(line.gtin, 'price', event.target.value)
                              }
                              inputProps={{
                                'aria-label': `Цена за единицу ${line.gtin}`,
                                inputMode: 'decimal',
                                maxLength: 12,
                              }}
                            />
                          </td>
                          <td data-label="Сумма">
                            {price !== null ? formatMoney(price * line.quantity) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {lines.length > pageSize && (
                <TablePagination
                  component="div"
                  count={lines.length}
                  page={page}
                  rowsPerPage={pageSize}
                  rowsPerPageOptions={[]}
                  onPageChange={(_, value) => setPage(value)}
                  labelDisplayedRows={({ from, to, count }) => `${from}–${to} из ${count}`}
                  getItemAriaLabel={(type) =>
                    type === 'next' ? 'Следующая страница' : 'Предыдущая страница'
                  }
                />
              )}
            </Box>
          )}
          <TextField
            label="Условия оплаты и реквизиты"
            size="small"
            multiline
            minRows={2}
            value={fields.payment}
            onChange={(event) => changeField('payment', event.target.value)}
            inputProps={{ maxLength: 1000 }}
          />
          <Typography textAlign="right" fontWeight={700} aria-live="polite">
            Итого {allPriced && completeCodes ? `${formatMoney(total)} ${fields.currency}` : '—'}
          </Typography>
          {printError && (
            <Alert severity="error">Разрешите открытие новой вкладки для печати инвойса.</Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Закрыть</Button>
        <Button
          variant="contained"
          startIcon={<PrintOutlined />}
          onClick={print}
          disabled={!canPrint}
        >
          Печать / PDF
        </Button>
      </DialogActions>
    </Dialog>
  );
}
