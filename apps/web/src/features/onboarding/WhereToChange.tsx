import { Fragment } from 'react';
import { Link } from 'react-router';
import { settingsHref, type SettingsTab } from './progress';

export type WhereItem = { tab: SettingsTab; label: string } | { to: string; label: string };

/** "Change this later in …" footer shown on every onboarding step. */
export function WhereToChange({ items, note }: { items: WhereItem[]; note?: string }) {
  return (
    <p className="ob-where muted" data-testid="where-to-change">
      <span>Change this later in </span>
      {items.map((item, i) => (
        <Fragment key={item.label}>
          {i > 0 ? <span aria-hidden> · </span> : null}
          <Link to={'tab' in item ? settingsHref(item.tab) : item.to}>{item.label}</Link>
        </Fragment>
      ))}
      <span>.</span>
      {note ? <span className="ob-where-note"> {note}</span> : null}
    </p>
  );
}
