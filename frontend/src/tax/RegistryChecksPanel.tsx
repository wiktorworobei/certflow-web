import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Pagination,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ExpandMoreRounded, OpenInNewRounded, SearchRounded } from '@mui/icons-material';
import { ErrorState, Loading, Section, useWorkspace } from '../common';
import { crmApi } from '../crm/crmApi';
import { api } from '../store';
import { dateTime, type Page } from '../types';

type RegistryEntry = {
  name: string;
  inn: string;
  kpp: string;
  ogrn: string;
  address: string;
  status: string;
  branchType: string;
  dataInvalid: boolean;
};
type RegistryCheck = {
  id: string;
  accountId?: string | null;
  inn: string;
  kpp: string;
  checkedAtUtc: string;
  retrievedAtUtc: string;
  fromCache: boolean;
  items: RegistryEntry[];
};
type Scope = { firmId: string; accountId?: string };
const statuses: Record<string, string> = {
  ACTIVE: 'Действует',
  LIQUIDATING: 'Ликвидация',
  LIQUIDATED: 'Ликвидирована',
  BANKRUPT: 'Банкротство',
  REORGANIZING: 'Реорганизация',
};
export const registryStatusLabel = (status: string) => statuses[status] || status || 'Статус не указан';
const pageSize = 10;
const path = (firmId: string) => `/firms/${firmId}/tax/checks`;
export const checksApi = api.enhanceEndpoints({ addTagTypes: ['RegistryChecks'] }).injectEndpoints({
  endpoints: (build) => ({
    taxRegistryChecks: build.query<Page<RegistryCheck>, Scope & { page: number }>({
      query: ({ firmId, ...params }) => ({ url: path(firmId), params: { ...params, pageSize } }),
      providesTags: (_result, _error, { firmId }) => [{ type: 'RegistryChecks', id: firmId }],
    }),
    runTaxRegistryCheck: build.mutation<RegistryCheck, Scope & { inn: string; kpp: string }>({
      query: ({ firmId, ...body }) => ({ url: path(firmId), method: 'POST', body }),
      invalidatesTags: (result, _error, { firmId }) =>
        result ? [{ type: 'RegistryChecks', id: firmId }] : [],
    }),
  }),
});

export function RegistryChecksPanel() {
  const { firmId, canEdit } = useWorkspace();
  const [params] = useSearchParams();
  const accountId = params.get('accountId') || undefined;
  return (
    <RegistryChecks
      key={`${firmId}:${accountId ?? ''}`}
      firmId={firmId}
      canEdit={canEdit}
      accountId={accountId}
      initialInn={params.get('inn') || ''}
      initialKpp={params.get('kpp') || ''}
    />
  );
}

