import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, BarChart3, Bell, Boxes,
  Check, ChevronDown, CircleHelp, Clock3, Command, CreditCard, Grid2X2,
  LayoutDashboard, Menu, Minus, Moon, Package, Plus, Receipt, Search,
  Settings2, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, Store,
  Sun, Trash2, Users, Wallet, Wifi, X, PlugZap, ScanBarcode
} from 'lucide-react';
import { calculateCart } from '@storefront/domain';
import { products, demoOrders, type DemoProduct } from './lib/demo-data';
import { rupees } from './lib/format';

type Screen = 'overview' | 'register' | 'catalog' | 'inventory' | 'orders' | 'customers' | 'reports' | 'integrations' | 'settings';
type NavItem = { id: Screen; label: string; icon: typeof LayoutDashboard };
const navigation: { title: string; items: NavItem[] }[] = [
  { title: 'WORKSPACE', items: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'register', label: 'Point of sale', icon: ScanBarcode },
    { id: 'orders', label: 'Sales & orders', icon: ShoppingBag },
  ] },
  { title: 'MANAGE', items: [
    { id: 'catalog', label: 'Products', icon: Package },
    { id: 'inventory', label: 'Inventory', icon: Boxes },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'reports', label: 'Analytics', icon: BarChart3 },
  ] },
  { title: 'SETTINGS', items: [
    { id: 'integrations', label: 'Integrations', icon: PlugZap },
    { id: 'settings', label: 'Preferences', icon: Settings2 },
  ] },
];
const screenTitles: Record<Screen,string> = {
  overview:'Overview',register:'Point of sale',catalog:'Product catalog',
  inventory:'Inventory',orders:'Sales & orders',customers:'Customers',
  reports:'Analytics',integrations:'Integrations',settings:'Preferences'
};
const categories = ['All products','Electronics','Accessories','Lifestyle','Home'] as const;

