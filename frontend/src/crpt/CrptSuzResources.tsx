import { useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import { useWorkspace } from '../common';
import { PRODUCT_GROUP_LABELS } from '../marking/components/honest-sign/constants';
import { cryptoProSignatureService } from '../marking/lib/honest-sign/cryptoProSignatureService';
import { assertMarkingScope, captureMarkingScope } from '../marking/lib/workspace-scope';
import { suzApi, type SuzAction, type SuzDraft } from './suzApi';
import { operationStatuses } from './suz';
import type { CrptEnvironment } from './environment';

const resources = {
  Documents: 'Черновики документов',
  DocumentContent: 'Черновик по ID',
  Providers: 'Провайдеры',
  Locations: 'Места деятельности',
  QualityReports: 'Отчёты о качестве',
  QualityCodes: 'Коды из отчёта о качестве',
  Connections: 'Установки СУЗ',
  Profile: 'Профиль участника',
  Products: 'Атрибуты товаров заказа',
  Recovery: 'Аварийное восстановление заказов',
};
const types: Record<string, string> = {
  ORDER: 'Заказ',
  UTILISATION_REPORT: 'Нанесение',
  AGGREGATION_REPORT: 'Агрегация',
  DROPOUT_REPORT: 'Отбраковка',
  SURPLUS_POSTING: 'Принятие к учёту',
};
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const limit = 20;
type Resource = keyof typeof resources;
type Row = {
  docId?: string;
  productGroup?: string;
  status?: string;
  omsConnection?: string;
  programName?: string;
  address?: string;
};
type Props = {
  groups: string[];
  environment: CrptEnvironment;
  thumbprint: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => void;
  error: string;
};
function Result({ action }: { action: SuzAction }) {
  const state = action.state;
  if (!state) return null;
  const title =
    state === 'Protected'
      ? 'Текущее подключение защищено от отзыва'
      : (operationStatuses[state] ?? state);
  return <Alert severity={state === 'Accepted' ? 'success' : 'warning'}>{title}</Alert>;
}

export function CrptSuzResources({ groups, environment, thumbprint, busy, run, error }: Props) {
  const { isAdmin } = useWorkspace();
  const [resource, setResource] = useState<Resource>('Documents');
  const [documentType, setType] = useState('ORDER');
  const [identifier, setIdentifier] = useState('');
  const [group, setGroup] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<unknown>();
  const [draft, setDraft] = useState<SuzDraft | null>(null);
  const [action, setAction] = useState<'Sign' | 'Delete' | null>(null);
  const [connection, setConnection] = useState<{ id: string; receipt: SuzAction } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [dataLoss, setDataLoss] = useState(false);
  const reset = () => {
    setPage(1);
    setData(undefined);
    setConnection(null);
    setConfirmation('');
    setDraft(null);
    setAction(null);
    setDataLoss(false);
  };
  const idLabel =
    resource === 'QualityReports'
      ? 'ID заказа (необязательно)'
      : resource === 'QualityCodes'
        ? 'ID отчёта'
        : resource === 'Products'
          ? 'ID заказа'
          : resource === 'DocumentContent'
            ? 'ID документа'
            : null;
  const paged = ['Documents', 'QualityReports', 'Locations', 'Connections'].includes(resource);
  const renderList = resource === 'Documents' || resource === 'Connections';
  const list = (data as { result?: Row[]; omsConnectionInfos?: Row[] } | null)?.[
    resource === 'Documents' ? 'result' : 'omsConnectionInfos'
  ];
  const openDraft = async (id: string) => {
    if (!guid.test(id)) throw new Error('Проверьте идентификатор документа.');
    setDraft(await suzApi.draft(id));
    setAction(null);
  };
  const load = (number: number) =>
    run(async () => {
      setConnection(null);
      setConfirmation('');
      setData(undefined);
      setPage(number);
      if (resource === 'DocumentContent') return openDraft(identifier.trim());
      if (resource === 'Recovery') {
        if (isAdmin && dataLoss) {
          setDataLoss(false);
          setData(await suzApi.recovery());
        }
        return;
      }
      if (resource === 'Products') {
        setData(await suzApi.orderProducts(identifier.trim()));
        return;
      }
      const position = resource === 'QualityReports' ? number : (number - 1) * limit;
      setData(
        await suzApi.resources(resource, {
          ...(paged ? { position, limit } : {}),
          ...(resource === 'Documents' ? { documentType } : {}),
          ...(resource === 'Locations' ? { productGroup: group } : {}),
          ...(idLabel && identifier.trim() ? { identifier: identifier.trim() } : {}),
        }),
      );
    });
  const apply = () =>
    run(async () => {
      if (!action || !draft?.payloadHash || draft.lastAction) return;
      const scope = captureMarkingScope();
      let result: SuzAction;
      if (action === 'Sign') {
        const signed = await cryptoProSignatureService.signDetached({
          thumbprint,
          message: draft.signingContent,
        });
        assertMarkingScope(scope);
        result = await suzApi.signDraft(
          draft.documentId,
          draft.payloadHash,
          cryptoProSignatureService.normalizeDetachedSignature(signed.pkcs7),
        );
      } else result = await suzApi.deleteDraft(draft.documentId, draft.payloadHash);
      assertMarkingScope(scope);
      setDraft({ ...draft, lastAction: result });
      setAction(null);
      setData(undefined);
    });
  return (
    <section className="crpt-panel">
      <h2>Инструменты СУЗ</h2>
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <TextField
            select
            size="small"
            sx={{ minWidth: 250 }}
            label="Раздел СУЗ"
            value={resource}
            disabled={busy}
            onChange={(e) => {
              reset();
              setIdentifier('');
              setResource(e.target.value as Resource);
            }}
          >
            {Object.entries(resources)
              .filter(([id]) => id !== 'Recovery' || isAdmin)
              .map(([id, name]) => (
                <MenuItem key={id} value={id}>
                  {name}
                </MenuItem>
              ))}
          </TextField>
          {resource === 'Documents' && (
            <TextField
              select
              size="small"
              label="Тип документа"
              sx={{ minWidth: 200 }}
              disabled={busy}
              value={documentType}
              onChange={(e) => {
                reset();
                setType(e.target.value);
              }}
            >
              {Object.entries(types).map(([id, text]) => (
                <MenuItem key={id} value={id}>
                  {text}
                </MenuItem>
              ))}
            </TextField>
          )}
          {resource === 'Locations' && (
            <TextField
              select
              size="small"
              label="Товарная группа"
              sx={{ minWidth: 220 }}
              disabled={busy}
              value={group}
              onChange={(e) => {
                reset();
                setGroup(e.target.value);
              }}
            >
              {groups.map((key) => (
                <MenuItem key={key} value={key}>
                  {PRODUCT_GROUP_LABELS[key] ?? key}
                </MenuItem>
              ))}
            </TextField>
          )}
          {idLabel && (
            <TextField
              size="small"
              label={idLabel}
              sx={{ flex: 1 }}
              disabled={busy}
              value={identifier}
              onChange={(e) => {
                reset();
                setIdentifier(e.target.value);
              }}
            />
          )}
          {resource === 'Recovery' && (
            <FormControlLabel
              control={
                <Checkbox
                  checked={dataLoss}
                  disabled={busy}
                  onChange={(e) => setDataLoss(e.target.checked)}
                />
              }
              label="Подтверждаю полную потерю данных о заказах"
            />
          )}
          <Button
            variant="contained"
            disabled={
              busy ||
              (resource === 'Locations' && !group) ||
              (resource === 'Recovery' && !dataLoss) ||
              (!!idLabel &&
                (resource !== 'QualityReports' || !!identifier) &&
                !guid.test(identifier.trim()))
            }
            onClick={() => load(1)}
          >
            {resource === 'Recovery' ? 'Восстановить заказы' : 'Загрузить'}
          </Button>
        </Stack>
        {data !== undefined &&
          (renderList && Array.isArray(list) ? (
            <Stack spacing={1}>
              {list.length === 0 && <p>Записей на этой странице нет.</p>}
              {list.map((row) => {
                const id = row.docId ?? row.omsConnection;
                if (!id || !guid.test(id)) return null;
                return (
                  <Stack
                    key={id}
                    direction={{ xs: 'column', md: 'row' }}
                    spacing={2}
                    alignItems={{ md: 'center' }}
                  >
                    <span className="crpt-mono">{id}</span>
                    <span>
                      {row.docId
                        ? [row.productGroup, row.status].join(' · ')
                        : [row.programName, row.address].filter(Boolean).join(' · ')}
                    </span>
                    {row.docId ? (
                      <Button disabled={busy} onClick={() => run(() => openDraft(id))}>
                        Открыть черновик
                      </Button>
                    ) : (
                      isAdmin && (
                        <Button
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              setConfirmation('');
                              setConnection({ id, receipt: await suzApi.revocation(id) });
                            })
                          }
                        >
                          Проверить отзыв
                        </Button>
                      )
                    )}
                  </Stack>
                );
              })}
            </Stack>
          ) : (
            <pre className="crpt-xml">{JSON.stringify(data, null, 2)}</pre>
          ))}
        {connection && (
          <Stack spacing={1}>
            <strong>
              Подключение {connection.id} ·{' '}
              {environment === 'production' ? 'рабочий контур' : 'песочница'}
            </strong>
            <Result action={connection.receipt} />
            {!connection.receipt.state && (
              <>
                <TextField
                  size="small"
                  disabled={busy}
                  label="Для отзыва введите ID подключения"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
                <Button
                  color="error"
                  disabled={
                    busy || confirmation.trim().toLowerCase() !== connection.id.toLowerCase()
                  }
                  onClick={() =>
                    run(async () => {
                      const receipt = await suzApi.revoke(
                        connection.id,
                        confirmation,
                        (page - 1) * limit,
                        limit,
                      );
                      setConnection({ ...connection, receipt });
                    })
                  }
                >
                  Отозвать подключение СУЗ
                </Button>
              </>
            )}
          </Stack>
        )}
        {paged && data !== undefined && (
          <Stack direction="row" spacing={1} alignItems="center">
            <Button disabled={busy || page === 1} onClick={() => load(page - 1)}>
              Назад
            </Button>
            <span>Страница {page}</span>
            <Button
              disabled={busy || (Array.isArray(list) && list.length < limit)}
              onClick={() => load(page + 1)}
            >
              Далее
            </Button>
          </Stack>
        )}
      </Stack>
      <Dialog
        fullWidth
        maxWidth="md"
        open={!!draft}
        onClose={() => {
          if (!busy) setDraft(null);
        }}
      >
        <DialogTitle>Черновик СУЗ · {types[draft?.documentType ?? '']}</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error">{error}</Alert>}
          <p>
            {draft?.documentId} · {draft?.productGroup} · {draft?.status}
          </p>
          <pre className="crpt-xml">{draft?.signingContent}</pre>
          {draft?.lastAction && <Result action={draft.lastAction} />}
          {action && (
            <Alert severity="warning">
              {action === 'Sign'
                ? 'Подписать и отправить этот документ в СУЗ?'
                : 'Удалить этот черновик из СУЗ?'}{' '}
              Контур — {environment === 'production' ? 'рабочий' : 'песочница'}.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => (action ? setAction(null) : setDraft(null))}>
            {action ? 'Отмена' : 'Закрыть'}
          </Button>
          {draft?.payloadHash &&
            !draft.lastAction &&
            (action ? (
              <Button
                color={action === 'Sign' ? 'primary' : 'error'}
                variant="contained"
                disabled={busy}
                onClick={apply}
              >
                {action === 'Sign' ? 'Подписать и отправить' : 'Подтвердить удаление'}
              </Button>
            ) : (
              <>
                <Button color="error" disabled={busy} onClick={() => setAction('Delete')}>
                  Удалить
                </Button>
                <Button
                  variant="contained"
                  disabled={busy || !thumbprint}
                  onClick={() => setAction('Sign')}
                >
                  Подписать УКЭП
                </Button>
              </>
            ))}
        </DialogActions>
      </Dialog>
    </section>
  );
}
