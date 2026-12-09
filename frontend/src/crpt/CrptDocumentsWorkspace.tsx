import { useEffect, useMemo, useState } from 'react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Tab,
  Tabs,
} from '@mui/material';
import { AddRounded, RefreshRounded } from '@mui/icons-material';
import { DocumentsWorkspace } from '../marking/components/honest-sign/DocumentsWorkspace';
import { HonestSignDocumentsRegistry } from '../marking/components/honest-sign/HonestSignDocumentsRegistry';
import { UtilisationBatchesHistory } from '../marking/components/honest-sign/UtilisationBatchesHistory';
import { documentsApiService } from '../marking/lib/honest-sign/documentsApiService';
import { participantsApiService } from '../marking/lib/honest-sign/participantsApiService';
import type { SubmittedUtilisationReport } from '../marking/lib/honest-sign/utilisationReport';
import { CrptSuzReceipts } from './CrptSuzReceipts';
import { CrptSuzSpecialReports } from './CrptSuzSpecialReports';
import { CrptTurnoverWorkspace } from './CrptTurnoverWorkspace';
import {
  CrptUtilisationHistory,
  utilisationHistoryKey,
  utilisationStatusKey,
  utilisationStatusLabel,
} from './CrptUtilisationHistory';
import type { CrptEnvironment } from './environment';

const turnoverSections = {
  introduction: 'Introduction',
  withdrawal: 'Withdrawal',
  direct: 'DirectDocument',
  eaeu: 'Eaeu',
} as const;
type Section = 'utilisation' | keyof typeof turnoverSections | 'receipts' | 'registry' | 'special';

type Props = {
  companyId: string;
  environment: CrptEnvironment;
  selectedThumbprint: string;
  initialSection?: keyof typeof turnoverSections | 'utilisation';
  logisticsOperationId?: string;
  onUnsavedChange: (value: boolean) => void;
  onBusyChange: (value: boolean) => void;
};

const noGroups: string[] = [];
const automaticUtilisationGroups = new Set(['lp', 'shoes', 'perfumery', 'tires', 'electronics']);

