import { useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import { cryptoProSignatureService } from '../marking/lib/honest-sign/cryptoProSignatureService';
import { captureCrptEnvironment, assertCrptEnvironment } from './environment';

const root = '/api/honest-sign/catalog/subaccounts/operations';
type Receipt = {
  requestId: string;
  linkedAccountInn: string;
  allowAccess: boolean;
  gtinCount: number;
  state: string;
  errorMessage?: string;
  canReconcile: boolean;
  createdAtUtc: string;
};
type AccessDocument = {
  receipt: Receipt;
  xml: string;
  documentHash: string;
  certificateThumbprint: string;
};
const states: Record<string, string> = {
  Prepared: 'Ожидает подписи',
  Expired: 'Срок подписи истёк',
  Accepted: 'Принято',
  Rejected: 'Отклонено',
  Sending: 'Отправляется',
  Unknown: 'Требуется сверка',
  Reconciled: 'Сверено',
};

export function CrptAccessHistory({
  selectedThumbprint,
  onBusyChange,
  onChanged,
}: {
  selectedThumbprint: string;
  onBusyChange: (busy: boolean) => void;
  onChanged: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const [preparedOnly, setPreparedOnly] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<AccessDocument[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [reconcile, setReconcile] = useState<Receipt>();
  const history = useQuery({
    queryKey: ['crpt-access-history', offset, preparedOnly],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<{ items: Receipt[]; hasNextPage: boolean }>(root, {
          params: { offset, limit: 100, preparedOnly },
          signal,
        })
      ).data,
  });
  const clear = () => {
    setSelected([]);
    setConfirmed(false);
    setReview([]);
    setReconcile(undefined);
  };
  const action = useMutation({
    mutationFn: async (kind: 'review' | 'sign' | 'reconcile') => {
      const scope = captureCrptEnvironment();
      onBusyChange(true);
      try {
        if (kind === 'review') {
          const docs: AccessDocument[] = [];
          for (const id of selected) {
            assertCrptEnvironment(scope);
            const { data } = await apiClient.get<AccessDocument>(`${root}/${id}`);
            if (
              !data.xml ||
              !data.documentHash ||
              data.receipt.requestId !== id ||
              data.certificateThumbprint.toUpperCase() !==
                selectedThumbprint.replace(/[^a-f0-9]/gi, '').toUpperCase()
            )
              throw new Error('Проверьте срок действия документов и сертификат подключения.');
            if (docs.some((doc) => doc.receipt.linkedAccountInn === data.receipt.linkedAccountInn))
              throw new Error('Для каждого ИНН выберите один документ.');
            docs.push(data);
          }
          assertCrptEnvironment(scope);
          setReview(docs);
          return;
        }
        if (!confirmed) return;
        if (kind === 'reconcile' && reconcile) {
          await apiClient.post(`${root}/${reconcile.requestId}/reconcile`, {
            providerChecked: true,
          });
        }
        if (kind === 'sign') {
          const items = [];
          for (const doc of review) {
            assertCrptEnvironment(scope);
            const proof = await cryptoProSignatureService.signDetached({
              thumbprint: selectedThumbprint,
              message: doc.xml,
              cadesType: 'bes',
            });
            items.push({
              preparationRequestId: doc.receipt.requestId,
              documentHash: doc.documentHash,
              signature: cryptoProSignatureService.normalizeDetachedSignature(proof.pkcs7),
            });
          }
          assertCrptEnvironment(scope);
          if (items.length === 1) {
            const { preparationRequestId, ...proof } = items[0];
            await apiClient.post(`${root}/${preparationRequestId}/sign`, {
              ...proof,
              certificateThumbprint: selectedThumbprint,
            });
          } else {
            const requestId = crypto.randomUUID();
            await apiClient
              .post(
                root + '/batch/sign',
                { requestId, certificateThumbprint: selectedThumbprint, items },
                { timeout: 120000 },
              )
              .catch(async (error) => {
                assertCrptEnvironment(scope);
                const stored = await apiClient.get(`${root}/batch/${requestId}`).catch(() => null);
                if (!stored?.data) throw error;
              });
          }
        }
        assertCrptEnvironment(scope);
        clear();
        setPreparedOnly(false);
        onChanged();
      } catch (error) {
        assertCrptEnvironment(scope);
        if (kind !== 'review') clear();
        if (error instanceof Error && !('isAxiosError' in error)) throw error;
        throw toHttpError(
          'Не удалось выполнить операцию. Проверьте состояние в истории доступа.',
          error,
        );
      } finally {
        if (kind !== 'review') void history.refetch();
        onBusyChange(false);
      }
    },
  });
  const busy = action.isPending || history.isFetching;
  const reviewing = !!review.length || !!reconcile;
  return (
    <section className="crpt-panel">
      <div className="crpt-panel-heading">
        <h2>История доступа</h2>
        <Button
          disabled={busy || reviewing}
          onClick={() => {
            clear();
            void history.refetch();
          }}
        >
          Обновить историю
        </Button>
      </div>
      <FormControlLabel
        label="Только подготовленные"
        control={
          <Checkbox
            checked={preparedOnly}
            disabled={busy || reviewing}
            onChange={(e) => {
              clear();
              setPreparedOnly(e.target.checked);
              setOffset(0);
            }}
          />
        }
      />
      {history.isError && <Alert severity="error">Не удалось загрузить историю доступа.</Alert>}
      {action.isError && <Alert severity="error">{action.error.message}</Alert>}
      {history.data?.items?.length === 0 && <p>Операций с доступом пока нет.</p>}
      {!!history.data?.items?.length && (
        <div className="crpt-table-wrap">
          <table className="crpt-table">
            <thead>
              <tr>
                <th>ИНН</th>
                <th>Действие</th>
                <th>Создано</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {history.data.items.map((row) => (
                <tr key={row.requestId}>
                  <td>
                    {row.state === 'Prepared' && (
                      <Checkbox
                        inputProps={{
                          'aria-label': `Выбрать документ для ${row.linkedAccountInn}`,
                        }}
                        checked={selected.includes(row.requestId)}
                        disabled={busy || reviewing}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? [...selected, row.requestId]
                              : selected.filter((id) => id !== row.requestId),
                          )
                        }
                      />
                    )}
                    {row.linkedAccountInn}
                  </td>
                  <td>
                    {row.allowAccess ? 'Разрешить' : 'Отозвать'} · {row.gtinCount || 'Все'} GTIN
                  </td>
                  <td>{new Date(row.createdAtUtc).toLocaleString('ru-RU')}</td>
                  <td>
                    {states[row.state] ?? row.state} {row.errorMessage}
                    {row.canReconcile && (
                      <Button
                        disabled={busy || reviewing}
                        onClick={() => {
                          clear();
                          setReconcile(row);
                        }}
                      >
                        Сверить
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!reviewing && (
        <div className="crpt-toolbar">
          <Button
            variant="outlined"
            disabled={!selected.length || busy || !selectedThumbprint}
            onClick={() => action.mutate('review')}
          >
            Проверить и подписать ({selected.length})
          </Button>
          <Button
            disabled={!offset || busy}
            onClick={() => {
              clear();
              setOffset(offset - 100);
            }}
          >
            Предыдущие
          </Button>
          <Button
            disabled={!history.data?.hasNextPage || busy}
            onClick={() => {
              clear();
              setOffset(offset + 100);
            }}
          >
            Следующие
          </Button>
        </div>
      )}
      {reviewing && (
        <>
          {review.map((doc) => (
            <details key={doc.receipt.requestId}>
              <summary>
                {doc.receipt.allowAccess ? 'Разрешить' : 'Отозвать'} доступ для ИНН{' '}
                {doc.receipt.linkedAccountInn} · {doc.receipt.gtinCount || 'Все'} GTIN
              </summary>
              <pre className="crpt-xml">{doc.xml}</pre>
            </details>
          ))}
          <FormControlLabel
            control={
              <Checkbox
                checked={confirmed}
                disabled={busy}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
            }
            label={
              reconcile
                ? `Проверил результат операции для ИНН ${reconcile.linkedAccountInn} в Национальном каталоге`
                : 'Подтверждаю выбранные изменения доступа'
            }
          />
          <div className="crpt-toolbar">
            <Button
              variant="contained"
              disabled={busy || !confirmed}
              onClick={() => action.mutate(reconcile ? 'reconcile' : 'sign')}
            >
              {reconcile ? 'Зафиксировать сверку' : `Подписать и отправить (${review.length})`}
            </Button>
            <Button disabled={busy} onClick={clear}>
              Отмена
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
