import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Store, FlaskConical, ShieldCheck } from 'lucide-react';
import { Banner, Button, Field, Input, Panel } from '@storefront/ui';
import { describeError, type FriendlyError } from '../../lib/errors';
import { useSession } from '../../state/session';
import { liveApi } from '../../api';

export function Brand() {
  return <span className="brand"><span className="brand-mark"><Store size={21} aria-hidden /></span><strong>Storefront</strong></span>;
}
function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="auth-wrap auth-layout" id="main">
      <aside className="auth-story" aria-label="Retail, beautifully run">
        <img className="auth-artwork" src="/artwork/obsidian-retail.svg" alt="" width="900" height="1350" fetchPriority="high" />
        <div className="auth-story-copy"><span className="auth-kicker">A little shop. A big ambition.</span><h2>Retail,<br />beautifully run.</h2><p>From your first customer to your next location. Make room for what you love.</p></div>
        <span className="auth-story-foot">YOUR COUNTER. YOUR CATALOG. YOUR STOREFRONT.</span>
      </aside>
      <div className="sf-panel auth-card">
        <Brand />
        <div><h1>{title}</h1><p className="muted" style={{ marginTop: 6 }}>{subtitle}</p></div>
        {children}
      </div>
    </main>
  );
}
const useAfterAuth = () => {
  const loc = useLocation();
  return (loc.state as { from?: string } | null)?.from ?? '/';
};

function useForm<T>(submit: (e: FormEvent) => Promise<void>) {
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await submit(e); } catch (err) { setError(describeError(err)); } finally { setBusy(false); }
  };
  return { error, busy, onSubmit } as { error: FriendlyError | null; busy: boolean; onSubmit: (e: FormEvent) => void; _t?: T };
}

export function DemoEntry() {
  const { enterDemo } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="divider">or</div>
      <Button variant="secondary" block icon={<FlaskConical size={18} aria-hidden />} loading={busy} onClick={async () => { setBusy(true); await enterDemo(); navigate('/pos'); }}>
        Explore the demo
      </Button>
      <p className="sf-hint" style={{ textAlign: 'center' }}>Sample data in an isolated sandbox. No real sales, payments or customer data.</p>
    </div>
  );
}

export function SignIn() {
  const { signIn, status } = useSession();
  const navigate = useNavigate();
  const to = useAfterAuth();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const form = useForm(async () => { await signIn({ email: email.trim(), password }); navigate(to, { replace: true }); });
  if (status === 'ready') return <Navigate to="/" replace />;
  const fe = form.error?.fieldErrors ?? {};
  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your Storefront workspace.">
      <form className="stack" onSubmit={form.onSubmit} noValidate>
        {form.error && !Object.keys(fe).length ? <Banner tone="danger" title={form.error.kind === 'auth' || form.error.kind === 'validation' ? 'Could not sign in' : form.error.title}>{form.error.kind === 'auth' ? 'Check your email and password, then try again.' : form.error.message}</Banner> : null}
        <Field label="Email" error={fe.email} required><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus /></Field>
        <Field label="Password" error={fe.password} required><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" loading={form.busy} block disabled={!email || !password}>Sign in</Button>
        <div className="auth-links"><Link className="link" to="/recover">Forgot password?</Link><Link className="link" to="/signup">Create an account</Link></div>
      </form>
      <DemoEntry />
    </AuthLayout>
  );
}

