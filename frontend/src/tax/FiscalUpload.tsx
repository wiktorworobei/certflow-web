import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from '@mui/material';
import { useNotify, useWorkspace } from '../common';
import { EntityPicker } from '../crm/CrmControls';
import type { Named } from '../crm/crmApi';
import { errorMessage } from '../types';
import { fiscalProfile, uploadFiscalDocument, type TaxKind } from './taxApi';

export async function fileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(file);
  });
}
export const guidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function FiscalUpload({
  kind,
  deal,
  profile,
  onClose,
  onSaved,
}: {
  kind: TaxKind;
  deal?: Named;
  profile: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [title, setTitle] = useState('');
  const [chosenDeal, setDeal] = useState<Named | null>(deal ?? null);
  const [recipient, setRecipient] = useState('');
  const [xml, setXml] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const upd = kind === 'upd';
  const xmlError =
    xml &&
    (!/\.xml$/i.test(xml.name) || !xml.size || xml.size > 5 * 1024 * 1024 || xml.name.length > 240);
  const sigError =
    signature &&
    (!/\.sig$/i.test(signature.name) || !signature.size || signature.size > 256 * 1024);
  const ready =
    !!title.trim() &&
    (upd ? guidPattern.test(recipient.trim()) : /^\d{4}$/.test(recipient.trim())) &&
    xml &&
    !xmlError &&
    (!upd || (signature && !sigError));
  const header = upd ? 'Новый УПД' : 'Новый отчёт';
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-label={header}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ready || !xml || busy) return;
          setError('');
          setBusy(true);
          try {
            await uploadFiscalDocument(firmId, {
              kind,
              title: title.trim(),
              recipient: recipient.trim(),
              dealId: upd ? (chosenDeal?.id ?? null) : null,
              fileName: xml.name,
              xmlBase64: await fileBase64(xml),
              signatureBase64: upd && signature ? await fileBase64(signature) : null,
            });
            notify('Черновик сохранён в ЗNAK');
            onSaved();
          } catch (reason) {
            setError(errorMessage(reason));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle>{header}</DialogTitle>
        <DialogContent>
          <fieldset disabled={busy} className="tax-form">
            <TextField
              autoFocus
              required
              label="Название документа"
              value={title}
              inputProps={{ maxLength: 160 }}
              onChange={(e) => setTitle(e.target.value)}
            />
            {upd &&
              (deal ? (
                <p>Сделка · {deal.name}</p>
              ) : (
                <EntityPicker kind="deals" label="Сделка" value={chosenDeal} onChange={setDeal} />
              ))}
            <TextField
              label={upd ? 'GUID ящика покупателя в Диадоке' : 'Код ИФНС'}
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              inputProps={{ maxLength: upd ? 36 : 4, inputMode: upd ? 'text' : 'numeric' }}
            />
            <label className="tax-file">
              <strong>{upd ? 'XML титула продавца УПД 5.03' : 'XML отчёта'}</strong>
              <input
                type="file"
                accept=".xml"
                required
                onChange={(e) => setXml(e.target.files?.[0] ?? null)}
              />
              <small>До 5 МБ. Имя файла должно совпадать с ИдФайл в XML.</small>
            </label>
            {xmlError && (
              <Alert severity="error">
                Выберите непустой XML до 5 МБ с именем до 240 символов.
              </Alert>
            )}
            {upd && (
              <label className="tax-file">
                <strong>Откреплённая подпись продавца</strong>
                <input
                  type="file"
                  accept=".sig"
                  required
                  onChange={(e) => setSignature(e.target.files?.[0] ?? null)}
                />
                <small>Файл .sig до 256 КБ, созданный для этого XML.</small>
              </label>
            )}
            {sigError && <Alert severity="error">Выберите непустую подпись .sig до 256 КБ.</Alert>}
            <p>Черновик будет сохранён в ЗNAK. Контур · {fiscalProfile(profile)}.</p>
            {error && <Alert severity="error">{error}</Alert>}
          </fieldset>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>
            Отмена
          </Button>
          <Button disabled={!ready || busy} type="submit" variant="contained">
            Сохранить черновик
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
