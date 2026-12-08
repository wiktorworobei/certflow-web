import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { Alert, Button, CircularProgress, LinearProgress, MenuItem, TextField, Typography } from '@mui/material';
import { ArrowForwardRounded, CheckCircleOutlineRounded, EditOutlined, RestartAltRounded } from '@mui/icons-material';
import { api } from './store';
import { apiUrl } from './apiUrl';
import { isDesktop, styleNonce } from './desktopRuntime';
import { useWorkspace } from './common';
import { errorMessage, type Declaration, type DeclarationPrintLayout, type SaveDeclaration } from './types';
import { applicantAddressPrintKey, DeclarationField as Field, DeclarationParty } from './DeclarationFields';
import { DeclarationProductCatalog } from './DeclarationProductCatalog';
import { DeclarationBatchFields } from './DeclarationBatchFields';
import { DeclarationTnVedField } from './DeclarationTnVedField';
import { DeclarationOkpd2Field } from './DeclarationOkpd2Field';
import { NormativeDocumentsField } from './NormativeDocumentsField';
import { DeclarationProductGroups } from './DeclarationProductGroups';
import { DeclarationPartyImport } from './DeclarationPartyImport';
import { copyDeclarationParty } from './declarationPartyCopy';
import { canRecordOpenValidity, DeclarationValidityFields } from './DeclarationValidityFields';
import { DeclarationCaseWorkspace, openDeclarationCase } from './DeclarationCaseWorkspace';
import { DraftFields } from './fgis/DraftFields';
import './declarationBuilder.css';

type Group = 'applicant' | 'manufacturer' | 'product' | 'regulations' | 'evidence' | 'dates' | 'additional' | 'scheme' | 'appendices';
const groups: Record<Group, { title: string; keys: string[] }> = {
  applicant: { title: 'Заявитель', keys: ['Заявитель',applicantAddressPrintKey,'Основной государственный регистрационный номер','Контактные сведения','в лице','Подпись заявителя'] },
  manufacturer: { title: 'Изготовитель', keys: ['Изготовитель','Место нахождения и адрес места осуществления деятельности по изготовлению продукции'] },
  product: { title: 'Продукция', keys: ['заявляет, что','Код (коды) ТН ВЭД ЕАЭС','production'] },
  regulations: { title: 'Технические регламенты', keys: ['соответствует требованиям'] },
  evidence: { title: 'Основания и испытания', keys: ['Декларация о соответствии принята на основании','Стандарты и методы испытаний','Нормативное основание'] },
  dates: { title: 'Срок действия', keys: ['Дата принятия декларации о соответствии','Декларация о соответствии действительна до'] },
  additional: { title: 'Дополнительная информация', keys: ['Дополнительная информация'] },
  scheme: { title: 'Схема и вид документа', keys: ['Схема декларирования соответствия'] },
  appendices: { title: 'Приложения', keys: ['appendix-products','appendix-addresses','appendix-standards','appendix-free'] },
};
const groupForKey = (key: string) => (Object.keys(groups) as Group[]).find(group => groups[group].keys.includes(key));
const applicantAddressSources = ['applicant', 'applicant.address', 'applicant.country', 'applicant.inn', 'applicant.ogrn', 'applicant.kpp'];

