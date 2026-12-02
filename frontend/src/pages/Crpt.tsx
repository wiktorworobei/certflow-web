import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDispatch } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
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
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Paper,
  Tab,
  Tabs,
  TextField,
} from '@mui/material';
import { ArrowBackRounded, OpenInNewRounded, VerifiedOutlined } from '@mui/icons-material';
import { PageTitle, Loading, useWorkspace } from '../common';
import { useAppearance } from '../theme';
import { HonestSignApp } from '../marking/components/honest-sign/honest-sign-app';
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
import { api } from '../store';
import type { Declaration, MarkingSettings } from '../types';
import '../marking/marking.css';
import '../crpt/crpt.css';

type CrptService = 'catalog' | 'suz' | 'documents';
type CrptNavigationTarget = CrptEnvironment | 'connection' | { sidebarQuery: string };

export function Crpt() {
  const [params, setParams] = useSearchParams();
  const environment: CrptEnvironment =
    params.get('environment') === 'production' ? 'production' : 'sandbox';
  const summary = isCrptSummary(params);
  const serviceParam =
    params.get('service') ??
    (params.has('documentTab') || params.has('logisticsOperationId') ? 'documents' : null);
  const service: CrptService =
    serviceParam === 'suz' || serviceParam === 'documents' ? serviceParam : 'catalog';
  const connection = params.get('view') === 'connection';
  const journal = params.get('view') === 'journal';
  const { firmId, canEdit, isAdmin } = useWorkspace();
  const declarationId = params.get('declarationId') ?? '';
  const logisticsOperationId = params.get('logisticsOperationId') ?? undefined;
  const documentTab = params.get('documentTab');
  const documentSection =
    documentTab === 'withdrawal' || documentTab === 'introduction'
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
    const next = new URLSearchParams(typeof target === 'object' ? target.sidebarQuery : params);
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
  useEffect(() => {
    const openSidebarSection = (event: Event) => {
      const url = new URL((event as CustomEvent<string>).detail, window.location.origin);
      if (url.pathname !== '/crpt') return;
      event.preventDefault();
      const currentSection = summary
        ? 'summary'
        : connection
          ? 'connection'
          : journal
            ? 'journal'
            : service;
      const nextSection = isCrptSummary(url.searchParams)
        ? 'summary'
        : (url.searchParams.get('view') ?? url.searchParams.get('service'));
      if (nextSection === currentSection) return;
      requestNavigation({ sidebarQuery: url.search });
    };
    window.addEventListener('znaq:crpt-section', openSidebarSection);
    return () => window.removeEventListener('znaq:crpt-section', openSidebarSection);
  });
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
    );
  }
  return (
    <div className="crpt-page">
      <PageTitle
        eyebrow="ЭКОСИСТЕМА ЗNAK / МАРКИРОВКА"
        title="ЗNAK.CRPT"
        subtitle={
          journal
            ? 'История обращений к Честному знаку в выбранном контуре.'
            : service === 'suz'
              ? 'Станция управления заказами. От заказа КМ до сохранённых кодов.'
              : service === 'documents'
                ? 'Отчёты о нанесении, документы оборота и квитанции Честного знака.'
                : 'Национальный каталог. От первой карточки до публикации в Честном знаке.'
        }
      >
        <Button
          component="a"
          href={
            service !== 'catalog'
              ? 'https://docs.crpt.ru/gismt/files/pdf/API_%D0%A1%D0%A3%D0%97_3.0.pdf'
              : 'https://docs.crpt.ru/gismt/API_%D0%9D%D0%9A/'
          }
          target="_blank"
          rel="noopener noreferrer"
          endIcon={<OpenInNewRounded />}
        >
          Документация
        </Button>
      </PageTitle>
      {service !== 'documents' && (
        <div className="crpt-banner">
          <span className="crpt-banner-symbol">
            <VerifiedOutlined />
          </span>
          <div>
            <strong>
              {service === 'suz'
                ? 'От товара — к коду маркировки.'
                : 'Один каталог. Весь путь товара.'}
            </strong>
            <p>
              {service === 'suz'
                ? 'Заказы, блоки кодов и документы — под контролем в каждом контуре.'
                : 'Единицы, комплекты, наборы и технические карточки — в одном рабочем пространстве.'}
            </p>
          </div>
          <span className="crpt-version">
            {service === 'suz' ? 'API СУЗ · 3.0.40' : 'API НК · v5.69'}
          </span>
        </div>
      )}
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
          key={`${firmId}:${environment}:${service}`}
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
            <CrptCatalogJournal companyId={firmId} onUnsavedChange={setUnsaved} />
          ) : declaration.isLoading ? (
            <Loading />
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
                    : service === 'documents'
                      ? 'Документы маркировки'
                      : undefined
                }
                workspaceEyebrow={service === 'documents' ? 'Честный знак · Документы' : undefined}
                workspaceDescription={
                  service === 'suz'
                    ? 'Заказ, получение и архив кодов маркировки.'
                    : service === 'documents'
                      ? 'Подготовка, подписание и проверка результатов обработки.'
                      : undefined
                }
                catalogWorkspace={(thumbprint) =>
                  service === 'suz' ? (
                    <CrptSuzWorkspace
                      companyId={firmId}
                      environment={environment}
                      selectedThumbprint={thumbprint}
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
                    />
                  )
                }
              />
            </>
          )}
        </CrptScope>
      )}
      <Dialog open={!!pending} onClose={() => setPending(null)}>
        <DialogTitle>
          {connection ? 'Закрыть настройки подключения?' : 'Закрыть подготовленные данные?'}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {connection
              ? 'Введённые реквизиты ещё не сохранены.'
              : 'Несохранённые изменения и текущий список пакетного импорта будут закрыты. Сохранённые на сервере черновики доступны в журнале выбранного контура.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)}>Продолжить работу</Button>
          <Button onClick={() => pending && navigate(pending)}>Перейти</Button>
        </DialogActions>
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
        Реквизиты сохраняются для компании «{firm?.name}» в выбранном контуре. OMS ID и Connection
        ID доступны в разделе «Устройства» СУЗ.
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
              required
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
              Подключение сохранено. Вернитесь к работе и войдите по УКЭП.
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
