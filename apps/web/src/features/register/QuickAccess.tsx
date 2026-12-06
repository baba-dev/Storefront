import {useEffect,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,Star} from 'lucide-react';
import {Button,Dialog,Input} from '@storefront/ui';
import {getJsonCache,putJsonCache,type Scope} from '../../lib/offline-db';
import {moveFavorite,normalizeFavorites,orderedFavorites,toggleFavorite} from './interaction';
import type {Sellable} from './catalog';

export function useRegisterFavorites(scope: Scope|null, key: string|null){
 const [state,setState]=useState<{key:string|null;ids:string[];ready:boolean}>({key:null,ids:[],ready:false});
 const [error,setError]=useState(false);
 const [busy,setBusy]=useState(false);
 const writing=useRef(false);
 useEffect(()=>{
  let live=true;
  setError(false);setBusy(false);
  if(!scope||!key){setState({key:null,ids:[],ready:false});return;}
  void getJsonCache<unknown>(scope,'register-favorites:'+scope.storeId+':'+scope.registerId)
   .then(value=>{if(live)setState({key,ids:normalizeFavorites(value),ready:true});})
   .catch(()=>{if(live)setError(true);});
  return ()=>{live=false;};
 // scope identity is encoded in key
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key]);
 const ready=state.key===key&&state.ready;
 const ids=ready?state.ids:[];
 async function commit(next:string[]){
  if(!scope||!key||!ready||writing.current)return;
  writing.current=true;setBusy(true);setError(false);
  try{await putJsonCache(scope,'register-favorites:'+scope.storeId+':'+scope.registerId,next);
   setState(current=>current.key===key?{key,ids:next,ready:true}:current);
  }catch{setError(true);}finally{writing.current=false;setBusy(false);}
 }
 return {ids,ready,error,busy,toggle:(id:string)=>commit(toggleFavorite(ids,id)),move:(id:string,direction:-1|1)=>commit(moveFavorite(ids,id,direction))};
}
export function QuickAccess({items,ids,ready,busy,error,onToggle,onMove}:{
 items:Sellable[];ids:string[];ready:boolean;busy:boolean;error:boolean;onToggle:(id:string)=>void;onMove:(id:string,direction:-1|1)=>void
}){
 const [open,setOpen]=useState(false);
 const [query,setQuery]=useState('');
 const pinned=orderedFavorites(items,ids);
 const pinnedIds=new Set(ids);
 const filtered=[...pinned,...items.filter(x=>!pinnedIds.has(x.variantId)&&(!query||x.name.toLowerCase().includes(query.toLowerCase())||(x.sku??'').toLowerCase().includes(query.toLowerCase())))].slice(0,100);
 return <>
  <Button variant="ghost" icon={<Star size={16} aria-hidden/>} onClick={()=>{setQuery('');setOpen(true);}}>Manage favorites</Button>
  <Dialog open={open} onClose={()=>setOpen(false)} title="Register favorites" description="Pin frequently sold products for this register on this device. Prices and stock always come from the current catalog." footer={<Button onClick={()=>setOpen(false)}>Done</Button>}>
   <div className="stack">
    <Input aria-label="Find a product to pin" placeholder="Search products or SKUs" value={query} onChange={e=>setQuery(e.target.value)} data-autofocus/>
    <small role="status">{ids.length} / 50 pinned{error?' · Could not access preferences':!ready?' · Loading preferences':''}</small>
    <ul className="list">{filtered.map(p=><li key={p.variantId}><div><strong>{p.name}</strong><small style={{display:'block'}}>{p.sku}</small></div><div className="row">{ids.includes(p.variantId)?<><Button size="sm" variant="ghost" icon={<ArrowUp size={16} aria-hidden/>} aria-label={`Move ${p.name} up`} disabled={!ready||busy||ids.indexOf(p.variantId)===0} onClick={()=>onMove(p.variantId,-1)}/><Button size="sm" variant="ghost" icon={<ArrowDown size={16} aria-hidden/>} aria-label={`Move ${p.name} down`} disabled={!ready||busy||ids.indexOf(p.variantId)===ids.length-1} onClick={()=>onMove(p.variantId,1)}/></>:null}<Button size="sm" variant="secondary" disabled={!ready||busy||(ids.length>=50&&!ids.includes(p.variantId))} aria-pressed={ids.includes(p.variantId)} onClick={()=>onToggle(p.variantId)}>{ids.includes(p.variantId)?'Unpin':'Pin'}</Button></div></li>)}</ul>
    {!filtered.length?<p>No matching products.</p>:null}
   </div>
  </Dialog>
 </>;
}