function RegistryChecks({
  firmId,
  accountId,
  canEdit,
  initialInn,
  initialKpp,
}: Scope & {
  canEdit: boolean;
  initialInn: string;
  initialKpp: string;
}) {
  const [inn, setInn] = useState(initialInn);
  const [kpp, setKpp] = useState(initialKpp);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | false>(false);
  const account = crmApi.useCrmAccountQuery({ firmId, id: accountId || '' }, { skip: !accountId });
  const history = checksApi.useTaxRegistryChecksQuery({ firmId, accountId, page });
  const [run, request] = checksApi.useRunTaxRegistryCheckMutation();
  const effectiveInn = accountId ? (account.currentData?.inn ?? '') : inn.trim();
  const effectiveKpp = accountId ? (account.currentData?.kpp ?? '') : kpp.trim().toUpperCase();
  const ready =
    /^(\d{10}|\d{12})$/.test(effectiveInn) &&
    (!effectiveKpp || (effectiveInn.length === 10 && /^\d{4}[\dA-Z]{2}\d{3}$/.test(effectiveKpp)));
  if (accountId && account.isError)
    return <ErrorState error={account.error} retry={account.refetch} />;
  if (accountId && !account.currentData) return <Loading />;
  return (
    <Stack spacing={2}>
      <Section
        title={account.currentData?.name || 'Проверка контрагента'}
        subtitle="Реквизиты и статус организации или ИП по данным DaData."
        actions={
          accountId && (
            <Button component={Link} to={`/crm?accountId=${encodeURIComponent(accountId)}`}>
              Карточка в CRM
            </Button>
          )
        }
      >
        <Stack spacing={2}>
          {canEdit && (
            <Stack
              component="form"
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              alignItems={{ sm: 'center' }}
              onSubmit={async (event) => {
                event.preventDefault();
                if (!ready || request.isLoading) return;
                try {
                  const saved = await run({
                    firmId,
                    accountId,
                    inn: effectiveInn,
                    kpp: effectiveKpp,
                  }).unwrap();
                  setPage(1);
                  setExpanded(saved.id);
                } catch {
                  /* The mutation error is rendered beside the form. */
                }
              }}
            >
              <TextField
                label="ИНН"
                size="small"
                required
                value={accountId ? effectiveInn : inn}
                disabled={!!accountId || request.isLoading}
                inputProps={{ maxLength: 12, inputMode: 'numeric' }}
                onChange={(event) => {
                  setInn(event.target.value);
                  request.reset();
                }}
              />
              <TextField
                label="КПП (при наличии)"
                size="small"
                value={accountId ? effectiveKpp : kpp}
                disabled={!!accountId || request.isLoading}
                inputProps={{ maxLength: 9 }}
                onChange={(event) => {
                  setKpp(event.target.value.toUpperCase());
                  request.reset();
                }}
              />
              <Button
                type="submit"
                variant="contained"
                startIcon={<SearchRounded />}
                disabled={!ready || request.isLoading}
              >
                {request.isLoading ? 'Проверяем…' : 'Проверить реквизиты'}
              </Button>
            </Stack>
          )}
          {canEdit && accountId && !effectiveInn && (
            <Alert severity="info">
              Сохраните ИНН в карточке контрагента, чтобы запустить проверку.
            </Alert>
          )}
          {request.error && <ErrorState error={request.error} />}
          <Divider />
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            alignItems={{ sm: 'center' }}
            justifyContent="space-between"
          >
            <Typography variant="body2" color="text.secondary">
              Для официальной выписки введите ИНН в сервисе ЕГРЮЛ и ЕГРИП ФНС.
            </Typography>
            <Button
              href="https://egrul.nalog.ru/"
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNewRounded />}
              sx={{ flexShrink: 0 }}
            >
              Получить выписку ФНС
            </Button>
          </Stack>
        </Stack>
      </Section>
      <Section
        title="История проверок"
        subtitle={accountId ? 'Проверки этого контрагента' : 'Проверки выбранной компании'}
      >
        {history.isError ? (
          <ErrorState error={history.error} retry={history.refetch} />
        ) : !history.currentData ? (
          <Loading />
        ) : history.currentData.total === 0 ? (
          <Typography color="text.secondary">Сохранённых проверок пока нет.</Typography>
        ) : (
          <Stack spacing={1}>
            {history.currentData.items.map((row) => (
              <Accordion
                key={row.id}
                disableGutters
                elevation={0}
                variant="outlined"
                expanded={expanded === row.id}
                onChange={(_, open) => setExpanded(open ? row.id : false)}
              >
                <AccordionSummary expandIcon={<ExpandMoreRounded />}>
                  <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Typography fontWeight={600}>
                      {row.items[0]?.name || `ИНН ${row.inn}`}
                    </Typography>
                    <Typography color="text.secondary" variant="body2">
                      {dateTime(row.checkedAtUtc)} · ИНН {row.inn}
                      {row.kpp && ` · КПП ${row.kpp}`}
                    </Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails>
                  <Stack spacing={1.5}>
                    <Typography variant="body2" color="text.secondary">
                      Сведения получены {dateTime(row.retrievedAtUtc)} · DaData
                      {row.fromCache && ' · из кеша'}
                    </Typography>
                    {!row.items.length && (
                      <Alert severity="info">
                        По указанным реквизитам DaData не вернула записей.
                      </Alert>
                    )}
                    {row.items.map((item, index) => (
                      <Box
                        key={`${item.ogrn}:${item.kpp}:${index}`}
                        sx={{
                          borderLeft: '2px solid var(--border)',
                          pl: 1.5,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        <Typography fontWeight={600}>{item.name}</Typography>
                        <Typography variant="body2">
                          ОГРН{row.inn.length === 12 ? 'ИП' : ''} {item.ogrn || '—'}
                          {item.kpp && ` · КПП ${item.kpp}`}
                          {item.branchType === 'BRANCH' && ' · филиал'}
                        </Typography>
                        {item.address && (
                          <Typography variant="body2" sx={{ my: 0.5 }}>
                            {item.address}
                          </Typography>
                        )}
                        <Chip
                          size="small"
                          label={registryStatusLabel(item.status)}
                        />
                        {item.dataInvalid && (
                          <Typography variant="body2" color="warning.main">
                            В источнике есть отметка о недостоверности сведений.
                          </Typography>
                        )}
                      </Box>
                    ))}
                    {row.accountId && !accountId && (
                      <Button
                        component={Link}
                        to={`/crm?accountId=${encodeURIComponent(row.accountId)}`}
                        sx={{ alignSelf: 'flex-start' }}
                      >
                        Контрагент в CRM
                      </Button>
                    )}
                  </Stack>
                </AccordionDetails>
              </Accordion>
            ))}
            {history.currentData.total > pageSize && (
              <Pagination
                count={Math.ceil(history.currentData.total / pageSize)}
                page={page}
                onChange={(_, next) => setPage(next)}
                aria-label="Страницы истории проверок"
              />
            )}
          </Stack>
        )}
      </Section>
    </Stack>
  );
}