export function CrptDocumentsWorkspace({
  companyId,
  environment,
  selectedThumbprint,
  initialSection = 'utilisation',
  logisticsOperationId,
  onUnsavedChange,
  onBusyChange,
}: Props) {
  const client = useQueryClient();
  const [section, setSection] = useState<Section>(initialSection);
  const [formOpen, setFormOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Section | null>(null);
  const [report, setReport] = useState<SubmittedUtilisationReport | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const mutating = useIsMutating() > 0;
  const groups = useQuery({
    queryKey: ['suz-groups', companyId, environment],
    queryFn: () => participantsApiService.getParticipantProductGroups(),
    enabled: section === 'utilisation' || section === 'registry' || section === 'special',
  });
  const manualReportGroups = useMemo(
    () => groups.data?.filter((group) => !automaticUtilisationGroups.has(group)),
    [groups.data],
  );
  const hasSpecialReports = Boolean(groups.data?.length);
  const status = useQuery({
    queryKey: utilisationStatusKey(companyId, environment, report?.reportId),
    queryFn: async () => {
      const result = await documentsApiService.getUtilisationReportStatus(report!.reportId);
      void client.invalidateQueries({ queryKey: utilisationHistoryKey(companyId, environment) });
      return result;
    },
    enabled: section === 'utilisation' && !formOpen && !!report,
  });
  const reportStatus = status.data?.status ?? report?.status;

  useEffect(() => {
    onUnsavedChange(dirty);
    const guard = (event: BeforeUnloadEvent) => {
      if (!dirty && !busy && !mutating) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      onUnsavedChange(false);
      window.removeEventListener('beforeunload', guard);
    };
  }, [dirty, busy, mutating, onUnsavedChange]);
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  const go = (next: Section) => {
    setSection(next);
    setDirty(false);
    setBusy(false);
    setFormOpen(false);
    setPending(null);
  };
  const request = (next: Section) => {
    if (busy || mutating || (next === section && !formOpen)) return;
    if (dirty) setPending(next);
    else go(next);
  };

  return (
    <div className="crpt-suz crpt-documents">
      <Tabs
        value={section === 'special' ? 'utilisation' : section}
        onChange={(_, next: Section) => request(next)}
        aria-label="Разделы документов"
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
      >
        <Tab value="utilisation" label="Отчёты о нанесении" disabled={busy || mutating} />
        <Tab value="introduction" label="Ввод в оборот" disabled={busy || mutating} />
        <Tab value="withdrawal" label="Вывод из оборота" disabled={busy || mutating} />
        <Tab value="receipts" label="Квитанции СУЗ" disabled={busy || mutating} />
        <Tab value="registry" label="Обработанные в ГИС МТ" disabled={busy || mutating} />
        <Tab value="direct" label="Другие документы" disabled={busy || mutating} />
        <Tab value="eaeu" label="ЕАЭС" disabled={busy || mutating} />
      </Tabs>

      {groups.isError &&
        (section === 'utilisation' || section === 'registry' || section === 'special') && (
          <Alert
            severity="error"
            action={<Button onClick={() => void groups.refetch()}>Повторить</Button>}
          >
            {groups.error.message}
          </Alert>
        )}
      {section === 'utilisation' &&
        (formOpen ? (
          <DocumentsWorkspace
            companyId={companyId}
            productGroups={manualReportGroups ?? noGroups}
            selectedThumbprint={selectedThumbprint}
            allowSuzArchive
            onCancel={() => request('utilisation')}
            onBusyChange={setBusy}
            onDirtyChange={setDirty}
            onSubmitted={(nextReport) => {
              setReport(nextReport);
              void client.invalidateQueries({
                queryKey: utilisationHistoryKey(companyId, environment),
              });
              void client.invalidateQueries({
                queryKey: ['crpt-suz-receipts', companyId, environment],
              });
              go('utilisation');
            }}
          />
        ) : (
          <section className="crpt-panel">
            <div className="crpt-panel-heading">
              <div>
                <h2>Отчёты о нанесении кодов</h2>
                <p>Создайте отчёт по полным кодам маркировки или загрузите пакет файлов.</p>
              </div>
              <div className="crpt-toolbar">
                <Button
                  variant="outlined"
                  disabled={!hasSpecialReports}
                  onClick={() => request('special')}
                >
                  Особое нанесение
                </Button>
                <Button
                  variant="contained"
                  startIcon={<AddRounded />}
                  disabled={!manualReportGroups?.length}
                  onClick={() => setFormOpen(true)}
                >
                  Создать отчёт
                </Button>
              </div>
            </div>
            {groups.isSuccess && !!groups.data.length && !manualReportGroups?.length && (
              <Alert severity="info">
                Для подключённых товарных групп СУЗ формирует отчёты о нанесении автоматически.
              </Alert>
            )}
            {report && (
              <div className="crpt-document-report">
                <Alert
                  severity={
                    reportStatus === 'SUCCESS'
                      ? 'success'
                      : reportStatus === 'FAILED'
                        ? 'error'
                        : 'info'
                  }
                >
                  Отчёт {report.reportId} · кодов {report.codesCount} ·{' '}
                  {reportStatus ? utilisationStatusLabel(reportStatus) : 'Получен СУЗ'}
                  {status.data?.errorReason && <p>{status.data.errorReason}</p>}
                </Alert>
                {status.isError && <Alert severity="warning">{status.error.message}</Alert>}
                <div className="crpt-toolbar">
                  <Button
                    startIcon={<RefreshRounded />}
                    disabled={status.isFetching}
                    onClick={() => void status.refetch()}
                  >
                    Обновить статус отчёта
                  </Button>
                  <Button
                    onClick={() => {
                      setReceiptId(report.reportId);
                      go('receipts');
                    }}
                  >
                    Открыть квитанцию
                  </Button>
                </div>
              </div>
            )}
            <CrptUtilisationHistory
              companyId={companyId}
              environment={environment}
              productGroups={groups.data ?? noGroups}
              onOpenReceipt={(id) => {
                setReceiptId(id);
                go('receipts');
              }}
            />
            <UtilisationBatchesHistory
              companyId={companyId}
              onProcessed={() =>
                void client.invalidateQueries({
                  queryKey: utilisationHistoryKey(companyId, environment),
                })
              }
            />
          </section>
        ))}

      {section === 'special' && (
        <>
          <Button disabled={mutating} onClick={() => request('utilisation')}>
            К отчётам о нанесении
          </Button>
          <CrptSuzSpecialReports
            companyId={companyId}
            environment={environment}
            productGroups={groups.data ?? noGroups}
            selectedThumbprint={selectedThumbprint}
            onUnsavedChange={setDirty}
          />
        </>
      )}
      {(section === 'introduction' ||
        section === 'withdrawal' ||
        section === 'direct' ||
        section === 'eaeu') && (
        <CrptTurnoverWorkspace
          key={section}
          operation={turnoverSections[section]}
          companyId={companyId}
          environment={environment}
          selectedThumbprint={selectedThumbprint}
          onUnsavedChange={setDirty}
          logisticsOperationId={section === 'withdrawal' ? logisticsOperationId : undefined}
        />
      )}
      {section === 'receipts' && (
        <CrptSuzReceipts
          companyId={companyId}
          environment={environment}
          initialReceiptId={receiptId}
        />
      )}
      {section === 'registry' && (
        <HonestSignDocumentsRegistry
          companyId={companyId}
          productGroups={groups.data ?? noGroups}
          view="processed"
          allowExport
          paginated
        />
      )}

      <Dialog open={pending !== null} onClose={() => setPending(null)}>
        <DialogTitle>Закрыть форму?</DialogTitle>
        <DialogContent>Введённые данные текущей формы будут сброшены.</DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)}>Продолжить работу</Button>
          <Button onClick={() => pending && go(pending)}>Закрыть форму</Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
