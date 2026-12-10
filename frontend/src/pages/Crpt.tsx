import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  QueryClient,
  QueryClientProvider,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { Toaster } from 'sonner';
import {
  Alert,
  Button,
  Chip,
  Paper,
  Tab,
  Tabs,
  TextField,
} from '@mui/material';
import { ArrowBackRounded } from '@mui/icons-material';
import { PageTitle, Loading, useWorkspace } from '../common';
import { useAppearance } from '../theme';
import { HonestSignApp } from '../marking/components/honest-sign/honest-sign-app';
import { CatalogSubmissionAttempts } from '../marking/components/honest-sign/CatalogSubmissionAttempts';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../marking/components/ui/dialog';
import { MarkingDeclarationContext } from '../marking/DeclarationContext';
import { apiClient, toHttpError } from '../marking/lib/honest-sign/httpClient';
import i18n from '../marking/src/i18n';
import { activateCrptEnvironment, type CrptEnvironment } from '../crpt/environment';
import { isCrptSummary } from '../moduleNavigation';
import { CrptSummary } from '../crpt/CrptSummary';
import { CrptCatalogJournal } from '../crpt/CrptCatalogJournal';
import { CrptCatalogWorkspace } from '../crpt/CrptCatalogWorkspace';
import { CrptDocumentsWorkspace } from '../crpt/CrptDocumentsWorkspace';
import { CrptSuzWorkspace } from '../crpt/CrptSuzWorkspace';
import { CrptPackingWorkspace } from '../crpt/CrptPackingWorkspace';
import { CrptTrueApiWorkspace } from '../crpt/CrptTrueApiWorkspace';
import { api } from '../store';
import type { Declaration, MarkingSettings } from '../types';
import '../marking/marking.css';
import '../crpt/crpt.css';

type CrptService = 'catalog' | 'suz' | 'documents' | 'packing' | 'tools';
type CrptNavigationTarget = CrptEnvironment | 'connection' | { to: string };

