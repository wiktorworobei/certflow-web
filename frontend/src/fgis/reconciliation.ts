import { isRecord, validId, type Card } from './registryData.ts';

export type DraftIdentity = {
  inn: string;
  applicant: string;
  manufacturer: string;
  product: string;
};

export type DraftCandidate = {
  id: string;
  created: number | null;
  fields: string[];
};

const labels: DraftIdentity = {
  inn: 'ИНН заявителя',
  applicant: 'заявитель',
  manufacturer: 'изготовитель',
  product: 'продукция',
};

const keys = Object.keys(labels) as (keyof DraftIdentity)[];
const norm = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
    : '';

function fields(data: Card): DraftIdentity {
  const applicant = isRecord(data.applicant) ? data.applicant : {};
  const manufacturer = isRecord(data.manufacturer) ? data.manufacturer : {};
  const product = isRecord(data.product) ? data.product : {};
  return {
    inn: norm(applicant.inn ?? data.applicantInn),
    applicant: norm(applicant.fullName ?? data.applicantName),
    manufacturer: norm(manufacturer.fullName ?? data.manufacterName ?? data.manufacturerName),
    product: norm(product.fullName ?? data.productFullName),
  };
}

// The list can omit names and dates. Only the full card can substantiate a match.
function compare(source: DraftIdentity, data: Card, started: number, now: number) {
  const id = norm(data.idDeclaration ?? data.id);
  if (!validId(id) || (data.id != null && norm(data.id) !== id)) return;
  const status = norm(data.idStatus);
  const title = norm(data.statusName || (typeof data.status === 'string' && data.status));
  if ((status && status !== '20') || (title && title !== 'черновик' && title !== '20')) return;
  if (data.declRegDate || data.publishDate) return;
  const date = norm(data.draftCreationDate || data.declDraftDate);
  // Never guess a time zone for a local or date-only SRD timestamp.
  const stamp = /t.*(z|[+-]\d{2}:?\d{2})$/i.test(date) ? Date.parse(date) : NaN;
  const created = Number.isFinite(stamp) ? stamp : null;
  if (
    created !== null &&
    (created < started - 120000 || created > Math.min(now + 120000, started + 300000))
  )
    return;
  const values = fields(data);
  const matches = new Set<keyof DraftIdentity>();
  for (const key of keys) {
    const expected = norm(source[key]);
    if (!expected || !values[key]) continue;
    if (expected !== values[key]) return;
    matches.add(key);
  }
  return { id, created, matches, draft: status === '20' || !!title };
}

// A read-only, bounded search. The return value is advisory even for a single exact
// match. Ties are displayed to the operator and never broken by creation order.
export async function reconcileDraft(
  source: DraftIdentity,
  started: number,
  rows: Card[],
  read: (id: string) => Promise<unknown>,
  signal: AbortSignal,
  now = Date.now(),
) {
  const candidates: DraftCandidate[] = [];
  const seen = new Set<string>();
  const shortlist = rows
    .slice(0, 10)
    .map((row) => compare(source, row, started, now))
    .filter((row) => !!row)
    .sort((a, b) => b.matches.size - a.matches.size);
  let limited = rows.length > 10;
  for (const row of shortlist) {
    if (seen.has(row.id)) continue;
    if (seen.size === 3) {
      limited = true;
      break;
    }
    signal.throwIfAborted();
    seen.add(row.id);
    const data = await read(row.id);
    signal.throwIfAborted();
    if (!isRecord(data)) continue;
    const detail = compare(source, data, started, now);
    if (!detail || detail.id !== row.id || !detail.draft) continue;
    const { matches } = detail;
    const created = detail.created ?? row.created;
    const fullNames =
      matches.has('applicant') && matches.has('manufacturer') && matches.has('product');
    const identified =
      matches.has('inn') && (matches.has('product') || matches.has('manufacturer'));
    if (!identified && !fullNames) continue;
    if (created === null && !fullNames && !(identified && matches.size >= 3)) continue;
    candidates.push({ id: detail.id, created, fields: [...matches].map((k) => labels[k]) });
  }
  return { candidates, limited };
}