function ProductArtwork({ product, size = 'normal' }: { product: DemoProduct; size?: 'normal' | 'small' }) {
  return <span aria-hidden="true" className={'product-artwork artwork-' + product.color + (size === 'small' ? ' artwork-small' : '')}>{product.symbol}</span>;
}
function EmptyState({ title, children }: { title:string; children:ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Package size={26}/></div><h3>{title}</h3><p>{children}</p></div>;
}
function Tile({ title, value, change, icon: Icon }: { title:string; value:string; change:string; icon:typeof LayoutDashboard }) {
  return <div className="metric-card"><div className="metric-top"><span>{title}</span><span className="metric-icon"><Icon size={19}/></span></div><div className="metric-value">{value}</div><span className="metric-change"><ArrowUpRight size={14}/>{change}</span></div>;
}

export function App() {
  const [screen,setScreen] = useState<Screen>('overview');
  const [dark,setDark] = useState(false);
  const [mobileOpen,setMobileOpen] = useState(false);
  const [category,setCategory] = useState<string>('All products');
  const [search,setSearch] = useState('');
  const [cart,setCart] = useState<Record<string,number>>({});
  const [paymentOpen,setPaymentOpen] = useState(false);
  const [payMethod,setPayMethod] = useState<'cash' | 'card' | 'upi'>('cash');
  const [notice,setNotice] = useState('');
  const [showHelp,setShowHelp] = useState(false);

  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => {
    if (!notice) return;
    // No timers needed for correctness: keep important demo notices visible until dismissed.
  }, [notice]);

  const cartLines = useMemo(() => products.filter((product) => (cart[product.id] ?? 0) > 0)
    .map((product) => ({ product, quantity: cart[product.id] ?? 0 })), [cart]);
  const totals = useMemo(() => calculateCart(cartLines.map(({product,quantity}) => ({
    variantId: product.id, quantity, unitPriceMinor: product.priceMinor,
  }))), [cartLines]);
  const visibleProducts = products.filter((product) =>
    (category === 'All products' || product.category === category) &&
    (product.name.toLowerCase().includes(search.toLowerCase()) || product.sku.toLowerCase().includes(search.toLowerCase()))
  );
  const itemCount = cartLines.reduce((sum, item) => sum + item.quantity, 0);

  function navigate(next:Screen) { setScreen(next); setMobileOpen(false); setSearch(''); setCategory('All products'); }
  function addProduct(product:DemoProduct) {
    setCart((current) => ({...current, [product.id]: Math.min(product.stock, (current[product.id] ?? 0) + 1)}));
  }
  function decrement(id:string) { setCart((current) => ({...current,[id]:Math.max(0,(current[id] ?? 0)-1)})); }
  function completeDemo() {
    setPaymentOpen(false); setCart({});
    setNotice('Demonstration complete. No payment was taken, no order was created, and no stock was changed.');
  }

  return <div className="app-shell">
    {mobileOpen && <button className="mobile-overlay" aria-label="Close navigation" onClick={() => setMobileOpen(false)}/>}
    <aside className={'sidebar' + (mobileOpen ? ' sidebar-open' : '')}>
      <div className="brand"><div className="brand-mark"><Store size={22} strokeWidth={2.2}/></div><div><strong>storefront<span className="brand-dot">.</span></strong><span className="brand-description">RETAIL OS</span></div></div>
      <div className="store-select"><div className="store-letter">S</div><div className="store-name"><strong>Studio Supply Co.</strong><small>Main Store · Demo</small></div><ChevronDown size={15}/></div>
      <div className="sidebar-navigation">
        {navigation.map((group) => <div className="nav-group" key={group.title}><p className="nav-title">{group.title}</p>{group.items.map(({id,label,icon:Icon}) => <button type="button" key={id} className={'nav-link' + (screen === id ? ' active' : '')} onClick={() => navigate(id)}><Icon size={19} strokeWidth={1.85}/><span>{label}</span>{id === 'register' && <span className="nav-key">↗</span>}</button>)}</div>)}
      </div>
      <div className="sidebar-bottom"><button className="help-row" onClick={()=>setShowHelp(true)}><CircleHelp size={19}/><span>Help & support</span><ArrowUpRight size={16}/></button><div className="user-row"><div className="avatar">SC</div><div><strong>Store owner</strong><small>Preview account</small></div><span className="user-menu"><ChevronDown size={16}/></span></div></div>
    </aside>

    <main className="main-area">
      <div className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" onClick={()=>setMobileOpen(true)} aria-label="Open menu"><Menu size={22}/></button><span className="breadcrumb">Workspace <span>/</span> <strong>{screenTitles[screen]}</strong></span></div><div className="topbar-right"><span className="demo-chip"><span className="demo-dot"/> Preview environment</span><button className="icon-button" title="Toggle theme" aria-label="Toggle theme" onClick={()=>setDark(!dark)}>{dark ? <Sun size={19}/> : <Moon size={19}/>}</button><button className="icon-button" title="Notifications" aria-label="Notifications" onClick={()=>setNotice('Notifications will be enabled once authentication and the merchant API are connected.')}><Bell size={19}/></button><div className="avatar small-avatar">SC</div></div></div>

      {notice && <div role="status" className="notice-banner"><Check size={17}/><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Dismiss notice"><X size={17}/></button></div>}

      {screen === 'overview' && <div className="page-content">
        <div className="heading-row"><div><p className="eyebrow">MONDAY, NOVEMBER 30, 2026 · DEMO DATA</p><h1>Good morning, Store owner <span className="wave">✳</span></h1><p className="page-subtitle">Here's a snapshot of your store. Everything is looking good.</p></div><button className="primary-button" onClick={()=>navigate('register')}><ScanBarcode size={18}/> Open register <ArrowRight size={18}/></button></div>
        <div className="demo-warning"><Sparkles size={18}/><span><strong>You're exploring Storefront.</strong> All displayed business figures are sample data. The commerce backend is disabled in this starter build.</span></div>
        <div className="metric-grid"><Tile title="Today's revenue" value="₹24,890" change="+12.5% demo comparison" icon={Wallet}/><Tile title="Orders today" value="38" change="+8.2% demo comparison" icon={ShoppingBag}/><Tile title="Items sold" value="94" change="+16.4% demo comparison" icon={Package}/><Tile title="Average order" value="₹655" change="+4.1% demo comparison" icon={Activity}/></div>
        <div className="overview-grid"><section className="panel sales-panel"><div className="panel-header"><div><h2>Sales overview</h2><p>Revenue trend · illustrative values</p></div><span className="select-pill">Last 7 days <ChevronDown size={15}/></span></div><div className="chart-legend"><span className="legend-dot"/> Revenue <strong>₹1,48,250</strong></div><div className="bar-chart">{[43,62,53,82,68,96,77].map((height,index)=><div className="bar-item" key={index}><div className="bar-track"><div className={'bar-fill' + (index===5?' selected':'')} style={{height: height+'%'}}/></div><span>{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][index]}</span></div>)}</div></section>
          <section className="panel quick-panel"><div className="panel-header"><div><h2>Quick actions</h2><p>Where would you like to go?</p></div></div><button onClick={()=>navigate('register')}><span className="quick-icon green"><ShoppingCart size={20}/></span><span><strong>New sale</strong><small>Start a new checkout</small></span><ArrowRight size={18}/></button><button onClick={()=>navigate('catalog')}><span className="quick-icon purple"><Plus size={21}/></span><span><strong>Manage products</strong><small>View your product catalog</small></span><ArrowRight size={18}/></button><button onClick={()=>navigate('inventory')}><span className="quick-icon orange"><Boxes size={21}/></span><span><strong>Review inventory</strong><small>Check available stock</small></span><ArrowRight size={18}/></button></section>
        </div>
        <section className="panel table-panel"><div className="panel-header"><div><h2>Recent transactions</h2><p>Latest sales activity · sample records</p></div><button className="text-button" onClick={()=>navigate('orders')}>View all <ArrowRight size={16}/></button></div><OrdersTable/></section>
      </div>}

      {screen === 'register' && <div className="register-layout"><div className="register-content">
        <div className="register-heading"><div><p className="eyebrow">MAIN STORE / REGISTER 01</p><h1>Point of sale</h1><p className="page-subtitle">Find a product or scan a barcode to start selling.</p></div><div className="register-status"><span className="status-pulse"/> Demo register</div></div>
        <div className="search-box"><Search size={20}/><input aria-label="Find product by name or SKU" placeholder="Search products, SKU or barcode…" value={search} onChange={(event)=>setSearch(event.target.value)} autoFocus/><kbd>/</kbd></div>
        <div className="categories">{categories.map((item)=><button key={item} className={'category-pill' + (item===category?' chosen':'')} onClick={()=>setCategory(item)}>{item}</button>)}</div>
        <div className="product-grid">{visibleProducts.map((product)=><button type="button" className="product-card" key={product.id} onClick={()=>addProduct(product)} aria-label={'Add '+product.name+' to cart'}><ProductArtwork product={product}/><span className="product-card-body"><strong>{product.name}</strong><small>{product.sku} · {product.stock} in stock</small><span className="product-card-bottom"><b>{rupees(product.priceMinor)}</b><span className="product-plus"><Plus size={17}/></span></span></span></button>)}</div>
        {visibleProducts.length===0 && <EmptyState title="No matches found">Try another search or choose a different category.</EmptyState>}
      </div>
      <aside className="cart-panel"><div className="cart-header"><div><h2>Current sale</h2><span>{itemCount} {itemCount===1?'item':'items'} added</span></div><span className="cart-count">{itemCount}</span></div>
        <div className="cart-items">{cartLines.length ? cartLines.map(({product,quantity})=><div className="cart-item" key={product.id}><ProductArtwork product={product} size="small"/><div className="cart-item-detail"><strong>{product.name}</strong><small>{rupees(product.priceMinor)}</small><div className="quantity-row"><div className="stepper"><button aria-label={'Remove one '+product.name} onClick={()=>decrement(product.id)}><Minus size={14}/></button><span>{quantity}</span><button aria-label={'Add one '+product.name} onClick={()=>addProduct(product)}><Plus size={14}/></button></div><button className="remove-item" aria-label={'Remove '+product.name} onClick={()=>setCart((current)=>({...current,[product.id]:0}))}><Trash2 size={16}/></button></div></div><strong className="cart-line-total">{rupees(product.priceMinor*quantity)}</strong></div>) : <div className="cart-empty"><div className="cart-empty-icon"><ShoppingBag size={29}/></div><strong>Your cart is empty</strong><p>Choose a product to add it to your current sale.</p></div>}</div>
        <div className="cart-summary"><div><span>Subtotal</span><strong>{rupees(totals.subtotalMinor)}</strong></div><div><span>Discount</span><strong>{rupees(totals.discountMinor)}</strong></div><div><span>Tax</span><strong>{rupees(totals.taxMinor)}</strong></div><div className="cart-total"><span>Total</span><strong>{rupees(totals.totalMinor)}</strong></div><button disabled={!itemCount} className="checkout-button" onClick={()=>setPaymentOpen(true)}><CreditCard size={20}/> Take payment <span>{rupees(totals.totalMinor)}</span></button><p className="cart-disclaimer"><Wifi size={14}/> Local preview only — no live payment processing</p></div>
      </aside></div>}

      {screen === 'catalog' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">CATALOG</p><h1>Products</h1><p className="page-subtitle">A clean view of everything you sell.</p></div><button className="primary-button" onClick={()=>setNotice('Product creation will be enabled in PR-A/PR-B after authentication and validation are implemented.')}><Plus size={18}/> Add product</button></div><div className="panel catalog-panel"><div className="table-toolbar"><div className="search-box compact"><Search size={18}/><input placeholder="Search your products" aria-label="Search your products" value={search} onChange={(event)=>setSearch(event.target.value)}/></div><span className="count-label">{products.length} demo products</span></div><div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Stock</th><th>Price</th></tr></thead><tbody>{products.filter((p)=>p.name.toLowerCase().includes(search.toLowerCase())||p.sku.toLowerCase().includes(search.toLowerCase())).map((product)=><tr key={product.id}><td><div className="table-product"><ProductArtwork product={product} size="small"/><strong>{product.name}</strong></div></td><td className="muted-cell">{product.sku}</td><td>{product.category}</td><td><span className={product.stock<=10?'stock-low':'stock-ok'}>{product.stock} in stock</span></td><td className="table-price">{rupees(product.priceMinor)}</td></tr>)}</tbody></table></div></div></div>}

      {screen === 'inventory' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">INVENTORY</p><h1>Stock at a glance</h1><p className="page-subtitle">Keep your shelves ready and your store moving.</p></div><button className="secondary-button" onClick={()=>setNotice('Stock adjustments are planned for PR-A and require a logged, authorized transaction.')}><SlidersHorizontal size={18}/> Adjust inventory</button></div><div className="metric-grid three"><Tile title="Total units" value={String(products.reduce((sum,p)=>sum+p.stock,0))} change="Sample records" icon={Boxes}/><Tile title="Low stock items" value={String(products.filter((p)=>p.stock<=10).length)} change="Sample threshold" icon={ArrowDownLeft}/><Tile title="Product variants" value={String(products.length)} change="Sample catalog" icon={Package}/></div><div className="panel catalog-panel"><div className="panel-header"><h2>Inventory by product</h2><span className="count-label">Main Store · Demo</span></div><div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>On hand</th><th>Availability</th></tr></thead><tbody>{products.map((product)=><tr key={product.id}><td><div className="table-product"><ProductArtwork product={product} size="small"/><strong>{product.name}</strong></div></td><td className="muted-cell">{product.sku}</td><td>{product.stock}</td><td><span className={product.stock<=10?'stock-low':'stock-ok'}>{product.stock<=10?'Low stock':'In stock'}</span></td></tr>)}</tbody></table></div></div></div>}
      {screen === 'orders' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">SALES</p><h1>Sales & orders</h1><p className="page-subtitle">Every sale, return, and receipt in one place.</p></div><button className="primary-button" onClick={()=>navigate('register')}><Plus size={18}/> New sale</button></div><section className="panel table-panel"><div className="panel-header"><div><h2>Transaction history</h2><p>Demo records · no real orders yet</p></div></div><OrdersTable/></section></div>}
      {screen === 'customers' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">RELATIONSHIPS</p><h1>Customers</h1><p className="page-subtitle">Build lasting relationships with the people who shop with you.</p></div></div><section className="panel placeholder-panel"><EmptyState title="Customer workspace is coming">PR-A will create tenant-isolated customer records, while PR-B will build searching, profiles, purchase history and the editor.</EmptyState></section></div>}
      {screen === 'reports' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">INSIGHTS</p><h1>Analytics</h1><p className="page-subtitle">Understand the numbers behind your business.</p></div></div><section className="panel placeholder-panel"><EmptyState title="Real reports are in development">The overview charts are mock data. Real metrics will derive from committed order and inventory events, not browser-generated values.</EmptyState></section></div>}
      {screen === 'integrations' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">CONNECT YOUR BUSINESS</p><h1>Integrations</h1><p className="page-subtitle">Connect sales channels and keep operations in sync.</p></div></div><div className="integration-card"><div className="woocommerce-icon">W</div><div><h2>WooCommerce</h2><p>Connect your online store. Sync catalog, stock and orders with field ownership and event reconciliation.</p><span className="integrations-tag">Planned · PR-A</span></div><button className="secondary-button" onClick={()=>setNotice('WooCommerce connection is not enabled in this preview.')}><PlugZap size={17}/> Connect</button></div></div>}
      {screen === 'settings' && <div className="page-content"><div className="heading-row"><div><p className="eyebrow">WORKSPACE SETTINGS</p><h1>Preferences</h1><p className="page-subtitle">Personalize your retail workspace.</p></div></div><section className="panel settings-panel"><h2>Appearance</h2><p>Choose the interface theme that works best for your store.</p><div className="theme-options"><button className={!dark?'chosen':''} onClick={()=>setDark(false)}><Sun size={18}/> Light <span>{!dark&&<Check size={17}/>}</span></button><button className={dark?'chosen':''} onClick={()=>setDark(true)}><Moon size={18}/> Dark <span>{dark&&<Check size={17}/>}</span></button></div><hr/><h2>Commerce settings</h2><p>Store information, taxes, staff roles and receipt settings will be enabled after verified merchant authentication is available.</p></section></div>}
    </main>
    {paymentOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setPaymentOpen(false);}}><div className="payment-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title"><div className="payment-header"><div><p className="eyebrow">DEMO CHECKOUT</p><h2 id="payment-title">Take payment</h2></div><button className="icon-button" onClick={()=>setPaymentOpen(false)} aria-label="Close checkout"><X size={21}/></button></div><div className="payment-amount"><span>Amount due</span><strong>{rupees(totals.totalMinor)}</strong><small>{itemCount} items · no taxes in sample catalog</small></div><h3>Select payment method</h3><div className="payment-methods">{([{method:'cash',label:'Cash',icon:Wallet},{method:'card',label:'Card',icon:CreditCard},{method:'upi',label:'UPI',icon:Command}] as const).map(({method,label,icon:Icon})=><button className={payMethod===method?'selected':''} key={method} onClick={()=>setPayMethod(method)}><Icon size={22}/>{label}</button>)}</div><div className="payment-notice"><CircleHelp size={18}/><span>This only demonstrates the interface. Clicking below does not charge a customer or create a real sale.</span></div><button className="checkout-button" onClick={completeDemo}><Check size={19}/> Complete demo checkout</button></div></div>}
    {showHelp && <div className="modal-backdrop" onMouseDown={(event)=>{if(event.target===event.currentTarget)setShowHelp(false);}}><div className="payment-modal" role="dialog" aria-modal="true" aria-label="About Storefront"><div className="payment-header"><h2>Storefront preview</h2><button className="icon-button" aria-label="Close help" onClick={()=>setShowHelp(false)}><X size={20}/></button></div><p className="page-subtitle">This bootstrap application demonstrates the UI and shared domain foundations. Real commerce, tenant access, payments and WooCommerce sync will be developed in PR-A and PR-B.</p><button className="primary-button" onClick={()=>setShowHelp(false)}>Got it <ArrowRight size={17}/></button></div></div>}
  </div>;
}
function OrdersTable(){
  return <div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Time</th><th>Status</th><th>Payment</th><th>Amount</th></tr></thead><tbody>{demoOrders.map((order)=><tr key={order.id}><td className="order-id">{order.id}</td><td>{order.customer}</td><td className="muted-cell">{order.time}</td><td><span className="stock-ok"><Check size={12}/> {order.status}</span></td><td>{order.method}</td><td className="table-price">{rupees(order.totalMinor)}</td></tr>)}</tbody></table></div>;
}
