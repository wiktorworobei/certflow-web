import { DeclarationBuilder } from '../DeclarationBuilder';
import { ClaimReview } from '../fgis/ClaimReview';
import { SendProjectDraft } from '../fgis/SendProjectDraft';
import { SaveDraftJson } from '../fgis/SaveDraftJson';
import { isDesktop } from '../desktopRuntime';
import { declarationTabs, emptyWorkspace, type DeclarationWorkspace } from '../workspaceTypes';
import '../declarationWorkspace.css';
import type { EvidenceWorkflow } from '../evidenceTypes';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { FormProvider, useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Menu, MenuItem, TextField, Tooltip, Typography } from '@mui/material';
import { ArrowBackRounded, CheckCircleOutlineRounded, SaveOutlined, FileDownloadOutlined, KeyboardArrowDownRounded, ArchiveOutlined, ContentCopyOutlined, UnarchiveOutlined } from '@mui/icons-material';
import { ArchiveDeclarationDialog } from '../ArchiveDeclarationDialog';
import { ArchiveSelectionDialog, type ArchiveSelection } from '../ArchiveSelectionDialog';
import { DeclarationApplyFieldsDialog } from '../DeclarationApplyFieldsDialog';
import { api, download } from '../store';
import { ErrorState, Loading, useNotify, useWorkspace } from '../common';
import { DeclarationStage } from '../DeclarationStage';
import { dateTime, emptyDeclaration, errorMessage, statusLabels, type Declaration, type Party, type Product, type SaveDeclaration, type Status } from '../types';

type SaveStage = 'Draft' | 'Ready';

const schema: yup.ObjectSchema<SaveDeclaration> = yup.object({
  fgisStage: yup.mixed<import('../types').FgisStage>().optional(),
  evidence: yup.mixed<EvidenceWorkflow>().optional(),
  workspace: yup.mixed<DeclarationWorkspace>().optional(),
  title: yup.string().trim().required('Укажите название документа').max(250), kind: yup.string().required(), scheme: yup.string().required(),
  applicant: yup.mixed<Party>().defined(), manufacturer: yup.mixed<Party>().defined(), product: yup.mixed<Product>().defined(),
  regulations: yup.array(yup.string().defined()).defined(), reports: yup.array(yup.mixed<import('../types').Report>().defined()).defined(),
  additionalInfo: yup.string().defined(), adoptedAt: yup.string().nullable().defined(), validUntil: yup.string().nullable().defined(), revision: yup.number().defined(),
});
const transitions: Record<Status, Status[]> = { Draft: ['InReview', 'Archived'], InReview: ['Ready', 'Draft', 'Archived'], Ready: ['Registered', 'Draft', 'Archived'], Registered: ['Suspended', 'Revoked', 'Archived'], Suspended: ['Registered', 'Revoked', 'Archived'], Revoked: ['Archived'], Archived: [] };

function formValues(document?: SaveDeclaration): SaveDeclaration {
  const empty = emptyDeclaration();
  return { ...empty, ...document, title: document?.title ?? 'Новая декларация', applicant: { ...empty.applicant, ...document?.applicant }, manufacturer: { ...empty.manufacturer, ...document?.manufacturer }, product: { ...empty.product, ...document?.product },
    workspace: { ...emptyWorkspace(), ...document?.workspace, sections: Object.fromEntries(declarationTabs.map(([key]) => [key, { number: '', date: null, content: '', notes: '', completed: false, ...document?.workspace?.sections[key] }])) } };
}

// Use the response as the new baseline while keeping edits made during a request.
function keepNewerChanges(saved: unknown, submitted: unknown, current: unknown): unknown {
  if (JSON.stringify(submitted) === JSON.stringify(current)) return saved;
  if (Array.isArray(saved) && Array.isArray(submitted) && Array.isArray(current)) {
    return saved.length === submitted.length && submitted.length === current.length
      ? current.map((value, index) => keepNewerChanges(saved[index], submitted[index], value)) : current;
  }
  if (saved && submitted && current && typeof saved === 'object' && typeof submitted === 'object' && typeof current === 'object' && !Array.isArray(current)) {
    const result = { ...saved } as Record<string, unknown>;
    for (const [key, value] of Object.entries(current)) result[key] = keepNewerChanges((saved as Record<string, unknown>)[key], (submitted as Record<string, unknown>)[key], value);
    return result;
  }
  return current;
}

