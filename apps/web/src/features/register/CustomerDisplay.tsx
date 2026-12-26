import { CounterArt } from '../../components/PageHead';
import {useEffect,useRef,useState} from 'react';
import {Monitor} from 'lucide-react';
import {Button,useToast} from '@storefront/ui';
import {displayChannel,displaySnapshot,parseDisplayMessage,type DisplayMessage} from './display-model';
import {RemoteDisplayControl} from './RemoteDisplay';
import './customer-display.css';

type Connection={channel:BroadcastChannel;popup:Window;timer:number};
function disconnect(c:Connection){window.clearInterval(c.timer);try{c.channel.postMessage({v:1,kind:'end'});}catch{}c.channel.close();try{c.popup.close();}catch{}}
/** Local second monitor only. No tenant API, session tokens, customer identity or payment data are transmitted. */
export function CustomerDisplayControl({active,lines,total,demo,shiftId,confirmed}:{active:boolean;lines:readonly {name:string;quantity:number}[];total:string;demo:boolean;shiftId?:string;confirmed?:{orderId:string;total:string}|null}){
 const toast=useToast();const connection=useRef<Connection|null>(null);const [connected,setConnected]=useState(false);
 const latest=useRef<DisplayMessage>(displaySnapshot(active,lines,total,demo));latest.current=confirmed?{v:1,kind:'confirmed',demo,total:confirmed.total}:displaySnapshot(active,lines,total,demo);
 function stop(){if(connection.current)disconnect(connection.current);connection.current=null;setConnected(false);}
 useEffect(()=>()=>{if(connection.current)disconnect(connection.current);connection.current=null;},[]);
 useEffect(()=>{try{connection.current?.channel.postMessage(latest.current);}catch{}},[active,lines,total,demo,confirmed]);
 function open(){
  if(connection.current)return;
  if(typeof BroadcastChannel==='undefined'||!window.isSecureContext){toast.show('Customer display needs a supported browser in a secure context.','danger');return;}
  const token=crypto.randomUUID();const name=displayChannel(token)!;
  const popup=window.open('about:blank','_blank','popup,width=960,height=720');
  if(!popup){toast.show('Allow pop-ups to open the customer display.','danger');return;}
  let channel:BroadcastChannel;
  try{popup.opener=null;channel=new BroadcastChannel(name);popup.location.replace('/customer-display#'+token);}catch{popup.close();toast.show('Customer display could not be opened.','danger');return;}
  const deadline=Date.now()+2*60*60*1000;
  const timer=window.setInterval(()=>{
   if(popup.closed||Date.now()>=deadline){stop();return;}
   try{channel.postMessage(latest.current);}catch{stop();}
  },750);
  connection.current={channel,popup,timer};setConnected(true);
 }
 return <><Button variant="secondary" icon={<Monitor size={18} aria-hidden/>} onClick={connected?stop:open}>{connected?'Disconnect display':'Customer display'}</Button>{!demo&&shiftId?<RemoteDisplayControl key={shiftId} shiftId={shiftId} active={active} lines={lines} total={total} confirmed={confirmed}/>:null}</>;
}
export function CustomerDisplayScreen(){
 const [snapshot,setSnapshot]=useState<Exclude<DisplayMessage,{kind:'end'}>|null>(null);
 useEffect(()=>{
  const hash=window.location.hash.slice(1);
  if(/^remote\.[a-f0-9]{64}$/.test(hash)){
   let live=true,busy=false;let controller:AbortController|null=null;
   const poll=async()=>{if(busy||!live)return;busy=true;controller=new AbortController();const timeout=window.setTimeout(()=>controller?.abort(),4000);
    try{const r=await fetch('/api/v1/display-pairs/view',{method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:hash.slice(7)}),signal:controller.signal});if(!r.ok)throw Error('Display unavailable');const m=parseDisplayMessage((await r.json()).data);if(live)setSnapshot(m&&m.kind!=='end'?m:null);}catch{if(live)setSnapshot(null);}finally{window.clearTimeout(timeout);busy=false;}};
   void poll();const timer=window.setInterval(()=>void poll(),2000);return()=>{live=false;controller?.abort();window.clearInterval(timer);};
  }
  const name=displayChannel(hash);if(!name||typeof BroadcastChannel==='undefined')return;
  const channel=new BroadcastChannel(name);let last=0;
  channel.onmessage=e=>{const m=parseDisplayMessage(e.data);if(!m)return;if(m.kind==='end'){last=0;setSnapshot(null);channel.close();return;}last=Date.now();setSnapshot(m);};
  const timer=window.setInterval(()=>{if(Date.now()-last>5000)setSnapshot(null);},1000);
  return ()=>{window.clearInterval(timer);channel.close();};
 },[]);
 return <main className="sf-customer-display"><header><CounterArt item="basket" /><span className="sf-display-brand">STOREFRONT</span><h1>Customer display</h1>{snapshot?.demo?<p className="sf-display-demo">DEMO — sample data only</p>:null}</header>
 {snapshot?.kind==='confirmed'?<section aria-label="Confirmed sale"><footer><span>Payment recorded</span><strong>{snapshot.total}</strong><small>Thank you for shopping with us.</small></footer></section>:snapshot?.kind==='snapshot'&&snapshot.active?<section aria-label="Current cart"><ul>{snapshot.items.map((item,i)=><li key={i}><span>{item.name}</span><strong>{item.quantity} ×</strong></li>)}</ul><footer><span>Estimated total</span><strong>{snapshot.total}</strong><small>Final amount confirmed at checkout.</small></footer></section>:<p role="status">{snapshot?'Please follow the cashier’s instructions.':'Waiting for the register connection.'}</p>}</main>;
}
