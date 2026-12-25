import { Link } from 'react-router';
import { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, History, Sparkles, WalletCards } from 'lucide-react';
import { Banner, Button, Field, Input, Panel, Select, Switch, useToast } from '@storefront/ui';
import { loyaltySchema, type CustomerWallet, type WalletRules } from '@storefront/contracts';
import { walletApi } from '../../api/live';
import { useMoney } from '../../components/useMoney';
import { ErrorPanel } from '../../components/QueryBoundary';
import { useSession } from '../../state/session';
import { describeError } from '../../lib/errors';
import { minorDigits, parseMajor } from '../../lib/money';
import './wallet.css';

function useScope() {
  const { accountId, organizationId, mode, offlineSession, can } = useSession();
  return { key:['wallet', organizationId, accountId, can('credit:adjust')], enabled:mode==='live' && !offlineSession };
}

export function useWallet(id?:string, online=true) {
  const scope=useScope();
  return useInfiniteQuery({
    queryKey:[...scope.key,'balance',id],
    enabled:scope.enabled && !!id && online,
    initialPageParam:undefined as number | undefined,
    queryFn:({pageParam})=>walletApi.read(id!,pageParam),
    getNextPageParam:page=>page.next??undefined,
    retry:false,
  });
}

function Engraving(){
  return <svg className="wallet-engraving" aria-hidden viewBox="0 0 220 200" fill="none" stroke="currentColor" strokeWidth=".85">
    {Array.from({length:31},(_,i)=><ellipse key={i} cx="135" cy="105" rx={55+i*2.3} ry={23+i*1.65} transform={'rotate('+(i*3.2-74)+' 135 105)'}/>)}
  </svg>;
}

function Adjustment({id,balance,close}:{id:string;balance:CustomerWallet;close:()=>void}) {
  const {fmt,currency}=useMoney();
  const {workspace}=useSession();
  const qc=useQueryClient(),toast=useToast();
  const [unit,setUnit]=useState<'credit'|'points'>('credit');
  const [subtract,setSubtract]=useState(false);
  const [amount,setAmount]=useState(''),[reason,setReason]=useState(''),[pin,setPin]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [revision]=useState(balance.revision);
  const [key]=useState(()=>crypto.randomUUID());
  const credit=unit==='credit';
  const value=credit ? (/^[\d.]+$/.test(amount)?parseMajor(amount,currency):null) : /^\d+$/.test(amount)?Number(amount):null;
  const delta=(value??0)*(subtract?-1:1),after=(credit?balance.creditMinor:balance.points)+delta;
  const valid=!!value && Number.isSafeInteger(after) && after>=0;
  const changed=revision!==balance.revision;
  const save=async()=>{
    if (!workspace.storeId || busy || !valid || changed) return;
    setBusy(true); setError('');
    try {
      await walletApi.adjust(id,{unit,storeId:workspace.storeId,revision,idempotencyKey:key,reason:reason.trim(),pin,delta});
      await qc.invalidateQueries({queryKey:['wallet']});
      toast.show('Balance updated'); close();
    } catch(e) {
      setError(describeError(e).message);
      void qc.invalidateQueries({queryKey:['wallet']});
    } finally { setBusy(false); setPin(''); }
  };
  return <fieldset className="wallet-edit" disabled={busy}>
    <legend>Adjust balance</legend>
    <small>Changes apply across all stores and appear in the audit log.</small>
    <div className="wallet-pair">
      <Field label="Balance"><Select value={unit} onChange={e=>{setUnit(e.target.value==='points'?'points':'credit');setAmount('');}}>
        <option value="credit">Store credit</option><option value="points">Points</option>
      </Select></Field>
      <Field label="Action"><Select value={subtract?'remove':'add'} onChange={e=>setSubtract(e.target.value==='remove')}>
        <option value="add">Add</option><option value="remove">Deduct</option>
      </Select></Field>
    </div>
    <Field label={credit?'Amount ('+currency+')':'Whole points'} error={amount && !valid ? (after<0?'Exceeds the available balance.':'Enter a positive amount.'):undefined}>
      <Input inputMode={credit?'decimal':'numeric'} value={amount} onChange={e=>setAmount(e.target.value)}/>
    </Field>
    {valid && <div className="wallet-row" aria-live="polite">New balance <strong>{credit?fmt(after):after+' pts'}</strong></div>}
    <Field label="Reason"><Input value={reason} maxLength={200} onChange={e=>setReason(e.target.value)}/></Field>
    <Field label="Your register PIN"><Input type="password" autoComplete="off" inputMode="numeric" value={pin} maxLength={6} onChange={e=>setPin(e.target.value)}/></Field>
    {(changed||error)&&<Banner tone="danger" title={changed?'Balance changed. Close this adjustment and review activity.':error}/>}
    <div className="wallet-row"><Button variant="secondary" onClick={close}>Cancel</Button>
      <Button loading={busy} disabled={changed||!valid||reason.trim().length<3||!/^\d{4,6}$/.test(pin)} onClick={save}>Confirm adjustment</Button>
    </div>
  </fieldset>;
}

