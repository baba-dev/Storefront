import type { ComponentType, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Inbox, OctagonAlert } from 'lucide-react';
import { cn } from './cn';
import { InfoTip } from './Tooltip';

type IconType = ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;

export type Tone = 'neutral' | 'success' | 'warn' | 'danger' | 'info' | 'demo';
export function StatusBadge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn('sf-badge', tone !== 'neutral' && `sf-badge-${tone}`)}>{children}</span>;
}

const bannerIcons: Record<Exclude<Tone, 'neutral'>, IconType> = { success: CheckCircle2, warn: AlertTriangle, danger: OctagonAlert, info: Info, demo: AlertTriangle };
export function Banner({ tone = 'info', title, children, actions, role }: {
  tone?: Exclude<Tone, 'neutral'>; title?: string; children?: ReactNode; actions?: ReactNode; role?: 'alert' | 'status';
}) {
  const Icon = bannerIcons[tone];
  return (
    <div className={cn('sf-banner', `sf-banner-${tone}`)} role={role ?? (tone === 'danger' ? 'alert' : undefined)}>
      <Icon size={18} aria-hidden />
      <div className="sf-banner-body">
        {title ? <strong>{title}</strong> : null}
        {title && children ? ' ' : null}
        {children}
        {actions ? <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div> : null}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, icon: Icon = Inbox, actions }: { title: string; children?: ReactNode; icon?: IconType; actions?: ReactNode }) {
  return (
    <div className="sf-empty">
      <div className="sf-empty-icon"><Icon size={28} aria-hidden /></div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {actions ? <div className="sf-empty-actions">{actions}</div> : null}
    </div>
  );
}

export function Skeleton({ width, height = 14, className }: { width?: number | string; height?: number | string; className?: string }) {
  return <span className={cn('sf-skeleton', className)} style={{ width: width ?? '100%', height }} aria-hidden="true" />;
}
/** A block of skeleton rows that announces loading to assistive tech once. */
export function LoadingBlock({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" style={{ display: 'grid', gap: 12, padding: 20 }}>
      <span className="sf-sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={18} width={`${90 - i * 9}%`} />)}
    </div>
  );
}

export function Panel({ title, description, actions, children, className, flush, help }: {
  title?: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean; help?: ReactNode;
}) {
  return (
    <section className={cn('sf-panel', className)}>
      {title ? <div className="sf-panel-head"><div><h2>{title}{help ? <InfoTip label={title}>{help}</InfoTip> : null}</h2>{description ? <p>{description}</p> : null}</div>{actions}</div> : null}
      {flush ? children : <div className="sf-panel-body">{children}</div>}
    </section>
  );
}

export function Stat({ label, value, note, icon: Icon, help, delta }: { label: string; value: ReactNode; note?: ReactNode; icon?: IconType; help?: ReactNode; delta?: ReactNode }) {
  return (
    <div className="sf-stat">
      <div className="sf-stat-top"><span className="sf-stat-label">{label}{help ? <InfoTip label={label}>{help}</InfoTip> : null}</span>{Icon ? <span className="sf-stat-icon"><Icon size={19} aria-hidden /></span> : null}</div>
      <div className="sf-stat-value">{value}</div>
      {delta || note ? <div className="sf-stat-note">{delta}{note ? <span>{note}</span> : null}</div> : null}
    </div>
  );
}
