import { useState } from 'react';
import { Button, Chip } from '@mui/material';
import { RefreshRounded } from '@mui/icons-material';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, PageTitle, useWorkspace } from '../common';
import { taxSection } from '../moduleNavigation';
import { DiadocWorkspace } from '../tax/DiadocWorkspace';
import { RegistryChecksPanel } from '../tax/RegistryChecksPanel';
import { FiscalDocuments } from '../tax/FiscalDocuments';
import { TaxSummary } from '../tax/TaxSummary';
import { fiscalProfile, taxApi } from '../tax/taxApi';
import { OperatorSettings, ProfileControl } from '../tax/OperatorSettings';
import '../tax/tax.css';

export function Taxes() {
  const [params] = useSearchParams();
  const tab = taxSection(params);
  if (tab === 'summary') return <TaxSummary />;
  return (
    <div className="tax-page">
      <PageTitle
        title="ФНС и ЭДО"
        subtitle="Проверки контрагентов, электронные передаточные документы и налоговая отчётность."
      />
      {tab === 'check' ? (
        <RegistryChecksPanel />
      ) : tab === 'settings' ? (
        <Connections />
      ) : tab === 'diadoc' ? (
        <DiadocWorkspace />
      ) : (
        <FiscalDocuments
          key={tab + (params.get('dealId') ?? '')}
          kind={tab}
          dealId={tab === 'upd' ? params.get('dealId') || undefined : undefined}
        />
      )}
    </div>
  );
}
function Connections() {
  const { firmId, firm, isAdmin } = useWorkspace();
  const [edit, setEdit] = useState<'diadoc' | 'extern' | null>(null);
  const query = taxApi.useFiscalConnectionQuery(firmId, { refetchOnMountOrArgChange: true });
  if (query.isError) return <ErrorState error={query.error} retry={query.refetch} />;
  const data = query.currentData;
  if (!data) return <Loading />;
  return (
    <section className="tax-panel">
      <div className="tax-head">
        <div>
          <h2>Подключения компании</h2>
          <p>
            {firm?.name} · {fiscalProfile(data.profile)}
            {data.senderInn && ` · ИНН ${data.senderInn}`}
          </p>
        </div>
        <Button startIcon={<RefreshRounded />} disabled={query.isFetching} onClick={query.refetch}>
          Обновить
        </Button>
      </div>
      {isAdmin && <ProfileControl key={data.profile} connection={data} onSave={query.refetch} />}
      <div className="tax-connections">
        {[
          {
            key: 'diadoc' as const,
            title: 'Диадок',
            ready: data.diadocReady,
            text: 'Просмотр входящих и исходящих документов, передача подписанных УПД и файлов.',
            needs: 'ИНН отправителя, GUID ящика и токен доступа к Диадоку.',
          },
          {
            key: 'extern' as const,
            title: 'Контур.Экстерн',
            ready: data.externReady,
            text: 'Подготовка черновика отчёта, переход к подписанию и получение квитанций.',
            needs:
              'ИНН отправителя, GUID аккаунта, токен доступа к Экстерну и открытый сертификат отправителя.',
          },
        ].map((row) => (
          <div key={row.title}>
            <div className="tax-head">
              <h3>{row.title}</h3>
              <Chip
                size="small"
                variant="outlined"
                label={row.ready ? 'Реквизиты заданы' : 'Требуется подключение'}
                color={row.ready ? 'success' : 'default'}
              />
            </div>
            <p>{row.text}</p>
            {!row.ready && <p>Для подключения нужны {row.needs}</p>}
            {isAdmin && (
              <Button variant="outlined" onClick={() => setEdit(row.key)}>
                {row.ready ? 'Изменить реквизиты' : 'Настроить подключение'}
              </Button>
            )}
          </div>
        ))}
      </div>
      {isAdmin && edit && (
        <OperatorSettings
          provider={edit}
          connection={data}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void query.refetch();
          }}
        />
      )}
    </section>
  );
}