export function CustomerBalance({id,editing,setEditing}:{id:string;editing:boolean;setEditing:(value:boolean)=>void}){
  const {can,mode,offlineSession,workspace}=useSession();
  const {fmt,locale}=useMoney();
  const query=useWallet(id),balance=query.data?.pages[0];
  if(mode!=='live'||!can('credit:read')) return null;
  if(offlineSession)return <><small>Reconnect to view balances.</small>{editing&&<Button variant="secondary" onClick={()=>setEditing(false)}>Cancel adjustment</Button>}</>;
  if(query.isError)return <><ErrorPanel error={query.error} onRetry={()=>void query.refetch()}/>
    {editing&&<Button variant="secondary" onClick={()=>setEditing(false)}>Cancel adjustment</Button>}</>;
  if(!balance)return <small role="status">Checking balance…</small>;
  return <section className="wallet" aria-label="Customer wallet">
    <div className="wallet-face"><Engraving/>
      <div className="wallet-label"><WalletCards size={16}/> Store credit</div>
      <strong>{fmt(balance.creditMinor)}</strong>
      <div className="wallet-points"><Sparkles size={15}/> {balance.points.toLocaleString(locale)} loyalty points</div>
    </div>
    {can('credit:adjust') && <>
      {editing ? <Adjustment id={id} balance={balance} close={()=>setEditing(false)}/> :
        <div className="wallet-row"><span><History size={15}/> Activity</span>
          <Button size="sm" variant="secondary" disabled={!workspace.storeId} onClick={()=>setEditing(true)}>Adjust balance</Button>
        </div>}
      {!editing && (balance.entries.length ? <div className="wallet-feed" tabIndex={0} aria-label="Balance history">
        {query.data?.pages.flatMap(page=>page.entries).map(e=>{
          const InOut=(e.creditDelta||e.pointsDelta)>=0?ArrowDownLeft:ArrowUpRight;
          return <div className="wallet-entry" key={e.id}>
            <InOut size={16}/><div>{e.reason}<small>{new Date(e.createdAt*1000).toLocaleString(locale,{dateStyle:'medium',timeStyle:'short'})}</small></div>
            <b>{!!e.creditDelta && (e.creditDelta>0?'+':'')+fmt(e.creditDelta)}
              {(!!e.pointsDelta||!e.creditDelta)&&<small>{e.pointsDelta>0?'+':''}{e.pointsDelta} pts</small>}</b>
          </div>;
        })}
        {query.hasNextPage && <Button size="sm" variant="secondary" loading={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>Older activity</Button>}
      </div>:<small>No transactions yet</small>)}
    </>}
  </section>;
}

export function LoyaltySettings(){
  const scope=useScope();
  const rules=useQuery({queryKey:[...scope.key,'rules'],queryFn:walletApi.rules,enabled:scope.enabled});
  if(!scope.enabled)return <small>Reconnect to change loyalty settings.</small>;
  if(rules.isError)return <ErrorPanel error={rules.error} onRetry={()=>void rules.refetch()}/>;
  return rules.data?<RulesEditor rules={rules.data}/>:<small>Loading loyalty settings…</small>;
}

function RulesEditor({rules}:{rules:WalletRules}){
  const {fmt,currency}=useMoney(),qc=useQueryClient(),toast=useToast();
  const scale=10**minorDigits(currency);
  const [enabled,setEnabled]=useState(rules.enabled);
  const [earn,setEarn]=useState(String(rules.pointsPerMajorUnit));
  const [worth,setWorth]=useState((rules.redeemValueMinorPerPoint/scale).toFixed(minorDigits(currency)));
  const [min,setMin]=useState(String(rules.minRedeemPoints));
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const parsed=loyaltySchema.safeParse({enabled,pointsPerMajorUnit:/^\d+$/.test(earn)?Number(earn):null,
    redeemValueMinorPerPoint:/^[\d.]+$/.test(worth)?parseMajor(worth,currency):null,minRedeemPoints:/^\d+$/.test(min)?Number(min):null});
  const save=async()=>{
    if(!parsed.success)return;
    setBusy(true);setError('');
    try{
      await walletApi.update(parsed.data);
      await qc.invalidateQueries({queryKey:['wallet']});
      toast.show('Loyalty settings saved');
    }catch(e){setError(describeError(e).message);}finally{setBusy(false);}
  };
  return <Panel title="Loyalty" description="These rules apply to every store. Pausing loyalty preserves existing points.">
    <div className="wallet-config">
      <div className="stack">
        <Switch checked={enabled} onChange={e=>setEnabled(e.target.checked)} label="Enable earning and redemption"/>
        <Field label={'Points earned per '+fmt(scale)+' of eligible spend'}><Input inputMode="numeric" value={earn} onChange={e=>setEarn(e.target.value)}/></Field>
        <div className="wallet-pair">
          <Field label={'Value per point ('+currency+')'}><Input inputMode="decimal" value={worth} onChange={e=>setWorth(e.target.value)}/></Field>
          <Field label="Minimum points to use"><Input inputMode="numeric" value={min} onChange={e=>setMin(e.target.value)}/></Field>
        </div>
        <small>Tax and purchases paid with store credit don’t earn points. Redeemed points reduce the price before tax.</small>
        {!parsed.success&&<small role="alert">Enter positive whole points and a valid value in {currency}.</small>}
        {error&&<Banner title={error} tone="danger"/>}
        <div><Button loading={busy} disabled={!parsed.success} onClick={save}>Save loyalty rules</Button></div>
      </div>
      <div className="wallet-face" aria-live="polite"><Engraving/>
        <div className="wallet-label"><Sparkles size={16}/> {enabled?'Reward preview':'Loyalty paused'}</div>
        {parsed.success&&<><strong>{fmt(parsed.data.minRedeemPoints*parsed.data.redeemValueMinorPerPoint)}</strong>
          <div className="wallet-points">Value of {parsed.data.minRedeemPoints.toLocaleString()} {parsed.data.minRedeemPoints===1?'point':'points'}</div></>}
      </div>
    </div>
  </Panel>;
}

export function CreditReport(){
  const scope=useScope(),{fmt}=useMoney();
  const query=useQuery({queryKey:[...scope.key,'liability'],queryFn:walletApi.report,enabled:scope.enabled});
  const r=query.data;
  if(!scope.enabled)return null;
  return <Panel title="Store credit liability" description="All stores · Current balances and lifetime activity, independent of the date filter">
    {query.isError?<ErrorPanel error={query.error} onRetry={()=>void query.refetch()}/>:r?
      <div className="wallet-config">
        <div className="wallet-face"><Engraving/><div className="wallet-label"><WalletCards size={16}/> Outstanding</div>
          <strong>{fmt(r.outstandingMinor)}</strong><div className="wallet-points">{r.customers} {r.customers===1?'customer':'customers'} with credit</div>
        </div>
        <div className="wallet">
          <div className="wallet-row">Credit issued, including returns <b>{fmt(r.issuedMinor)}</b></div>
          <div className="wallet-row">Used at checkout <b>{fmt(r.spentMinor)}</b></div>
          <div className="wallet-row">Manual deductions <b>{fmt(r.issuedMinor-r.spentMinor-r.outstandingMinor)}</b></div>
          <div className="wallet-row">Loyalty points outstanding <b>{r.points.toLocaleString()}</b></div>
          {!!r.shortfalls&&<Banner tone="warn" title={'Returns with unrecovered points · '+r.shortfalls}>
            <small>Most recent returns where points were already spent</small>
            <ul className="list">{r.exceptions.map(e=><li key={e.refundId}>
              <Link className="link" to={'/orders/'+e.orderId}>{e.orderNumber}</Link>
              <small title={e.refundId}>Refund {e.refundId.slice(0,8)}</small><b>{e.points} pts</b>
            </li>)}</ul>
          </Banner>}
        </div>
      </div>:<small>Checking liability…</small>}
  </Panel>;
}
