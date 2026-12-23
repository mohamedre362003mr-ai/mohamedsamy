'use strict';
/* منطق المتجر المشترك: تجهيز المنتجات للعرض، حساب الطلبات، الكوبونات، الشحن */
const db = require('./db');

const D = () => db.get();

/* السنوات الدراسية الـ12: من أولى ابتدائي لثالثة ثانوي */
const GRADES = [
  ['primary-1', 'الصف الأول الابتدائي'], ['primary-2', 'الصف الثاني الابتدائي'],
  ['primary-3', 'الصف الثالث الابتدائي'], ['primary-4', 'الصف الرابع الابتدائي'],
  ['primary-5', 'الصف الخامس الابتدائي'], ['primary-6', 'الصف السادس الابتدائي'],
  ['prep-1', 'الصف الأول الإعدادي'], ['prep-2', 'الصف الثاني الإعدادي'], ['prep-3', 'الصف الثالث الإعدادي'],
  ['secondary-1', 'الصف الأول الثانوي'], ['secondary-2', 'الصف الثاني الثانوي'], ['secondary-3', 'الصف الثالث الثانوي'],
];
const gradeLabel = (g) => (GRADES.find(([id]) => id === g) || [])[1] || '';
const cleanText = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const cleanId = (v, fallback) => (/^[a-z0-9_-]{1,40}$/i.test(String(v || '')) ? String(v) : fallback);

/* أحجام الكتاب: كل حجم له اسم وسعر. منتج بدون أحجام = السعر الأساسي كما كان */
function normalizeSizes(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 10).map((s, i) => {
    let id = cleanId(s && s.id, `size-${i + 1}`);
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    return { id, label: cleanText(s && s.label, 80), price: Math.max(Number(s && s.price) || 0, 0) };
  }).filter((s) => s.label);
}
/* ملاحق الكتاب: عنوان ووصف اختياري، يضيفها الأدمن وتظهر مع الكتاب */
function normalizeSupplements(list) {
  return (Array.isArray(list) ? list : []).slice(0, 30).map((s, i) => ({
    id: cleanId(s && s.id, `sup-${i + 1}`),
    title: cleanText(s && s.title, 160),
    description: cleanText(s && s.description, 600),
  })).filter((s) => s.title);
}

function catMap() {
  const m = new Map();
  for (const c of D().categories) m.set(c.id, c);
  return m;
}

function publicProduct(p, cats = catMap()) {
  const c = cats.get(p.categoryId);
  const discount = p.oldPrice > p.price ? Math.round(((p.oldPrice - p.price) / p.oldPrice) * 100) : 0;
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    author: p.author || '',
    publisher: p.publisher || '',
    pages: p.pages || null,
    sku: p.sku || '',
    price: p.price,
    oldPrice: p.oldPrice || 0,
    grade: gradeLabel(p.grade) ? p.grade : '',
    gradeLabel: gradeLabel(p.grade),
    sizes: normalizeSizes(p.sizes),
    supplements: normalizeSupplements(p.supplements),
    discount,
    description: p.description || '',
    images: p.images || [],
    image: (p.images && p.images[0]) || '',
    category: c ? { id: c.id, name: c.name, slug: c.slug } : null,
    inStock: p.stock == null || p.stock > 0,
    stock: p.stock,
    featured: !!p.featured,
    sold: p.sold || 0,
    createdAt: p.createdAt,
  };
}

function activeProducts() {
  const cats = catMap();
  return D().products.filter((p) => p.active && (!p.categoryId || !cats.get(p.categoryId) || cats.get(p.categoryId).active));
}

