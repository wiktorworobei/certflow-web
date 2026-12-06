import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, MenuItem, TextField, Typography } from '@mui/material';
import {
  ContentCopyRounded,
  OpenInNewRounded,
  RefreshRounded,
  SearchRounded,
} from '@mui/icons-material';
import { Section } from './common';
import { marketplaceApi, type RegistrySection } from './marketplaceApi';
import type { RegistryExpected } from './registryAssessment';
import { lookupError, publicRegistry, registryCard, registrySections } from './registryLookup';
import { RegistryResult } from './RegistryVerification';

const compareFields = [
  ['manufacturerName', 'Изготовитель'],
  ['manufacturerAddress', 'Адрес изготовителя'],
  ['productName', 'Продукция'],
  ['endDate', 'Действует по'],
  ['tnVed', 'Код ТН ВЭД'],
  ['okpd2', 'Код ОКПД2'],
  ['regulations', 'Технические регламенты'],
] as const;

export function RegistryLookup({
  firmId,
  ready,
  production,
  connect,
}: {
  firmId: string;
  ready: boolean;
  production: boolean;
  connect: () => void;
}) {
  const [section, setSection] = useState<RegistrySection>('rds');
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [inn, setInn] = useState('');
  const [copied, setCopied] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [lookup, state] = marketplaceApi.useRegistryLookupMutation();
  const pending = useRef<ReturnType<typeof lookup> | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const numberDoc = number.trim().replace(/\s+/gu, ' ');
  const applicantInn = section === 'reaeu' ? '' : inn.trim();
  const invalidInn = !!applicantInn && !/^(\d{10}|\d{12})$/.test(applicantInn);
  const canSubmit = ready && !!numberDoc && !invalidInn && !state.isLoading;
  const checked = state.isError || state.isSuccess;
  const idLink = registryCard(section, numberDoc);
  function reset() {
    pending.current?.abort();
    pending.current = null;
    state.reset();
    setCopied('');
  }
  function clear() {
    reset();
    setNumber('');
    setInn('');
    setDate('');
    setFields({});
  }
  function submit() {
    if (!canSubmit || pending.current) return;
    const request = lookup({
      firmId,
      section,
      query: { numberDoc, regDate: date || undefined, applicantInn: applicantInn || undefined },
    });
    pending.current = request;
    void request.finally(() => {
      if (pending.current === request) pending.current = null;
    });
  }
  const expected: RegistryExpected = {
    ...fields,
    numberDoc,
    regDate: date,
    techRegs: fields.regulations
      ?.split(/[,;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean),
  };
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(numberDoc);
      setCopied('Номер скопирован');
    } catch {
      setCopied('Выделите номер в поле и скопируйте его вручную.');
    }
  }
  return (
    <Section
      title="Найти документ в реестре"
      subtitle={
        ready
          ? 'Введите регистрационный номер с бланка. Дата и ИНН помогут различить записи с одинаковыми номерами.'
          : 'Для ручной проверки скопируйте номер и вставьте его в выбранном официальном реестре.'
      }
    >
      {!ready && (
        <Alert
          severity="info"
          className="registry-connect-note"
          action={
            <Button color="inherit" onClick={connect}>
              Настроить подключение
            </Button>
          }
        >
          Для автоматической проверки администратору нужно подключить ключ реестров компании. Токен
          СРД для проверки не используется.
        </Alert>
      )}
      <Box
        component="form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="registry-input-grid">
          <TextField
            select
            label="Реестр документа"
            value={section}
            onChange={(e) => {
              reset();
              setSection(e.target.value as RegistrySection);
              setInn('');
            }}
          >
            {registrySections.map(([id, name]) => (
              <MenuItem key={id} value={id}>
                {name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            required
            label="Номер документа в реестре"
            value={number}
            onChange={(e) => {
              reset();
              setNumber(e.target.value);
            }}
            inputProps={{ maxLength: 500 }}
          />
          {ready && (
            <TextField
              label="Дата регистрации (необязательно)"
              type="date"
              value={date}
              onChange={(e) => {
                reset();
                setDate(e.target.value);
              }}
              InputLabelProps={{ shrink: true }}
            />
          )}
          {ready && section !== 'reaeu' && (
            <TextField
              label="ИНН заявителя (необязательно)"
              value={inn}
              onChange={(e) => {
                reset();
                setInn(e.target.value);
              }}
              error={invalidInn}
              helperText={invalidInn ? 'Укажите 10 или 12 цифр.' : undefined}
              inputProps={{ inputMode: 'numeric' }}
            />
          )}
        </div>
        {ready && (
          <details className="registry-compare-form">
            <summary>
              Сверить реквизиты
              {Object.values(fields).some((x) => x.trim())
                ? ' · заполнено ' + Object.values(fields).filter((x) => x.trim()).length
                : ''}
            </summary>
            <Typography variant="body2" color="text.secondary">
              Заполните нужные поля с бланка. Они сравниваются на устройстве и не отправляются в
              реестр. Несколько кодов или регламентов разделяйте запятыми.
            </Typography>
            <div className="registry-input-grid">
              {compareFields.map(([key, label]) => (
                <TextField
                  key={key}
                  label={label}
                  value={fields[key] || ''}
                  onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
                  type={key === 'endDate' ? 'date' : 'text'}
                  InputLabelProps={key === 'endDate' ? { shrink: true } : undefined}
                  inputProps={{ maxLength: 2000 }}
                />
              ))}
            </div>
          </details>
        )}
        <div className="registry-form-actions">
          {ready && (
            <Button
              type="submit"
              variant="contained"
              startIcon={checked ? <RefreshRounded /> : <SearchRounded />}
              disabled={!canSubmit}
            >
              {state.isLoading ? 'Проверяем…' : checked ? 'Проверить повторно' : 'Найти в реестре'}
            </Button>
          )}
          {!ready && (
            <Button
              type="button"
              onClick={copyNumber}
              variant="contained"
              disabled={!numberDoc}
              startIcon={<ContentCopyRounded />}
            >
              Скопировать номер
            </Button>
          )}
          <Button
            component="a"
            href={idLink || publicRegistry[section]}
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<OpenInNewRounded />}
          >
            {idLink ? 'Открыть по ID' : 'Открыть реестр'}
          </Button>
          <Button type="button" onClick={clear}>
            Очистить
          </Button>
          {copied && <span role="status">{copied}</span>}
        </div>
        {idLink && (
          <Typography variant="body2" color="text.secondary">
            Для ID доступна прямая ссылка на карточку. Автоматический поиск выполняется по
            регистрационному номеру.
          </Typography>
        )}
        {state.isError && <Alert severity="warning">{lookupError(state.error, section)}</Alert>}
      </Box>
      {state.isSuccess && (
        <RegistryResult
          result={state.data}
          section={section}
          expected={expected}
          production={production}
        />
      )}
    </Section>
  );
}
