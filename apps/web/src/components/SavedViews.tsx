import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, Trash2 } from 'lucide-react';
import { Banner, Button, Dialog, Dropdown, Field, Input, InfoTip, useToast } from '@storefront/ui';
import type { ViewFilters, ViewScope } from '../api';
import { useSession } from '../state/session';
import { describeError } from '../lib/errors';

/**
 * "Views" menu for a list or report: apply a saved set of filters, save the current ones, or delete one.
 * Views belong to the signed-in user, so a cashier's shortcuts never change what a manager sees.
 */
export function SavedViews({ scope, current, active, onApply, hasFilters }: {
  scope: ViewScope; current: ViewFilters; active?: string | null; hasFilters: boolean; onApply: (name: string, filters: ViewFilters) => void;
}) {
  const { api, mode } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const key = ['saved-views', mode, scope];
  const views = useQuery({ queryKey: key, queryFn: () => api.listSavedViews(scope), staleTime: 60_000 });
  const save = useMutation({
    mutationFn: () => api.saveView({ scope, name: name.trim(), filters: current }),
    onSuccess: async (v) => { await qc.invalidateQueries({ queryKey: key }); toast.show(`Saved view “${v.name}”`); setSaving(false); setName(''); onApply(v.name, v.filters); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteSavedView(id),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: key }); toast.show('View deleted'); },
  });
  const list = views.data ?? [];
  const err = save.error ? describeError(save.error) : null;
  return (
    <>
      <Dropdown align="left" triggerLabel="Saved views" trigger={<><Bookmark size={16} aria-hidden />{active ?? 'Views'}</>}
        entries={[
          ...(list.length ? [{ type: 'label' as const, id: 'l1', label: 'Your views' }] : []),
          ...list.map((v) => ({ id: v.id, label: v.name, checked: active === v.name, onSelect: () => onApply(v.name, v.filters) })),
          ...(list.length ? [{ type: 'separator' as const, id: 'sep' }] : []),
          { id: 'save', label: hasFilters ? 'Save current filters…' : 'Save current filters (apply a filter first)', icon: <BookmarkPlus size={16} aria-hidden />, onSelect: () => { if (hasFilters) setSaving(true); else toast.show('Choose at least one filter first, then save the view.'); } },
          ...list.map((v) => ({ id: `del-${v.id}`, label: `Delete “${v.name}”`, icon: <Trash2 size={16} aria-hidden />, onSelect: () => remove.mutate(v.id) })),
        ]} />
      <Dialog open={saving} onClose={() => { setSaving(false); save.reset(); }} title="Save this view"
        description="Keep these filters one click away. Saving with an existing name replaces that view."
        footer={<><Button variant="secondary" onClick={() => { setSaving(false); save.reset(); }}>Cancel</Button><Button loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>Save view</Button></>}>
        <div className="stack">
          {err ? <Banner tone="danger" title={err.title}>{err.message}</Banner> : null}
          <Field label="Name" hint="For example “Card sales this week” or “Low stock toys”."><Input value={name} maxLength={60} placeholder="Name this view" onChange={(e) => setName(e.target.value)} data-autofocus onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) save.mutate(); }} /></Field>
          <small>Only you see your saved views. <InfoTip label="saved views">Views are stored with your account, so they follow you to other devices.</InfoTip></small>
        </div>
      </Dialog>
    </>
  );
}