export function SignUp() {
  const { signUp, status } = useSession();
  const navigate = useNavigate();
  const [f, setF] = useState({ name: '', email: '', password: '', organizationName: '', currency: 'INR' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const form = useForm(async () => { await signUp({ ...f, email: f.email.trim() }); navigate('/setup', { replace: true }); });
  if (status === 'ready') return <Navigate to="/" replace />;
  const fe = form.error?.fieldErrors ?? {};
  const weak = f.password.length > 0 && f.password.length < 12;
  return (
    <AuthLayout title="Create your store" subtitle="Start in minutes. You can add your first products after signing up.">
      <form className="stack" onSubmit={form.onSubmit} noValidate>
        {form.error && !Object.keys(fe).length ? <Banner tone={form.error.code === 'VERIFICATION_REQUIRED' ? 'success' : 'danger'} title={form.error.code === 'VERIFICATION_REQUIRED' ? 'Check your email' : form.error.title}>{form.error.message}</Banner> : null}
        <Field label="Business name" error={fe.organizationName} required><Input value={f.organizationName} onChange={set('organizationName')} autoComplete="organization" /></Field>
        <Field label="Your name" error={fe.name} required><Input value={f.name} onChange={set('name')} autoComplete="name" /></Field>
        <Field label="Work email" error={fe.email} hint="In production, email verification is required before signing in." required><Input type="email" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
        <Field label="Currency" hint="Fixed for this business after registration."><select className="sf-input" value={f.currency} onChange={(e) => setF((current) => ({...current,currency:e.target.value}))}>{['INR','USD','OMR','EUR','GBP','AED','SGD','AUD','CAD','JPY'].map((c)=><option key={c} value={c}>{c}</option>)}</select></Field>
        <Field label="Password" error={fe.password ?? (weak ? 'Use at least 12 characters.' : undefined)} hint="At least 12 characters." required><Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
        <Button type="submit" loading={form.busy} block disabled={!f.organizationName || !f.name || !f.email || f.password.length < 12}>Create account</Button>
        <p className="auth-links"><span>Already have an account? <Link className="link" to="/signin">Sign in</Link></span></p>
      </form>
    </AuthLayout>
  );
}

export function Recover() {
  const { api } = useSession();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const form = useForm(async () => { await api.requestPasswordReset(email.trim()); setSent(true); });
  return (
    <AuthLayout title="Reset your password" subtitle="Enter your email and we'll send reset instructions if an account exists.">
      {sent ? (
        <Banner tone="success" title="Check your inbox" role="status">If an account exists for that email, reset instructions are on their way.</Banner>
      ) : (
        <form className="stack" onSubmit={form.onSubmit} noValidate>
          {form.error ? <Banner tone={form.error.kind === 'unavailable' ? 'warn' : 'danger'} title={form.error.title}>{form.error.message}</Banner> : null}
          <Field label="Email" required><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus /></Field>
          <Button type="submit" loading={form.busy} block disabled={!email}>Send reset link</Button>
        </form>
      )}
      <p className="auth-links"><Link className="link" to="/signin">Back to sign in</Link></p>
    </AuthLayout>
  );
}

/** Reads the one-time token + email from the emailed link, then removes them from the address bar / history. */
function useEmailLink(): { token: string; email: string } {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [link] = useState(() => ({ token: params.get('token') ?? '', email: params.get('email') ?? '' }));
  useEffect(() => { if (location.search) navigate(location.pathname, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return link;
}

export function ResetPassword() {
  const link = useEmailLink();
  const [pw, setPw] = useState(''); const [again, setAgain] = useState('');
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && pw !== again;
  const short = pw.length > 0 && pw.length < 12;
  const form = useForm(async () => { await liveApi.resetPassword({ email: link.email, token: link.token, newPassword: pw }); setDone(true); setPw(''); setAgain(''); });
  const broken = !link.token || !link.email;
  return (
    <AuthLayout title="Choose a new password" subtitle={link.email ? `For ${link.email}` : 'Use the link from your reset email.'}>
      {done ? (
        <><Banner tone="success" title="Password updated." role="status">All other sessions were signed out. Sign in with your new password.</Banner><Link className="sf-btn sf-btn-primary" to="/signin">Go to sign in</Link></>
      ) : broken ? (
        <><Banner tone="warn" title="This reset link is incomplete.">Open the link from your email again, or request a new one.</Banner><Link className="link" to="/recover">Request a new link</Link></>
      ) : (
        <form className="stack" onSubmit={form.onSubmit} noValidate>
          {form.error ? <Banner tone="danger" title={form.error.kind === 'rate' ? form.error.title : 'Could not reset password'}>{form.error.kind === 'rate' ? form.error.message : 'This link may have expired or already been used. Request a new reset link.'}</Banner> : null}
          <Field label="New password" hint="At least 12 characters." error={short ? 'Use at least 12 characters.' : undefined} required><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} data-autofocus /></Field>
          <Field label="Confirm new password" error={mismatch ? 'Passwords do not match.' : undefined} required><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
          <Button type="submit" loading={form.busy} block disabled={pw.length < 12 || pw !== again}>Update password</Button>
          <p className="auth-links"><Link className="link" to="/recover">Request a new link</Link></p>
        </form>
      )}
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const link = useEmailLink();
  const [state, setState] = useState<'working' | 'ok' | 'failed' | 'incomplete'>(link.token && link.email ? 'working' : 'incomplete');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [resent, setResent] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'working' || started.current) return;
    started.current = true;
    liveApi.verifyEmail({ email: link.email, token: link.token }).then(() => setState('ok')).catch((e) => { setError(describeError(e)); setState('failed'); });
  }, [state, link.email, link.token]);
  return (
    <AuthLayout title="Verify your email" subtitle={link.email || 'Use the link from your verification email.'}>
      {state === 'working' ? <div role="status" className="row"><span className="sf-spinner" aria-hidden />Verifying…</div> : null}
      {state === 'ok' ? <><Banner tone="success" title="Email verified." role="status">Thanks! You can sign in now.</Banner><Link className="sf-btn sf-btn-primary" to="/signin">Go to sign in</Link></> : null}
      {state === 'failed' || state === 'incomplete' ? (
        <div className="stack">
          <Banner tone="danger" title="We couldn't verify this link.">{error?.kind === 'rate' ? error.message : 'It may have expired or already been used.'}</Banner>
          {link.email ? (resent
            ? <Banner tone="success" title="Sent." role="status">If the account still needs verification, a new link is on its way.</Banner>
            : <Button variant="secondary" onClick={async () => { try { await liveApi.resendVerification(link.email); setResent(true); } catch (e) { setError(describeError(e)); } }}>Send a new verification email</Button>) : <Link className="link" to="/signin">Back to sign in</Link>}
        </div>
      ) : null}
    </AuthLayout>
  );
}

export function Splash({ label = 'Loading Storefront' }: { label?: string }) {
  return <main className="auth-wrap" id="main" role="status" aria-live="polite"><div className="stack" style={{ alignItems: 'center' }}><Brand /><span className="sf-spinner" aria-hidden style={{ width: 24, height: 24 }} /><span className="muted">{label}…</span></div></main>;
}

/** Shown when the live API cannot be reached or is not yet implemented (e.g. bootstrap 501). Never fakes a session. */
export function ServiceUnavailable() {
  const { error, reload, enterDemo } = useSession();
  const navigate = useNavigate();
  return (
    <AuthLayout title={error?.title ?? 'Storefront is unavailable'} subtitle="We could not start a live session.">
      <Banner tone="warn" title={error?.code === 'HTTP_501' || error?.kind === 'unavailable' ? 'The server is not ready' : 'Connection problem'}>
        {error?.message ?? 'Please try again.'} Nothing has been signed in or recorded.
      </Banner>
      <div className="stack" style={{ gap: 10 }}>
        <Button block onClick={reload}>Try again</Button>
        <Button block variant="secondary" icon={<ShieldCheck size={18} aria-hidden />} onClick={async () => { await enterDemo(); navigate('/pos'); }}>Explore the demo instead</Button>
      </div>
      <Panel flush><div style={{ padding: 14, fontSize: 12 }} className="muted">The demo runs entirely in your browser with sample data and is clearly labelled. It is never used for real sales.</div></Panel>
    </AuthLayout>
  );
}
