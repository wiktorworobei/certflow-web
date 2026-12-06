import { useState } from 'react';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { DownloadRounded, OpenInNewRounded, PrintOutlined } from '@mui/icons-material';
import {
  marketplaceApi,
  type RegistrySection,
  type RegistryVerification as Verification,
} from './marketplaceApi';
import { type Declaration } from './types';
import { useWorkspace } from './common';
import { Link as RouterLink } from 'react-router-dom';
import { assessRegistry, type RegistryExpected } from './registryAssessment';
import {
  lookupError,
  officialCard,
  registryCard,
  registrySections,
  validRegistryResponse,
} from './registryLookup';
import './registryChecks.css';
import './registryReport.css';

const comparisonLabels = { match: 'Совпадает', different: 'Расхождение', unknown: 'Нет данных' };
const historyNames: Record<number, string> = {
  6: 'Действует',
  15: 'Приостановлен',
  14: 'Прекращён',
  11: 'Недействителен',
  1: 'Архивный',
  5: 'Выдано предписание',
  10: 'Уведомление о прекращении',
  16: 'Продлён',
  3: 'Возобновлён',
};
function calendarDate(value?: string | null) {
  if (!value) return 'Нет сведений';
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T| |$)/.exec(value);
  return match ? [match[3], match[2], match[1]].join('.') : value;
}
export function RegistryResult({
  result,
  section,
  expected,
  production,
  project = false,
}: {
  result: Verification;
  section: RegistrySection;
  expected: RegistryExpected;
  production: boolean;
  project?: boolean;
}) {
  if (!validRegistryResponse(result, section))
    return (
      <Alert severity="warning">
        Реестр вернул неполный ответ или запись другого раздела. Повторите проверку по номеру.
      </Alert>
    );
  const doc = result.document;
  const assessment = assessRegistry(result, expected);
  const name = registrySections.find(([id]) => id === section)?.[1];
  const link = officialCard(result);
  const when = new Date(result.checkedAtUtc).toLocaleString('ru-RU', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Moscow',
  });
  const identifier = section === 'reaeu' ? doc.objectId || doc.id : doc.id;
  const groups: [string, string[] | null | undefined][] = [
    ['Производственные площадки и филиалы', doc.manufacturerFilialsAddress],
    ['Технические регламенты', doc.techRegs],
    ['Группы продукции', doc.productGroups],
    ['Единые перечни продукции', doc.productSingleLists],
  ];
  function saveJson() {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { ...result, environment: production ? 'Production' : 'Development', assessment },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'registry-document.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <Box className="registry-result" aria-live="polite">
      <div className="registry-report-source">
        <span>
          {name} · {production ? 'Рабочий контур' : 'Тестовый контур'}
        </span>
        <span>Проверено {when} МСК</span>
      </div>
      <div className="registry-result-heading">
        <Typography variant="h6" component="h3">
          {doc.numberDoc || 'Номер не указан'}
        </Typography>
        <div className="registry-status-pair">
          <Chip label={result.statusLabel || 'Статус неизвестен'} variant="outlined" />
          {section === 'reaeu' && (
            <Chip
              label={'В РФ · ' + (result.statusInRussiaLabel || 'Неизвестен')}
              variant="outlined"
            />
          )}
        </div>
      </div>
      <Alert severity={production ? assessment.severity : 'info'} className="registry-verdict">
        <AlertTitle>{production ? assessment.title : 'Тестовые данные'}</AlertTitle>
        {!production && (
          <div>Результат учебной проверки не подтверждает статус документа в рабочем реестре.</div>
        )}
        {assessment.notes.map((note) => (
          <div key={note}>{note}</div>
        ))}
        {production && assessment.severity === 'success' && (
          <div>Статус и срок проверены на дату запроса. В таблице указаны сверенные реквизиты.</div>
        )}
      </Alert>
      {!!assessment.rows.length && (
        <div className="registry-result-block">
          <h3>{project ? 'Сверка с декларацией ЗNAK' : 'Сверка с документом'}</h3>
          <table className="registry-compare-table">
            <thead>
              <tr>
                <th>Реквизит</th>
                <th>{project ? 'В ЗNAK' : 'На бланке'}</th>
                <th>В реестре</th>
                <th>Результат</th>
              </tr>
            </thead>
            <tbody>
              {assessment.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td data-label={project ? 'В ЗNAK' : 'На бланке'}>{row.expected}</td>
                  <td data-label="В реестре">{row.actual}</td>
                  <td>
                    <span className={'registry-mark registry-mark-' + row.state}>
                      {comparisonLabels[row.state]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Typography variant="caption" color="text.secondary">
            Сверка учитывает текст и коды. Различия в формулировках проверьте вручную. ИНН
            используется только как условие поиска.
          </Typography>
        </div>
      )}
      <dl className="registry-result-meta">
        <div>
          <dt>Дата регистрации</dt>
          <dd>{calendarDate(doc.regDate)}</dd>
        </div>
        <div>
          <dt>Действует по</dt>
          <dd>{calendarDate(doc.endDate)}</dd>
        </div>
        <div>
          <dt>Изготовитель</dt>
          <dd>{doc.manufacturerName || 'Нет сведений'}</dd>
        </div>
        <div>
          <dt>Адрес изготовителя</dt>
          <dd>{doc.manufacturerAddress || 'Нет сведений'}</dd>
        </div>
        {!!identifier && (
          <div>
            <dt>ID записи</dt>
            <dd>{identifier}</dd>
          </div>
        )}
        {doc.updated && (
          <div>
            <dt>Обновление в реестре</dt>
            <dd>{doc.updated}</dd>
          </div>
        )}
        {(
          [
            ['ID заменённого документа', doc.idDocReplaced],
            ['ID документа, выданного взамен', doc.idDocRegInstead],
          ] as const
        ).map(([label, id]) => {
          if (!id) return null;
          const url = section !== 'reaeu' && registryCard(section, id);
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    {id}
                  </a>
                ) : (
                  id
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="registry-result-block">
        <h3>Продукция</h3>
        {doc.products?.length ? (
          <ul>
            {doc.products.map((product, i) => (
              <li key={i}>
                {product.productName || 'Наименование не указано'}
                {!!product.tnveds?.length && <div>ТН ВЭД · {product.tnveds.join(', ')}</div>}
                {!!product.okpds?.length && <div>ОКПД2 · {product.okpds.join(', ')}</div>}
              </li>
            ))}
          </ul>
        ) : (
          <Typography variant="body2">В ответе нет сведений о продукции.</Typography>
        )}
      </div>
      {groups.map(([title, items]) =>
        items?.length ? (
          <div className="registry-result-block" key={title}>
            <h3>{title}</h3>
            <ul>
              {items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {!!doc.statusChanges?.length && (
        <div className="registry-result-block">
          <h3>История статусов реестра</h3>
          {doc.statusChanges.map((change, i) => (
            <Typography key={i} variant="body2" sx={{ mb: 1 }}>
              {calendarDate(change.beginDate)} ·{' '}
              {change.idStatus == null
                ? 'Статус неизвестен'
                : historyNames[change.idStatus] || 'Код ' + change.idStatus}
              {change.basisSolutions?.length ? ' · ' + change.basisSolutions.join(', ') : ''}
            </Typography>
          ))}
        </div>
      )}
      <div className="registry-form-actions">
        {link && (
          <Button
            component="a"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            variant="outlined"
            endIcon={<OpenInNewRounded />}
          >
            Открыть карточку реестра
          </Button>
        )}
        <Button onClick={() => window.print()} startIcon={<PrintOutlined />}>
          Печать отчёта
        </Button>
        <Button onClick={saveJson} startIcon={<DownloadRounded />}>
          Скачать сведения JSON
        </Button>
      </div>
      <p className="registry-result-footnote">
        Сведения на момент запроса. Для подтверждения проверьте оригинал записи в реестре.
        {link && <span className="registry-print-link"> {link}</span>}
      </p>
    </Box>
  );
}

export function DeclarationRegistryCheck({
  document,
  disabled,
}: {
  document: Declaration;
  disabled: boolean;
}) {
  const { firmId } = useWorkspace();
  const [section, setSection] = useState<RegistrySection>('rds');
  const [regDate, setRegDate] = useState('');
  const [check, state] = marketplaceApi.useCheckDeclarationRegistryMutation();
  const registered = !!document.registrationNumber?.trim();
  const settings = marketplaceApi.useMarketplaceSettingsQuery(firmId, { skip: !registered });
  const connection = settings.currentData;
  const ready = !!(connection?.enabled && connection.isConfigured);
  const connectionKey = [firmId, connection?.environment, connection?.revision].join(':');
  const [checkedWith, setCheckedWith] = useState('');
  const args = state.originalArgs;
  const current =
    !disabled &&
    ready &&
    checkedWith === connectionKey &&
    args?.firmId === firmId &&
    args.id === document.id &&
    args.revision === document.revision &&
    args.section === section &&
    args.regDate === (regDate || undefined);
  const expected: RegistryExpected = {
    numberDoc: document.registrationNumber,
    regDate,
    endDate: document.validUntil || undefined,
    manufacturerName: document.manufacturer.name,
    manufacturerAddress: document.manufacturer.address,
    productName: document.product.name,
    tnVed: document.product.tnVed,
    okpd2: document.product.okpd2,
    techRegs: document.regulations,
  };
  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        Проверка по реестру Росаккредитации
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Сверьте номер {document.registrationNumber || 'из карточки'}, изготовителя, продукцию, срок,
        коды и регламенты с данными реестра.
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        <TextField
          select
          label="Реестр"
          value={section}
          onChange={(e) => {
            setSection(e.target.value as RegistrySection);
            state.reset();
          }}
          sx={{ minWidth: 210 }}
        >
          {registrySections
            .filter(([key]) => key !== 'rss')
            .map(([key, label]) => (
              <MenuItem key={key} value={key}>
                {label}
              </MenuItem>
            ))}
        </TextField>
        <TextField
          label="Дата регистрации (необязательно)"
          type="date"
          InputLabelProps={{ shrink: true }}
          value={regDate}
          onChange={(e) => {
            setRegDate(e.target.value);
            state.reset();
          }}
          sx={{ width: 265, maxWidth: '100%' }}
        />
        <Button
          disabled={disabled || !registered || !ready || state.isLoading}
          onClick={() => {
            setCheckedWith(connectionKey);
            void check({
              firmId,
              id: document.id,
              revision: document.revision,
              section,
              regDate: regDate || undefined,
            });
          }}
        >
          {state.isLoading ? 'Проверяем…' : current ? 'Проверить повторно' : 'Проверить по реестру'}
        </Button>
      </Box>
      {!registered ? (
        <Alert severity="info" sx={{ mt: 2 }}>
          Для проверки нужен регистрационный номер декларации.
        </Alert>
      ) : (
        !ready &&
        !settings.isFetching && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {settings.isError
              ? 'Не удалось загрузить настройки реестров.'
              : 'Подключите ключ реестров компании в разделе «Проверка документов».'}
          </Alert>
        )
      )}
      <Button
        component={RouterLink}
        to={registered && !ready ? '/registries?tab=connection' : '/registries'}
        sx={{ mt: 2 }}
      >
        Проверка документов и подключение
      </Button>
      {current && state.isError && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {lookupError(state.error, section, true)}
        </Alert>
      )}
      {current && state.isSuccess && (
        <RegistryResult
          result={state.data}
          section={section}
          expected={expected}
          production={connection?.environment === 'Production'}
          project
        />
      )}
    </Box>
  );
}
