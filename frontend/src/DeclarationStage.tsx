import { useEffect, useRef, useState } from 'react';
import { Chip, Tooltip } from '@mui/material';
import { authenticatedFetch } from './authenticatedFetch';
import { StatusChip } from './common';
import {
  statusLabels,
  type Declaration,
  type DeclarationRow,
  type FgisStage,
  type Status,
} from './types';

function active(status: Status) {
  return status === 'Draft' || status === 'InReview' || status === 'Ready';
}

export const stageLabels: Record<FgisStage, string> = {
  Draft: 'Черновик',
  Ready: 'Готова к отправке во ФГИС',
  Error: 'Ошибка отправки во ФГИС',
  Sent: 'Отправлена во ФГИС',
};

export function DeclarationStage({
  status,
  sent,
  fgisStage,
}: {
  status: Status;
  sent?: boolean;
  fgisStage?: FgisStage;
}) {
  const stage = sent ? 'Sent' : (fgisStage ?? (status === 'Ready' ? 'Ready' : 'Draft'));
  if (!active(status) && !fgisStage) return <StatusChip status={status} />;
  if (stage === 'Draft') return <StatusChip status={status} />;
  const hint = {
    Ready: 'Отправьте сохранённую декларацию из приложения для Windows.',
    Error: 'Проверьте реестр ФГИС перед повторной отправкой.',
    Sent: 'ID черновика сохранён. Подписание и регистрация выполняются отдельно.',
  }[stage];
  return (
    <Tooltip title={hint + ' Статус документа — ' + statusLabels[status].toLowerCase() + '.'}>
      <Chip
        size="small"
        variant="outlined"
        color={stage === 'Sent' ? 'primary' : stage === 'Error' ? 'error' : 'success'}
        label={stageLabels[stage]}
        sx={{ fontSize: 12, fontWeight: 600, height: 28, borderRadius: '6px' }}
      />
    </Tooltip>
  );
}

// Older servers expose the receipt only in the project card. Resolve visible rows only,
// keep just the flag for this revision, and avoid competing with interactive requests.
export function useLegacyReceipts(firmId: string, rows: DeclarationRow[]) {
  const table = useRef<HTMLTableSectionElement>(null);
  const [found, setFound] = useState<Record<string, boolean>>({});
  const key = (row: DeclarationRow) => firmId + ':' + row.id + ':' + row.revision;
  useEffect(() => {
    if (
      !table.current ||
      !rows.some((row) => active(row.status) && !row.fgisStage && row.hasFgisDraft == null)
    )
      return;
    const controller = new AbortController();
    const { signal } = controller;
    const lookup = new Map(rows.map((row) => [row.id, row]));
    const queue: DeclarationRow[] = [];
    let pending = 0;
    async function next() {
      if (signal.aborted || pending >= 3 || !queue.length) return;
      const row = queue.shift()!;
      pending++;
      try {
        const response = await authenticatedFetch(`/firms/${firmId}/declarations/${row.id}`, {
          signal,
        });
        const card: Declaration = await response.json();
        if (!signal.aborted && card?.id === row.id && card.revision === row.revision)
          setFound((flags) => ({ ...flags, [key(row)]: !!card.workspace?.fgisDraft?.documentId }));
      } catch {
        // Keep the existing workflow status if the optional receipt cannot be read.
      } finally {
        pending--;
        void next();
      }
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const row = lookup.get(entry.target.getAttribute('data-receipt') ?? '');
        if (
          row &&
          !row.fgisStage &&
          row.hasFgisDraft == null &&
          active(row.status) &&
          found[key(row)] === undefined
        ) {
          queue.push(row);
          void next();
        }
      }
    });
    table.current
      .querySelectorAll('[data-receipt]')
      .forEach((element) => observer.observe(element));
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [firmId, rows]);
  return {
    table,
    sent: (row: DeclarationRow) =>
      row.fgisStage === 'Sent' || (row.hasFgisDraft ?? found[key(row)]),
  };
}
