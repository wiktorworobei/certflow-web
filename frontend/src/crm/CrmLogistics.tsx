import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
} from '@mui/material';
import { ArrowBackRounded, LinkRounded, OpenInNewRounded } from '@mui/icons-material';
import { ErrorState, Loading, PageTitle, useNotify, useWorkspace } from '../common';
import { logisticsApi, logisticsTypeLabels, type LogisticsType } from '../logistics/logisticsApi';
import { errorMessage } from '../types';
import { crmApi, type Named, type OperationLink } from './crmApi';
import { EntityPicker, ListPages } from './CrmControls';
import { dealPath } from './CrmRegisters';

const operationPath = (id: string) => `/logistics?operationId=${encodeURIComponent(id)}`;
export function OperationInCrm({ id }: { id: string }) {
  const { firmId, canEdit } = useWorkspace();
  const notify = useNotify();
  const linked = crmApi.useCrmOperationDealQuery(
    { firmId, id },
    { refetchOnMountOrArgChange: true },
  );
  const op = logisticsApi.useLogisticsOperationQuery(
    { firmId, id },
    { skip: linked.currentData !== null },
  );
  const [deal, setDeal] = useState<Named | null>(null);
  const [save, mutation] = crmApi.useCrmLinkOperationMutation();
  const [error, setError] = useState('');
  if (linked.isError) return <ErrorState error={linked.error} retry={linked.refetch} />;
  if (linked.currentData) return <Navigate to={dealPath(linked.currentData.dealId)} replace />;
  if (op.isError) return <ErrorState error={op.error} retry={op.refetch} />;
  const item = op.currentData;
  if (!item) return <Loading />;
  return (
    <>
      <Button component={Link} to={operationPath(id)} startIcon={<ArrowBackRounded />}>
        К складской операции
      </Button>
      <PageTitle title={`${logisticsTypeLabels[item.type]} ${item.number}`} />
      <section className="crm-panel crm-linkbox">
        <h2>Сделка по операции</h2>
        {canEdit ? (
          <>
            <EntityPicker kind="deals" label="Выберите сделку" value={deal} onChange={setDeal} />
            {error && <Alert severity="error">{error}</Alert>}
            <Button
              variant="contained"
              disabled={!deal || mutation.isLoading}
              onClick={async () => {
                if (!deal) return;
                setError('');
                try {
                  await save({ firmId, dealId: deal.id, operationId: id }).unwrap();
                  notify('Операция связана со сделкой');
                } catch (reason) {
                  setError(errorMessage(reason));
                }
              }}
            >
              Связать со сделкой
            </Button>
          </>
        ) : (
          <p>Операция пока не связана со сделкой.</p>
        )}
      </section>
    </>
  );
}