function sortProducts(list, sort) {
  const l = list.slice();
  switch (sort) {
    case 'price_asc': return l.sort((a, b) => a.price - b.price);
    case 'price_desc': return l.sort((a, b) => b.price - a.price);
    case 'bestsellers': return l.sort((a, b) => (b.sold || 0) - (a.sold || 0));
    case 'sale': return l.filter((p) => p.oldPrice > p.price).sort((a, b) => (b.oldPrice - b.price) / b.oldPrice - (a.oldPrice - a.price) / a.oldPrice);
    case 'name': return l.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    default: return l.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
}

function normalizeArabic(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function searchProducts(list, q) {
  const n = normalizeArabic(q).trim();
  if (!n) return list;
  const terms = n.split(/\s+/);
  return list.filter((p) => {
    const hay = normalizeArabic(`${p.name} ${p.author} ${p.publisher} ${p.sku} ${p.description} ${gradeLabel(p.grade)}`);
    return terms.every((t) => hay.includes(t));
  });
}

function resolveSection(s) {
  const cats = catMap();
  const out = { id: s.id, type: s.type, title: s.title || '', subtitle: s.subtitle || '', settings: { ...s.settings } };
  if (s.type === 'products') {
    const st = s.settings || {};
    let list = activeProducts();
    const limit = Math.min(Math.max(Number(st.limit) || 8, 1), 40);
    if (st.source === 'manual') {
      const ids = st.productIds || [];
      list = ids.map((id) => list.find((p) => p.id === id)).filter(Boolean);
    } else if (st.source === 'category') {
      list = sortProducts(list.filter((p) => p.categoryId === st.categoryId), 'latest');
      const c = cats.get(st.categoryId);
      if (c) out.settings.categorySlug = c.slug;
    } else if (st.source === 'featured') {
      list = sortProducts(list.filter((p) => p.featured), 'latest');
    } else if (st.source === 'bestsellers') {
      list = sortProducts(list, 'bestsellers');
    } else if (st.source === 'sale') {
      list = sortProducts(list, 'sale');
    } else {
      list = sortProducts(list, 'latest');
    }
    out.products = list.slice(0, limit).map((p) => publicProduct(p, cats));
  }
  if (s.type === 'categories') {
    const ids = (s.settings && s.settings.categoryIds) || [];
    let list = D().categories.filter((c) => c.active).sort((a, b) => a.order - b.order);
    if (ids.length) list = list.filter((c) => ids.includes(c.id));
    const counts = {};
    for (const p of activeProducts()) counts[p.categoryId] = (counts[p.categoryId] || 0) + 1;
    out.categories = list.map((c) => ({ id: c.id, name: c.name, slug: c.slug, image: c.image, description: c.description, count: counts[c.id] || 0 }));
  }
  return out;
}

function findCoupon(code) {
  if (!code) return null;
  const c = D().coupons.find((x) => x.code.toLowerCase() === String(code).trim().toLowerCase());
  if (!c || !c.active) return null;
  if (c.maxUses && c.uses >= c.maxUses) return null;
  if (c.expiresAt && Date.now() > c.expiresAt) return null;
  return c;
}

function couponDiscount(c, subtotal) {
  if (!c) return 0;
  if (c.minTotal && subtotal < c.minTotal) return 0;
  const d = c.type === 'percent' ? (subtotal * c.value) / 100 : c.value;
  return Math.min(Math.round(d), subtotal);
}

/* حساب الطلب من جهة الخادم فقط (لا نثق بأسعار المتصفح) */
function priceOrder({ items, zoneId, coupon }) {
  const errors = [];
  const lines = [];
  const prods = D().products;
  const wanted = {};
  for (const it of Array.isArray(items) ? items.slice(0, 50) : []) wanted[it.id] = (wanted[it.id] || 0) + Math.min(Math.max(parseInt(it.qty, 10) || 1, 1), 99);
  for (const it of Array.isArray(items) ? items.slice(0, 50) : []) {
    const p = prods.find((x) => x.id === it.id);
    const qty = Math.min(Math.max(parseInt(it.qty, 10) || 1, 1), 99);
    if (!p || !p.active) { errors.push('أحد المنتجات لم يعد متاحاً'); continue; }
    if (p.stock != null && p.stock < (wanted[p.id] || qty)) { errors.push(`الكمية المتاحة من "${p.name}" هي ${p.stock} فقط`); continue; }
    const sizes = normalizeSizes(p.sizes);
    const size = sizes.length ? sizes.find((s) => s.id === it.sizeId) : null;
    if (sizes.length && !size) { errors.push(`اختر حجم "${p.name}"`); continue; }
    const price = size ? size.price : p.price;
    lines.push({ productId: p.id, name: p.name, slug: p.slug, author: p.author || '', image: (p.images || [])[0] || '', grade: p.grade || '', gradeLabel: gradeLabel(p.grade), sizeId: size ? size.id : '', sizeLabel: size ? size.label : '', supplements: normalizeSupplements(p.supplements).map((s) => s.title), price, qty, total: price * qty });
  }
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const cp = findCoupon(coupon);
  const discount = couponDiscount(cp, subtotal);
  const ship = D().settings.shipping;
  const zone = ship.zones.find((z) => z.id === zoneId && z.active !== false);
  let shipping = zone ? Number(zone.price) || 0 : 0;
  const freeShipping = ship.freeOver > 0 && subtotal - discount >= ship.freeOver;
  if (freeShipping) shipping = 0;
  return {
    errors, lines, subtotal, discount, coupon: cp && discount > 0 ? cp.code : '', couponObj: cp,
    zone, shipping, freeShipping, total: Math.max(subtotal - discount, 0) + shipping,
  };
}

module.exports = { GRADES, gradeLabel, normalizeSizes, normalizeSupplements, publicProduct, activeProducts, sortProducts, searchProducts, resolveSection, catMap, findCoupon, couponDiscount, priceOrder, normalizeArabic };
