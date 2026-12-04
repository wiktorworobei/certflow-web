import { useEffect, useRef, useState } from 'react';
import { Chip, Tooltip } from '@mui/material';
import { authenticatedFetch } from './authenticatedFetch';
import { StatusChip } from './common';
import { statusLabels, type Declaration, type DeclarationRow, type Status } from './types';

function active(status: Status) {
  return status === 'Draft' || status === 'InReview' || status === 'Ready';
}

// Readiness and registration remain separate from the receipt for a draft in the SRD.
export function DeclarationStage({ status, sent }: { status: Status; sent?: boolean }) {
  if (!active(status) || (!sent && status !== 'Ready')) return <StatusChip status={status} />;
  const hint = sent
    ? 'К декларации привязан ID ФГИС. Подписание и регистрация выполняются отдельно. Статус в проекте — ' +
      statusLabels[status].toLowerCase() +
      '.'
    : 'Проверка в проекте завершена. ID черновика ФГИС ещё не привязан.';
  return (
    <Tooltip title={hint}>
      <Chip
        size="small"
        variant="outlined"
        color={sent ? 'primary' : 'success'}
        label={sent ? 'Отправлена во ФГИС' : 'Готова'}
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
    if (!table.current || !rows.some((row) => active(row.status) && row.hasFgisDraft == null))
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
  return { table, sent: (row: DeclarationRow) => row.hasFgisDraft ?? found[key(row)] };
}