export function Crpt() {
  const [params, setParams] = useSearchParams();
  const navigateTo = useNavigate();
  const environment: CrptEnvironment =
    params.get('environment') === 'production' ? 'production' : 'sandbox';
  const summary = isCrptSummary(params);
  const serviceParam =
    params.get('service') ??
    (params.has('documentTab') || params.has('logisticsOperationId') ? 'documents' : null);
  const service: CrptService =
    serviceParam === 'suz' ||
    serviceParam === 'documents' ||
    serviceParam === 'packing' ||
    serviceParam === 'tools'
      ? serviceParam
      : 'catalog';
  const connection = params.get('view') === 'connection';
  const journal = params.get('view') === 'journal';
  const historySubmissionId = journal ? params.get('catalogSubmissionId') : null;
  const { firmId, canEdit, isAdmin } = useWorkspace();
  const declarationId = params.get('declarationId') ?? '';
  const logisticsOperationId = params.get('logisticsOperationId') ?? undefined;
  const documentTab = params.get('documentTab');
  const documentSection =
    documentTab === 'withdrawal' ||
    documentTab === 'introduction' ||
    documentTab === 'direct' ||
    documentTab === 'eaeu'
      ? documentTab
      : logisticsOperationId && !documentTab
        ? 'withdrawal'
        : 'utilisation';
  const declaration = api.useDeclarationQuery(
    { firmId, id: declarationId },
    {
      skip: summary || !canEdit || !declarationId || service !== 'catalog' || connection || journal,
    },
  );
  const [mutating, setMutating] = useState(false);
  const [documentsBusy, setDocumentsBusy] = useState(false);
  const busy = mutating || documentsBusy;
  const [unsaved, setUnsaved] = useState(false);
  const [pending, setPending] = useState<CrptNavigationTarget | null>(null);
  const navigate = (target: CrptNavigationTarget) => {
    if (typeof target === 'object') {
      navigateTo(target.to);
      setPending(null);
      setUnsaved(false);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('catalogSubmissionId');
    if (target === 'connection') {
      if (connection) next.delete('view');
      else next.set('view', 'connection');
    } else if (typeof target === 'string') {
      next.set('environment', target);
    }
    setParams(next);
    setPending(null);
    setUnsaved(false);
  };
  const requestNavigation = (target: CrptNavigationTarget) => {
    if (busy) return;
    if (unsaved) setPending(target);
    else navigate(target);
  };
  const openHistory = (submissionId?: string) => {
    const query = new URLSearchParams(params);
    query.set('view', 'journal');
    if (submissionId) query.set('catalogSubmissionId', submissionId);
    else query.delete('catalogSubmissionId');
    requestNavigation({ to: '/crpt?' + query });
  };
  useEffect(() => {
    const openSidebarSection = (event: Event) => {
      const to = (event as CustomEvent<string>).detail;
      event.preventDefault();
      if (to.startsWith('/marking?')) requestNavigation({ to });
    };
    window.addEventListener('znaq:crpt-section', openSidebarSection);
    return () => window.removeEventListener('znaq:crpt-section', openSidebarSection);
  });
  const activeSection = summary
    ? 'summary'
    : connection
      ? 'connection'
      : journal
        ? 'journal'
        : service;
  const sections = [
    ['summary', 'Сводка'],
    ['catalog', 'Национальный каталог'],
    ['suz', 'Заказы кодов'],
    ['documents', 'Документы маркировки'],
    ['packing', 'Упаковка'],
    ['tools', 'Проверки и выгрузки'],
    ['journal', 'История событий'],
    ['connection', 'Подключение'],
  ] as const;
  const sectionLinks = canEdit && (
    <nav aria-label="Разделы Честного знака" className="crpt-sections">
      {sections.map(([id, label]) => {
        const query = new URLSearchParams(params);
        query.delete('catalogSubmissionId');
        if (id === 'summary' || id === 'connection' || id === 'journal') {
          query.set('view', id);
        } else {
          query.delete('view');
          query.set('service', id);
        }
        const to = '/crpt?' + query;
        return (
          <Link
            key={id}
            to={to}
            aria-current={id === activeSection ? 'page' : undefined}
            aria-disabled={busy || undefined}
            onClick={(event) => {
              if (
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              )
                return;
              event.preventDefault();
              if (id !== activeSection || historySubmissionId) requestNavigation({ to });
            }}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
  const environmentControls = (
    <Paper className="crpt-environments">
      <Tabs
        value={environment}
        onChange={(_, value: CrptEnvironment) => requestNavigation(value)}
        aria-label="Контур Честного знака"
      >
        <Tab value="production" label="Рабочий контур" disabled={busy} />
        <Tab value="sandbox" label="Песочница ЧЗ" disabled={busy} />
      </Tabs>
      {!summary && (
        <Chip
          size="small"
          label={environment === 'sandbox' ? 'Тестовая среда' : 'Промышленная среда'}
          variant="outlined"
        />
      )}
    </Paper>
  );
  if (summary) {
    return (
      <>
        {sectionLinks}
        <CrptScope
          key={firmId + ':' + environment + ':summary'}
          environment={environment}
          declaration={null}
          onActivityChange={setMutating}
          summary
        >
          <CrptSummary
            firmId={firmId}
            environment={environment}
            controls={environmentControls}
            canEdit={canEdit}
          />
        </CrptScope>
      </>
    );
  }
  return (
    <div className="crpt-page">
      {sectionLinks}
      <PageTitle
        eyebrow="МАРКИРОВКА"
        title="Честный знак"
        subtitle="Каталог, заказы кодов и документы используют один вход в выбранном контуре."
      />
      {environmentControls}
      <p className="crpt-environment-note">
        {environment === 'sandbox'
          ? 'Песочница Честного знака: отдельные подключение, сессия, карточки и история операций.'
          : 'Рабочий контур Честного знака: отправленные и подписанные сведения поступают в промышленную систему.'}
      </p>
      {!canEdit ? (
        <Alert severity="info">
          Работа с Честным знаком доступна специалисту и администратору компании.
        </Alert>
      ) : (
        <CrptScope
          key={`${firmId}:${environment}`}
          environment={environment}
          declaration={declaration.currentData ?? null}
          onActivityChange={setMutating}
        >
          {connection ? (
            <CrptConnection
              environment={environment}
              onBack={() => requestNavigation('connection')}
              onUnsavedChange={setUnsaved}
            />
          ) : journal ? (
            historySubmissionId ? (
              <div className="space-y-4 p-4 md:p-6">
                <Button startIcon={<ArrowBackRounded />} onClick={() => openHistory()}>
                  К истории событий
                </Button>
                <CatalogSubmissionAttempts
                  key={historySubmissionId}
                  companyId={firmId}
                  submissionId={historySubmissionId}
                />
              </div>
            ) : (
              <CrptCatalogJournal
                companyId={firmId}
                onUnsavedChange={setUnsaved}
                onOpenHistory={openHistory}
              />
            )
          ) : (
            <>
              {service === 'catalog' && declaration.isError && (
                <Alert
                  severity="warning"
                  action={
                    <Button color="inherit" onClick={declaration.refetch}>
                      Повторить
                    </Button>
                  }
                >
                  Не удалось загрузить данные декларации для карточки.
                </Alert>
              )}
              <HonestSignApp
                companyId={firmId}
                catalogOnly
                onConfigureConnection={isAdmin ? () => requestNavigation('connection') : undefined}
                workspaceTitle={
                  service === 'suz'
                    ? 'СУЗ · управление заказами'
                    : service === 'packing'
                      ? 'Упаковка и агрегация'
                      : service === 'tools'
                        ? 'Проверки и выгрузки'
                        : service === 'documents'
                          ? 'Документы маркировки'
                          : undefined
                }
                workspaceEyebrow={
                  service === 'documents'
                    ? 'Честный знак · Документы'
                    : service === 'tools' || service === 'packing'
                      ? 'Честный знак · ГИС МТ'
                      : undefined
                }
                workspaceDescription={
                  service === 'suz'
                    ? 'Заказ, получение и архив кодов маркировки.'
                    : service === 'packing'
                      ? 'Наборы, транспортные упаковки и таможенные агрегаты.'
                      : service === 'tools'
                        ? 'Коды, документы, ЭДО и выгрузки ГИС МТ.'
                        : service === 'documents'
                          ? 'Подготовка, подписание и проверка результатов обработки.'
                          : undefined
                }
                catalogWorkspace={(thumbprint) =>
                  service === 'catalog' && declaration.isLoading ? (
                    <Loading />
                  ) : service === 'suz' ? (
                    <CrptSuzWorkspace
                      companyId={firmId}
                      environment={environment}
                      selectedThumbprint={thumbprint}
                      onUnsavedChange={setUnsaved}
                    />
                  ) : service === 'packing' ? (
                    <CrptPackingWorkspace
                      companyId={firmId}
                      environment={environment}
                      selectedThumbprint={thumbprint}
                      onUnsavedChange={setUnsaved}
                    />
                  ) : service === 'tools' ? (
                    <CrptTrueApiWorkspace
                      companyId={firmId}
                      environment={environment}
                      onUnsavedChange={setUnsaved}
                    />
                  ) : service === 'documents' ? (
                    <CrptDocumentsWorkspace
                      key={`${documentSection}-${logisticsOperationId ?? ''}`}
                      companyId={firmId}
                      environment={environment}
                      selectedThumbprint={thumbprint}
                      initialSection={documentSection}
                      logisticsOperationId={logisticsOperationId}
                      onUnsavedChange={setUnsaved}
                      onBusyChange={setDocumentsBusy}
                    />
                  ) : (
                    <CrptCatalogWorkspace
                      companyId={firmId}
                      environment={environment}
                      selectedThumbprint={thumbprint}
                      onUnsavedChange={setUnsaved}
                      onOpenHistory={openHistory}
                    />
                  )
                }
              />
            </>
          )}
        </CrptScope>
      )}
      <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {connection ? 'Закрыть настройки подключения?' : 'Закрыть подготовленные данные?'}
            </DialogTitle>
            <DialogDescription>
              {connection
                ? 'Введённые реквизиты ещё не сохранены.'
                : 'Несохранённые изменения и текущий список пакетного импорта будут закрыты. Сохранённые на сервере черновики доступны в журнале выбранного контура.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setPending(null)}>Продолжить работу</Button>
            <Button onClick={() => pending && navigate(pending)}>Перейти</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CrptScope({
  environment,
  declaration,
  children,
  onActivityChange,
  summary = false,
}: {
  environment: CrptEnvironment;
  declaration: Declaration | null;
  children: ReactNode;
  onActivityChange: (busy: boolean) => void;
  summary?: boolean;
}) {
  const { mode } = useAppearance();
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { retry: false },
        },
      }),
  );
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const release = activateCrptEnvironment(environment);
    setReady(true);
    return () => {
      void client.cancelQueries();
      client.clear();
      release();
    };
  }, [client, environment]);
  return (
    <div
      className={
        summary ? undefined : `marking-surface crpt-surface ${mode === 'dark' ? 'dark' : ''}`
      }
    >
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <MarkingDeclarationContext.Provider value={declaration}>
            <CrptActivity onChange={onActivityChange} />
            {ready ? children : <Loading />}
            <div id="marking-portals" />
            <Toaster theme={mode} position="bottom-right" richColors />
          </MarkingDeclarationContext.Provider>
        </I18nextProvider>
      </QueryClientProvider>
    </div>
  );
}
function CrptActivity({ onChange }: { onChange: (busy: boolean) => void }) {
  const count = useIsMutating();
  useEffect(() => {
    onChange(count > 0);
    return () => onChange(false);
  }, [count, onChange]);
  return null;
}

const connectionFields = {
  omsId: 'OMS ID',
  connectionId: 'Connection ID',
  participantInn: 'ИНН участника',
};
type ConnectionFields = Pick<MarkingSettings, keyof typeof connectionFields>;
const connectionKeys = Object.keys(connectionFields) as (keyof ConnectionFields)[];

function CrptConnection({
  environment,
  onBack,
  onUnsavedChange,
}: {
  environment: CrptEnvironment;
  onBack: () => void;
  onUnsavedChange: (unsaved: boolean) => void;
}) {
  const { firmId, firm, isAdmin } = useWorkspace();
  const dispatch = useDispatch();
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const url = `/api/firms/${firmId}/crpt/${environment}/settings`;
  const queryKey = ['crpt-connection', firmId, environment];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await apiClient.get<MarkingSettings>(url, { signal })).data,
  });
  const [draft, setDraft] = useState<ConnectionFields | null>(null);
  const fields = draft ?? query.data;
  const unsaved = !!draft && connectionKeys.some((key) => draft[key] !== query.data?.[key]);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    onUnsavedChange(unsaved);
    return () => onUnsavedChange(false);
  }, [onUnsavedChange, unsaved]);
  const save = useMutation({
    mutationFn: async ({ omsId, connectionId, participantInn }: ConnectionFields) => {
      try {
        const body = {
          omsId: omsId.trim(),
          connectionId: connectionId.trim(),
          participantInn: participantInn.trim(),
        };
        return (await apiClient.put<MarkingSettings>(url, body)).data;
      } catch (e) {
        throw toHttpError('Не удалось сохранить подключение.', e);
      }
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKey, settings);
      dispatch(api.util.invalidateTags(['Marking', 'Integrations']));
      setDraft(null);
    },
  });
  return (
    <Paper className="crpt-connection">
      <Button startIcon={<ArrowBackRounded />} onClick={onBack} disabled={save.isPending}>
        Назад
      </Button>
      <h2 ref={heading} tabIndex={-1}>
        Подключение · {environment === 'sandbox' ? 'песочница ЧЗ' : 'рабочий контур'}
      </h2>
      <p>
        ИНН и OMS ID сохраняются на сервере для компании «{firm?.name}» в выбранном контуре. OMS ID
        определяет, в какую систему управления заказами (СУЗ) отправлять запросы. Connection ID
        определяет устройство СУЗ, для которого Честный знак выдаёт токен при входе. Оба
        идентификатора можно найти в СУЗ в разделе «Устройства».
      </p>
      {fields ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (isAdmin && unsaved && !save.isPending) save.mutate(fields);
          }}
        >
          {connectionKeys.map((key) => (
            <TextField
              key={key}
              required={key !== 'connectionId'}
              helperText={
                key === 'connectionId'
                  ? 'Необязательно. Приоритет у устройства для текущего браузера и сертификата, затем у настроек сертификата, аккаунта и компании. Для одновременной работы нужны разные Connection ID.'
                  : key === 'omsId'
                    ? 'При смене ИНН или OMS ID завершатся сеансы ЧЗ компании и сбросятся привязки устройств к сертификатам.'
                    : undefined
              }
              fullWidth
              size="small"
              label={connectionFields[key]}
              value={fields[key]}
              disabled={!isAdmin || save.isPending}
              onChange={(e) => {
                save.reset();
                setDraft({ ...fields, [key]: e.target.value });
              }}
              inputProps={
                key === 'participantInn'
                  ? { inputMode: 'numeric', maxLength: 16 }
                  : { maxLength: 64 }
              }
            />
          ))}
          {save.isError && <Alert severity="error">{save.error.message}</Alert>}
          {save.isSuccess && (
            <Alert severity="success">
              Подключение сохранено. Доступ к ЧЗ проверяется отдельно при входе по УКЭП на этом
              компьютере.
            </Alert>
          )}
          {isAdmin ? (
            <Button type="submit" variant="contained" disabled={!unsaved || save.isPending}>
              {save.isPending ? 'Сохраняем…' : 'Сохранить подключение'}
            </Button>
          ) : (
            <Alert severity="info">Реквизиты подключения изменяет администратор компании.</Alert>
          )}
        </form>
      ) : query.isError ? (
        <Alert severity="error">
          Не удалось загрузить подключение.{' '}
          <Button onClick={() => void query.refetch()}>Повторить</Button>
        </Alert>
      ) : (
        <Loading />
      )}
    </Paper>
  );
}
