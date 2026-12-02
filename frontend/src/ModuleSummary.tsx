import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowForwardRounded, ArrowOutwardRounded } from '@mui/icons-material';
import { BrandMark } from './Brand';
import { useWorkspace } from './common';
import './moduleSummary.css';

export type SummaryMetric = {
  label: string;
  value?: number | string;
  to?: string;
  icon?: ReactNode;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => unknown;
};

function Metric({ metric }: { metric: SummaryMetric }) {
  const { label, value, to, icon, loading, error, onRetry } = metric;
  const content = (
    <>
      <span className="summary-metric-label">
        {icon}
        {label}
      </span>
      {error ? (
        <span className="summary-metric-status">Не удалось загрузить</span>
      ) : value !== undefined ? (
        <strong>{typeof value === 'number' ? value.toLocaleString('ru-RU') : value}</strong>
      ) : (
        <span className="summary-metric-status">{loading ? 'Загрузка…' : 'Нет данных'}</span>
      )}
    </>
  );
  if (to && !error)
    return (
      <Link className="summary-metric" to={to}>
        {content}
        <ArrowOutwardRounded className="summary-metric-arrow" aria-hidden="true" />
      </Link>
    );
  return (
    <div className="summary-metric">
      {content}
      {error && onRetry && (
        <button
          className="summary-retry"
          type="button"
          onClick={onRetry}
          disabled={loading}
          aria-label={`Повторить загрузку: ${label}`}
        >
          Повторить
        </button>
      )}
    </div>
  );
}

export function ModuleSummary({
  title,
  description,
  actions,
  metrics,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  metrics: SummaryMetric[];
  children?: ReactNode;
}) {
  const { firm } = useWorkspace();
  return (
    <div className="module-summary">
      <header className="module-summary-header">
        <div className="module-summary-heading">
          <span className="module-summary-context">{firm?.name}</span>
          <h1>{title}</h1>
          <p>{description}</p>
          {actions && <div className="module-summary-actions">{actions}</div>}
        </div>
        <BrandMark className="module-summary-brand" />
      </header>
      {!!metrics.length && (
        <div className="summary-metrics">
          {metrics.map((metric) => (
            <Metric key={metric.label} metric={metric} />
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

export function SummaryPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="summary-panel" aria-labelledby={id}>
      <div className="summary-panel-head">
        <h2 id={id}>{title}</h2>
        {action}
      </div>
      <div className="summary-panel-body">{children}</div>
    </section>
  );
}

export function SummaryRow({
  title,
  detail,
  trailing,
  to,
}: {
  title: string;
  detail?: ReactNode;
  trailing?: ReactNode;
  to?: string;
}) {
  const content = (
    <>
      <span className="summary-row-copy">
        <strong>{title}</strong>
        {detail && <span>{detail}</span>}
      </span>
      {trailing != null && <span className="summary-row-trailing">{trailing}</span>}
      {to && <ArrowForwardRounded aria-hidden="true" />}
    </>
  );
  return to ? (
    <Link className="summary-row" to={to}>
      {content}
    </Link>
  ) : (
    <div className="summary-row">{content}</div>
  );
}