export function DeclarationBuilder({ document: saved, readOnly, disabled, onPreviewState, onUseRegistration }: {
  document?: Declaration;
  readOnly: boolean;
  disabled: boolean;
  onPreviewState: (ready: boolean) => void;
  onUseRegistration?: (registrationNumber: string) => void;
}) {
  const form = useFormContext<SaveDeclaration>(); const { firmId } = useWorkspace();
  const values = useWatch({ control: form.control }) as SaveDeclaration;
  const [loadPreview] = api.useDeclarationPreviewMutation();
  const [preview, setPreview] = useState<DeclarationPrintLayout>(); const [failure, setFailure] = useState(''); const [pending, setPending] = useState(true); const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<Group>('applicant'); const [selectedKey, setSelectedKey] = useState('Заявитель');
  const [editing, setEditing] = useState<{ key: string; text: string }>(); const contextRef = useRef<HTMLElement>(null);
  const previousId = useRef(saved?.id);
  useEffect(() => {
    if (previousId.current && previousId.current !== saved?.id) { setPreview(undefined); setSelected('applicant'); setSelectedKey('Заявитель'); setEditing(undefined); }
    previousId.current = saved?.id;
  }, [saved?.id]);
  // Extra SRD fields never affect the printed page or require a new preview.
  const printWorkspace = values.workspace && { ...values.workspace, fgisFields: undefined };
  const signature = JSON.stringify({ title: values.title, kind: values.kind, scheme: values.scheme, applicant: values.applicant, manufacturer: values.manufacturer, product: values.product, regulations: values.regulations, reports: values.reports, additionalInfo: values.additionalInfo, adoptedAt: values.adoptedAt, validUntil: values.validUntil, evidence: values.evidence, workspace: printWorkspace, revision: values.revision });
  const validityNotEstablished = canRecordOpenValidity(values.kind, values.product?.productionType) && values.workspace?.validityNotEstablished === true;
  const checks = [!!values.applicant?.name && !!values.applicant?.address, !!values.manufacturer?.name && !!values.manufacturer?.address, !!values.product?.name && !!values.product?.tnVed, !!values.regulations?.length, !!values.reports?.length && values.reports.every(r => r.number && r.date && r.laboratoryName), !!values.adoptedAt && (!!values.validUntil || validityNotEstablished)];
  const count = checks.filter(Boolean).length;
  useEffect(() => {
    let active = true; let request: ReturnType<typeof loadPreview> | undefined;
    setPending(true); onPreviewState(false); setFailure('');
    const timer = window.setTimeout(() => {
      request = loadPreview({ firmId, id: saved?.id, data: JSON.parse(signature) });
      request.unwrap().then(result => { if (active) { setPreview(result); setPending(false); onPreviewState(true); } }).catch(error => { if (active) { setFailure(errorMessage(error)); setPending(false); } });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); request?.abort(); };
  }, [signature, firmId, saved?.id, loadPreview, retry, onPreviewState]);
  useEffect(() => {
    // Source edits explicitly replace only the dependent print overrides; unrelated edits survive.
    const subscription = form.watch((_, { name }) => {
      if (!name || name.startsWith('workspace.printOverrides')) return;
      if (form.getValues('workspace.validityNotEstablished')) {
        const eligibilityChanged = name === 'kind' || name === 'product' || name === 'product.productionType';
        if ((name === 'validUntil' && form.getValues('validUntil')) ||
            (eligibilityChanged && !canRecordOpenValidity(form.getValues('kind'), form.getValues('product.productionType')))) {
          form.setValue('workspace.validityNotEstablished', false, { shouldDirty: true });
        }
      }
      const group: Group | undefined = name.startsWith('applicant') ? 'applicant' : name.startsWith('manufacturer') || name.startsWith('workspace.manufacturerSites') ? 'manufacturer' : name.startsWith('product.storageConditions') || name === 'additionalInfo' || name.startsWith('workspace.sections.declaration.content') ? 'additional' : name.startsWith('product') ? 'product' : name.startsWith('regulations') ? 'regulations' : name.startsWith('reports') || name.startsWith('evidence') ? 'evidence' : name === 'adoptedAt' || name === 'validUntil' || name === 'workspace.validityNotEstablished' ? 'dates' : name === 'scheme' ? 'scheme' : undefined;
      const appendix = name.match(/^workspace\.sections\.(appendix-(?:products|addresses|standards|free))\.content$/)?.[1];
      const keys = appendix ? [appendix] : group ? groups[group].keys : [];
      const dependentKeys = group === 'applicant' && !applicantAddressSources.includes(name)
        ? keys.filter(key => key !== applicantAddressPrintKey)
        : keys;
      const overrides = form.getValues('workspace.printOverrides'); if (!overrides || !dependentKeys.some(key => key in overrides)) return;
      const next = { ...overrides }; dependentKeys.forEach(key => delete next[key]); form.setValue('workspace.printOverrides', next, { shouldDirty: true });
    }); return () => subscription.unsubscribe();
  }, [form]);
  function choose(group: Group, key = groups[group].keys[0]) {
    setSelected(group); setSelectedKey(key); setEditing(undefined);
    if (window.matchMedia('(max-width: 900px)').matches) contextRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
  }
  function next() { const order: Group[] = ['applicant','manufacturer','product','regulations','evidence','dates']; const start = order.indexOf(selected); for (let i = 1; i <= order.length; i++) { const index = (start + i) % order.length; if (!checks[index]) { choose(order[index]); return; } } choose('additional'); }
  function editText(key: string) { if (readOnly || disabled) return; const field = preview?.fields.find(f => f.key === key); if (field) setEditing({ key, text: field.text }); }
  function changeText(text: string) {
    if (!editing || readOnly || disabled) return; setEditing({ ...editing, text });
    const direct = { 'Заявитель': 'applicant.name', 'Изготовитель': 'manufacturer.name', 'Код (коды) ТН ВЭД ЕАЭС': 'product.tnVed', 'Схема декларирования соответствия': 'scheme' } as const;
    const path = direct[editing.key as keyof typeof direct];
    if (path) form.setValue(path, text, { shouldDirty: true });
    else if (editing.key.startsWith('appendix-')) {
      const key = editing.key as 'appendix-products'; const section = form.getValues(`workspace.sections.${key}`) ?? { number:'',date:null,content:'',notes:'' };
      form.setValue(`workspace.sections.${key}`, { ...section, content: text }, { shouldDirty: true }); resetOverride(editing.key);
    } else form.setValue('workspace.printOverrides', { ...form.getValues('workspace.printOverrides'), [editing.key]: text }, { shouldDirty: true });
  }
  function resetOverride(key: string) { const overrides = { ...form.getValues('workspace.printOverrides') }; delete overrides[key]; form.setValue('workspace.printOverrides', overrides, { shouldDirty: true }); }
  const selectedField = preview?.fields.find(field => field.key === selectedKey);
  const hasOverride = Object.hasOwn(values.workspace?.printOverrides ?? {}, selectedKey);
  return <div className="declaration-builder" aria-label="Конструктор декларации">
    <style nonce={styleNonce}>{`@font-face{font-family:'Declaration Serif';src:url('${apiUrl('/document-fonts/NotoSerif-Regular')}')}@font-face{font-family:'Declaration Serif';font-weight:700;src:url('${apiUrl('/document-fonts/NotoSerif-Bold')}')}@font-face{font-family:'Declaration Sans';src:url('${apiUrl('/document-fonts/NotoSans-Regular')}')}@font-face{font-family:'Declaration Sans';font-weight:700;src:url('${apiUrl('/document-fonts/NotoSans-Bold')}')}`}</style>
    <div className="builder-heading"><div><Typography component="h2" variant="h6">Соберите декларацию</Typography><p>Нажмите на фрагмент листа. Двойное нажатие — правка текста.</p></div><Button variant="outlined" endIcon={<ArrowForwardRounded/>} onClick={next} disabled={disabled}>Следующее поле</Button></div>
    <div className="builder-progress-label"><span role="status" aria-live="polite">{pending ? 'Обновляем документ…' : failure ? 'Макет требует проверки' : 'Экран, Word и PDF используют общий макет'}</span><span>{count} из 6 частей заполнено</span></div>
    <LinearProgress variant="determinate" value={count / 6 * 100}/>
    {failure && <Alert severity="error" action={<Button onClick={() => setRetry(v => v + 1)}>Повторить</Button>}>{failure} Последний показанный лист ещё не обновлён.</Alert>}
    <nav className="builder-fragment-nav" aria-label="Разделы печатной формы">{(['applicant', 'manufacturer', 'product', 'regulations', 'evidence', 'dates', 'additional', 'appendices'] as const).map((group, index) => <button key={group} type="button" aria-label={groups[group].title} aria-pressed={selected === group} onClick={() => { choose(group); if (group === 'appendices') openDeclarationCase('appendices'); }}><span>{index < 6 && checks[index] ? <CheckCircleOutlineRounded/> : String(index + 1).padStart(2, '0')}</span>{groups[group].title}</button>)}</nav>
    <div className="builder-workspace">
      <div className="builder-sheets" aria-label="Листы декларации" aria-busy={pending}>
        {!preview && <div className="builder-empty-sheet"><CircularProgress size={24}/><p>{failure ? 'Не удалось сформировать документ' : 'Открываем декларацию…'}</p></div>}
        {preview?.pages.map((page, pageIndex) => {
          const zones = [...new Set(page.lines.map(line => line.key).filter((key): key is string => !!key && !!groupForKey(key)))].map(key => {
            const lines = page.lines.filter(line => line.key === key); const top = Math.min(...lines.map(line => line.y - line.size - 3)); const bottom = Math.max(...lines.map(line => line.y + 5));
            return { key, top, height: bottom - top, group: groupForKey(key)! };
          });
          return <div key={pageIndex} className="builder-sheet" style={{ aspectRatio: `${preview.width}/${preview.height}` }}>
            <svg viewBox={`0 0 ${preview.width} ${preview.height}`} role="img" aria-label={`Декларация о соответствии, страница ${pageIndex + 1}`}>
              {page.images.map((image,i) => <image key={i} href={`data:image/png;base64,${image.data}`} x={image.x} y={image.y} width={image.width} height={image.height}/>)}
              {zones.filter(zone => zone.key === selectedKey).map(zone => <rect key={zone.key} className="builder-selected-mark" x={44} y={zone.top} width={preview.width-88} height={zone.height} rx={2}/>)}
              {page.lines.map((line,i) => <text key={i} y={line.y} fontSize={line.size} fontFamily={line.family === 'Noto Serif' ? 'Declaration Serif' : 'Declaration Sans'}>{line.runs.map((run,j) => <tspan key={j} x={run.x} fontWeight={run.bold ? 700 : 400}>{run.text}</tspan>)}</text>)}
            </svg>
            {zones.map(zone => <button key={zone.key} type="button" className={`builder-hit${zone.key === selectedKey ? ' is-selected' : ''}`} aria-label={`Редактировать: ${preview.fields.find(f => f.key === zone.key)?.label ?? zone.key}`} aria-pressed={zone.key === selectedKey} style={{ top: `${zone.top/preview.height*100}%`, height: `${zone.height/preview.height*100}%` }} onClick={() => choose(zone.group,zone.key)} onDoubleClick={() => editText(zone.key)} disabled={disabled}/>)}
            {editing && zones.some(zone => zone.key === editing.key) && (() => { const zone = zones.find(zone => zone.key === editing.key)!; return <div className="builder-inline-editor" style={{ top: `${zone.top/preview.height*100}%` } as CSSProperties}><label htmlFor={`print-text-${pageIndex}`}>{selectedField?.label}</label><textarea id={`print-text-${pageIndex}`} aria-label={`Текст фрагмента: ${selectedField?.label}`} autoFocus disabled={readOnly || disabled} value={editing.text} maxLength={20000} rows={Math.min(12,Math.max(3,editing.text.split('\n').length))} onChange={event => changeText(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' || event.key === 'Enter' && event.ctrlKey) setEditing(undefined); }}/><Button size="small" onClick={() => setEditing(undefined)}>Готово</Button></div>; })()}
          </div>;
        })}
        <div className="builder-sheet-actions"><Button size="small" onClick={() => choose('additional')}>+ Дополнительная информация</Button><Button size="small" onClick={() => { choose('appendices'); openDeclarationCase('appendices'); }}>+ Приложение</Button></div>
      </div>
      <aside className="builder-context" ref={contextRef} aria-label="Выбранный фрагмент">
        <div className="builder-context-heading">
          <div><div className="eyebrow">ВЫ ЗАПОЛНЯЕТЕ</div><Typography variant="h6" component="h2">{groups[selected].title}</Typography></div>
          {selectedField && <Button size="small" startIcon={<EditOutlined/>} disabled={readOnly || disabled} onClick={() => editText(selectedKey)}>Текст на листе</Button>}
        </div>
        <DraftFields key={selected} section={selected === 'scheme' ? 'regulations' : selected} document={values} readOnly={readOnly} disabled={disabled}/>
        {hasOverride && <Alert severity="info">У этого фрагмента ручная формулировка. Изменение связанных реквизитов заменит её автоматически.
          {selectedField && <Button size="small" startIcon={<RestartAltRounded/>} disabled={readOnly || disabled} onClick={() => resetOverride(selectedKey)}>Из реквизитов</Button>}
        </Alert>}
        {editing && !preview?.pages.some(page => page.lines.some(line => line.key === editing.key)) && <div className="builder-field-stack"><TextField label={`Текст фрагмента: ${selectedField?.label}`} value={editing.text} multiline minRows={3} autoFocus disabled={readOnly || disabled} onChange={event => changeText(event.target.value)} inputProps={{ maxLength: 20000 }}/><Button onClick={() => setEditing(undefined)}>Готово</Button></div>}
        <fieldset disabled={disabled} className="builder-context-fields">
          {(selected === 'applicant' || selected === 'manufacturer') && <Fragment key={selected}>
            {!readOnly && <div className="builder-print-actions"><DeclarationPartyImport side={selected} declarationId={saved?.id} disabled={disabled}
              onCopy={source => copyDeclarationParty(form, selected, source, groups[selected].keys)}/></div>}
            <DeclarationParty side={selected} readOnly={readOnly || disabled}/>
          </Fragment>}
          {selected === 'product' && <div className="builder-field-stack">
            {!isDesktop && <DeclarationProductCatalog key={`${firmId}:${saved?.id ?? 'new'}`} readOnly={readOnly || disabled}/>}
            <Field name="product.name" label="Наименование продукции" multiline disabled={readOnly}/>
            <Field name="product.identification" label="Модель, марка, артикул и другие признаки" multiline disabled={readOnly}/>
            <DeclarationTnVedField readOnly={readOnly || disabled}/><DeclarationOkpd2Field readOnly={readOnly || disabled}/>
            <Field name="product.gtin" label="GTIN" disabled={readOnly}/>
            <Controller control={form.control} name="product.productionType" render={({field}) => <TextField {...field} select label="Объект декларирования" disabled={readOnly}><MenuItem value="Serial">Серийный выпуск</MenuItem><MenuItem value="Batch">Партия</MenuItem><MenuItem value="Single">Единичное изделие</MenuItem></TextField>}/>
            <DeclarationBatchFields readOnly={readOnly || disabled}/>
            <Field name="product.batchDetails" label="Сведения о партии / изделии" disabled={readOnly}/>
            <Field name="product.storageConditions" label="Общие условия хранения продукции" multiline disabled={readOnly}/>
          </div>}
          {selected === 'regulations' && <div className="builder-field-stack"><Controller control={form.control} name="regulations" render={({field}) => <NormativeDocumentsField firmId={firmId} value={field.value} disabled={readOnly} onChange={field.onChange}/>}/><DeclarationProductGroups readOnly={readOnly || disabled}/></div>}
          {selected === 'dates' && <DeclarationValidityFields readOnly={readOnly}/>}
          {selected === 'additional' && <div className="builder-field-stack"><div className="builder-field-group"><Typography component="h3">Сведения о продукции</Typography><p>Дополнительные характеристики и пояснения к декларации.</p><Field name="additionalInfo" label="Дополнительные сведения" multiline disabled={readOnly}/></div><div className="builder-field-group"><Typography component="h3">Дополнение печатного текста</Typography><p>Свободная формулировка в разделе дополнительной информации.</p><Field name="workspace.sections.declaration.content" label="Дополнительный текст к декларации" multiline disabled={readOnly}/></div></div>}
          {selected === 'scheme' && <div className="builder-field-stack"><Controller control={form.control} name="kind" render={({field}) => <TextField {...field} label="Вид документа" select disabled={readOnly}>{['Декларация ТР ЕАЭС','Декларация ГОСТ Р','Декларация ТР РФ'].map(v => <MenuItem key={v} value={v}>{v}</MenuItem>)}</TextField>}/><Field name="scheme" label="Схема декларирования" required disabled={readOnly}/></div>}
          {selected === 'evidence' && <><p className="builder-context-note">Протоколы, лаборатории и доказательные документы находятся в деле под листом. Их реквизиты заполняют этот фрагмент.</p><Button onClick={() => openDeclarationCase('testing')}>Открыть основания и испытания</Button></>}
          {selected === 'appendices' && <div className="builder-field-stack"><p className="builder-context-note">Продукция, адреса и стандарты собраны в блоке «Файлы и приложения» под документом.</p><Button onClick={() => openDeclarationCase('appendices')}>Открыть приложения к декларации</Button></div>}
        </fieldset>
        {!readOnly && <p className="builder-context-note">Реквизиты обновляют текст на листе. Сохраните декларацию, чтобы записать изменения в реестр.</p>}
      </aside>
    </div>
    <DeclarationCaseWorkspace key={saved?.id ?? 'new'} document={saved} readOnly={readOnly} disabled={disabled} onUseRegistration={onUseRegistration}/>
  </div>;
}