export function DealOperations({ dealId }: { dealId: string }) {
  const { firmId, canEdit } = useWorkspace();
  const notify = useNotify();
  const [open, setOpen] = useState(false);
  const [remove, setRemove] = useState<OperationLink | null>(null);
  const [error, setError] = useState('');
  const [unlink, mutation] = crmApi.useCrmLinkOperationMutation();
  const list = crmApi.useCrmDealOperationsQuery({ firmId, id: dealId });
  return (
    <>
      <div className="crm-section-head">
        <h2>Складские операции</h2>
        {canEdit && (
          <Button startIcon={<LinkRounded />} onClick={() => setOpen(true)}>
            Связать операцию
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState error={list.error} retry={list.refetch} />
      ) : !list.currentData ? (
        <Loading />
      ) : !list.currentData.length ? (
        <p className="crm-placeholder">К этой сделке ещё не привязали складские документы.</p>
      ) : (
        <ul className="crm-items">
          {list.currentData.map((item) => (
            <li key={item.operationId}>
              <Link className="crm-item" to={operationPath(item.operationId)}>
                {logisticsTypeLabels[item.type]} {item.number}
                <OpenInNewRounded fontSize="inherit" />
              </Link>
              {canEdit && (
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    setError('');
                    setRemove(item);
                  }}
                >
                  Отвязать
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && <OperationPicker dealId={dealId} onClose={() => setOpen(false)} />}
      {remove && (
        <Dialog
          open
          aria-label="Отвязать операцию"
          onClose={() => {
            if (!mutation.isLoading) setRemove(null);
          }}
        >
          <DialogTitle>Отвязать операцию?</DialogTitle>
          <DialogContent>
            {logisticsTypeLabels[remove.type]} {remove.number}
            {error && <Alert severity="error">{error}</Alert>}
          </DialogContent>
          <DialogActions>
            <Button disabled={mutation.isLoading} onClick={() => setRemove(null)}>
              Отмена
            </Button>
            <Button
              disabled={mutation.isLoading}
              onClick={async () => {
                setError('');
                try {
                  await unlink({
                    firmId,
                    dealId,
                    operationId: remove.operationId,
                    unlink: true,
                  }).unwrap();
                  setRemove(null);
                  notify('Связь удалена');
                } catch (reason) {
                  setError(errorMessage(reason));
                }
              }}
            >
              Отвязать
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
function OperationPicker({ dealId, onClose }: { dealId: string; onClose: () => void }) {
  const { firmId } = useWorkspace();
  const notify = useNotify();
  const [page, setPage] = useState(1);
  const [type, setType] = useState<LogisticsType | ''>('');
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState('');
  const [save, mutation] = crmApi.useCrmLinkOperationMutation();
  const query = logisticsApi.useLogisticsOperationsQuery({
    firmId,
    type: type || undefined,
    page,
    pageSize: 10,
  });
  const data = query.currentData;
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-label="Связать складскую операцию"
      onClose={() => {
        if (!mutation.isLoading) onClose();
      }}
    >
      <DialogTitle>Связать складскую операцию</DialogTitle>
      <DialogContent>
        <div className="crm-filters crm-picker-filters">
          <TextField
            select
            size="small"
            label="Тип операции"
            value={type}
            InputLabelProps={{ shrink: true }}
            SelectProps={{ displayEmpty: true }}
            onChange={(e) => {
              setType(e.target.value as LogisticsType | '');
              setPage(1);
              setChosen('');
            }}
          >
            <MenuItem value="">Все типы</MenuItem>
            {Object.entries(logisticsTypeLabels).map(([key, label]) => (
              <MenuItem value={key} key={key}>
                {label}
              </MenuItem>
            ))}
          </TextField>
        </div>
        {query.isError ? (
          <ErrorState error={query.error} retry={query.refetch} />
        ) : !data ? (
          <Loading />
        ) : !data.items.length ? (
          <p>Складских операций по фильтрам нет.</p>
        ) : (
          <>
            <fieldset className="crm-options">
              <legend className="crm-reader-only">Операции</legend>
              {data.items.map((item) => (
                <label key={item.id}>
                  <input
                    type="radio"
                    name="crm-op"
                    value={item.id}
                    checked={chosen === item.id}
                    onChange={() => {
                      setChosen(item.id);
                      setError('');
                    }}
                  />
                  <span>
                    <strong>
                      {logisticsTypeLabels[item.type]} {item.number}
                    </strong>
                    {(item.counterparty || item.documentNumber) && (
                      <small>
                        {[item.counterparty, item.documentNumber].filter(Boolean).join(' · ')}
                      </small>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
            <ListPages
              {...data}
              onChange={(next) => {
                setChosen('');
                setPage(next);
              }}
            />
          </>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={mutation.isLoading} onClick={onClose}>
          Отмена
        </Button>
        <Button
          variant="contained"
          disabled={!chosen || mutation.isLoading}
          onClick={async () => {
            try {
              await save({ firmId, dealId, operationId: chosen }).unwrap();
              notify('Операция связана со сделкой');
              onClose();
            } catch (reason) {
              setError(errorMessage(reason));
            }
          }}
        >
          Связать
        </Button>
      </DialogActions>
    </Dialog>
  );
}
