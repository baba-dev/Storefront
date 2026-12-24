/**
 * Showcase outlet seed generator. Pure, deterministic, dependency-free JavaScript so the exact same file
 * runs under Node (local rehearsal) and inside the Cloudflare API tool (production apply).
 *
 *   buildOutlet(key, nowEpochSeconds) -> { orgId, statements: string[], stats }
 *
 * Rows are written the way apps/api/src/sales.ts, purchasing.ts and inventory-intelligence.ts write them and in an
 * order that satisfies the D1 guard triggers (stock before batches/serials, batches/serials before the stock
 * outflow, sessions open while orders are inserted, etc.). Keys: toys, grocery, mall, pharmacy, electronics.
 */

// ---------------------------------------------------------------- utilities
const H = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const lit = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(Math.round(v)) : "'" + String(v).replace(/'/g, "''") + "'";
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0');
const ean13 = (body12) => { let s = 0; for (let i = 0; i < 12; i++) s += Number(body12[i]) * (i % 2 ? 3 : 1); return body12 + String((10 - (s % 10)) % 10); };
const luhn = (body14) => { let s = 0; for (let i = 0; i < 14; i++) { let d = Number(body14[14 - 1 - i]); if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } s += d; } return body14 + String((10 - (s % 10)) % 10); };
const IST = 19800, DAY = 86400;
const fyOf = (ts) => { const d = new Date((ts + IST) * 1000); const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1; const a = m >= 4 ? y : y - 1; return 'FY' + String(a % 100).padStart(2, '0') + String((a + 1) % 100).padStart(2, '0'); };
const orgIdFor = (n) => `d3a10000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Ananya', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Meera', 'Sanjay', 'Neha', 'Arjun', 'Pooja', 'Rahul', 'Sneha', 'Karthik', 'Divya', 'Manish', 'Lakshmi', 'Imran', 'Farah', 'Gurpreet', 'Harleen', 'Suresh', 'Anjali', 'Nikhil', 'Priya', 'Varun', 'Tanvi', 'Rajesh', 'Shreya', 'Mohan'];
const LAST = ['Sharma', 'Iyer', 'Reddy', 'Nair', 'Patel', 'Mehta', 'Gupta', 'Khan', 'Singh', 'Rao', 'Das', 'Menon', 'Joshi', 'Kulkarni', 'Bose', 'Verma', 'Pillai', 'Shetty', 'Kapoor', 'Chopra'];
const REFUND_REASONS = ['Wrong size', 'Customer changed mind', 'Duplicate purchase', 'Damaged on opening', 'Gift not required'];
const PAYOUT_REASONS = ['Courier charges', 'Cleaning supplies', 'Tea and refreshments', 'Staff conveyance'];

// ---------------------------------------------------------------- outlet definitions
// variant tuple: [name, priceRupees, opts]; opts: cost (rupees), w (weighted per kg: price is per kg), b (batch tracked),
// s ([kind, warrantyMonths]) serial tracked, bundle ([[sku-name-prefix, qty]...]), svc (service, no stock), gst (bps override)
const SPECS = {
  toys: {
    n: 1, name: 'Tinker Town Toys', pfx: 'TNK', header: 'TINKER TOWN TOYS\nPlay • Learn • Grow', footer: 'Exchange within 7 days with bill. Thank you!', hours: [10, 21], perReg: 3, basket: 2.2, pay: [0.3, 0.55, 0.15], taxMode: 'exclusive', margin: 0.58, discP: 0.05, split: 0, retP: 0.05,
    stores: [{ name: 'Tinker Town · Indiranagar', code: 'TNK1', address: '100 Feet Road, Indiranagar, Bengaluru', regs: 2 }],
    staff: [['Rekha Nambiar', 'owner'], ['Suhas Gowda', 'manager'], ['Divya Hegde', 'cashier'], ['Imran Pasha', 'cashier'], ['Latha Murthy', 'inventory']],
    cats: ['Building & Blocks', 'Dolls & Plush', 'Vehicles & RC', 'Games & Puzzles', 'Arts & Crafts', 'Outdoor & Sports', 'Baby & Toddler', 'Gift Sets'],
    suppliers: ['FunWorks Distribution', 'Little Hands Imports', 'PlayMakers India', 'Sunrise Toy Traders'],
    products: [
      ['Click Bricks Box', 0, 'BrickCo', 1200, [['500 pcs', 1499], ['1000 pcs', 2699], ['2000 pcs', 4999]]],
      ['Magnetic Tiles Set', 0, 'MagnaPlay', 1200, [['32 pcs', 1899], ['64 pcs', 3399]]],
      ['Wooden Train Set', 0, 'WoodNest', 1200, [['Classic 40 pcs', 1999], ['Deluxe 80 pcs', 3599]]],
      ['Plush Teddy Bear', 1, 'Cuddlers', 1200, [['30 cm', 599], ['60 cm', 1299], ['100 cm', 2499]]],
      ['Fashion Doll', 1, 'Starlet', 1200, [['Day Out', 799], ['Party Edition', 1099]]],
      ['Dollhouse Kit', 1, 'Starlet', 1200, [['2-storey', 3299]]],
      ['Remote Control Car', 2, 'Zoomies', 1800, [['Red', 1799], ['Blue', 1799], ['Off-road', 2999]]],
      ['Die-cast Car Pack', 2, 'Zoomies', 1200, [['5 cars', 599], ['10 cars', 1099]]],
      ['Toy Drone', 2, 'SkyKid', 1800, [['Mini', 1999], ['Camera', 4499]]],
      ['Jigsaw Puzzle', 3, 'PuzzlePal', 1200, [['100 pcs', 299], ['500 pcs', 699], ['1000 pcs', 1199]]],
      ['Family Board Game', 3, 'GameNight', 1200, [['Classic', 899], ['Strategy', 1499]]],
      ['Chess Set Wooden', 3, 'WoodNest', 1200, [['Standard', 1299]]],
      ['Watercolour Paint Set', 4, 'ArtBox', 1200, [['12 shades', 249], ['24 shades', 449]]],
      ['Clay Dough Pack', 4, 'ArtBox', 1200, [['6 tubs', 199], ['12 tubs', 349]]],
      ['Colouring Book', 4, 'ArtBox', 1200, [['Animals', 129], ['Vehicles', 129]]],
      ['Kids Cricket Set', 5, 'SportyKid', 1200, [['Size 3', 799], ['Size 5', 1199]]],
      ['Skipping Rope', 5, 'SportyKid', 1200, [['Standard', 149]]],
      ['Bubble Machine', 5, 'SportyKid', 1800, [['Standard', 599]]],
      ['Stacking Rings', 6, 'TinyTots', 1200, [['Rainbow', 349]]],
      ['Baby Rattle Set', 6, 'TinyTots', 1200, [['4 pcs', 299]]],
      ['Activity Cube', 6, 'TinyTots', 1200, [['Wooden', 1499]]],
      ['Birthday Gift Wrap', 7, 'Tinker Town', 1800, [['Standard', 49, { svc: 1, cost: 8 }]]],
      ['Starter Builder Gift Pack', 7, 'Tinker Town', 1200, [['Bricks + Puzzle', 1999, { bundle: [['Click Bricks Box 500 pcs', 1], ['Jigsaw Puzzle 100 pcs', 1]] }], ['Plush + Rattle', 799, { bundle: [['Plush Teddy Bear 30 cm', 1], ['Baby Rattle Set 4 pcs', 1]] }]]],
    ],
  },
  grocery: {
    n: 2, name: 'Green Basket Grocers', pfx: 'GBG', header: 'GREEN BASKET GROCERS\nFresh • Local • Daily', footer: 'Prices include GST. Thank you for shopping with us!', hours: [7, 22], perReg: 5, basket: 3.3, pay: [0.35, 0.5, 0.15], taxMode: 'inclusive', margin: 0.8, discP: 0.02, split: 0, retP: 0.015,
    stores: [{ name: 'Green Basket · HSR Layout', code: 'GBG1', address: '27th Main, HSR Layout, Bengaluru', regs: 2 }],
    staff: [['Mahesh Rao', 'owner'], ['Anita Shenoy', 'manager'], ['Ravi Kumar', 'cashier'], ['Salma Banu', 'cashier'], ['Dinesh Patil', 'inventory']],
    cats: ['Fresh Produce', 'Dairy & Eggs', 'Bakery', 'Staples & Grains', 'Snacks', 'Beverages', 'Household'],
    suppliers: ['Kolar Farms Collective', 'Nandini Dairy Depot', 'Metro Staples Wholesale', 'CleanHome Distributors'],
    products: [
      ['Tomato', 0, 'Local', 0, [['per kg', 48, { w: 1, cost: 31, plu: '4011' }]]],
      ['Onion', 0, 'Local', 0, [['per kg', 42, { w: 1, cost: 28, plu: '4012' }]]],
      ['Potato', 0, 'Local', 0, [['per kg', 38, { w: 1, cost: 25, plu: '4013' }]]],
      ['Banana Robusta', 0, 'Local', 0, [['per kg', 56, { w: 1, cost: 38, plu: '4014' }]]],
      ['Apple Shimla', 0, 'Orchard', 0, [['per kg', 190, { w: 1, cost: 138, plu: '4015' }]]],
      ['Fresh Spinach', 0, 'Local', 0, [['per kg', 60, { w: 1, cost: 40, plu: '4016' }]]],
      ['Full Cream Milk', 1, 'Dairy Fresh', 0, [['500 ml', 31, { b: 1 }], ['1 L', 62, { b: 1 }]]],
      ['Curd', 1, 'Dairy Fresh', 0, [['400 g', 38, { b: 1 }], ['1 kg', 85, { b: 1 }]]],
      ['Paneer', 1, 'Dairy Fresh', 500, [['200 g', 92, { b: 1 }]]],
      ['Farm Eggs', 1, 'Happy Hens', 0, [['6 pcs', 54, { b: 1 }], ['12 pcs', 104, { b: 1 }]]],
      ['Sandwich Bread', 2, 'Baker Street', 500, [['400 g', 45, { b: 1 }]]],
      ['Butter Croissant', 2, 'Baker Street', 1800, [['Single', 40, { b: 1 }]]],
      ['Basmati Rice', 3, 'Royal Grain', 500, [['1 kg', 105], ['5 kg', 495]]],
      ['Toor Dal', 3, 'Royal Grain', 500, [['1 kg', 168]]],
      ['Whole Wheat Atta', 3, 'Golden Mill', 0, [['5 kg', 245], ['10 kg', 470]]],
      ['Sunflower Oil', 3, 'Sunrise', 500, [['1 L', 148], ['5 L', 720]]],
      ['Sugar', 3, 'Royal Grain', 500, [['1 kg', 52]]],
      ['Iodised Salt', 3, 'Royal Grain', 0, [['1 kg', 28]]],
      ['Potato Chips', 4, 'Crunchy', 1200, [['50 g', 20], ['100 g', 40]]],
      ['Marie Biscuits', 4, 'Tea Time', 1800, [['250 g', 35]]],
      ['Instant Noodles', 4, 'Slurpy', 1200, [['4 pack', 56]]],
      ['Packaged Water', 5, 'AquaPure', 1800, [['1 L', 20], ['5 L', 70]]],
      ['Orange Juice', 5, 'FruitFizz', 1200, [['1 L', 110]]],
      ['Filter Coffee Powder', 5, 'South Roast', 500, [['200 g', 130]]],
      ['Dishwash Liquid', 6, 'CleanHome', 1800, [['500 ml', 99]]],
      ['Laundry Detergent', 6, 'CleanHome', 1800, [['1 kg', 185]]],
      ['Carry Bag', 6, 'Green Basket', 1800, [['Reusable', 12, { cost: 4 }]]],
    ],
  },
  mall: {
    n: 3, name: 'Orchid Square Mall', pfx: 'ORC', header: 'ORCHID SQUARE MALL\nShop • Dine • Enjoy', footer: 'Thank you for visiting Orchid Square. Keep this bill for returns.', hours: [10, 22], perReg: 3, basket: 2.4, pay: [0.2, 0.5, 0.3], taxMode: 'exclusive', margin: 0.55, discP: 0.06, split: 0.1, retP: 0.05,
    stores: [
      { name: 'Orchid · Fashion Floor', code: 'ORCF', address: 'Level 1, Orchid Square, Whitefield, Bengaluru', regs: 2, cats: [0, 1] },
      { name: 'Orchid · Food Court Kiosk', code: 'ORCK', address: 'Level 3 Food Court, Orchid Square, Whitefield, Bengaluru', regs: 1, cats: [2] },
      { name: 'Orchid · Gifts & Lifestyle', code: 'ORCG', address: 'Ground Floor, Orchid Square, Whitefield, Bengaluru', regs: 1, cats: [3, 4] },
    ],
    staff: [['Nandini Rajan', 'owner'], ['Prakash Jain', 'manager'], ['Zoya Sheikh', 'manager'], ['Arun Kumar', 'cashier'], ['Bhavna Desai', 'cashier'], ['Chetan Pai', 'cashier'], ['Dolly Fernandes', 'inventory']],
    cats: ['Menswear', 'Womenswear', 'Food & Drinks', 'Gifts & Decor', 'Beauty & Personal Care'],
    suppliers: ['UrbanThread Apparel', 'FreshBite Foods', 'Gifting Galleria', 'GlowUp Cosmetics'],
    products: [
      ['Cotton Crew T-Shirt', 0, 'Urbanite', 500, [['M', 599], ['L', 599], ['XL', 649]]],
      ['Slim Fit Jeans', 0, 'Urbanite', 1200, [['32', 1799], ['34', 1799], ['36', 1899]]],
      ['Formal Shirt', 0, 'Dapper', 1200, [['M', 1299], ['L', 1299]]],
      ['Hooded Sweatshirt', 0, 'Urbanite', 1200, [['M', 1599], ['L', 1599]]],
      ['Floral Kurti', 1, 'Aaranya', 500, [['S', 899], ['M', 899], ['L', 949]]],
      ['Cotton Saree', 1, 'Aaranya', 500, [['Maroon', 1999], ['Teal', 1999]]],
      ['Denim Jacket', 1, 'Aaranya', 1200, [['M', 2499], ['L', 2499]]],
      ['Cold Coffee', 2, 'Brew Bar', 500, [['Regular', 129], ['Large', 169]]],
      ['Veg Burger Combo', 2, 'Burger Barn', 500, [['Combo', 249]]],
      ['Chicken Wrap', 2, 'Wrap Studio', 500, [['Regular', 189]]],
      ['Loaded Fries', 2, 'Burger Barn', 500, [['Regular', 139]]],
      ['Chocolate Brownie', 2, 'Sweet Spot', 500, [['Single', 95]]],
      ['Scented Candle', 3, 'Lumen', 1800, [['Vanilla', 449], ['Sandalwood', 449]]],
      ['Ceramic Vase', 3, 'Clayworks', 1800, [['Small', 699], ['Large', 1299]]],
      ['Photo Frame', 3, 'Clayworks', 1800, [['5x7', 349], ['8x10', 549]]],
      ['Greeting Card', 3, 'CardCo', 1200, [['Birthday', 99], ['Anniversary', 99]]],
      ['Gift Hamper', 3, 'Gifting Galleria', 1800, [['Classic', 1499, { bundle: [['Scented Candle Vanilla', 1], ['Greeting Card Birthday', 1]] }]]],
      ['Face Serum', 4, 'GlowUp', 1800, [['30 ml', 799]]],
      ['Sunscreen SPF 50', 4, 'GlowUp', 1800, [['50 g', 449]]],
      ['Lip Balm', 4, 'GlowUp', 1800, [['Berry', 199], ['Mint', 199]]],
      ['Perfume', 4, 'Aura', 1800, [['50 ml', 1499], ['100 ml', 2499]]],
    ],
  },
  pharmacy: {
    n: 4, name: 'CareWell Pharmacy', pfx: 'CWP', header: 'CAREWELL PHARMACY\nYour health, our priority', footer: 'Schedule H drugs sold on valid prescription only. Prices are MRP inclusive of GST.', hours: [8, 22], perReg: 3, basket: 2.6, pay: [0.3, 0.55, 0.15], taxMode: 'inclusive', margin: 0.78, discP: 0.03, split: 0, retP: 0.012,
    stores: [{ name: 'CareWell · Jayanagar', code: 'CWP1', address: '4th Block, Jayanagar, Bengaluru', regs: 2 }],
    staff: [['Dr. Kavitha Rao', 'owner'], ['Sandeep Menon', 'manager'], ['Pallavi Nair', 'cashier'], ['Yusuf Ali', 'cashier'], ['Geeta Bhat', 'inventory']],
    cats: ['Pain & Fever', 'Cold & Allergy', 'Vitamins & Supplements', 'Digestive Care', 'Diabetes & BP', 'First Aid', 'Personal Care', 'Baby & Mother'],
    suppliers: ['MediSource Wholesale', 'Apollo Pharma Distributors', 'HealthFirst Traders', 'Wellness Supplies Co'],
    products: [
      ['Paracetamol 500 mg', 0, 'Febrex', 1200, [['Strip of 15', 24, { b: 1 }]]],
      ['Ibuprofen 400 mg', 0, 'Brufex', 1200, [['Strip of 10', 32, { b: 1 }]]],
      ['Diclofenac Gel', 0, 'Volini-like', 1200, [['30 g', 118, { b: 1 }]]],
      ['Cetirizine 10 mg', 1, 'Cetrizy', 1200, [['Strip of 10', 22, { b: 1 }]]],
      ['Cough Syrup', 1, 'Coughease', 1200, [['100 ml', 96, { b: 1 }]]],
      ['Nasal Decongestant Spray', 1, 'Nasofree', 1200, [['10 ml', 74, { b: 1 }]]],
      ['Vitamin C 500 mg', 2, 'VitaPlus', 1200, [['Bottle of 60', 245, { b: 1 }]]],
      ['Multivitamin', 2, 'VitaPlus', 1200, [['Bottle of 30', 320, { b: 1 }], ['Bottle of 60', 590, { b: 1 }]]],
      ['Calcium + D3', 2, 'BoneCare', 1200, [['Strip of 15', 135, { b: 1 }]]],
      ['Omega-3 Capsules', 2, 'HeartWell', 1200, [['Bottle of 60', 480, { b: 1 }]]],
      ['Antacid Syrup', 3, 'Gastrosoothe', 1200, [['200 ml', 108, { b: 1 }]]],
      ['ORS Sachets', 3, 'HydraPlus', 500, [['Pack of 4', 60, { b: 1 }]]],
      ['Probiotic Capsules', 3, 'GutBalance', 1200, [['Strip of 10', 190, { b: 1 }]]],
      ['Metformin 500 mg', 4, 'Glucofix', 500, [['Strip of 15', 38, { b: 1 }]]],
      ['Amlodipine 5 mg', 4, 'Amlocare', 500, [['Strip of 15', 42, { b: 1 }]]],
      ['Glucometer Strips', 4, 'AccuTrack', 1200, [['Box of 50', 820, { b: 1 }]]],
      ['Digital BP Monitor', 4, 'AccuTrack', 1800, [['Upper arm', 1899]]],
      ['Adhesive Bandages', 5, 'Medfix', 1200, [['Box of 20', 45]]],
      ['Antiseptic Liquid', 5, 'Dettol-like', 1200, [['250 ml', 112, { b: 1 }]]],
      ['Cotton Roll', 5, 'Medfix', 500, [['100 g', 40]]],
      ['Digital Thermometer', 5, 'AccuTrack', 1800, [['Standard', 199]]],
      ['Hand Sanitizer', 6, 'PureHands', 1800, [['100 ml', 55], ['500 ml', 215]]],
      ['Face Masks', 6, 'PureHands', 1200, [['Pack of 10', 80]]],
      ['Baby Diaper Pants', 7, 'SoftNest', 1200, [['M (28)', 549], ['L (24)', 549]]],
      ['Infant Gripe Water', 7, 'TinyTummy', 1200, [['150 ml', 72, { b: 1 }]]],
    ],
  },
  electronics: {
    n: 5, name: 'Circuit City Electronics', pfx: 'CCE', header: 'CIRCUIT CITY ELECTRONICS\nAuthorised service • Warranty on every device', footer: 'Warranty valid from date of purchase with this invoice. Keep your serial/IMEI safe.', hours: [10, 21], perReg: 2, basket: 1.7, pay: [0.15, 0.5, 0.35], taxMode: 'exclusive', margin: 0.86, discP: 0.07, split: 0.08, retP: 0.03,
    stores: [{ name: 'Circuit City · Koramangala', code: 'CCE1', address: '80 Feet Road, Koramangala, Bengaluru', regs: 2 }],
    staff: [['Faisal Ahmed', 'owner'], ['Megha Kulkarni', 'manager'], ['Tarun Bhat', 'cashier'], ['Harini Sundar', 'cashier'], ['Omkar Joshi', 'inventory']],
    cats: ['Smartphones', 'Laptops & Tablets', 'Audio', 'Wearables', 'Accessories', 'Home Electronics'],
    suppliers: ['Prime Mobile Distribution', 'TechBridge Wholesale', 'SoundWave Imports', 'Gadget Hub Traders'],
    products: [
      ['Nova X1 Smartphone', 0, 'Nova', 1800, [['128 GB Midnight', 18999, { s: ['imei', 12] }], ['256 GB Silver', 22999, { s: ['imei', 12] }]]],
      ['Nova X1 Pro Smartphone', 0, 'Nova', 1800, [['256 GB Graphite', 31999, { s: ['imei', 12] }]]],
      ['Pixelia 7 Smartphone', 0, 'Pixelia', 1800, [['128 GB Green', 24999, { s: ['imei', 12] }]]],
      ['Lumina A5 Smartphone', 0, 'Lumina', 1800, [['64 GB Black', 10999, { s: ['imei', 12] }]]],
      ['Aero 14 Laptop', 1, 'Aero', 1800, [['i5 / 8 GB / 512 GB', 52999, { s: ['serial', 24] }], ['i7 / 16 GB / 1 TB', 76999, { s: ['serial', 24] }]]],
      ['Slate 10 Tablet', 1, 'Slate', 1800, [['4 GB / 64 GB', 14999, { s: ['serial', 12] }]]],
      ['Wireless Earbuds', 2, 'SoundWave', 1800, [['Black', 1999, { s: ['serial', 12] }], ['White', 1999, { s: ['serial', 12] }]]],
      ['Over-ear Headphones', 2, 'SoundWave', 1800, [['Noise Cancelling', 5999, { s: ['serial', 12] }]]],
      ['Bluetooth Speaker', 2, 'SoundWave', 1800, [['Portable 20 W', 2999, { s: ['serial', 12] }]]],
      ['Smartwatch Fit 2', 3, 'FitTrack', 1800, [['Black', 3499, { s: ['serial', 12] }], ['Rose', 3499, { s: ['serial', 12] }]]],
      ['Fitness Band', 3, 'FitTrack', 1800, [['Standard', 1599, { s: ['serial', 12] }]]],
      ['Fast Charger 33 W', 4, 'VoltX', 1800, [['USB-C', 899]]],
      ['USB-C Cable 1 m', 4, 'VoltX', 1800, [['Braided', 299]]],
      ['Power Bank 20000 mAh', 4, 'VoltX', 1800, [['Black', 1799, { s: ['serial', 6] }]]],
      ['Phone Case', 4, 'ShieldIt', 1800, [['Nova X1 Clear', 399], ['Pixelia 7 Armor', 499]]],
      ['Tempered Glass', 4, 'ShieldIt', 1800, [['Universal', 199]]],
      ['Wireless Mouse', 4, 'ClickPro', 1800, [['Silent', 699]]],
      ['Smart LED Bulb', 5, 'Glow', 1800, [['9 W Wi-Fi', 549]]],
      ['Home Wi-Fi Router', 5, 'NetLink', 1800, [['Dual band', 2199, { s: ['serial', 24] }]]],
      ['Extended Warranty', 4, 'Circuit City', 1800, [['1 year add-on', 1499, { svc: 1, cost: 600 }]]],
      ['Phone Starter Bundle', 4, 'Circuit City', 1800, [['Nova X1 + Case + Glass', 19699, { bundle: [['Phone Case Nova X1 Clear', 1], ['Tempered Glass Universal', 1]], noHeadline: 1 }]]],
    ],
  },
};
export const OUTLET_KEYS = Object.keys(SPECS);
export const ORG_IDS = Object.fromEntries(OUTLET_KEYS.map((k) => [k, orgIdFor(SPECS[k].n)]));

// ---------------------------------------------------------------- generator
export function buildOutlet(key, now) {
  const S = SPECS[key]; if (!S) throw new Error('Unknown outlet ' + key);
  const rnd = rng(H('seed:' + key)); const R = () => rnd();
  const pick = (a) => a[Math.floor(R() * a.length)];
  const int = (a, b) => a + Math.floor(R() * (b - a + 1));
  let un = 0; const uuid = () => { un++; const a = H(key + ':' + un + ':a'), b = H(key + ':' + un + ':b'), c = H(key + ':' + un + ':c'), d = H(key + ':' + un + ':d'); const h = hex8(a) + hex8(b) + hex8(c) + hex8(d); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`; };
  const out = []; const tableRows = {};
  const ins = (t, o) => { const k = Object.keys(o); out.push(`INSERT INTO ${t}(${k.join(',')}) VALUES(${k.map((c) => lit(o[c])).join(',')})`); tableRows[t] = (tableRows[t] || 0) + 1; };
  const run = (sql) => out.push(sql);
  const orgId = orgIdFor(S.n); const today0 = Math.floor((now + IST) / DAY) * DAY - IST; // today's IST midnight (UTC epoch)
  const startDay = 30, setupTs = today0 - (startDay + 6) * DAY + 10 * 3600;

  // ---- org, plan, staff
  ins('organizations', { id: orgId, name: S.name, currency: 'INR', created_at: setupTs - 40 * DAY, default_tax_rate_bps: 1800, tax_inclusive: S.taxMode === 'inclusive' ? 1 : 0, cash_rounding_minor: 0, receipt_header: S.header, receipt_footer: S.footer, tax_id: null, fiscal_year_start_month: 4 });
  ins('plan_entitlements', { organization_id: orgId, plan: 'business', max_stores: 20, max_registers: 40, max_products: 5000, created_at: setupTs - 40 * DAY });
  const slug = S.pfx.toLowerCase();
  const users = S.staff.map(([name, role], i) => ({ id: uuid(), name, role, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@${slug}.demo-staff.invalid` }));
  for (const u of users) ins('users', { id: u.id, email: u.email, password_hash: null, created_at: setupTs - 39 * DAY, email_verified_at: setupTs - 39 * DAY });
  for (const u of users) ins('memberships', { organization_id: orgId, user_id: u.id, role: u.role, status: 'active', pin_hash: null });
  const owner = users.find((u) => u.role === 'owner'), managers = users.filter((u) => u.role === 'manager'), cashiers = users.filter((u) => u.role === 'cashier'), inv = users.find((u) => u.role === 'inventory');

  // ---- stores, registers
  const stores = S.stores.map((s, si) => ({ ...s, id: uuid(), idx: si, nregs: s.regs, regs: [], seq: 0 }));
  for (const st of stores) {
    ins('stores', { id: st.id, organization_id: orgId, name: st.name, timezone: 'Asia/Kolkata', created_at: setupTs - 38 * DAY, address: st.address, code: st.code, active: 1 });
    st.manager = managers[st.idx % managers.length];
    for (let r = 1; r <= st.nregs; r++) { const reg = { id: uuid(), name: 'Counter ' + r }; st.regs.push(reg); }
  }
  for (const st of stores) { const rr = st.regs; st.regs = []; for (const reg of rr) { ins('registers', { id: reg.id, organization_id: orgId, store_id: st.id, name: reg.name, active: 1 }); st.regs.push(reg); } }
  for (const u of users) for (const st of stores) if (u.role === 'owner' || u.role === 'inventory' || (u.role === 'manager' && st.manager === u) || u.role === 'cashier') ins('membership_stores', { organization_id: orgId, user_id: u.id, store_id: st.id });
  stores.forEach((st) => { st.cashiers = stores.length === 1 ? cashiers : cashiers.filter((_, i) => i % stores.length === st.idx); if (!st.cashiers.length) st.cashiers = cashiers; });

  // ---- categories, suppliers
  const cats = S.cats.map((name) => ({ id: uuid(), name })); cats.forEach((c) => ins('categories', { id: c.id, organization_id: orgId, name: c.name }));
  const suppliers = S.suppliers.map((name, i) => ({ id: uuid(), name })); suppliers.forEach((s, i) => ins('suppliers', { id: s.id, organization_id: orgId, name: s.name, email: `orders@${s.name.toLowerCase().replace(/[^a-z]+/g, '')}.demo-supplier.invalid`, phone: '+91 80 4000 ' + String(1000 + i * 37), created_at: setupTs - 37 * DAY }));

  // ---- customers
  const customers = []; const nCust = key === 'mall' ? 36 : 28;
  for (let i = 0; i < nCust; i++) { const nm = FIRST[(i * 7 + S.n * 3) % FIRST.length] + ' ' + LAST[(i * 5 + S.n) % LAST.length]; customers.push({ id: uuid(), name: nm }); ins('customers', { id: customers[i].id, organization_id: orgId, name: nm, email: R() < 0.6 ? `${nm.toLowerCase().replace(/\s+/g, '.')}${i}@example.test` : null, phone: '+91 90000 ' + String(10000 + S.n * 1000 + i * 13), notes: R() < 0.15 ? pick(['Prefers WhatsApp receipts', 'Regular customer', 'Birthday in December', 'Corporate buyer']) : null, created_at: setupTs - int(1, 30) * DAY, tax_id: null }); }

  // ---- products & variants
  const variants = []; let barcodeSeq = 100000 + S.n * 7919; let skuSeq = 0; const byName = new Map();
  for (const p of S.products) {
    const [pname, ci, brand, gst, vs] = p; const product = { id: uuid(), name: pname };
    ins('products', { id: product.id, organization_id: orgId, category_id: cats[ci].id, name: pname, status: 'active', created_at: setupTs - 30 * DAY, image_asset_id: null, description: null, brand });
    for (const v of vs) {
      const [vname, rupees, o = {}] = v; skuSeq++;
      const price = rupees * 100; const cost = Math.round((o.cost !== undefined ? o.cost * 100 : price * S.margin * (S.taxMode === 'inclusive' ? 1 : 1)));
      const isBundle = !!o.bundle, track = o.svc || isBundle ? 0 : 1;
      const bc = ean13('890' + String(barcodeSeq++).padStart(9, '0'));
      const variant = { id: uuid(), product, productName: pname, name: vname, full: `${pname} ${vname}`, price, cost, gst: o.gst !== undefined ? o.gst : gst, cat: ci, track, bundle: o.bundle || null, w: !!o.w, b: !!o.b, s: o.s || null, svc: !!o.svc, plu: o.plu || null };
      variant.sku = `${S.pfx}-${String(skuSeq).padStart(4, '0')}`; variants.push(variant); byName.set(variant.full, variant);
      ins('variants', { id: variant.id, organization_id: orgId, product_id: product.id, sku: variant.sku, barcode: bc, name: vname, price_minor: price, cost_minor: cost, currency: 'INR', track_stock: track, tax_rate_bps: variant.gst, tax_mode: S.taxMode, unit: o.w ? 'kg' : 'pcs', tax_code: null, catalog_version: 0, tracking_mode: o.s ? 'serial' : 'none', batch_tracking: o.b ? 1 : 0, measurement_mode: o.w ? 'weighted' : 'unit', quantity_scale: o.w ? 1000 : 1, price_basis_quantity: o.w ? 1000 : 1, quantity_step: o.w ? 50 : 1, scale_plu: o.plu || null, is_bundle: isBundle ? 1 : 0 });
    }
  }
  for (const v of variants) if (v.bundle) { v.comps = v.bundle.map(([nm, q]) => ({ v: byName.get(nm), q })); for (const c of v.comps) { if (!c.v) throw new Error('Bundle component not found: ' + v.full); ins('bundle_components', { organization_id: orgId, bundle_variant_id: v.id, component_variant_id: c.v.id, quantity: c.q, created_at: setupTs - 29 * DAY }); } }

  // ---- popularity & per-store assortment
  variants.forEach((v, i) => { v.pop = 1 / Math.pow(1 + ((i * 7 + S.n * 3) % variants.length), 0.75); if (v.s && key === 'electronics') v.pop *= 0.45; if (v.w) v.pop *= 1.6; if (v.svc) v.pop *= 0.4; });
  for (const st of stores) { st.items = variants.filter((v) => !st.cats || st.cats.includes(v.cat) || (v.comps && v.comps.every((c) => st.cats.includes(c.v.cat)))); st.totalPop = st.items.reduce((a, v) => a + v.pop, 0); }
  const ordersPerStoreEst = (st) => st.regs.length * S.perReg * 30 * 1.1;

  // ---- stock model
  const sk = (st, v) => st.id + '|' + v.id; const stock = new Map(), batches = new Map(), serials = new Map();
  const bal = (st, v) => { const k = sk(st, v); if (!stock.has(k)) stock.set(k, { q: 0, total: 0 }); return stock.get(k); };
  const outCost = (b, qty) => { if (b.q <= 0 || b.total <= 0) return 0; if (qty >= b.q) return b.total; const base = Math.floor(b.total / b.q) * qty; const rem = b.total % b.q; return base + Math.floor((rem * qty * 2 + b.q) / (2 * b.q)); };
  const move = (st, v, delta, reason, ref, ts, unitCost, costDelta) => { ins('stock_movements', { id: uuid(), organization_id: orgId, store_id: st.id, variant_id: v.id, delta, reason, reference_id: ref, created_at: ts, unit_cost_minor: unitCost, cost_delta_minor: costDelta }); };
  const applyIn = (st, v, qty, costTotal, reason, ref, ts) => { const b = bal(st, v); move(st, v, qty, reason, ref, ts, qty ? Math.round(costTotal / qty) : 0, costTotal); b.q += qty; b.total = Math.max(0, b.total + costTotal); };
  const applyOut = (st, v, qty, reason, ref, ts) => { const b = bal(st, v); const c = outCost(b, qty); move(st, v, -qty, reason, ref, ts, qty ? Math.round(c / qty) : 0, -c); b.q = Math.max(0, b.q - qty); b.total = b.q <= 0 ? 0 : Math.max(0, b.total - c); return c; };
  const lowSkip = (v) => (variants.indexOf(v) % 11) === 0;

  // ---- purchase flow (PO -> receipt -> stock -> batches/serials)
  let imeiSeq = 3560000000000 + S.n * 111111111, serialSeq = 100000 + S.n * 5000;
  const receive = (st, lines, supplier, poCreated, rcvTs, status, partialFactor) => {
    const poId = uuid(); ins('purchase_orders', { id: poId, organization_id: orgId, store_id: st.id, supplier_id: supplier.id, status: 'ordered', created_by: st.manager.id, created_at: poCreated, updated_at: poCreated, shipping_cost_minor: 0, other_cost_minor: 0, landed_allocation: 'by_value' });
    const items = lines.map((l) => ({ id: uuid(), ...l })); items.forEach((it) => ins('purchase_order_items', { id: it.id, purchase_order_id: poId, variant_id: it.v.id, quantity: it.qty, received_quantity: 0, unit_cost_minor: it.unitCost }));
    if (status === 'ordered') return;
    const rid = uuid(); ins('purchase_receipts', { id: rid, organization_id: orgId, purchase_order_id: poId, actor_id: inv.id, idempotency_key: 'seed-' + rid, request_hash: 'seed', created_at: rcvTs });
    for (const it of items) {
      const q = status === 'partial' ? Math.max(1, Math.floor(it.qty * partialFactor)) : it.qty; const costTotal = Math.round(q * it.unitCost / (it.v.w ? 1000 : 1)); const rii = uuid();
      ins('purchase_receipt_items', { id: rii, receipt_id: rid, purchase_order_item_id: it.id, quantity: q, unit_cost_minor: it.unitCost, total_cost_minor: costTotal });
      applyIn(st, it.v, q, costTotal, 'purchase_receipt', rii, rcvTs);
      if (it.v.b) { const k = sk(st, it.v); if (!batches.has(k)) batches.set(k, []); const arr = batches.get(k); const num = (S.pfx === 'CWP' ? 'MB' : 'LOT') + String(2600 + arr.length * 37 + (variants.indexOf(it.v) % 90)); const exp = it.expiry; const status2 = exp !== null && exp <= now ? 'quarantined' : 'active'; const bt = { id: uuid(), num, exp, qty: q, status: status2 }; arr.push(bt); ins('inventory_batches', { id: bt.id, organization_id: orgId, store_id: st.id, variant_id: it.v.id, batch_number: num, batch_key: num, expiry_at: exp, quantity: q, status: status2, note: status2 === 'quarantined' ? 'Expired - held for supplier return' : null, received_at: rcvTs, created_by: inv.id, updated_at: rcvTs }); }
      if (it.v.s) { const k = sk(st, it.v); if (!serials.has(k)) serials.set(k, []); const arr = serials.get(k); for (let n = 0; n < q; n++) { const ident = it.v.s[0] === 'imei' ? luhn(String(imeiSeq++).padStart(14, '0')) : `${S.pfx}${String(serialSeq++).padStart(7, '0')}`; const se = { id: uuid(), ident, months: it.v.s[1], status: 'in_stock' }; arr.push(se); ins('serial_items', { id: se.id, organization_id: orgId, store_id: st.id, variant_id: it.v.id, kind: it.v.s[0], identifier: ident, identifier_key: ident, status: 'in_stock', warranty_months: it.v.s[1], note: null, received_at: rcvTs, created_by: inv.id, updated_at: rcvTs }); } }
    }
    run(`UPDATE purchase_orders SET status=${lit(status === 'partial' ? 'partial' : 'received')},updated_at=${rcvTs} WHERE id=${lit(poId)}`);
  };
  const expiryFor = (v, kind) => { if (!v.b) return null; const days = S.pfx === 'GBG' ? (v.productName.match(/Milk|Curd|Paneer|Eggs|Bread|Croissant/) ? int(6, 14) : int(30, 80)) : int(120, 700); return now + days * DAY; };
  const stockSupplier = (v) => suppliers[v.cat % suppliers.length];
  const initialQty = (st, v) => { const share = v.pop / st.totalPop; const sold = share * ordersPerStoreEst(st) * S.basket * 1.4; let q = Math.ceil(sold * 1.5) + 6; if (lowSkip(v)) q = Math.max(2, Math.floor(sold * 0.45)); if (v.w) q = Math.max(10, Math.ceil(q * 0.8)) * 1000; if (v.s) q = Math.max(3, Math.min(q, 14)); return q; };
  const lineFor = (st, v, q, expiryDays) => ({ v, qty: q, unitCost: v.cost, expiry: expiryFor(v) });
  for (const st of stores) {
    const bySup = new Map(); for (const v of st.items) { if (!v.track) continue; if (v.bundle) continue; const sup = stockSupplier(v); if (!bySup.has(sup)) bySup.set(sup, []); bySup.get(sup).push(v); }
    let k = 0; for (const [sup, vs] of bySup) { k++; const lines = vs.map((v) => lineFor(st, v, initialQty(st, v))); if (key === 'pharmacy' && k === 1) { const hot = lines[Math.min(1, lines.length - 1)]; hot.expiry = now + 18 * DAY; } receive(st, lines, sup, setupTs + k * 3600, setupTs + DAY + k * 3600, 'received'); }
    if (key === 'pharmacy') { const v = st.items.find((x) => x.b && x.productName === 'Antacid Syrup'); if (v) { const b = batches.get(sk(st, v)); if (b) { const cur = b[0]; /* add an already-expired quarantined lot */ } } }
  }
  // quarantined expired lot (pharmacy): extra receipt of expired stock held back
  if (key === 'pharmacy') { const st = stores[0]; const v = st.items.find((x) => x.productName === 'Cough Syrup'); if (v) receive(st, [{ v, qty: 6, unitCost: v.cost, expiry: now - 15 * DAY }], suppliers[1], setupTs + 5 * 3600, setupTs + DAY + 5 * 3600, 'received'); }
  // reorder policies (about one in six)
  for (const st of stores) st.items.filter((v) => v.track && !v.bundle && variants.indexOf(v) % 6 === 0).forEach((v) => ins('inventory_reorder_policies', { organization_id: orgId, store_id: st.id, variant_id: v.id, reorder_point: v.w ? 8000 : 6, target_stock: v.w ? 40000 : 24, lead_time_days: int(2, 7), safety_stock: v.w ? 2000 : 2, preferred_supplier_id: stockSupplier(v).id, enabled: 1, updated_by: st.manager.id, updated_at: setupTs + 2 * DAY }));

  // ---- sales simulation
  const rate = (bps, amount, inclusive) => inclusive ? Math.floor((amount * bps + Math.floor((10000 + bps) / 2)) / (10000 + bps)) : Math.floor((amount * bps + 5000) / 10000);
  const calcLine = (v, qty, discount) => { const basis = v.w ? 1000 : 1; const subtotal = Math.floor((v.price * qty * 2 + basis) / (2 * basis)); const disc = Math.min(discount, subtotal); const net = subtotal - disc; const inc = S.taxMode === 'inclusive'; const tax = rate(v.gst, net, inc); return { subtotal, disc, tax, taxable: inc ? net - tax : net, total: inc ? net : net + tax }; };
  const fmtAuth = () => 'AUTH' + String(int(100000, 999999)); const fmtUtr = () => String(int(400000000000, 499999999999));
  let overrides = 0;
  const closeVar = [0, 0, 0, 0, 0, -1000, -2000, 500, 1000, -5000];
  const dayLoop = [];
  for (let d = startDay; d >= 0; d--) dayLoop.push(d);
  for (const d of dayLoop) {
    const mid = today0 - d * DAY; const dow = (Math.floor((mid + IST) / DAY) + 4) % 7; const weekend = dow === 0 || dow === 6; const factor = weekend ? 1.45 : 1;
    for (const st of stores) {
      // restock deliveries before opening
      if (d === 12 || d === 4) {
        const bySup = new Map(); for (const v of st.items) { if (!v.track || v.bundle || lowSkip(v)) continue; const b = bal(st, v); const want = initialQty(st, v); if (b.q < want * 0.55) { const sup = stockSupplier(v); if (!bySup.has(sup)) bySup.set(sup, []); bySup.get(sup).push(lineFor(st, v, want - b.q)); } }
        let k = 0; for (const [sup, lines] of bySup) { k++; receive(st, lines, sup, mid - 6 * 3600 - k * 60, mid + 6 * 3600 + 1800 + k * 60, 'received'); }
      }
      if (d === 2 && st.idx === 0) { const lows = st.items.filter((v) => v.track && !v.bundle && bal(st, v).q < initialQty(st, v) * 0.5).slice(0, 5); if (lows.length) { const sup = stockSupplier(lows[0]); receive(st, lows.map((v) => lineFor(st, v, initialQty(st, v))), sup, mid + 9 * 3600, 0, 'ordered'); } }
      if (d === 1 && st.idx === 0) { const lows = st.items.filter((v) => v.track && !v.bundle && !lowSkip(v) && bal(st, v).q < initialQty(st, v) * 0.7).slice(0, 4); if (lows.length) { const sup = stockSupplier(lows[0]); receive(st, lows.map((v) => lineFor(st, v, initialQty(st, v))), sup, mid + 8 * 3600, mid + DAY * 0 + 14 * 3600, 'partial', 0.5); } }

      st.regs.forEach((reg, ri) => {
        const open = mid + S.hours[0] * 3600 - 1800 + int(0, 600), close = mid + S.hours[1] * 3600 + int(0, 1800);
        const cashier = st.cashiers[(d + ri) % st.cashiers.length]; const sess = { id: uuid(), cash: 0, opening: 300000, mv: 0, refunds: 0 };
        if (d === 0 && open > now - 600) return; // not opened yet today
        ins('register_sessions', { id: sess.id, organization_id: orgId, register_id: reg.id, opened_by: cashier.id, opened_at: open, closed_at: null, opening_cash_minor: sess.opening, closing_cash_minor: null, expected_cash_at_close_minor: null, cash_variance_at_close_minor: null, closed_by: null, close_request_key: null, close_request_hash: null, close_notes: null });
        const end = d === 0 ? Math.min(close, now - 120) : close - 1800; let n = Math.round(S.perReg * factor * (0.75 + 0.5 * R())); if (d === 0) n = Math.max(2, Math.round(n * Math.max(0.2, (end - open) / (close - open))));
        const times = []; for (let i = 0; i < n; i++) times.push(open + 900 + Math.floor(R() * Math.max(600, end - open - 900))); times.sort((a, b) => a - b); if (d === 0) { for (let i = times.length - 1; i >= 0; i--) if (times[i] > now - 60) times.splice(i, 1); }
        const candidates = [];
        for (const ts of times) {
          const nl = Math.min(7, 1 + Math.floor(-Math.log(1 - R()) * (S.basket - 1))); const chosen = new Map();
          for (let t = 0; t < nl * 3 && chosen.size < nl; t++) { let r = R() * st.totalPop, v = st.items[0]; for (const x of st.items) { r -= x.pop; if (r <= 0) { v = x; break; } } if (chosen.has(v.id)) continue; const b = bal(st, v); let qty = R() < 0.8 ? 1 : R() < 0.75 ? 2 : 3; let avail = v.svc ? 1e9 : v.bundle ? Math.min(...v.comps.map((c) => Math.floor(bal(st, c.v).q / c.q))) : v.b ? (batches.get(sk(st, v)) || []).filter((x) => x.status === 'active' && x.qty > 0 && (x.exp === null || x.exp > now)).reduce((a, x) => a + x.qty, 0) : v.s ? (serials.get(sk(st, v)) || []).filter((x) => x.status === 'in_stock').length : b.q; if (v.w) qty = pick([250, 500, 500, 750, 1000, 1000, 1500, 2000]); if (v.s) qty = R() < 0.9 ? 1 : 2; if (avail < qty) { if (avail <= 0) continue; qty = avail; if (v.w) qty = Math.floor(qty / 50) * 50; if (qty <= 0) continue; } chosen.set(v.id, { v, qty }); }
          if (!chosen.size) continue;
          const lines = [...chosen.values()]; let discLine = null; if (R() < S.discP) { discLine = lines[0]; }
          const customer = R() < 0.32 ? pick(customers) : null; const orderId = uuid(); st.seq++; const number = `${fyOf(ts)}-${st.code}-${String(st.seq).padStart(6, '0')}`;
          const built = lines.map((l) => { const pct = discLine === l ? pick([5, 10]) : 0; const subtotal0 = calcLine(l.v, l.qty, 0).subtotal; const c = calcLine(l.v, l.qty, Math.round(subtotal0 * pct / 100)); return { ...l, c, id: uuid() }; });
          const tot = built.reduce((a, l) => ({ sub: a.sub + l.c.subtotal, disc: a.disc + l.c.disc, tax: a.tax + l.c.tax, total: a.total + l.c.total }), { sub: 0, disc: 0, tax: 0, total: 0 });
          // stage cost first (needs model mutation order == statement order); build statement list in a local buffer
          const startLen = out.length; ins('orders', { id: orderId, organization_id: orgId, store_id: st.id, register_session_id: sess.id, cashier_id: cashier.id, status: 'completed', currency: 'INR', subtotal_minor: tot.sub, discount_minor: tot.disc, tax_minor: tot.tax, total_minor: tot.total, created_at: ts, customer_id: customer ? customer.id : null, order_number: number, fiscal_year_code: fyOf(ts), rounding_minor: 0, cost_total_minor: 0, override_actor_id: discLine ? st.manager.id : null });
          const orderRowIdx = out.length - 1; let orderCost = 0; const itemRecords = [];
          for (const l of built) {
            const v = l.v; let cogs = 0, unitCostSnap = v.cost;
            const itemStmtIdx = out.length; // order_items inserted first, cogs patched below
            ins('order_items', { id: l.id, order_id: orderId, variant_id: v.id, name_snapshot: v.full, sku_snapshot: v.sku, quantity: l.qty, unit_price_minor: v.price, discount_minor: l.c.disc, tax_minor: l.c.tax, total_minor: l.c.total, tax_mode: S.taxMode, taxable_minor: l.c.taxable, cost_minor_snapshot: 0, cogs_total_minor: 0, quantity_scale_snapshot: v.w ? 1000 : 1, price_basis_quantity_snapshot: v.w ? 1000 : 1, unit_snapshot: v.w ? 'kg' : 'pcs' });
            if (v.bundle) { for (const c of v.comps) { const tq = c.q * l.qty; const cc = applyOut(st, c.v, tq, 'bundle_sale', orderId, ts); ins('order_item_bundle_components', { order_item_id: l.id, organization_id: orgId, component_variant_id: c.v.id, quantity_per_bundle: c.q, total_quantity: tq, unit_cost_minor_snapshot: Math.round(cc / tq), cogs_total_minor: cc }); cogs += cc; } unitCostSnap = Math.round(cogs / l.qty); }
            else if (v.s) { const arr = serials.get(sk(st, v)).filter((x) => x.status === 'in_stock').slice(0, l.qty); for (const se of arr) { se.status = 'sold'; ins('order_item_serials', { order_item_id: l.id, serial_item_id: se.id, organization_id: orgId, store_id: st.id, identifier_snapshot: se.ident, warranty_expires_at: ts + se.months * 30 * DAY }); } cogs = applyOut(st, v, l.qty, 'sale', orderId, ts); }
            else if (v.b) { let need = l.qty; const arr = (batches.get(sk(st, v)) || []).filter((x) => x.status === 'active' && x.qty > 0 && (x.exp === null || x.exp > now)).sort((a, b) => (a.exp || 1e12) - (b.exp || 1e12)); for (const bt of arr) { if (need <= 0) break; const take = Math.min(need, bt.qty); ins('order_item_batches', { order_item_id: l.id, batch_id: bt.id, organization_id: orgId, store_id: st.id, quantity: take, batch_number_snapshot: bt.num, expiry_at_snapshot: bt.exp }); bt.qty -= take; if (bt.qty === 0) bt.status = 'exhausted'; need -= take; } cogs = applyOut(st, v, l.qty, 'sale', orderId, ts); }
            else if (v.track) { cogs = applyOut(st, v, l.qty, 'sale', orderId, ts); }
            else { cogs = Math.round(v.cost * l.qty); }
            orderCost += cogs; itemRecords.push({ l, cogs });
            out[itemStmtIdx] = out[itemStmtIdx].replace(/(\d+),(\d+),(\d+),(\d+),'(pcs|kg)'\)$/, (m, a, b, c, dd, u) => `${unitCostSnap},${cogs},${c},${dd},'${u}')`);
          }
          out[orderRowIdx] = out[orderRowIdx].replace(/,0,(NULL|'[^']*')\)$/, (m, ov) => `,${orderCost},${ov})`);
          // payments
          const mix = R(); const method = mix < S.pay[0] ? 'cash' : mix < S.pay[0] + S.pay[1] ? 'manual_upi' : 'external_card'; const pays = [];
          const mkPay = (m, amt) => { let change = 0; if (m === 'cash' && R() < 0.7) { const step = pick([5000, 10000, 50000]); change = Math.ceil(amt / step) * step - amt; } return { id: uuid(), m, amt, change, ref: m === 'external_card' ? fmtAuth() : m === 'manual_upi' ? fmtUtr() : null }; };
          if (S.split && R() < S.split && tot.total > 80000) { const cashPart = Math.round(tot.total * pick([0.3, 0.4, 0.5]) / 100) * 100; pays.push(mkPay('cash', cashPart), mkPay(pick(['manual_upi', 'external_card']), tot.total - cashPart)); } else pays.push(mkPay(method, tot.total));
          for (const p of pays) { ins('order_payments', { id: p.id, order_id: orderId, method: p.m, amount_minor: p.amt, change_minor: p.change, status: 'confirmed_manual', reference: p.ref, verification: 'cashier_attested', attested_by_user_id: cashier.id }); if (p.m === 'cash') sess.cash += p.amt; }
          if (discLine) { overrides++; ins('audit_log', { id: uuid(), organization_id: orgId, actor_id: cashier.id, action: 'sale.discount_overridden', target_id: orderId, detail_json: JSON.stringify({ managerId: st.manager.id, discountMinor: tot.disc }), created_at: ts }); }
          if (pays.length === 1 && R() < S.retP * 3) { const cand = itemRecords.find((r) => !r.l.v.s && !r.l.v.b && !r.l.v.w && !r.l.v.bundle && r.l.v.track); if (cand) candidates.push({ orderId, ts, pay: pays[0], rec: cand, total: tot.total, nLines: built.length }); }
        }
        // refunds within the open session
        let rcount = 0;
        for (const c of candidates) { if (rcount >= 3 || R() > 0.6) continue; const rts = Math.min(end - 60, c.ts + int(1800, 7200)); if (rts <= c.ts) continue; const { l, cogs } = c.rec; const rq = 1; const amount = Math.round(l.c.total * rq / l.qty); const tax = Math.round(l.c.tax * rq / l.qty); const cg = Math.round(cogs * rq / l.qty); const rid = uuid(); const method = c.pay.m;
          ins('refunds', { id: rid, organization_id: orgId, order_id: c.orderId, actor_id: st.manager.id, amount_minor: amount, reason: pick(REFUND_REASONS), method, created_at: rts, cash_session_id: method === 'cash' ? sess.id : null, cogs_reversed_minor: cg, rounding_minor: 0 });
          ins('refund_items', { id: uuid(), refund_id: rid, order_item_id: l.id, quantity: rq, amount_minor: amount, restock: 1, returned_before: 0, tax_minor: tax, cogs_minor: cg });
          applyIn(st, l.v, rq, cg, 'return', rid, rts); if (method === 'cash') sess.refunds += amount;
          run(`UPDATE orders SET status=${lit(c.nLines === 1 && l.qty === rq ? 'returned' : 'partially_returned')} WHERE id=${lit(c.orderId)}`); rcount++; }
        // pay-out / top-up
        if (R() < 0.18) { const amt = -pick([5000, 10000, 20000, 25000]); const t = Math.min(end - 30, open + Math.floor((end - open) * 0.7)); ins('cash_movements', { id: uuid(), organization_id: orgId, register_session_id: sess.id, actor_id: st.manager.id, amount_minor: amt, reason: pick(PAYOUT_REASONS), created_at: t }); sess.mv += amt; }
        else if (R() < 0.08) { const amt = pick([100000, 200000]); const t = open + 3600; ins('cash_movements', { id: uuid(), organization_id: orgId, register_session_id: sess.id, actor_id: st.manager.id, amount_minor: amt, reason: 'Float top-up from safe', created_at: t }); sess.mv += amt; }
        if (d > 0) { const expected = sess.opening + sess.cash + sess.mv - sess.refunds; const variance = pick(closeVar); const counted = Math.max(0, expected + variance); run(`UPDATE register_sessions SET closed_at=${close},closing_cash_minor=${counted},expected_cash_at_close_minor=${expected},cash_variance_at_close_minor=${counted - expected},closed_by=${lit(st.manager.id)},close_notes=${variance === 0 ? 'NULL' : lit(variance < 0 ? 'Short — recounted twice' : 'Over — tip jar mixed in')} WHERE id=${lit(sess.id)}`); }
      });
    }
  }
  // order counters and thresholds
  for (const st of stores) ins('store_counters', { organization_id: orgId, store_id: st.id, fiscal_year_code: fyOf(today0), next_seq: st.seq });
  const fy = new Set(); for (const st of stores) { /* sequences may span two FYs only across 1 April; today's FY holds the whole window */ }
  run(`UPDATE stock_balances SET low_stock_threshold=${key === 'grocery' ? 8 : key === 'pharmacy' ? 10 : 5} WHERE organization_id=${lit(orgId)}`);
  const weighted = variants.filter((v) => v.w).map((v) => lit(v.id)); if (weighted.length) run(`UPDATE stock_balances SET low_stock_threshold=8000 WHERE organization_id=${lit(orgId)} AND variant_id IN (${weighted.join(',')})`);
  ins('audit_log', { id: uuid(), organization_id: orgId, actor_id: owner.id, action: 'organization.created', target_id: orgId, detail_json: JSON.stringify({ source: 'showcase seed' }), created_at: setupTs - 40 * DAY });
  const stats = { outlet: key, statements: out.length, orders: tableRows.orders || 0, orderItems: tableRows.order_items || 0, variants: variants.length, customers: customers.length, refunds: tableRows.refunds || 0, serials: tableRows.serial_items || 0, batches: tableRows.inventory_batches || 0, bytes: out.reduce((a, s) => a + s.length, 0), tableRows };
  return { orgId, statements: out, stats };
}

/** Link a real login (that registered normally) to every showcase org as owner of all stores. */
export function attachStatements(email) {
  const ids = OUTLET_KEYS.map((k) => lit(orgIdFor(SPECS[k].n))).join(',');
  const e = lit(String(email).trim().toLowerCase());
  return [
    `INSERT OR IGNORE INTO memberships(organization_id,user_id,role,status,pin_hash) SELECT o.id,u.id,'owner','active',NULL FROM organizations o, users u WHERE lower(u.email)=${e} AND o.id IN (${ids})`,
    `INSERT OR IGNORE INTO membership_stores(organization_id,user_id,store_id) SELECT s.organization_id,u.id,s.id FROM stores s, users u WHERE lower(u.email)=${e} AND s.organization_id IN (${ids})`,
  ];
}
