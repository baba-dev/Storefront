import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, useToast } from '@storefront/ui';
import { Lightbulb } from 'lucide-react';
import { loadDemoControls } from '../../api';
import { loadDemoProfile } from '../../api/demo/profiles';
import { useSession } from '../../state/session';
import { resetDemoShop } from '../../state/demo-reset';

/** Banner button: what to try in this demo shop, plus reset and switch. Demo mode only. */
export function DemoGuide() {
  const { signOut, refresh } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const show = async () => {
    const controls = await loadDemoControls();
    setItems((await loadDemoProfile(controls.profileSlug())).checklist);
    setOpen(true);
  };
  const reset = async () => {
    setBusy(true);
    try {
      await resetDemoShop({ queryClient, refresh });
      setOpen(false);
      toast.show('Demo shop reset');
      navigate('/pos');
    } finally { setBusy(false); }
  };
  // A full load of the picker: after sign-out the protected shell would otherwise redirect to /signin first.
  const switchShop = async () => { await signOut({ discardUnsynced: true }); window.location.assign('/demo'); };

  return (
    <>
      <Button size="sm" variant="secondary" icon={<Lightbulb size={14} aria-hidden />} onClick={() => { void show(); }}>Try this</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Try this in the demo" description="A few things worth doing in this shop. Nothing here is real."
        footer={<><Button variant="secondary" onClick={() => { void switchShop(); }}>Switch demo shop</Button><Button variant="danger-quiet" loading={busy} onClick={() => { void reset(); }}>Reset demo shop</Button></>}>
        <ol className="stack" style={{ paddingLeft: 20, margin: 0 }}>{items.map((t) => <li key={t}>{t}</li>)}</ol>
      </Dialog>
    </>
  );
}