export function DeclarationEditor() {
  const { id: routeId } = useParams(); const id = routeId === 'new' ? undefined : routeId;
  const { firmId } = useWorkspace();
  return <DeclarationEditorForm key={`${firmId}:${id}`} id={id}/>;
}

function DeclarationEditorForm({ id }: { id?: string }) {
  const navigate = useNavigate(); const notify = useNotify(); const { firmId, canEdit } = useWorkspace();
  const { currentData: document, isLoading, error, refetch } = api.useDeclarationQuery({ firmId, id: id ?? '' }, { skip: !id });
  const [save, { isLoading: saving }] = api.useSaveDeclarationMutation(); const [changeStatus, { isLoading: changing }] = api.useChangeStatusMutation();
  const [copy, { isLoading: copying }] = api.useCopyDeclarationMutation();
  const form = useForm<SaveDeclaration>({ defaultValues: formValues(), resolver: yupResolver(schema) });
  const { reset, handleSubmit, getValues, formState: { isDirty } } = form;
  const saveInFlight = useRef(false); const mounted = useRef(true);
  const copyInFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = useRef(isDirty); dirty.current = isDirty; const loadedId = useRef<string | undefined>(undefined);
  useEffect(() => { if (document && !saveInFlight.current && (!dirty.current || loadedId.current !== document.id) && document.revision >= getValues('revision')) { reset(formValues(document)); loadedId.current = document.id; } }, [document, reset, getValues]);
  useEffect(() => { const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); }; window.addEventListener('beforeunload', beforeUnload); return () => window.removeEventListener('beforeunload', beforeUnload); }, []);
  const [printReady, setPrintReady] = useState(false); const [exporting, setExporting] = useState(false); const [serverError, setServerError] = useState('');
  const [autosaving, setAutosaving] = useState(false); const [autosavedAt, setAutosavedAt] = useState<string>();
  const [applyFieldsOpen, setApplyFieldsOpen] = useState(false);
  const [reviewingDraft, setReviewingDraft] = useState(false);
  useEffect(() => { if (!id) { reset(formValues()); loadedId.current = undefined; } }, [id, firmId, reset]);
  const [statusMenu, setStatusMenu] = useState<HTMLElement | null>(null); const [statusTarget, setStatusTarget] = useState<Status | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<ArchiveSelection | null>(null);
  useEffect(() => { setRestoreTarget(null); }, [firmId, id]);
  const [reason, setReason] = useState(''); const [registrationNumber, setRegistrationNumber] = useState(''); const [registryUrl, setRegistryUrl] = useState(''); const [statusError, setStatusError] = useState('');
  const [receipt, setReceipt] = useState<Declaration>();
  const sent = !!receipt || document?.fgisStage === 'Sent' || !!document?.workspace?.fgisDraft?.documentId;
  const stage = document?.fgisStage ?? (document?.status === 'Ready' ? 'Ready' : 'Draft');
  const readOnly = sent || !!document?.fgisClaim || !canEdit || !!document && document.status !== 'Draft' && document.status !== 'InReview';
  const leaving = useBlocker(({ currentLocation, nextLocation }) =>
    !!id && !readOnly && dirty.current && currentLocation.pathname !== nextLocation.pathname);
  const busy = saving || changing || exporting || copying || form.formState.isSubmitting;
  const copyDisabled = (!sent && isDirty) || busy || reviewingDraft;
  const copySource = document?.workspace?.copySource;

  async function copyDocument() {
    if (!document || !canEdit || copyDisabled || (!sent && dirty.current) || saveInFlight.current || copyInFlight.current) return;
    copyInFlight.current = true;
    try {
      const result = await copy({ firmId, id: document.id }).unwrap();
      if (!mounted.current) return;
      notify('Создана новая копия документа');
      navigate(`/declarations/${result.id}`);
    } catch (error) { if (mounted.current) notify(errorMessage(error), 'error'); }
    finally { copyInFlight.current = false; }
  }
  async function submit(data: SaveDeclaration, submitted: SaveDeclaration, automatic = false, fgisStage?: SaveStage) {
    if (saveInFlight.current || readOnly) return;
    saveInFlight.current = true;
    setServerError('');
    if (automatic) setAutosaving(true);
    try {
      // Never replay a response-only stage (Sent/Error) as a user-selected status.
      const payload = { ...data, fgisStage };
      const result = await save({ firmId, id, data: payload }).unwrap();
      if (!mounted.current) return;
      const savedValues = formValues(result);
      const current = keepNewerChanges(savedValues, submitted, getValues()) as SaveDeclaration;
      reset(savedValues);
      if (JSON.stringify(current) !== JSON.stringify(savedValues)) reset(current, { keepDefaultValues: true });
      loadedId.current = result.id;
      if (automatic) setAutosavedAt(result.updatedAt);
      else {
        setAutosavedAt(undefined);
        notify(fgisStage === 'Ready' ? 'Декларация готова к отправке во ФГИС' : fgisStage === 'Draft' ? 'Декларация сохранена как черновик' : 'Декларация сохранена');
      }
      if (!id) navigate(`/declarations/${result.id}`, { replace: true });
      return result;
    }
    catch (e) { if (mounted.current) setServerError(automatic ? `Не удалось автоматически сохранить декларацию. ${errorMessage(e)} Изменения остались в форме.` : errorMessage(e)); }
    finally { saveInFlight.current = false; if (mounted.current) setAutosaving(false); }
  }
  async function saveForm(automatic = false, fgisStage?: SaveStage) {
    const submitted = structuredClone(getValues());
    let saved: Declaration | undefined;
    await handleSubmit(async data => { saved = await submit(data, submitted, automatic, fgisStage); }, () => {
      setServerError((automatic ? 'Автосохранение не выполнено. ' : '') + 'Проверьте название, вид документа и схему декларирования. Изменения остались в форме.');
    })();
    return saved;
  }
  async function saveAndLeave(fgisStage: SaveStage) {
    if (leaving.state !== 'blocked' || busy || readOnly) return;
    const saved = await saveForm(false, fgisStage);
    if (saved && mounted.current) leaving.proceed();
  }
  async function prepareFieldSource() {
    if (!document || readOnly || saveInFlight.current) return;
    if (!dirty.current) return getValues('revision');
    const saved = await saveForm();
    if (mounted.current) return saved?.revision;
  }
  function onDraftLinked(linked: Declaration) {
    if (linked.id === id && (linked.fgisStage === 'Sent' || linked.workspace?.fgisDraft?.documentId)) setReceipt(linked);
    if (!document || linked.id !== document.id || getValues('revision') !== document.revision) return;
    // Linking changes the server revision. Rebase unsaved fields on that response.
    const saved = formValues(linked);
    const current = keepNewerChanges(saved, formValues(document), getValues()) as SaveDeclaration;
    reset(saved);
    if (JSON.stringify(current) !== JSON.stringify(saved)) reset(current, { keepDefaultValues: true });
  }
  const autosave = useRef(() => {});
  autosave.current = () => {
    if (!id || !document || readOnly || !dirty.current || saveInFlight.current || busy || leaving.state !== 'unblocked' || statusTarget || restoreTarget || applyFieldsOpen || reviewingDraft) return;
    void saveForm(true);
  };
  useEffect(() => { const timer = window.setInterval(() => autosave.current(), 60_000); return () => window.clearInterval(timer); }, []);
  async function exportDocument(format: string) {
    if (exporting || saving || !printReady) return;
    const submitted = structuredClone(getValues());
    await handleSubmit(async data => {
      setExporting(true);
      try {
        const result = !document || isDirty ? await submit(data, submitted) : document;
        if (result) await download(`/firms/${firmId}/declarations/${result.id}/export/${format}?revision=${result.revision}`, `${result.reference}.${format}`);
      } catch (e) { notify(errorMessage(e), 'error'); }
      finally { setExporting(false); }
    }, () => notify('Проверьте обязательные поля в деле декларации.', 'error'))();
  }
  async function confirmStatus() {
    if (!document || !statusTarget) return; setStatusError('');
    try { const result = await changeStatus({ firmId, id: document.id, status: statusTarget, revision: document.revision, reason, registrationNumber, registryUrl }).unwrap(); reset(formValues(result)); setStatusTarget(null); notify('Статус обновлён'); }
    catch (e) { setStatusError(errorMessage(e)); }
  }
  function openStatus(status: Status, number = '') {
    setStatusTarget(status);
    setStatusMenu(null);
    setReason('');
    setRegistrationNumber(number);
    setRegistryUrl('');
    setStatusError('');
  }
  function useRegistrationNumber(number: string) {
    if (canEdit && document?.status === 'Ready' && !dirty.current && !saveInFlight.current && !changing) openStatus('Registered', number);
  }
  if (isLoading && loadedId.current !== id) return <Loading/>;
  if (error && !document) return <ErrorState error={error} retry={refetch}/>;
  if (!id && !canEdit) return <Alert severity="warning">У вас нет прав на создание документов.</Alert>;
  const back = <button className="back-link" onClick={() => navigate('/declarations')}><ArrowBackRounded sx={{ fontSize: 17 }}/>К реестру деклараций</button>;
  const copyButton = document && canEdit && <Tooltip title={!sent && isDirty ? 'Сначала сохраните изменения' : ''}><span><Button variant={sent ? 'contained' : 'outlined'} startIcon={<ContentCopyOutlined/>} disabled={copyDisabled} onClick={() => void copyDocument()}>{copying ? 'Копируем…' : 'Создать копию'}</Button></span></Tooltip>;
  if (document?.fgisClaim && !reviewingDraft && !isDirty) return <>
    {back}
    <Typography variant="h4" component="h1">{document.title}</Typography>
    <ClaimReview key={document.revision} document={document}/>
  </>;
  // Let the transfer dialog show the receipt before switching to the locked view.
  if (document && sent && !reviewingDraft) {
    const remoteId = (receipt ?? document).workspace?.fgisDraft?.documentId;
    return <>
      {back}
      <div className="editor-title">
        <div>
          <div className="eyebrow">{document.reference}</div>
          <Typography variant="h4" component="h1">{document.title}</Typography>
          <div className="editor-title-meta">
            <DeclarationStage status={document.status} sent fgisStage="Sent"/>
            {remoteId && <span>ID ФГИС {remoteId}</span>}
          </div>
        </div>
        <div className="page-actions">{copyButton}</div>
      </div>
      <Alert severity="success">Декларация отправлена во ФГИС. {canEdit && 'Чтобы внести изменения, создайте копию. Она сохранится как новый черновик.'}</Alert>
    </>;
  }
  return <FormProvider {...form}>
    {back}
    {document?.status === 'Archived' && <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => navigate('/declarations?status=Archived')}>Открыть архив</Button>}>Декларация находится в архиве. Данные, файлы и история сохранены.</Alert>}
    {document && <Button variant="text" sx={{ mb: 2 }} onClick={() => navigate(`/marking?declarationId=${document.id}`)}>Связанные товары</Button>}
    {!isDesktop && document && canEdit && <Button variant="text" sx={{ mb: 2 }} onClick={() => navigate(`/crpt?declarationId=${document.id}`)}>Честный знак</Button>}
    {document && <Button variant="text" sx={{ mb: 2 }} disabled={isDirty} onClick={() => navigate(`/logistics?declarationId=${document.id}`)}>Операции логистики</Button>}
    <div className="editor-title"><div><div className="eyebrow">{document?.reference ?? 'НОВЫЙ ДОКУМЕНТ'}{document?.isSample && <span className="sample-label">Учебный пример</span>}</div><Typography variant="h4" component="h1">{document?.title ?? 'Новая декларация'}</Typography><div className="editor-title-meta"><DeclarationStage status={document?.status ?? 'Draft'} sent={sent} fgisStage={stage}/><span>{document ? `Обновлено ${dateTime(document.updatedAt)}` : 'Заполните основные сведения и сохраните документ'}</span>{isDirty && <span className="unsaved-label">Есть изменения</span>}{!readOnly && <span role="status" aria-live="polite">{autosaving ? 'Автосохранение…' : autosavedAt ? `Автосохранено ${dateTime(autosavedAt)}` : 'Автосохранение каждую минуту'}</span>}</div></div><div className="page-actions">
      <SaveDraftJson getSource={getValues} reference={document?.reference}/>
      {document && canEdit && <SendProjectDraft document={document} disabled={isDirty || busy} onReview={setReviewingDraft} onLinked={onDraftLinked}/>}
      {['docx','pdf','zip'].map(format => <Button key={format} variant="outlined" startIcon={format === 'docx' ? <FileDownloadOutlined/> : undefined} disabled={!printReady || saving || exporting} onClick={() => void exportDocument(format)}>{format === 'docx' ? 'Word' : format === 'pdf' ? 'PDF' : 'Комплект ZIP'}</Button>)}
      {copyButton}
      {document && !readOnly && <Button variant="outlined" disabled={saving || changing || exporting || copying} onClick={() => setApplyFieldsOpen(true)}>Обновить поля в других макетах</Button>}
      {document && canEdit && document.status !== 'Archived' && <Tooltip title={isDirty ? 'Сначала сохраните изменения' : 'Убрать из рабочего списка, сохранив документ'}><span><Button variant="outlined" startIcon={<ArchiveOutlined/>} disabled={isDirty || saving || changing} onClick={() => setStatusTarget('Archived')}>В архив</Button></span></Tooltip>}
      {document && canEdit && document.status === 'Archived' && <Button variant="contained" startIcon={<UnarchiveOutlined/>} disabled={saving || changing} onClick={() => setRestoreTarget({ id: document.id, revision: document.revision, title: document.title })}>Восстановить из архива</Button>}
      {!readOnly && <>
        <Button variant="outlined" disabled={busy} onClick={() => void saveForm(false, stage === 'Ready' ? 'Draft' : 'Ready')}
          startIcon={stage !== 'Ready' ? <CheckCircleOutlineRounded/> : undefined}>
          {stage === 'Ready' ? 'Вернуть в черновики' : 'Готова к отправке во ФГИС'}
        </Button>
        <Button variant="contained" startIcon={<SaveOutlined/>} disabled={busy} onClick={() => void saveForm()}>{saving ? 'Сохраняем…' : 'Сохранить'}</Button>
      </>}
    </div></div>
    {copySource && <Typography variant="body2" sx={{ mb: 2 }}><Link component={RouterLink} to={`/declarations/${copySource.id}`}>Исходная декларация {copySource.reference}</Link></Typography>}
    {serverError && <Alert severity="error" onClose={() => setServerError('')} sx={{ mb: 2 }}>{serverError}</Alert>}
    {readOnly && canEdit && <Alert severity="info" sx={{ mb: 2 }}>Данные этого документа защищены от изменения. Для готовой декларации можно вернуться в черновик; зарегистрированный документ можно использовать как основу для копии.</Alert>}
    {document && canEdit && transitions[document.status].length > 0 && <Button variant="outlined" endIcon={<KeyboardArrowDownRounded/>} disabled={isDirty || saving || exporting} onClick={e => setStatusMenu(e.currentTarget)}>Изменить статус</Button>}
    {canEdit && document && ['Draft', 'InReview', 'Ready'].includes(document.status) && (
      stage === 'Error'
        ? <Alert severity="error" sx={{ my: 2 }}>Ошибка отправки во ФГИС. Перед повторной отправкой проверьте, появился ли черновик в списке ФГИС.</Alert>
        : <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
            {isDirty ? 'Сохраните изменения перед отправкой во ФГИС.' : isDesktop
              ? 'После входа во ФГИС можно отправить даже неполный черновик.'
              : 'Можно отправить даже неполный черновик через расширение или открыть эту декларацию в приложении для Windows и войти во ФГИС.'}
          </Typography>
    )}
    {document && !isDirty && document.missingRequirements.length > 0 && <details className="builder-requirements"><summary>Нужно дополнить: {document.missingRequirements.length}</summary><ul>{document.missingRequirements.map(item => <li key={item}>{item}</li>)}</ul></details>}
    <DeclarationBuilder key={firmId} document={document} readOnly={readOnly} disabled={(saving && !autosaving) || exporting || copying} onPreviewState={setPrintReady} onUseRegistration={useRegistrationNumber}/>
    {document && !readOnly && applyFieldsOpen && <DeclarationApplyFieldsDialog declarationId={document.id} isDirty={isDirty}
      prepareSource={prepareFieldSource} refreshSource={() => { if (!dirty.current) void refetch(); }} onClose={() => setApplyFieldsOpen(false)}/>}
    <Menu anchorEl={statusMenu} open={!!statusMenu} onClose={() => setStatusMenu(null)}>{document && transitions[document.status].map(status => <MenuItem key={status} onClick={() => openStatus(status)}>{status === 'Registered' && document.status === 'Ready' ? 'Учесть регистрацию' : status === 'Archived' ? 'В архив' : statusLabels[status]}</MenuItem>)}</Menu>
    {document && statusTarget === 'Archived' && <ArchiveDeclarationDialog declaration={document} onClose={() => setStatusTarget(null)} onArchived={result => reset(formValues(result))}/>}
    {restoreTarget && <ArchiveSelectionDialog key={`${firmId}:${id}`} entity="declarations" items={[restoreTarget]} action="restore" onClose={() => setRestoreTarget(null)} onComplete={() => void refetch()}/>}
    {leaving.state === 'blocked' && <Dialog
      open maxWidth="xs" fullWidth aria-labelledby="leave-declaration-title"
      onClose={() => { if (!busy) leaving.reset(); }}>
      <DialogTitle id="leave-declaration-title">Сохранить изменения?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Выберите статус декларации перед выходом. Отправка во ФГИС выполняется отдельно.
        </Typography>
        {serverError && <Alert severity="error" sx={{ mb: 2 }}>{serverError}</Alert>}
        <Button fullWidth disabled={busy || readOnly} variant="contained" startIcon={<SaveOutlined/>}
          onClick={() => void saveAndLeave('Draft')}>Сохранить как черновик</Button>
        <Button fullWidth disabled={busy || readOnly} variant="outlined" sx={{ mt: 1.25 }} startIcon={<CheckCircleOutlineRounded/>}
          onClick={() => void saveAndLeave('Ready')}>Готова к отправке во ФГИС</Button>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, pb: 2, flexWrap: 'wrap' }}>
        <Button color="error" disabled={busy} onClick={() => leaving.proceed()}>Выйти без сохранения</Button>
        <Button disabled={busy} onClick={() => leaving.reset()}>Отмена</Button>
      </DialogActions>
    </Dialog>}
    <Dialog open={!!statusTarget && statusTarget !== 'Archived'} onClose={() => !changing && setStatusTarget(null)} maxWidth="sm" fullWidth><DialogTitle>{statusTarget === 'Registered' && document?.status === 'Ready' ? 'Учесть регистрацию документа' : statusTarget ? statusLabels[statusTarget] : ''}</DialogTitle><DialogContent><Typography color="text.secondary" sx={{ mb: 2 }}>Изменение будет записано в историю декларации.</Typography>
      {statusTarget === 'Registered' && document?.status === 'Ready' && <><Alert severity="info" sx={{ mb: 2 }}>Укажите сведения уже зарегистрированного документа. Это действие не отправляет декларацию в ФГИС и не подтверждает регистрацию автоматически.</Alert><TextField label="Регистрационный номер" value={registrationNumber} onChange={e => setRegistrationNumber(e.target.value)} sx={{ mb: 2 }} required/><TextField label="HTTPS-ссылка на запись в реестре" value={registryUrl} onChange={e => setRegistryUrl(e.target.value)} sx={{ mb: 2 }}/></>}
      <TextField multiline minRows={3} label={statusTarget === 'Revoked' || statusTarget === 'Suspended' ? 'Причина (обязательно)' : 'Комментарий'} value={reason} onChange={e => setReason(e.target.value)} inputProps={{ maxLength: 2000 }}/>{statusError && <Alert severity="error" sx={{ mt: 2 }}>{statusError}</Alert>}
    </DialogContent><DialogActions sx={{ p: 2.5 }}><Button onClick={() => setStatusTarget(null)} disabled={changing}>Отмена</Button><Button variant="contained" disabled={changing} onClick={() => void confirmStatus()}>{changing ? 'Сохраняем…' : 'Подтвердить'}</Button></DialogActions></Dialog>
  </FormProvider>;
}
