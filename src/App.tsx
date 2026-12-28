import React, { useState, useRef, useEffect, lazy, Suspense } from 'react';
import { supabase, usernameToEmail, usernameToLegacyEmail, isValidUsername } from './supabaseClient';
import { enablePushNotifications } from './pushClient';
import { variantQtyUnitPrice, type VariantQtyPromo } from './bulkPricing';
import {
  ShoppingCart, Search, Heart, Star, Bell, HelpCircle, MessageCircle, Store,
  Plus, Minus, Trash2, Pencil, Package, BarChart3, LayoutDashboard, ListOrdered,
  AlertTriangle, X, Truck, ChevronLeft, ChevronRight, Check, LogOut, ImagePlus, Wallet,
  CreditCard, Sparkles, RotateCcw, Settings, TrendingUp, Users, ChevronDown, Copy, Zap,
  User, LogIn, UserPlus, MapPin, Eye, EyeOff, Lock, Mail, ShieldCheck, Loader2, Menu, ZoomIn, Landmark,
} from 'lucide-react';
import { fetchStorefrontBanner, fetchAdminBanner, saveHomepageBanner, emptyBannerDraft } from './homepageBanner';
import type { HomepageBanner, HomepageBannerDraft } from './homepageBanner';
import { HomepageHeroBanner } from './HomepageBanner';
import type { AIProductDraft } from './AIProductAssistant';

const directProductImage = (src:any, _width?:number) => {
  const value = String(src || '');
  if (!value) return value;
  if (value.includes('.supabase.co/storage/v1/object/public/product-images/')) {
    const sep = value.includes('?') ? '&' : '?';
    return value + sep + 'v=20260918-2';
  }
  return value;
};

// Use Vercel's existing image optimizer for storefront cards. The original
// Storage URL is preserved for the product detail and as an error fallback.
const storefrontProductThumb = (src:any) => {
  const original = directProductImage(src, 320);
  if (!original || !import.meta.env.PROD || (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) return original;
  if (!original.startsWith('https://ygqqtudavuugrvpkhvdp.supabase.co/storage/v1/object/public/product-images/')) return original;
  return '/_vercel/image?url=' + encodeURIComponent(original) + '&w=320&q=75';
};


/* ------------------------------------------------------------------------
 * Speed Task 2 — code splitting: các khu vực chỉ dùng trong Seller/Admin
 * (biểu đồ recharts, AI assistant panel, banner editor) được tách thành
 * chunk riêng và chỉ tải khi thực sự render, thay vì nằm trong bundle chính
 * mà mọi buyer đều phải tải khi mở trang.
 * ------------------------------------------------------------------------ */
const RevenueTrendBarChart = lazy(() => import('./RevenueCharts').then((m) => ({ default: m.RevenueTrendBarChart })));
const ProductRevenueBarChart = lazy(() => import('./RevenueCharts').then((m) => ({ default: m.ProductRevenueBarChart })));
const AIProductAssistantPanel = lazy(() => import('./AIProductAssistant').then((m) => ({ default: m.AIProductAssistantPanel })));
const HomepageBannerEditor = lazy(() => import('./HomepageBanner').then((m) => ({ default: m.HomepageBannerEditor })));
/* [BULK IMPORT PART 1] Thêm sản phẩm hàng loạt từ Excel/CSV */
const BulkImportPanel = lazy(() => import('./BulkProductImport').then((m) => ({ default: m.BulkImportPanel })));
/* [QUICK PRODUCT ENTRY] Nhập nhanh 1 sản phẩm, không dùng AI */
const QuickProductEntry = lazy(() => import('./QuickProductEntry').then((m) => ({ default: m.QuickProductEntry })));
const TableProductEntry = lazy(() => import('./TableProductEntry').then((m) => ({ default: m.TableProductEntry })));
const TableVariantPicker = lazy(() => import('./TableVariantPicker').then((m) => ({ default: m.TableVariantPicker })));
const VariantQtyVoucherPanel = lazy(() => import('./VariantQtyVoucherPanel').then((m) => ({ default: m.VariantQtyVoucherPanel })));
const BuyerWishlistPage = lazy(() => import('./BuyerWishlistPage'));
const BuyerAccountPage = lazy(() => import('./BuyerAccountPage'));
const BuyerCartPage = lazy(() => import('./BuyerCartPage'));
const BuyerCheckoutPage = lazy(() => import('./BuyerCheckoutPage'));
const BuyerPurchasePage = lazy(() => import('./BuyerPurchasePage'));
const ShopChat = lazy(() => import('./ShopChat'));

function ChartFallback({ height = 220 }: { height?: number }) {
  return (
    <div style={{ height }} className="w-full flex items-center justify-center text-gray-300 text-xs">
      <Loader2 size={16} className="animate-spin mr-2" /> Đang tải biểu đồ...
    </div>
  );
}

/* ============================== DỮ LIỆU MẪU ============================== */

const SELLER_SHOP = 'Kim Shop Mobile';
const SELLER_USERNAME = 'kimshopmobile';
const SHIPPING_FEE = 15000;
const FREE_SHIP_THRESHOLD = 300000;
const ORANGE = '#EE4D2D';
const DEFAULT_SHOP_ID = null;
// Số ảnh tối đa cho 1 sản phẩm (bảng product_images, sort_order 0..MAX-1).
const MAX_PRODUCT_IMAGES = 9;
// [SCALE] Storefront chỉ lấy từng trang nhỏ từ Supabase. Seller/Admin vẫn có thể
// nạp toàn bộ catalog khi thật sự vào Kênh Người Bán.
const STOREFRONT_PAGE_SIZE = 6;
const kimshopHomeRevealedProductIds = new Set<string>();
const productThumb = (src:any, width=480) => {
  if (!src || typeof src !== 'string') return src || '';
  if (typeof window === 'undefined') return src;
  if (!src.includes('.supabase.co/storage/v1/object/public/')) return src;
  return `/_vercel/image?url=${encodeURIComponent(src)}&w=${width}&q=65`;
};
// Adapter AN TOÀN cho trải nghiệm xem ảnh sản phẩm: `product.images` (từ
// bảng product_images qua dbProductToUi) là nguồn chính, nhưng dữ liệu có
// thể không nhất quán (mảng object {public_url}/{url} còn sót từ chỗ khác,
// chuỗi rỗng, trùng lặp, hoặc chỉ có `product.image` đơn lẻ cho sản phẩm cũ
// chưa có dòng nào trong product_images). Hàm này CHỈ đọc và chuẩn hoá để
// hiển thị — không ghi/sửa gì vào Supabase hay vào object product gốc.
const normalizeProductImages = (p:any): string[] => {
  if (!p) return [];
  const rawList = Array.isArray(p.images) ? p.images : (p.images ? [p.images] : []);
  const fromImages = rawList
    .map((it:any) => (typeof it === 'string' ? it : (it && typeof it === 'object' ? (it.public_url || it.url || it.src || '') : '')))
    .map((s:any) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean);
  const list = fromImages.length ? fromImages : ((p.image && typeof p.image === 'string' && p.image.trim()) ? [p.image.trim()] : []);
  return Array.from(new Set(list));
};

// QUAN TRỌNG: trước đây hàm này spread thẳng "...p" (raw row từ Supabase,
// cột snake_case: flash_sale/flash_price), trong khi TOÀN BỘ UI (badge Flash
// Sale trang chủ, checkbox + ô giá ở "Flash Sale Của Shop") đọc/ghi camelCase
// flashSale/flashPrice — 2 cột này không hề trùng tên nên luôn là undefined
// mỗi khi tải lại từ DB, bất kể admin đã bật Flash Sale thật trong Supabase
// hay chưa. Map tường minh ở đây để sống sót qua F5/đăng nhập máy khác.
// `reviews` mặc định mảng rỗng — dữ liệu thật được loadRemoteData() gắn đè
// theo product_id ngay sau khi gọi hàm này (xem product_reviews bên dưới).
const dbProductToUi = (p:any, images:any[]=[], variants:any[]=[]) => ({...p, sellerId:p.seller_id, shopId:p.shop_id, originalPrice:Number(p.original_price ?? p.price ?? 0), flashSale: !!p.flash_sale, flashPrice: p.flash_price != null ? Number(p.flash_price) : null, reviews: [], image: images.find(x=>x.sort_order===0)?.public_url || images[0]?.public_url || p.image_url || '', images: images.sort((a,b)=>a.sort_order-b.sort_order).map(x=>x.public_url).filter(Boolean), variants: variants.sort((a,b)=>a.sort_order-b.sort_order).map(v=>({id:v.id,name:v.name,price:Number(v.price ?? p.price),originalPrice:v.original_price!=null?Number(v.original_price):null,stock:Number(v.stock||0),sku:v.sku||'',imageUrl:v.image_url||'',attributes:(v.attributes&&typeof v.attributes==='object')?v.attributes:{},isActive:v.is_active!==false}))});
// ============================== BIẾN THỂ SẢN PHẨM (nhóm + tổ hợp) ==============================
// 1 sản phẩm có thể có nhiều "nhóm phân loại" (VD Màu sắc: Xanh/Vàng, Loại: Vỏ/Xương/Cả bộ).
// Mỗi tổ hợp giữa các nhóm là 1 dòng THẬT trong product_variants (giá/giá gốc/kho/SKU/ảnh
// riêng — xem 0012_product_variant_attributes.sql). Không có bảng "nhóm" riêng: tên/thứ tự
// nhóm được suy ngược từ khoá của `attributes` (jsonb) trên các dòng variant.
const cartesianAttrs = (groups: { name: string; values: string[] }[]) => (
  groups.reduce((acc: Record<string, string>[], g) => {
    const out: Record<string, string>[] = [];
    for (const combo of acc) for (const v of g.values) out.push({ ...combo, [g.name]: v });
    return out;
  }, [{}])
);
// Khoá nhóm ảo dùng cho sản phẩm có danh sách phân loại PHẲNG kiểu cũ (variant không có
// `attributes`, chỉ có `name`) — trang chi tiết coi đây là 1 nhóm duy nhất để dùng chung cơ chế
// chọn-nhiều-giá-trị (multi-select) với sản phẩm có nhóm biến thể thật (xem selectedAttrs).
const VARIANT_FLAT_GROUP = '__flat__';
const comboAttrKey = (attrs: Record<string, string>, groupNames: string[]) => groupNames.map((g) => attrs?.[g] ?? '').join('__');
const comboAttrLabel = (attrs: Record<string, string>, groupNames: string[]) => groupNames.map((g) => attrs?.[g]).filter(Boolean).join(' / ');
// Suy ngược danh sách nhóm + giá trị từng nhóm từ variant THẬT đã tải từ Supabase, để hiển
// thị lại đúng ở form Sửa sản phẩm và trang chi tiết. Variant tạo TRƯỚC khi có tính năng này
// (attributes rỗng) không được coi là "có nhóm" (isGrouped=false) — giữ nguyên hành vi hiển
// thị kiểu phân loại phẳng cũ, không phá dữ liệu/sản phẩm cũ.
const deriveVariantGroups = (variants: any[] = []) => {
  const withAttrs = (variants || []).filter((v) => v && v.attributes && Object.keys(v.attributes).length);
  if (!withAttrs.length) return { groups: [] as { name: string; values: string[] }[], isGrouped: false };
  const order: string[] = [];
  const values: Record<string, string[]> = {};
  withAttrs.forEach((v) => {
    Object.keys(v.attributes).forEach((k) => {
      if (!order.includes(k)) { order.push(k); values[k] = []; }
      const val = v.attributes[k];
      if (val && !values[k].includes(val)) values[k].push(val);
    });
  });
  return { groups: order.map((name) => ({ name, values: values[name] })), isGrouped: true };
};
// Sinh lại toàn bộ bảng tổ hợp từ danh sách nhóm hiện tại trong form Thêm/Sửa sản phẩm, GIỮ
// LẠI dữ liệu (giá/kho/sku/ảnh) của tổ hợp đã nhập trước đó nếu tổ hợp đó (đúng bộ giá trị)
// vẫn còn tồn tại sau khi sửa nhóm — chỉ tổ hợp thật sự mới mới được khởi tạo trống.
const regenerateVariantCombos = (groups: { id: string; name: string; values: string[] }[], existingCombos: any[] = []) => {
  const validGroups = groups.filter((g) => g.name.trim() && g.values.length);
  if (!validGroups.length) return [];
  const groupNames = validGroups.map((g) => g.name.trim());
  const attrCombos = cartesianAttrs(validGroups.map((g) => ({ name: g.name.trim(), values: g.values })));
  return attrCombos.map((attrs) => {
    const key = comboAttrKey(attrs, groupNames);
    const prev = existingCombos.find((c) => c.key === key);
    return prev || { key, attributes: attrs, price: '', originalPrice: '', stock: '', sku: '', image: '', isActive: true };
  });
};
// category: cột text cũ vẫn được ghi (đồng bộ theo tên của category_id đang
// chọn) để không phá các chỗ UI khác còn đọc thẳng chuỗi tên danh mục;
// category_id mới là liên kết THẬT tới bảng categories (xem 0006_categories.sql).
const uiProductToDb = (p:any, userId:string|null) => ({id: p.id?.length===36?p.id:undefined, shop_id:p.shopId||null, seller_id:p.sellerId||userId||null, name:p.name, description:p.description||'', category:p.category||p.categoryName||'', category_id:p.categoryId||null, price:Number(p.price||0), original_price:Number(p.originalPrice ?? p.original_price ?? p.price ?? 0), stock:Number(p.stock||0), sold:Number(p.sold||0), rating:Number(p.rating||0), image_url:p.image||null, flash_sale:!!p.flashSale, flash_price:p.flashPrice!=null?Number(p.flashPrice):null, status:'active'});
const dbCategoryToUi = (c:any) => ({ id: c.id, name: c.name, slug: c.slug, icon: c.icon || '', description: c.description || '', parentId: c.parent_id, sortOrder: c.sort_order, isActive: c.is_active, createdAt: c.created_at, updatedAt: c.updated_at });
// vouchers: bảng thật (0009_vouchers.sql) — RLS tự lọc theo vai trò (admin
// thấy tất cả, seller thấy voucher shop mình kể cả tắt/hết hạn, khách/buyer
// chỉ thấy voucher đang thật sự còn hiệu lực). Không cần lọc thêm ở client.
const dbVoucherToUi = (v:any) => ({
  id: v.id, shopId: v.shop_id, code: v.code, discountType: v.discount_type,
  discountValue: Number(v.discount_value||0), minOrderAmount: Number(v.min_order_amount||0),
  maxDiscountAmount: v.max_discount_amount===null||v.max_discount_amount===undefined ? null : Number(v.max_discount_amount),
  startsAt: v.starts_at, endsAt: v.ends_at,
  usageLimit: v.usage_limit===null||v.usage_limit===undefined ? null : Number(v.usage_limit),
  usageLimitPerUser: v.usage_limit_per_user===null||v.usage_limit_per_user===undefined ? null : Number(v.usage_limit_per_user),
  usedCount: Number(v.used_count||0), isActive: v.is_active, description: v.description||'',
  applicableProductIds: Array.isArray(v.applicable_product_ids) ? v.applicable_product_ids : [],
  autoApply: !!v.auto_apply,
  createdAt: v.created_at,
});
// Task 2 (gợi ý voucher ở trang Thanh Toán): mô tả điều kiện voucher lấy
// ĐÚNG từ cấu hình thật trong bảng vouchers (không hardcode) — dùng chung
// giữa dropdown gợi ý và bất kỳ chỗ nào khác cần tóm tắt 1 dòng cho voucher.
const voucherConditionSummary = (v: any) => {
  const parts: string[] = [];
  if (v.discountType === 'percent') parts.push(`Giảm ${v.discountValue}%${v.maxDiscountAmount ? ' (tối đa ' + formatVND(v.maxDiscountAmount) + ')' : ''}`);
  else if (v.discountType === 'fixed') parts.push(`Giảm ${formatVND(v.discountValue)}`);
  else parts.push('Miễn phí vận chuyển');
  parts.push(v.minOrderAmount > 0 ? `Đơn tối thiểu ${formatVND(v.minOrderAmount)}` : 'Không yêu cầu đơn tối thiểu');
  parts.push(`HSD ${new Date(v.endsAt).toLocaleDateString('vi-VN')}`);
  return parts.join(' · ');
};
// QUAN TRỌNG: products/shops/orders/seller_applications LUÔN được nạp trực
// tiếp từ các bảng quan hệ thật (được bảo vệ bởi RLS — xem
// supabase/migrations/0002_admin_seller_permissions.sql), KHÔNG bao giờ tin
// vào blob JSON dùng chung `app_state.key='global:catalog'` nữa. Trước đây
// hàm này sẽ trả thẳng snapshot đó nếu có, nghĩa là BẤT KỲ ai gọi thẳng
// Supabase (kể cả bằng anon key, bỏ qua toàn bộ UI) đều có thể ghi đè dữ liệu
// mà TẤT CẢ người dùng khác nhìn thấy — bao gồm cả quyền admin/seller. Đọc từ
// bảng thật + RLS theo từng dòng mới là ranh giới bảo mật thật sự.
// [PERF] loadRemoteData() được tách thành 3 bước nhỏ (loadCatalogCore /
// loadProductRelations / loadAdminData) để lần khởi động app có thể vẽ
// Trang chủ + danh sách sản phẩm ngay khi có products/shops/categories, KHÔNG
// phải chờ dữ liệu quản trị (orders/seller_applications/vouchers — chỉ
// Admin/Seller cần) hay ảnh phụ/biến thể/đánh giá (không cần cho card danh
// sách, ảnh đại diện đã có sẵn ở products.image_url) nạp xong mới hiển thị.
// Các hàm nhỏ này được ghép lại y hệt logic cũ ở cuối file (xem loadRemoteData
// bên dưới) nên 100% các nơi đang gọi loadRemoteData() để nạp lại sau khi
// sửa/xoá dữ liệu (lưu sản phẩm, đặt hàng, duyệt đơn bán...) không đổi hành vi.

// [SCALE] Metadata nhỏ dùng chung cho storefront.
const loadCatalogMeta = async () => {
  const [ss, cats] = await Promise.all([
    supabase.from('shops').select('id,owner_id,name,logo_url,description,status,created_at,updated_at').order('created_at',{ascending:false}),
    supabase.from('categories').select('id,name,slug,icon,description,parent_id,sort_order,is_active,created_at,updated_at').order('sort_order',{ascending:true}),
  ]);
  if(ss.error) throw ss.error; if(cats.error) throw cats.error;
  return {
    categories:(cats.data||[]).map(dbCategoryToUi),
    shops:(ss.data||[]).map((x:any)=>({id:x.id,name:x.name,ownerId:x.owner_id,status:x.status,logo:x.logo_url,description:x.description})),
  };
};

// [EGRESS V3] Seller/Admin list rows are deliberately fetched without image_url.
// Cover bytes are reused from IndexedDB when the row version is unchanged; only
// new/changed products fetch image_url once. This is critical because legacy rows
// may contain multi-hundred-KB data: URLs directly in products.image_url.
const KIMSHOP_PRODUCT_LIST_NO_IMAGE_SELECT = 'id,shop_id,seller_id,name,slug,description,category,category_id,price,original_price,stock,sold,rating,flash_sale,flash_price,status,sort_order,created_at,updated_at';
const hydrateCachedProductCovers = async (rawRows:any[]) => {
  const rows=(rawRows||[]).map((p:any)=>({...p}));
  if(!rows.length) return rows;
  const cache=(await readKimshopHomeCacheEntry()).products || [];
  const cachedById=new Map(cache.map((p:any)=>[String(p.id),p]));
  const missing:string[]=[];
  for(const row of rows){
    const old:any=cachedById.get(String(row.id));
    const oldImage=old?.image || old?.image_url || '';
    const sameVersion=!!old && String(old?.updated_at||old?.updatedAt||'')===String(row?.updated_at||'');
    if(oldImage && sameVersion) row.image_url=oldImage; else missing.push(String(row.id));
  }
  if(missing.length){
    const r=await supabase.from('products').select('id,image_url,updated_at').in('id',missing);
    if(r.error) throw r.error;
    const byId=new Map((r.data||[]).map((p:any)=>[String(p.id),p.image_url||'']));
    for(const row of rows) if(!row.image_url && byId.has(String(row.id))) row.image_url=byId.get(String(row.id)) || '';
  }
  return rows;
};

// [SCALE] Query phân trang THẬT ở database — không tải hàng nghìn sản phẩm về máy
// rồi mới slice. Filter/search/sort đều chạy ở Supabase trước khi trả dữ liệu.
const loadStorefrontPage = async ({offset=0, categoryId='all', search='', sortBy='popular'}: any = {}) => {
  // [EGRESS V5] Never put legacy base64 image_url into the main page query.
  // One 24-card response used to carry ~11.8 MB of image text and a single failure
  // made the whole storefront empty. Fetch light metadata first, then hydrate only
  // the six visible covers in tiny independent requests. Cover failures are non-fatal.
  let q:any = supabase
    .from('products')
    .select('id,shop_id,seller_id,name,category,category_id,price,original_price,stock,sold,rating,flash_sale,flash_price,status,created_at,updated_at', { count: 'exact' })
    .neq('status','deleted');
  if(categoryId && categoryId !== 'all') q = q.eq('category_id', categoryId);
  const term = String(search||'').trim();
  if(term) q = q.ilike('name', `%${term.replace(/[%_]/g, '')}%`);
  if(sortBy==='priceAsc') q=q.order('price',{ascending:true}).order('created_at',{ascending:false});
  else if(sortBy==='priceDesc') q=q.order('price',{ascending:false}).order('created_at',{ascending:false});
  else if(sortBy==='rating') q=q.order('rating',{ascending:false}).order('created_at',{ascending:false});
  else if(sortBy==='newest') q=q.order('created_at',{ascending:false});
  else q=q.order('sold',{ascending:false}).order('created_at',{ascending:false});

  const storefrontBatchSize = STOREFRONT_PAGE_SIZE;
  const {data,error,count}=await q.range(offset, offset + storefrontBatchSize - 1);
  if(error) throw error;
  const rawProducts=((data||[]) as any[]).map((p:any)=>({...p}));
  if(!rawProducts.length) return { rawProducts, total:Number(count||0) };

  // Reuse a cover already on disk only when the product version matches.
  const cachedHome=(await readKimshopHomeCacheEntry()).products || [];
  const cachedById=new Map(cachedHome.map((p:any)=>[String(p?.id||''),p]));
  const missingIds:string[]=[];
  for(const row of rawProducts){
    const cached:any=cachedById.get(String(row.id));
    const cachedImage=String(cached?.image || cached?.image_url || '');
    const cachedVersion=String(cached?.updated_at ?? cached?.updatedAt ?? '');
    const rowVersion=String(row?.updated_at ?? '');
    if(cachedImage && cachedVersion && rowVersion && cachedVersion===rowVersion) row.image_url=cachedImage;
    else missingIds.push(String(row.id));
  }

  // [EGRESS V7] Storefront NEVER downloads legacy base64 image fields.
  // Fetch only URL-backed product covers in one tiny request. Rows whose image_url is
  // data:image/... are filtered server-side, so the large text never leaves Postgres.
  if(missingIds.length){
    try{
      const r:any=await supabase.from('products')
        .select('id,image_url,updated_at')
        .in('id',missingIds)
        .not('image_url','like','data:%');
      if(!r?.error){
        const byId=new Map((r?.data||[]).map((p:any)=>[String(p.id),p]));
        for(const row of rawProducts){
          const cover:any=byId.get(String(row.id));
          if(cover?.image_url) row.image_url=cover.image_url;
        }
      }
    }catch(e){ console.warn('[EGRESS V7] url cover fetch failed',e); }

    // For products whose main image is still base64, try a URL-backed gallery image.
    const stillMissing=rawProducts.filter((p:any)=>!String(p.image_url||'')).map((p:any)=>String(p.id));
    if(stillMissing.length){
      try{
        const g:any=await supabase.from('product_images')
          .select('product_id,public_url,sort_order')
          .in('product_id',stillMissing)
          .not('public_url','like','data:%')
          .order('sort_order',{ascending:true});
        if(!g?.error){
          const firstByProduct=new Map();
          for(const img of (g?.data||[])){
            const id=String(img.product_id||'');
            if(id && img.public_url && !firstByProduct.has(id)) firstByProduct.set(id,img.public_url);
          }
          for(const row of rawProducts){
            if(!row.image_url){ const fallback=firstByProduct.get(String(row.id)); if(fallback) row.image_url=fallback; }
          }
        }
      }catch(e){ console.warn('[EGRESS V7] gallery url fallback failed',e); }
    }
  }


  // [KIMSHOP COVER FIX] Make product.image_url authoritative for every card in the
  // current storefront page. This is intentionally tiny (id + URL only) and avoids
  // stale IndexedDB/support hydration leaving image empty after login.
  if (rawProducts.length) {
    try {
      const ids = rawProducts.map((p:any)=>String(p.id)).filter(Boolean);
      const coverRes:any = await supabase.from('products')
        .select('id,image_url')
        .in('id', ids)
        .not('image_url','like','data:%');
      if (!coverRes?.error) {
        const coverById = new Map((coverRes?.data||[]).map((p:any)=>[String(p.id), String(p.image_url||'')]));
        for (const row of rawProducts) {
          const cover = coverById.get(String(row.id));
          if (cover) row.image_url = cover;
        }
      }
    } catch (e) {
      console.warn('[KIMSHOP COVER FIX] authoritative cover fetch failed', e);
    }
  }

  return { rawProducts, total:Number(count||0) };
};

// Bước 1 (full catalog): chỉ dùng cho Seller/Admin và các thao tác quản trị cần
// toàn bộ sản phẩm. Storefront KHÔNG gọi hàm này khi khởi động nữa.
const loadCatalogCore = async () => {
  const [ps, ss, cats] = await Promise.all([
    supabase.from('products').select(KIMSHOP_PRODUCT_LIST_NO_IMAGE_SELECT).neq('status','deleted').order('created_at',{ascending:false}),
    supabase.from('shops').select('id,owner_id,name,logo_url,description,status,created_at,updated_at').order('created_at',{ascending:false}),
    supabase.from('categories').select('id,name,slug,icon,description,parent_id,sort_order,is_active,created_at,updated_at').order('sort_order',{ascending:true}),
  ]);
  if(ps.error) throw ps.error; if(ss.error) throw ss.error; if(cats.error) throw cats.error;
  const categories=(cats.data||[]).map(dbCategoryToUi);
  const shops=(ss.data||[]).map((x:any)=>({id:x.id,name:x.name,ownerId:x.owner_id,status:x.status,logo:x.logo_url,description:x.description}));
  const rawProducts=await hydrateCachedProductCovers((ps.data||[]) as any[]);
  return { rawProducts, shops, categories };
};

// Bước 2 (không chặn lần vẽ đầu tiên): ảnh phụ/biến thể/đánh giá theo từng
// sản phẩm — card danh sách đã có ảnh đại diện (products.image_url, xem
// dbProductToUi) nên phần này nạp SAU, rồi gắn đè vào state products khi xong.
const loadProductRelations = async (rawProducts: any[]) => {
  const ids = rawProducts.map((p:any)=>p.id);
  if(!ids.length) return { imgs: [] as any[], vars: [] as any[], reviews: [] as any[] };
  const [imgs, vars, reviews] = await Promise.all([
    supabase.from('product_images').select('*').in('product_id', ids).not('public_url','like','data:%'),
    supabase.from('product_variants').select('id,product_id,name,price,stock,sort_order,created_at,updated_at,sku,original_price,attributes,is_active').in('product_id', ids),
    // QUAN TRỌNG: product_reviews cũng từng KHÔNG được nạp — "ĐÁNH GIÁ SẢN
    // PHẨM" (trang mua) và "Quản Lý Đánh Giá" (Kênh Người Bán) đều đọc
    // `product.reviews.length` / `.map(...)`, nên thiếu bước này thì 2 trang
    // đó vỡ ngay khi mở với bất kỳ sản phẩm thật nào (xem 0008_reviews_marketing.sql).
    supabase.from('product_reviews').select('*').in('product_id',ids).order('created_at',{ascending:false}),
  ]);
  // Task 4: từng quan hệ độc lập. product_images lỗi/timeout không được phép
  // làm mất product_variants đã tải thành công (đây là nguyên nhân màu/phân loại
  // biến mất ở một số lần mở app).
  if (imgs.error) console.error('Không tải được ảnh phụ sản phẩm', imgs.error);
  if (vars.error) console.error('Không tải được biến thể sản phẩm', vars.error);
  if (reviews.error) console.error('Không tải được đánh giá sản phẩm', reviews.error);
  const rawReviews = (reviews.error ? [] : (reviews.data || [])) as any[];
  const reviewOrderIds = Array.from(new Set(rawReviews.map((r:any)=>r.order_id).filter(Boolean)));
  let reviewOrderById: Record<string, any> = {};
  if (reviewOrderIds.length) {
    const { data: reviewOrders, error: reviewOrdersError } = await supabase
      .from('orders')
      .select('id,recipient_name')
      .in('id', reviewOrderIds);
    if (reviewOrdersError) console.error('Không tải được tên người nhận đơn đánh giá', reviewOrdersError);
    reviewOrderById = Object.fromEntries((reviewOrders || []).map((o:any)=>[o.id,o]));
  }
  const namedReviews = rawReviews.map((r:any)=>{
    const order = reviewOrderById[r.order_id] || {};
    const recipientName = r.reviewer_name || order.recipient_name || 'Khách hàng KimShop';
    return { ...r, reviewer_name: recipientName, user: recipientName };
  });
  return {
    imgs: (imgs.error ? [] : (imgs.data || [])) as any[],
    vars: (vars.error ? [] : (vars.data || [])) as any[],
    reviews: namedReviews,
  };
};

// Chi tiết sản phẩm: tải riêng đúng 1 sản phẩm và retry độc lập từng quan hệ.
// Không dùng dữ liệu nền chưa hoàn tất của card trang chủ làm nguồn duy nhất.
const detailQueryRetry = async (factory: any, label: string, attempts = 3) => {
  let last: any = null;
  for (let i = 0; i < attempts; i++) {
    const res = await factory();
    if (!res?.error) return res;
    last = res;
    console.warn('Chi tiết SP: ' + label + ' lỗi lần ' + (i + 1) + '/' + attempts, res.error);
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 250 * (i + 1)));
  }
  return last;
};

const loadProductDetailReviews = async (productId: string) => {
  const reviews = await detailQueryRetry(() => supabase.from('product_reviews').select('*').eq('product_id', productId).order('created_at',{ascending:false}), 'đánh giá');
  if (reviews?.error) throw reviews.error;
  const rawReviews = (reviews?.data || []) as any[];
  const reviewOrderIds = Array.from(new Set(rawReviews.map((r:any)=>r.order_id).filter(Boolean)));
  let reviewOrderById: Record<string, any> = {};
  if (reviewOrderIds.length) {
    const o = await detailQueryRetry(() => supabase.from('orders').select('id,recipient_name').in('id', reviewOrderIds), 'tên người nhận đơn đánh giá', 2);
    if (!o?.error) reviewOrderById = Object.fromEntries((o?.data || []).map((x:any)=>[x.id,x]));
  }
  return rawReviews.map((r:any)=>{
    const order = reviewOrderById[r.order_id] || {};
    const recipientName = r.reviewer_name || order.recipient_name || 'Khách hàng KimShop';
    return { ...r, reviewer_name: recipientName, user: recipientName };
  });
};

const loadProductDetailRelations = async (productId: string) => {
  const reviews = await detailQueryRetry(() => supabase.from('product_reviews').select('*').eq('product_id', productId).order('created_at',{ascending:false}), 'đánh giá');
  if (reviews?.error) throw reviews.error;
  const rawReviews=(reviews?.data||[]) as any[];
  const reviewOrderIds=Array.from(new Set(rawReviews.map((r:any)=>r.order_id).filter(Boolean)));
  let orderById:Record<string,any>={};
  if(reviewOrderIds.length){ const o=await detailQueryRetry(()=>supabase.from('orders').select('id,recipient_name').in('id',reviewOrderIds),'tên người nhận đơn đánh giá',2); if(!o?.error) orderById=Object.fromEntries((o.data||[]).map((x:any)=>[x.id,x])); }
  return { imgs:[] as any[], vars:[] as any[], reviews:rawReviews.map((r:any)=>{ const order=orderById[r.order_id]||{}; const recipientName=r.reviewer_name||order.recipient_name||'Khách hàng KimShop'; return {...r,reviewer_name:recipientName,user:recipientName}; }) };
};

// Ghép rawProducts (từ bước 1) + imgs/vars/reviews (từ bước 2, mặc định rỗng
// nếu chưa nạp xong) thành đúng shape UI đang dùng khắp nơi.
const buildProducts = (rawProducts: any[], shops: any[], categories: any[], imgs: any[] = [], vars: any[] = [], reviews: any[] = []) => {
  const categoryById=(id:string)=>categories.find((c:any)=>c.id===id);
  const shopById=(id:string)=>shops.find((s:any)=>s.id===id);
  // product_reviews (DB) -> shape mà UI dùng khắp nơi: { id, user, rating, comment, date }
  const reviewsByProduct=(reviews||[]).reduce((acc:any,r:any)=>{
    (acc[r.product_id] ||= []).push({
      id: r.id, user: r.reviewer_name || 'Khách hàng KimShop', rating: Number(r.rating||0),
      comment: r.comment || '', date: formatDateDMY(r.created_at),
    });
    return acc;
  },{});
  return (rawProducts||[]).map((p:any)=>{
    const ui=dbProductToUi(p,(imgs||[]).filter((x:any)=>x.product_id===p.id),(vars||[]).filter((x:any)=>x.product_id===p.id));
    return {...ui, shopId:p.shop_id, shopName:shopById(p.shop_id)?.name || SELLER_SHOP, categoryId:p.category_id, categoryName:categoryById(p.category_id)?.name || p.category || '', reviews: reviewsByProduct[p.id] || []};
  });
};

const resolveOrderItemImageMap = async (items:any[]) => {
  const ids=Array.from(new Set((items||[]).map((x:any)=>x?.product_id).filter(Boolean).map(String)));
  const out=new Map<string,string>();
  if(!ids.length) return out;
  const home=(await readKimshopHomeCacheEntry()).products || [];
  for(const p of home){ const id=String(p?.id||''); if(ids.includes(id)){ const img=p?.image||p?.image_url||''; if(img) out.set(id,img); } }
  let missing=ids.filter(id=>!out.has(id));
  if(missing.length){
    const r=await supabase.from('products').select('id,image_url').in('id',missing);
    if(!r.error) for(const p of (r.data||[])) if(p?.image_url) out.set(String(p.id),p.image_url);
  }
  // Deleted/private product rows may no longer be readable via products RLS. Fetch exactly
  // ONE historical snapshot per still-missing product instead of all matching order_items.
  missing=ids.filter(id=>!out.has(id));
  if(missing.length){
    const snapshots=await Promise.all(missing.map(async(id)=>{
      const r=await supabase.from('order_items').select('product_id,product_image_url').eq('product_id',id).not('product_image_url','is',null).limit(1).maybeSingle();
      return !r.error && r.data?.product_image_url ? [id,r.data.product_image_url] as const : null;
    }));
    for(const x of snapshots) if(x) out.set(x[0],x[1]);
  }
  return out;
};

// Bước 3 (dữ liệu quản trị — chỉ Admin/Seller cần, không chặn lần vẽ Trang
// chủ/Chi tiết sản phẩm đầu tiên): orders + seller_applications + vouchers,
// rồi order_items (phụ thuộc danh sách order vừa nạp).
const loadAdminData = async (shops: any[]) => {
  const [os, apps, vs] = await Promise.all([
    supabase.from('orders').select('*').neq('status','deleted').order('created_at',{ascending:false}),
    supabase.from('seller_applications').select('*').order('created_at',{ascending:false}),
    supabase.from('vouchers').select('*').order('created_at',{ascending:false}),
  ]);
  if(os.error) throw os.error; if(apps.error) throw apps.error; if(vs.error) throw vs.error;
  const vouchers=(vs.data||[]).map(dbVoucherToUi);
  const orderIds=(os.data||[]).map((o:any)=>o.id);
  // QUAN TRỌNG: order_items từng KHÔNG được nạp ở đây — mọi nơi trong UI
  // (Đơn Mua, Quản Lý Đơn Hàng, Trả Hàng, Chi Tiết Đơn) đều đọc `order.items`,
  // nên nếu thiếu bước này, các trang đó vỡ ngay khi render (o.items.map
  // trên undefined). order_items là bảng riêng (xem 0005_orders_checkout.sql),
  // phải join thủ công theo order_id ở đây.
  const oiRes = orderIds.length ? await supabase.from('order_items').select('id,order_id,product_id,variant_id,product_name,variant_name,quantity,unit_price,original_unit_price,sort_order').in('order_id',orderIds) : {data:[] as any[], error:null as any};
  if(oiRes.error) throw oiRes.error;
  const orderImageByProduct=await resolveOrderItemImageMap((oiRes.data||[]) as any[]);
  const shopById=(id:string)=>shops.find((s:any)=>s.id===id);
  // order_items -> shape mà UI dùng khắp nơi: { productId, name, image, variant, qty, price, originalPrice }
  const itemsByOrder=(oiRes.data||[]).reduce((acc:any,it:any)=>{
    (acc[it.order_id] ||= []).push({
      productId: it.product_id, name: it.product_name, image: orderImageByProduct.get(String(it.product_id||'')) || '',
      variant: it.variant || it.variant_name || '', qty: Number(it.qty ?? it.quantity ?? 0), price: Number(it.unit_price||0),
      originalPrice: Number(it.original_unit_price ?? it.unit_price ?? 0),
    });
    return acc;
  },{});
  const orders=(os.data||[]).map((o:any)=>({
    ...o, orderStatus:o.status, buyerId:o.buyer_id, customerUserId:o.buyer_id, shopId:o.shop_id,
    shopName:shopById(o.shop_id)?.name || o.shop_name || o.shop_id, totalAmount:Number(o.total_amount||0), total:Number(o.total_amount||0),
    createdAt:o.created_at, customerName:o.customer_name || o.recipient_name || '', customerPhone:o.customer_phone || o.recipient_phone || '', customerAddress:o.customer_address || o.shipping_address || '',
    paymentMethod:o.payment_method, pendingPickup:o.pending_pickup, cancelReason:o.cancel_reason, returnReason:o.return_reason, sellerNote:o.seller_note || '',
    refundResolved:o.refund_resolved, reviewDeadline:o.review_deadline, isPreferred:o.is_preferred,
    items: itemsByOrder[o.id] || [],
  }));
  const sellerApplications=(apps.data||[]).map((a:any)=>({
    id:a.id, userId:a.user_id, username:a.username, shopName:a.shop_name, phone:a.phone,
    address:a.address, category:a.category, status:a.status, shopId:a.shop_id, createdAt:a.created_at,
  }));
  return {orders,sellerApplications,vouchers};
};

// [PERF] Metadata seller/voucher nhẹ, không kéo orders/order_items.
const loadSellerMeta = async () => {
  const [apps, vs] = await Promise.all([
    supabase.from('seller_applications').select('*').order('created_at',{ascending:false}),
    supabase.from('vouchers').select('*').order('created_at',{ascending:false}),
  ]);
  if (apps.error) throw apps.error;
  if (vs.error) throw vs.error;
  const vouchers = (vs.data||[]).map(dbVoucherToUi);
  const sellerApplications = (apps.data||[]).map((a:any)=>({
    id:a.id, userId:a.user_id, username:a.username, shopName:a.shop_name, phone:a.phone,
    address:a.address, category:a.category, status:a.status, shopId:a.shop_id, createdAt:a.created_at,
  }));
  return { sellerApplications, vouchers };
};

// Hàm này giữ NGUYÊN chữ ký/kết quả trả về như trước (dùng cho mọi chỗ nạp lại
// toàn bộ dữ liệu sau khi sửa/xoá) — chỉ đổi cách ghép bên trong để tái dùng 3
// bước nhỏ ở trên; lần khởi động app KHÔNG gọi hàm này nữa (xem useEffect nạp
// dữ liệu ban đầu bên dưới) để không chặn lần vẽ Trang chủ đầu tiên.
const loadRemoteData = async () => {
  const { rawProducts, shops, categories } = await loadCatalogCore();
  const [{ imgs, vars, reviews }, admin] = await Promise.all([
    loadProductRelations(rawProducts),
    loadAdminData(shops),
  ]);
  const products = buildProducts(rawProducts, shops, categories, imgs, vars, reviews);
  return { products, shops, categories, ...admin };
};

// [FIX] Nạp lại CHỈ phần catalog (products/images/variants/shops/categories)
// sau khi lưu/xoá 1 sản phẩm. Không tải orders/seller_applications/vouchers
// — những bảng đó không ảnh hưởng và không nên ảnh hưởng tới kết quả
// lưu/xoá sản phẩm. Nhờ vậy 1 bảng quản trị không liên quan bị lỗi (mạng,
// RLS, timeout...) sẽ không còn làm CRUD sản phẩm báo lỗi giả.
const loadCatalogOnly = async () => {
  const { rawProducts, shops, categories } = await loadCatalogCore();
  const products = buildProducts(rawProducts, shops, categories);
  return { products, shops, categories };
};

const SELLER_CATALOG_CACHE_TTL_MS = 30 * 60 * 1000;
const loadSellerCatalogOnly = async (sellerId: string) => {
  const [ps, ss, cats] = await Promise.all([
    supabase.from('products').select(KIMSHOP_PRODUCT_LIST_NO_IMAGE_SELECT).eq('seller_id', sellerId).neq('status','deleted').order('created_at',{ascending:false}),
    supabase.from('shops').select('id,owner_id,name,logo_url,description,status,created_at,updated_at').order('created_at',{ascending:false}),
    supabase.from('categories').select('id,name,slug,icon,description,parent_id,sort_order,is_active,created_at,updated_at').order('sort_order',{ascending:true}),
  ]);
  if(ps.error) throw ps.error; if(ss.error) throw ss.error; if(cats.error) throw cats.error;
  const categories=(cats.data||[]).map(dbCategoryToUi);
  const shops=(ss.data||[]).map((x:any)=>({id:x.id,name:x.name,ownerId:x.owner_id,status:x.status,logo:x.logo_url,description:x.description}));
  const rawProducts=await hydrateCachedProductCovers((ps.data||[]) as any[]);
  return { products: buildProducts(rawProducts, shops, categories), shops, categories };
};

const loadSellerReviewsCatalogOnly = async (sellerId:string, isAdmin:boolean) => {
  const base=isAdmin ? await loadCatalogOnly() : await loadSellerCatalogOnly(sellerId);
  const ids=base.products.map((p:any)=>p.id).filter(Boolean);
  if(!ids.length) return base;
  const r=await supabase.from('product_reviews').select('*').in('product_id',ids).order('created_at',{ascending:false});
  if(r.error) throw r.error;
  const raw=(r.data||[]) as any[];
  const orderIds=Array.from(new Set(raw.map((x:any)=>x.order_id).filter(Boolean)));
  let names:Record<string,any>={};
  if(orderIds.length){ const o=await supabase.from('orders').select('id,recipient_name').in('id',orderIds); if(!o.error) names=Object.fromEntries((o.data||[]).map((x:any)=>[x.id,x])); }
  const byProduct=raw.reduce((acc:any,x:any)=>{
    const who=x.reviewer_name || names[x.order_id]?.recipient_name || 'Khách hàng KimShop';
    (acc[x.product_id] ||= []).push({id:x.id,user:who,rating:Number(x.rating||0),comment:x.comment||'',date:formatDateDMY(x.created_at)});
    return acc;
  },{});
  return {...base,products:base.products.map((p:any)=>({...p,reviews:byProduct[p.id]||[]}))};
};



// LƯU Ý: hằng số này KHÔNG còn dùng cho danh mục sản phẩm (đã chuyển sang bảng
// `categories` thật trong Supabase, xem state `categories` + 0006_categories.sql).
// Chỉ còn dùng cho ô "Ngành hàng" trong form Đăng Ký Bán Hàng (shop, không phải
// sản phẩm) — nằm ngoài phạm vi module Danh Mục Sản Phẩm.
const CATEGORIES = ['Tất cả', 'Phụ Kiện Điện Thoại', 'Điện Máy', 'Gia Dụng', 'Thời Trang Nam', 'Mẹ & Bé'];

// Voucher KHÔNG còn hardcode ở đây (xem CHANGELOG-VOUCHERS.md) — mọi mã
// giảm giá giờ được admin/seller tạo trong Kênh Người Bán > Voucher, lưu ở
// bảng `vouchers` (0009_vouchers.sql) và được xác thực THẬT ở server qua RPC
// `preview_voucher` (xem trước khi đặt hàng) / `checkout_place_order` (khi
// đặt hàng — nguồn sự thật cuối cùng, không tin giá trị preview của client).

/* ============================== TÀI KHOẢN / PHÂN QUYỀN ============================== */

// [FINANCE] Trước đây biểu đồ "Doanh thu 7 ngày" dùng mảng REVENUE_TREND
// hardcode ở đây (dữ liệu minh hoạ, không phải số thật của shop). Đã thay
// bằng buildRevenueTrend() bên dưới — gom trực tiếp từ `sellerOrders` (đã nạp
// thật từ bảng `orders` qua Supabase, xem loadRemoteData) nên luôn khớp với
// số "Tổng doanh thu" hiển thị cùng trang. Chỉ tính đơn 'Hoàn thành', giống
// hệt cách totalRevenue đang tính, để 2 số không bao giờ lệch nhau.
// Lưu ý: gom theo ngày dựa trên 10 ký tự đầu của `created_at` (dạng
// YYYY-MM-DD theo giờ UTC do Postgres trả về) — có thể lệch 1 ngày so với
// giờ địa phương của người xem gần nửa đêm, chấp nhận được cho biểu đồ xu
// hướng, không ảnh hưởng tới số "Tổng doanh thu" (số đó luôn đúng tuyệt đối).
const buildRevenueTrend = (ordersList, days = 7) => {
  const buckets = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    buckets.push({
      key: d.toISOString().slice(0, 10),
      day: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
      revenue: 0,
    });
  }
  const byKey = Object.fromEntries(buckets.map((b) => [b.key, b]));
  (ordersList || []).forEach((o) => {
    if (o.orderStatus !== 'Hoàn thành') return;
    const key = String(o.createdAt || '').slice(0, 10);
    if (byKey[key]) byKey[key].revenue += Number(o.totalAmount || 0);
  });
  return buckets.map(({ day, revenue }) => ({ day, revenue }));
};

// Nhãn hiển thị cho từng loại giao dịch trong lịch sử ví (wallet_ledger.entry_type)
const LEDGER_ENTRY_LABEL = {
  order_completed: 'Đơn hàng hoàn thành',
  order_reversed: 'Hoàn/hủy sau khi đã hoàn thành',
  manual_adjustment: 'Admin điều chỉnh số dư',
  withdrawal_request: 'Yêu cầu rút tiền',
  withdrawal_rejected_refund: 'Hoàn lại (yêu cầu rút bị từ chối)',
};

/* ============================== HÀM TIỆN ÍCH ============================== */

const formatVND = (n) => '₫' + Math.round(n).toLocaleString('vi-VN');
const formatSold = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace('.0', '') + 'k' : String(n));
const cartKey = (productId, variant) => `${productId}__${variant}`;

// ---------- Biến thể trong Giỏ hàng/Thanh toán: luôn lấy đúng giá/tồn kho của ĐÚNG tổ hợp ----------
// `variant` ở cart/checkout luôn là chuỗi tên tổ hợp thật (product_variants.name — xem
// comboAttrLabel/openProduct/toggleVariantAttr ở trên) nên chỉ cần khớp theo tên trong
// product.variants đã tải sẵn. Sản phẩm không có variant (product.variants rỗng) thì dùng
// thẳng giá/kho cấp sản phẩm như trước — không đổi hành vi cho sản phẩm cũ.
const findCartVariant = (product: any, variant: string) => {
  if (!product || !variant) return null;
  return (product.variants || []).find((v: any) => v.name === variant) || null;
};
const cartBaseUnitPrice = (product: any, variant: string) => {
  const v = findCartVariant(product, variant);
  return v ? Number(v.price) : Number(product?.price || 0);
};
const cartOriginalPrice = (product: any, variant: string) => {
  const v = findCartVariant(product, variant);
  if (v) return v.originalPrice != null ? Number(v.originalPrice) : Number(v.price);
  return Number(product?.originalPrice || product?.price || 0);
};
const cartAvailableStock = (product: any, variant: string) => {
  const v = findCartVariant(product, variant);
  return v ? Number(v.stock || 0) : Number(product?.stock || 0);
};
const cartVariantDisabled = (product: any, variant: string) => {
  const v = findCartVariant(product, variant);
  return !!v && (v.isActive === false || Number(v.stock || 0) <= 0);
};
// Ảnh đúng của dòng hàng trong giỏ/thanh toán: ưu tiên ảnh riêng của tổ hợp
// (product_variants.image_url) nếu có, ngược lại dùng ảnh chung của sản phẩm —
// để khi đặt hàng, order_items.product_image_url lưu đúng ảnh biến thể đã chọn
// (xem checkout_place_order 0013 — client gửi product_image, server chỉ fallback
// sang ảnh variant/product khi client không gửi gì).
const cartItemImage = (product: any, variant: string) => {
  const v = findCartVariant(product, variant);
  return (v && v.imageUrl) || product?.image || '';
};

/* ---------- Giỏ hàng / Yêu thích / Đã xem — lưu cục bộ cho KHÁCH (chưa đăng nhập) ---------- */
// Chỉ dùng cho khách; khi đã đăng nhập, Supabase (cart_items/wishlist_items/
// viewed_products theo auth.uid()) là nguồn sự thật duy nhất — KHÔNG dùng
// localStorage hay app_state để đọc/ghi 3 dữ liệu này nữa.
const GUEST_CART_LS_KEY = 'kimshop_guest_cart_v1';
const GUEST_WISHLIST_LS_KEY = 'kimshop_guest_wishlist_v1';
const GUEST_VIEWED_LS_KEY = 'kimshop_guest_viewed_v1';
const GUEST_ORDER_IDS_LS_KEY = 'kimshop_guest_order_ids_v1';
const GUEST_ORDERS_LS_KEY = 'kimshop_guest_orders_v1';

const readLocalJSON = (key, fallback) => {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeLocalJSON = (key, value) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage không khả dụng (Safari riêng tư đầy dung lượng, v.v.) — bỏ qua.
  }
};

const clearGuestStorage = () => {
  writeLocalJSON(GUEST_CART_LS_KEY, []);
  writeLocalJSON(GUEST_WISHLIST_LS_KEY, []);
  writeLocalJSON(GUEST_VIEWED_LS_KEY, []);
};

// Chuẩn hóa 1 dòng cart_items từ Supabase về đúng shape mà App dùng khắp nơi
// ({ key, productId, variant, qty }), để cartItems/groupedCart... hoạt động
// giống hệt khi cart tới từ localStorage (khách) hay từ Supabase (đã đăng nhập).
const rowToCartItem = (row: any) => ({
  key: cartKey(row.product_id, row.variant || ''),
  productId: row.product_id,
  variant: row.variant || '',
  qty: row.qty,
});

/* ---------- Đồng bộ giỏ hàng/yêu thích/đã xem lên Supabase (chỉ khi đã đăng nhập) ---------- */
const upsertCartItemDb = async (userId: string, productId: string, variant: string, qty: number) => {
  const { error } = await supabase
    .from('cart_items')
    .upsert({ user_id: userId, product_id: productId, variant: variant || '', qty }, { onConflict: 'user_id,product_id,variant' });
  if (error) console.error('Đồng bộ giỏ hàng thất bại', error);
};

const deleteCartItemDb = async (userId: string, productId: string, variant: string) => {
  const { error } = await supabase
    .from('cart_items')
    .delete()
    .eq('user_id', userId).eq('product_id', productId).eq('variant', variant || '');
  if (error) console.error('Xóa giỏ hàng (DB) thất bại', error);
};

const addWishlistItemDb = async (userId: string, productId: string) => {
  const { error } = await supabase
    .from('wishlist_items')
    .upsert({ user_id: userId, product_id: productId }, { onConflict: 'user_id,product_id' });
  if (error) console.error('Đồng bộ yêu thích thất bại', error);
};

const removeWishlistItemDb = async (userId: string, productId: string) => {
  const { error } = await supabase
    .from('wishlist_items')
    .delete()
    .eq('user_id', userId).eq('product_id', productId);
  if (error) console.error('Xóa yêu thích (DB) thất bại', error);
};

const touchViewedProductDb = async (userId: string, productId: string) => {
  const { error } = await supabase
    .from('viewed_products')
    .upsert({ user_id: userId, product_id: productId, viewed_at: new Date().toISOString() }, { onConflict: 'user_id,product_id' });
  if (error) { console.error('Đồng bộ sản phẩm đã xem thất bại', error); return; }
  // Giữ tối đa 20 sản phẩm đã xem gần nhất, dọn bớt các dòng cũ hơn.
  const { data: rows } = await supabase
    .from('viewed_products').select('id').eq('user_id', userId).order('viewed_at', { ascending: false });
  const staleIds = (rows || []).slice(20).map((r: any) => r.id);
  if (staleIds.length) await supabase.from('viewed_products').delete().in('id', staleIds);
};
const todayStr = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};
// Dùng cho các timestamptz tải từ Supabase (vd product_reviews.created_at) —
// giữ cùng định dạng DD-MM-YYYY với todayStr() để hiển thị nhất quán.
const formatDateDMY = (iso:string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};
const nowTimeStr = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${todayStr()}`;
};
const addDays = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};

const STATUS_STYLES = {
  'Chờ thanh toán': 'bg-amber-50 text-amber-600',
  'Đã lấy hàng': 'bg-sky-50 text-sky-700',
  'Vận chuyển': 'bg-blue-50 text-blue-600',
  'Đã giao hàng': 'bg-emerald-50 text-emerald-700',
  'Chờ giao hàng': 'bg-orange-50 text-[#EE4D2D]',
  'Hoàn thành': 'bg-emerald-50 text-emerald-600',
  'Đã hủy': 'bg-gray-100 text-gray-500',
  'Trả hàng/Hoàn tiền': 'bg-rose-50 text-rose-600',
};

const SELLER_NEXT_STATUSES = {
  'Chờ thanh toán': ['Chờ giao hàng', 'Đã hủy'],
  'Chờ giao hàng': ['Đã lấy hàng', 'Đã hủy'],
  'Đã lấy hàng': ['Vận chuyển'],
  'Vận chuyển': ['Đã giao hàng', 'Đã hủy', 'Trả hàng/Hoàn tiền'],
  'Đã giao hàng': ['Trả hàng/Hoàn tiền'],
  'Hoàn thành': ['Trả hàng/Hoàn tiền'],
};
const SELLER_MILESTONES = ['Chờ thanh toán', 'Chờ giao hàng', 'Đã lấy hàng', 'Vận chuyển', 'Đã giao hàng'];
const sellerStatusChoices = (status) => [
  ...SELLER_MILESTONES, ...(status === 'Hoàn thành' ? ['Hoàn thành'] : []),
  'Đã hủy', 'Trả hàng/Hoàn tiền',
];
const sellerStatusLabel = (status) => ({
  'Chờ thanh toán': 'Đơn hàng đã được đặt',
  'Chờ giao hàng': 'Người bán đang chuẩn bị hàng',
  'Đã lấy hàng': 'Đơn vị vận chuyển lấy hàng thành công',
  'Vận chuyển': 'Đơn hàng sẽ sớm được giao, vui lòng chú ý điện thoại',
  'Đã giao hàng': 'Giao hàng thành công',
  'Hoàn thành': 'Người mua đã xác nhận nhận hàng',
})[status] || status;

const CARRIERS = ['SPX Express', 'Giao Hàng Nhanh', 'Ninja Van', 'VNPost Nhanh', 'J&T Express', 'GHN - Hàng Cồng Kềnh'];

// Nhãn tab cho Kênh Người Bán, ánh xạ sang trạng thái đơn hàng nội bộ
const SELLER_ORDER_TABS = [
  { key: 'TatCa', label: 'Tất cả', status: null },
  { key: 'ChoXacNhan', label: 'Chờ xác nhận', status: 'Chờ thanh toán' },
  { key: 'ChoLayHang', label: 'Chờ lấy hàng', status: 'Chờ giao hàng' },
  { key: 'DangGiao', label: 'Đang giao', status: ['Đã lấy hàng', 'Vận chuyển'] },
  { key: 'DaGiao', label: 'Đã giao', status: ['Đã giao hàng', 'Hoàn thành'] },
  { key: 'DonHuy', label: 'Đơn Hủy', status: 'Đã hủy' },
  { key: 'TraHang', label: 'Trả hàng/Hoàn tiền', status: 'Trả hàng/Hoàn tiền' },
];

// Cấu trúc menu Kênh Người Bán
const SELLER_MENU = [
  {
    group: 'Quản Lý Đơn Hàng',
    items: [
      { key: 'orders', label: 'Tất cả' },
      { key: 'bulkShipping', label: 'Giao Hàng Loạt', icon: Truck },
      { key: 'handover', label: 'Bàn Giao Đơn Hàng', icon: Truck },
      { key: 'returns', label: 'Đơn Trả hàng/Hoàn tiền hoặc Đơn hủy', icon: RotateCcw },
      { key: 'placeholder', label: 'Cài Đặt Vận Chuyển', icon: Settings },
    ],
  },
  {
    group: 'Quản Lý Sản Phẩm',
    items: [
      { key: 'products', label: 'Tất Cả Sản Phẩm' },
      { key: 'addProduct', label: 'Thêm Sản Phẩm' },
      { key: 'bulkImport', label: 'Thêm Hàng Loạt', icon: Package },
      { key: 'variantQtyVouchers', label: 'Mua Nhiều Giảm Giá', icon: Package },
      { key: 'placeholder', label: 'Sản phẩm tiêu chuẩn', icon: Package },
      { key: 'placeholder', label: 'Công cụ Tối ưu AI', icon: Sparkles },
    ],
  },
  {
    group: 'Kênh Marketing',
    items: [
      { key: 'flashSaleAdmin', label: 'Flash Sale Của Shop', icon: Zap },
      { key: 'vouchers', label: 'Voucher', icon: Wallet },
    ],
  },
  {
    group: 'Chăm Sóc Khách Hàng',
    items: [
      { key: 'chat', label: 'Quản Lý Chat', icon: MessageCircle },
      { key: 'reviews', label: 'Quản Lý Đánh Giá' },
    ],
  },
  {
    group: 'Tài Chính',
    items: [
      { key: 'finance', label: 'Doanh Thu' },
      { key: 'wallet', label: 'Số dư TK Shopee Mini', icon: Wallet },
      { key: 'bankAccounts', label: 'Tài Khoản Ngân Hàng', icon: CreditCard },
    ],
  },
  {
    group: 'Dữ Liệu',
    items: [
      { key: 'analytics', label: 'Phân Tích Bán Hàng' },
      { key: 'placeholder', label: 'Hiệu Quả Hoạt Động', icon: TrendingUp },
    ],
  },
];

function StarRating({ value, size = 12, showValue = false }) {
  const stars = [1, 2, 3, 4, 5];
  return (
    <span className="inline-flex items-center gap-0.5">
      {stars.map((s) => (
        <Star
          key={s}
          size={size}
          className={s <= Math.round(value) ? 'fill-[#EE4D2D] text-[#EE4D2D]' : 'fill-gray-200 text-gray-200'}
        />
      ))}
      {showValue && <span className="ml-1 text-gray-500">{value.toFixed(1)}</span>}
    </span>
  );
}

function EmptyState({ icon, text }) {
  return (
    <div className="bg-white p-12 text-center text-gray-400 space-y-2 rounded-sm">
      <div className="flex justify-center">{icon}</div>
      <div>{text}</div>
    </div>
  );
}

/* ===================== TRẢI NGHIỆM ẢNH SẢN PHẨM (GALLERY) ===================== */

// Ảnh chính + dải thumbnail trên trang Chi Tiết Sản Phẩm. `mainRef` được giữ
// nguyên gắn vào <img> đang hiển thị để hiệu ứng "bay vào giỏ hàng" hiện có
// (flyToCart) tiếp tục hoạt động không đổi.
function ProductGallery({ images, alt, mainRef, activeIndex, onSelect, onOpenLightbox }) {
  const active = images[activeIndex] || images[0] || '';
  return (
    <div>
      <button
        type="button"
        onClick={() => active && onOpenLightbox(activeIndex)}
        className="block w-full relative group overflow-hidden md:rounded-xl"
        aria-label="Xem ảnh lớn"
      >
        {active ? (
          <img
            ref={mainRef}
            src={directProductImage(active, 640)}
            alt={alt}
            loading="eager"
            fetchPriority="high"
            className="w-full aspect-square object-contain bg-white md:h-72 md:aspect-auto md:object-cover md:rounded-xl md:border md:border-gray-100 md:shadow-sm"
          />
        ) : (
          <div ref={mainRef} className="w-full aspect-square md:h-72 md:aspect-auto md:rounded-xl md:border md:border-gray-100 bg-gray-50 flex items-center justify-center text-gray-300">
            <ImagePlus size={32} />
          </div>
        )}
        {active && (
          <span className="absolute bottom-2 right-2 bg-black/50 text-white text-[10px] px-2 py-1 rounded-full flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
            <ZoomIn size={12} /> Xem lớn
          </span>
        )}
      </button>
      {images.length > 1 && (
        <div className="flex gap-1.5 md:gap-2 overflow-x-auto pt-2 pb-1 px-3 md:px-0">
          {images.map((src, i) => (
            <button
              key={src + i}
              type="button"
              onClick={() => onSelect(i)}
              className={`w-12 h-12 md:w-14 md:h-14 flex-shrink-0 rounded-lg overflow-hidden border-2 transition-colors ${i === activeIndex ? 'border-[#EE4D2D]' : 'border-gray-100 hover:border-gray-300'}`}
              aria-label={`Ảnh ${i + 1}`}
            >
              <img src={directProductImage(src, 320)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Lightbox toàn màn hình: next/prev, thumbnail, vuốt (mobile), pinch-zoom /
// double-tap zoom (mobile), kéo-để-pan khi đã zoom, lăn chuột để zoom + kéo
// chuột để pan (desktop), vuốt xuống hoặc bấm nền tối để đóng, phím Esc/←/→.
function ImageLightbox({ images, index, onIndexChange, onClose, alt }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragY, setDragY] = useState(0);
  const g = useRef<any>({});

  useEffect(() => { setScale(1); setPos({ x: 0, y: 0 }); setDragY(0); }, [index]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && images.length > 1) onIndexChange((index + 1) % images.length);
      else if (e.key === 'ArrowLeft' && images.length > 1) onIndexChange((index - 1 + images.length) % images.length);
    };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener('keydown', onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, images.length]);

  const clampScale = (s) => Math.min(4, Math.max(1, s));
  const goto = (i) => onIndexChange(((i % images.length) + images.length) % images.length);
  const dist2 = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  const onTouchStart = (e) => {
    if (e.touches.length === 2) {
      g.current = { ...g.current, pinch: true, startDist: dist2(e.touches), startScale: scale };
    } else if (e.touches.length === 1) {
      g.current = {
        ...g.current, pinch: false, moved: false, axis: null,
        startX: e.touches[0].clientX, startY: e.touches[0].clientY,
        baseX: pos.x, baseY: pos.y,
      };
    }
  };

  const onTouchMove = (e) => {
    if (g.current.pinch && e.touches.length === 2) {
      e.preventDefault();
      setScale(clampScale(g.current.startScale * (dist2(e.touches) / g.current.startDist)));
      return;
    }
    if (e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - g.current.startX;
    const dy = e.touches[0].clientY - g.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) g.current.moved = true;
    if (scale > 1) {
      e.preventDefault();
      setPos({ x: g.current.baseX + dx, y: g.current.baseY + dy });
      return;
    }
    if (!g.current.axis && g.current.moved) g.current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (g.current.axis === 'x') setPos({ x: dx, y: 0 });
    else if (g.current.axis === 'y' && dy > 0) setDragY(dy);
  };

  const onTouchEnd = () => {
    if (g.current.pinch) {
      g.current.pinch = false;
      if (scale <= 1.05) { setScale(1); setPos({ x: 0, y: 0 }); }
      return;
    }
    if (scale > 1) return;
    if (!g.current.moved) {
      const now = Date.now();
      const isDouble = now - (g.current.lastTap || 0) < 300;
      g.current.lastTap = now;
      if (isDouble) setScale((s) => (s > 1 ? 1 : 2.5));
      return;
    }
    if (g.current.axis === 'y') {
      if (dragY > 100) onClose();
      else setDragY(0);
    } else if (g.current.axis === 'x') {
      const dx = pos.x;
      if (Math.abs(dx) > 60 && images.length > 1) goto(dx < 0 ? index + 1 : index - 1);
      setPos({ x: 0, y: 0 });
    }
    g.current.axis = null;
  };

  const onMouseDown = (e) => {
    if (scale <= 1) return;
    g.current.dragging = true;
    g.current.startX = e.clientX; g.current.startY = e.clientY;
    g.current.baseX = pos.x; g.current.baseY = pos.y;
  };
  const onMouseMove = (e) => {
    if (!g.current.dragging) return;
    setPos({ x: g.current.baseX + (e.clientX - g.current.startX), y: g.current.baseY + (e.clientY - g.current.startY) });
  };
  const endDrag = () => { g.current.dragging = false; };
  const onWheel = (e) => {
    e.preventDefault();
    setScale((s) => clampScale(s + (e.deltaY < 0 ? 0.25 : -0.25)));
  };
  const toggleZoomClick = () => setScale((s) => (s > 1 ? 1 : 2.5));
  const closeIfBackground = (e) => { if (e.target === e.currentTarget) onClose(); };

  const current = images[index];
  const backdropOpacity = Math.max(0.4, 1 - dragY / 300);

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col select-none"
      style={{ backgroundColor: `rgba(0,0,0,${backdropOpacity})` }}
      onClick={closeIfBackground}
    >
      <div className="flex items-center justify-between px-4 py-3 text-white/90 flex-shrink-0" onClick={closeIfBackground}>
        <span className="text-xs font-medium tracking-wide">{images.length > 1 ? `${index + 1} / ${images.length}` : ''}</span>
        <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 active:bg-white/20 transition-colors" aria-label="Đóng">
          <X size={22} />
        </button>
      </div>

      <div
        className="flex-1 relative overflow-hidden flex items-center justify-center"
        style={{ touchAction: 'none' }}
        onClick={closeIfBackground}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        onWheel={onWheel}
        onDoubleClick={toggleZoomClick}
      >
        {images.length > 1 && (
          <>
            <button
              onClick={(e) => { e.stopPropagation(); goto(index - 1); }}
              className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
              aria-label="Ảnh trước"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); goto(index + 1); }}
              className="absolute right-2 sm:right-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
              aria-label="Ảnh sau"
            >
              <ChevronRight size={18} />
            </button>
          </>
        )}
        {current ? (
          <img
            src={current}
            alt={alt}
            draggable={false}
            className={`max-h-full max-w-full ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
            style={{
              objectFit: 'contain',
              transform: `translate(${pos.x}px, ${pos.y + dragY}px) scale(${scale})`,
              transition: g.current.pinch || g.current.dragging ? 'none' : 'transform 0.2s ease-out',
              maxHeight: 'calc(100% - 4px)',
              maxWidth: 'calc(100% - 4px)',
            }}
          />
        ) : (
          <div className="text-white/50 text-sm flex flex-col items-center gap-2">
            <ImagePlus size={32} />
            Chưa có ảnh
          </div>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex-shrink-0 px-3 py-3 overflow-x-auto" onClick={closeIfBackground}>
          <div className="flex gap-2 justify-center min-w-min mx-auto w-max">
            {images.map((src, i) => (
              <button
                key={src + i}
                onClick={(e) => { e.stopPropagation(); goto(i); }}
                className={`w-12 h-12 rounded-md overflow-hidden flex-shrink-0 border-2 transition-colors ${i === index ? 'border-[#EE4D2D]' : 'border-transparent opacity-60 hover:opacity-100'}`}
                aria-label={`Ảnh ${i + 1}`}
              >
                <img src={directProductImage(src, 320)} alt="" className="w-full h-full object-cover" draggable={false} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================== APP CHÍNH ============================== */

const KIMSHOP_HOME_DB='kimshop_local_v1';
const KIMSHOP_HOME_STORE='storefront';
const KIMSHOP_HOME_KEY='default-home-v6';
function openKimshopHomeDb():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(KIMSHOP_HOME_DB,1);
    req.onupgradeneeded=()=>{ if(!req.result.objectStoreNames.contains(KIMSHOP_HOME_STORE)) req.result.createObjectStore(KIMSHOP_HOME_STORE); };
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
async function readKimshopHomeCacheEntry():Promise<{savedAt:number;products:any[]}>{
  try{
    const db=await openKimshopHomeDb();
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(KIMSHOP_HOME_STORE,'readonly');
      const r=tx.objectStore(KIMSHOP_HOME_STORE).get(KIMSHOP_HOME_KEY);
      r.onsuccess=()=>resolve({savedAt:Number(r.result?.savedAt||0),products:Array.isArray(r.result?.products)?r.result.products:[]});
      r.onerror=()=>reject(r.error); tx.oncomplete=()=>db.close();
    });
  }catch{return {savedAt:0,products:[]};}
}
async function readKimshopHomeCache():Promise<any[]>{
  return (await readKimshopHomeCacheEntry()).products;
}
function kimshopStorefrontQueryKey(categoryId:string,search:string,sortBy:string){
  return 'query:v6:'+encodeURIComponent(categoryId||'all')+':'+encodeURIComponent((search||'').trim().toLowerCase())+':'+encodeURIComponent(sortBy||'popular');
}
function kimshopSortCachedProducts(products:any[],sortBy:string){
  const rows=[...(products||[])];
  const sold=(p:any)=>Number(p?.sold ?? p?.soldCount ?? p?.sold_count ?? p?.sales ?? 0);
  const price=(p:any)=>Number(p?.price ?? p?.minPrice ?? p?.min_price ?? 0);
  const rating=(p:any)=>Number(p?.rating ?? p?.averageRating ?? p?.average_rating ?? 0);
  const created=(p:any)=>String(p?.createdAt ?? p?.created_at ?? p?.id ?? '');
  rows.sort((a:any,b:any)=>{
    if(sortBy==='popular') return sold(b)-sold(a);
    if(sortBy==='newest') return created(b).localeCompare(created(a));
    if(sortBy==='priceAsc') return price(a)-price(b);
    if(sortBy==='priceDesc') return price(b)-price(a);
    if(sortBy==='rating') return rating(b)-rating(a);
    return 0;
  });
  return rows;
}
async function readKimshopStorefrontQueryCache(categoryId:string,search:string,sortBy:string):Promise<any>{
  try{
    const db=await openKimshopHomeDb();
    const key=kimshopStorefrontQueryKey(categoryId,search,sortBy);
    const found:any = await new Promise((resolve,reject)=>{
      const tx=db.transaction(KIMSHOP_HOME_STORE,'readonly');
      const r=tx.objectStore(KIMSHOP_HOME_STORE).get(key);
      r.onsuccess=()=>resolve(r.result||null); r.onerror=()=>reject(r.error); tx.oncomplete=()=>db.close();
    });
    if(found && Array.isArray(found?.products) && found.products.length>0) return found;
    // [EGRESS V6] empty/malformed cache = MISS; fetch fresh rows instead.
    const homeEntry=await readKimshopHomeCacheEntry();
    const home=homeEntry.products;
    if(home.length){
      const cat=categoryId||'all';
      const q=(search||'').trim().toLowerCase();
      let local=home.filter((p:any)=>cat==='all' || p?.categoryId===cat || p?.category_id===cat || p?.category?.id===cat);
      if(q) local=local.filter((p:any)=>String(p?.name||'').toLowerCase().includes(q));
      if(!local.length) local=[...home];
      local=kimshopSortCachedProducts(local,sortBy||'popular');
      return {savedAt:homeEntry.savedAt,products:local,total:local.length,hasMore:true};
    }
    return null;
  }catch{return null;}
}
async function writeKimshopStorefrontQueryCache(categoryId:string,search:string,sortBy:string,products:any[],total:number,hasMore:boolean){
  if(!products?.length) return;
  try{
    const db=await openKimshopHomeDb();
    const key=kimshopStorefrontQueryKey(categoryId,search,sortBy);
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(KIMSHOP_HOME_STORE,'readwrite');
      tx.objectStore(KIMSHOP_HOME_STORE).put({savedAt:Date.now(),products,total,hasMore},key);
      tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error);
    });
    db.close();
  }catch{}
}

async function writeKimshopHomeCache(products:any[], preserveSavedAt=false){
  if(!products.length) return;
  try{
    const existingEntry=await readKimshopHomeCacheEntry();
    const byId=new Map((existingEntry.products||[]).map((p:any)=>[p.id,p]));
    products.forEach((p:any)=>{ if(p?.id!=null) byId.set(p.id,p); });
    const merged=Array.from(byId.values());
    const savedAt=preserveSavedAt && existingEntry.savedAt ? existingEntry.savedAt : Date.now();
    const db=await openKimshopHomeDb();
    await new Promise<void>((resolve,reject)=>{ const tx=db.transaction(KIMSHOP_HOME_STORE,'readwrite'); tx.objectStore(KIMSHOP_HOME_STORE).put({savedAt,products:merged},KIMSHOP_HOME_KEY); tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); });
    db.close();
  }catch{}
}

const KIMSHOP_ORDERS_DB='kimshop_orders_local_v1';
const KIMSHOP_ORDERS_STORE='orders';
function openKimshopOrdersDb():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(KIMSHOP_ORDERS_DB,1);
    req.onupgradeneeded=()=>{ if(!req.result.objectStoreNames.contains(KIMSHOP_ORDERS_STORE)) req.result.createObjectStore(KIMSHOP_ORDERS_STORE); };
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
async function readKimshopOrdersCache(userId:string):Promise<any[]>{
  try{ const db=await openKimshopOrdersDb(); return await new Promise((resolve,reject)=>{ const tx=db.transaction(KIMSHOP_ORDERS_STORE,'readonly'); const r=tx.objectStore(KIMSHOP_ORDERS_STORE).get('buyer:'+userId); r.onsuccess=()=>resolve(Array.isArray(r.result?.orders)?r.result.orders:[]); r.onerror=()=>reject(r.error); tx.oncomplete=()=>db.close(); }); }catch{return [];}
}
async function writeKimshopOrdersCache(userId:string,orders:any[]){
  try{ const db=await openKimshopOrdersDb(); await new Promise<void>((resolve,reject)=>{ const tx=db.transaction(KIMSHOP_ORDERS_STORE,'readwrite'); tx.objectStore(KIMSHOP_ORDERS_STORE).put({savedAt:Date.now(),orders},'buyer:'+userId); tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); }); db.close(); }catch{}
}

const KIMSHOP_DETAIL_DB='kimshop_product_detail_v1';
const KIMSHOP_DETAIL_STORE='details';
function openKimshopDetailDb():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(KIMSHOP_DETAIL_DB,1);
    req.onupgradeneeded=()=>{ if(!req.result.objectStoreNames.contains(KIMSHOP_DETAIL_STORE)) req.result.createObjectStore(KIMSHOP_DETAIL_STORE); };
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
async function readKimshopProductDetailCache(productId:string):Promise<{savedAt:number;product:any}|null>{
  if(!productId) return null;
  try{
    const db=await openKimshopDetailDb();
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(KIMSHOP_DETAIL_STORE,'readonly');
      const r=tx.objectStore(KIMSHOP_DETAIL_STORE).get(String(productId));
      r.onsuccess=()=>resolve(r.result?.product?{savedAt:Number(r.result.savedAt||0),product:r.result.product}:null); r.onerror=()=>reject(r.error); tx.oncomplete=()=>db.close();
    });
  }catch{return null;}
}
async function writeKimshopProductDetailCache(productId:string,product:any){
  if(!productId || !product) return;
  try{
    const db=await openKimshopDetailDb();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(KIMSHOP_DETAIL_STORE,'readwrite');
      tx.objectStore(KIMSHOP_DETAIL_STORE).put({savedAt:Date.now(),product},String(productId));
      tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error);
    });
    db.close();
  }catch{}
}


async function clearKimshopProductCaches(productId?:string){
  // Sau khi thêm/sửa/xoá sản phẩm, cache trang chủ (2 giờ) và cache chi tiết
  // (5 phút) trong IndexedDB vẫn giữ giá/dữ liệu cũ khiến tải lại trang vẫn
  // thấy giá cũ một lúc lâu. Xoá các cache này ngay khi ghi thành công.
  try{ const db=await openKimshopHomeDb(); await new Promise<void>((resolve)=>{ const tx=db.transaction(KIMSHOP_HOME_STORE,'readwrite'); tx.objectStore(KIMSHOP_HOME_STORE).clear(); tx.oncomplete=()=>resolve(); tx.onerror=()=>resolve(); }); db.close(); }catch{}
  try{ const db=await openKimshopDetailDb(); await new Promise<void>((resolve)=>{ const tx=db.transaction(KIMSHOP_DETAIL_STORE,'readwrite'); if(productId) tx.objectStore(KIMSHOP_DETAIL_STORE).delete(String(productId)); else tx.objectStore(KIMSHOP_DETAIL_STORE).clear(); tx.oncomplete=()=>resolve(); tx.onerror=()=>resolve(); }); db.close(); }catch{}
}

function mergeStorefrontProductsPreserveImages(prev:any[], incoming:any[]){
  const byId=new Map((prev||[]).map((p:any)=>[p.id,p]));
  for(const next of (incoming||[])){
    const old:any=byId.get(next.id);
    if(!old){ byId.set(next.id,next); continue; }
    const merged:any={...old,...next};
    const nextImage=String(next?.image||'');
    const oldImage=String(old?.image||'');
    if((!nextImage || nextImage.startsWith('data:')) && oldImage && !oldImage.startsWith('data:')) merged.image=old.image;
    const nextImages=Array.isArray(next?.images)?next.images.filter((x:any)=>String(x||'')&&!String(x).startsWith('data:')):[];
    const oldImages=Array.isArray(old?.images)?old.images.filter((x:any)=>String(x||'')&&!String(x).startsWith('data:')):[];
    if(!nextImages.length && oldImages.length) merged.images=oldImages;
    byId.set(next.id,merged);
  }
  return Array.from(byId.values());
}

export default function App() {
  // Dữ liệu lõi
  const [products, setProducts] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>(() => readLocalJSON(GUEST_ORDERS_LS_KEY, []));
  const [storefrontTotal, setStorefrontTotal] = useState(0);
  const [storefrontLoading, setStorefrontLoading] = useState(false);
  const [storefrontHasMore, setStorefrontHasMore] = useState(true);
  const storefrontMetaRef = useRef<{shops:any[];categories:any[]}|null>(null);
  const storefrontQueryGenRef = useRef(0);
  const storefrontReadyRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement|null>(null);
  // Khởi tạo từ localStorage cho KHÁCH (chưa đăng nhập) để F5 không mất giỏ
  // hàng/yêu thích/đã xem. Nếu có phiên đăng nhập, loadUserSession() sẽ nạp
  // đè lại từ Supabase ngay sau khi mount (xem useEffect bên dưới).
  const [cart, setCart] = useState<any[]>(() => readLocalJSON(GUEST_CART_LS_KEY, []));
  const [wishlist, setWishlist] = useState<any[]>(() => readLocalJSON(GUEST_WISHLIST_LS_KEY, []));
  const [viewedProducts, setViewedProducts] = useState<any[]>(() => readLocalJSON(GUEST_VIEWED_LS_KEY, []));

  // Tài khoản / phân quyền
  const [users, setUsers] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState(null); // null = khách (guest)
  const [shops, setShops] = useState<any[]>([]);
  const [sellerApplications, setSellerApplications] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]); // Danh mục sản phẩm thật (bảng categories, xem 0006_categories.sql)
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [allUsers, setAllUsers] = useState<any[]>([]); // chỉ Admin nạp danh sách này (trang Quản Lý Người Dùng)
  const [voucherDraft, setVoucherDraft] = useState<any>(null); // null = không mở form; object = đang tạo/sửa
  const [savingVoucher, setSavingVoucher] = useState(false);
  const [voucherUsageHistory, setVoucherUsageHistory] = useState<any[]>([]);
  const [guestOrderIds, setGuestOrderIds] = useState<any[]>(() => readLocalJSON(GUEST_ORDER_IDS_LS_KEY, [])); // đơn guest được nhớ cục bộ trên đúng máy/trình duyệt này
  const [authModal, setAuthModal] = useState(null); // null | 'login' | 'register' | 'apply'
  const [chatTarget, setChatTarget] = useState<{shopId?:string;buyerId?:string;orderId?:string;label?:string}|null>(null);
  const [authForm, setAuthForm] = useState({ username: '', password: '', name: '', phone: '' });
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [applyForm, setApplyForm] = useState({ shopName: '', phone: '', address: '', category: CATEGORIES[1] });
  const [profileDraft, setProfileDraft] = useState({ name: '', phone: '' });
  const [addressDraft, setAddressDraft] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null); // { title, message, confirmLabel, danger, onConfirm }
  // UI-only, không phải business logic: điều khiển drawer sidebar Kênh Người
  // Bán trên mobile (đóng mặc định, mở bằng nút hamburger trong header).
  const [sellerDrawerOpen, setSellerDrawerOpen] = useState(false);

  // Điều hướng
  const [view, setView] = useState('buyer'); // buyer | seller
  const [buyerPage, setBuyerPage] = useState('home'); // home | product | cart | checkout | purchase | wishlist
  // overview | products | addProduct | orders | bulkShipping | handover | returns | reviews | finance | analytics | placeholder
  const [sellerPage, setSellerPage] = useState('overview');
  const [placeholderLabel, setPlaceholderLabel] = useState('');

  // Trang chủ / danh mục
  const [selectedCategory, setSelectedCategory] = useState('all'); // 'all' hoặc categories[].id
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [sortBy, setSortByState] = useState(() => {
    if (typeof window === 'undefined') return 'popular';
    try {
      const saved = window.localStorage.getItem('kimshop_home_sort_v1');
      return ['popular','newest','rating','priceAsc','priceDesc'].includes(saved || '') ? saved : 'popular';
    } catch {
      return 'popular';
    }
  });
  const setSortBy = (value: string) => {
    setSortByState(value);
    try { window.localStorage.setItem('kimshop_home_sort_v1', value); } catch {}
  };

  // Banner trang chủ (chỉnh sửa từ Kênh Người Bán > Banner Trang Chủ, chỉ
  // admin). Nguồn sự thật thật sự là bảng public.homepage_banners trên
  // Supabase (xem src/homepageBanner.ts + supabase/migrations/
  // 0006_homepage_banners.sql) — KHÔNG còn hardcode ở đây nữa. `homepageBanner`
  // là dữ liệu đọc trực tiếp cho Trang Chủ (null = không có banner active nào,
  // ẩn hẳn khối banner); `bannerDraft` là form admin đang chỉnh.
  const [homepageBanner, setHomepageBanner] = useState<HomepageBanner | null>(null);
  const [bannerDraft, setBannerDraft] = useState<HomepageBannerDraft>(emptyBannerDraft());
  const [bannerDraftLoaded, setBannerDraftLoaded] = useState(false);
  const [savingBanner, setSavingBanner] = useState(false);

  // Chi tiết sản phẩm
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [productDetailLoading, setProductDetailLoading] = useState(false);
  const detailRequestIdRef = useRef(0);
  const productDetailCacheRef = useRef(new Map<string, { product: any; cachedAt: number }>());
  const PRODUCT_DETAIL_CACHE_TTL = 5 * 60 * 1000;
  // Lựa chọn hiện tại theo từng NHÓM phân loại ở trang chi tiết (VD {"Màu":["trắng","đen"],
  // "Phân Loại":["vỏ","xương"]}) — cho phép chọn NHIỀU giá trị trong CÙNG 1 nhóm cùng lúc
  // (multi-select: bấm 1 giá trị => chọn, bấm lại => bỏ chọn). Sản phẩm có danh sách phân loại
  // PHẲNG kiểu cũ (không có attributes) dùng chung cấu trúc này với 1 nhóm ảo
  // VARIANT_FLAT_GROUP. Không còn "selectedVariant" (string, chọn đúng 1 tổ hợp) như trước —
  // addToCart/Mua Ngay giờ nhận DANH SÁCH mọi tổ hợp THẬT đã chọn (selectedRealVariants /
  // purchasableSelectedVariants bên dưới), mỗi tổ hợp là 1 dòng giỏ hàng/đơn hàng riêng.
  const [selectedAttrs, setSelectedAttrs] = useState<Record<string, string[]>>({});
  const [selectedQty, setSelectedQty] = useState(1);
  // Compact per-variant quantity UX (CLAUDE-VARIANT-QTY-COMPACT-TASK.md): `qtyDraft` giữ
  // chuỗi đang gõ dở của ô Số lượng chính (cho phép TẠM RỖNG khi backspace), khác với
  // `selectedQty` (giá trị đã commit, dùng để tính toán). `variantQtyMap` là số lượng riêng
  // từng real variant khi có >= 2 tổ hợp được chọn cùng lúc; `variantQtyDraftMap` giữ chuỗi
  // đang gõ dở tương ứng cho từng dòng.
  const [qtyDraft, setQtyDraft] = useState<string | null>(null);
  const [variantQtyMap, setVariantQtyMap] = useState<Record<string, number>>({});
  const [variantQtyDraftMap, setVariantQtyDraftMap] = useState<Record<string, string>>({});

  // Giỏ hàng
  const [isCartHoverOpen, setIsCartHoverOpen] = useState(false);
  const [selectedCartIds, setSelectedCartIds] = useState([]);
  const [cartBump, setCartBump] = useState(false);
  const [variantQtyPromos, setVariantQtyPromos] = useState<VariantQtyPromo[]>([]);

  useEffect(() => {
    let alive = true;
    supabase.from('vouchers')
      .select('id,discount_value,min_variant_qty,starts_at,ends_at,is_active,usage_limit,used_count,applicable_product_ids')
      .eq('discount_type', 'variant_qty_fixed')
      .eq('is_active', true)
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) { console.error('Không tải được giá mua nhiều', error); setVariantQtyPromos([]); return; }
        setVariantQtyPromos((data || []) as VariantQtyPromo[]);
      });
    return () => { alive = false; };
  }, []);
  const cartIconRef = useRef(null);
  const productImgRef = useRef(null);
  // Gallery/Lightbox ảnh sản phẩm (chỉ trạng thái hiển thị — không đụng dữ liệu)
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Mua Ngay (bỏ qua giỏ hàng, đi thẳng tới Thanh Toán)
  const [buyNowItem, setBuyNowItem] = useState(null); // { productId, variant, qty }
  // Mua Ngay cho NHIỀU tổ hợp variant đã chọn cùng lúc (UX multi-select ở trang chi tiết).
  // Khi có giá trị (mảng không rỗng), checkoutItems ưu tiên dùng mảng này thay vì buyNowItem
  // đơn lẻ. Sản phẩm không có variant vẫn dùng buyNowItem đơn lẻ như trước.
  const [buyNowItems, setBuyNowItems] = useState<{ productId: string; variant: string; qty: number }[] | null>(null);

  // Đơn mua (phía người mua)
  const [purchaseTab, setPurchaseTab] = useState('TatCa');
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [reviewOrderId, setReviewOrderId] = useState(null);
  const [reviewStars, setReviewStars] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  // Thanh toán
  const [checkoutInfo, setCheckoutInfo] = useState({ name: '', phone: '', address: '', payment: 'cod', note: '', voucher: '' });
  // Giá trị nháp đang gõ dở cho ô số lượng ở trang checkout (theo item.key) — cho phép
  // để trống tạm thời khi người dùng xoá số cũ để gõ số mới, không ép chọn hết/chuẩn hoá
  // ngay khi đang gõ. Chỉ chuẩn hoá (min/integer/clamp tồn kho) khi blur hoặc Enter.
  const [checkoutQtyDrafts, setCheckoutQtyDrafts] = useState<Record<string, string>>({});
  const [placingOrder, setPlacingOrder] = useState(false);
  // [TASK 3A] Khoá đồng bộ (ref) chống double-click/double-submit — setState là bất
  // đồng bộ nên chỉ check state `placingOrder` là không đủ an toàn nếu người dùng
  // bấm rất nhanh 2 lần liên tiếp trong cùng 1 tick trước khi React re-render.
  const placingOrderRef = useRef(false);
  // [TASK 3A] Lỗi đặt hàng — hiển thị NGAY TRÊN trang Thanh Toán (không chỉ toast,
  // vì toast tự biến mất sau ~2.6s) và giữ nguyên cho tới khi người dùng thử lại.
  const [checkoutError, setCheckoutError] = useState('');
  // [TASK 3A] Kết quả (order id/order_code/...) từ lần checkout_place_order thành
  // công gần nhất — CHỈ lưu lại để Task 3B dùng tiếp (màn hình thành công, điều
  // hướng trang, xoá giỏ hàng...). Task 3A không tự ý dùng giá trị này để làm gì khác.
  const [lastPlacedOrderResult, setLastPlacedOrderResult] = useState<any[] | null>(null);
  // [TASK 3B] Chỉ bật màn "Đặt hàng thành công" khi Task 3A đã xác nhận RPC
  // checkout_place_order trả về không lỗi (xem placeOrder). Task 3B không tự
  // gọi lại checkout_place_order lần nào — chỉ đọc lastPlacedOrderResult và làm
  // UI/điều hướng/dọn giỏ hàng sau đó.
  const [orderSuccessOpen, setOrderSuccessOpen] = useState(false);
  const [voucherMsg, setVoucherMsg] = useState('');
  // Kết quả xác thực voucher THẬT từ server (RPC preview_voucher) — chỉ để
  // hiển thị UI trước khi đặt hàng; checkout_place_order tự xác thực lại từ
  // đầu, không tin giá trị này. null = chưa áp mã nào.
  const [voucherResult, setVoucherResult] = useState<any>(null);
  const [checkingVoucher, setCheckingVoucher] = useState(false);
  // Gợi ý mã voucher (Task 2) — chỉ điều khiển hiển/ẩn dropdown gợi ý, KHÔNG
  // tự áp mã: danh sách mã lấy thẳng từ bảng vouchers thật (state `vouchers`,
  // xem loadAdminData/dbVoucherToUi), khách vẫn phải tự bấm "Áp dụng".
  const [showVoucherSuggestions, setShowVoucherSuggestions] = useState(false);

  // Người bán - đơn hàng
  const [sellerOrderTab, setSellerOrderTab] = useState('TatCa');
  const [sellerOrderSearchField, setSellerOrderSearchField] = useState('id');
  const [sellerOrderSearch, setSellerOrderSearch] = useState('');

  // Người bán - Giao Hàng Loạt
  const [pickupBatches, setPickupBatches] = useState([]);
  const [bulkSelectedIds, setBulkSelectedIds] = useState([]);
  const [bulkCarrierTab, setBulkCarrierTab] = useState('SPX Express');
  const [bulkOrderTypeTab, setBulkOrderTypeTab] = useState('thuong'); // thuong | hoatoc
  const [pickupDateChoice, setPickupDateChoice] = useState('');
  const dataReadyRef = useRef(false);
  const indexedDbHomeHydratedRef = useRef(false);
  useEffect(()=>{
    let dead=false;
    readKimshopHomeCache().then((cached:any[])=>{
      if(dead) return;
      indexedDbHomeHydratedRef.current=true;
      if(cached.length){
        setProducts((prev:any[])=>mergeStorefrontProductsPreserveImages(prev,cached));
        dataReadyRef.current=true;
        storefrontReadyRef.current=true;
        setStorefrontHasMore(true);
        setStorefrontLoading(false);
      }
    });
    return()=>{dead=true};
  },[]);
  useEffect(()=>{
    // Merge UI/detail updates into disk cache, but do NOT extend server freshness.
    if(products.length) void writeKimshopHomeCache(products, true);
  },[products]);
  // [PERF] Chống race condition: lần nạp catalog (products/shops/categories)
  // và nạp dữ liệu quản trị (orders/seller_applications/vouchers) gần đây
  // nhất luôn "thắng" — nếu một lần nạp cũ hơn (initial load nạp ảnh/biến
  // thể/đánh giá theo sau, hoặc refreshCatalog do realtime kích hoạt) vừa
  // xong SAU MỘT LẦN NẠP MỚI HƠN (do người dùng sửa/xoá sản phẩm, hoặc
  // realtime khác kích hoạt), kết quả cũ đó sẽ bị bỏ qua thay vì ghi đè lên
  // dữ liệu mới hơn đang hiển thị.
  const catalogGenRef = useRef(0);
  const adminGenRef = useRef(0);

  // Người bán - Bàn Giao Đơn Hàng
  const [handoverMethodTab, setHandoverMethodTab] = useState('pickup'); // pickup | dropoff
  const [handoverStatusTab, setHandoverStatusTab] = useState('cho'); // cho | da

  // Người bán - Trả hàng/Hoàn tiền/Hủy
  const [returnsTab, setReturnsTab] = useState('TatCa'); // TatCa | TraHang | DonHuy
  const [returnsSearch, setReturnsSearch] = useState('');

  // Người bán - Chi tiết đơn hàng
  const [viewingOrderId, setViewingOrderId] = useState(null);
  const [orderDetailBackTo, setOrderDetailBackTo] = useState('orders');
  const [orderNotes, setOrderNotes] = useState({});
  const [noteDraft, setNoteDraft] = useState('');

  // Người bán - quản lý sản phẩm (trang Thêm/Sửa)
  const [editingProduct, setEditingProduct] = useState(null);
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);
  const [showAIAssistant, setShowAIAssistant] = useState(false);
  const fileInputRef = useRef(null);
  // Gallery nhiều ảnh sản phẩm (tối đa MAX_PRODUCT_IMAGES): ô nhập link URL
  // để thêm thủ công 1 ảnh vào editingProduct.images (ngoài chọn file).
  const [imageUrlDraft, setImageUrlDraft] = useState('');
  // Biến thể (nhóm + tổ hợp) trong form Thêm/Sửa sản phẩm — editingProduct.variantGroups
  // ([{id,name,values[]}]) và editingProduct.variantCombos ([{key,attributes,price,
  // originalPrice,stock,sku,image,isActive}]) là state nháp; chỉ ghi thật xuống
  // product_variants lúc bấm Lưu (xem saveProduct).
  const [variantValueDraft, setVariantValueDraft] = useState<Record<string, string>>({});
  const [bulkComboForm, setBulkComboForm] = useState({ price: '', originalPrice: '', stock: '' });

  // Người bán - Tài Chính (Ví "Số dư TK Shopee Mini" + Tài Khoản Ngân Hàng)
  // financeShopId: chỉ dùng khi Admin chọn xem tài chính của 1 shop cụ thể
  // (Admin quản lý nhiều shop); Seller luôn chỉ xem đúng shop của mình (myShop.id).
  const [financeShopId, setFinanceShopId] = useState(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [walletBalance, setWalletBalance] = useState(null);
  const [walletLedger, setWalletLedger] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [bankAccountForm, setBankAccountForm] = useState(null); // null | { id, bankName, accountHolderName, accountNumber, branch, isDefault }
  const [revealedBankAccountId, setRevealedBankAccountId] = useState(null); // che số TK, chỉ hiện đủ khi chủ shop bấm xem
  const [withdrawForm, setWithdrawForm] = useState({ amount: '', bankAccountId: '', note: '' });
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);
  const [pendingWithdrawals, setPendingWithdrawals] = useState([]); // chỉ Admin nạp — toàn hệ thống
  const [adjustWalletForm, setAdjustWalletForm] = useState({ amount: '', note: '' }); // chỉ Admin

  // Thông báo
  const [toast, setToast] = useState('');
  const [unreadChats, setUnreadChats] = useState(0);
  const [pushWelcomeVisible, setPushWelcomeVisible] = useState(false);
  const [pushWelcomeBusy, setPushWelcomeBusy] = useState(false);
  const [pushWelcomeError, setPushWelcomeError] = useState('');
  const lastUnreadRef = useRef<{userId:string;count:number|null}>({userId:'',count:null});
  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  /* ---------- Tài khoản / phân quyền ---------- */
  // Dữ liệu mới nhất của người dùng đang đăng nhập (currentUser chỉ giữ id/tham chiếu ban đầu)
  const myUser = currentUser ? (users.find((u) => u.id === currentUser.id) || currentUser) : null;
  const myShop = currentUser ? shops.find((s) => s.ownerId === currentUser.id) : null;
  const openShopChat = (target: {shopId?:string;buyerId?:string;orderId?:string;label?:string} = {}) => {
    if (!currentUser?.id) { setAuthModal('login'); showToast('Đăng nhập để nhắn tin cho shop'); return; }
    if (target.label && !target.shopId) { showToast('Không xác định được shop để nhắn tin'); return; }
    if (target.shopId && !/^[0-9a-f-]{36}$/i.test(target.shopId)) { showToast('Không xác định được shop'); return; }
    setChatTarget(target);
  };
  useEffect(() => {
    const userId = currentUser?.id;
    if (!userId) { setUnreadChats(0); lastUnreadRef.current = {userId:'',count:null}; return; }
    if (lastUnreadRef.current.userId !== userId) lastUnreadRef.current = {userId,count:null};
    if (chatTarget) return;
    let stopped = false;
    const check = async () => {
      if (document.hidden) return;
      try {
        const {data} = await supabase.auth.getSession();
        if (!data.session?.access_token) return;
        const query = new URLSearchParams({action:'unread'});
        if (myShop?.id) query.set('shopId',myShop.id);
        const response = await fetch('/api/chat?' + query, {headers:{Authorization:'Bearer ' + data.session.access_token},cache:'no-store'});
        if (!response.ok) return;
        const count = Number((await response.json()).unread) || 0;
        if (stopped) return;
        if (lastUnreadRef.current.count !== null && count > lastUnreadRef.current.count) showToast('Bạn có tin nhắn mới. Nhấn vào biểu tượng chat để xem.');
        lastUnreadRef.current = {userId,count};
        setUnreadChats(count);
        if (count) void navigator.setAppBadge?.(count).catch(() => {});
        else void navigator.clearAppBadge?.().catch(() => {});
      } catch { /* Chat notification is best effort. */ }
    };
    void check();
    const timer = window.setInterval(check,30000);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('kimshop:chat-read',check);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange',check); window.removeEventListener('kimshop:chat-read',check); };
  }, [currentUser?.id,myShop?.id,!!chatTarget]);
  useEffect(() => {
    if (!currentUser?.id) return;
    if (new URLSearchParams(window.location.search).has('chat')) {
      setChatTarget({});
      const url = new URL(window.location.href);
      url.searchParams.delete('chat');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    if (!('serviceWorker' in navigator)) return;
    const onPushClick = (event: MessageEvent) => {
      if (event.data?.type === 'kimshop-open-chat') setChatTarget({});
    };
    navigator.serviceWorker.addEventListener('message', onPushClick);
    return () => navigator.serviceWorker.removeEventListener('message', onPushClick);
  }, [currentUser?.id]);
  useEffect(() => {
    if (!currentUser?.id) { setPushWelcomeVisible(false); return; }
    if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator) || Notification.permission !== 'default') return;
    const installed = Boolean((navigator as Navigator & {standalone?:boolean}).standalone) ||
      window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches;
    if (!installed) return;
    try { if (window.localStorage.getItem('kimshop-push-welcome:' + currentUser.id)) return; } catch {}
    const timer = window.setTimeout(() => setPushWelcomeVisible(true), 1200);
    return () => window.clearTimeout(timer);
  }, [currentUser?.id]);
  const dismissPushWelcome = () => {
    try { window.localStorage.setItem('kimshop-push-welcome:' + currentUser?.id, 'later'); } catch {}
    setPushWelcomeVisible(false);
  };
  const acceptPushWelcome = async () => {
    setPushWelcomeBusy(true);
    setPushWelcomeError('');
    try {
      await enablePushNotifications();
      try { window.localStorage.setItem('kimshop-push-welcome:' + currentUser?.id, 'enabled'); } catch {}
      setPushWelcomeVisible(false);
      showToast('Đã bật thông báo tin nhắn trên điện thoại');
    } catch (error:any) {
      setPushWelcomeError(error?.message || 'Không bật được thông báo. Vui lòng thử lại.');
    } finally { setPushWelcomeBusy(false); }
  };
  // Admin quản lý TẤT CẢ shop trong hệ thống; seller chỉ quản lý shop của chính mình
  const managedShopIds = myUser?.role === 'admin' ? shops.map((s) => s.id) : (myShop ? [myShop.id] : []);
  const myPendingApplication = currentUser ? sellerApplications.find((a) => a.userId === currentUser.id && a.status === 'pending') : null;

  // KIMSHOP: tự dọn đơn hàng quá 2 tháng khi Admin có phiên đăng nhập.
  // Để GIỮ NGUYÊN đánh giá, không hard-delete dòng orders: chỉ ẩn đơn bằng status='deleted'.
  // Chạy tối đa 1 lần / 6 giờ trên mỗi trình duyệt để tránh phát sinh egress không cần thiết.
  useEffect(() => {
    if (myUser?.role !== 'admin') return;
    let cancelled = false;
    (async () => {
      const markerKey = 'kimshop_admin_order_retention_cleanup_v2';
      try {
        const last = Number(window.localStorage.getItem(markerKey) || 0);
        if (last && Date.now() - last < 6 * 60 * 60 * 1000) return;
        window.localStorage.setItem(markerKey, String(Date.now()));

        const cutoff = new Date();
        cutoff.setMonth(cutoff.getMonth() - 2);
        const stale = await supabase
          .from('orders')
          .select('id')
          .neq('status','deleted')
          .lt('created_at', cutoff.toISOString())
          .limit(500);
        if (stale.error) throw stale.error;
        const ids = (stale.data || []).map((x:any) => x.id).filter(Boolean);
        if (!ids.length || cancelled) return;

        // Có thể xóa chi tiết đơn để giảm dữ liệu; giữ dòng orders để product_reviews/order_id không bị cascade mất.
        const itemsDel = await supabase.from('order_items').delete().in('order_id', ids);
        if (itemsDel.error) throw itemsDel.error;
        const ordersHide = await supabase.from('orders').update({ status:'deleted' }).in('id', ids);
        if (ordersHide.error) throw ordersHide.error;
        if (!cancelled) setOrders((prev:any[]) => prev.filter((o:any) => !ids.includes(o.id)));
      } catch (e) {
        try { window.localStorage.removeItem(markerKey); } catch {}
        console.error('Tự dọn đơn hàng quá 2 tháng thất bại', e);
      }
    })();
    return () => { cancelled = true; };
  }, [myUser?.id, myUser?.role]);

  // KIMSHOP: Admin có nút Xóa đơn ở Kênh Người Bán. Xóa khỏi giao diện/lịch sử đơn,
  // nhưng vẫn giữ dòng order gốc để mọi đánh giá đã tạo vẫn tồn tại an toàn.
  useEffect(() => {
    if (myUser?.role !== 'admin' || view !== 'seller' || sellerPage !== 'orders') return;

    const old = document.getElementById('kimshop-admin-delete-order-control');
    if (old) old.remove();

    const wrap = document.createElement('div');
    wrap.id = 'kimshop-admin-delete-order-control';
    Object.assign(wrap.style, { display:'flex', justifyContent:'flex-end', alignItems:'center', marginTop:'14px', padding:'0 4px 4px', position:'static', zIndex:'1' });

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Xóa đơn';
    Object.assign(button.style, {
      border:'0', borderRadius:'10px', padding:'10px 16px', cursor:'pointer',
      background:'#b91c1c', color:'#fff', fontWeight:'700', boxShadow:'0 2px 8px rgba(0,0,0,.14)'
    });
    wrap.appendChild(button);
    // Put the control INSIDE the visible orders card instead of on document.body,
    // so it scrolls with the page and never overlaps the floating settings gear.
    const searchButton = Array.from(document.querySelectorAll('button')).find((el:any) => String(el.textContent || '').trim() === 'Tìm kiếm') as HTMLElement | undefined;
    const ordersPanel = searchButton?.closest('.bg-white') || searchButton?.parentElement?.parentElement?.parentElement;
    if (ordersPanel) ordersPanel.appendChild(wrap);
    else { wrap.remove(); return; }

    const closeDialog = () => document.getElementById('kimshop-admin-delete-order-dialog')?.remove();

    button.onclick = () => {
      closeDialog();
      const layer = document.createElement('div');
      layer.id = 'kimshop-admin-delete-order-dialog';
      Object.assign(layer.style, {
        position:'fixed', inset:'0', zIndex:'2147483001', background:'rgba(0,0,0,.45)',
        display:'flex', alignItems:'center', justifyContent:'center', padding:'18px'
      });

      const card = document.createElement('div');
      Object.assign(card.style, { background:'#fff', width:'min(520px,100%)', borderRadius:'12px', padding:'18px', boxShadow:'0 12px 40px rgba(0,0,0,.28)' });
      const title = document.createElement('div');
      title.textContent = 'Admin · Xóa đơn hàng';
      Object.assign(title.style, { fontSize:'18px', fontWeight:'800', marginBottom:'12px' });
      const note = document.createElement('div');
      note.textContent = 'Đơn sẽ biến mất khỏi lịch sử đơn hàng nhưng đánh giá của khách vẫn được giữ nguyên.';
      Object.assign(note.style, { fontSize:'13px', color:'#666', marginBottom:'12px' });

      const select = document.createElement('select');
      Object.assign(select.style, { width:'100%', padding:'10px', border:'1px solid #ddd', borderRadius:'8px', marginBottom:'14px' });
      const placeholder = document.createElement('option');
      placeholder.value=''; placeholder.textContent='-- Chọn đơn hàng --';
      select.appendChild(placeholder);
      [...orders].filter((o:any)=>o.status!=='deleted' && o.orderStatus!=='deleted').sort((a:any,b:any)=>new Date(b.createdAt||b.created_at||0).getTime()-new Date(a.createdAt||a.created_at||0).getTime()).forEach((o:any)=>{
        const op = document.createElement('option');
        op.value = String(o.id || '');
        const when = String(o.createdAt || o.created_at || '').slice(0,10);
        op.textContent = String(o.id||'').slice(0,12) + ' · ' + (o.customerName || o.recipient_name || 'Khách') + ' · ' + when;
        select.appendChild(op);
      });

      const row = document.createElement('div');
      Object.assign(row.style, { display:'flex', justifyContent:'flex-end', gap:'8px' });
      const cancel = document.createElement('button');
      cancel.textContent='Đóng';
      Object.assign(cancel.style, { padding:'9px 14px', border:'1px solid #ddd', borderRadius:'8px', background:'#fff', cursor:'pointer' });
      cancel.onclick=closeDialog;
      const del = document.createElement('button');
      del.textContent='Xóa đơn';
      Object.assign(del.style, { padding:'9px 14px', border:'0', borderRadius:'8px', background:'#b91c1c', color:'#fff', cursor:'pointer', fontWeight:'700' });
      del.onclick = async () => {
        const id = select.value;
        if (!id) { showToast('Hãy chọn đơn cần xóa'); return; }
        if (!window.confirm('Xóa đơn hàng này? Đánh giá của khách vẫn được giữ lại.')) return;
        del.disabled = true; del.textContent = 'Đang xóa...';
        try {
          const itemsDel = await supabase.from('order_items').delete().eq('order_id', id);
          if (itemsDel.error) throw itemsDel.error;
          const orderHide = await supabase.from('orders').update({ status:'deleted' }).eq('id', id);
          if (orderHide.error) throw orderHide.error;
          setOrders((prev:any[]) => prev.filter((o:any) => String(o.id) !== String(id)));
          closeDialog();
          showToast('Đã xóa đơn · đánh giá vẫn được giữ');
        } catch (e) {
          console.error('Admin xóa đơn thất bại', e);
          showToast('Không xóa được đơn hàng');
          del.disabled = false; del.textContent = 'Xóa đơn';
        }
      };
      row.append(cancel, del);
      card.append(title, note, select, row);
      layer.appendChild(card);
      layer.onclick=(ev)=>{ if(ev.target===layer) closeDialog(); };
      document.body.appendChild(layer);
    };

    return () => { wrap.remove(); closeDialog(); };
  }, [myUser?.role, view, sellerPage, orders]);

  useEffect(() => {
    let cancelled = false;
    if (!currentUser?.id || !(myUser?.role === 'seller' || myUser?.role === 'admin')) { setPickupBatches([]); return; }
    (async () => {
      const { data, error } = await supabase.from('pickup_batches').select('*').order('created_at', { ascending: false });
      if (cancelled) return;
      if (error) { console.error('Không tải được phiếu giao hàng loạt', error); return; }
      setPickupBatches((data || []).map((b:any) => ({ id:b.id, date:b.pickup_date, method:b.method, carrier:b.carrier, orderIds:b.order_ids || [], status:b.status })));
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id, myUser?.role, shops.length]);

  useEffect(() => {
    setProfileDraft({ name: myUser?.name || '', phone: myUser?.phone || '' });
  }, [currentUser?.id]);

  // Lưu giỏ hàng/yêu thích/đã xem của KHÁCH vào localStorage (khi đã đăng
  // nhập, cart/wishlist/viewedProducts đến từ Supabase — không ghi localStorage
  // nữa để tránh dữ liệu khách cũ "rò" sang phiên đăng nhập kế tiếp).
  useEffect(() => {
    if (currentUser) return;
    writeLocalJSON(GUEST_CART_LS_KEY, cart);
  }, [cart, currentUser]);

  useEffect(() => {
    if (currentUser) return;
    writeLocalJSON(GUEST_WISHLIST_LS_KEY, wishlist);
  }, [wishlist, currentUser]);

  useEffect(() => {
    if (currentUser) return;
    writeLocalJSON(GUEST_VIEWED_LS_KEY, viewedProducts);
  }, [viewedProducts, currentUser]);

  useEffect(() => {
    if (currentUser) return;
    writeLocalJSON(GUEST_ORDER_IDS_LS_KEY, guestOrderIds);
    const idSet = new Set(guestOrderIds);
    const snapshots = orders.filter((o: any) => idSet.has(o.id));
    if (snapshots.length || guestOrderIds.length === 0) writeLocalJSON(GUEST_ORDERS_LS_KEY, snapshots);
  }, [guestOrderIds, orders, currentUser]);

  useEffect(() => {
    // Nếu view đang ở Kênh Người Bán mà người dùng không còn quyền (đăng xuất, bị đổi vai trò...) thì đưa về trang mua hàng
    if (view === 'seller' && !(myUser && (myUser.role === 'admin' || myUser.role === 'seller'))) {
      setView('buyer');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, myUser?.role]);

  // Nạp hồ sơ + giỏ hàng/yêu thích/đã xem của user hiện tại từ Supabase.
  // Dùng chung cho: khởi động app (restore session), đăng nhập, refresh token,
  // và mọi thay đổi trạng thái Auth khác — một nguồn sự thật duy nhất, tránh
  // các luồng doLogin/doRegister/F5 tự set state theo kiểu khác nhau dễ lệch.
  const ensureSupportProducts = async (ids: string[]) => {
    const wanted = [...new Set((ids || []).filter(Boolean))].filter((id) => !products.some((p: any) => p.id === id));
    if (!wanted.length) return;
    try {
      const meta = storefrontMetaRef.current || await loadCatalogMeta();
      if (!storefrontMetaRef.current) storefrontMetaRef.current = meta;
      const { data: raw, error } = await supabase.from('products')
        .select('id,shop_id,seller_id,name,category,category_id,price,original_price,stock,sold,rating,image_url,flash_sale,flash_price,status,created_at,updated_at')
        .in('id', wanted)
        .not('image_url','like','data:%').neq('status','deleted');
      if (error) throw error;
      const rows = (raw || []) as any[];
      if (!rows.length) return;
      const rich = buildProducts(rows, meta.shops, meta.categories);
      setProducts(prev => {
        const byId = new Map(prev.map((p:any)=>[p.id,p]));
        rich.forEach((p:any)=>{
          const existing:any = byId.get(p.id);
          if (existing) {
            const merged:any = { ...existing, ...p };
            if (!p?.image && existing?.image) merged.image = existing.image;
            if ((!Array.isArray(p?.images) || !p.images.length) && Array.isArray(existing?.images) && existing.images.length) {
              merged.images = existing.images;
            }
            byId.set(p.id, merged);
          } else {
            byId.set(p.id,p);
          }
        });
        return Array.from(byId.values());
      });
    } catch (e) {
      console.error('Không hydrate được sản phẩm cho giỏ/yêu thích/đã xem', e);
    }
  };

  const loadOrdersOnly = async (scope: 'buyer' | 'seller' | 'auto' = 'auto') => {
    let userId = currentUser?.id;
    if (!userId) {
      const { data } = await supabase.auth.getSession();
      userId = data?.session?.user?.id;
    }
    if (!userId) return [];

    const ORDER_SELECT='id,order_code,buyer_id,shop_id,status,payment_method,payment_status,recipient_name,recipient_phone,shipping_address,subtotal,shipping_fee,discount,total_amount,cancel_reason,return_reason,created_at,updated_at,note,pending_pickup,refund_resolved,seller_note,reviewed,review_deadline,is_preferred';
    let orderQuery:any=supabase.from('orders').select(ORDER_SELECT).neq('status','deleted');
    if(scope==='buyer') orderQuery=orderQuery.eq('buyer_id',userId);
    else if(scope==='seller' && currentUser?.role!=='admin' && currentUser?.shopId) orderQuery=orderQuery.eq('shop_id',currentUser.shopId);
    const os=await orderQuery.order('created_at',{ascending:false}).range(0,99);
    if(os.error) throw os.error;

    const orderIds=(os.data||[]).map((o:any)=>o.id).filter(Boolean);
    const oi=orderIds.length ? await supabase.from('order_items')
      .select('id,order_id,product_id,variant_id,product_name,variant_name,quantity,unit_price,original_unit_price,sort_order')
      .in('order_id',orderIds).order('sort_order',{ascending:true}) : {data:[] as any[],error:null as any};
    if(oi.error) throw oi.error;
    const imageByProduct=await resolveOrderItemImageMap((oi.data||[]) as any[]);
    const itemsByOrder=(oi.data||[]).reduce((acc:any,it:any)=>{
      (acc[it.order_id] ||= []).push({
        productId:it.product_id,name:it.product_name,image:imageByProduct.get(String(it.product_id||''))||'',
        variant:it.variant_name||'',qty:Number(it.quantity??0),price:Number(it.unit_price||0),
        originalPrice:Number(it.original_unit_price??it.unit_price??0),
      });
      return acc;
    },{});
    const shopList=storefrontMetaRef.current?.shops || shops || [];
    const shopById=(id:string)=>shopList.find((x:any)=>x.id===id);
    return (os.data||[]).map((o:any)=>({
      ...o,orderStatus:o.status,buyerId:o.buyer_id,customerUserId:scope==='buyer'?userId:o.buyer_id,shopId:o.shop_id,
      shopName:shopById(o.shop_id)?.name||o.shop_id,totalAmount:Number(o.total_amount||0),total:Number(o.total_amount||0),
      createdAt:o.created_at,customerName:o.recipient_name||'',customerPhone:o.recipient_phone||'',customerAddress:o.shipping_address||'',
      paymentMethod:o.payment_method,pendingPickup:o.pending_pickup,cancelReason:o.cancel_reason,returnReason:o.return_reason,
      sellerNote:o.seller_note||'',refundResolved:o.refund_resolved,reviewDeadline:o.review_deadline,reviewed:o.reviewed,isPreferred:o.is_preferred,
      items:itemsByOrder[o.id]||[],
    }));
  };

  const [ordersLoadingScope, setOrdersLoadingScope] = useState<'buyer' | 'seller' | null>(null);
  const ordersDataScopeRef = useRef<'buyer' | 'seller' | null>(null);
  const sellerOrdersPrefetchRef = useRef<any[] | null>(null);
  const sellerOrdersPrefetchAtRef = useRef(0);
  const ordersLoadedAtRef = useRef<{buyer:number;seller:number}>({buyer:0,seller:0});
  const ORDERS_MEMORY_TTL_MS = 2 * 60 * 1000;
  const sellerCatalogCacheRef = useRef<{ sellerId:string; savedAt:number; data:any; hasReviews?:boolean } | null>(null);
  const reloadAuthenticatedOrders = async (scope: 'buyer' | 'seller' | 'auto' = 'auto', force=false) => {
    const resolvedScope: 'buyer' | 'seller' = scope === 'auto' ? (view === 'seller' ? 'seller' : 'buyer') : scope;
    const now=Date.now();
    if(!force && resolvedScope==='seller' && sellerOrdersPrefetchRef.current && now-sellerOrdersPrefetchAtRef.current<ORDERS_MEMORY_TTL_MS){
      ordersDataScopeRef.current='seller'; ordersLoadedAtRef.current.seller=sellerOrdersPrefetchAtRef.current; setOrders(sellerOrdersPrefetchRef.current); return;
    }
    if(!force && ordersDataScopeRef.current===resolvedScope && now-ordersLoadedAtRef.current[resolvedScope]<ORDERS_MEMORY_TTL_MS) return;
    setOrdersLoadingScope(resolvedScope);
    try {
      const freshOrders = await loadOrdersOnly(resolvedScope);
      const clean = (freshOrders || []).filter((o:any) => o?.status !== 'deleted' && o?.orderStatus !== 'deleted');
      const loadedAt=Date.now();
      if (resolvedScope === 'seller') { sellerOrdersPrefetchRef.current = clean; sellerOrdersPrefetchAtRef.current=loadedAt; }
      ordersLoadedAtRef.current[resolvedScope]=loadedAt;
      ordersDataScopeRef.current = resolvedScope;
      setOrders(clean);
      if(resolvedScope==='buyer' && currentUser?.id) void writeKimshopOrdersCache(currentUser.id,clean);
    } catch (e) {
      console.error('Không tải được đơn hàng của màn hiện tại', e);
    } finally {
      setOrdersLoadingScope(null);
    }
  };
  // [PERF] Voucher is tiny metadata. Load independently from catalog/orders/shop hydration.
  const loadVouchersFast = async () => {
    // Auto-clean gift checkout vouchers already used/expired; RPC itself is admin-gated.
    try { await supabase.rpc('cleanup_gift_checkout_vouchers'); } catch {}
    const r = await supabase.from('vouchers').select('*').order('created_at',{ascending:false});
    if (r.error) throw r.error;
    return (r.data || []).map(dbVoucherToUi);
  };

  // Preload immediately after an authenticated profile is restored.
  useEffect(() => {
    if (!currentUser?.id) return;
    let dead=false;
    loadVouchersFast().then(rows=>{ if(!dead) setVouchers(rows); }).catch(e=>console.error('Không tải nhanh được voucher',e));
    return ()=>{dead=true;};
  }, [currentUser?.id]);

  // Refresh only vouchers when entering the Voucher screen. Existing rows stay visible while refreshing.
  useEffect(() => {
    if (!currentUser?.id || view !== 'seller' || sellerPage !== "vouchers") return;
    let dead=false;
    loadVouchersFast().then(rows=>{ if(!dead) setVouchers(rows); }).catch(e=>console.error('Không refresh được voucher',e));
    return ()=>{dead=true;};
  }, [view, sellerPage, currentUser?.id]);

  const loadUserSession = async (session: any) => {
    if (!session?.user) {
      // Đăng xuất / hết phiên: quay lại đọc giỏ hàng/yêu thích/đã xem của
      // KHÁCH từ localStorage (không phải mảng rỗng) — khớp đúng thiết kế
      // đã thống nhất ở CHANGELOG-CART.
      setCurrentUser(null); setUsers([]);
      const guestCart = readLocalJSON(GUEST_CART_LS_KEY, []);
      const guestWishlist = readLocalJSON(GUEST_WISHLIST_LS_KEY, []);
      const guestViewed = readLocalJSON(GUEST_VIEWED_LS_KEY, []);
      setCart(guestCart); setWishlist(guestWishlist); setViewedProducts(guestViewed); setSelectedCartIds([]);
      ensureSupportProducts([...guestCart.map((c:any)=>c.productId), ...guestWishlist, ...guestViewed]);
      return;
    }
    let profile:any=null; let profileError:any=null;
    for (let attempt=0; attempt<3 && !profile; attempt++) {
      const r = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
      profile = r.data; profileError = r.error;
      if (!profile && attempt < 2) await new Promise(res=>window.setTimeout(res, attempt===0?250:650));
    }
    if (profileError || !profile) { console.error('Không tải được hồ sơ tài khoản sau retry', profileError); return; }
    const u = { ...profile, id: profile.id, username: profile.username, name: profile.full_name, phone: profile.phone, role: profile.role, addresses: Array.isArray(profile.addresses) ? profile.addresses : [] };
    setUsers([u]); setCurrentUser(u);
    const [{ data: cs }, { data: ws }, { data: vs }] = await Promise.all([
      supabase.from('cart_items').select('*').eq('user_id', profile.id).order('sort_order'),
      supabase.from('wishlist_items').select('*').eq('user_id', profile.id).order('sort_order'),
      supabase.from('viewed_products').select('*').eq('user_id', profile.id).order('viewed_at', { ascending: false }),
    ]);
    let dbCart = (cs || []).map(rowToCartItem);
    let dbWishlistIds = (ws || []).map((x: any) => x.product_id);
    let dbViewedIds = (vs || []).map((x: any) => x.product_id);

    // Nếu vẫn còn dữ liệu KHÁCH trong localStorage (thêm trước khi đăng
    // nhập), gộp vào dữ liệu thật vừa tải từ Supabase rồi ghi lại lên DB —
    // đúng hành vi đã mô tả ở CHANGELOG-CART (trước đây bị mất khi merge).
    const guestCart = readLocalJSON(GUEST_CART_LS_KEY, []);
    const guestWishlist = readLocalJSON(GUEST_WISHLIST_LS_KEY, []);
    const guestViewed = readLocalJSON(GUEST_VIEWED_LS_KEY, []);
    if (guestCart.length || guestWishlist.length || guestViewed.length) {
      guestCart.forEach((gc: any) => {
        const idx = dbCart.findIndex((c: any) => c.productId === gc.productId && c.variant === gc.variant);
        const mergedQty = idx >= 0 ? dbCart[idx].qty + gc.qty : gc.qty;
        if (idx >= 0) dbCart[idx] = { ...dbCart[idx], qty: mergedQty };
        else dbCart.push(gc);
        upsertCartItemDb(profile.id, gc.productId, gc.variant, mergedQty);
      });
      const newWishlistIds = guestWishlist.filter((id: string) => !dbWishlistIds.includes(id));
      dbWishlistIds = [...new Set([...dbWishlistIds, ...guestWishlist])];
      newWishlistIds.forEach((id: string) => addWishlistItemDb(profile.id, id));
      dbViewedIds = [...new Set([...guestViewed, ...dbViewedIds])].slice(0, 20);
      guestViewed.forEach((id: string) => touchViewedProductDb(profile.id, id));
      clearGuestStorage();
    }

    setCart(dbCart); setWishlist(dbWishlistIds); setViewedProducts(dbViewedIds);
    setSelectedCartIds(dbCart.map((c: any) => c.key));
    ensureSupportProducts([...dbCart.map((c:any)=>c.productId), ...dbWishlistIds, ...dbViewedIds]);
  };

  useEffect(() => {
    if (view === 'buyer' && buyerPage === 'purchase') {
      reloadAuthenticatedOrders('buyer');
      return;
    }
    if (view === 'seller' && sellerPage === 'orders') {
      reloadAuthenticatedOrders('seller');
    }
  }, [view, buyerPage, sellerPage, currentUser?.id, currentUser?.role, currentUser?.shopId]);
    // [EGRESS V4] Không prefetch toàn bộ đơn chỉ vì vừa đăng nhập.
    // Màn Đơn hàng tự tải khi người dùng thực sự mở; tránh tốn egress cho các phiên
    // chỉ quản lý sản phẩm/banner/voucher.

    // Khi vào Seller: cache/prefetch trong RAM được dùng ngay; chỉ query lại khi >2 phút hoặc realtime buộc refresh.
    useEffect(() => {
      if (!currentUser?.id || view !== 'seller') return;
      void reloadAuthenticatedOrders('seller');
    }, [view, currentUser?.id, currentUser?.role, currentUser?.shopId]);

    // Other seller screens load only what they need; never write orders here.
    useEffect(() => {
      if (!currentUser?.id || view !== 'seller') return;
      let dead=false;
      const applyCatalog=(d:any)=>{ if(dead)return; setProducts(d.products); setShops(d.shops); setCategories(d.categories); };
      const loadForSeller=(label:string)=>{
        const cacheKey=currentUser.role==='admin'?'__admin__':currentUser.id;
        const wantReviews=sellerPage==='reviews';
        const cached=sellerCatalogCacheRef.current;
        if(cached && cached.sellerId===cacheKey && Date.now()-cached.savedAt<SELLER_CATALOG_CACHE_TTL_MS && (!wantReviews || cached.hasReviews)){ applyCatalog(cached.data); return; }
        const loader=wantReviews
          ? loadSellerReviewsCatalogOnly(currentUser.id,currentUser.role==='admin')
          : (currentUser.role==='admin' ? loadCatalogOnly() : loadSellerCatalogOnly(currentUser.id));
        return loader.then((d)=>{ sellerCatalogCacheRef.current={sellerId:cacheKey,savedAt:Date.now(),data:d,hasReviews:wantReviews}; applyCatalog(d); }).catch((e)=>console.error(`Không tải được catalog ${label}`,e));
      };
      if(sellerPage==='overview') loadForSeller('Tổng Quan Seller');
      else if(['products','addProduct','reviews','flashSaleAdmin','analytics','variantQtyVouchers'].includes(sellerPage)) loadForSeller('Seller');
      return()=>{dead=true;};
    }, [view, sellerPage, currentUser?.id]);


  useEffect(() => {
    let cancelled=false;
    // [SCALE] Khởi động storefront: metadata + đúng 24 sản phẩm đầu. Không kéo
    // toàn bộ catalog và không chờ dữ liệu seller/admin.
    (async()=>{
      const myGen = ++storefrontQueryGenRef.current;
      try {
        setStorefrontLoading(true);
        const [meta,cached]=await Promise.all([loadCatalogMeta(),readKimshopStorefrontQueryCache('all','','popular')]);
        if(cancelled || storefrontQueryGenRef.current!==myGen) return;
        const {shops,categories}=meta;
        storefrontMetaRef.current={shops,categories}; setShops(shops); setCategories(categories);
        const cachedProducts=Array.isArray(cached?.products)?cached.products:[];
        const INITIAL_STOREFRONT_CACHE_TTL_MS=2*60*60*1000;
        const cachedFresh=cachedProducts.length>0 && Number(cached?.savedAt||0)>Date.now()-INITIAL_STOREFRONT_CACHE_TTL_MS;
        if(cachedFresh){
          setProducts(kimshopSortCachedProducts(cachedProducts,'popular'));
          setStorefrontTotal(Number(cached.total??cachedProducts.length));
          setStorefrontHasMore(Boolean(cached.hasMore));
        }else{
          const page=await loadStorefrontPage({offset:0,categoryId:'all',search:'',sortBy:'popular'});
          if(cancelled || storefrontQueryGenRef.current!==myGen) return;
          setStorefrontTotal(page.total); setStorefrontHasMore(page.rawProducts.length < page.total);
          const freshHome=buildProducts(page.rawProducts,shops,categories);
          setProducts(prev=>{
            const byId=new Map((prev||[]).map((p:any)=>[p.id,p])); freshHome.forEach((p:any)=>byId.set(p.id,p));
            const next=Array.from(byId.values()); void writeKimshopHomeCache(next);
            void writeKimshopStorefrontQueryCache('all','','popular',freshHome,page.total,page.rawProducts.length<page.total);
            return next;
          });
        }
        dataReadyRef.current=true; storefrontReadyRef.current=true;
        // Đơn mua/voucher vẫn cần cho buyer, nhưng tải SAU lần vẽ đầu để không
        // tranh băng thông với catalog + ảnh trên 4G/Zalo WebView.
        window.setTimeout(()=>{
          if(cancelled) return;
          const myAdminGen=++adminGenRef.current;
          loadSellerMeta().then(({sellerApplications,vouchers})=>{
              if(cancelled || adminGenRef.current!==myAdminGen) return;
              setSellerApplications(sellerApplications); setVouchers(vouchers);
            }).catch(e=>console.error('Không tải được dữ liệu tài khoản nền',e));
        },700);
      } catch(e){ console.error('Không tải được storefront',e); }
      finally { if(!cancelled) setStorefrontLoading(false); }
    })();
    // Banner trang chủ: đọc trực tiếp từ Supabase ngay khi app khởi động,
    // kể cả khách chưa đăng nhập (RLS tự lọc is_active=true, xem migration
    // 0006_homepage_banners.sql) — không phụ thuộc vào loadRemoteData ở trên.
    (async()=>{ try { const b=await fetchStorefrontBanner(); if(!cancelled) setHomepageBanner(b); } catch(e){ console.error('Không tải được banner trang chủ', e); } })();

    // supabase-js v2 phát sự kiện INITIAL_SESSION ngay khi subscribe với session
    // hiện có (đã được autoRefreshToken/persistSession khôi phục từ localStorage
    // nếu còn hiệu lực), nên chỉ cần một listener duy nhất là đủ để: khôi phục
    // phiên đăng nhập lúc khởi động, xử lý đăng nhập/đăng xuất, và tự cập nhật
    // khi access token được refresh ngầm.
    let authRestoreDead=false;
    supabase.auth.getSession().then(({data,error})=>{
      if(authRestoreDead) return;
      if(error) console.error('Không khôi phục được session đã lưu',error);
      else loadUserSession(data.session);
    }).catch(e=>console.error('Lỗi khôi phục session',e));
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (_event !== 'INITIAL_SESSION' && _event !== 'TOKEN_REFRESHED') loadUserSession(session);
    });

    let refreshCatalogTimer:any=null;
    let refreshCatalogLastRunAt=0;
    const refreshCatalogNow=()=>{
      refreshCatalogLastRunAt=Date.now();
      const myGen=++storefrontQueryGenRef.current;
      const meta=storefrontMetaRef.current;
      if(!meta) return Promise.resolve();
      return loadStorefrontPage({offset:0,categoryId:'all',search:'',sortBy:'popular'}).then(page=>{
        if(cancelled || storefrontQueryGenRef.current!==myGen) return;
        setStorefrontTotal(page.total); setStorefrontHasMore(page.rawProducts.length<page.total);
        setProducts(buildProducts(page.rawProducts,meta.shops,meta.categories));
      }).catch(e=>console.error('Realtime storefront refresh failed',e));
    };
    const refreshCatalog=()=>{
      if(refreshCatalogTimer) window.clearTimeout(refreshCatalogTimer);
      return new Promise<void>((resolve)=>{
        const elapsed=Date.now()-refreshCatalogLastRunAt;
        const wait=Math.max(1500,60000-elapsed);
        refreshCatalogTimer=window.setTimeout(()=>{ Promise.resolve(refreshCatalogNow()).finally(()=>resolve()); },wait);
      });
    };
    // Banner trang chủ đổi (do admin lưu, kể cả từ tab/máy khác) -> mọi
    // storefront đang mở tự cập nhật, không cần F5.
    const refreshOrdersState=()=>{
      // Realtime chỉ refresh đúng màn đang mở; màn khác sẽ tự load khi người dùng vào.
      if (view === 'buyer' && buyerPage === 'purchase') return reloadAuthenticatedOrders('buyer', true);
      if (view === 'seller' && sellerPage === 'orders') return reloadAuthenticatedOrders('seller', true);
      return Promise.resolve();
    };
    const refreshAdminState=()=>{
      const meta=storefrontMetaRef.current;
      if(!meta) return Promise.resolve();
      const gen=++adminGenRef.current;
      return loadSellerMeta().then(admin=>{
        if(cancelled || adminGenRef.current!==gen) return;
        setSellerApplications(admin.sellerApplications); setVouchers(admin.vouchers);
      }).catch(e=>console.error('Realtime admin refresh failed',e));
    };
    const refreshBanner=()=>fetchStorefrontBanner().then(b=>{if(!cancelled) setHomepageBanner(b);}).catch(e=>console.error('Không tải được banner trang chủ', e));
    const ch=supabase.channel('kimshop-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'products'},refreshCatalog)
      .on('postgres_changes',{event:'*',schema:'public',table:'shops'},refreshCatalog)
      .on('postgres_changes',{event:'*',schema:'public',table:'orders'},refreshOrdersState)
      .on('postgres_changes',{event:'*',schema:'public',table:'seller_applications'},refreshAdminState)
      .on('postgres_changes',{event:'*',schema:'public',table:'categories'},refreshCatalog)
      .on('postgres_changes',{event:'*',schema:'public',table:'vouchers'},refreshAdminState)
      // Đánh giá sản phẩm mới/bị admin xoá -> rating trung bình & danh sách
      // đánh giá của TẤT CẢ client đang mở đều cần làm mới (không riêng gì
      // người vừa gửi đánh giá).
      .on('postgres_changes',{event:'*',schema:'public',table:'product_reviews'},()=>Promise.resolve())
      .on('postgres_changes',{event:'*',schema:'public',table:'homepage_banners'},refreshBanner)
      .subscribe();
    return ()=>{cancelled=true; authRestoreDead=true; supabase.removeChannel(ch); authListener.subscription.unsubscribe();};
  },[]);

  // [SCALE] Khi người mua đổi danh mục/từ khoá/sắp xếp, query lại từ server
  // thay vì filter trên một mảng hàng nghìn sản phẩm trong RAM.
  useEffect(()=>{
    // Sort the cards already on screen first. Do this before any readiness guard so
    // choosing Phổ biến/Mới nhất/Giá/Đánh giá always has an immediate visible effect.
    setProducts((prev:any[])=>kimshopSortCachedProducts(prev,sortBy));
    if(!storefrontReadyRef.current || view!=='buyer' || buyerPage!=='home') return;
    const meta=storefrontMetaRef.current; if(!meta) return;
    const gen=++storefrontQueryGenRef.current; let dead=false;
    setStorefrontLoading(false);
    (async()=>{
      const cached=await readKimshopStorefrontQueryCache(selectedCategory,searchQuery,sortBy);
      if(dead || storefrontQueryGenRef.current!==gen) return;
      const cachedProducts=Array.isArray(cached?.products)?cached.products:[];
      if(cachedProducts.length){
        setProducts((prev:any[])=>kimshopSortCachedProducts(mergeStorefrontProductsPreserveImages(prev,cachedProducts),sortBy));
        setStorefrontTotal(Number(cached.total ?? cachedProducts.length));
        setStorefrontHasMore(Boolean(cached.hasMore));
      }
      const KIMSHOP_STOREFRONT_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
      const cachedIsFresh = cachedProducts.length > 0 && Number(cached?.savedAt || 0) > Date.now() - KIMSHOP_STOREFRONT_CACHE_TTL_MS;
      if (cachedIsFresh) return;
      try{
        const page=await loadStorefrontPage({offset:0,categoryId:selectedCategory,search:searchQuery,sortBy});
        if(dead || storefrontQueryGenRef.current!==gen) return;
        const base=kimshopSortCachedProducts(buildProducts(page.rawProducts,meta.shops,meta.categories),sortBy);
        const hasMore=page.rawProducts.length<page.total;
        setStorefrontTotal(page.total); setStorefrontHasMore(hasMore); setProducts((prev:any[])=>mergeStorefrontProductsPreserveImages(prev,base));
        void writeKimshopStorefrontQueryCache(selectedCategory,searchQuery,sortBy,base,page.total,hasMore);
      }catch(e){
        console.error('Storefront query failed',e);
      }finally{
        if(!dead && storefrontQueryGenRef.current===gen) setStorefrontLoading(false);
      }
    })();
    return()=>{dead=true};
  },[selectedCategory,searchQuery,sortBy,view]);

  const loadMoreStorefront = async()=>{
    if(storefrontLoading || !storefrontHasMore || view!=='buyer' || buyerPage!=='home') return;
    const meta=storefrontMetaRef.current; if(!meta) return;
    const gen=storefrontQueryGenRef.current; const offset=products.length;
    // background pagination: keep current products visible
    try {
      const page=await loadStorefrontPage({offset,categoryId:selectedCategory,search:searchQuery,sortBy});
      if(storefrontQueryGenRef.current!==gen) return;
      const base=buildProducts(page.rawProducts,meta.shops,meta.categories);
      setProducts(prev=>{
        const next=[...prev,...base.filter(x=>!prev.some(p=>p.id===x.id))];
        void writeKimshopHomeCache(next);
        return next;
      });
      setStorefrontTotal(page.total); setStorefrontHasMore(offset+page.rawProducts.length<page.total);
    } catch(e){console.error('Load more storefront failed',e)} finally {}
  };

  useEffect(()=>{
    const el=loadMoreSentinelRef.current; if(!el || typeof IntersectionObserver==='undefined') return;
    const io=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)) loadMoreStorefront();},{rootMargin:'500px 0px'});
    io.observe(el); return()=>io.disconnect();
  },[products.length,storefrontHasMore,storefrontLoading,selectedCategory,searchQuery,sortBy,view,buyerPage]);

  // Địa chỉ người dùng được lưu trực tiếp trong profiles.addresses (jsonb).
  // Không còn dùng app_state cho dữ liệu tài khoản bền vững.


  // (Đã gỡ bỏ effect ghi đè `app_state.key='global:catalog'`. Trước đây MỌI
  // thay đổi của products/shops/orders/sellerApplications — kể cả do một
  // buyer bình thường gây ra — sẽ ghi đè lên một blob JSON DÙNG CHUNG mà
  // loadRemoteData() coi là nguồn sự thật, nghĩa là ai cũng có thể mạo danh
  // thay đổi dữ liệu admin/seller của người khác. Giờ các hành động
  // admin/seller ghi thẳng vào bảng thật của chúng qua các hàm bên dưới
  // (approveApplication, suspendShop, saveProduct, updateSellerOrderStatus,
  // ...), được bảo vệ bởi RLS — xem supabase/migrations/0002_*.sql.)

  useEffect(()=>{
    if(!currentUser?.id) return;
    const t=setTimeout(async()=>{
      // Chỉ đồng bộ họ tên/SĐT — KHÔNG BAO GIỜ gửi 'role' hay 'username' từ
      // client. 'role' được bảo vệ ở tầng database (trigger + RLS, xem
      // supabase/migrations); đổi username có luồng riêng ở AccountSettings.
      const { error } = await supabase
        .from('profiles')
        .update({ full_name: myUser?.name || currentUser.username, phone: myUser?.phone || '' })
        .eq('id', currentUser.id);
      if (error) console.error('Đồng bộ hồ sơ thất bại', error);
    },300);
    return()=>clearTimeout(t);
  },[myUser?.name,myUser?.phone,currentUser?.id]);

  const openAuthModal = (mode) => {
    setAuthForm({ username: '', password: '', name: '', phone: '' });
    setLoginError('');
    setLoginBusy(false);
    setAuthModal(mode);
  };

  const doLogin = async () => {
    if (loginBusy) return;
    const uname=authForm.username.trim().toLowerCase();
    if(!uname||!authForm.password){
      const msg='Vui lòng nhập tài khoản và mật khẩu';
      setLoginError(msg); showToast(msg); return;
    }
    setLoginBusy(true);
    setLoginError('');
    try {
      let data:any=null;
      let error:any=null;

      if (uname === 'admin') {
        // Preview-only fallback: route admin password auth through same-origin Vercel
        // to avoid browser -> Supabase timeout paths. Password is still verified by Supabase.
        const r=await fetch('/api/admin-login',{
          method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({password:authForm.password})
        });
        const body=await r.json().catch(()=>({}));
        if(r.ok && body?.access_token && body?.refresh_token){
          const sess=await supabase.auth.setSession({access_token:body.access_token,refresh_token:body.refresh_token});
          data=sess.data; error=sess.error;
        }else{
          error={message:body?.error||'auth_failed',status:r.status};
        }
      } else {
        const first=await supabase.auth.signInWithPassword({email:usernameToEmail(uname),password:authForm.password});
        data=first.data; error=first.error;
        if ((error || !data?.user) && !uname.includes('@')) {
          const legacy=await supabase.auth.signInWithPassword({email:usernameToLegacyEmail(uname),password:authForm.password});
          data=legacy.data; error=legacy.error;
        }
      }

      if(error||!data?.user){
        const text=String(error?.message||'').toLowerCase();
        const transient=text.includes('timeout')||text.includes('network')||text.includes('fetch')||Number(error?.status)>=500;
        const msg=transient ? 'Supabase Auth đang timeout. Hãy thử lại sau ít phút.' : 'Sai tài khoản hoặc mật khẩu';
        setLoginError(msg); showToast(msg); return;
      }
      setLoginError('');
      setAuthModal(null);
      showToast('Đăng nhập thành công!');
    } catch (e) {
      console.error('Đăng nhập thất bại', e);
      const msg='Không thể kết nối để đăng nhập. Vui lòng thử lại.';
      setLoginError(msg); showToast(msg);
    } finally {
      setLoginBusy(false);
    }
  };

  const doRegister = async () => {
    const uname=authForm.username.trim().toLowerCase();
    if(!uname||!authForm.password){showToast('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu');return;}
    if(!isValidUsername(uname)){showToast('Tên đăng nhập phải từ 3–32 ký tự, chỉ gồm chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang.');return;}
    if(authForm.password.length<8){showToast('Mật khẩu phải có ít nhất 8 ký tự.');return;}

    const { data: registerData, error: registerError } = await supabase.functions.invoke('register-username', {
      body: { username: uname, password: authForm.password, full_name: authForm.name.trim()||uname, phone: authForm.phone.trim() },
    });
    if(registerError || !registerData?.ok){
      showToast(registerData?.error || 'Không thể tạo tài khoản, vui lòng thử lại');
      return;
    }

    const {data,error}=await supabase.auth.signInWithPassword({email:usernameToEmail(uname),password:authForm.password});
    if(error||!data.user){showToast('Tạo tài khoản thành công, vui lòng đăng nhập');setAuthModal('login');return;}
    setAuthModal(null); showToast('Đăng ký tài khoản thành công!');
  };

  const doLogout = async () => {
    await import('./pushClient').then((m) => m.disconnectPushNotifications()).catch(() => {});
    await supabase.auth.signOut();
    setCurrentUser(null);
    setCart([]); setWishlist([]); setSelectedCartIds([]);
    setUserMenuOpen(false);
    setView('buyer'); returnHomeWithScroll();
    showToast('Đã đăng xuất');
  };

  const saveProfile = () => {
    if (!currentUser) return;
    setUsers((prev) => prev.map((u) => (u.id === currentUser.id ? { ...u, name: profileDraft.name.trim() || u.username, phone: profileDraft.phone.trim() } : u)));
    showToast('Đã cập nhật thông tin tài khoản');
  };

  const addAddress = async () => {
    if (!currentUser) return;
    const value = addressDraft.trim();
    if (!value) { showToast('Vui lòng nhập địa chỉ'); return; }
    const next = [...(myUser?.addresses || []), value];
    const { error } = await supabase.from('profiles').update({ addresses: next }).eq('id', currentUser.id);
    if (error) { console.error('Lưu địa chỉ thất bại', error); showToast('Lưu địa chỉ thất bại'); return; }
    setUsers((prev) => prev.map((u) => (u.id === currentUser.id ? { ...u, addresses: next } : u)));
    setAddressDraft('');
    showToast('Đã thêm địa chỉ mới');
  };

  const removeAddress = async (idx) => {
    if (!currentUser) return;
    const next = (myUser?.addresses || []).filter((_, i) => i !== idx);
    const { error } = await supabase.from('profiles').update({ addresses: next }).eq('id', currentUser.id);
    if (error) { console.error('Xoá địa chỉ thất bại', error); showToast('Xoá địa chỉ thất bại'); return; }
    setUsers((prev) => prev.map((u) => (u.id === currentUser.id ? { ...u, addresses: next } : u)));
  };

  const useAddressForCheckout = (addr) => {
    setCheckoutInfo((prev) => ({ ...prev, address: addr, name: prev.name || myUser?.name || '', phone: prev.phone || myUser?.phone || '' }));
    showToast('Đã áp dụng địa chỉ cho đơn hàng');
  };

  const handleSellerChannelClick = async () => {
    if (!currentUser) { openAuthModal('login'); return; }
    if (myUser.role === 'admin' || myUser.role === 'seller') {
      // Nếu đơn seller đã được tải nền sau đăng nhập thì hiển thị ngay, không chờ query mới.
      if (sellerOrdersPrefetchRef.current) {
        ordersDataScopeRef.current = 'seller';
        setOrders(sellerOrdersPrefetchRef.current);
      }
      setView('seller');
      return;
    }
    if (myPendingApplication) { showToast('Yêu cầu đăng ký shop của bạn đang chờ Admin duyệt'); return; }
    setApplyForm({ shopName: '', phone: myUser.phone || '', address: '', category: CATEGORIES[1] });
    setAuthModal('apply');
  };

  const submitApplication = async () => {
    if (!applyForm.shopName.trim()) { showToast('Vui lòng nhập tên shop'); return; }
    if (!currentUser) return;
    const appId = crypto.randomUUID();
    const row = {
      id: appId, user_id: currentUser.id,
      shop_name: applyForm.shopName.trim(), phone: applyForm.phone.trim(), address: applyForm.address.trim(),
      category: applyForm.category, status: 'pending',
    };
    // Ghi thẳng vào bảng seller_applications thật (được bảo vệ bởi RLS: chỉ
    // chính chủ mới nộp được đơn của mình, luôn ở trạng thái 'pending').
    const { error } = await supabase.from('seller_applications').insert(row);
    if (error) { console.error(error); showToast('Không thể gửi yêu cầu đăng ký shop'); return; }
    setSellerApplications((prev) => [{
      id: appId, userId: currentUser.id, username: currentUser.username,
      shopName: applyForm.shopName.trim(), phone: applyForm.phone.trim(), address: applyForm.address.trim(),
      category: applyForm.category, status: 'pending', createdAt: todayStr(),
    }, ...prev]);
    setAuthModal(null);
    showToast('Đã gửi yêu cầu đăng ký shop, vui lòng chờ Admin duyệt!');
  };

  const approveApplication = async (appId) => {
    const app = sellerApplications.find((a) => a.id === appId);
    if (!app) return;
    const newShopId = crypto.randomUUID();
    // Nâng role của người nộp đơn lên 'seller' trực tiếp trong DB. Chỉ admin
    // mới vượt qua được RLS/trigger bảo vệ role (xem supabase/migrations) —
    // nếu người gọi không phải admin, lệnh này sẽ bị DB từ chối.
    const { error: roleErr } = await supabase.from('profiles').update({ role: 'seller' }).eq('id', app.userId);
    if (roleErr) { console.error(roleErr); showToast('Không thể cấp quyền Seller (bạn cần có quyền admin)'); return; }
    // Tạo shop thật trong DB — policy shops_insert_admin_only chỉ cho phép
    // admin insert, nên nếu người gọi không phải admin lệnh này sẽ bị chặn.
    const { error: shopErr } = await supabase.from('shops').insert({ id: newShopId, owner_id: app.userId, name: app.shopName, description: '', category: app.category || '', status: 'active' });
    if (shopErr) { console.error(shopErr); showToast('Không thể tạo shop (bạn cần có quyền admin)'); return; }
    const { error: appErr } = await supabase.from('seller_applications').update({ status: 'approved', shop_id: newShopId }).eq('id', appId);
    if (appErr) console.error('Không thể cập nhật trạng thái đơn đăng ký', appErr);
    setShops((prev) => [...prev, { id: newShopId, name: app.shopName, ownerId: app.userId, status: 'active' }]);
    setUsers((prev) => prev.map((u) => (u.id === app.userId ? { ...u, role: 'seller' } : u)));
    setSellerApplications((prev) => prev.map((a) => (a.id === appId ? { ...a, status: 'approved', shopId: newShopId } : a)));
    showToast(`Đã duyệt shop "${app.shopName}"`);
  };

  const rejectApplication = async (appId) => {
    const { error } = await supabase.from('seller_applications').update({ status: 'rejected' }).eq('id', appId);
    if (error) { console.error(error); showToast('Không thể từ chối yêu cầu (bạn cần có quyền admin)'); return; }
    setSellerApplications((prev) => prev.map((a) => (a.id === appId ? { ...a, status: 'rejected' } : a)));
    showToast('Đã từ chối yêu cầu đăng ký shop');
  };

  const suspendShop = async (shopId, shopName) => {
    const { error } = await supabase.from('shops').update({ status: 'suspended' }).eq('id', shopId);
    if (error) { console.error(error); showToast('Không thể đình chỉ shop (bạn cần có quyền admin)'); setConfirmDialog(null); return; }
    setShops((prev) => prev.map((s) => (s.id === shopId ? { ...s, status: 'suspended' } : s)));
    showToast(`Đã đình chỉ shop "${shopName}", sản phẩm của shop sẽ tạm ẩn khỏi Trang Mua Hàng`);
    setConfirmDialog(null);
  };

  const reactivateShop = async (shopId, shopName) => {
    const { error } = await supabase.from('shops').update({ status: 'active' }).eq('id', shopId);
    if (error) { console.error(error); showToast('Không thể mở lại shop (bạn cần có quyền admin)'); return; }
    setShops((prev) => prev.map((s) => (s.id === shopId ? { ...s, status: 'active' } : s)));
    showToast(`Đã mở lại hoạt động cho shop "${shopName}"`);
  };

  const terminateShop = async (shopId, shopName, appId) => {
    const shop = shops.find((s) => s.id === shopId);
    if (shop) {
      const { error } = await supabase.from('profiles').update({ role: 'buyer' }).eq('id', shop.ownerId);
      if (error) { console.error(error); showToast('Không thể thu hồi quyền Seller (bạn cần có quyền admin)'); return; }
      setUsers((prev) => prev.map((u) => (u.id === shop.ownerId ? { ...u, role: 'buyer' } : u)));
    }
    const { error: delErr } = await supabase.from('shops').delete().eq('id', shopId);
    if (delErr) { console.error(delErr); showToast('Không thể xóa shop (bạn cần có quyền admin)'); setConfirmDialog(null); return; }
    const { error: appErr } = await supabase.from('seller_applications').update({ status: 'revoked' }).eq('id', appId);
    if (appErr) console.error('Không thể cập nhật trạng thái đơn đăng ký', appErr);
    setShops((prev) => prev.filter((s) => s.id !== shopId));
    setSellerApplications((prev) => prev.map((a) => (a.id === appId ? { ...a, status: 'revoked' } : a)));
    showToast(`Đã hủy quyền bán hàng của shop "${shopName}"`);
    setConfirmDialog(null);
  };

  /* ---------- Admin: Quản Lý Người Dùng ---------- */
  // Bảng profiles cho phép admin SELECT tất cả các dòng (RLS
  // profiles_select_own_or_admin ở migration 0001) — non-admin gọi lệnh này
  // sẽ chỉ nhận về đúng 1 dòng của chính họ, không rò rỉ dữ liệu người khác.
  const loadAllUsers = async () => {
    const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (error) { console.error(error); showToast('Không thể tải danh sách người dùng'); return; }
    setAllUsers(data || []);
  };
  useEffect(() => {
    if (myUser?.role === 'admin' && sellerPage === 'adminUsers') loadAllUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myUser?.role, sellerPage]);

  /* ---------- Admin: Banner Trang Chủ (nạp banner hiện có vào form chỉnh sửa) ---------- */
  // Nạp đúng 1 lần khi admin mở trang "Banner Trang Chủ" — kể cả banner đang
  // tắt hoặc ngoài lịch (RLS cho admin SELECT toàn bộ, xem migration
  // 0006_homepage_banners.sql), khác với dữ liệu storefront chỉ thấy banner
  // active. bannerDraftLoaded tránh việc mỗi lần re-render lại gọi lại DB.
  useEffect(() => {
    if (myUser?.role !== 'admin' || sellerPage !== 'shopDecor' || bannerDraftLoaded) return;
    (async () => {
      try {
        const existing = await fetchAdminBanner();
        if (existing) {
          setBannerDraft({
            id: existing.id, tag: existing.tag, title: existing.title, subtitle: existing.subtitle,
            imageUrl: existing.imageUrl, linkUrl: existing.linkUrl, isActive: existing.isActive,
            sortOrder: existing.sortOrder, startsAt: existing.startsAt, endsAt: existing.endsAt,
          });
        }
        setBannerDraftLoaded(true);
      } catch (e) {
        console.error('Không tải được banner trang chủ để chỉnh sửa', e);
        showToast('Không tải được banner hiện tại, vui lòng thử lại');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myUser?.role, sellerPage, bannerDraftLoaded]);

  const changeUserRole = async (userId, role) => {
    if (userId === currentUser?.id) { showToast('Không thể tự đổi vai trò của chính mình tại đây'); return; }
    // Trigger prevent_role_escalation() ở tầng DB sẽ tự chặn nếu người gọi
    // không phải admin — đây không chỉ là kiểm tra ở UI.
    const { error } = await supabase.from('profiles').update({ role }).eq('id', userId);
    if (error) { console.error(error); showToast('Không thể đổi vai trò (bạn cần có quyền admin)'); return; }
    setAllUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role } : u)));
    showToast('Đã cập nhật vai trò người dùng');
  };

  /* ---------- Voucher / Khuyến mãi ---------- */
  // Voucher hiển thị cho người dùng hiện tại trong trang quản lý: admin thấy
  // TẤT CẢ (platform + của mọi shop, RLS đã cho phép); seller chỉ thấy đúng
  // những voucher gắn với shop mình quản lý.
  const visibleVouchers = vouchers.filter((v) => {
    if (myUser?.role === 'admin') return true;
    return managedShopIds.includes(v.shopId);
  });

  const emptyVoucherDraft = () => ({
    id: null,
    // Admin mặc định tạo voucher platform (shop_id null); seller luôn gắn
    // với shop của chính mình, không cho chọn shop khác.
    shopId: myUser?.role === 'admin' ? null : (myShop?.id || null),
    code: '', discountType: 'percent', discountValue: 10, minOrderAmount: 0,
    maxDiscountAmount: '', startsAt: new Date().toISOString().slice(0, 16),
    endsAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 16),
    usageLimit: '', usageLimitPerUser: '', isActive: true, description: '',
    applicableProductIds: [], productScope: 'all', autoApply: false,
  });

  // Nạp lịch sử sử dụng voucher khi mở trang — join sang vouchers(code) để
  // hiển thị mã thay vì id nội bộ. RLS của voucher_usages đã tự giới hạn:
  // seller chỉ thấy lịch sử voucher shop mình, admin thấy tất cả.
  const loadVoucherUsageHistory = async () => {
    const { data, error } = await supabase
      .from('voucher_usages')
      .select('id, discount_amount, used_at, order_id, voucher_id, vouchers(code, shop_id)')
      .order('used_at', { ascending: false })
      .limit(200);
    if (error) { console.error(error); return; }
    setVoucherUsageHistory(data || []);
  };
  useEffect(() => {
    if (sellerPage === 'vouchers' && (myUser?.role === 'admin' || myUser?.role === 'seller')) loadVoucherUsageHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellerPage, myUser?.role]);

  const saveVoucher = async () => {
    if (!voucherDraft) return;
    const code = voucherDraft.code.trim();
    if (!code) { showToast('Vui lòng nhập mã voucher'); return; }
    if (myUser?.role === 'seller' && !voucherDraft.shopId) { showToast('Không xác định được shop của bạn'); return; }
    if (new Date(voucherDraft.endsAt) <= new Date(voucherDraft.startsAt)) { showToast('Thời gian kết thúc phải sau thời gian bắt đầu'); return; }
    if (voucherDraft.discountType === 'percent' && Number(voucherDraft.discountValue) > 100) { showToast('Giảm theo % không được vượt quá 100%'); return; }
    const selectedVoucherProductIds = Array.isArray(voucherDraft.applicableProductIds) ? voucherDraft.applicableProductIds : [];
    if (voucherDraft.productScope === 'selected' && !voucherDraft.shopId) { showToast('Voucher theo sản phẩm cần chọn shop trước'); return; }
    if (voucherDraft.productScope === 'selected' && selectedVoucherProductIds.length === 0) { showToast('Vui lòng chọn ít nhất 1 sản phẩm áp dụng'); return; }
    setSavingVoucher(true);
    try {
      // Chỉ gửi lên đúng các cột người dùng thật sự chỉnh — used_count/id/
      // created_by để DB tự quản lý (trigger protect_voucher_used_count sẽ
      // chặn nếu có ai cố tình gửi used_count khác 0 khi tạo mới).
      const row = {
        shop_id: voucherDraft.shopId,
        code,
        discount_type: voucherDraft.discountType,
        discount_value: Number(voucherDraft.discountValue) || 0,
        min_order_amount: Number(voucherDraft.minOrderAmount) || 0,
        max_discount_amount: voucherDraft.maxDiscountAmount === '' || voucherDraft.maxDiscountAmount === null ? null : Number(voucherDraft.maxDiscountAmount),
        starts_at: new Date(voucherDraft.startsAt).toISOString(),
        ends_at: new Date(voucherDraft.endsAt).toISOString(),
        usage_limit: voucherDraft.usageLimit === '' || voucherDraft.usageLimit === null ? null : Number(voucherDraft.usageLimit),
        usage_limit_per_user: voucherDraft.usageLimitPerUser === '' || voucherDraft.usageLimitPerUser === null ? null : Number(voucherDraft.usageLimitPerUser),
        is_active: !!voucherDraft.isActive,
        description: voucherDraft.description || '',
        // [voucher-product-scope] empty array = tất cả sản phẩm; có id = chỉ các sản phẩm đó.
        applicable_product_ids: voucherDraft.productScope === 'selected' ? selectedVoucherProductIds : [],
        // [voucher-auto-apply] customer does not need to type the code at checkout.
        auto_apply: !!voucherDraft.autoApply && (voucherDraft.discountType === 'shipping' || voucherDraft.discountType === 'freeship'),
      };
      const { error } = voucherDraft.id
        ? await supabase.from('vouchers').update(row).eq('id', voucherDraft.id)
        : await supabase.from('vouchers').insert(row);
      if (error) {
        console.error('Lưu voucher thất bại', error);
        showToast(error.message?.includes('vouchers_scope_code_unique_idx') ? 'Mã voucher này đã tồn tại trong phạm vi của bạn' : (error.message || 'Không thể lưu voucher (kiểm tra lại quyền/dữ liệu)'));
        return;
      }
      catalogGenRef.current++; adminGenRef.current++;
      const freshVouchers=await loadVouchersFast();
      setVouchers(freshVouchers);
      showToast(voucherDraft.id ? 'Đã cập nhật voucher' : 'Đã tạo voucher mới');
      setVoucherDraft(null);
    } finally {
      setSavingVoucher(false);
    }
  };

  const toggleVoucherActive = async (v) => {
    const { error } = await supabase.from('vouchers').update({ is_active: !v.isActive }).eq('id', v.id);
    if (error) { console.error(error); showToast('Không thể đổi trạng thái voucher (bạn cần là chủ shop hoặc admin)'); return; }
    setVouchers((prev) => prev.map((x) => (x.id === v.id ? { ...x, isActive: !x.isActive } : x)));
  };

  const deleteVoucherRow = (v) => {
    askConfirm({
      title: 'Xóa voucher?',
      message: `Xóa mã "${v.code}" — hành động này không thể hoàn tác.`,
      confirmLabel: 'Xóa',
      danger: true,
      onConfirm: async () => {
        const { error } = await supabase.from('vouchers').delete().eq('id', v.id);
        if (error) { console.error(error); showToast('Không thể xóa voucher (bạn cần là chủ shop hoặc admin)'); setConfirmDialog(null); return; }
        setVouchers((prev) => prev.filter((x) => x.id !== v.id));
        showToast('Đã xóa voucher');
        setConfirmDialog(null);
      },
    });
  };

  const askConfirm = (opts) => setConfirmDialog(opts);

  /* ---------- Admin: Quản Lý Danh Mục (Product Categories) ---------- */
  const slugifyVi = (str) => (str || '')
    .toString().trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const [editingCategory, setEditingCategory] = useState(null); // { id, name, slug, icon, description, parentId, isActive }
  const [savingCategory, setSavingCategory] = useState(false);

  const openAddCategory = () => {
    setEditingCategory({ id: null, name: '', slug: '', icon: '', description: '', parentId: '', isActive: true });
  };
  const openEditCategory = (c) => {
    setEditingCategory({ id: c.id, name: c.name, slug: c.slug, icon: c.icon || '', description: c.description || '', parentId: c.parentId || '', isActive: c.isActive });
  };

  const saveCategory = async () => {
    if (!editingCategory.name.trim()) { showToast('Vui lòng nhập tên danh mục'); return; }
    const finalSlug = slugifyVi(editingCategory.slug) || slugifyVi(editingCategory.name);
    if (!finalSlug) { showToast('Không tạo được đường dẫn (slug) hợp lệ cho danh mục'); return; }
    if (editingCategory.parentId && editingCategory.parentId === editingCategory.id) {
      showToast('Danh mục không thể là danh mục cha của chính nó'); return;
    }
    setSavingCategory(true);
    try {
      const row: any = {
        id: editingCategory.id || undefined,
        name: editingCategory.name.trim(),
        slug: finalSlug,
        icon: editingCategory.icon || '',
        description: editingCategory.description || '',
        parent_id: editingCategory.parentId || null,
        is_active: editingCategory.isActive,
      };
      if (!editingCategory.id) {
        const maxOrder = categories.reduce((m, c) => Math.max(m, c.sortOrder || 0), 0);
        row.sort_order = maxOrder + 1;
      }
      const { error } = await supabase.from('categories').upsert(row);
      if (error) throw error;
      catalogGenRef.current++; adminGenRef.current++; sellerCatalogCacheRef.current=null;
      const meta=await loadCatalogMeta();
      setShops(meta.shops); setCategories(meta.categories);
      setProducts((prev:any[])=>prev.map((p:any)=>({...p,categoryName:meta.categories.find((c:any)=>c.id===p.categoryId)?.name||p.categoryName||p.category||''})));
      showToast(editingCategory.id ? 'Đã cập nhật danh mục' : 'Đã thêm danh mục mới');
      setEditingCategory(null);
    } catch (e: any) {
      console.error('Lưu danh mục thất bại', e);
      const dup = /duplicate|unique/i.test(e?.message || '') ? ' (đường dẫn/slug này đã được dùng, hãy đổi tên hoặc slug khác)' : '';
      showToast('Lưu danh mục thất bại: ' + (e?.message || 'vui lòng thử lại (bạn cần có quyền admin)') + dup);
    } finally {
      setSavingCategory(false);
    }
  };

  const toggleCategoryActive = async (cat) => {
    const { error } = await supabase.from('categories').update({ is_active: !cat.isActive }).eq('id', cat.id);
    if (error) { console.error(error); showToast('Không thể đổi trạng thái danh mục (bạn cần có quyền admin)'); return; }
    setCategories((prev) => prev.map((c) => (c.id === cat.id ? { ...c, isActive: !cat.isActive } : c)));
    showToast(!cat.isActive ? `Đã hiện danh mục "${cat.name}"` : `Đã ẩn danh mục "${cat.name}"`);
  };

  const moveCategory = async (cat, direction) => {
    const siblings = categories
      .filter((c) => (c.parentId || null) === (cat.parentId || null))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = siblings.findIndex((c) => c.id === cat.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;
    const other = siblings[swapIdx];
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      supabase.from('categories').update({ sort_order: other.sortOrder }).eq('id', cat.id),
      supabase.from('categories').update({ sort_order: cat.sortOrder }).eq('id', other.id),
    ]);
    if (e1 || e2) { console.error(e1 || e2); showToast('Không thể đổi thứ tự danh mục (bạn cần có quyền admin)'); return; }
    setCategories((prev) => prev.map((c) => {
      if (c.id === cat.id) return { ...c, sortOrder: other.sortOrder };
      if (c.id === other.id) return { ...c, sortOrder: cat.sortOrder };
      return c;
    }));
  };

  // Xóa an toàn: kiểm tra còn sản phẩm / danh mục con hay không TRƯỚC khi
  // cho xóa. Ràng buộc `on delete restrict` ở DB (0006_categories.sql) là
  // lớp bảo vệ cuối cùng, nhưng ở đây báo lỗi rõ ràng bằng tiếng Việt trước.
  const deleteCategory = async (cat) => {
    const { count: productCount, error: cntErr } = await supabase
      .from('products').select('id', { count: 'exact', head: true })
      .eq('category_id', cat.id).neq('status', 'deleted');
    if (cntErr) { console.error(cntErr); showToast('Không kiểm tra được sản phẩm trong danh mục, vui lòng thử lại'); return; }
    if (productCount && productCount > 0) {
      showToast(`Không thể xóa: còn ${productCount} sản phẩm thuộc danh mục "${cat.name}". Hãy chuyển sản phẩm sang danh mục khác hoặc bấm "Ẩn" thay vì xóa.`);
      return;
    }
    const hasChildren = categories.some((c) => c.parentId === cat.id);
    if (hasChildren) {
      showToast(`Không thể xóa: "${cat.name}" đang có danh mục con bên trong. Hãy xóa hoặc chuyển danh mục con trước.`);
      return;
    }
    askConfirm({
      title: 'Xóa danh mục?',
      message: `Xóa danh mục "${cat.name}"? Hành động này không thể hoàn tác.`,
      confirmLabel: 'Xóa',
      danger: true,
      onConfirm: async () => {
        const { error } = await supabase.from('categories').delete().eq('id', cat.id);
        if (error) { console.error(error); showToast('Xóa danh mục thất bại (bạn cần có quyền admin)'); setConfirmDialog(null); return; }
        setCategories((prev) => prev.filter((c) => c.id !== cat.id));
        showToast(`Đã xóa danh mục "${cat.name}"`);
        setConfirmDialog(null);
      },
    });
  };

  /* ---------- Tài chính: nạp Ví + Lịch sử giao dịch + Tài khoản ngân hàng ---------- */
  // seller_wallets/wallet_ledger/bank_accounts đều có RLS chỉ cho chủ shop
  // hoặc admin đọc (xem supabase/migrations/0010_finance_wallet_bank.sql) —
  // gọi thẳng bằng anon key của người khác sẽ trả về rỗng, không rò rỉ dữ
  // liệu tài chính của shop khác.
  // Admin quản lý nhiều shop nên cần chọn xem tài chính của shop nào; Seller
  // chỉ có đúng 1 shop của mình, không cần chọn. Khai báo sớm (trước các
  // useEffect/handler bên dưới dùng tới) để tránh lỗi "used before declaration".
  const financeShops = myUser?.role === 'admin' ? shops : (myShop ? [myShop] : []);
  const effectiveFinanceShopId = myUser?.role === 'admin'
    ? (financeShopId || financeShops[0]?.id || null)
    : (myShop?.id || null);
  const loadFinanceData = async (shopId) => {
    if (!shopId) { setWalletBalance(null); setWalletLedger([]); setBankAccounts([]); return; }
    setFinanceLoading(true);
    const [walletRes, ledgerRes, bankRes] = await Promise.all([
      supabase.from('seller_wallets').select('*').eq('shop_id', shopId).maybeSingle(),
      supabase.from('wallet_ledger').select('*').eq('shop_id', shopId).order('created_at', { ascending: false }).limit(50),
      supabase.from('bank_accounts').select('*').eq('shop_id', shopId).order('created_at', { ascending: false }),
    ]);
    setFinanceLoading(false);
    if (walletRes.error) console.error(walletRes.error);
    if (ledgerRes.error) console.error(ledgerRes.error);
    if (bankRes.error) { console.error(bankRes.error); showToast('Không thể tải danh sách tài khoản ngân hàng'); }
    // Chưa có dòng seller_wallets (shop chưa từng có đơn hoàn thành) → số dư mặc định 0.
    setWalletBalance(Number(walletRes.data?.balance ?? 0));
    setWalletLedger(ledgerRes.data || []);
    setBankAccounts(bankRes.data || []);
  };
  useEffect(() => {
    if ((sellerPage === 'wallet' || sellerPage === 'bankAccounts') && effectiveFinanceShopId) {
      loadFinanceData(effectiveFinanceShopId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellerPage, effectiveFinanceShopId]);

  // Admin: danh sách yêu cầu rút tiền đang chờ duyệt TRÊN TOÀN HỆ THỐNG (mọi
  // shop), để admin không phải bấm chọn từng shop mới thấy yêu cầu cần xử lý.
  const loadPendingWithdrawals = async () => {
    const { data, error } = await supabase
      .from('wallet_ledger')
      .select('*, shops:shop_id(name)')
      .eq('entry_type', 'withdrawal_request')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) { console.error(error); return; }
    setPendingWithdrawals(data || []);
  };
  useEffect(() => {
    if (myUser?.role === 'admin' && sellerPage === 'wallet') loadPendingWithdrawals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myUser?.role, sellerPage]);

  /* ---------- Tài khoản ngân hàng: thêm / sửa / xoá / đặt mặc định ---------- */
  const openAddBankAccount = () => setBankAccountForm({ id: null, bankName: '', accountHolderName: '', accountNumber: '', branch: '', isDefault: bankAccounts.length === 0 });
  const openEditBankAccount = (b) => setBankAccountForm({ id: b.id, bankName: b.bank_name, accountHolderName: b.account_holder_name, accountNumber: b.account_number, branch: b.branch || '', isDefault: b.is_default });

  const saveBankAccount = async () => {
    const f = bankAccountForm;
    if (!f) return;
    const bankName = f.bankName.trim();
    const holder = f.accountHolderName.trim();
    const number = f.accountNumber.trim();
    if (!bankName || !holder || !number) { showToast('Vui lòng nhập đầy đủ Ngân hàng, Chủ tài khoản và Số tài khoản'); return; }
    if (!/^[0-9]{6,20}$/.test(number)) { showToast('Số tài khoản chỉ gồm chữ số, từ 6-20 chữ số'); return; }
    const shopId = effectiveFinanceShopId;
    if (!shopId) { showToast('Không xác định được shop để lưu tài khoản ngân hàng'); return; }
    const payload = { shop_id: shopId, bank_name: bankName, account_holder_name: holder, account_number: number, branch: f.branch.trim() || null, is_default: !!f.isDefault };
    // RLS (bank_accounts_insert_own / bank_accounts_update_own) chỉ cho phép
    // chủ shop ghi vào đúng shop_id của mình — gọi hộ shop khác sẽ bị chặn.
    const { data, error } = f.id
      ? await supabase.from('bank_accounts').update(payload).eq('id', f.id).select().single()
      : await supabase.from('bank_accounts').insert(payload).select().single();
    if (error) { console.error(error); showToast('Không thể lưu tài khoản ngân hàng'); return; }
    setBankAccounts((prev) => {
      const cleared = f.isDefault ? prev.map((b) => ({ ...b, is_default: false })) : prev;
      return [data, ...cleared.filter((b) => b.id !== data.id)];
    });
    setBankAccountForm(null);
    showToast(f.id ? 'Đã cập nhật tài khoản ngân hàng' : 'Đã thêm tài khoản ngân hàng');
  };

  const deleteBankAccount = async (id) => {
    const { error } = await supabase.from('bank_accounts').delete().eq('id', id);
    if (error) { console.error(error); showToast('Không thể xóa tài khoản ngân hàng'); setConfirmDialog(null); return; }
    setBankAccounts((prev) => prev.filter((b) => b.id !== id));
    if (revealedBankAccountId === id) setRevealedBankAccountId(null);
    showToast('Đã xóa tài khoản ngân hàng');
    setConfirmDialog(null);
  };

  const setDefaultBankAccount = async (id) => {
    const { error } = await supabase.from('bank_accounts').update({ is_default: true }).eq('id', id);
    if (error) { console.error(error); showToast('Không thể đặt làm tài khoản mặc định'); return; }
    setBankAccounts((prev) => prev.map((b) => ({ ...b, is_default: b.id === id })));
    showToast('Đã đặt làm tài khoản mặc định');
  };

  /* ---------- Ví: yêu cầu rút tiền (Seller) + duyệt/điều chỉnh (Admin) ---------- */
  // Toàn bộ 3 hàm dưới đây gọi RPC SECURITY DEFINER ở DB (0006_finance_wallet_bank.sql)
  // — số dư/ledger KHÔNG bao giờ được frontend tự set trực tiếp qua update().
  const submitWithdrawal = async () => {
    const amount = Number(withdrawForm.amount);
    if (!withdrawForm.bankAccountId) { showToast('Vui lòng chọn tài khoản ngân hàng nhận tiền'); return; }
    if (!amount || amount <= 0) { showToast('Số tiền rút không hợp lệ'); return; }
    if (walletBalance !== null && amount > walletBalance) { showToast('Số dư không đủ để rút số tiền này'); return; }
    setWithdrawSubmitting(true);
    const { error } = await supabase.rpc('request_withdrawal', {
      p_shop_id: effectiveFinanceShopId, p_bank_account_id: withdrawForm.bankAccountId, p_amount: amount, p_note: withdrawForm.note.trim() || null,
    });
    setWithdrawSubmitting(false);
    if (error) { console.error(error); showToast(error.message || 'Không thể tạo yêu cầu rút tiền'); return; }
    showToast('Đã gửi yêu cầu rút tiền, chờ Admin duyệt');
    setWithdrawForm({ amount: '', bankAccountId: '', note: '' });
    loadFinanceData(effectiveFinanceShopId);
  };

  const resolveWithdrawal = async (ledgerId, approve) => {
    const { error } = await supabase.rpc('admin_resolve_withdrawal', { p_ledger_id: ledgerId, p_approve: approve, p_note: null });
    if (error) { console.error(error); showToast(error.message || 'Không thể xử lý yêu cầu rút tiền'); return; }
    showToast(approve ? 'Đã duyệt yêu cầu rút tiền' : 'Đã từ chối yêu cầu rút tiền');
    loadPendingWithdrawals();
    if (effectiveFinanceShopId) loadFinanceData(effectiveFinanceShopId);
  };

  const submitAdjustWallet = async () => {
    const amount = Number(adjustWalletForm.amount);
    if (!amount) { showToast('Vui lòng nhập số tiền điều chỉnh (có thể âm để trừ)'); return; }
    if (!adjustWalletForm.note.trim()) { showToast('Vui lòng nhập lý do điều chỉnh'); return; }
    const { error } = await supabase.rpc('admin_adjust_wallet', { p_shop_id: effectiveFinanceShopId, p_amount: amount, p_note: adjustWalletForm.note.trim() });
    if (error) { console.error(error); showToast(error.message || 'Không thể điều chỉnh số dư ví'); return; }
    showToast('Đã điều chỉnh số dư ví');
    setAdjustWalletForm({ amount: '', note: '' });
    loadFinanceData(effectiveFinanceShopId);
  };

  /* ---------- Điều hướng sản phẩm ---------- */
  const defaultVariantAttrsForProduct = (p: any): Record<string, string[]> => {
    const variants = (p?.variants || []) as any[];
    const first = variants.find((v:any) => v && v.isActive !== false && Number(v.stock || 0) > 0)
      || variants.find((v:any) => v && v.isActive !== false)
      || variants[0];
    if (!first) return {};
    const info = deriveVariantGroups(variants);
    if (!info.isGrouped) return first.name ? { [VARIANT_FLAT_GROUP]: [first.name] } : {};
    const attrs: Record<string, string[]> = {};
    for (const g of info.groups) {
      const value = first.attributes?.[g.name];
      if (value != null && value !== '') attrs[g.name] = [String(value)];
    }
    return attrs;
  };

  const openProduct = async (product) => {
    const requestId = ++detailRequestIdRef.current;
    setSelectedProductId(product.id);
    setSelectedAttrs(defaultVariantAttrsForProduct(product));
    setSelectedQty(1);
    setQtyDraft(null);
    setVariantQtyMap({});
    setVariantQtyDraftMap({});
    setGalleryIndex(0);
    setLightboxOpen(false);
    if (buyerPage !== 'product') sessionStorage.setItem('kimshop_home_scroll_y', String(window.scrollY)); setBuyerPage('product');
    window.scrollTo?.({ top: 0 });
    setProductDetailLoading(true);
    setViewedProducts((prev) => [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 20));
    if (currentUser) touchViewedProductDb(currentUser.id, product.id);

    try {
      let cached = productDetailCacheRef.current.get(product.id);
      if (!cached?.product) {
        const diskEntry = await readKimshopProductDetailCache(String(product.id));
        if (diskEntry?.product) {
          cached = { product: diskEntry.product, cachedAt: Number(diskEntry.savedAt||0) };
          productDetailCacheRef.current.set(product.id, cached);
        }
      }
      if (cached?.product) {
        setProducts((prev) => prev.some((p:any)=>p.id===cached.product.id)
          ? prev.map((p:any)=>p.id===cached.product.id ? cached.product : p)
          : [cached.product, ...prev]);
        setSelectedAttrs(defaultVariantAttrsForProduct(cached.product));
        setProductDetailLoading(false);
        if(Date.now()-Number(cached.cachedAt||0)<PRODUCT_DETAIL_CACHE_TTL){
          // Images/variants are already on disk; only reviews refresh in background.
          loadProductDetailReviews(product.id).then((reviewRows)=>{
            if(detailRequestIdRef.current!==requestId) return;
            const refreshed={...cached.product,reviews:(reviewRows||[]).map((r:any)=>({id:r.id,user:r.reviewer_name||r.user||'Khách hàng KimShop',rating:Number(r.rating||0),comment:r.comment||'',date:formatDateDMY(r.created_at||r.date)}))};
            productDetailCacheRef.current.set(product.id,{product:refreshed,cachedAt:cached.cachedAt});
            setProducts((prev)=>prev.map((p:any)=>p.id===refreshed.id?refreshed:p));
          }).catch(()=>{});
          return;
        }
      }
      const meta = storefrontMetaRef.current || { shops, categories };
      // Critical path: load the product row, variants/stock, and the full image
      // gallery together. The gallery used to be deferred, so the detail page could render
      // with only products.image_url and appear to have exactly one image.
      const [rawRes, varsRes, imgsRes] = await Promise.all([
        detailQueryRetry(
          () => supabase.from('products').select('*').eq('id', product.id).single(),
          'sản phẩm',
        ),
        detailQueryRetry(
          () => supabase.from('product_variants').select('*').eq('product_id', product.id).order('sort_order',{ascending:true}),
          'phân loại',
        ),
        detailQueryRetry(
          () => supabase.from('product_images').select('*').eq('product_id', product.id).order('sort_order',{ascending:true}),
          'ảnh sản phẩm',
        ),
      ]);
      if (rawRes?.error || !rawRes?.data) throw (rawRes?.error || new Error('Không tìm thấy sản phẩm'));
      if (varsRes?.error) throw varsRes.error;
      if (imgsRes?.error) throw imgsRes.error;
      if (detailRequestIdRef.current !== requestId) return;

      const critical = buildProducts(
        [rawRes.data],
        meta.shops || shops,
        meta.categories || categories,
        (imgsRes?.data || []) as any[],
        (varsRes?.data || []) as any[],
        [],
      )[0];
      if (critical) {
        setSelectedAttrs(defaultVariantAttrsForProduct(critical));
        productDetailCacheRef.current.set(product.id, { product: critical, cachedAt: Date.now() });
        void writeKimshopProductDetailCache(String(product.id), critical);
        setProducts((prev) => prev.some((p:any)=>p.id===critical.id)
          ? prev.map((p:any)=>p.id===critical.id ? critical : p)
          : [critical, ...prev]);
        // Variant/stock is authoritative now; the gallery images are loaded in the same critical pass.
        setProductDetailLoading(false);
      }

      // Only reviews continue in the background. Gallery + variants were already fetched
      // in the critical pass above; never download those heavy rows twice.
      loadProductDetailReviews(product.id).then((reviewRows) => {
        if (detailRequestIdRef.current !== requestId) return;
        const full = buildProducts([rawRes.data], meta.shops || shops, meta.categories || categories, (imgsRes?.data || []) as any[], (varsRes?.data || []) as any[], reviewRows)[0];
        if (!full) return;
        productDetailCacheRef.current.set(product.id, { product: full, cachedAt: Date.now() });
        void writeKimshopProductDetailCache(String(product.id), full);
        setProducts((prev) => prev.some((p:any)=>p.id===full.id)
          ? prev.map((p:any)=>p.id===full.id ? full : p)
          : [full, ...prev]);
      }).catch((e) => console.warn('Đánh giá/quan hệ sản phẩm tải nền chưa xong', e));
    } catch (e) {
      console.error('Không tải đủ dữ liệu chi tiết sản phẩm', e);
      if (detailRequestIdRef.current === requestId) showToast('Không tải đủ dữ liệu sản phẩm. Vui lòng thử lại.');
    } finally {
      if (detailRequestIdRef.current === requestId) setProductDetailLoading(false);
    }
  };

  const returnHomeWithScroll = () => {
    setBuyerPage('home');
    const raw=sessionStorage.getItem('kimshop_home_scroll_y');
    if(raw===null) return;
    const y=Number(raw);
    if(!Number.isFinite(y)) { sessionStorage.removeItem('kimshop_home_scroll_y'); return; }

    // Mobile/WebView can change document height for several frames after HOME re-renders
    // (cached cards, images, lazy sections). A single successful scroll can therefore be
    // undone by a later layout/effect. First wait until HOME is tall enough, then pin the
    // same target for a short stabilization window before clearing the saved position.
    let tries=0;
    let settled=false;
    const put=()=>{
      const maxY=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
      window.scrollTo({top:Math.min(y,maxY),left:0,behavior:'auto'});
    };
    const stabilize=()=>{
      if(settled) return;
      settled=true;
      put();
      window.setTimeout(put,90);
      window.setTimeout(put,220);
      window.setTimeout(put,420);
      window.setTimeout(()=>{ put(); sessionStorage.removeItem('kimshop_home_scroll_y'); },700);
    };
    const restore=()=>{
      tries+=1;
      const maxY=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
      if(maxY>=Math.max(0,y-8)){ stabilize(); return; }
      if(tries>=30){ stabilize(); return; }
      requestAnimationFrame(restore);
    };
    requestAnimationFrame(()=>requestAnimationFrame(restore));
  };
  const selectedProduct = products.find((p) => p.id === selectedProductId) || null;
  const isTableCodeVariant = (v:any) => {
    const attrs = v?.attributes && typeof v.attributes === 'object' ? v.attributes : {};
    return Object.keys(attrs).some((k) => /bảng mã|bang ma|mã hàng|ma hang/i.test(k)) || /^Bảng mã\s*:|^Mã hàng\s*:/i.test(String(v?.name || ''));
  };
  const isTableCodeProduct = !!selectedProduct && (selectedProduct.variants || []).some(isTableCodeVariant);
  const selectedProductImages = normalizeProductImages(selectedProduct);
  // Thông tin biến thể của sản phẩm đang xem: nhóm/tổ hợp (nếu có). Sản phẩm có danh sách
  // phân loại PHẲNG kiểu cũ (variant không có `attributes`) được coi là 1 nhóm ẢO duy nhất
  // (VARIANT_FLAT_GROUP, giá trị = product_variants.name) để dùng chung cơ chế multi-select
  // bên dưới với sản phẩm có nhóm biến thể thật.
  const selectedVariantInfo = deriveVariantGroups(selectedProduct?.variants);
  const hasFlatVariants = !selectedVariantInfo.isGrouped && (selectedProduct?.variants || []).length > 0;
  const displayVariantGroups = selectedVariantInfo.isGrouped
    ? selectedVariantInfo.groups
    : hasFlatVariants
    ? [{ name: VARIANT_FLAT_GROUP, values: (selectedProduct.variants || []).map((v: any) => v.name) }]
    : [];
  const selectedVariantGroupNames = displayVariantGroups.map((g) => g.name);
  const hasVariants = displayVariantGroups.length > 0;
  // Mục 2 (task) — sinh ra CHỈ những tổ hợp CÓ THẬT trong selectedProduct.variants khớp với
  // các giá trị đã chọn ở MỌI nhóm (chưa chọn đủ nhóm nào thì chưa có tổ hợp nào). Không tự
  // bịa tổ hợp không tồn tại trong DB.
  const allGroupsHaveSelection = selectedVariantGroupNames.length > 0 && selectedVariantGroupNames.every((g) => (selectedAttrs[g] || []).length > 0);
  const selectedRealVariants = !allGroupsHaveSelection
    ? []
    : hasFlatVariants
    ? (selectedProduct.variants || []).filter((v: any) => (selectedAttrs[VARIANT_FLAT_GROUP] || []).includes(v.name))
    : cartesianAttrs(selectedVariantGroupNames.map((g) => ({ name: g, values: selectedAttrs[g] || [] })))
        .map((attrs) => (selectedProduct.variants || []).find((v: any) => selectedVariantGroupNames.every((g) => v.attributes[g] === attrs[g])))
        .filter(Boolean);
  // Chỉ tổ hợp THẬT + đang bán (isActive !== false) + còn hàng mới được dùng để thêm giỏ
  // hàng/Mua Ngay và tính tồn kho tối đa cho ô Số lượng (mục 2 + mục 6: không âm thầm rơi về
  // tổ hợp khác — tổ hợp hết hàng/tắt đơn giản là bị loại khỏi hành động mua).
  const purchasableSelectedVariants = selectedRealVariants.filter((v: any) => v && v.isActive !== false && Number(v.stock || 0) > 0);
  // Đã chọn đủ giá trị mọi nhóm nhưng không còn tổ hợp nào mua được (hết hàng/tắt hết) —
  // dùng để hiện hướng dẫn ngắn thay vì chỉ khoá nút mà không rõ lý do (mục 6).
  const hasIncompleteOrUnavailableSelection = hasVariants && (!allGroupsHaveSelection || purchasableSelectedVariants.length === 0);
  const activeVariant = purchasableSelectedVariants[0] || null;
  const displayPrice = activeVariant ? activeVariant.price : (selectedProduct?.price || 0);
  const displayOriginalPrice = activeVariant?.originalPrice != null ? activeVariant.originalPrice : (selectedProduct?.originalPrice || 0);
  const displayStock = activeVariant ? activeVariant.stock : (selectedProduct?.stock || 0);
  const activeVariantImage = activeVariant?.imageUrl || '';
  // Mục 4 — tối đa ô Số lượng: nhỏ nhất trong tồn kho của TẤT CẢ tổ hợp đã chọn; chưa chọn tổ
  // hợp nào (hoặc sản phẩm không có biến thể) thì giữ hành vi tồn kho không-biến-thể cũ
  // (displayStock ở trên).
  const quantityMaxStock = purchasableSelectedVariants.length > 0
    ? Math.min(...purchasableSelectedVariants.map((v: any) => Number(v.stock || 0)))
    : displayStock;
  // CLAUDE-VARIANT-QTY-COMPACT-TASK.md mục C/D — từ 2 real (active, còn hàng) variant được
  // chọn trở lên thì chuyển sang khung "Số lượng từng loại" (per-variant), thay vì 1 ô Số
  // lượng chung như trước. Đúng 1 real variant (hoặc sản phẩm không có biến thể) vẫn giữ ô
  // Số lượng chính như cũ.
  const isMultiVariantQty = hasVariants && purchasableSelectedVariants.length >= 2;
  const variantQtyTotal = purchasableSelectedVariants.reduce((s: number, v: any) => s + (variantQtyMap[v.id] || 0), 0);
  const multiVariantPriceTotal = purchasableSelectedVariants.reduce((sum: number, v: any) => {
    const qty = variantQtyMap[v.id] ?? 1;
    return sum + Number(v.price || 0) * qty;
  }, 0);
  const multiVariantOriginalPriceTotal = purchasableSelectedVariants.reduce((sum: number, v: any) => {
    const qty = variantQtyMap[v.id] ?? 1;
    const unitOriginal = v.originalPrice != null && Number(v.originalPrice) > 0 ? Number(v.originalPrice) : Number(v.price || 0);
    return sum + unitOriginal * qty;
  }, 0);
  const purchaseDisplayPrice = isMultiVariantQty
      ? multiVariantPriceTotal
      : Number(displayPrice || 0) * Math.max(1, Number(selectedQty || 1));
    const purchaseDisplayOriginalPrice = isMultiVariantQty
      ? multiVariantOriginalPriceTotal
      : Number(displayOriginalPrice || 0) * Math.max(1, Number(selectedQty || 1));
  const needsVariantSelection = hasVariants && (!allGroupsHaveSelection || selectedRealVariants.length === 0);
  const isOutOfStockForPurchase = hasVariants
    ? (!needsVariantSelection && selectedRealVariants.length > 0 && purchasableSelectedVariants.length === 0)
    : (displayStock === 0);
  const purchaseActionLabel = needsVariantSelection ? 'Chọn phân loại' : (isOutOfStockForPurchase ? 'Hết hàng' : 'Mua Ngay');
  const purchaseActionDisabled = hasVariants
    ? (purchasableSelectedVariants.length === 0 || (isMultiVariantQty && variantQtyTotal === 0))
    : (displayStock === 0);
  const galleryImagesForDisplay = activeVariantImage
    ? Array.from(new Set([activeVariantImage, ...selectedProductImages]))
    : selectedProductImages;
  // Nhãn compact cho 1 dòng trong khung "Số lượng từng loại", vd "Trắng · Vỏ" — ghép giá trị
  // của variant đó ở mọi nhóm biến thể (hoặc chính tên variant với sản phẩm phân loại PHẲNG).
  const variantRowLabel = (v: any) => (
    hasFlatVariants ? v.name : selectedVariantGroupNames.map((g) => v.attributes?.[g]).filter(Boolean).join(' · ')
  );
  // Giữ state qty theo `product_variants.id` để không đụng vào các dòng vẫn còn được chọn khi
  // người dùng bấm thêm/bớt giá trị khác (mục C: "Giữ quantity state của rows vẫn còn
  // selected, không reset vô cớ"). Tổ hợp mới xuất hiện => mặc định 1; bỏ chọn => dòng biến
  // mất khỏi cả 2 map.
  const purchasableSelectedVariantIds = purchasableSelectedVariants.map((v: any) => v.id).join(',');
  useEffect(() => {
    const ids = purchasableSelectedVariantIds ? purchasableSelectedVariantIds.split(',') : [];
    const idSet = new Set(ids);
    setVariantQtyMap((prev) => {
      const next: Record<string, number> = {};
      ids.forEach((id) => { next[id] = prev[id] != null ? prev[id] : 1; });
      return next;
    });
    setVariantQtyDraftMap((prev) => {
      const next: Record<string, string> = {};
      Object.keys(prev).forEach((id) => { if (idSet.has(id)) next[id] = prev[id]; });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchasableSelectedVariantIds]);
  // Mục 1 — bấm 1 giá trị: CHƯA chọn thì chọn, ĐÃ chọn thì bỏ chọn; cho phép chọn NHIỀU giá
  // trị trong CÙNG 1 nhóm cùng lúc (không ép chỉ 1 giá trị/nhóm như UX cũ).
  const toggleVariantAttr = (groupName: string, value: string) => {
    setSelectedAttrs((prev) => {
      const current = prev[groupName] || [];
      const removing = current.includes(value);
      const next = removing ? current.filter((v) => v !== value) : [...current, value];
      const out: Record<string, string[]> = { ...prev, [groupName]: next };
      if (groupName === 'Mã máy') {
        if (removing) {
          if ((out['Loại'] || []).length === 1 && out['Loại'][0] === 'Full') out['Loại'] = [];
        } else {
          const matching = (selectedProduct?.variants || []).filter((v: any) => v?.attributes?.['Mã máy'] === value && v.isActive !== false);
          const types = Array.from(new Set(matching.map((v: any) => String(v?.attributes?.['Loại'] || '').trim()).filter(Boolean)));
          if (types.length === 1 && types[0] === 'Full') out['Loại'] = ['Full'];
        }
      }
      return out;
    });
    setSelectedQty(1);
    setQtyDraft(null);
    setGalleryIndex(0);
  };
  // Mục A — nhập số lượng (ô chính): chấp nhận gõ trực tiếp vào ô input, chuẩn hoá
  // NaN/rỗng/âm/thập phân về giá trị hợp lệ gần nhất, tối thiểu 1, tối đa quantityMaxStock.
  // Chỉ gọi khi COMMIT (blur/Enter/+/-) — xem `qtyDraft` cho trạng thái đang gõ dở.
  const commitQty = (raw: number | string) => {
    let n = Math.floor(Number(raw));
    const max = Math.max(1, quantityMaxStock || 1);
    if (!Number.isFinite(n) || n < 1) n = 1;
    if (n > max) n = max;
    setSelectedQty(n);
    setQtyDraft(null);
  };
  // Mục C — commit 1 dòng trong khung "Số lượng từng loại": rỗng/âm/NaN => 0 (nghĩa là KHÔNG
  // mua tổ hợp đó), thập phân => floor, vượt tồn kho riêng của variant => clamp về tồn kho.
  const commitVariantQty = (variantId: string, raw: number | string, maxStock: number) => {
    let n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n < 0) n = 0;
    const max = Math.max(0, maxStock || 0);
    if (n > max) n = max;
    setVariantQtyMap((prev) => ({ ...prev, [variantId]: n }));
    setVariantQtyDraftMap((prev) => {
      const next = { ...prev };
      delete next[variantId];
      return next;
    });
  };

  /* ---------- Giỏ hàng ---------- */
  // Debounce Supabase writes per cart row. UI remains immediate.
  const cartQtyWriteRef = useRef<Record<string, { timer:any; latestQty:number; sending:boolean; resendNeeded:boolean; cancelled:boolean; inFlight:Promise<any>|null; userId:string; productId:string; variant:string }>>({});
  const CART_QTY_WRITE_DEBOUNCE_MS=500;
  const sendCartQtyWrite=(key:string)=>{
    const entry=cartQtyWriteRef.current[key]; if(!entry||entry.cancelled)return;
    entry.timer=null;
    if(entry.sending){entry.resendNeeded=true;return;}
    entry.sending=true;
    const request=upsertCartItemDb(entry.userId,entry.productId,entry.variant,entry.latestQty);
    entry.inFlight=request;
    request.finally(()=>{
      const cur=cartQtyWriteRef.current[key]; if(!cur||cur!==entry)return;
      cur.sending=false; cur.inFlight=null;
      if(!cur.cancelled&&cur.resendNeeded){cur.resendNeeded=false;sendCartQtyWrite(key);}
    });
  };
  const scheduleCartQtyWrite=(userId:string,productId:string,variant:string,qty:number)=>{
    const key=cartKey(productId,variant);
    const entry=cartQtyWriteRef.current[key]||{timer:null,latestQty:qty,sending:false,resendNeeded:false,cancelled:false,inFlight:null,userId,productId,variant};
    entry.latestQty=qty;entry.userId=userId;entry.productId=productId;entry.variant=variant;entry.cancelled=false;
    if(entry.timer)clearTimeout(entry.timer);
    entry.timer=window.setTimeout(()=>sendCartQtyWrite(key),CART_QTY_WRITE_DEBOUNCE_MS);
    cartQtyWriteRef.current[key]=entry;
  };
  const flushCartQtyWrite=(key:string)=>{const e=cartQtyWriteRef.current[key];if(!e||!e.timer)return;clearTimeout(e.timer);sendCartQtyWrite(key);};
  const flushAllCartQtyWrites=()=>Object.keys(cartQtyWriteRef.current).forEach(flushCartQtyWrite);
  const cancelCartQtyWrite=async(key:string)=>{
    const e=cartQtyWriteRef.current[key];if(!e)return;
    if(e.timer)clearTimeout(e.timer);e.timer=null;e.cancelled=true;e.resendNeeded=false;
    // Serialize delete after any already in-flight upsert so an old write cannot resurrect a deleted row.
    if(e.inFlight){try{await e.inFlight;}catch{}}
    if(cartQtyWriteRef.current[key]===e)delete cartQtyWriteRef.current[key];
  };
  const cancelCartQtyWriteThenDelete=async(key:string,userId:string,productId:string,variant:string)=>{await cancelCartQtyWrite(key);return deleteCartItemDb(userId,productId,variant);};
  const prevBuyerPageForCartFlushRef=useRef(buyerPage);
  useEffect(()=>{const prev=prevBuyerPageForCartFlushRef.current;if((prev==='cart'||prev==='checkout')&&buyerPage!==prev)flushAllCartQtyWrites();prevBuyerPageForCartFlushRef.current=buyerPage;},[buyerPage]);
  useEffect(()=>{const vis=()=>{if(document.hidden)flushAllCartQtyWrites();};const hide=()=>flushAllCartQtyWrites();document.addEventListener('visibilitychange',vis);window.addEventListener('pagehide',hide);return()=>{document.removeEventListener('visibilitychange',vis);window.removeEventListener('pagehide',hide);};},[]);

  const addToCart = (product, variant, qty) => {
    const key = cartKey(product.id, variant);
    const existing = cart.find((c) => c.key === key);
    const maxStock = cartAvailableStock(product, variant);
    const finalQty = existing ? Math.min(existing.qty + qty, maxStock) : Math.min(qty, maxStock);
    setCart((prev) => {
      if (existing) return prev.map((c) => (c.key === key ? { ...c, qty: finalQty } : c));
      return [...prev, { key, productId: product.id, variant, qty: finalQty }];
    });
    setSelectedCartIds((prev) => (prev.includes(key) ? prev : [...prev, key]));
    if (currentUser) upsertCartItemDb(currentUser.id, product.id, variant, finalQty);
  };

  const updateCartQty = (key, delta) => {
    const current = cart.find((c) => c.key === key);
    if (!current) return;
    const product = products.find((p) => p.id === current.productId);
    const max = product ? cartAvailableStock(product, current.variant) : 99;
    const newQty = Math.max(1, Math.min(current.qty + delta, max));
    setCart((prev) => prev.map((c) => (c.key === key ? { ...c, qty: newQty } : c)));
    if (currentUser) scheduleCartQtyWrite(currentUser.id, current.productId, current.variant, newQty);
  };

  const removeCartItem = (key) => {
    const current = cart.find((c) => c.key === key);
    setCart((prev) => prev.filter((c) => c.key !== key));
    setSelectedCartIds((prev) => prev.filter((k) => k !== key));
    if (currentUser && current) void cancelCartQtyWriteThenDelete(key,currentUser.id,current.productId,current.variant);
    else void cancelCartQtyWrite(key);
  };

  const toggleCartSelect = (key) => {
    setSelectedCartIds((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const cartItems = cart
    .map((c) => ({ ...c, product: products.find((p) => p.id === c.productId) }))
    .filter((c) => c.product);

  const groupedCart = cartItems.reduce((acc, item) => {
    const shop = item.product.shopName;
    if (!acc[shop]) acc[shop] = [];
    acc[shop].push(item);
    return acc;
  }, {});

  const allCartKeys = cartItems.map((c) => c.key);
  const allSelected = allCartKeys.length > 0 && allCartKeys.every((k) => selectedCartIds.includes(k));
  const toggleSelectAll = () => setSelectedCartIds(allSelected ? [] : allCartKeys);

  const toggleShopSelect = (shopItems) => {
    const keys = shopItems.map((i) => i.key);
    const allSel = keys.every((k) => selectedCartIds.includes(k));
    setSelectedCartIds((prev) => (allSel ? prev.filter((k) => !keys.includes(k)) : [...new Set([...prev, ...keys])]));
  };

  const selectedItems = cartItems.filter((c) => selectedCartIds.includes(c.key));
  const cartUnitPrice = (product: any, variant: string, qty: number) =>
    variantQtyUnitPrice(String(product?.id || ''), qty, cartBaseUnitPrice(product, variant), variantQtyPromos);
  const subtotal = selectedItems.reduce((s, c) => s + cartUnitPrice(c.product, c.variant, c.qty) * c.qty, 0);

  // Giỏ hàng thu nhỏ khi rê chuột vào icon giỏ hàng trên header
  const cartTotalQty = cartItems.reduce((s, c) => s + c.qty, 0);
  const cartPreviewItems = [...cartItems].slice(-5).reverse();
  const cartPreviewShownQty = cartPreviewItems.reduce((s, c) => s + c.qty, 0);
  const extraCartQty = Math.max(0, cartTotalQty - cartPreviewShownQty);

  const saveSelectedToWishlist = () => {
    if (selectedItems.length === 0) { showToast('Vui lòng chọn sản phẩm cần lưu'); return; }
    const ids: string[] = Array.from(new Set<string>(selectedItems.map((i) => String(i.product.id))));
    const newWishlistIds: string[] = ids.filter((id: string) => !wishlist.includes(id));
    setWishlist((prev) => [...new Set([...prev, ...ids])]);
    const keysToRemove = selectedItems.map((i) => i.key);
    const itemsToRemove = selectedItems.map((i) => ({ productId: i.productId, variant: i.variant }));
    setCart((prev) => prev.filter((c) => !keysToRemove.includes(c.key)));
    setSelectedCartIds((prev) => prev.filter((k) => !keysToRemove.includes(k)));
    showToast('Đã lưu vào mục Đã thích');
    if (currentUser) {
      newWishlistIds.forEach((id) => addWishlistItemDb(currentUser.id, id));
      itemsToRemove.forEach((i) => deleteCartItemDb(currentUser.id, i.productId, i.variant));
    }
  };

  const removeSelectedFromCart = () => {
    if (selectedItems.length === 0) { showToast('Vui lòng chọn sản phẩm cần xóa'); return; }
    const keysToRemove = selectedItems.map((i) => i.key);
    const itemsToRemove = selectedItems.map((i) => ({ productId: i.productId, variant: i.variant }));
    setCart((prev) => prev.filter((c) => !keysToRemove.includes(c.key)));
    setSelectedCartIds((prev) => prev.filter((k) => !keysToRemove.includes(k)));
    showToast('Đã xóa sản phẩm khỏi giỏ hàng');
    if (currentUser) itemsToRemove.forEach((i) => deleteCartItemDb(currentUser.id, i.productId, i.variant));
  };

  // Bay hiệu ứng ảnh sản phẩm vào icon giỏ hàng
  const flyToCart = (imgEl) => {
    if (!imgEl || !cartIconRef.current) return;
    const startRect = imgEl.getBoundingClientRect();
    const endRect = cartIconRef.current.getBoundingClientRect();
    const flying = imgEl.cloneNode(true);
    Object.assign(flying.style, {
      position: 'fixed', left: `${startRect.left}px`, top: `${startRect.top}px`,
      width: `${startRect.width}px`, height: `${startRect.height}px`,
      borderRadius: '10px', zIndex: 9999, objectFit: 'cover', pointerEvents: 'none',
      transition: 'all 0.6s cubic-bezier(0.55,0,1,0.45)', boxShadow: '0 4px 14px rgba(0,0,0,0.25)',
    });
    document.body.appendChild(flying);
    flying.getBoundingClientRect();
    requestAnimationFrame(() => {
      Object.assign(flying.style, {
        left: `${endRect.left + endRect.width / 2 - 10}px`,
        top: `${endRect.top + endRect.height / 2 - 10}px`,
        width: '20px', height: '20px', opacity: '0.3',
      });
    });
    setTimeout(() => {
      flying.remove();
      setCartBump(true);
      setTimeout(() => setCartBump(false), 300);
    }, 620);
  };

  // Danh sách sản phẩm dùng cho trang Thanh Toán: ưu tiên Mua Ngay (multi-variant trước, rồi
  // đơn lẻ), ngược lại lấy từ giỏ hàng đã chọn. Mỗi dòng multi-variant giữ đúng
  // variant_id/variant name/qty/ảnh của đúng tổ hợp qua findCartVariant/cartItemImage —
  // backend checkout_place_order (0013) vẫn tự tra lại giá/stock thật theo tên variant.
  const checkoutItems = (buyNowItems && buyNowItems.length > 0)
    ? buyNowItems
        .map((bi) => ({ key: cartKey(bi.productId, bi.variant), productId: bi.productId, variant: bi.variant, qty: bi.qty, product: products.find((p) => p.id === bi.productId) }))
        .filter((c) => c.product)
    : buyNowItem
    ? [{ key: cartKey(buyNowItem.productId, buyNowItem.variant), productId: buyNowItem.productId, variant: buyNowItem.variant, qty: buyNowItem.qty, product: products.find((p) => p.id === buyNowItem.productId) }].filter((c) => c.product)
    : selectedItems;
  const checkoutSubtotal = checkoutItems.reduce((s, c) => s + cartUnitPrice(c.product, c.variant, c.qty) * c.qty, 0);

  // Gom sản phẩm Thanh Toán theo shop -> dùng CHUNG cho preview voucher lẫn
  // payload đặt hàng thật, tránh viết 2 lần logic gom nhóm khác nhau.
  // subtotal ở đây CHỈ để hiển thị/ước tính (preview_voucher) — giá THẬT ghi vào đơn luôn do
  // checkout_place_order tự tra lại product_variants trong DB, không tin giá trị này.
  const buildCheckoutGroups = () => {
    const groups: Record<string, any[]> = {};
    checkoutItems.forEach((item) => {
      const shop = item.product.shopName;
      if (!groups[shop]) groups[shop] = [];
      groups[shop].push(item);
    });
    return Object.entries(groups).map(([shop, items]) => {
      const matchedShop = shops.find((s) => s.name === shop);
      return {
        shop_id: matchedShop ? matchedShop.id : null,
        shop_name: shop,
        subtotal: items.reduce((s, i) => s + cartUnitPrice(i.product, i.variant, i.qty) * i.qty, 0),
        items: items.map((i) => ({ product_id: i.product.id, variant: i.variant, qty: i.qty, product_image: cartItemImage(i.product, i.variant) })),
      };
    });
  };

  // discountAmount/finalShipping ở đây chỉ là ƯỚC TÍNH để hiển thị UI trước
  // khi đặt hàng, lấy từ kết quả RPC `preview_voucher` (server đã tra thật
  // bảng vouchers). Số tiền CHÍNH THỨC ghi vào đơn luôn do
  // `checkout_place_order` tự tính lại — nếu voucher là voucher riêng của 1
  // shop trong khi giỏ hàng có nhiều shop, số ước tính này có thể lệch nhẹ so
  // với cách chia theo từng đơn thật (voucher chỉ áp cho đúng shop đó).
  // Task 2 — Gợi ý voucher ở ô nhập mã: lọc TRỰC TIẾP từ state `vouchers`
  // (bảng thật public.vouchers, nạp qua loadAdminData/dbVoucherToUi, tự cập
  // nhật realtime — xem 'kimshop-live' channel ở trên) theo đúng cấu hình
  // hiện có, KHÔNG hardcode mã nào:
  //  - is_active=false / hết hạn (ngoài [startsAt,endsAt]) / hết lượt
  //    (usageLimit đã đạt) -> loại khỏi gợi ý.
  //  - chỉ gợi ý voucher Toàn nền tảng (shopId=null) hoặc voucher của đúng
  //    (các) shop đang có trong giỏ hàng Thanh Toán hiện tại.
  //  - Admin/Seller có thể thấy thêm voucher tắt/hết hạn qua RLS (để họ quản
  //    lý), nên vẫn phải tự lọc lại ở đây để KHÁCH không bao giờ thấy gợi ý
  //    mã không dùng được, kể cả khi tài khoản đang đăng nhập là admin/seller.
  const voucherSuggestions = (() => {
    const now = new Date();
    const cartShopIds = new Set(buildCheckoutGroups().map((g) => g.shop_id).filter(Boolean));
    const q = checkoutInfo.voucher.trim().toUpperCase();
    return vouchers
      .filter((v) => {
        if (!v.isActive) return false;
        if (new Date(v.startsAt) > now || new Date(v.endsAt) < now) return false;
        if (v.usageLimit != null && v.usedCount >= v.usageLimit) return false;
        if (v.shopId && !cartShopIds.has(v.shopId)) return false;
        if (q && !v.code.includes(q)) return false;
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 6);
  })();

  const voucherApplied = !!voucherResult?.applied;
  const discountAmount = voucherApplied ? Number(voucherResult.discount_amount || 0) : 0;
  const baseShipping = checkoutSubtotal === 0 ? 0 : SHIPPING_FEE;
  const finalShipping = (voucherApplied && voucherResult.is_freeship) ? 0 : baseShipping;
  const finalTotal = Math.max(0, checkoutSubtotal - discountAmount + finalShipping);

  const applyVoucher = async () => {
    const code = checkoutInfo.voucher.trim();
    if (!code) { setVoucherMsg(''); setVoucherResult(null); return; }
    if (checkingVoucher) return;
    setCheckingVoucher(true);
    try {
      // [gift-checkout] include product lines in voucher preview so product-scoped gift vouchers are checked correctly.
      const groups = buildCheckoutGroups().map((g) => ({
        shop_id: g.shop_id,
        subtotal: g.subtotal,
        items: (g.items || []).map((it: any) => {
          const ci: any = checkoutItems.find((x: any) => x.productId === it.product_id && (x.variant || '') === (it.variant || ''));
          return {
            ...it,
            line_subtotal: ci ? cartUnitPrice(ci.product, ci.variant, ci.qty) * ci.qty : 0,
          };
        }),
      }));
      const { data, error } = await supabase.rpc('preview_voucher', { p_code: code, p_groups: groups });
      if (error) {
        console.error('Kiểm tra voucher thất bại', error);
        setVoucherResult(null);
        setVoucherMsg('Không kiểm tra được mã giảm giá, vui lòng thử lại');
        return;
      }
      setVoucherResult(data);
      if (data?.valid) setVoucherMsg(`Áp dụng thành công${data.description ? ': ' + data.description : ''}`);
      else setVoucherMsg(data?.error || 'Mã giảm giá không hợp lệ');
    } finally {
      setCheckingVoucher(false);
    }
  };

  const updateCheckoutQty = (item, delta) => {
    const max = item.product ? cartAvailableStock(item.product, item.variant) : 99;
    if (buyNowItems && buyNowItems.length > 0) {
      setBuyNowItems((prev) => (prev || []).map((bi) => (cartKey(bi.productId, bi.variant) === item.key ? { ...bi, qty: Math.max(1, Math.min(bi.qty + delta, max)) } : bi)));
    } else if (buyNowItem) {
      setBuyNowItem((prev) => (prev ? { ...prev, qty: Math.max(1, Math.min(prev.qty + delta, max)) } : prev));
    } else {
      updateCartQty(item.key, delta);
    }
    // Bấm nút -/+ khi đang có giá trị nháp dở dang trong ô input (VD: vừa xoá số để gõ
    // số mới rồi lại bấm nút) thì bỏ nháp đó, để ô hiển thị đúng số lượng thật vừa cập nhật.
    setCheckoutQtyDrafts((prev) => {
      if (!(item.key in prev)) return prev;
      const next = { ...prev };
      delete next[item.key];
      return next;
    });
  };

  // Đặt số lượng TUYỆT ĐỐI cho 1 dòng checkout (khác updateCheckoutQty là cộng/trừ delta).
  // Dùng khi người dùng gõ trực tiếp vào ô số lượng. Luôn ép về số nguyên hợp lệ,
  // tối thiểu 1, và không vượt quá tồn kho thật của đúng biến thể/sản phẩm đó.
  const setCheckoutQty = (item, qty) => {
    const max = item.product ? cartAvailableStock(item.product, item.variant) : 99;
    const safeMax = Math.max(1, max);
    const clamped = Math.max(1, Math.min(Math.floor(qty), safeMax));
    if (buyNowItems && buyNowItems.length > 0) {
      setBuyNowItems((prev) => (prev || []).map((bi) => (cartKey(bi.productId, bi.variant) === item.key ? { ...bi, qty: clamped } : bi)));
    } else if (buyNowItem) {
      setBuyNowItem((prev) => (prev ? { ...prev, qty: clamped } : prev));
    } else {
      const current = cart.find((c) => c.key === item.key);
      if (!current) return;
      setCart((prev) => prev.map((c) => (c.key === item.key ? { ...c, qty: clamped } : c)));
      if (currentUser) upsertCartItemDb(currentUser.id, current.productId, current.variant, clamped);
    }
  };

  // Người dùng gõ vào ô số lượng checkout: chỉ giữ lại chữ số, cho phép rỗng tạm thời
  // (đang xoá để gõ số mới) — CHƯA chuẩn hoá/clamp lúc này.
  const handleCheckoutQtyInput = (item, rawValue: string) => {
    const cleaned = rawValue.replace(/[^0-9]/g, '');
    setCheckoutQtyDrafts((prev) => ({ ...prev, [item.key]: cleaned }));
  };

  // Chuẩn hoá khi rời ô (blur) hoặc nhấn Enter: rỗng/NaN/âm -> về số lượng tối thiểu hợp
  // lệ (1), chỉ nhận số nguyên, và clamp theo tồn kho thật (biến thể nếu có, sản phẩm nếu
  // không có biến thể) thông qua setCheckoutQty ở trên.
  const commitCheckoutQty = (item) => {
    const raw = checkoutQtyDrafts[item.key];
    if (raw === undefined) return;
    const parsed = parseInt(raw, 10);
    const safeQty = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    setCheckoutQty(item, safeQty);
    setCheckoutQtyDrafts((prev) => {
      if (!(item.key in prev)) return prev;
      const next = { ...prev };
      delete next[item.key];
      return next;
    });
  };

  const goToCheckout = () => {
    if (selectedItems.length === 0) { showToast('Vui lòng chọn sản phẩm để thanh toán'); return; }
    setBuyNowItem(null);
    setBuyNowItems(null);
    setBuyerPage('checkout');
    window.scrollTo?.({ top: 0 });
  };

  // [TASK 3A] Luồng đặt hàng an toàn.
  // - Disable nút + hiện trạng thái xử lý NGAY khi bấm (setPlacingOrder(true) trước
  //   khi làm bất kỳ việc gì khác).
  // - Chống double-click/double-submit bằng khoá đồng bộ `placingOrderRef` (kiểm
  //   tra + set ngay trong cùng 1 lệnh, không phụ thuộc vào state bất đồng bộ).
  // - Đơn hàng CHỈ được coi là thành công khi RPC `checkout_place_order` trả về
  //   không lỗi. KHÔNG có bước gửi Telegram hay điều kiện nào khác chen vào đây.
  // - Lỗi: giữ nguyên trang Thanh Toán + sản phẩm/số lượng/voucher y nguyên, hiện
  //   lỗi dễ hiểu (banner + toast), bật lại nút để bấm lại.
  // - Thành công: CHỈ lưu kết quả (order id/order_code/...) vào state cho Task 3B
  //   dùng tiếp. KHÔNG chuyển trang, KHÔNG hiện màn "Đặt hàng thành công", KHÔNG
  //   xoá giỏ hàng, KHÔNG reset form — những việc đó thuộc Task 3B.
  const placeOrder = async () => {
    if (placingOrderRef.current) return; // đang có 1 request chạy — chặn ngay, không cho gửi thêm
    
    if (!checkoutInfo.name.trim() || !checkoutInfo.phone.trim() || !checkoutInfo.address.trim()) {
      showToast('Vui lòng nhập đầy đủ thông tin nhận hàng');
      return;
    }
    if (checkoutItems.length === 0) { showToast('Không có sản phẩm để đặt hàng'); return; }

    placingOrderRef.current = true;
    setPlacingOrder(true);
    setCheckoutError('');
    try {
      // Chỉ gửi lên product_id/variant/qty — KHÔNG gửi bất kỳ số tiền nào.
      // Đơn giá, tạm tính, phí ship, giảm giá, tổng tiền đều được hàm
      // checkout_place_order tính lại từ dữ liệu thật trong DB. Mã giảm giá
      // cũng được server tự tra + xác thực lại từ đầu (không tin kết quả
      // preview_voucher ở client) — xem 0006_vouchers.sql.
      const payload = {
        customer_name: checkoutInfo.name.trim(),
        customer_phone: checkoutInfo.phone.trim(),
        customer_address: checkoutInfo.address.trim(),
        note: checkoutInfo.note.trim(),
        payment_method: checkoutInfo.payment,
        voucher_code: checkoutInfo.voucher.trim() || null,
        groups: buildCheckoutGroups().map(({ subtotal, ...g }) => g),
      };
      const { data, error } = await supabase.rpc('checkout_place_order', { payload });
      if (error) {
        // Xác nhận đơn hàng THẤT BẠI — không đụng tới cart/checkoutInfo/voucher,
        // không chuyển trang. Người dùng vẫn đang ở trang Thanh Toán với đầy đủ
        // thông tin đã nhập, chỉ cần bấm lại.
        console.error('Đặt hàng thất bại', error);
        const msg = error.message || 'Đặt hàng thất bại, vui lòng thử lại';
        setCheckoutError(msg);
        showToast(msg);
        return;
      }
      // Xác nhận đơn hàng THÀNH CÔNG duy nhất dựa trên việc RPC không trả lỗi ở
      // trên — không có điều kiện phụ nào khác (vd Telegram) được dùng để quyết
      // định điều này.
      //
      // [TASK 3A] Lưu kết quả để Task 3B dùng tiếp.
      const placedOrders = Array.isArray(data) ? data : (data ? [data] : []);
      setLastPlacedOrderResult(placedOrders);

      if (!currentUser && placedOrders.length) {
        const checkoutGroupsForGuest = buildCheckoutGroups();
        const nowIso = new Date().toISOString();
        const guestSnapshots = placedOrders.map((po: any, idx: number) => {
          const g: any = checkoutGroupsForGuest[idx] || {};
          const groupItems = Array.isArray(g.items) ? g.items : [];
          const items = groupItems.map((it: any) => {
            const p: any = products.find((x: any) => x.id === it.product_id);
            const matchingCheckout: any = checkoutItems.find((x: any) => x.productId === it.product_id && (x.variant || '') === (it.variant || ''));
            return {
              productId: it.product_id,
              name: p?.name || matchingCheckout?.name || 'Sản phẩm',
              image: p?.image || matchingCheckout?.image || '',
              variant: it.variant || '',
              qty: Number(it.qty || 1),
              price: Number(matchingCheckout?.price ?? p?.price ?? 0),
              originalPrice: Number(matchingCheckout?.originalPrice ?? p?.originalPrice ?? p?.price ?? 0),
            };
          });
          return {
            id: po.id, order_code: po.order_code, shopId: g.shop_id || null,
            shopName: po.shop_name || g.shop_name || 'Shop',
            orderStatus: checkoutInfo.payment === 'cod' ? 'Chờ giao hàng' : 'Chờ thanh toán',
            paymentMethod: checkoutInfo.payment, totalAmount: Number(po.total_amount || 0), total: Number(po.total_amount || 0),
            createdAt: nowIso, customerName: checkoutInfo.name.trim(), customerPhone: checkoutInfo.phone.trim(),
            customerAddress: checkoutInfo.address.trim(), items,
          };
        }).filter((o: any) => o.id);
        const ids = guestSnapshots.map((o: any) => o.id);
        setGuestOrderIds((prev: any[]) => [...new Set([...prev, ...ids])]);
        setOrders((prev: any[]) => [...guestSnapshots, ...prev.filter((o: any) => !ids.includes(o.id))]);
        writeLocalJSON(GUEST_ORDER_IDS_LS_KEY, [...new Set([...readLocalJSON(GUEST_ORDER_IDS_LS_KEY, []), ...ids])]);
        const oldSnapshots = readLocalJSON(GUEST_ORDERS_LS_KEY, []);
        writeLocalJSON(GUEST_ORDERS_LS_KEY, [...guestSnapshots, ...oldSnapshots.filter((o: any) => !ids.includes(o.id))]);
      }

      // [TASK 3B] Từ đây trở xuống CHỈ chạy sau khi khối `if (error)` ở trên đã
      // return — nghĩa là RPC checkout_place_order đã xác nhận tạo đơn thành
      // công. Đây là NƠI DUY NHẤT gọi các bước sau (không có bước gọi lại
      // checkout_place_order lần thứ hai ở Task 3B).
      //
      // Thứ tự: (1) xoá đúng các dòng vừa mua khỏi giỏ (nếu chúng thật sự đến
      // từ giỏ hàng) -> (2) dọn state Mua Ngay/voucher/nháp số lượng của phiên
      // Thanh Toán vừa xong -> (3) bật màn "✓ Đặt hàng thành công" (có mã đơn)
      // -> (4) điều hướng sang "Đơn Mua của tôi" ngay, không để khách đứng lại
      // ở trang Thanh Toán cũ -> (5) làm mới cart/đơn hàng thật từ Supabase.
      const purchasedFromCart = !(buyNowItems && buyNowItems.length > 0) && !buyNowItem;
      if (purchasedFromCart) {
        // checkoutItems lúc này CHÍNH LÀ selectedItems (các dòng giỏ hàng đã
        // chọn để đặt) — chỉ xoá đúng các key này, giữ nguyên mọi sản phẩm
        // khác khách còn để lại trong giỏ.
        const purchasedKeys = checkoutItems.map((c) => c.key);
        const purchasedEntries = checkoutItems.map((c) => ({ productId: c.productId, variant: c.variant }));
        setCart((prev) => prev.filter((c) => !purchasedKeys.includes(c.key)));
        setSelectedCartIds((prev) => prev.filter((k) => !purchasedKeys.includes(k)));
        if (currentUser) purchasedEntries.forEach((i,index) => { void cancelCartQtyWriteThenDelete(purchasedKeys[index],currentUser.id,i.productId,i.variant); });
        else purchasedKeys.forEach((key)=>{void cancelCartQtyWrite(key);});
      }
      // Luồng Mua Ngay không đụng tới giỏ hàng thật, nhưng vẫn cần xoá lựa chọn
      // Mua Ngay của lần này để không bị dùng nhầm nếu khách quay lại Thanh Toán.
      setBuyNowItem(null);
      setBuyNowItems(null);
      setCheckoutInfo((prev) => ({ ...prev, voucher: '', note: '' }));
      setVoucherResult(null);
      setVoucherMsg('');
      setCheckoutQtyDrafts({});

      setOrderSuccessOpen(true);
      // Chuyển khách khỏi trang Thanh Toán ngay, kể cả trước khi họ bấm nút
      // "Xem đơn mua" ở màn thành công — tránh việc khách đứng ở trang Thanh
      // Toán cũ (nay giỏ/voucher đã đổi) và tưởng nhầm là chưa đặt hàng.
      setBuyerPage('purchase');
      window.scrollTo?.({ top: 0 });
      // Làm mới cart/đơn hàng thật từ Supabase (không chỉ dựa vào state lạc
      // quan ở trên) để "Đơn Mua của tôi" chắc chắn thấy đơn vừa đặt.
      refreshAfterCheckoutSuccess();
    } finally {
      placingOrderRef.current = false;
      setPlacingOrder(false);
    }
  };

  // [TASK 3B] Làm mới cart_items + orders thật từ Supabase sau khi đặt hàng
  // thành công (không chỉ tin state lạc quan đã cập nhật ở placeOrder). Chỉ
  // đọc dữ liệu (select) — không tạo/sửa đơn hàng nào ở đây.
  const refreshAfterCheckoutSuccess = async () => {
    try {
      if (currentUser) {
        const { data: cs, error: cartErr } = await supabase.from('cart_items').select('*').eq('user_id', currentUser.id).order('sort_order');
        if (cartErr) throw cartErr;
        const dbCart=(cs||[]).map(rowToCartItem); setCart(dbCart); setSelectedCartIds((prev)=>prev.filter((k)=>dbCart.some((c:any)=>c.key===k)));
        await reloadAuthenticatedOrders('buyer',true);
      }
      const admin=await loadSellerMeta(); setSellerApplications(admin.sellerApplications); setVouchers(admin.vouchers);
    } catch (e) { console.warn('Đơn đã đặt thành công nhưng refresh nền chưa xong', e); }
  };

  /* ---------- Yêu thích ---------- */
  const toggleWishlist = (productId) => {
    const isIn = wishlist.includes(productId);
    setWishlist((prev) => (isIn ? prev.filter((id) => id !== productId) : [...prev, productId]));
    if (currentUser) {
      if (isIn) removeWishlistItemDb(currentUser.id, productId);
      else addWishlistItemDb(currentUser.id, productId);
    }
  };

  /* ---------- Đơn mua (phía người mua) ---------- */
  const tabToStatus = {
    ChoThanhToan: ['Chờ thanh toán'], VanChuyen: ['Đã lấy hàng', 'Vận chuyển'], ChoGiaoHang: ['Chờ giao hàng'],
    DaGiao: ['Đã giao hàng'], HoanThanh: ['Hoàn thành'], DaHuy: ['Đã hủy'], TraHang: ['Trả hàng/Hoàn tiền'],
  };

  const myOrders = ordersDataScopeRef.current === 'buyer' ? orders.filter((o) => (currentUser ? o.customerUserId === currentUser.id : guestOrderIds.includes(o.id))) : [];

  const filteredOrders = myOrders.filter((ord) => {
    if (purchaseTab !== 'TatCa' && !tabToStatus[purchaseTab]?.includes(ord.orderStatus)) return false;
    if (purchaseSearch.trim()) {
      const q = purchaseSearch.toLowerCase();
      return ord.shopName.toLowerCase().includes(q) || ord.id.toLowerCase().includes(q) ||
        ord.items.some((i) => i.name.toLowerCase().includes(q));
    }
    return true;
  });

  // Ghi thay đổi trạng thái/đơn hàng xuống bảng `orders` thật trong Supabase.
  // Trigger `prevent_order_tampering` ở DB đảm bảo chỉ các cột trạng thái/ghi
  // chú mới đổi được qua đường này — không đổi được tiền/định danh đơn.
  const persistOrderFields = async (orderId, fields) => {
    const { error } = await supabase.from('orders').update(fields).eq('id', orderId);
    if (error) {
      console.error('Cập nhật đơn hàng thất bại', error);
      showToast('Cập nhật đơn hàng thất bại, vui lòng tải lại trang');
    }
    return !error;
  };

  const payNow = (orderId) => {
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, orderStatus: 'Chờ giao hàng' } : o)));
    persistOrderFields(orderId, { status: 'Chờ giao hàng' });
  };
  const markReceived = async (orderId) => {
    const { data: latest, error } = await supabase.from('orders').select('status').eq('id', orderId).single();
    if (error || latest?.status !== 'Đã giao hàng') {
      showToast('Chỉ xác nhận đã nhận hàng sau khi đơn được giao thành công');
      return;
    }
    const deadlineDisplay = addDays(15);
    const deadlineIso = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString();
    const ok = await persistOrderFields(orderId, { status: 'Hoàn thành', review_deadline: deadlineIso });
    if (!ok) return;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, orderStatus: 'Hoàn thành', reviewDeadline: deadlineDisplay } : o)));
  };
  const cancelOrder = (orderId) => {
    const reason = orders.find((o) => o.id === orderId)?.cancelReason || 'Người mua yêu cầu hủy đơn';
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, orderStatus: 'Đã hủy', cancelReason: reason } : o)));
    persistOrderFields(orderId, { status: 'Đã hủy', cancel_reason: reason });
  };
  const requestReturn = async (orderId) => {
    const reason = orders.find((o) => o.id === orderId)?.returnReason || 'Người mua yêu cầu trả hàng/hoàn tiền';
    const ok = await persistOrderFields(orderId, { return_reason: reason });
    if (!ok) return;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, returnReason: reason } : o)));
    showToast('Đã gửi yêu cầu trả hàng cho shop');
  };

  const openReview = (orderId) => { setReviewOrderId(orderId); setReviewStars(5); setReviewComment(''); };
  const submitReview = async () => {
    const order = orders.find((o) => o.id === reviewOrderId);
    if (!order || !currentUser?.id) return;
    const productIds = [...new Set(order.items.map((i) => i.productId).filter(Boolean))];
    if (!productIds.length) { setReviewOrderId(null); return; }
    const commentText = reviewComment || '(Không có nhận xét)';
    const rows = productIds.map((productId) => ({
      order_id: reviewOrderId, product_id: productId, buyer_id: currentUser.id,
      rating: reviewStars, comment: commentText,
    }));
    const { error } = await supabase.from('product_reviews').insert(rows);
    if (error) {
      console.error('Gửi đánh giá thất bại', error);
      showToast('Gửi đánh giá thất bại, vui lòng thử lại');
      return;
    }
    const today = todayStr();
    setProducts((prev) => prev.map((p) => {
      if (!productIds.includes(p.id)) return p;
      const newReviews = [...(p.reviews || []), { id: `${reviewOrderId}-${p.id}`, user: order.customerName || 'Khách hàng KimShop', rating: reviewStars, comment: commentText, date: today }];
      const newRating = Math.round((newReviews.reduce((s, r) => s + r.rating, 0) / newReviews.length) * 10) / 10;
      return { ...p, reviews: newReviews, rating: newRating };
    }));
    // orders.reviewed=true được trigger after_review_change() trong DB tự
    // đặt cùng transaction với insert ở trên — cập nhật local ngay để UI
    // phản hồi tức thì, không cần gọi persistOrderFields riêng nữa.
    setOrders((prev) => prev.map((o) => (o.id === reviewOrderId ? { ...o, reviewed: true } : o)));
    setReviewOrderId(null);
    showToast('Đánh giá của bạn đã được gửi!');
  };

  /* ---------- Người bán ---------- */
  // Seller chỉ thấy sản phẩm của chính mình (seller_id = tài khoản đang
  // đăng nhập); admin thấy tất cả. Dựa vào seller_id (đáng tin cậy, luôn
  // được ghi thật khi lưu sản phẩm) thay vì shopId (phụ thuộc dữ liệu shop
  // ngoài phạm vi sửa lần này).
  const sellerProducts = products.filter((p) => myUser?.role === 'admin' || p.sellerId === currentUser?.id);
  const sellerOrders = ordersDataScopeRef.current === 'seller' ? orders.filter((o) => o.status !== 'deleted' && o.orderStatus !== 'deleted') : [];
  const totalRevenue = sellerOrders.filter((o) => o.orderStatus === 'Hoàn thành').reduce((s, o) => s + o.totalAmount, 0);
  const pendingOrders = sellerOrders.filter((o) => ['Chờ giao hàng', 'Đã lấy hàng', 'Vận chuyển', 'Đã giao hàng', 'Chờ thanh toán'].includes(o.orderStatus)).length;
  const avgRating = sellerProducts.length
    ? Math.round((sellerProducts.reduce((s, p) => s + Number(p.rating || 0), 0) / sellerProducts.length) * 10) / 10
    : 0;
  const lowStock = sellerProducts.filter((p) => p.stock <= 5);
  const productRevenueData = sellerProducts.map((p) => ({ name: p.name.slice(0, 14) + '…', revenue: Number(p.price || 0) * Number(p.sold || 0) }));
  // Biểu đồ doanh thu theo ngày, tính THẬT từ sellerOrders (không dùng dữ liệu minh hoạ)
  const revenueTrend = buildRevenueTrend(sellerOrders, 7);

  /* ---------- Tài chính: Ví & Tài khoản ngân hàng ---------- */
  // financeShops/effectiveFinanceShopId đã khai báo sớm hơn (gần loadFinanceData)
  // để tránh dùng trước khi khai báo trong useEffect ở trên.
  const maskAccountNumber = (num) => (num ? '••••' + String(num).slice(-4) : '');
  const sellerReviews = sellerProducts.flatMap((p) => (p.reviews || []).map((r) => ({ ...r, productName: p.name, productImage: p.image, productId: p.id })))
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  const goSellerPage = (key) => { setSellerPage(key); setSellerDrawerOpen(false); window.scrollTo?.({ top: 0 }); };

  const openAddProduct = () => {
    if (myUser?.role === 'seller' && myShop?.status === 'suspended') {
      showToast('Shop của bạn đang bị đình chỉ, không thể thêm sản phẩm mới');
      return;
    }
    const defaultCat = categories.find((c) => c.isActive);
    setEditingProduct({ id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('local-' + Date.now() + '-' + Math.random().toString(36).slice(2)), __isNew: true, name: '', category: defaultCat?.name || '', categoryId: defaultCat?.id || '', price: '', originalPrice: '', stock: '', image: '', images: [], variantGroups: [], variantCombos: [], description: '' });
    setShowAdvancedFields(false);
    setImageUrlDraft('');
    setVariantValueDraft({});
    setBulkComboForm({ price: '', originalPrice: '', stock: '' });
    goSellerPage('addProduct');
  };
  const openEditProduct = async (p) => {
    let source=p;
    try{
      const [rawRes,imgRes,varRes]=await Promise.all([
        supabase.from('products').select('id,shop_id,seller_id,name,slug,description,category,category_id,price,original_price,stock,sold,rating,status,sort_order,created_at,updated_at,flash_sale,flash_price').eq('id',p.id).single(),
        supabase.from('product_images').select('id,product_id,public_url,sort_order').eq('product_id',p.id).order('sort_order',{ascending:true}),
        supabase.from('product_variants').select('id,product_id,name,price,original_price,stock,sort_order,sku,image_url,attributes,is_active').eq('product_id',p.id).order('sort_order',{ascending:true}),
      ]);
      if(rawRes.error) throw rawRes.error; if(imgRes.error) throw imgRes.error; if(varRes.error) throw varRes.error;
      source=buildProducts([{...rawRes.data,image_url:p.image||p.image_url||''}],shops,categories,(imgRes.data||[]) as any[],(varRes.data||[]) as any[],[])[0]||p;
    }catch(e){ console.error('Không tải được dữ liệu để sửa sản phẩm',e); showToast('Không tải đủ ảnh/phân loại để sửa sản phẩm. Vui lòng thử lại.'); return; }
    const existingImages = normalizeProductImages(source).slice(0, MAX_PRODUCT_IMAGES);
    const info = deriveVariantGroups(source.variants);
    let variantGroups:any[] = [];
    let variantCombos:any[] = [];
    if (info.isGrouped) {
      variantGroups = info.groups.map((g, i) => ({ id: `g${i}_${g.name}`, name: g.name, values: g.values }));
      const groupNames = info.groups.map((g) => g.name);
      variantCombos = (source.variants || []).map((v:any) => ({
        key: comboAttrKey(v.attributes, groupNames), attributes: v.attributes, price: v.price != null ? String(v.price) : '',
        originalPrice: v.originalPrice != null ? String(v.originalPrice) : '', stock: v.stock != null ? String(v.stock) : '0',
        sku: v.sku || '', image: v.imageUrl || '', isActive: v.isActive !== false,
      }));
    } else if ((source.variants || []).length) {
      variantGroups = [{ id: 'g0_legacy', name: 'Phân loại', values: source.variants.map((v:any) => v.name) }];
      variantCombos = source.variants.map((v:any) => ({
        key: comboAttrKey({ 'Phân loại': v.name }, ['Phân loại']), attributes: { 'Phân loại': v.name },
        price: v.price != null ? String(v.price) : '', originalPrice: v.originalPrice != null ? String(v.originalPrice) : '',
        stock: v.stock != null ? String(v.stock) : '0', sku: v.sku || '', image: v.imageUrl || '', isActive: v.isActive !== false,
      }));
    }
    setEditingProduct({ ...source, images: existingImages, image: existingImages[0] || source.image || '', variantGroups, variantCombos });
    setShowAdvancedFields(true); setImageUrlDraft(''); setVariantValueDraft({}); setBulkComboForm({ price: '', originalPrice: '', stock: '' });
    goSellerPage('addProduct');
  };  const addVariantGroup = () => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const newGroups = [...(prev.variantGroups || []), { id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name: '', values: [] }];
      return { ...prev, variantGroups: newGroups };
    });
  };
  const removeVariantGroup = (groupId) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const newGroups = (prev.variantGroups || []).filter((g) => g.id !== groupId);
      return { ...prev, variantGroups: newGroups, variantCombos: regenerateVariantCombos(newGroups, prev.variantCombos || []) };
    });
  };
  const updateVariantGroupName = (groupId, name) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const newGroups = (prev.variantGroups || []).map((g) => (g.id === groupId ? { ...g, name } : g));
      return { ...prev, variantGroups: newGroups, variantCombos: regenerateVariantCombos(newGroups, prev.variantCombos || []) };
    });
  };
  const addVariantGroupValue = (groupId, rawValue) => {
    const value = (rawValue || '').trim();
    if (!value) return;
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const newGroups = (prev.variantGroups || []).map((g) => {
        if (g.id !== groupId || g.values.includes(value)) return g;
        return { ...g, values: [...g.values, value] };
      });
      return { ...prev, variantGroups: newGroups, variantCombos: regenerateVariantCombos(newGroups, prev.variantCombos || []) };
    });
  };
  const removeVariantGroupValue = (groupId, value) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const newGroups = (prev.variantGroups || []).map((g) => (g.id === groupId ? { ...g, values: g.values.filter((v) => v !== value) } : g));
      return { ...prev, variantGroups: newGroups, variantCombos: regenerateVariantCombos(newGroups, prev.variantCombos || []) };
    });
  };
  const updateComboField = (key, field, value) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      return { ...prev, variantCombos: (prev.variantCombos || []).map((c) => (c.key === key ? { ...c, [field]: value } : c)) };
    });
  };
  const applyBulkComboValues = () => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const { price, originalPrice, stock } = bulkComboForm;
      return {
        ...prev,
        variantCombos: (prev.variantCombos || []).map((c) => ({
          ...c,
          price: price !== '' ? price : c.price,
          originalPrice: originalPrice !== '' ? originalPrice : c.originalPrice,
          stock: stock !== '' ? stock : c.stock,
        })),
      };
    });
  };
  // Chọn nhiều file cùng lúc (input multiple): đọc từng file thành data URL
  // rồi nối vào cuối gallery hiện có, giới hạn tổng tối đa MAX_PRODUCT_IMAGES.
  // Ảnh đầu tiên trong mảng luôn là ảnh đại diện (dùng cho products.image_url).
  const handleImageFiles = (e) => {
    const files = Array.from((e.target as HTMLInputElement).files || []);
    e.target.value = ''; // cho phép chọn lại cùng file lần sau
    if (!files.length) return;
    const remaining = MAX_PRODUCT_IMAGES - (editingProduct?.images?.length || 0);
    if (remaining <= 0) { showToast(`Tối đa ${MAX_PRODUCT_IMAGES} ảnh mỗi sản phẩm`); return; }
    const toRead = files.slice(0, remaining);
    if (files.length > toRead.length) { showToast(`Chỉ thêm được ${toRead.length} ảnh (tối đa ${MAX_PRODUCT_IMAGES} ảnh/sản phẩm)`); }
    const oversized = toRead.filter((f) => f.size > 2 * 1024 * 1024);
    const valid = toRead.filter((f) => f.size <= 2 * 1024 * 1024);
    if (oversized.length) showToast(`${oversized.length} ảnh vượt quá dung lượng tối đa 2MB đã bị bỏ qua`);
    if (!valid.length) return;
    Promise.all(valid.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    }))).then((dataUrls: any[]) => {
      setEditingProduct((prev) => {
        if (!prev) return prev;
        const nextImages = [...(prev.images || []), ...dataUrls].slice(0, MAX_PRODUCT_IMAGES);
        return { ...prev, images: nextImages, image: nextImages[0] || '' };
      });
    }).catch(() => showToast('Đọc file ảnh thất bại, vui lòng thử lại'));
  };
  // Thêm 1 ảnh bằng link URL dán tay (bổ sung cho việc chọn file).
  const addImageByUrl = () => {
    const url = imageUrlDraft.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) { showToast('Link ảnh phải bắt đầu bằng http(s)://'); return; }
    setEditingProduct((prev) => {
      if (!prev) return prev;
      if ((prev.images || []).length >= MAX_PRODUCT_IMAGES) { showToast(`Tối đa ${MAX_PRODUCT_IMAGES} ảnh mỗi sản phẩm`); return prev; }
      if ((prev.images || []).includes(url)) return prev;
      const nextImages = [...(prev.images || []), url].slice(0, MAX_PRODUCT_IMAGES);
      return { ...prev, images: nextImages, image: nextImages[0] || '' };
    });
    setImageUrlDraft('');
  };
  // Xoá 1 ảnh khỏi gallery theo vị trí.
  const removeProductImage = (idx) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const nextImages = (prev.images || []).filter((_, i) => i !== idx);
      return { ...prev, images: nextImages, image: nextImages[0] || '' };
    });
  };
  // Đổi thứ tự ảnh: dir=-1 dịch trái (lên trước), dir=1 dịch phải (xuống sau).
  // Vị trí 0 sau khi đổi thứ tự luôn là ảnh đại diện mới.
  const moveProductImage = (idx, dir) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const imgs = [...(prev.images || [])];
      const target = idx + dir;
      if (target < 0 || target >= imgs.length) return prev;
      [imgs[idx], imgs[target]] = [imgs[target], imgs[idx]];
      return { ...prev, images: imgs, image: imgs[0] || '' };
    });
  };
  // Đặt thẳng 1 ảnh bất kỳ làm ảnh đại diện (đưa lên vị trí đầu mảng).
  const setProductCoverImage = (idx) => {
    setEditingProduct((prev) => {
      if (!prev || idx <= 0) return prev;
      const imgs = [...(prev.images || [])];
      const [chosen] = imgs.splice(idx, 1);
      imgs.unshift(chosen);
      return { ...prev, images: imgs, image: imgs[0] || '' };
    });
  };
  // Áp dụng bản nháp từ panel "Thêm sản phẩm bằng AI" vào form Thêm/Sửa sản
  // phẩm hiện tại. CHỈ điền vào state form (người bán vẫn phải tự bấm "Lưu &
  // Hiển Thị" như bình thường) — không tự lưu Supabase, không tự đăng sản
  // phẩm. Giá/giá gốc chỉ được set nếu AI trả về (tức người bán đã tự nhập
  // trước đó — xem generateAIProductDraft), không tự áp giá do AI bịa ra.
  const applyAIDraft = (draft: AIProductDraft) => {
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const existingGroups = Array.isArray(prev.variantGroups) ? prev.variantGroups : [];
        const aiGroups = Array.isArray(draft.variantGroups) ? draft.variantGroups : [];
        const normAI = (x:any) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().trim();
        const groupKind = (name:any) => /mau|color/.test(normAI(name)) ? 'color' : /loai|phan loai|type/.test(normAI(name)) ? 'type' : normAI(name);
        const mergedGroupMap = new Map<string, any>();
        existingGroups.forEach((g:any) => { const key=groupKind(g.name); if(key) mergedGroupMap.set(key,{ ...g, values:Array.from(new Set((g.values||[]).filter(Boolean))) }); });
        aiGroups.forEach((g:any, i:number) => { const name=String(g.name||'').trim(); const key=groupKind(name); if(!key) return; const old=mergedGroupMap.get(key); mergedGroupMap.set(key,{ id:old?.id || `ai_g${i}_${name}`, name:old?.name || name, values:Array.from(new Set([...(old?.values||[]),...(g.values||[])].filter(Boolean))) }); });
        const newGroups = Array.from(mergedGroupMap.values());
      // [BUGFIX] Gán sẵn SKU gợi ý của AI cho từng TỔ HỢP chưa có sku (không
      // đụng tới sku người bán đã tự đặt trước đó) — sku chỉ tồn tại ở cấp
      // tổ hợp (product_variants.sku), không có cột sku cấp sản phẩm nên đây
      // là "nơi hợp lý" duy nhất trong schema hiện tại.
      const regenCombos = regenerateVariantCombos(newGroups, prev.variantCombos || []);
        const normalizeAttr = (x:any) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().trim();
        const attrKind = (name:any) => /mau|color/.test(normalizeAttr(name)) ? 'color' : /loai|phan loai|type/.test(normalizeAttr(name)) ? 'type' : normalizeAttr(name);
        const aiDetails = Array.isArray((draft as any).variantDetails) ? (draft as any).variantDetails : [];
        const semanticAttrs = (attrs:any) => { const out:any={}; Object.entries(attrs && typeof attrs==='object'?attrs:{}).forEach(([k,v])=>{out[attrKind(k)]=normalizeAttr(v)}); return out; };
        const detailFor = (combo:any) => { const ca=semanticAttrs(combo?.attributes); return aiDetails.find((d:any)=>{ const da=semanticAttrs(d?.attributes); return Object.keys(da).length>0 && Object.entries(da).every(([k,v])=>ca[k]===v); }); };
        let variantCombos = regenCombos.map((c:any, i:number) => {
          const d:any = detailFor(c); const next:any = { ...c };
          if (d?.price !== '' && d?.price != null && Number(d.price) >= 0) next.price = String(d.price);
          if (d?.originalPrice !== '' && d?.originalPrice != null && Number(d.originalPrice) >= 0) next.originalPrice = String(d.originalPrice);
          if (d?.stock !== '' && d?.stock != null && Number(d.stock) >= 0) next.stock = String(Math.floor(Number(d.stock)));
          if (d?.sku) next.sku = String(d.sku);
          if (!next.sku && draft.skuSuggestion) next.sku = regenCombos.length > 1 ? `${draft.skuSuggestion}-${i + 1}` : draft.skuSuggestion;
          return next;
        });
      // [BUGFIX] Gộp ảnh đã tải lên trong panel AI (initialImages + ảnh mới
      // thêm khi đang thao tác) vào gallery của form — KHÔNG thay thế, chỉ
      // gộp thêm, để không mất ảnh nào đã có sẵn. Ảnh AI chọn làm đại diện
      // (coverImageIndex) được đưa lên đầu nếu có trong danh sách đã gộp.
      const mergedImages = Array.from(new Set([...(prev.images || []), ...(draft.images || [])])).filter(Boolean).slice(0, MAX_PRODUCT_IMAGES);
      const coverCandidate = (draft.images || [])[draft.coverImageIndex];
      const images = coverCandidate && mergedImages.includes(coverCandidate)
        ? [coverCandidate, ...mergedImages.filter((img) => img !== coverCandidate)]
        : mergedImages;
      const next = {
        ...prev,
        name: draft.name || prev.name,
        description: draft.description || prev.description,
        categoryId: draft.categoryId || prev.categoryId,
        category: draft.categoryName || prev.category,
        price: draft.price || prev.price,
        originalPrice: draft.originalPrice || prev.originalPrice,
        variantGroups: newGroups,
        variantCombos,
        images,
        image: images[0] || prev.image,
      };
      return next;
    });
    setShowAdvancedFields(true);
    setShowAIAssistant(false);
    showToast('AI đã điền phân loại và giá theo từng loại — kiểm tra rồi lưu');
  };
  const ensureProductImageStored = async (source: string, productId: string, slot: string) => {
    const value = String(source || '').trim();
    if (!value || !value.startsWith('data:image/')) return value;
    const match = value.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|avif));base64,/i);
    if (!match) throw new Error('Ảnh local không đúng định dạng');
    const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
    const response = await fetch(value);
    const blob = await response.blob();
    if (!blob.size) throw new Error('Ảnh local rỗng');
    const safeProductId = String(productId || 'new').replace(/[^a-zA-Z0-9_-]/g, '');
    const path = `manual/${safeProductId}/${Date.now()}-${slot}-${Math.random().toString(36).slice(2,8)}.${ext}`;
    const { error: uploadErr } = await supabase.storage.from('product-images').upload(path, blob, {
      contentType: mime,
      cacheControl: '31536000',
      upsert: false,
    });
    if (uploadErr) throw uploadErr;
    const { data } = supabase.storage.from('product-images').getPublicUrl(path);
    if (!data?.publicUrl) throw new Error('Không lấy được URL ảnh sau upload');
    return data.publicUrl;
  };

  const [savingProduct, setSavingProduct] = useState(false);
  const saveProduct = async () => {
    if (!editingProduct.name.trim()) { showToast('Vui lòng nhập tên sản phẩm'); return; }
    let imageList = Array.from(new Set((Array.isArray(editingProduct.images) ? editingProduct.images : []).filter(Boolean))).slice(0, MAX_PRODUCT_IMAGES);
    if (!imageList.length) { showToast('Vui lòng thêm ít nhất 1 hình ảnh sản phẩm'); return; }
    if (!currentUser?.id) { showToast('Vui lòng đăng nhập lại'); return; }
    try {
      const uploadProductId = String(editingProduct.id || ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Date.now()));
      imageList = await Promise.all(imageList.map((url: string, idx: number) => ensureProductImageStored(url, uploadProductId, 'gallery-' + idx)));
      if (editingProduct.image && String(editingProduct.image).startsWith('data:image/')) {
        editingProduct.image = imageList[0] || '';
      }
      if (Array.isArray(editingProduct.variantCombos) && editingProduct.variantCombos.length) {
        editingProduct.variantCombos = await Promise.all(editingProduct.variantCombos.map(async (combo: any, idx: number) => ({
          ...combo,
          image: combo?.image ? await ensureProductImageStored(combo.image, uploadProductId, 'variant-' + idx) : combo?.image,
        })));
      }
    } catch (uploadErr: any) {
      console.error('Upload ảnh sản phẩm thất bại', uploadErr);
      showToast('Upload ảnh thất bại: ' + (uploadErr?.message || 'vui lòng thử lại'));
      return;
    }
    const validVariantGroups = (editingProduct.variantGroups || []).filter((g) => g.name.trim() && g.values.length);
    const variantGroupNames = validVariantGroups.map((g) => g.name.trim());
    const variantCombos = editingProduct.variantCombos || [];
    const enabledVariantCombos = variantCombos.filter((c:any) => c.isActive !== false);
    if (!validVariantGroups.length && !editingProduct.price) { showToast('Vui lòng nhập giá sản phẩm'); return; }
    if (validVariantGroups.length && !variantCombos.length) { showToast('Chưa có tổ hợp phân loại để lưu'); return; }
    if (validVariantGroups.length && enabledVariantCombos.some((c:any) => c.price === '' || c.price == null || Number(c.price) < 0)) { showToast('Vui lòng nhập giá cho tất cả tổ hợp đang bật'); return; }
    const enabledComboPrices = enabledVariantCombos.map((c:any) => Number(c.price)).filter((n:number) => Number.isFinite(n));
    const effectiveProductPrice = validVariantGroups.length ? (enabledComboPrices.length ? Math.min(...enabledComboPrices) : 0) : (Number(editingProduct.price) || 0);
    const effectiveProductStock = validVariantGroups.length ? enabledVariantCombos.reduce((sum:number, c:any) => sum + Math.max(0, Number(c.stock || 0)), 0) : Math.max(0, Number(editingProduct.stock || 0));
    const isEdit = editingProduct.__isNew !== true;
    const targetShopId = isEdit ? (editingProduct.shopId ?? null) : (myShop ? myShop.id : DEFAULT_SHOP_ID);
    const dbRow = uiProductToDb({ ...editingProduct, price: effectiveProductPrice, stock: effectiveProductStock, image: imageList[0], shopId: targetShopId }, currentUser.id);
    if ((window as any).__kimshopProductSaveLock) return;
    (window as any).__kimshopProductSaveLock = true;
    setSavingProduct(true);
    let persistedProductId: string | null = null;
    let productDataPersisted = false;
    const buildOptimisticProduct = (productId: string) => {
      const variants = (variantGroupNames.length && variantCombos.length) ? variantCombos.map((c: any, idx: number) => ({
        id: `optimistic-${productId}-${idx}`,
        name: comboAttrLabel(c.attributes, variantGroupNames) || `Tổ hợp ${idx + 1}`,
        price: c.price !== '' && c.price != null ? Number(c.price) : effectiveProductPrice,
        originalPrice: c.originalPrice !== '' && c.originalPrice != null ? Number(c.originalPrice) : null,
        stock: c.stock !== '' && c.stock != null ? Number(c.stock) : 0,
        sku: c.sku || '', imageUrl: c.image || '', attributes: c.attributes, isActive: c.isActive !== false,
      })) : [];
      return {
        id: productId, name: editingProduct.name, description: editingProduct.description || '', category: editingProduct.category || '',
        categoryId: editingProduct.categoryId || null, categoryName: categories.find((c: any) => c.id === editingProduct.categoryId)?.name || editingProduct.category || '',
        price: effectiveProductPrice, originalPrice: editingProduct.originalPrice !== '' && editingProduct.originalPrice != null ? Number(editingProduct.originalPrice) : effectiveProductPrice,
        stock: effectiveProductStock, sold: Number(editingProduct.sold || 0), rating: Number(editingProduct.rating || 0), image: imageList[0] || '', images: imageList,
        variants, flashSale: !!editingProduct.flashSale, flashPrice: editingProduct.flashPrice != null ? Number(editingProduct.flashPrice) : null, reviews: editingProduct.reviews || [],
        shopId: targetShopId, shopName: shops.find((s: any) => s.id === targetShopId)?.name || SELLER_SHOP, sellerId: editingProduct.sellerId || currentUser.id, status: 'active',
      };
    };
    try {
      const { data: savedRow, error: prodErr } = await supabase.from('products').upsert(dbRow).select().single();
      if (prodErr) {
        if (dbRow.id) {
          const { data: verifyRow } = await supabase.from('products').select('id').eq('id', dbRow.id).maybeSingle();
          if (verifyRow?.id) persistedProductId = verifyRow.id;
        }
        if (!persistedProductId) throw prodErr;
      } else persistedProductId = savedRow.id;
      const productId = persistedProductId;
      const { error: delImgErr } = await supabase.from('product_images').delete().eq('product_id', productId); if (delImgErr) throw delImgErr;
      const { error: imgErr } = await supabase.from('product_images').insert(imageList.map((url, idx) => ({ product_id: productId, public_url: url, sort_order: idx }))); if (imgErr) throw imgErr;
      const { error: delVarErr } = await supabase.from('product_variants').delete().eq('product_id', productId); if (delVarErr) throw delVarErr;
      if (variantGroupNames.length && variantCombos.length) {
        const variantRows = variantCombos.map((c, idx) => ({ product_id: productId, name: comboAttrLabel(c.attributes, variantGroupNames) || `Tổ hợp ${idx + 1}`, price: c.price !== '' && c.price != null ? Number(c.price) : effectiveProductPrice, original_price: c.originalPrice !== '' && c.originalPrice != null ? Number(c.originalPrice) : null, stock: c.stock !== '' && c.stock != null ? Number(c.stock) : 0, sku: c.sku ? c.sku.trim() : null, image_url: c.image || null, attributes: c.attributes, is_active: c.isActive !== false, sort_order: idx }));
        const { error: varErr } = await supabase.from('product_variants').insert(variantRows); if (varErr) throw varErr;
      }
      productDataPersisted = true;
      productDetailCacheRef.current.delete(String(persistedProductId));
      await clearKimshopProductCaches(persistedProductId as string);
      catalogGenRef.current++;
      sellerCatalogCacheRef.current = null;
      // [FIX] Chỉ nạp lại catalog (không đụng orders/vouchers/seller_applications) —
      // xem loadCatalogOnly(). Lưu sản phẩm không được phép báo lỗi chỉ vì 1 bảng
      // quản trị không liên quan gặp sự cố.
      try {
        const d = await loadCatalogOnly();
        setProducts(d.products); setShops(d.shops); setCategories(d.categories);
      } catch (refreshErr) {
        // Ghi đã thành công (productDataPersisted=true) — nạp lại catalog thất bại
        // chỉ ảnh hưởng tới việc đồng bộ danh sách, KHÔNG được coi là lưu thất bại.
        console.warn('Lưu sản phẩm thành công; nạp lại catalog sau khi lưu bị lỗi', refreshErr);
        setProducts((prev: any[]) => { const optimistic = buildOptimisticProduct(persistedProductId as string); return prev.some((p: any) => p.id === persistedProductId) ? prev.map((p: any) => p.id === persistedProductId ? { ...p, ...optimistic } : p) : [optimistic, ...prev]; });
      }
      showToast(isEdit ? 'Cập nhật sản phẩm thành công!' : 'Đã thêm sản phẩm mới!'); setEditingProduct(null); goSellerPage('products');
    } catch (e: any) {
      if (persistedProductId) {
        if (productDataPersisted) showToast(isEdit ? 'Cập nhật sản phẩm thành công!' : 'Đã thêm sản phẩm mới!');
        else showToast('Đã lưu sản phẩm, nhưng ảnh/phân loại có thể chưa đồng bộ đủ — vào Sửa sản phẩm để kiểm tra và lưu lại');
        setEditingProduct(null);
        setProducts((prev: any[]) => { const optimistic = buildOptimisticProduct(persistedProductId as string); return prev.some((p: any) => p.id === persistedProductId) ? prev.map((p: any) => p.id === persistedProductId ? { ...p, ...optimistic } : p) : [optimistic, ...prev]; });
        goSellerPage('products');
      } else { console.error('Lưu sản phẩm thất bại', e); showToast('Lưu sản phẩm thất bại: ' + (e?.message || 'vui lòng thử lại')); }
    } finally { (window as any).__kimshopProductSaveLock = false; setSavingProduct(false); }
  };
  const deleteProduct = async (id) => {
    const target = products.find((p) => p.id === id);
    if (target && myUser?.role !== 'admin' && target.sellerId !== currentUser?.id) { showToast('Bạn không có quyền xoá sản phẩm này'); return; }
    let deletedConfirmed = false;
    try {
      const { error } = await supabase.from('products').update({ status: 'deleted' }).eq('id', id);
      if (error) { const { data: verifyRow } = await supabase.from('products').select('status').eq('id', id).maybeSingle(); if (verifyRow?.status !== 'deleted') throw error; }
      deletedConfirmed = true;
      productDetailCacheRef.current.delete(String(id));
      await clearKimshopProductCaches(id);
      setProducts((prev: any[]) => prev.filter((p: any) => p.id !== id)); showToast('Đã xóa sản phẩm'); catalogGenRef.current++;
      sellerCatalogCacheRef.current = null;
      // [FIX] Chỉ nạp lại catalog sau khi xoá — không phụ thuộc orders/vouchers/
      // seller_applications (xem loadCatalogOnly()). Sản phẩm đã ẩn khỏi state
      // ngay ở dòng trên; refresh dưới đây chỉ để đồng bộ, không quyết định
      // thành/bại của thao tác xoá.
      try { const d = await loadCatalogOnly(); setProducts(d.products); setShops(d.shops); setCategories(d.categories); }
      catch (refreshErr) { console.warn('Sản phẩm đã xóa; chỉ nạp lại dữ liệu sau xóa bị lỗi', refreshErr); }
    } catch (e: any) { if (!deletedConfirmed) { console.error('Xoá sản phẩm thất bại', e); showToast('Xoá sản phẩm thất bại: ' + (e?.message || 'vui lòng thử lại')); } }
  };

  /* ---------- Banner Trang Chủ ---------- */
  // Trước đây hàm này chỉ setState (setHeroBanner) — đây chính là nguyên
  // nhân bug "reload là mất": không có bước nào ghi xuống Supabase. Giờ
  // upsert thật vào bảng homepage_banners rồi đọc lại banner storefront để
  // đồng bộ đúng theo RLS/lịch hiển thị (không tự suy đoán ở client).
  const handleBannerImageFile = (file: File) => {
    if (file.size > 2 * 1024 * 1024) { showToast('Ảnh vượt quá dung lượng tối đa 2MB'); return; }
    const reader = new FileReader();
    reader.onload = () => setBannerDraft((d) => ({ ...d, imageUrl: reader.result as string }));
    reader.readAsDataURL(file);
  };
  const saveBanner = async () => {
    if (!bannerDraft.title.trim()) { showToast('Vui lòng nhập tiêu đề banner'); return; }
    setSavingBanner(true);
    try {
      const saved = await saveHomepageBanner(bannerDraft, currentUser?.id);
      setBannerDraft({
        id: saved.id, tag: saved.tag, title: saved.title, subtitle: saved.subtitle,
        imageUrl: saved.imageUrl, linkUrl: saved.linkUrl, isActive: saved.isActive,
        sortOrder: saved.sortOrder, startsAt: saved.startsAt, endsAt: saved.endsAt,
      });
      try { setHomepageBanner(await fetchStorefrontBanner()); } catch (e) { console.error(e); }
      showToast('Đã cập nhật banner trang chủ!');
    } catch (e: any) {
      console.error('Lưu banner thất bại', e);
      showToast('Lưu banner thất bại: ' + (e?.message || 'vui lòng thử lại'));
    } finally {
      setSavingBanner(false);
    }
  };
  // Bấm vào banner trang chủ (khi admin đặt link/action): URL tuyệt đối mở
  // tab mới; nếu khớp tên một danh mục có sẵn thì lọc Trang Chủ theo danh
  // mục đó — không redesign routing, chỉ tận dụng bộ lọc danh mục đã có.
  const handleBannerAction = (linkUrl: string) => {
    if (!linkUrl) return;
    if (/^https?:\/\//i.test(linkUrl)) { window.open(linkUrl, '_blank', 'noopener,noreferrer'); return; }
    const matchedCategory = CATEGORIES.find((c) => c.toLowerCase() === linkUrl.trim().toLowerCase());
    if (matchedCategory) { setSelectedCategory(matchedCategory); returnHomeWithScroll(); return; }
    showToast('Liên kết banner chưa hợp lệ (dùng URL đầy đủ hoặc đúng tên danh mục)');
  };

  /* ---------- Flash Sale Của Shop ---------- */
  const toggleFlashSale = (productId, checked) => {
    const current = products.find((p) => p.id === productId);
    const newFlashPrice = checked ? (current?.flashPrice || Math.round((current?.price || 0) * 0.8)) : (current?.flashPrice ?? null);
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, flashSale: checked, flashPrice: newFlashPrice } : p)));
    supabase.from('products').update({ flash_sale: checked, flash_price: newFlashPrice }).eq('id', productId)
      .then(({ error }) => { if (error) { console.error('Cập nhật Flash Sale thất bại', error); showToast('Cập nhật Flash Sale thất bại'); } });
  };
  const setFlashPrice = (productId, value) => {
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, flashPrice: value } : p)));
  };
  const commitFlashPrice = (productId) => {
    const current = products.find((p) => p.id === productId);
    if (!current?.flashSale) return;
    supabase.from('products').update({ flash_price: current.flashPrice != null ? Number(current.flashPrice) : null }).eq('id', productId)
      .then(({ error }) => { if (error) { console.error('Lưu giá Flash Sale thất bại', error); showToast('Lưu giá Flash Sale thất bại'); } });
  };
  const updateSellerOrderStatus = async (orderId, status) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || !SELLER_NEXT_STATUSES[order.orderStatus]?.includes(status)) {
      showToast('Trạng thái đơn hàng không hợp lệ');
      return;
    }
    const ok = await persistOrderFields(orderId, { status });
    if (!ok) return;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, orderStatus: status } : o)));
  };

  const sellerOrderCounts = SELLER_ORDER_TABS.reduce((acc, t) => {
    acc[t.key] = t.status ? sellerOrders.filter((o) => (Array.isArray(t.status) ? t.status : [t.status]).includes(o.orderStatus)).length : sellerOrders.length;
    return acc;
  }, {});

  const activeSellerTab = SELLER_ORDER_TABS.find((t) => t.key === sellerOrderTab);
  const filteredSellerOrders = sellerOrders.filter((o) => {
    if (activeSellerTab?.status && !(Array.isArray(activeSellerTab.status) ? activeSellerTab.status : [activeSellerTab.status]).includes(o.orderStatus)) return false;
    if (sellerOrderSearch.trim()) {
      const q = sellerOrderSearch.toLowerCase();
      if (sellerOrderSearchField === 'id') return o.id.toLowerCase().includes(q);
      if (sellerOrderSearchField === 'customer') return (o.customerName || '').toLowerCase().includes(q);
      if (sellerOrderSearchField === 'product') return o.items.some((i) => i.name.toLowerCase().includes(q));
    }
    return true;
  });

  /* ---------- Giao Hàng Loạt / Bàn Giao Đơn Hàng ---------- */
  // Đơn "Chờ giao hàng" và chưa nằm trong một phiếu chờ lấy hàng nào
  const bulkAvailableOrders = sellerOrders.filter((o) => o.orderStatus === 'Chờ giao hàng' && !o.pendingPickup);
  const bulkAllKeys = bulkAvailableOrders.map((o) => o.id);
  const bulkAllSelected = bulkAllKeys.length > 0 && bulkAllKeys.every((id) => bulkSelectedIds.includes(id));
  const toggleBulkSelect = (id) => setBulkSelectedIds((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]));
  const toggleBulkSelectAll = () => setBulkSelectedIds(bulkAllSelected ? [] : bulkAllKeys);

  const requestBulkPickup = async (method) => {
    if (bulkSelectedIds.length === 0) { showToast('Vui lòng chọn ít nhất 1 kiện hàng'); return; }
    const selectedOrders = sellerOrders.filter((o) => bulkSelectedIds.includes(o.id));
    const shopIds = [...new Set(selectedOrders.map((o) => o.shopId).filter(Boolean))];
    if (shopIds.length !== 1) { showToast('Vui lòng tạo phiếu riêng cho từng shop'); return; }
    const row = {
      id: crypto.randomUUID(), shop_id: shopIds[0], carrier: bulkCarrierTab,
      method, pickup_date: pickupDateChoice || todayStr(), status: 'cho_lay',
      order_ids: [...bulkSelectedIds], order_codes: selectedOrders.map((o) => o.order_code || o.id),
    };
    const { data, error } = await supabase.from('pickup_batches').insert(row).select().single();
    if (error) { console.error('Tạo phiếu giao hàng thất bại', error); showToast('Tạo phiếu giao hàng thất bại'); return; }
    const { error: orderError } = await supabase.from('orders').update({ pending_pickup: true }).in('id', bulkSelectedIds);
    if (orderError) { console.error('Cập nhật chờ lấy hàng thất bại', orderError); showToast('Phiếu đã tạo nhưng cập nhật đơn thất bại'); return; }
    const batch = { id:data.id, date:data.pickup_date, method:data.method, carrier:data.carrier, orderIds:data.order_ids || [], status:data.status };
    setPickupBatches((prev) => [batch, ...prev]);
    setOrders((prev) => prev.map((o) => (bulkSelectedIds.includes(o.id) ? { ...o, pendingPickup: true } : o)));
    setBulkSelectedIds([]);
    showToast(method === 'pickup' ? 'Đã gửi yêu cầu đơn vị vận chuyển đến lấy hàng!' : 'Đã tạo phiếu gửi hàng tại bưu cục!');
  };

  const confirmBatchPickedUp = async (batchId) => {
    const batch = pickupBatches.find((b) => b.id === batchId);
    if (!batch) return;
    const { error: batchError } = await supabase.from('pickup_batches').update({ status: 'da_lay' }).eq('id', batchId);
    if (batchError) { console.error('Cập nhật phiếu lấy hàng thất bại', batchError); showToast('Cập nhật phiếu lấy hàng thất bại'); return; }
    const { error: orderError } = await supabase.from('orders').update({ status: 'Đã lấy hàng', pending_pickup: false }).in('id', batch.orderIds);
    if (orderError) { console.error('Cập nhật vận chuyển thất bại', orderError); showToast('Cập nhật trạng thái vận chuyển thất bại'); return; }
    setPickupBatches((prev) => prev.map((b) => (b.id === batchId ? { ...b, status: 'da_lay' } : b)));
    setOrders((prev) => prev.map((o) => (batch.orderIds.includes(o.id) ? { ...o, orderStatus: 'Đã lấy hàng', pendingPickup: false } : o)));
    showToast('Đã xác nhận lấy hàng thành công!');
  };

  const handoverBatches = pickupBatches.filter((b) => b.method === handoverMethodTab);
  const handoverFiltered = handoverBatches.filter((b) => (handoverStatusTab === 'cho' ? b.status === 'cho_lay' : b.status === 'da_lay'));

  /* ---------- Trả hàng/Hoàn tiền/Đơn hủy ---------- */
  const returnsSourceOrders = sellerOrders.filter((o) => o.orderStatus === 'Đã hủy' || o.orderStatus === 'Trả hàng/Hoàn tiền' || Boolean(o.returnReason));
  const returnsFiltered = returnsSourceOrders.filter((o) => {
    if (returnsTab === 'TraHang' && o.orderStatus !== 'Trả hàng/Hoàn tiền' && !o.returnReason) return false;
    if (returnsTab === 'DonHuy' && o.orderStatus !== 'Đã hủy') return false;
    if (returnsSearch.trim()) {
      const q = returnsSearch.toLowerCase();
      return o.id.toLowerCase().includes(q) || (o.customerName || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.name.toLowerCase().includes(q));
    }
    return true;
  });
  const returnsCounts = {
    TatCa: returnsSourceOrders.length,
    TraHang: returnsSourceOrders.filter((o) => o.orderStatus === 'Trả hàng/Hoàn tiền' || o.returnReason).length,
    DonHuy: returnsSourceOrders.filter((o) => o.orderStatus === 'Đã hủy').length,
  };
  const resolveReturn = (orderId) => {
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, refundResolved: true } : o)));
    persistOrderFields(orderId, { refund_resolved: true });
    showToast('Đã xác nhận hoàn tất xử lý!');
  };

  /* ---------- Chi tiết đơn hàng (Người bán) ---------- */
  const openOrderDetail = (orderId, backTo = 'orders') => {
    setViewingOrderId(orderId);
    setOrderDetailBackTo(backTo);
    setNoteDraft(orderNotes[orderId] ?? orders.find((o) => o.id === orderId)?.sellerNote ?? '');
    goSellerPage('orderDetail');
  };
  const saveOrderNote = async () => {
    if (!viewingOrderId) return;
    const ok = await persistOrderFields(viewingOrderId, { seller_note: noteDraft });
    if (!ok) return;
    setOrderNotes((prev) => ({ ...prev, [viewingOrderId]: noteDraft }));
    setOrders((prev) => prev.map((o) => o.id === viewingOrderId ? { ...o, sellerNote: noteDraft } : o));
    showToast('Đã lưu ghi chú');
  };
  const copyText = (label, value) => {
    if (!value) { showToast(`Không có ${label} để sao chép`); return; }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).then(() => showToast(`Đã sao chép ${label}`)).catch(() => showToast('Không thể sao chép'));
    } else {
      showToast('Trình duyệt không hỗ trợ sao chép');
    }
  };
  const orderStatusMeta = (o) => {
    if (o.orderStatus === 'Đã hủy') return { title: 'Đã hủy', lines: ['Đã hủy tự động bởi hệ thống Shopee Mini', `Lý do hủy: ${o.cancelReason || 'Người mua yêu cầu hủy đơn'}`] };
    if (o.orderStatus === 'Trả hàng/Hoàn tiền') return { title: 'Trả hàng/Hoàn tiền', lines: [`Lý do: ${o.returnReason || 'Người mua không hài lòng với sản phẩm'}`] };
    if (o.orderStatus === 'Hoàn thành') return { title: 'Hoàn thành', lines: ['Người mua đã xác nhận nhận hàng'] };
    if (o.orderStatus === 'Đã giao hàng') return { title: 'Giao hàng thành công', lines: ['Đơn hàng đã được giao, đang chờ người mua xác nhận'] };
    if (o.orderStatus === 'Vận chuyển') return { title: 'Đang giao', lines: ['Đơn hàng sẽ sớm được giao, vui lòng chú ý điện thoại'] };
    if (o.orderStatus === 'Đã lấy hàng') return { title: 'Đã lấy hàng', lines: ['Đơn vị vận chuyển lấy hàng thành công'] };
    if (o.orderStatus === 'Chờ giao hàng') return { title: 'Đang chuẩn bị', lines: [o.pendingPickup ? 'Đang chờ đơn vị vận chuyển đến lấy hàng' : 'Người bán đang chuẩn bị hàng'] };
    return { title: 'Chờ thanh toán', lines: ['Đang chờ người mua hoàn tất thanh toán'] };
  };
  const orderHistory = (o) => {
    const stages = [
      'Đơn hàng đã được đặt',
      'Người bán đang chuẩn bị hàng',
      'Đơn vị vận chuyển lấy hàng thành công',
      'Đơn hàng sẽ sớm được giao, vui lòng chú ý điện thoại',
      'Giao hàng thành công',
    ];
    const position = {
      'Chờ thanh toán': 0, 'Chờ giao hàng': 1, 'Đã lấy hàng': 2,
      'Vận chuyển': 3, 'Đã giao hàng': 4, 'Hoàn thành': 4,
    }[o.orderStatus];
    const steps = stages.map((label, index) => ({
      label, time: index === 0 ? o.createdAt : '',
      current: index === position, done: position !== undefined && index <= position,
    })).reverse();
    if (o.orderStatus === 'Đã hủy' || o.orderStatus === 'Trả hàng/Hoàn tiền')
      steps.unshift({ label: o.orderStatus, time: '', current: true, done: true });
    return steps;
  };

  /* ---------- Sản phẩm hiển thị trang chủ ---------- */
  // Sản phẩm thuộc shop trong hệ thống bị đình chỉ sẽ tạm ẩn khỏi trang mua hàng; shop ngoài (shopId null) luôn hiển thị
  const isShopActive = (shopId) => {
    if (!shopId) return true;
    const s = shops.find((x) => x.id === shopId);
    return !s || s.status !== 'suspended';
  };
  const visibleProducts = products.filter((p) => isShopActive(p.shopId));
  const flashSaleProducts = visibleProducts.filter((p) => p.flashSale && p.flashPrice).slice(0,10);
  // [SCALE] products ở storefront đã được filter/sort ở Supabase.
  const filteredProducts = kimshopSortCachedProducts(visibleProducts, sortBy);

  const runSearch = () => { setSearchQuery(searchDraft); setSelectedCategory('all'); returnHomeWithScroll(); };

  const handleSellerMenuClick = (item) => {
    if (item.key === 'placeholder') { setPlaceholderLabel(item.label); goSellerPage('placeholder'); return; }
    if (item.key === 'addProduct') { openAddProduct(); return; }
    if (item.key === 'chat') { openShopChat({}); return; }
    goSellerPage(item.key);
  };

  const isMenuItemActive = (item) => {
    if (item.key === 'placeholder') return sellerPage === 'placeholder' && placeholderLabel === item.label;
    if (item.key === 'addProduct') return sellerPage === 'addProduct' && !editingProduct?.id;
    return sellerPage === item.key;
  };

  /* ============================== GIAO DIỆN ============================== */

  return (
    <div className="min-h-screen bg-[#F5F5F5] font-sans text-xs text-[#333333] relative">
      {currentUser && !chatTarget && <button type="button" aria-label={unreadChats ? 'Tin nhắn, ' + unreadChats + ' cuộc trò chuyện chưa đọc' : 'Mở tin nhắn'} title="Tin nhắn" onClick={() => openShopChat({})} className="fixed bottom-[9.25rem] right-3.5 z-[70] flex h-12 w-12 items-center justify-center rounded-full bg-[#EE4D2D] text-white shadow-lg shadow-orange-300/50 hover:bg-[#f63]"><MessageCircle size={21} />{unreadChats > 0 && <span className="absolute -top-1.5 -right-1.5 flex min-w-5 h-5 items-center justify-center rounded-full border-2 border-white bg-red-600 px-0.5 text-[10px] font-bold text-white">{unreadChats > 9 ? '9+' : unreadChats}</span>}</button>}
      {chatTarget && currentUser && <Suspense fallback={null}><ShopChat key={JSON.stringify(chatTarget)} userId={currentUser.id} sellerShopId={myShop?.id || null} isAdmin={currentUser.role === 'admin'} target={chatTarget} onClose={() => setChatTarget(null)} /></Suspense>}
      {pushWelcomeVisible && !chatTarget && currentUser && <section role="dialog" aria-label="Cho phép thông báo KIMSHOP" className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-3 right-3 z-[110] mx-auto max-w-sm rounded-2xl border border-orange-100 bg-white p-4 text-sm shadow-2xl">
        <div className="flex items-start gap-3"><Bell size={22} className="mt-0.5 shrink-0 text-[#EE4D2D]" /><div><strong className="block text-gray-900">Nhận tin nhắn từ KIMSHOP</strong><p className="mt-1 text-xs leading-relaxed text-gray-600">Nhận thông báo trên điện thoại khi có tin mới, kể cả lúc bạn đóng app. Âm báo theo cài đặt iPhone.</p></div></div>
        {pushWelcomeError && <p role="alert" className="mt-2 text-xs text-red-600">{pushWelcomeError}</p>}
        <div className="mt-3 flex gap-2"><button type="button" onClick={acceptPushWelcome} disabled={pushWelcomeBusy} className="flex-1 rounded-lg bg-[#EE4D2D] px-3 py-2.5 font-semibold text-white disabled:opacity-60">{pushWelcomeBusy ? 'Đang bật...' : 'Cho phép thông báo'}</button><button type="button" onClick={dismissPushWelcome} className="rounded-lg bg-gray-100 px-3 py-2.5 text-gray-700">Để sau</button></div>
      </section>}
      {toast && (
        <div className="fixed top-4 right-4 z-[60] bg-gray-900 text-white px-4 py-2.5 rounded shadow-lg text-xs flex items-center gap-2">
          <Check size={14} /> <span>{toast}</span>
        </div>
      )}

      {/* MODAL XÁC NHẬN DÙNG CHUNG */}
      {confirmDialog && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-3">
            <h3 className={`font-bold text-sm flex items-center gap-1.5 ${confirmDialog.danger ? 'text-rose-600' : 'text-gray-800'}`}>
              <AlertTriangle size={15} /> {confirmDialog.title}
            </h3>
            <p className="text-gray-600">{confirmDialog.message}</p>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setConfirmDialog(null)} className="flex-1 border border-gray-300 text-gray-700 py-2 rounded-lg text-xs font-medium">Hủy</button>
              <button
                onClick={confirmDialog.onConfirm}
                className={`flex-1 text-white py-2 rounded-lg text-xs font-bold ${confirmDialog.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#EE4D2D] hover:bg-[#f63]'}`}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL THÊM/SỬA DANH MỤC */}
      {editingCategory && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm text-gray-800">{editingCategory.id ? 'Sửa Danh Mục' : 'Thêm Danh Mục Mới'}</h3>
              <button onClick={() => setEditingCategory(null)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="block text-gray-600 text-[11px] mb-1">Tên danh mục <span className="text-[#EE4D2D]">*</span></label>
                <input
                  placeholder="VD: Phụ Kiện Điện Thoại"
                  value={editingCategory.name}
                  onChange={(e) => setEditingCategory({ ...editingCategory, name: e.target.value, slug: editingCategory.slugTouched ? editingCategory.slug : slugifyVi(e.target.value) })}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]"
                />
              </div>
              <div>
                <label className="block text-gray-600 text-[11px] mb-1">Đường dẫn (slug)</label>
                <input
                  placeholder="tu-dong-tao-tu-ten"
                  value={editingCategory.slug}
                  onChange={(e) => setEditingCategory({ ...editingCategory, slug: e.target.value, slugTouched: true })}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]"
                />
              </div>
              <div>
                <label className="block text-gray-600 text-[11px] mb-1">Danh mục cha (tuỳ chọn)</label>
                <select
                  value={editingCategory.parentId || ''}
                  onChange={(e) => setEditingCategory({ ...editingCategory, parentId: e.target.value })}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none"
                >
                  <option value="">— Không có (danh mục gốc) —</option>
                  {categories.filter((c) => c.id !== editingCategory.id).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-gray-600 text-[11px] mb-1">Icon / ảnh (URL, tuỳ chọn)</label>
                <input
                  placeholder="https://..."
                  value={editingCategory.icon}
                  onChange={(e) => setEditingCategory({ ...editingCategory, icon: e.target.value })}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]"
                />
              </div>
              <div>
                <label className="block text-gray-600 text-[11px] mb-1">Mô tả (tuỳ chọn)</label>
                <textarea
                  placeholder="Mô tả ngắn về danh mục..."
                  value={editingCategory.description}
                  onChange={(e) => setEditingCategory({ ...editingCategory, description: e.target.value })}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]"
                  rows={2}
                />
              </div>
              <label className="flex items-center gap-2 text-gray-600 text-[11px]">
                <input type="checkbox" checked={editingCategory.isActive} onChange={(e) => setEditingCategory({ ...editingCategory, isActive: e.target.checked })} className="accent-[#EE4D2D] w-4 h-4" />
                Hiện danh mục trên Trang Mua Hàng
              </label>
            </div>
            <button onClick={saveCategory} disabled={savingCategory} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold hover:bg-[#f63] transition-colors disabled:opacity-60 flex items-center justify-center gap-2">
              {savingCategory && <Loader2 size={14} className="animate-spin" />} {editingCategory.id ? 'Lưu Thay Đổi' : 'Thêm Danh Mục'}
            </button>
          </div>
        </div>
      )}

      {view === 'buyer' && (
        <div className="min-h-screen flex flex-col">
          {/* HEADER */}
          <header className="bg-gradient-to-b from-[#f53d2d] to-[#f63] text-white sticky top-0 z-40 shadow-sm">
            {buyerPage === 'product' && (
              <div className="sm:hidden flex items-center justify-between gap-2 px-3 py-2.5">
                <button type="button" onClick={() => returnHomeWithScroll()} aria-label="Quay lại" className="w-8 h-8 -ml-1.5 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors flex-shrink-0">
                  <ChevronLeft size={20} />
                </button>
                <div className="flex-1" />
                <details className="relative flex-shrink-0">
                  <summary
                    aria-label="Tìm kiếm"
                    onClick={() => setTimeout(() => document.querySelector<HTMLInputElement>('[data-mobile-product-search-input]')?.focus(), 0)}
                    className="list-none w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors cursor-pointer [&::-webkit-details-marker]:hidden"
                  >
                    <Search size={18} />
                  </summary>
                  <form
                    className="absolute right-0 top-10 z-50 w-[min(82vw,22rem)] flex bg-white rounded-full p-1 shadow-xl ring-1 ring-black/10"
                    onSubmit={(e) => {
                      e.preventDefault();
                      runSearch();
                      (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.blur();
                      (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                    }}
                  >
                    <input
                      data-mobile-product-search-input
                      type="search"
                      enterKeyHint="search"
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                      placeholder="Tìm sản phẩm..."
                      className="min-w-0 flex-1 pl-4 pr-2 text-black text-xs outline-none rounded-full"
                    />
                    <button type="submit" aria-label="Tìm kiếm" className="bg-[#EE4D2D] text-white w-10 h-9 rounded-full flex items-center justify-center flex-shrink-0">
                      <Search size={14} />
                    </button>
                  </form>
                </details>
                <div className="relative cursor-pointer w-8 h-8 flex items-center justify-center flex-shrink-0" onClick={() => { setBuyerPage('cart'); window.scrollTo?.({ top: 0 }); }}>
                  <ShoppingCart size={20} className={`transition-transform duration-300 ${cartBump ? 'scale-125' : 'scale-100'}`} />
                  {cartTotalQty > 0 && (<span className="absolute -top-1 -right-1 bg-white text-[#f53d2d] font-bold text-[9px] w-4 h-4 flex items-center justify-center rounded-full shadow-sm">{cartTotalQty > 99 ? '99+' : cartTotalQty}</span>)}
                </div>
              </div>
            )}
            <div className={`max-w-6xl mx-auto px-3 sm:px-4 py-1.5 items-center text-[11px] border-b border-white/20 gap-2 ${buyerPage === 'product' ? 'hidden sm:flex sm:justify-between' : 'flex justify-between'}`}>
              <div className="flex gap-2.5 sm:gap-4 items-center min-w-0">
                <button onClick={handleSellerChannelClick} className="hover:opacity-75 transition-opacity flex items-center gap-1 flex-shrink-0">
                  <Store size={13} className="sm:hidden" />
                  <span className="hidden sm:inline">Kênh Người Bán</span>
                  {myUser?.role === 'admin' && <ShieldCheck size={11} />}
                  {myPendingApplication && <span className="bg-amber-400 text-amber-900 text-[9px] font-bold px-1 rounded-sm">Chờ duyệt</span>}
                </button>
                <span className="text-white/40 hidden sm:inline">|</span>
                <button onClick={() => { setBuyerPage('wishlist'); }} className="hover:opacity-75 transition-opacity flex items-center gap-1 flex-shrink-0">
                  <Heart size={12} /> <span className="hidden sm:inline">Yêu thích</span> ({wishlist.length})
                </button>
              </div>
              <div className="flex gap-2.5 sm:gap-4 items-center flex-shrink-0">
                <span className="items-center gap-1 hover:opacity-75 transition-opacity cursor-pointer hidden md:flex"><Bell size={12} /> Thông Báo</span>
                <span className="items-center gap-1 hover:opacity-75 transition-opacity cursor-pointer hidden md:flex"><HelpCircle size={12} /> Hỗ Trợ</span>
                {!currentUser ? (
                  <div className="flex items-center gap-2 sm:gap-2">
                    <button onClick={() => openAuthModal('login')} className="flex items-center gap-1 hover:opacity-75 transition-opacity font-bold">
                      <LogIn size={12} /> <span className="hidden sm:inline">Đăng Nhập</span>
                    </button>
                    <span className="text-white/40 hidden sm:inline">|</span>
                    <button onClick={() => openAuthModal('register')} className="flex items-center gap-1 hover:opacity-75 transition-opacity font-bold">
                      <UserPlus size={12} /> <span className="hidden sm:inline">Đăng Ký</span>
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <button onClick={() => setUserMenuOpen((s) => !s)} className="flex items-center gap-1.5 font-bold hover:opacity-75 transition-opacity">
                      <span className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-[10px] flex-shrink-0">{(myUser?.name || myUser?.username || '?').charAt(0).toUpperCase()}</span>
                      <span className="hidden sm:inline max-w-[90px] truncate">{myUser?.username}</span>
                      <ChevronDown size={11} />
                    </button>
                    {userMenuOpen && (
                      <div className="absolute right-0 top-full mt-2 w-44 bg-white text-[#333333] rounded-sm shadow-xl border border-gray-100 overflow-hidden z-50">
                        <button onClick={() => { setBuyerPage('account'); setUserMenuOpen(false); }} className="w-full text-left px-3.5 py-2.5 hover:bg-gray-50 flex items-center gap-2"><User size={12} /> Tài Khoản / Tải Xuống</button>
                        <button onClick={() => { setBuyerPage('purchase'); setUserMenuOpen(false); }} className="w-full text-left px-3.5 py-2.5 hover:bg-gray-50 flex items-center gap-2"><Package size={12} /> Đơn Mua</button>
                        <button onClick={doLogout} className="w-full text-left px-3.5 py-2.5 hover:bg-gray-50 flex items-center gap-2 text-rose-500"><LogOut size={12} /> Đăng Xuất</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className={`max-w-6xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3.5 flex-wrap items-center gap-2.5 sm:gap-6 ${buyerPage === 'product' ? 'hidden sm:flex' : 'flex'}`}>
              <div onClick={() => { setSearchQuery(''); setSearchDraft(''); setBuyerPage('home'); setSelectedCategory('all'); window.scrollTo?.({ top: 0 }); }} className="order-1 cursor-pointer text-white select-none flex-shrink-0 flex items-center gap-3">
                <span className="text-2xl sm:text-3xl font-black tracking-tight drop-shadow-sm">Shopee Mini</span>
                {buyerPage === 'cart' && (
                  <span className="text-white/90 text-sm font-medium border-l border-white/30 pl-3 hidden sm:inline">Giỏ Hàng</span>
                )}
              </div>

              <form
                className="order-3 sm:order-2 w-full sm:w-auto sm:flex-1 sm:max-w-2xl flex bg-white rounded-full p-1 shadow-md ring-1 ring-black/5 focus-within:ring-2 focus-within:ring-white/70 transition-all"
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch();
                  (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.blur();
                }}
              >
                <input
                  type="search"
                  enterKeyHint="search"
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder="Sạc nhanh, ốp lưng, micro livestream..."
                  className="w-full pl-4 pr-2 text-black text-xs outline-none rounded-full"
                />
                <button type="submit" aria-label="Tìm kiếm" className="bg-[#EE4D2D] hover:bg-[#f63] transition-colors text-white w-10 h-9 sm:w-auto sm:h-auto sm:px-6 sm:py-1.5 rounded-full font-bold flex-shrink-0 flex items-center justify-center">
                  <Search size={14} />
                </button>
              </form>

              <div
                ref={cartIconRef}
                className="order-2 sm:order-3 ml-auto sm:ml-0 relative cursor-pointer hover:opacity-80 transition-opacity flex-shrink-0 w-10 h-10 sm:w-auto sm:h-auto flex items-center justify-center"
                onMouseEnter={() => setIsCartHoverOpen(true)}
                onMouseLeave={() => setIsCartHoverOpen(false)}
                onClick={() => { setBuyerPage('cart'); setIsCartHoverOpen(false); window.scrollTo?.({ top: 0 }); }}
              >
                <ShoppingCart size={26} className={`transition-transform duration-300 ${cartBump ? 'scale-125' : 'scale-100'}`} />
                {cartTotalQty > 0 && (
                  <span className="absolute -top-1.5 -right-2 bg-white text-[#f53d2d] font-bold text-[10px] w-4 h-4 flex items-center justify-center rounded-full shadow-sm">
                    {cartTotalQty > 99 ? '99+' : cartTotalQty}
                  </span>
                )}

                {isCartHoverOpen && (
                  <div className="absolute right-0 top-full pt-2 w-80 z-50">
                    <div className="bg-white text-[#333333] rounded-sm shadow-xl border border-gray-100 overflow-hidden">
                      {cartItems.length === 0 ? (
                        <div className="p-8 text-center text-gray-400 space-y-2">
                          <ShoppingCart size={30} className="mx-auto text-gray-300" />
                          <div>Chưa có sản phẩm trong giỏ hàng</div>
                        </div>
                      ) : (
                        <>
                          <div className="px-4 pt-3 pb-2 text-gray-400 text-[11px]">Sản Phẩm Mới Thêm</div>
                          <div className="divide-y divide-gray-50 max-h-72 overflow-y-auto">
                            {cartPreviewItems.map((item) => (
                              <div
                                key={item.key}
                                onClick={() => { openProduct(item.product); setIsCartHoverOpen(false); }}
                                className="flex items-center gap-2.5 px-4 py-2 hover:bg-gray-50 cursor-pointer"
                              >
                                <img src={directProductImage(item.product.image, 320)} loading="lazy" decoding="async" className="w-9 h-9 object-cover rounded-sm border border-gray-100 flex-shrink-0" />
                                <div className="flex-1 line-clamp-1 text-gray-700 text-[11px]">{item.product.name}</div>
                                <div className="text-[#EE4D2D] font-medium text-[11px] flex-shrink-0">{formatVND(cartUnitPrice(item.product, item.variant, item.qty))}</div>
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-gray-100">
                            <span className="text-gray-400 text-[11px] leading-tight">
                              {extraCartQty > 0 ? `${extraCartQty} Thêm Hàng Vào Giỏ` : `${cartTotalQty} Sản phẩm trong giỏ`}
                            </span>
                            <button
                              onClick={() => { setBuyerPage('cart'); setIsCartHoverOpen(false); window.scrollTo?.({ top: 0 }); }}
                              className="bg-[#EE4D2D] hover:bg-[#f63] transition-colors text-white text-[11px] font-bold px-4 py-1.5 rounded-sm flex-shrink-0"
                            >
                              Xem Giỏ Hàng
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* MENU */}
          <div className={buyerPage === 'product' ? 'hidden sm:block bg-white border-b border-gray-200 shadow-sm' : 'bg-white border-b border-gray-200 shadow-sm'}>
            <div className="max-w-6xl mx-auto px-4 flex gap-5 sm:gap-7 text-sm font-medium py-2.5 overflow-x-auto scrollbar-hide whitespace-nowrap">
              <button onClick={() => returnHomeWithScroll()} className={`pb-1.5 flex-shrink-0 transition-colors border-b-2 ${buyerPage === 'home' || buyerPage === 'product' ? 'text-[#EE4D2D] border-[#EE4D2D]' : 'text-gray-600 border-transparent hover:text-[#EE4D2D]'}`}>
                Trang Chủ Mua Sắm
              </button>
              <button onClick={() => setBuyerPage('purchase')} className={`pb-1.5 flex-shrink-0 flex items-center gap-1.5 transition-colors border-b-2 ${buyerPage === 'purchase' ? 'text-[#EE4D2D] border-[#EE4D2D]' : 'text-gray-600 border-transparent hover:text-[#EE4D2D]'}`}>
                <Package size={14} /> Đơn Mua của tôi
              </button>
              <button onClick={() => setBuyerPage('wishlist')} className={`pb-1.5 flex-shrink-0 flex items-center gap-1.5 transition-colors border-b-2 ${buyerPage === 'wishlist' ? 'text-[#EE4D2D] border-[#EE4D2D]' : 'text-gray-600 border-transparent hover:text-[#EE4D2D]'}`}>
                <Heart size={14} /> Đã Thích
              </button>
              {currentUser && (
                <button onClick={() => setBuyerPage('account')} className={`pb-1.5 flex-shrink-0 flex items-center gap-1.5 transition-colors border-b-2 ${buyerPage === 'account' ? 'text-[#EE4D2D] border-[#EE4D2D]' : 'text-gray-600 border-transparent hover:text-[#EE4D2D]'}`}>
                  <User size={14} /> Tài Khoản / Tải Xuống
                </button>
              )}
            </div>
          </div>

          {/* TRANG CHỦ */}
          {buyerPage === 'home' && (
            <main className="max-w-6xl mx-auto px-4 py-6 flex-1 space-y-4 w-full">
              <HomepageHeroBanner banner={homepageBanner} onAction={handleBannerAction} />

              {flashSaleProducts.length > 0 && (
                <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-3.5">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="flex items-center gap-1 bg-[#EE4D2D] text-white font-black text-sm px-2.5 py-1 rounded-md"><Zap size={14} className="fill-white" /> FLASH SALE</span>
                    <span className="text-gray-400 text-[11px]">Số lượng có hạn, giá sốc mỗi ngày</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                    {flashSaleProducts.map((p) => {
                      const fDiscount = Math.round((1 - p.flashPrice / p.price) * 100);
                      return (
                        <div key={p.id} onClick={() => openProduct(p)} className="cursor-pointer border border-rose-100 rounded-lg overflow-hidden hover:shadow-md transition-shadow">
                          <div className="relative">
                            <img src={storefrontProductThumb(p.image)} loading="lazy" decoding="async" onError={(e:any)=>{ const el=e.currentTarget; if(!el.dataset.originalFallback && el.src.includes("/_vercel/image?")){ el.dataset.originalFallback="1"; el.src=directProductImage(p.image,320); return; } if(el.dataset.retry) return; el.dataset.retry="1"; const fb=(p.images||[]).find((x:any)=>x && x!==p.image); if(fb) el.src=directProductImage(fb,320); }} className="w-full h-24 object-cover" />
                            {fDiscount > 0 && <span className="absolute top-1 left-1 bg-[#EE4D2D] text-white text-[9px] font-bold px-1.5 py-0.5 rounded">-{fDiscount}%</span>}
                          </div>
                          <div className="p-2 space-y-0.5">
                            <div className="text-[10px] line-clamp-1 text-gray-700">{p.name}</div>
                            <div className="flex items-baseline gap-1">
                              <span className="text-[#EE4D2D] font-bold text-xs">{formatVND(p.flashPrice)}</span>
                              <span className="text-gray-300 line-through text-[9px]">{formatVND(p.price)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-sm flex flex-wrap gap-2">
                <button
                  onClick={() => setSelectedCategory('all')}
                  className={`px-3.5 py-1.5 rounded-full text-[11px] font-medium border transition-all ${selectedCategory === 'all' ? 'bg-[#EE4D2D] text-white border-[#EE4D2D] shadow-sm shadow-orange-200' : 'bg-white text-gray-600 border-gray-200 hover:border-[#EE4D2D] hover:text-[#EE4D2D]'}`}
                >
                  Tất cả
                </button>
                {categories.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder).map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedCategory(c.id)}
                    className={`px-3.5 py-1.5 rounded-full text-[11px] font-medium border transition-all ${selectedCategory === c.id ? 'bg-[#EE4D2D] text-white border-[#EE4D2D] shadow-sm shadow-orange-200' : 'bg-white text-gray-600 border-gray-200 hover:border-[#EE4D2D] hover:text-[#EE4D2D]'}`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
                <h3 className="font-bold text-sm text-gray-800 tracking-wide">
                  {searchQuery ? `Kết quả cho "${searchQuery}"` : 'GỢI Ý HÔM NAY'} <span className="text-gray-400 font-normal">({storefrontTotal || filteredProducts.length})</span>
                </h3>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="border border-gray-200 rounded-lg text-[11px] px-2.5 py-1.5 outline-none focus:border-[#EE4D2D] bg-white text-gray-600">
                  <option value="popular">Phổ biến</option>
                  <option value="newest">Mới nhất</option>
                  <option value="rating">Đánh giá cao</option>
                  <option value="priceAsc">Giá: Thấp đến Cao</option>
                  <option value="priceDesc">Giá: Cao đến Thấp</option>
                </select>
              </div>

              {filteredProducts.length === 0 ? (
                <EmptyState icon={<Search size={36} />} text="Không tìm thấy sản phẩm phù hợp" />
              ) : (
                <div className="grid grid-cols-3 md:grid-cols-4 gap-1.5 sm:gap-3.5">
                  {filteredProducts.map((p, productIndex) => {
                    const discount = Math.round((1 - p.price / p.originalPrice) * 100);
                    const liked = wishlist.includes(p.id);
                    return (
                      <div
                          key={p.id}
                          ref={(el) => { if (el) kimshopHomeRevealedProductIds.add(p.id); }}
                          data-reveal-verify="Math.min(productIndex, 10) * 48"
                          className={`${kimshopHomeRevealedProductIds.has(p.id) ? "" : "kimshop-product-reveal"} bg-white rounded-xl border border-gray-100 overflow-hidden shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-shadow duration-200 group`}
                          style={kimshopHomeRevealedProductIds.has(p.id) ? undefined : { animationDelay: `${(Math.min(productIndex, 10) + 1) * 110}ms` }}
                        >
                        <div className="relative cursor-pointer overflow-hidden" onClick={() => openProduct(p)}>
                          <img src={storefrontProductThumb(p.image)} alt={p.name} loading="lazy" decoding="async" onError={(e:any)=>{ const el=e.currentTarget; if(el.dataset.originalFallback) return; el.dataset.originalFallback="1"; el.src=directProductImage(p.image,320); }} className="w-full aspect-square object-cover sm:h-36 sm:aspect-auto group-hover:scale-105 transition-transform duration-300" />
                          {discount > 0 && (
                            <span className="absolute top-2 left-2 bg-[#EE4D2D] text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md shadow-sm">-{discount}%</span>
                          )}
                          <button
                            onClick={(e) => { e.stopPropagation(); toggleWishlist(p.id); }}
                            className="absolute top-2 right-2 bg-white/95 backdrop-blur-sm rounded-full p-1.5 shadow-sm hover:scale-110 transition-transform"
                          >
                            <Heart size={13} className={liked ? 'fill-[#EE4D2D] text-[#EE4D2D]' : 'text-gray-400'} />
                          </button>
                        </div>
                        <div className="p-1.5 sm:p-2.5 space-y-1 sm:space-y-1.5 cursor-pointer" onClick={() => openProduct(p)}>
                          <div className="text-[10px] sm:text-[11px] line-clamp-2 leading-relaxed h-8 text-gray-700">{p.name}</div>
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-[#EE4D2D] font-bold text-[11px] sm:text-sm">{formatVND(p.price)}</span>
                            {discount > 0 && <span className="hidden sm:inline text-gray-300 line-through text-[10px]">{formatVND(p.originalPrice)}</span>}
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-gray-400 pt-0.5">
                            <span className="hidden sm:inline-flex"><StarRating value={p.rating} size={10} /></span>
                            <span>Đã bán {formatSold(p.sold)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div ref={loadMoreSentinelRef} className="h-2" aria-hidden="true" />
              {storefrontLoading && <div className="text-center py-4 text-gray-400 text-[11px]">Đang tải thêm sản phẩm...</div>}
              {!storefrontHasMore && filteredProducts.length>0 && <div className="text-center py-3 text-gray-300 text-[10px]">Đã hiển thị toàn bộ sản phẩm phù hợp</div>}
            </main>
          )}

          {/* CHI TIẾT SẢN PHẨM */}
          {buyerPage === 'product' && productDetailLoading && selectedProduct && (
            <div className="fixed top-20 left-1/2 -translate-x-1/2 z-30 rounded-full bg-white/95 border border-orange-100 shadow px-3 py-1.5 text-[11px] text-gray-600 flex items-center gap-2 pointer-events-none">
              <span className="w-3 h-3 border-2 border-[#EE4D2D] border-t-transparent rounded-full animate-spin" />
              Đang cập nhật phân loại và tồn kho…
            </div>
          )}
          {buyerPage === 'product' && selectedProduct && !isShopActive(selectedProduct.shopId) && (
            <main className="max-w-6xl mx-auto px-0 py-0 md:px-4 md:py-5 flex-1 w-full space-y-0 md:space-y-4">
              <button onClick={() => returnHomeWithScroll()} className="hidden md:flex items-center gap-1 text-gray-500 hover:text-[#EE4D2D] transition-colors text-[11px] font-medium">
                <ChevronLeft size={14} /> Quay lại
              </button>
              <EmptyState icon={<AlertTriangle size={36} />} text="Sản phẩm này tạm thời không khả dụng vì shop đang bị đình chỉ hoạt động." />
            </main>
          )}

          {buyerPage === 'product' && selectedProduct && isShopActive(selectedProduct.shopId) && (
            <main className="max-w-6xl mx-auto px-0 pt-0 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-4 md:pt-5 md:pb-5 flex-1 w-full space-y-0 md:space-y-4">
              <button onClick={() => returnHomeWithScroll()} className="hidden md:flex items-center gap-1 text-gray-500 hover:text-[#EE4D2D] transition-colors text-[11px] font-medium">
                <ChevronLeft size={14} /> Quay lại
              </button>

              <div className="flex flex-col md:flex-row gap-0 md:gap-7 md:bg-white md:rounded-2xl md:border md:border-gray-100 md:shadow-sm md:p-5">
                <div className="kimshop-detail-reveal w-full md:w-72 flex-shrink-0" style={{ animationDelay: '70ms' }}>
                  <ProductGallery
                    images={galleryImagesForDisplay}
                    alt={selectedProduct.name}
                    mainRef={productImgRef}
                    activeIndex={Math.min(galleryIndex, Math.max(galleryImagesForDisplay.length - 1, 0))}
                    onSelect={setGalleryIndex}
                    onOpenLightbox={(i) => { setGalleryIndex(i); setLightboxOpen(true); }}
                  />
                </div>
                <div className="kimshop-detail-reveal flex-1 flex flex-col gap-4 px-3.5 pt-4 pb-1 md:px-0 md:pt-0 md:pb-0" style={{ animationDelay: '180ms' }}>
                  <h1 className="text-lg font-semibold text-gray-800 leading-snug order-2 md:order-none">{selectedProduct.name}</h1>
                  <div className="flex items-center gap-3 text-[11px] text-gray-500 order-3 md:order-none">
                    <StarRating value={selectedProduct.rating} showValue />
                    <span className="text-gray-300">|</span>
                    <span>{(selectedProduct.reviews || []).length} Đánh Giá</span>
                    <span className="text-gray-300">|</span>
                    <span>Đã bán {formatSold(selectedProduct.sold)}</span>
                  </div>
                  <div className="bg-gradient-to-r from-[#FFF4F1] to-[#FFF9F7] rounded-xl p-4 flex items-center gap-3 order-1 md:order-none">
                    {purchaseDisplayOriginalPrice > purchaseDisplayPrice && (
                      <span className="text-gray-400 line-through text-xs">{formatVND(purchaseDisplayOriginalPrice)}</span>
                    )}
                    <span className="text-[#EE4D2D] font-bold text-2xl tracking-tight">{formatVND(purchaseDisplayPrice)}</span>
                    {purchaseDisplayOriginalPrice > purchaseDisplayPrice && purchaseDisplayOriginalPrice > 0 && (
                      <span className="bg-[#EE4D2D] text-white text-[10px] font-bold px-2 py-0.5 rounded-md">
                        -{Math.round((1 - purchaseDisplayPrice / purchaseDisplayOriginalPrice) * 100)}%
                      </span>
                    )}
                  </div>

                  {!productDetailLoading && hasVariants && !isTableCodeProduct && (
                    <div className="space-y-3 order-4 md:order-none">
                      {displayVariantGroups.map((g) => (
                        <div key={g.name}>
                          <div className="text-gray-500 text-[11px] mb-2 font-medium">{g.name === VARIANT_FLAT_GROUP ? 'Phân loại' : g.name}</div>
                          {g.name === 'Mã máy' && (
                            <div className="mb-2">
                              <input
                                type="search"
                                inputMode="search"
                                autoComplete="off"
                                placeholder="Tìm mã máy, ví dụ A16 / A38 / A5 PRO..."
                                onChange={(e) => {
                                  const normalize=(x:any)=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
                                  const q=normalize(e.currentTarget.value);
                                  const root=e.currentTarget.parentElement?.parentElement;
                                  root?.querySelectorAll('[data-kimshop-model-value]').forEach((node:any)=>{
                                    const text=normalize(node.getAttribute('data-kimshop-model-value'));
                                    node.style.display=!q || text.includes(q) ? '' : 'none';
                                  });
                                }}
                                className="w-full sm:max-w-md border border-gray-200 rounded-lg px-3 py-2.5 text-xs outline-none focus:border-[#EE4D2D] bg-white"
                              />
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2">
                            {g.values.map((val) => {
                              const active = (selectedAttrs[g.name] || []).includes(val);
                              // Giá trị này có ÍT NHẤT 1 tổ hợp thật đang bán + còn hàng chứa nó
                              // không (bất kể đang chọn gì ở các nhóm khác) — dùng để làm mờ/gạch
                              // ngang giá trị chắc chắn không mua được, không đụng lựa chọn hiện tại.
                              const valueHasStock = (selectedProduct.variants || []).some((v: any) => {
                                const matchesValue = hasFlatVariants ? v.name === val : v.attributes?.[g.name] === val;
                                return matchesValue && v.isActive !== false && Number(v.stock || 0) > 0;
                              });
                              return (
                                <button
                                  key={val}
                                  type="button"
                                    data-kimshop-model-value={g.name === 'Mã máy' ? val : undefined}
                                  disabled={!valueHasStock}
                                  onClick={() => toggleVariantAttr(g.name, val)}
                                  className={`px-3.5 py-2 sm:py-1.5 border rounded-lg text-[11px] font-medium transition-all ${active ? 'border-[#EE4D2D] text-[#EE4D2D] bg-[#FFF4F1] shadow-sm' : 'border-gray-200 text-gray-700 hover:border-gray-400'} ${!valueHasStock ? 'opacity-40 line-through cursor-not-allowed hover:border-gray-200' : ''}`}
                                >
                                  {val}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                      {hasIncompleteOrUnavailableSelection && (
                        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                          Vui lòng chọn đủ phân loại (còn hàng) ở mỗi nhóm để thêm vào giỏ hàng / mua ngay.
                        </div>
                      )}
                    </div>
                  )}

                  {!productDetailLoading && !isTableCodeProduct && !isMultiVariantQty && (
                    <div className="flex items-center gap-3 order-5 md:order-none">
                      <span className="text-gray-500 text-[11px] font-medium">Số lượng</span>
                      <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden">
                        <button type="button" onClick={() => commitQty(selectedQty - 1)} className="px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 hover:bg-gray-50 transition-colors"><Minus size={12} /></button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={Math.max(1, quantityMaxStock || 1)}
                          step={1}
                          value={qtyDraft !== null ? qtyDraft : String(selectedQty)}
                          onChange={(e) => setQtyDraft(e.target.value)}
                          onBlur={(e) => commitQty(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') { commitQty((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur(); }
                          }}
                          className="w-12 text-center text-xs font-medium py-2.5 sm:py-1.5 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button type="button" onClick={() => commitQty(selectedQty + 1)} className="px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 hover:bg-gray-50 transition-colors"><Plus size={12} /></button>
                      </div>
                      <span className="text-gray-400 text-[11px]">{displayStock} sản phẩm có sẵn</span>
                    </div>
                  )}

                  {!productDetailLoading && !isTableCodeProduct && isMultiVariantQty && (
                    <div className="border border-gray-200 rounded-lg p-3 order-5 md:order-none">
                      <div className="text-gray-500 text-[11px] mb-2 font-medium">Số lượng từng loại</div>
                      <div className="space-y-1.5 max-w-full">
                        {purchasableSelectedVariants.map((v: any) => {
                          const draft = variantQtyDraftMap[v.id];
                          const committed = variantQtyMap[v.id] ?? 1;
                          const inputValue = draft !== undefined ? draft : String(committed);
                          const rowMax = Math.max(0, Number(v.stock || 0));
                          return (
                            <div key={v.id} className="flex items-center justify-between gap-2 min-w-0">
                              <span className="text-gray-700 text-[11px] truncate">{variantRowLabel(v)}</span>
                              <div className="flex flex-shrink-0 items-center border border-gray-200 rounded-md overflow-hidden bg-white">
                                <button
                                  type="button"
                                  aria-label={`Giảm số lượng ${variantRowLabel(v)}`}
                                  disabled={committed <= 0}
                                  onClick={() => commitVariantQty(v.id, Math.max(0, committed - 1), rowMax)}
                                  className="w-9 h-9 flex items-center justify-center text-gray-600 hover:bg-gray-50 disabled:opacity-30"
                                >
                                  <Minus size={13} />
                                </button>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={rowMax}
                                  step={1}
                                  value={inputValue}
                                  onChange={(e) => setVariantQtyDraftMap((prev) => ({ ...prev, [v.id]: e.target.value }))}
                                  onBlur={(e) => commitVariantQty(v.id, e.target.value, rowMax)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') { commitVariantQty(v.id, (e.target as HTMLInputElement).value, rowMax); (e.target as HTMLInputElement).blur(); }
                                  }}
                                  className="w-11 h-9 text-center text-xs font-semibold border-x border-gray-200 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`Tăng số lượng ${variantRowLabel(v)}`}
                                  disabled={committed >= rowMax}
                                  onClick={() => commitVariantQty(v.id, committed + 1, rowMax)}
                                  className="w-9 h-9 flex items-center justify-center text-[#EE4D2D] hover:bg-[#FFF4F1] disabled:opacity-30"
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between mt-2 pt-2 border-t border-gray-100">
                        <span className="text-gray-500 text-[11px] font-medium">Tổng: {variantQtyTotal} sản phẩm</span>
                        {variantQtyTotal === 0 && (
                          <span className="text-amber-700 text-[11px]">Nhập số lượng cần mua</span>
                        )}
                      </div>
                    </div>
                  )}

                  <Suspense fallback={null}>
                    <TableVariantPicker
                      productId={selectedProduct.id}
                      variants={productDetailLoading ? [] : (selectedProduct.variants || [])}
                      qtyMap={variantQtyMap}
                      onQtyChange={(variantId, qty, max) => commitVariantQty(variantId, qty, max)}
                      onAddSelected={(rows:any[]) => {
                        rows.forEach(({ variant, qty }:any) => addToCart(selectedProduct, variant.name, qty));
                        showToast('Đã thêm các mã đã chọn vào giỏ hàng!');
                        flyToCart(productImgRef.current);
                      }}
                      onBuySelected={(rows:any[]) => {
                        setBuyNowItems(rows.map(({ variant, qty }:any) => ({ productId: selectedProduct.id, variant: variant.name, qty })));
                        setBuyNowItem(null);
                        setBuyerPage('checkout');
                        window.scrollTo?.({ top: 0 });
                      }}
                    />
                  </Suspense>
                  <div className={isTableCodeProduct || productDetailLoading ? "hidden" : "hidden md:flex gap-3 pt-2"}>
                    <button
                      onClick={() => {
                        if (hasVariants) {
                          if (isMultiVariantQty) {
                            purchasableSelectedVariants.forEach((v: any) => {
                              const q = variantQtyMap[v.id] || 0;
                              if (q > 0) addToCart(selectedProduct, v.name, q);
                            });
                          } else {
                            purchasableSelectedVariants.forEach((v: any) => addToCart(selectedProduct, v.name, selectedQty));
                          }
                        } else {
                          addToCart(selectedProduct, '', selectedQty);
                        }
                        showToast('Đã thêm vào giỏ hàng!');
                        flyToCart(productImgRef.current);
                      }}
                      disabled={purchaseActionDisabled}
                      className="flex-1 border-2 border-[#EE4D2D] text-[#EE4D2D] py-2.5 rounded-lg font-bold flex items-center justify-center gap-2 hover:bg-[#FFF4F1] transition-colors disabled:opacity-40 disabled:hover:bg-white"
                    >
                      <ShoppingCart size={14} /> Thêm Vào Giỏ Hàng
                    </button>
                    <button
                      onClick={() => {
                        
                        if (hasVariants) {
                          if (isMultiVariantQty) {
                            setBuyNowItems(
                              purchasableSelectedVariants
                                .filter((v: any) => (variantQtyMap[v.id] || 0) > 0)
                                .map((v: any) => ({ productId: selectedProduct.id, variant: v.name, qty: variantQtyMap[v.id] || 0 }))
                            );
                          } else {
                            setBuyNowItems(purchasableSelectedVariants.map((v: any) => ({ productId: selectedProduct.id, variant: v.name, qty: selectedQty })));
                          }
                          setBuyNowItem(null);
                        } else {
                          setBuyNowItems(null);
                          setBuyNowItem({ productId: selectedProduct.id, variant: '', qty: selectedQty });
                        }
                        setBuyerPage('checkout');
                        window.scrollTo?.({ top: 0 });
                      }}
                      disabled={purchaseActionDisabled}
                      className="flex-1 bg-[#EE4D2D] text-white py-2.5 rounded-lg font-bold shadow-sm shadow-orange-200 hover:bg-[#f63] hover:shadow-md transition-all disabled:opacity-40 disabled:hover:shadow-sm"
                    >
                      {purchaseActionLabel}
                    </button>
                  </div>
                </div>
              </div>

              {/* THANH HÀNH ĐỘNG CỐ ĐỊNH — chỉ mobile (< md), bám đáy khi cuộn. Chat/Thêm giỏ/Mua ngay tái dùng nguyên state & handler hiện có, không thêm logic mới. */}
              <div
                className={isTableCodeProduct || productDetailLoading ? "hidden" : "md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-gray-200 shadow-[0_-2px_10px_rgba(0,0,0,0.08)] flex items-stretch gap-2 px-3 py-2"}
                style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }}
              >
                <button
                  type="button"
                  onClick={() => openShopChat({shopId:selectedProduct.shopId || shops.find((s:any) => s.ownerId === selectedProduct.sellerId)?.id,label:selectedProduct.shopName})}
                  className="w-14 flex-shrink-0 flex flex-col items-center justify-center gap-0.5 text-[#EE4D2D] border border-[#EE4D2D]/30 rounded-lg text-[10px] font-medium hover:bg-[#FFF4F1] transition-colors"
                >
                  <MessageCircle size={17} />
                  Chat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (hasVariants) {
                      if (isMultiVariantQty) {
                        purchasableSelectedVariants.forEach((v: any) => {
                          const q = variantQtyMap[v.id] || 0;
                          if (q > 0) addToCart(selectedProduct, v.name, q);
                        });
                      } else {
                        purchasableSelectedVariants.forEach((v: any) => addToCart(selectedProduct, v.name, selectedQty));
                      }
                    } else {
                      addToCart(selectedProduct, '', selectedQty);
                    }
                    showToast('Đã thêm vào giỏ hàng!');
                    flyToCart(productImgRef.current);
                  }}
                  disabled={purchaseActionDisabled}
                  className="flex-1 min-w-0 border-2 border-[#EE4D2D] text-[#EE4D2D] rounded-lg font-bold text-[11px] flex items-center justify-center gap-1.5 hover:bg-[#FFF4F1] transition-colors disabled:opacity-40 disabled:hover:bg-white"
                >
                  <ShoppingCart size={15} /> Thêm vào giỏ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    
                    if (hasVariants) {
                      if (isMultiVariantQty) {
                        setBuyNowItems(
                          purchasableSelectedVariants
                            .filter((v: any) => (variantQtyMap[v.id] || 0) > 0)
                            .map((v: any) => ({ productId: selectedProduct.id, variant: v.name, qty: variantQtyMap[v.id] || 0 }))
                        );
                      } else {
                        setBuyNowItems(purchasableSelectedVariants.map((v: any) => ({ productId: selectedProduct.id, variant: v.name, qty: selectedQty })));
                      }
                      setBuyNowItem(null);
                    } else {
                      setBuyNowItems(null);
                      setBuyNowItem({ productId: selectedProduct.id, variant: '', qty: selectedQty });
                    }
                    setBuyerPage('checkout');
                    window.scrollTo?.({ top: 0 });
                  }}
                  disabled={purchaseActionDisabled}
                  className="flex-1 min-w-0 bg-[#EE4D2D] text-white rounded-lg font-bold text-[11px] shadow-sm shadow-orange-200 hover:bg-[#f63] transition-all disabled:opacity-40 disabled:hover:shadow-sm"
                >
                  {purchaseActionLabel}
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-full bg-[#EE4D2D]/10 text-[#EE4D2D] flex items-center justify-center flex-shrink-0"><Store size={16} /></span>
                  <span className="font-bold text-gray-800 text-sm">{selectedProduct.shopName}</span>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => openShopChat({shopId:selectedProduct.shopId || shops.find((s:any) => s.ownerId === selectedProduct.sellerId)?.id,label:selectedProduct.shopName})} className="bg-[#EE4D2D] text-white px-3.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1 hover:bg-[#f63] transition-colors"><MessageCircle size={12} /> Chat</button>
                  <button className="border border-gray-200 text-gray-600 px-3.5 py-1.5 rounded-lg text-[11px] hover:border-gray-400 transition-colors">Xem Shop</button>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-2.5">
                <h3 className="font-bold text-sm text-gray-800 tracking-wide">MÔ TẢ SẢN PHẨM</h3>
                <p className="text-gray-600 leading-relaxed">{selectedProduct.description}</p>
              </div>

              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-3">
                <h3 className="font-bold text-sm text-gray-800 tracking-wide">ĐÁNH GIÁ SẢN PHẨM ({(selectedProduct.reviews || []).length})</h3>
                {(selectedProduct.reviews || []).length === 0 ? (
                  <p className="text-gray-400">Chưa có đánh giá nào cho sản phẩm này.</p>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {(selectedProduct.reviews || []).map((r) => (
                      <div key={r.id} className="py-3 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center text-[9px] font-bold">{r.user.charAt(0).toUpperCase()}</span>
                          <span className="font-medium text-gray-700">{r.user}</span>
                          <StarRating value={r.rating} size={11} />
                          <span className="text-gray-400">{r.date}</span>
                        </div>
                        <p className="text-gray-600 pl-8">{r.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </main>
          )}

          {lightboxOpen && selectedProduct && selectedProductImages.length > 0 && (
            <ImageLightbox
              images={selectedProductImages}
              index={Math.min(galleryIndex, selectedProductImages.length - 1)}
              onIndexChange={setGalleryIndex}
              onClose={() => setLightboxOpen(false)}
              alt={selectedProduct.name}
            />
          )}

          {/* YÊU THÍCH */}
          {buyerPage === 'wishlist' && (<Suspense fallback={<main className="max-w-6xl mx-auto px-4 py-12 flex-1 w-full"><div className="h-28 bg-white border rounded-xl animate-pulse" /></main>}><BuyerWishlistPage wishlist={wishlist} products={products} isShopActive={isShopActive} openProduct={openProduct} toggleWishlist={toggleWishlist} productThumb={productThumb} formatVND={formatVND} /></Suspense>)}

          {/* TÀI KHOẢN */}
          {buyerPage === 'account' && currentUser && (<Suspense fallback={<main className="max-w-4xl mx-auto px-4 py-12 flex-1 w-full"><div className="h-36 bg-white border rounded-xl animate-pulse" /></main>}><BuyerAccountPage myUser={myUser} profileDraft={profileDraft} setProfileDraft={setProfileDraft} saveProfile={saveProfile} useAddressForCheckout={useAddressForCheckout} removeAddress={removeAddress} addressDraft={addressDraft} setAddressDraft={setAddressDraft} addAddress={addAddress} viewedProducts={viewedProducts} products={products} openProduct={openProduct} productThumb={productThumb} formatVND={formatVND} /></Suspense>)}

          {/* GIỎ HÀNG - LAZY */}
          {buyerPage === 'cart' && (<Suspense fallback={<main className="max-w-6xl mx-auto px-4 py-12 flex-1 w-full"><div className="h-40 bg-white border rounded-sm animate-pulse" /></main>}><BuyerCartPage allSelected={allSelected} toggleSelectAll={toggleSelectAll} cartItems={cartItems} groupedCart={groupedCart} selectedCartIds={selectedCartIds} toggleShopSelect={toggleShopSelect} toggleCartSelect={toggleCartSelect} openProduct={openProduct} cartAvailableStock={cartAvailableStock} formatVND={formatVND} cartUnitPrice={cartUnitPrice} updateCartQty={updateCartQty} removeCartItem={removeCartItem} showToast={showToast} shops={shops} vouchers={vouchers} removeSelectedFromCart={removeSelectedFromCart} saveSelectedToWishlist={saveSelectedToWishlist} selectedItems={selectedItems} subtotal={subtotal} goToCheckout={goToCheckout} /></Suspense>)}

          {/* THANH TOÁN */}
          {buyerPage === 'checkout' && (<Suspense fallback={<main className="max-w-4xl mx-auto px-4 py-12 flex-1 w-full"><div className="h-48 bg-white border rounded-xl animate-pulse" /></main>}><BuyerCheckoutPage myUser={myUser} checkoutInfo={checkoutInfo} setCheckoutInfo={setCheckoutInfo} useAddressForCheckout={useAddressForCheckout} checkoutItems={checkoutItems} formatVND={formatVND} cartUnitPrice={cartUnitPrice} updateCheckoutQty={updateCheckoutQty} checkoutQtyDrafts={checkoutQtyDrafts} handleCheckoutQtyInput={handleCheckoutQtyInput} commitCheckoutQty={commitCheckoutQty} showVoucherSuggestions={showVoucherSuggestions} setShowVoucherSuggestions={setShowVoucherSuggestions} voucherSuggestions={voucherSuggestions} setVoucherResult={setVoucherResult} setVoucherMsg={setVoucherMsg} voucherConditionSummary={voucherConditionSummary} applyVoucher={applyVoucher} checkingVoucher={checkingVoucher} voucherMsg={voucherMsg} voucherApplied={voucherApplied} checkoutSubtotal={checkoutSubtotal} finalShipping={finalShipping} discountAmount={discountAmount} finalTotal={finalTotal} checkoutError={checkoutError} placeOrder={placeOrder} placingOrder={placingOrder} /></Suspense>)}

          {/* ĐƠN MUA */}
          {buyerPage === 'purchase' && (<Suspense fallback={<main className="max-w-6xl mx-auto px-4 py-12 flex-1 w-full"><div className="h-40 bg-white border rounded-sm animate-pulse" /></main>}><BuyerPurchasePage onChat={(ord:any) => openShopChat({shopId:ord.shopId,orderId:ord.id,label:ord.shopName})} purchaseTab={purchaseTab} setPurchaseTab={setPurchaseTab} purchaseSearch={purchaseSearch} setPurchaseSearch={setPurchaseSearch} filteredOrders={filteredOrders} statusStyles={STATUS_STYLES} formatVND={formatVND} payNow={payNow} markReceived={markReceived} openReview={openReview} requestReturn={requestReturn} cancelOrder={cancelOrder} /></Suspense>)}

          {/* FOOTER */}
          <footer className="bg-white border-t border-gray-200 mt-6 pt-8 pb-6">
            <div className="max-w-6xl mx-auto px-4 space-y-5 text-gray-500">
              <div className="flex flex-wrap gap-x-2 gap-y-1 justify-center text-gray-400 text-[11px]">
                <span>Chính Sách Bảo Mật</span><span className="text-gray-300">|</span>
                <span>Quy Chế Hoạt Động</span><span className="text-gray-300">|</span>
                <span>Chính Sách Vận Chuyển</span><span className="text-gray-300">|</span>
                <span>Chính Sách Trả Hàng Và Hoàn Tiền</span>
              </div>
              <div className="border-t border-gray-100 pt-5 text-center space-y-1.5">
                <p className="font-bold text-gray-700">Shopee Mini</p>
                <p>Chịu trách nhiệm nội dung: <b className="text-gray-700">Kim Văn Dũng</b> — Nhà Sáng Lập &amp; Giám Đốc Điều Hành</p>
                <p className="flex items-center justify-center gap-1.5 flex-wrap">
                  <span>Hotline: 0987198297</span>
                  <span className="text-gray-300">·</span>
                  <a href="https://www.facebook.com/profile.php?id=61557364233551" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Facebook</a>
                  <span className="text-gray-300">·</span>
                  <a href="https://zalo.me/g/eztxef598" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Nhóm Zalo 1</a>
                  <span className="text-gray-300">·</span>
                  <a href="https://zalo.me/g/ggoafk287" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Nhóm Zalo 2</a>
                </p>
                <p className="text-gray-400">© 2026 Shopee Mini. Tất cả các quyền được bảo lưu.</p>
              </div>
            </div>
          </footer>

          {/* [TASK 3B] MÀN "ĐẶT HÀNG THÀNH CÔNG" — chỉ bật khi placeOrder (Task 3A)
              đã xác nhận RPC checkout_place_order không lỗi (xem setOrderSuccessOpen
              trong placeOrder). Không có logic đặt hàng nào ở đây — chỉ hiển thị kết
              quả đã có sẵn trong lastPlacedOrderResult và điều hướng. */}
          {orderSuccessOpen && (
            <div className="fixed inset-0 bg-black/50 z-[95] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-6 space-y-4 text-center">
                <div className="mx-auto w-14 h-14 rounded-full bg-green-50 flex items-center justify-center">
                  <Check size={30} className="text-green-600" strokeWidth={3} />
                </div>
                <h3 className="font-bold text-lg text-gray-800">✓ Đặt hàng thành công</h3>
                <p className="text-[13px] text-gray-500">Đơn hàng của bạn đã được ghi nhận. Bạn có thể theo dõi trạng thái trong mục Đơn Mua của tôi.</p>
                {lastPlacedOrderResult && lastPlacedOrderResult.length > 0 && (
                  <div className="bg-gray-50 border border-gray-100 rounded-lg py-2.5 px-3 space-y-1">
                    {lastPlacedOrderResult.map((o: any) => (
                      <p key={o.id || o.order_code} className="text-[13px] text-gray-700">
                        Mã đơn hàng: <span className="font-bold text-[#EE4D2D]">{o.order_code}</span>
                        {o.shop_name ? <span className="text-gray-400"> · {o.shop_name}</span> : null}
                      </p>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => { setOrderSuccessOpen(false); setBuyerPage('purchase'); window.scrollTo?.({ top: 0 }); }}
                  className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold shadow-sm shadow-orange-200 hover:bg-[#f63] hover:shadow-md transition-all"
                >
                  Xem đơn mua
                </button>
              </div>
            </div>
          )}

          {/* MODAL ĐÁNH GIÁ */}
          {reviewOrderId && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex justify-between items-center">
                  <h3 className="font-bold text-sm text-gray-800">Đánh Giá Sản Phẩm</h3>
                  <button onClick={() => setReviewOrderId(null)} className="text-gray-400 hover:text-gray-700 transition-colors"><X size={18} /></button>
                </div>
                <div className="flex items-center gap-1 justify-center py-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button key={s} onClick={() => setReviewStars(s)} className="hover:scale-110 transition-transform">
                      <Star size={28} className={s <= reviewStars ? 'fill-[#EE4D2D] text-[#EE4D2D]' : 'fill-gray-200 text-gray-200'} />
                    </button>
                  ))}
                </div>
                <textarea value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} placeholder="Chia sẻ cảm nhận của bạn về sản phẩm..." className="w-full border border-gray-200 rounded-lg p-3 outline-none focus:border-[#EE4D2D] focus:ring-2 focus:ring-[#EE4D2D]/10 transition-all placeholder:text-gray-400" rows={3} />
                <button onClick={submitReview} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold shadow-sm shadow-orange-200 hover:bg-[#f63] hover:shadow-md transition-all">Gửi Đánh Giá</button>
              </div>
            </div>
          )}

          {/* MODAL ĐĂNG NHẬP */}
          {authModal === 'login' && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex justify-between items-center">
                  <h3 className="font-bold text-sm text-gray-800 flex items-center gap-1.5"><LogIn size={15} className="text-[#EE4D2D]" /> Đăng Nhập</h3>
                  <button onClick={() => setAuthModal(null)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center border border-gray-200 rounded-lg px-3 focus-within:border-[#EE4D2D]">
                    <Mail size={13} className="text-gray-400 mr-2" />
                    <input autoComplete="username" placeholder="Tên đăng nhập" value={authForm.username} onChange={(e) => { setAuthForm({ ...authForm, username: e.target.value }); if (loginError) setLoginError(''); }} className="flex-1 py-2.5 outline-none" />
                  </div>
                  <div className="flex items-center border border-gray-200 rounded-lg px-3 focus-within:border-[#EE4D2D]">
                    <Lock size={13} className="text-gray-400 mr-2" />
                    <input type="password" autoComplete="current-password" placeholder="Mật khẩu" value={authForm.password} onChange={(e) => { setAuthForm({ ...authForm, password: e.target.value }); if (loginError) setLoginError(''); }} onKeyDown={(e) => e.key === 'Enter' && doLogin()} className="flex-1 py-2.5 outline-none" />
                  </div>
                </div>
                {loginError && (
                  <div role="alert" className="text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 text-[11px] font-medium">
                    {loginError}
                  </div>
                )}
                <button onClick={doLogin} disabled={loginBusy} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold hover:bg-[#f63] transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                  {loginBusy && <Loader2 size={14} className="animate-spin" />} {loginBusy ? 'Đang đăng nhập...' : 'Đăng Nhập'}
                </button>
                <p className="text-center text-gray-500">
                  Chưa có tài khoản? <button onClick={() => openAuthModal('register')} className="text-blue-600 font-medium hover:underline">Đăng ký ngay</button>
                </p>
                <p className="text-center text-gray-300"></p>
              </div>
            </div>
          )}

          {/* MODAL ĐĂNG KÝ */}
          {authModal === 'register' && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex justify-between items-center">
                  <h3 className="font-bold text-sm text-gray-800 flex items-center gap-1.5"><UserPlus size={15} className="text-[#EE4D2D]" /> Đăng Ký Tài Khoản</h3>
                  <button onClick={() => setAuthModal(null)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
                </div>
                <div className="space-y-2.5">
                  <input placeholder="Tên đăng nhập" value={authForm.username} onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <input type="password" placeholder="Mật khẩu" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <input placeholder="Họ và tên" value={authForm.name} onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <input placeholder="Số điện thoại" value={authForm.phone} onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                </div>
                <button onClick={doRegister} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold hover:bg-[#f63] transition-colors">Đăng Ký</button>
                <p className="text-center text-gray-500">
                  Đã có tài khoản? <button onClick={() => openAuthModal('login')} className="text-blue-600 font-medium hover:underline">Đăng nhập</button>
                </p>
              </div>
            </div>
          )}

          {/* MODAL ĐĂNG KÝ BÁN HÀNG (SHOP) */}
          {authModal === 'apply' && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex justify-between items-center">
                  <h3 className="font-bold text-sm text-gray-800 flex items-center gap-1.5"><Store size={15} className="text-[#EE4D2D]" /> Đăng Ký Bán Hàng</h3>
                  <button onClick={() => setAuthModal(null)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
                </div>
                <p className="text-gray-500">Gửi yêu cầu mở shop, Admin sẽ xét duyệt trước khi shop của bạn được kích hoạt.</p>
                <div className="space-y-2.5">
                  <input placeholder="Tên shop" value={applyForm.shopName} onChange={(e) => setApplyForm({ ...applyForm, shopName: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <input placeholder="Số điện thoại liên hệ" value={applyForm.phone} onChange={(e) => setApplyForm({ ...applyForm, phone: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <input placeholder="Địa chỉ lấy hàng" value={applyForm.address} onChange={(e) => setApplyForm({ ...applyForm, address: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-[#EE4D2D]" />
                  <select value={applyForm.category} onChange={(e) => setApplyForm({ ...applyForm, category: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none">
                    {CATEGORIES.filter((c) => c !== 'Tất cả').map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <button onClick={submitApplication} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold hover:bg-[#f63] transition-colors">Gửi Yêu Cầu</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================== KÊNH NGƯỜI BÁN ============================== */}
      {view === 'seller' && (
        <div className="min-h-screen flex flex-col bg-[#F5F5F5]">
          {/* HEADER NGƯỜI BÁN */}
          <header className="bg-white border-b border-gray-200 sticky top-0 z-40">
            <div className="px-3 sm:px-5 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <button
                  onClick={() => setSellerDrawerOpen(true)}
                  aria-label="Mở menu"
                  className="md:hidden -ml-1 w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-sm text-gray-600 hover:bg-gray-100"
                >
                  <Menu size={20} />
                </button>
                <span className="bg-[#EE4D2D] text-white text-base sm:text-lg font-black px-2 py-0.5 rounded-sm flex-shrink-0">Shopee Mini</span>
                <span className="text-gray-700 font-medium hidden sm:inline">Kênh Người Bán</span>
                <span className="text-gray-300 hidden md:inline">·</span>
                <span className="text-gray-500 items-center gap-1 hidden md:flex min-w-0">
                  {myUser?.role === 'admin' ? <><ShieldCheck size={13} className="text-purple-500 flex-shrink-0" /> <span className="truncate">Quản trị toàn bộ {shops.length} shop</span></> : <><Store size={13} className="text-[#EE4D2D] flex-shrink-0" /> <span className="truncate">{myShop?.name}</span></>}
                </span>
              </div>
              <div className="flex items-center gap-2.5 sm:gap-5 text-[11px] flex-shrink-0">
                <button onClick={() => setView('buyer')} className="text-blue-600 font-medium items-center gap-1 hover:underline hidden sm:flex">
                  <Store size={13} /> Xem Trang Mua Hàng
                </button>
                <span className="text-gray-300 hidden sm:inline">|</span>
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 sm:w-6 sm:h-6 rounded-full bg-[#EE4D2D] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0">{(myUser?.name || myUser?.username || '?').charAt(0).toUpperCase()}</span>
                  <span className="text-gray-700 font-medium hidden sm:inline">{myUser?.username}</span>
                  {myUser?.role === 'admin' && <span className="bg-purple-100 text-purple-600 text-[9px] font-bold px-1.5 py-0.5 rounded-sm hidden sm:inline">ADMIN</span>}
                </div>
                <button onClick={() => { setView('buyer'); showToast('Đã rời Kênh Người Bán'); }} aria-label="Đăng xuất" className="flex items-center gap-1 border border-gray-300 text-gray-600 w-9 h-9 sm:w-auto sm:h-auto justify-center sm:px-3 sm:py-1.5 rounded-sm hover:border-[#EE4D2D] hover:text-[#EE4D2D]">
                  <LogOut size={14} /> <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            </div>
          </header>

          <div className="flex flex-1 min-w-0 relative">
            {/* LỚP PHỦ TỐI KHI MỞ DRAWER (chỉ mobile) */}
            {sellerDrawerOpen && (
              <div
                onClick={() => setSellerDrawerOpen(false)}
                className="fixed inset-0 bg-black/50 z-40 md:hidden"
              />
            )}

            {/* SIDEBAR: drawer trượt trên mobile, cố định trên desktop (md+) */}
            <aside
              className={`w-72 max-w-[85vw] md:w-64 bg-white border-r border-gray-200 flex-shrink-0 fixed md:static inset-y-0 left-0 z-50 md:z-auto transform transition-transform duration-200 ease-out overflow-y-auto ${sellerDrawerOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100 md:hidden">
                <span className="font-bold text-gray-800 text-sm">Kênh Người Bán</span>
                <button onClick={() => setSellerDrawerOpen(false)} aria-label="Đóng menu" className="w-9 h-9 flex items-center justify-center text-gray-500 hover:text-gray-800">
                  <X size={18} />
                </button>
              </div>
              <button
                onClick={() => { setView('buyer'); setSellerDrawerOpen(false); }}
                className="w-full flex items-center gap-2 px-5 py-3 border-b border-gray-100 text-left text-blue-600 font-medium md:hidden"
              >
                <Store size={15} /> Xem Trang Mua Hàng
              </button>
              <button
                onClick={() => goSellerPage('overview')}
                className={`w-full flex items-center gap-2 px-5 py-3.5 border-b border-gray-100 text-left font-bold ${sellerPage === 'overview' ? 'text-[#EE4D2D] bg-[#FFF4F1]' : 'text-gray-700 hover:bg-gray-50'}`}
              >
                <LayoutDashboard size={15} /> Tổng Quan
              </button>
              <nav className="py-2">
                {SELLER_MENU.map((section) => (
                  <div key={section.group} className="px-5 py-2.5">
                    <div className="text-gray-800 font-bold text-[12px] mb-1.5">{section.group}</div>
                    <div className="space-y-0.5">
                      {section.items.map((item) => {
                        const active = isMenuItemActive(item);
                        return (
                          <button
                            key={item.label}
                            onClick={() => handleSellerMenuClick(item)}
                            className={`block w-full text-left px-2 py-2 md:py-1.5 rounded-sm text-[12px] ${active ? 'text-[#EE4D2D] font-bold bg-[#FFF4F1]' : 'text-gray-500 hover:text-gray-800'}`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {myUser?.role === 'admin' && (
                  <div className="px-5 py-2.5">
                    <div className="text-gray-800 font-bold text-[12px] mb-1.5">Quản Trị Hệ Thống</div>
                    <div className="space-y-0.5">
                      <button
                        onClick={() => window.dispatchEvent(new Event('kimshop:open-gift-admin'))}
                        className="w-full flex items-center justify-between text-left px-2 py-2 md:py-1.5 rounded-sm text-[12px] text-gray-500 hover:text-gray-800"
                      >
                        <span>Quản Trị Hộp Quà</span>
                      </button>
                      <button
                        onClick={() => goSellerPage('sellerApprovals')}
                        className={`w-full flex items-center justify-between text-left px-2 py-2 md:py-1.5 rounded-sm text-[12px] ${sellerPage === 'sellerApprovals' ? 'text-[#EE4D2D] font-bold bg-[#FFF4F1]' : 'text-gray-500 hover:text-gray-800'}`}
                      >
                        <span>Duyệt Đăng Ký Shop</span>
                        {sellerApplications.filter((a) => a.status === 'pending').length > 0 && (
                          <span className="bg-[#EE4D2D] text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">{sellerApplications.filter((a) => a.status === 'pending').length}</span>
                        )}
                      </button>
                      <button
                        onClick={() => goSellerPage('adminUsers')}
                        className={`w-full flex items-center justify-between text-left px-2 py-2 md:py-1.5 rounded-sm text-[12px] ${sellerPage === 'adminUsers' ? 'text-[#EE4D2D] font-bold bg-[#FFF4F1]' : 'text-gray-500 hover:text-gray-800'}`}
                      >
                        <span>Quản Lý Người Dùng</span>
                      </button>
                      <button
                        onClick={() => goSellerPage('shopDecor')}
                        className={`w-full flex items-center justify-between text-left px-2 py-1.5 rounded-sm text-[12px] ${sellerPage === 'shopDecor' ? 'text-[#EE4D2D] font-bold bg-[#FFF4F1]' : 'text-gray-500 hover:text-gray-800'}`}
                      >
                        <span>Banner Trang Chủ</span>
                      </button>
                      <button
                        onClick={() => goSellerPage('categories')}
                        className={`w-full flex items-center justify-between text-left px-2 py-1.5 rounded-sm text-[12px] ${sellerPage === 'categories' ? 'text-[#EE4D2D] font-bold bg-[#FFF4F1]' : 'text-gray-500 hover:text-gray-800'}`}
                      >
                        <span>Quản Lý Danh Mục</span>
                      </button>
                    </div>
                  </div>
                )}
              </nav>
            </aside>

            <main className="flex-1 min-w-0 p-3 sm:p-6 space-y-4 overflow-y-auto overflow-x-hidden">
              {/* TỔNG QUAN */}
              {sellerPage === 'overview' && (
                <>
                  {myUser?.role === 'seller' && myShop?.status === 'suspended' && (
                    <div className="bg-rose-50 border border-rose-200 rounded-sm p-4 flex items-center gap-2 text-rose-600">
                      <AlertTriangle size={16} /> Shop của bạn đang <b>bị đình chỉ hoạt động</b> bởi Admin. Sản phẩm đã tạm ẩn khỏi Trang Mua Hàng, bạn không thể thêm sản phẩm mới cho đến khi được mở lại.
                    </div>
                  )}
                  <h2 className="font-bold text-base text-gray-800">Tổng Quan Cửa Hàng</h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      { label: 'Doanh thu (đơn hoàn thành)', value: formatVND(totalRevenue) },
                      { label: 'Đơn hàng đang xử lý', value: pendingOrders },
                      { label: 'Sản phẩm đang bán', value: sellerProducts.length },
                      { label: 'Đánh giá trung bình', value: avgRating.toFixed(1) + ' ★' },
                    ].map((k) => (
                      <div key={k.label} className="bg-white rounded-sm border border-gray-200 p-4">
                        <div className="text-gray-400 text-[11px]">{k.label}</div>
                        <div className="text-base sm:text-lg font-bold text-gray-800 mt-1 break-words">{k.value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white rounded-sm border border-gray-200 p-4">
                    <h3 className="font-bold text-xs text-gray-700 mb-3">DOANH THU 7 NGÀY GẦN ĐÂY (dữ liệu thực từ đơn hàng)</h3>
                    <Suspense fallback={<ChartFallback height={220} />}>
                      <RevenueTrendBarChart data={revenueTrend} color={ORANGE} height={220} />
                    </Suspense>
                  </div>

                  {lowStock.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-sm p-4 space-y-2">
                      <h3 className="font-bold text-xs text-amber-700 flex items-center gap-2"><AlertTriangle size={14} /> Sản phẩm sắp hết hàng</h3>
                      {lowStock.map((p) => (
                        <div key={p.id} className="flex justify-between text-amber-700">
                          <span>{p.name}</span>
                          <span className="font-bold">Còn {p.stock}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* DUYỆT ĐĂNG KÝ SHOP (CHỈ ADMIN) */}
              {sellerPage === 'sellerApprovals' && myUser?.role === 'admin' && (
                <>
                  <h2 className="font-bold text-base text-gray-800">Duyệt Đăng Ký Shop</h2>
                  <div className="bg-white rounded-sm border border-gray-200 divide-y divide-gray-100">
                    {sellerApplications.length === 0 ? (
                      <div className="p-8 text-center text-gray-400">Chưa có yêu cầu đăng ký shop nào</div>
                    ) : (
                      sellerApplications.map((a) => {
                        const shop = a.shopId ? shops.find((s) => s.id === a.shopId) : null;
                        const isSuspended = shop?.status === 'suspended';
                        return (
                          <div key={a.id} className="p-4 flex items-center justify-between gap-3 flex-wrap">
                            <div className="space-y-0.5">
                              <div className="font-bold text-gray-800 flex items-center gap-2 flex-wrap">
                                <Store size={13} className="text-[#EE4D2D]" /> {a.shopName}
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm ${a.status === 'pending' ? 'bg-amber-50 text-amber-600' : a.status === 'approved' ? 'bg-emerald-50 text-emerald-600' : a.status === 'revoked' ? 'bg-rose-50 text-rose-600' : 'bg-gray-100 text-gray-500'}`}>
                                  {a.status === 'pending' ? 'Chờ duyệt' : a.status === 'approved' ? 'Đã duyệt' : a.status === 'revoked' ? 'Đã hủy quyền' : 'Đã từ chối'}
                                </span>
                                {a.status === 'approved' && shop && (
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm ${isSuspended ? 'bg-rose-50 text-rose-600' : 'bg-blue-50 text-blue-600'}`}>
                                    {isSuspended ? 'Đang bị đình chỉ' : 'Đang hoạt động'}
                                  </span>
                                )}
                              </div>
                              <div className="text-gray-500">Tài khoản: {a.username} · SĐT: {a.phone || '—'} · Ngành hàng: {a.category}</div>
                              <div className="text-gray-400">Địa chỉ: {a.address || '—'} · Ngày gửi: {a.createdAt}</div>
                            </div>
                            <div className="flex gap-2 flex-shrink-0 flex-wrap justify-end">
                              {a.status === 'pending' && (
                                <>
                                  <button onClick={() => approveApplication(a.id)} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold text-xs">Duyệt</button>
                                  <button onClick={() => rejectApplication(a.id)} className="border border-gray-300 text-gray-700 px-4 py-2 rounded-sm text-xs">Từ chối</button>
                                </>
                              )}
                              {a.status === 'approved' && shop && !isSuspended && (
                                <>
                                  <button
                                    onClick={() => askConfirm({
                                      title: 'Đình chỉ shop?', danger: false, confirmLabel: 'Đình Chỉ',
                                      message: `Shop "${a.shopName}" sẽ tạm ẩn khỏi Trang Mua Hàng và không thể đăng bán thêm cho đến khi bạn mở lại.`,
                                      onConfirm: () => suspendShop(shop.id, a.shopName),
                                    })}
                                    className="border border-amber-300 text-amber-600 px-3 py-2 rounded-sm text-xs font-medium hover:bg-amber-50"
                                  >
                                    Đình Chỉ Shop
                                  </button>
                                  <button
                                    onClick={() => askConfirm({
                                      title: 'Hủy quyền bán hàng?', danger: true, confirmLabel: 'Hủy Quyền Shop',
                                      message: `Shop "${a.shopName}" sẽ bị xóa khỏi hệ thống, tài khoản chủ shop trở về vai trò người mua thường. Hành động này không thể hoàn tác.`,
                                      onConfirm: () => terminateShop(shop.id, a.shopName, a.id),
                                    })}
                                    className="border border-rose-300 text-rose-600 px-3 py-2 rounded-sm text-xs font-medium hover:bg-rose-50"
                                  >
                                    Hủy Quyền Shop
                                  </button>
                                </>
                              )}
                              {a.status === 'approved' && shop && isSuspended && (
                                <>
                                  <button onClick={() => reactivateShop(shop.id, a.shopName)} className="bg-[#EE4D2D] text-white px-3 py-2 rounded-sm font-bold text-xs">Mở Lại Hoạt Động</button>
                                  <button
                                    onClick={() => askConfirm({
                                      title: 'Hủy quyền bán hàng?', danger: true, confirmLabel: 'Hủy Quyền Shop',
                                      message: `Shop "${a.shopName}" sẽ bị xóa khỏi hệ thống, tài khoản chủ shop trở về vai trò người mua thường. Hành động này không thể hoàn tác.`,
                                      onConfirm: () => terminateShop(shop.id, a.shopName, a.id),
                                    })}
                                    className="border border-rose-300 text-rose-600 px-3 py-2 rounded-sm text-xs font-medium hover:bg-rose-50"
                                  >
                                    Hủy Quyền Shop
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}

              {/* QUẢN LÝ NGƯỜI DÙNG (CHỈ ADMIN) */}
              {sellerPage === 'adminUsers' && myUser?.role === 'admin' && (
                <>
                  <h2 className="font-bold text-base text-gray-800">Quản Lý Người Dùng</h2>
                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-gray-400 border-b border-gray-100">
                          <th className="p-3">Tài khoản</th>
                          <th className="p-3">Họ tên</th>
                          <th className="p-3">SĐT</th>
                          <th className="p-3">Vai trò</th>
                          <th className="p-3">Đổi vai trò</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {allUsers.length === 0 ? (
                          <tr><td colSpan={5} className="p-8 text-center text-gray-400">Chưa có dữ liệu</td></tr>
                        ) : (
                          allUsers.map((u) => (
                            <tr key={u.id}>
                              <td className="p-3 font-medium text-gray-800">{u.username}</td>
                              <td className="p-3">{u.full_name || '—'}</td>
                              <td className="p-3">{u.phone || '—'}</td>
                              <td className="p-3">
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm ${u.role === 'admin' ? 'bg-purple-100 text-purple-600' : u.role === 'seller' ? 'bg-blue-50 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                                  {u.role?.toUpperCase()}
                                </span>
                              </td>
                              <td className="p-3">
                                <select
                                  value={u.role}
                                  disabled={u.id === currentUser?.id}
                                  onChange={(e) => changeUserRole(u.id, e.target.value)}
                                  className="border border-gray-300 rounded-sm px-2 py-1 text-[11px] disabled:bg-gray-100 disabled:text-gray-400"
                                >
                                  <option value="buyer">buyer</option>
                                  <option value="seller">seller</option>
                                  <option value="admin">admin</option>
                                </select>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* QUẢN LÝ DANH MỤC */}
              {sellerPage === 'categories' && myUser?.role === 'admin' && (
                <>
                  <div className="flex justify-between items-center">
                    <div>
                      <h2 className="font-bold text-base text-gray-800">Quản Lý Danh Mục</h2>
                      <p className="text-gray-500 text-[11px] mt-0.5">Danh mục hiển thị trên Trang Mua Hàng và trong form thêm sản phẩm.</p>
                    </div>
                    <button onClick={openAddCategory} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold text-xs flex items-center gap-1"><Plus size={14} /> Thêm Danh Mục</button>
                  </div>
                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr>
                          <th className="p-3">Thứ tự</th>
                          <th className="p-3">Danh mục</th>
                          <th className="p-3">Đường dẫn (slug)</th>
                          <th className="p-3">Danh mục cha</th>
                          <th className="p-3">Sản phẩm</th>
                          <th className="p-3">Trạng thái</th>
                          <th className="p-3">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs">
                        {[...categories].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => {
                          const productCount = products.filter((p) => p.categoryId === c.id).length;
                          const parentName = categories.find((p) => p.id === c.parentId)?.name;
                          return (
                            <tr key={c.id}>
                              <td className="p-3">
                                <div className="flex flex-col gap-0.5">
                                  <button onClick={() => moveCategory(c, 'up')} className="text-gray-400 hover:text-[#EE4D2D]" title="Đưa lên"><ChevronDown size={13} className="rotate-180" /></button>
                                  <button onClick={() => moveCategory(c, 'down')} className="text-gray-400 hover:text-[#EE4D2D]" title="Đưa xuống"><ChevronDown size={13} /></button>
                                </div>
                              </td>
                              <td className="p-3 font-medium text-gray-800">{c.name}</td>
                              <td className="p-3 text-gray-400">{c.slug}</td>
                              <td className="p-3 text-gray-500">{parentName || '—'}</td>
                              <td className="p-3">{productCount}</td>
                              <td className="p-3">
                                <button
                                  onClick={() => toggleCategoryActive(c)}
                                  className={`text-[9px] font-bold px-2 py-1 rounded-sm ${c.isActive ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-gray-500'}`}
                                >
                                  {c.isActive ? 'Đang hiện' : 'Đang ẩn'}
                                </button>
                              </td>
                              <td className="p-3 flex gap-2">
                                <button onClick={() => openEditCategory(c)} className="text-blue-600"><Pencil size={14} /></button>
                                <button onClick={() => deleteCategory(c)} className="text-rose-500"><Trash2 size={14} /></button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {categories.length === 0 && <div className="p-6 text-center text-gray-400">Chưa có danh mục nào</div>}
                  </div>
                </>
              )}

              {/* TẤT CẢ SẢN PHẨM */}
              {sellerPage === 'products' && (
                <>
                  <div className="flex justify-between items-center">
                    <h2 className="font-bold text-base text-gray-800">Quản Lý Sản Phẩm</h2>
                    <div className="flex items-center gap-2">
                      <button onClick={() => goSellerPage('bulkImport')} className="bg-white border border-[#EE4D2D] text-[#EE4D2D] px-4 py-2 rounded-sm font-bold text-xs flex items-center gap-1"><Package size={14} /> Thêm Hàng Loạt</button>
                      <button onClick={openAddProduct} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold text-xs flex items-center gap-1"><Plus size={14} /> Thêm Sản Phẩm</button>
                    </div>
                  </div>
                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr>
                          <th className="p-3">Sản phẩm</th>
                          {myUser?.role === 'admin' && <th className="p-3">Shop</th>}
                          <th className="p-3">Danh mục</th><th className="p-3">Giá</th>
                          <th className="p-3">Kho</th><th className="p-3">Đã bán</th><th className="p-3">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {sellerProducts.map((p) => (
                          <tr key={p.id}>
                            <td className="p-3 flex items-center gap-2"><img src={directProductImage(p.image, 320)} loading="lazy" decoding="async" className="w-10 h-10 object-cover rounded-sm" /><span className="line-clamp-1 max-w-[220px]">{p.name}</span></td>
                            {myUser?.role === 'admin' && <td className="p-3 text-gray-500">{p.shopName}</td>}
                            <td className="p-3">{p.categoryName || categories.find((c) => c.id === p.categoryId)?.name || p.category || '—'}</td>
                            <td className="p-3 text-[#EE4D2D] font-bold">{formatVND(p.price)}</td>
                            <td className="p-3"><span className={p.stock <= 5 ? 'text-rose-500 font-bold' : ''}>{p.stock}</span></td>
                            <td className="p-3">{formatSold(p.sold)}</td>
                            <td className="p-3 flex gap-2">
                              <button onClick={() => openEditProduct(p)} className="text-blue-600"><Pencil size={14} /></button>
                              <button onClick={() => deleteProduct(p.id)} className="text-rose-500"><Trash2 size={14} /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {sellerProducts.length === 0 && <div className="p-6 text-center text-gray-400">Chưa có sản phẩm nào</div>}
                  </div>
                </>
              )}

              {/* THÊM / SỬA SẢN PHẨM */}
              {sellerPage === 'addProduct' && editingProduct && (
                <div className="max-w-3xl space-y-3">
                  <button onClick={() => { setEditingProduct(null); goSellerPage('products'); }} className="flex items-center gap-1 text-gray-500 hover:text-[#EE4D2D] text-[11px]">
                    <ChevronLeft size={14} /> Quay lại
                  </button>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-bold text-lg text-gray-800">{editingProduct.id ? 'Sửa Sản Phẩm' : 'Thêm Sản Phẩm Mới'}</h2>
                      <p className="text-gray-500 text-[11px] mt-0.5">Nhập thông tin sản phẩm để hiển thị trên cửa hàng của bạn.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAIAssistant(true)}
                      className="flex-shrink-0 flex items-center gap-1.5 bg-gradient-to-r from-[#EE4D2D] to-[#f97316] text-white px-3.5 py-2 rounded-sm font-bold text-[11px] whitespace-nowrap"
                    >
                      <Sparkles size={14} /> Thêm sản phẩm bằng AI
                    </button>
                  </div>

                  <div className="bg-white rounded-sm border border-gray-200 p-5 space-y-4">
                    <h3 className="font-bold text-sm text-gray-800">Thông tin cơ bản sản phẩm</h3>

                    <div>
                                                      <Suspense fallback={null}>
                  <TableProductEntry
                    currentCategoryId={editingProduct.categoryId || ''}
                    currentImages={editingProduct.images || []}
                    currentName={editingProduct.name || ''}
                    onApply={applyAIDraft}
                  />
                </Suspense>
<Suspense fallback={null}>
                  <QuickProductEntry
                    currentCategoryId={editingProduct.categoryId || ''}
                    currentImages={editingProduct.images || []}
                    onApply={applyAIDraft}
                  />
                </Suspense>
<label className="block text-gray-600 text-[11px] mb-1.5">
                        Hình ảnh sản phẩm <span className="text-[#EE4D2D]">*</span>
                        <span className="text-gray-400 font-normal"> ({(editingProduct.images || []).length}/{MAX_PRODUCT_IMAGES} ảnh — ảnh đầu tiên là ảnh đại diện)</span>
                      </label>
                      <div className="flex flex-wrap gap-3">
                        {(editingProduct.images || []).map((img, idx) => (
                          <div key={idx} className="relative w-24 h-24 flex-shrink-0 border-2 border-gray-200 rounded-sm overflow-hidden group">
                            <img src={img} alt={`Ảnh ${idx + 1}`} className="w-full h-full object-cover" />
                            {idx === 0 && (
                              <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[8px] text-center py-0.5">Ảnh đại diện</span>
                            )}
                            <button
                              type="button"
                              onClick={() => removeProductImage(idx)}
                              title="Xoá ảnh này"
                              className="absolute top-0.5 right-0.5 bg-black/60 text-white rounded-full p-0.5"
                            >
                              <X size={10} />
                            </button>
                            <div className="absolute top-0.5 left-0.5 flex gap-0.5">
                              {idx > 0 && (
                                <button type="button" onClick={() => moveProductImage(idx, -1)} title="Đưa lên trước" className="bg-black/60 text-white rounded-full p-0.5">
                                  <ChevronLeft size={10} />
                                </button>
                              )}
                              {idx < (editingProduct.images || []).length - 1 && (
                                <button type="button" onClick={() => moveProductImage(idx, 1)} title="Đưa xuống sau" className="bg-black/60 text-white rounded-full p-0.5">
                                  <ChevronRight size={10} />
                                </button>
                              )}
                            </div>
                            {idx !== 0 && (
                              <button
                                type="button"
                                onClick={() => setProductCoverImage(idx)}
                                className="absolute bottom-0.5 right-0.5 bg-[#EE4D2D] text-white text-[8px] rounded-sm px-1 py-0.5 leading-tight"
                              >
                                Đặt đại diện
                              </button>
                            )}
                          </div>
                        ))}
                        {(editingProduct.images || []).length < MAX_PRODUCT_IMAGES && (
                          <div
                            onClick={() => fileInputRef.current?.click()}
                            className="relative w-24 h-24 flex-shrink-0 border-2 border-dashed border-gray-300 rounded-sm flex flex-col items-center justify-center gap-1 text-gray-400 cursor-pointer hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                          >
                            <ImagePlus size={20} />
                            <span className="text-[9px] text-center leading-tight">Tải ảnh lên</span>
                          </div>
                        )}
                      </div>
                      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg" multiple onChange={handleImageFiles} className="hidden" />
                      <div className="mt-2 flex gap-2">
                        <input
                          placeholder="Hoặc dán Link URL ảnh rồi nhấn Thêm..."
                          value={imageUrlDraft}
                          onChange={(e) => setImageUrlDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addImageByUrl(); } }}
                          className="flex-1 border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]"
                        />
                        <button
                          type="button"
                          onClick={addImageByUrl}
                          className="border border-gray-200 rounded-sm px-3 py-2 text-[11px] text-gray-600 hover:border-[#EE4D2D] hover:text-[#EE4D2D] flex-shrink-0"
                        >
                          Thêm
                        </button>
                      </div>
                      <p className="text-gray-400 text-[10px] mt-1">Hỗ trợ JPG, PNG, chọn nhiều ảnh cùng lúc. Tối đa 2MB/ảnh, tối đa {MAX_PRODUCT_IMAGES} ảnh/sản phẩm.</p>
                    </div>

                    <div>
                      <label className="block text-gray-600 text-[11px] mb-1.5">Tên sản phẩm <span className="text-[#EE4D2D]">*</span></label>
                      <input
                        placeholder="Nhập tên sản phẩm (ví dụ: Áo Sơ Mi Nam)"
                        value={editingProduct.name}
                        onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                        className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]"
                      />
                    </div>

                    <div className="border border-orange-200 bg-orange-50 rounded-lg p-3 mb-3">
                      <div className="flex items-start justify-between gap-3 mb-2">
                        <div>
                          <div className="font-bold text-sm text-gray-800">Đăng chung nhiều mã trong 1 sản phẩm</div>
                          <div className="text-[11px] text-gray-600 mt-0.5">Dán nguyên bảng Excel 3 cột Mã máy | Vỏ | Xương. Ô trống sẽ không tạo lựa chọn. Nếu ô giá có chữ full (ví dụ 135K full), hệ thống tự tạo Loại = Full thay vì Vỏ/Xương.</div>
                        </div>
                        <button type="button" onClick={() => {
                          const el=document.getElementById('kimshop-multi-code-variant-text') as HTMLTextAreaElement | null;
                          if(el) el.value='OP A3S (16G-32G)\t50K\t35K\nOP A5S zin\t95K\t35K\nOP A12 zin\t55K\t45K zin\nOP A15/A15S\t80K\t35K\nOP A16K\t75K\t35K\nOP A16\t75K\t40K\nOP A17\t\t40K';
                        }} className="text-[11px] px-2 py-1 rounded border border-orange-300 bg-white hover:bg-orange-100">Điền mẫu</button>
                      </div>
                      <textarea id="kimshop-multi-code-variant-text" rows={7} placeholder={'OP A3S (16G-32G)\t50K\t35K\nOP A5S zin\t95K\t35K\nOP A17\t\t40K'} className="w-full border border-orange-200 rounded-md px-3 py-2 text-xs font-mono outline-none focus:border-[#EE4D2D] bg-white" />
                      <div className="flex items-center justify-between gap-2 mt-2">
                        <div className="text-[11px] text-gray-500">Sau khi tạo, kiểm tra/chỉnh Giá, Kho và thêm Màu ở bảng ngay bên dưới trước khi bấm Lưu sản phẩm.</div>
                        <button type="button" onClick={() => {
                          const el=document.getElementById('kimshop-multi-code-variant-text') as HTMLTextAreaElement | null;
                          const raw=String(el?.value||'').trim();
                          if(!raw){ showToast('Hãy dán danh sách mã máy trước'); return; }
                          const money=(value:any)=>{
                            const text=String(value||'').trim();
                            if(!text) return '';
                            const compact=text.replace(/\s+/g,'').replace(/,/g,'.');
                            const numMatch=compact.match(/(\d+(?:\.\d+)?)/);
                            if(!numMatch) return '';
                            let n=Number(numMatch[1]);
                            if(!Number.isFinite(n)) return '';
                            if(/k/i.test(compact)) n*=1000;
                            return String(Math.round(n));
                          };
                          const parsed:any[]=[];
                          raw.split(/\r?\n/).filter(x=>String(x).trim()).forEach((line,idx)=>{
                            const tabbed=line.includes('\t');
                            const parts=tabbed
                              ? line.split('\t').map(x=>x.trim())
                              : line.split(/\s*\|\s*|\s*;\s*/).map(x=>x.trim());
                            if(parts.length>=3 && parts.length<5){
                              const code=String(parts[0]||'').trim();
                              const shellRaw=String(parts[1]||'').trim();
                              const frameRaw=String(parts[2]||'').trim();
                              const cells=[
                                {raw:shellRaw,regularType:'Vỏ',order:idx*3},
                                {raw:frameRaw,regularType:'Xương',order:idx*3+1},
                              ];
                              let fullAdded=false;
                              cells.forEach((cell:any)=>{
                                const price=money(cell.raw);
                                if(!code || !price) return;
                                const isFull=/\bfull\b/i.test(cell.raw);
                                if(isFull && fullAdded) return;
                                if(isFull) fullAdded=true;
                                parsed.push({code,type:isFull?'Full':cell.regularType,color:'',price,stock:'1',idx:cell.order});
                              });
                              return;
                            }
                            const code=String(parts[0]||'').trim();
                            const type=String(parts[1]||'').trim();
                            const color=String(parts[2]||'').trim();
                            const price=money(parts[3]);
                            const stock=String(parts[4]||'1').replace(/[^0-9]/g,'') || '1';
                            if(code && type && price) parsed.push({code,type,color,price,stock,idx});
                          });
                          const rows=parsed;
                          if(!rows.length){ showToast('Không đọc được dữ liệu. Dán Excel: Mã | Vỏ | Xương'); return; }
                          const uniq=(arr:string[])=>Array.from(new Set(arr.filter(Boolean)));
                          const colorValues=uniq(rows.map(r=>r.color));
                          const groups:any[]=[
                            {id:'multi_code_model',name:'Mã máy',values:uniq(rows.map(r=>r.code))},
                            {id:'multi_code_type',name:'Loại',values:uniq(rows.map(r=>r.type))},
                          ];
                          if(colorValues.length) groups.push({id:'multi_code_color',name:'Màu',values:colorValues});
                          const combos=rows.map((r:any,i:number)=>({
                            id:'multi_'+Date.now()+'_'+i,
                            attributes:{'Mã máy':r.code,'Loại':r.type,...(r.color?{'Màu':r.color}:{})},
                            price:r.price,
                            originalPrice:'',
                            stock:r.stock,
                            sku:(r.code+'-'+r.type+(r.color?'-'+r.color:'')).replace(/\s+/g,'-').toUpperCase(),
                            isActive:true,
                          }));
                          setEditingProduct((prev:any)=>({ ...prev, variantGroups:groups, variantCombos:combos }));
                          showToast('Đã tạo '+combos.length+' lựa chọn Vỏ/Xương/Full. Hãy kiểm tra Giá/Kho và thêm Màu nếu cần.');
                        }} className="px-3 py-2 rounded-md bg-[#EE4D2D] text-white text-xs font-bold hover:bg-[#d84327]">Tạo phân loại từ bảng</button>
                      </div>

                      {(editingProduct.variantCombos || []).some((c:any)=>String(c?.id||'').startsWith('multi_')) && (
                        <div className="mt-3 border-t border-orange-200 pt-3">
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <div>
                              <div className="font-bold text-xs text-gray-800">Kiểm tra và chỉnh trước khi lưu</div>
                              <div className="text-[11px] text-gray-500">Mỗi dòng là đúng 1 tổ hợp Mã + Loại + Màu + Giá + Kho. Dòng không có màu sẽ để trống Màu.</div>
                            </div>
                            <div className="text-[11px] font-semibold text-orange-700">{(editingProduct.variantCombos || []).filter((c:any)=>String(c?.id||'').startsWith('multi_')).length} lựa chọn</div>
                          </div>
                          <div className="overflow-x-auto bg-white border border-orange-100 rounded-md">
                            <table className="w-full min-w-[760px] text-[11px]">
                              <thead className="bg-orange-50 text-gray-600">
                                <tr>
                                  <th className="text-left px-2 py-2">Mã máy</th>
                                  <th className="text-left px-2 py-2">Loại</th>
                                  <th className="text-left px-2 py-2">Màu</th>
                                  <th className="text-left px-2 py-2">Giá</th>
                                  <th className="text-left px-2 py-2">Kho</th>
                                  <th className="text-left px-2 py-2">Thao tác</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(editingProduct.variantCombos || []).filter((c:any)=>String(c?.id||'').startsWith('multi_')).map((combo:any)=>{
                                  const attrs=combo.attributes || {};
                                  const sync=(nextCombos:any[])=>{
                                    const uniq=(arr:string[])=>Array.from(new Set(arr.filter(Boolean)));
                                    const modelValues=uniq(nextCombos.map((x:any)=>String(x?.attributes?.['Mã máy']||'').trim()));
                                    const typeValues=uniq(nextCombos.map((x:any)=>String(x?.attributes?.['Loại']||'').trim()));
                                    const colorValues=uniq(nextCombos.map((x:any)=>String(x?.attributes?.['Màu']||'').trim()));
                                    const nextGroups:any[]=[
                                      {id:'multi_code_model',name:'Mã máy',values:modelValues},
                                      {id:'multi_code_type',name:'Loại',values:typeValues},
                                    ];
                                    if(colorValues.length) nextGroups.push({id:'multi_code_color',name:'Màu',values:colorValues});
                                    setEditingProduct((prev:any)=>({ ...prev, variantGroups:nextGroups, variantCombos:nextCombos }));
                                  };
                                  return <tr key={combo.id} className="border-t border-orange-50 align-top">
                                    <td className="px-2 py-2 font-semibold text-gray-800">{attrs['Mã máy']}</td>
                                    <td className="px-2 py-2">{attrs['Loại']}</td>
                                    <td className="px-2 py-2">
                                      <input value={attrs['Màu'] || ''} placeholder="Không có màu" onChange={(e)=>{
                                        const value=e.target.value;
                                        const next=(editingProduct.variantCombos || []).map((x:any)=>x.id===combo.id ? { ...x, attributes:{...(x.attributes||{}), ...(value?{'Màu':value}:{'Màu':''})}, sku:(String(x.attributes?.['Mã máy']||'')+'-'+String(x.attributes?.['Loại']||'')+(value?'-'+value:'')).replace(/\s+/g,'-').toUpperCase() } : x);
                                        sync(next);
                                      }} className="w-28 border border-gray-200 rounded px-2 py-1.5 outline-none focus:border-[#EE4D2D]" />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input type="number" min="0" value={combo.price ?? ''} onChange={(e)=>{
                                        const next=(editingProduct.variantCombos || []).map((x:any)=>x.id===combo.id ? {...x,price:e.target.value}:x); sync(next);
                                      }} className="w-24 border border-gray-200 rounded px-2 py-1.5 outline-none focus:border-[#EE4D2D]" />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input type="number" min="0" value={combo.stock ?? ''} onChange={(e)=>{
                                        const next=(editingProduct.variantCombos || []).map((x:any)=>x.id===combo.id ? {...x,stock:e.target.value}:x); sync(next);
                                      }} className="w-20 border border-gray-200 rounded px-2 py-1.5 outline-none focus:border-[#EE4D2D]" />
                                    </td>
                                    <td className="px-2 py-2 whitespace-nowrap">
                                      <button type="button" onClick={()=>{
                                        const baseColor=String(attrs['Màu']||'').trim();
                                        const clone={...combo,id:'multi_'+Date.now()+'_'+Math.random().toString(36).slice(2,7),attributes:{...attrs,'Màu':baseColor ? baseColor+' 2' : 'Màu mới'},sku:(String(attrs['Mã máy']||'')+'-'+String(attrs['Loại']||'')+'-'+(baseColor ? baseColor+'-2' : 'MAU-MOI')).replace(/\s+/g,'-').toUpperCase()};
                                        sync([...(editingProduct.variantCombos || []),clone]);
                                      }} className="px-2 py-1.5 rounded border border-orange-200 text-orange-700 hover:bg-orange-50 mr-1">+ Màu</button>
                                      <button type="button" onClick={()=>{
                                        const next=(editingProduct.variantCombos || []).filter((x:any)=>x.id!==combo.id); sync(next);
                                      }} className="px-2 py-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50">Xóa</button>
                                    </td>
                                  </tr>;
                                })}
                              </tbody>
                            </table>
                          </div>
                          <div className="text-[11px] text-gray-500 mt-2">Ví dụ cần OP A5 PRO / Vỏ có 4 màu: bấm “+ Màu” 3 lần ở dòng đó rồi sửa tên màu, giá và kho từng dòng.</div>
                        </div>
                      )}
                    </div>
                    {(editingProduct.variantGroups || []).filter((g:any) => g.name?.trim() && (g.values || []).length).length === 0 && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-gray-600 text-[11px] mb-1.5">Giá bán (VNĐ) <span className="text-[#EE4D2D]">*</span></label>
                        <input type="number" placeholder="0" value={editingProduct.price} onChange={(e) => setEditingProduct({ ...editingProduct, price: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                      </div>
                      <div>
                        <label className="block text-gray-600 text-[11px] mb-1.5">Kho hàng <span className="text-[#EE4D2D]">*</span></label>
                        <input type="number" placeholder="1" value={editingProduct.stock} onChange={(e) => setEditingProduct({ ...editingProduct, stock: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                      </div>
                    </div>
                    )}

                    <div>
                      <label className="block text-gray-600 text-[11px] mb-1.5">Ngành hàng</label>
                      <select
                        value={editingProduct.categoryId || ''}
                        onChange={(e) => {
                          const cat = categories.find((c) => c.id === e.target.value);
                          setEditingProduct({ ...editingProduct, categoryId: e.target.value, category: cat?.name || '' });
                        }}
                        className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none"
                      >
                        <option value="">— Chọn danh mục —</option>
                        {categories.filter((c) => c.isActive || c.id === editingProduct.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      {categories.length === 0 && <p className="text-gray-400 text-[10px] mt-1">Chưa có danh mục nào — vào Kênh Người Bán &gt; Quản Lý Danh Mục (Admin) để thêm.</p>}
                    </div>

                    <button onClick={() => setShowAdvancedFields((s) => !s)} className="flex items-center gap-1 text-blue-600 text-[11px] font-medium">
                      <ChevronDown size={13} className={`transition-transform ${showAdvancedFields ? 'rotate-180' : ''}`} />
                      {showAdvancedFields ? 'Ẩn thông tin nâng cao' : 'Thêm thông tin nâng cao (giá gốc, phân loại, mô tả)'}
                    </button>

                    {showAdvancedFields && (
                      <div className="space-y-3 border-t border-dashed pt-3">
                        <div>
                          <label className="block text-gray-600 text-[11px] mb-1.5">Giá gốc (VNĐ)</label>
                          <input type="number" placeholder="Để trống nếu không giảm giá" value={editingProduct.originalPrice} onChange={(e) => setEditingProduct({ ...editingProduct, originalPrice: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="block text-gray-600 text-[11px]">Biến thể / Phân loại sản phẩm</label>
                            <button type="button" onClick={addVariantGroup} className="text-blue-600 text-[11px] font-medium flex items-center gap-1">
                              <Plus size={12} /> Thêm nhóm phân loại
                            </button>
                          </div>
                          {(editingProduct.variantGroups || []).length === 0 && (
                            <p className="text-gray-400 text-[10px] mb-1.5">Chưa có nhóm phân loại — sản phẩm sẽ dùng chung 1 giá/kho như hiện tại. Bấm "Thêm nhóm phân loại" để tạo VD: Màu sắc, Loại...</p>
                          )}
                          <div className="space-y-2">
                            {(editingProduct.variantGroups || []).map((g) => (
                              <div key={g.id} className="border border-gray-200 rounded-sm p-2.5 space-y-1.5">
                                <div className="flex items-center gap-2">
                                  <input
                                    placeholder="Tên nhóm (VD: Màu sắc)"
                                    value={g.name}
                                    onChange={(e) => updateVariantGroupName(g.id, e.target.value)}
                                    className="flex-1 border border-gray-200 rounded-sm px-2.5 py-1.5 text-[11px] outline-none focus:border-[#EE4D2D]"
                                  />
                                  <button type="button" onClick={() => removeVariantGroup(g.id)} className="text-red-500 hover:text-red-600 flex-shrink-0"><Trash2 size={13} /></button>
                                </div>
                                {g.values.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {g.values.map((v) => (
                                      <span key={v} className="inline-flex items-center gap-1 bg-gray-100 rounded-sm px-2 py-1 text-[10px] text-gray-700">
                                        {v}
                                        <button type="button" onClick={() => removeVariantGroupValue(g.id, v)} className="text-gray-400 hover:text-red-500"><X size={10} /></button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <div className="flex gap-1.5">
                                  <input
                                    placeholder="Nhập giá trị rồi Enter (VD: Xanh)"
                                    value={variantValueDraft[g.id] || ''}
                                    onChange={(e) => setVariantValueDraft((prev) => ({ ...prev, [g.id]: e.target.value }))}
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addVariantGroupValue(g.id, variantValueDraft[g.id]); setVariantValueDraft((prev) => ({ ...prev, [g.id]: '' })); } }}
                                    className="flex-1 border border-gray-200 rounded-sm px-2.5 py-1.5 text-[11px] outline-none focus:border-[#EE4D2D]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => { addVariantGroupValue(g.id, variantValueDraft[g.id]); setVariantValueDraft((prev) => ({ ...prev, [g.id]: '' })); }}
                                    className="border border-gray-200 rounded-sm px-2.5 text-[11px] text-gray-600 hover:border-[#EE4D2D] hover:text-[#EE4D2D] flex-shrink-0"
                                  >
                                    Thêm
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          {(editingProduct.variantCombos || []).length > 0 && (
                            <div className="mt-3 border-t border-dashed pt-3 space-y-2">
                              <div className="text-gray-600 text-[11px] font-medium">Tổ hợp ({editingProduct.variantCombos.length}) — chỉnh giá/kho từng dòng</div>
                              <div className="flex flex-wrap items-end gap-1.5 bg-[#FAFAFA] border border-gray-200 rounded-sm p-2">
                                <div className="flex-1 min-w-[70px]">
                                  <label className="block text-gray-500 text-[9px] mb-0.5">Giá (áp dụng tất cả)</label>
                                  <input type="number" placeholder="—" value={bulkComboForm.price} onChange={(e) => setBulkComboForm((f) => ({ ...f, price: e.target.value }))} className="w-full border border-gray-200 rounded-sm px-2 py-1 text-[11px] outline-none" />
                                </div>
                                <div className="flex-1 min-w-[70px]">
                                  <label className="block text-gray-500 text-[9px] mb-0.5">Giá gốc (áp dụng tất cả)</label>
                                  <input type="number" placeholder="—" value={bulkComboForm.originalPrice} onChange={(e) => setBulkComboForm((f) => ({ ...f, originalPrice: e.target.value }))} className="w-full border border-gray-200 rounded-sm px-2 py-1 text-[11px] outline-none" />
                                </div>
                                <div className="flex-1 min-w-[70px]">
                                  <label className="block text-gray-500 text-[9px] mb-0.5">Kho (áp dụng tất cả)</label>
                                  <input type="number" placeholder="—" value={bulkComboForm.stock} onChange={(e) => setBulkComboForm((f) => ({ ...f, stock: e.target.value }))} className="w-full border border-gray-200 rounded-sm px-2 py-1 text-[11px] outline-none" />
                                </div>
                                <button type="button" onClick={applyBulkComboValues} className="bg-gray-700 text-white text-[10px] px-2.5 py-1.5 rounded-sm flex-shrink-0">Áp dụng cho tất cả</button>
                              </div>
                              <div className="overflow-x-auto">
                                <table className="w-full text-[10.5px] border-collapse">
                                  <thead>
                                    <tr className="text-left text-gray-500 border-b border-gray-200">
                                      <th className="py-1 pr-2">Tổ hợp</th>
                                      <th className="py-1 pr-2">Giá</th>
                                      <th className="py-1 pr-2">Giá gốc</th>
                                      <th className="py-1 pr-2">Kho</th>
                                      <th className="py-1 pr-2">SKU</th>
                                      <th className="py-1 pr-2">Ảnh</th>
                                      <th className="py-1 pr-2">Bật</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {editingProduct.variantCombos.map((c) => {
                                      const label = comboAttrLabel(c.attributes, (editingProduct.variantGroups || []).filter((g) => g.name.trim() && g.values.length).map((g) => g.name.trim())) || '—';
                                      return (
                                        <tr key={c.key} className="border-b border-gray-100">
                                          <td className="py-1 pr-2 font-medium text-gray-700 whitespace-nowrap">{label}</td>
                                          <td className="py-1 pr-2"><input type="number" placeholder="Giá SP" value={c.price} onChange={(e) => updateComboField(c.key, 'price', e.target.value)} className="w-20 border border-gray-200 rounded-sm px-1.5 py-1 outline-none" /></td>
                                          <td className="py-1 pr-2"><input type="number" placeholder="—" value={c.originalPrice} onChange={(e) => updateComboField(c.key, 'originalPrice', e.target.value)} className="w-20 border border-gray-200 rounded-sm px-1.5 py-1 outline-none" /></td>
                                          <td className="py-1 pr-2"><input type="number" placeholder="0" value={c.stock} onChange={(e) => updateComboField(c.key, 'stock', e.target.value)} className="w-16 border border-gray-200 rounded-sm px-1.5 py-1 outline-none" /></td>
                                          <td className="py-1 pr-2"><input value={c.sku} onChange={(e) => updateComboField(c.key, 'sku', e.target.value)} placeholder="Tuỳ chọn" className="w-24 border border-gray-200 rounded-sm px-1.5 py-1 outline-none" /></td>
                                          <td className="py-1 pr-2">
                                            <select value={c.image} onChange={(e) => updateComboField(c.key, 'image', e.target.value)} className="w-28 border border-gray-200 rounded-sm px-1 py-1 outline-none">
                                              <option value="">— Ảnh chung —</option>
                                              {(editingProduct.images || []).map((img, i) => (<option key={i} value={img}>Ảnh {i + 1}</option>))}
                                            </select>
                                          </td>
                                          <td className="py-1 pr-2 text-center"><input type="checkbox" checked={c.isActive !== false} onChange={(e) => updateComboField(c.key, 'isActive', e.target.checked)} /></td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                              <p className="text-gray-400 text-[10px]">Bỏ trống Giá/Kho của 1 dòng để dùng giá bán ở trên / kho = 0. Bỏ chọn "Bật" để tạm ẩn đúng tổ hợp đó khỏi trang chi tiết.</p>
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block text-gray-600 text-[11px] mb-1.5">Mô tả sản phẩm</label>
                          <textarea placeholder="Mô tả chi tiết về sản phẩm..." value={editingProduct.description} onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" rows={3} />
                        </div>
                      </div>
                    )}

                    <button onClick={saveProduct} disabled={savingProduct} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                      {savingProduct ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                      {savingProduct ? 'Đang lưu...' : 'Lưu & Hiển Thị'}
                    </button>
                  </div>

                  {showAIAssistant && (
                    <Suspense fallback={null}>
                      <AIProductAssistantPanel
                        open={showAIAssistant}
                        onClose={() => setShowAIAssistant(false)}
                        categories={categories}
                        initialImages={editingProduct.images || []}
                        currentName={editingProduct.name || ''}
                        currentPrice={editingProduct.price != null ? String(editingProduct.price) : ''}
                        currentOriginalPrice={editingProduct.originalPrice != null ? String(editingProduct.originalPrice) : ''}
                        currentCategoryId={editingProduct.categoryId || ''}
                        currentVariantGroups={editingProduct.variantGroups || []}
                        currentVariantCombos={editingProduct.variantCombos || []}
                        onApply={applyAIDraft}
                      />
                    </Suspense>
                  )}
                </div>
              )}

              {/* THÊM SẢN PHẨM HÀNG LOẠT */}
              {sellerPage === 'bulkImport' && (
                <Suspense fallback={<div className="p-10 text-center text-gray-400 text-xs">Đang tải...</div>}>
                  <BulkImportPanel
                    shopId={myShop ? myShop.id : DEFAULT_SHOP_ID}
                    sellerId={currentUser?.id || null}
                    onImported={async () => {
                      catalogGenRef.current++; adminGenRef.current++; sellerCatalogCacheRef.current=null;
                      const d = currentUser?.role==='admin' ? await loadCatalogOnly() : await loadSellerCatalogOnly(currentUser!.id);
                      setProducts(d.products); setShops(d.shops); setCategories(d.categories);
                    }}
                  />
                </Suspense>
              )}

              {/* VOUCHER MUA NHIỀU THEO TỪNG MÃ */}
              {sellerPage === 'variantQtyVouchers' && (
                <Suspense fallback={<div className="p-10 text-center text-gray-400 text-xs">Đang tải...</div>}>
                  <VariantQtyVoucherPanel
                    shopId={myShop ? myShop.id : DEFAULT_SHOP_ID}
                    sellerId={currentUser?.id || null}
                  />
                </Suspense>
              )}

              {/* QUẢN LÝ ĐƠN HÀNG */}
              {sellerPage === 'orders' && (
                <div className="bg-white rounded-sm border border-gray-200">
                  <div className="flex border-b border-gray-200 text-xs overflow-x-auto">
                    {SELLER_ORDER_TABS.map((t) => (
                      <button
                        key={t.key}
                        onClick={() => setSellerOrderTab(t.key)}
                        className={`py-3.5 px-4 text-center font-medium whitespace-nowrap border-b-2 ${sellerOrderTab === t.key ? 'border-[#EE4D2D] text-[#EE4D2D]' : 'border-transparent text-gray-700 hover:text-[#EE4D2D]'}`}
                      >
                        {t.label} ({sellerOrderCounts[t.key]})
                      </button>
                    ))}
                  </div>

                  <div className="p-3 bg-[#FAFAFA] border-b border-gray-200 flex gap-2">
                    <select value={sellerOrderSearchField} onChange={(e) => setSellerOrderSearchField(e.target.value)} className="border border-gray-200 rounded-sm bg-white text-[11px] px-2 outline-none">
                      <option value="id">Mã đơn hàng</option>
                      <option value="customer">Tên khách hàng</option>
                      <option value="product">Tên sản phẩm</option>
                    </select>
                    <input
                      value={sellerOrderSearch}
                      onChange={(e) => setSellerOrderSearch(e.target.value)}
                      placeholder="Nhập thông tin tìm kiếm"
                      className="flex-1 border border-gray-200 rounded-sm px-3 py-2 text-xs bg-white outline-none focus:border-gray-400"
                    />
                    <button className="bg-[#EE4D2D] text-white px-5 rounded-sm font-bold text-xs">Tìm kiếm</button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr>
                          <th className="p-3">Sản phẩm</th>
                          {myUser?.role === 'admin' && <th className="p-3">Shop</th>}
                          <th className="p-3">Tổng số tiền</th>
                          <th className="p-3">Trạng thái</th>
                          <th className="p-3">Ngày đặt</th>
                          <th className="p-3">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {filteredSellerOrders.map((o) => (
                          <tr key={o.id} onClick={() => openOrderDetail(o.id, 'orders')} className="cursor-pointer hover:bg-[#FFF9F7] transition-colors">
                            <td className="p-3">
                              <div className="font-bold text-blue-600 hover:underline">{o.id}</div>
                              <div className="text-gray-500">{o.customerName}</div>{o.returnReason && o.orderStatus !== 'Trả hàng/Hoàn tiền' && <div className="text-amber-700 text-[10px] font-bold">Yêu cầu trả hàng</div>}
                              <div className="text-gray-400 text-[10px]">{o.items.length} sản phẩm</div>
                            </td>
                            {myUser?.role === 'admin' && <td className="p-3 text-gray-500">{o.shopName}</td>}
                            <td className="p-3 text-[#EE4D2D] font-bold">{formatVND(o.totalAmount)}</td>
                            <td className="p-3">
                              <span className={`inline-block font-bold text-[11px] px-2 py-0.5 rounded-sm ${STATUS_STYLES[o.orderStatus]}`}>{o.orderStatus}</span>
                            </td>
                            <td className="p-3 text-gray-500">{o.createdAt}</td>
                            <td className="p-3" onClick={(e) => e.stopPropagation()}>
                              <select value={o.orderStatus} onChange={(e) => updateSellerOrderStatus(o.id, e.target.value)} className={`rounded-sm px-2 py-1 text-[11px] border-0 w-56 max-w-full ${STATUS_STYLES[o.orderStatus]}`}>
                                {sellerStatusChoices(o.orderStatus).map((s) => <option key={s} value={s} disabled={s !== o.orderStatus && !SELLER_NEXT_STATUSES[o.orderStatus]?.includes(s)}>{sellerStatusLabel(s)}</option>)}
                              </select>
                              <button type="button" onClick={() => openShopChat({shopId:o.shopId,buyerId:o.buyerId,orderId:o.id,label:o.customerName})} className="ml-2 inline-flex items-center gap-1 rounded bg-orange-50 px-2 py-1 text-[11px] font-semibold text-[#EE4D2D]"><MessageCircle size={12}/>Nhắn khách</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {filteredSellerOrders.length === 0 && <div className="p-8 text-center text-gray-400">{ordersLoadingScope === 'seller' ? 'Đang tải đơn hàng...' : 'Không có đơn hàng nào phù hợp'}</div>}
                  </div>
                </div>
              )}

              {/* QUẢN LÝ ĐÁNH GIÁ */}
              {sellerPage === 'reviews' && (
                <>
                  <h2 className="font-bold text-base text-gray-800">Quản Lý Đánh Giá</h2>
                  <div className="bg-white rounded-sm border border-gray-200 divide-y divide-gray-100">
                    {sellerReviews.length === 0 ? (
                      <div className="p-8 text-center text-gray-400">Chưa có đánh giá nào cho sản phẩm của bạn</div>
                    ) : (
                      sellerReviews.map((r) => (
                        <div key={r.id} className="p-4 flex gap-3">
                          <img src={directProductImage(r.productImage, 320)} loading="lazy" decoding="async" className="w-12 h-12 object-cover rounded-sm border border-gray-100 flex-shrink-0" />
                          <div className="flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-gray-700">{r.user}</span>
                              <StarRating value={r.rating} size={11} />
                              <span className="text-gray-400">{r.date}</span>
                            </div>
                            <p className="text-gray-800 line-clamp-1">{r.productName}</p>
                            <p className="text-gray-600">{r.comment}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {/* TÀI CHÍNH / DOANH THU */}
              {sellerPage === 'finance' && (
                <>
                  <h2 className="font-bold text-base text-gray-800">Doanh Thu</h2>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    <div className="bg-white rounded-sm border border-gray-200 p-4">
                      <div className="text-gray-400 text-[11px]">Tổng doanh thu (đơn hoàn thành)</div>
                      <div className="text-base sm:text-lg font-bold text-gray-800 mt-1 break-words">{formatVND(totalRevenue)}</div>
                    </div>
                    <div className="bg-white rounded-sm border border-gray-200 p-4">
                      <div className="text-gray-400 text-[11px]">Doanh thu dự kiến (đang xử lý)</div>
                      <div className="text-base sm:text-lg font-bold text-gray-800 mt-1 break-words">
                        {formatVND(sellerOrders.filter((o) => ['Chờ giao hàng', 'Đã lấy hàng', 'Vận chuyển', 'Đã giao hàng', 'Chờ thanh toán'].includes(o.orderStatus)).reduce((s, o) => s + o.totalAmount, 0))}
                      </div>
                    </div>
                    <div className="bg-white rounded-sm border border-gray-200 p-4">
                      <div className="text-gray-400 text-[11px]">Số đơn hoàn thành</div>
                      <div className="text-base sm:text-lg font-bold text-gray-800 mt-1 break-words">{sellerOrders.filter((o) => o.orderStatus === 'Hoàn thành').length}</div>
                    </div>
                  </div>
                  <div className="bg-white rounded-sm border border-gray-200 p-4">
                    <h3 className="font-bold text-xs text-gray-700 mb-3">DOANH THU 7 NGÀY GẦN ĐÂY (dữ liệu thực từ đơn hàng)</h3>
                    <Suspense fallback={<ChartFallback height={220} />}>
                      <RevenueTrendBarChart data={revenueTrend} color={ORANGE} height={220} />
                    </Suspense>
                  </div>
                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr><th className="p-3">Mã đơn</th><th className="p-3">Khách hàng</th><th className="p-3">Ngày</th><th className="p-3">Số tiền</th></tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {sellerOrders.filter((o) => o.orderStatus === 'Hoàn thành').map((o) => (
                          <tr key={o.id}>
                            <td className="p-3">{o.id}</td>
                            <td className="p-3">{o.customerName}</td>
                            <td className="p-3 text-gray-500">{o.createdAt}</td>
                            <td className="p-3 text-[#EE4D2D] font-bold">{formatVND(o.totalAmount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* SỐ DƯ TK SHOPEE MINI (VÍ) */}
              {sellerPage === 'wallet' && (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="font-bold text-base text-gray-800 flex items-center gap-2"><Wallet size={16} /> Số Dư TK Shopee Mini</h2>
                    {myUser?.role === 'admin' && financeShops.length > 0 && (
                      <select
                        value={effectiveFinanceShopId || ''}
                        onChange={(e) => setFinanceShopId(e.target.value)}
                        className="border border-gray-300 rounded-sm px-2 py-1.5 text-xs"
                      >
                        {financeShops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    )}
                  </div>

                  {!effectiveFinanceShopId ? (
                    <div className="bg-white rounded-sm border border-gray-200 p-16 text-center text-gray-400">Chưa có shop nào để xem ví</div>
                  ) : (
                    <>
                      <div className="bg-gradient-to-r from-[#EE4D2D] to-[#f97a4f] rounded-sm p-5 text-white">
                        <div className="text-white/80 text-[11px]">Số dư khả dụng</div>
                        <div className="text-2xl font-black mt-1">{financeLoading ? 'Đang tải...' : formatVND(walletBalance || 0)}</div>
                        <div className="text-white/70 text-[10px] mt-1">Số dư do hệ thống tự tính từ các đơn hàng đã hoàn thành và các yêu cầu rút tiền — không thể tự sửa từ giao diện.</div>
                      </div>

                      {/* Rút tiền — chỉ hiện khi seller đang xem đúng shop của chính mình */}
                      {myUser?.role === 'seller' && myShop?.id === effectiveFinanceShopId && (
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-3">
                          <h3 className="font-bold text-xs text-gray-700">YÊU CẦU RÚT TIỀN</h3>
                          {bankAccounts.length === 0 ? (
                            <p className="text-gray-400">
                              Bạn cần thêm Tài Khoản Ngân Hàng trước khi rút tiền.{' '}
                              <button onClick={() => goSellerPage('bankAccounts')} className="text-[#EE4D2D] font-medium hover:underline">Thêm ngay</button>
                            </p>
                          ) : (
                            <div className="grid md:grid-cols-4 gap-2">
                              <select
                                value={withdrawForm.bankAccountId}
                                onChange={(e) => setWithdrawForm((f) => ({ ...f, bankAccountId: e.target.value }))}
                                className="border border-gray-200 rounded-sm px-2 py-2 text-xs md:col-span-2"
                              >
                                <option value="">Chọn tài khoản nhận tiền</option>
                                {bankAccounts.map((b) => (
                                  <option key={b.id} value={b.id}>{b.bank_name} · {maskAccountNumber(b.account_number)}{b.is_default ? ' (Mặc định)' : ''}</option>
                                ))}
                              </select>
                              <input
                                type="number" min="0" placeholder="Số tiền muốn rút"
                                value={withdrawForm.amount}
                                onChange={(e) => setWithdrawForm((f) => ({ ...f, amount: e.target.value }))}
                                className="border border-gray-200 rounded-sm px-2 py-2 text-xs"
                              />
                              <button
                                disabled={withdrawSubmitting}
                                onClick={submitWithdrawal}
                                className="bg-[#EE4D2D] text-white rounded-sm px-3 py-2 text-xs font-bold disabled:opacity-50"
                              >
                                {withdrawSubmitting ? 'Đang gửi...' : 'Gửi Yêu Cầu'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Admin: điều chỉnh thủ công + duyệt yêu cầu rút tiền toàn hệ thống */}
                      {myUser?.role === 'admin' && (
                        <>
                          <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-3">
                            <h3 className="font-bold text-xs text-gray-700">ĐIỀU CHỈNH SỐ DƯ THỦ CÔNG (SHOP ĐANG CHỌN)</h3>
                            <div className="grid md:grid-cols-4 gap-2">
                              <input
                                type="number" placeholder="Số tiền (âm để trừ)"
                                value={adjustWalletForm.amount}
                                onChange={(e) => setAdjustWalletForm((f) => ({ ...f, amount: e.target.value }))}
                                className="border border-gray-200 rounded-sm px-2 py-2 text-xs"
                              />
                              <input
                                placeholder="Lý do điều chỉnh (bắt buộc)"
                                value={adjustWalletForm.note}
                                onChange={(e) => setAdjustWalletForm((f) => ({ ...f, note: e.target.value }))}
                                className="border border-gray-200 rounded-sm px-2 py-2 text-xs md:col-span-2"
                              />
                              <button onClick={submitAdjustWallet} className="border border-gray-300 text-gray-700 rounded-sm px-3 py-2 text-xs font-bold hover:border-[#EE4D2D] hover:text-[#EE4D2D]">Điều Chỉnh</button>
                            </div>
                            <p className="text-gray-400">Mọi điều chỉnh đều bắt buộc có lý do và được ghi lại trong lịch sử giao dịch bên dưới.</p>
                          </div>

                          {pendingWithdrawals.length > 0 && (
                            <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                              <h3 className="font-bold text-xs text-gray-700 p-4 pb-2">YÊU CẦU RÚT TIỀN ĐANG CHỜ DUYỆT (TOÀN HỆ THỐNG)</h3>
                              <table className="w-full text-left">
                                <thead className="bg-gray-50 text-gray-500 text-[11px]">
                                  <tr><th className="p-3">Shop</th><th className="p-3">Số tiền</th><th className="p-3">Ngày gửi</th><th className="p-3">Ghi chú</th><th className="p-3">Duyệt</th></tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {pendingWithdrawals.map((w) => (
                                    <tr key={w.id}>
                                      <td className="p-3">{w.shops?.name || w.shop_id}</td>
                                      <td className="p-3 font-bold text-[#EE4D2D]">{formatVND(Math.abs(Number(w.amount)))}</td>
                                      <td className="p-3 text-gray-500">{new Date(w.created_at).toLocaleString('vi-VN')}</td>
                                      <td className="p-3 text-gray-500">{w.note || '—'}</td>
                                      <td className="p-3 flex gap-2">
                                        <button onClick={() => resolveWithdrawal(w.id, true)} className="bg-[#EE4D2D] text-white px-2.5 py-1.5 rounded-sm text-[11px] font-bold">Duyệt</button>
                                        <button onClick={() => resolveWithdrawal(w.id, false)} className="border border-rose-300 text-rose-600 px-2.5 py-1.5 rounded-sm text-[11px]">Từ chối</button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </>
                      )}

                      {/* Lịch sử giao dịch ví */}
                      <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                        <h3 className="font-bold text-xs text-gray-700 p-4 pb-2">LỊCH SỬ GIAO DỊCH VÍ</h3>
                        <table className="w-full text-left">
                          <thead className="bg-gray-50 text-gray-500 text-[11px]">
                            <tr><th className="p-3">Thời gian</th><th className="p-3">Loại giao dịch</th><th className="p-3">Số tiền</th><th className="p-3">Trạng thái</th><th className="p-3">Ghi chú</th></tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {walletLedger.length === 0 ? (
                              <tr><td colSpan={5} className="p-8 text-center text-gray-400">Chưa có giao dịch nào</td></tr>
                            ) : (
                              walletLedger.map((tx) => (
                                <tr key={tx.id}>
                                  <td className="p-3 text-gray-500">{new Date(tx.created_at).toLocaleString('vi-VN')}</td>
                                  <td className="p-3">{LEDGER_ENTRY_LABEL[tx.entry_type] || tx.entry_type}{tx.order_id ? ` · ${tx.order_id}` : ''}</td>
                                  <td className={`p-3 font-bold ${Number(tx.amount) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{Number(tx.amount) >= 0 ? '+' : ''}{formatVND(Number(tx.amount))}</td>
                                  <td className="p-3">
                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm ${tx.status === 'pending' ? 'bg-amber-50 text-amber-600' : tx.status === 'rejected' ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
                                      {tx.status === 'pending' ? 'Đang chờ' : tx.status === 'rejected' ? 'Đã từ chối' : 'Hoàn tất'}
                                    </span>
                                  </td>
                                  <td className="p-3 text-gray-500">{tx.note || '—'}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              )}

              {/* TÀI KHOẢN NGÂN HÀNG */}
              {sellerPage === 'bankAccounts' && (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="font-bold text-base text-gray-800 flex items-center gap-2"><CreditCard size={16} /> Tài Khoản Ngân Hàng</h2>
                    <div className="flex items-center gap-2">
                      {myUser?.role === 'admin' && financeShops.length > 0 && (
                        <select
                          value={effectiveFinanceShopId || ''}
                          onChange={(e) => setFinanceShopId(e.target.value)}
                          className="border border-gray-300 rounded-sm px-2 py-1.5 text-xs"
                        >
                          {financeShops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      )}
                      {myUser?.role !== 'admin' && (
                        <button onClick={openAddBankAccount} className="bg-[#EE4D2D] text-white px-3 py-2 rounded-sm font-bold text-xs flex items-center gap-1"><Plus size={13} /> Thêm Tài Khoản</button>
                      )}
                    </div>
                  </div>
                  <p className="text-gray-400">Chỉ chủ shop mới thêm/sửa được tài khoản ngân hàng của shop mình; Admin chỉ xem để hỗ trợ đối soát, không tự sửa thông tin nhận tiền của shop khác.</p>

                  {!effectiveFinanceShopId ? (
                    <div className="bg-white rounded-sm border border-gray-200 p-16 text-center text-gray-400">Chưa có shop nào để xem</div>
                  ) : bankAccounts.length === 0 ? (
                    <div className="bg-white rounded-sm border border-gray-200 p-16 text-center text-gray-400">
                      {financeLoading ? 'Đang tải...' : 'Chưa có tài khoản ngân hàng nào'}
                    </div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-3">
                      {bankAccounts.map((b) => {
                        const revealed = revealedBankAccountId === b.id;
                        return (
                          <div key={b.id} className="bg-white rounded-sm border border-gray-200 p-4 space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                              <div className="font-bold text-gray-800 flex items-center gap-2">
                                <Landmark size={14} className="text-[#EE4D2D]" /> {b.bank_name}
                                {b.is_default && <span className="bg-emerald-50 text-emerald-600 text-[9px] font-bold px-1.5 py-0.5 rounded-sm">Mặc định</span>}
                              </div>
                            </div>
                            <div className="text-gray-600">{b.account_holder_name}</div>
                            <div className="flex items-center gap-2 text-gray-800 font-mono">
                              {revealed ? b.account_number : maskAccountNumber(b.account_number)}
                              {myUser?.role !== 'admin' && (
                                <button onClick={() => setRevealedBankAccountId(revealed ? null : b.id)} className="text-gray-400 hover:text-gray-700">
                                  {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                                </button>
                              )}
                            </div>
                            {b.branch && <div className="text-gray-400">Chi nhánh: {b.branch}</div>}
                            {myUser?.role !== 'admin' && (
                              <div className="flex gap-2 pt-1 flex-wrap">
                                {!b.is_default && (
                                  <button onClick={() => setDefaultBankAccount(b.id)} className="border border-gray-300 text-gray-600 px-2.5 py-1.5 rounded-sm text-[11px]">Đặt mặc định</button>
                                )}
                                <button onClick={() => openEditBankAccount(b)} className="border border-gray-300 text-gray-600 px-2.5 py-1.5 rounded-sm text-[11px] flex items-center gap-1"><Pencil size={11} /> Sửa</button>
                                <button
                                  onClick={() => askConfirm({
                                    title: 'Xóa tài khoản ngân hàng?', danger: true, confirmLabel: 'Xóa',
                                    message: `Tài khoản "${b.bank_name} · ${maskAccountNumber(b.account_number)}" sẽ bị xóa khỏi hệ thống.`,
                                    onConfirm: () => deleteBankAccount(b.id),
                                  })}
                                  className="border border-rose-300 text-rose-600 px-2.5 py-1.5 rounded-sm text-[11px] flex items-center gap-1"
                                >
                                  <Trash2 size={11} /> Xóa
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {bankAccountForm && (
                    <div className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center p-4">
                      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold text-base text-gray-800">{bankAccountForm.id ? 'Sửa Tài Khoản Ngân Hàng' : 'Thêm Tài Khoản Ngân Hàng'}</h3>
                          <button onClick={() => setBankAccountForm(null)} className="text-gray-400 hover:text-gray-700"><X size={19} /></button>
                        </div>
                        <input
                          value={bankAccountForm.bankName}
                          onChange={(e) => setBankAccountForm((f) => ({ ...f, bankName: e.target.value }))}
                          placeholder="Tên ngân hàng (vd: Vietcombank)"
                          className="w-full border border-gray-200 rounded-lg px-3 py-2.5 outline-none focus:border-[#EE4D2D] text-xs"
                        />
                        <input
                          value={bankAccountForm.accountHolderName}
                          onChange={(e) => setBankAccountForm((f) => ({ ...f, accountHolderName: e.target.value }))}
                          placeholder="Tên chủ tài khoản (không dấu, in hoa)"
                          className="w-full border border-gray-200 rounded-lg px-3 py-2.5 outline-none focus:border-[#EE4D2D] text-xs"
                        />
                        <input
                          value={bankAccountForm.accountNumber}
                          onChange={(e) => setBankAccountForm((f) => ({ ...f, accountNumber: e.target.value.replace(/[^0-9]/g, '') }))}
                          placeholder="Số tài khoản"
                          inputMode="numeric"
                          className="w-full border border-gray-200 rounded-lg px-3 py-2.5 outline-none focus:border-[#EE4D2D] text-xs font-mono"
                        />
                        <input
                          value={bankAccountForm.branch}
                          onChange={(e) => setBankAccountForm((f) => ({ ...f, branch: e.target.value }))}
                          placeholder="Chi nhánh (không bắt buộc)"
                          className="w-full border border-gray-200 rounded-lg px-3 py-2.5 outline-none focus:border-[#EE4D2D] text-xs"
                        />
                        <label className="flex items-center gap-2 text-xs text-gray-600">
                          <input type="checkbox" checked={bankAccountForm.isDefault} onChange={(e) => setBankAccountForm((f) => ({ ...f, isDefault: e.target.checked }))} />
                          Đặt làm tài khoản nhận tiền mặc định
                        </label>
                        <button onClick={saveBankAccount} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-xl font-bold text-xs hover:bg-[#f63]">Lưu Tài Khoản</button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* PHÂN TÍCH BÁN HÀNG */}
              {sellerPage === 'analytics' && (
                <>
                  <h2 className="font-bold text-base text-gray-800">Phân Tích Bán Hàng</h2>
                  <div className="bg-white rounded-sm border border-gray-200 p-4">
                    <h3 className="font-bold text-xs text-gray-700 mb-3">DOANH THU THEO SẢN PHẨM (giá x đã bán)</h3>
                    <Suspense fallback={<ChartFallback height={280} />}>
                      <ProductRevenueBarChart data={productRevenueData} color={ORANGE} height={280} />
                    </Suspense>
                  </div>
                  <div className="bg-white rounded-sm border border-gray-200 p-4">
                    <h3 className="font-bold text-xs text-gray-700 mb-3">XU HƯỚNG DOANH THU 7 NGÀY (dữ liệu thực từ đơn hàng)</h3>
                    <Suspense fallback={<ChartFallback height={220} />}>
                      <RevenueTrendBarChart data={revenueTrend} color="#3b82f6" height={220} />
                    </Suspense>
                  </div>
                </>
              )}

              {/* GIAO HÀNG LOẠT */}
              {sellerPage === 'bulkShipping' && (
                <div className="flex flex-col lg:flex-row gap-4 items-start">
                  <div className="flex-1 w-full min-w-0 bg-white rounded-sm border border-gray-200">
                    <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                      <h2 className="font-bold text-base text-gray-800">Giao Hàng Loạt</h2>
                      <span className="text-gray-400">{bulkAvailableOrders.length} kiện hàng chờ giao</span>
                    </div>
                    <div className="p-4 border-b border-gray-100 space-y-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-gray-500 w-28 flex-shrink-0">Loại Đơn hàng</span>
                        {[{ k: 'all', l: 'All' }, { k: 'thuong', l: `Đơn thường (${bulkAvailableOrders.length})` }, { k: 'hoatoc', l: 'Đơn Hoả Tốc (0)' }].map((o) => (
                          <button key={o.k} onClick={() => setBulkOrderTypeTab(o.k)} className={`px-3 py-1.5 rounded-full border text-[11px] ${bulkOrderTypeTab === o.k ? 'border-[#EE4D2D] text-[#EE4D2D] bg-[#FFF4F1]' : 'border-gray-200 text-gray-600'}`}>{o.l}</button>
                        ))}
                      </div>
                      <div className="flex items-start gap-2 flex-wrap">
                        <span className="text-gray-500 w-28 flex-shrink-0 pt-1.5">Đơn vị vận chuyển</span>
                        <div className="flex flex-wrap gap-2 flex-1">
                          {CARRIERS.map((c) => (
                            <button key={c} onClick={() => setBulkCarrierTab(c)} className={`px-3 py-1.5 rounded-full border text-[11px] ${bulkCarrierTab === c ? 'border-[#EE4D2D] text-[#EE4D2D] bg-[#FFF4F1]' : 'border-gray-200 text-gray-600'}`}>
                              {c} ({c === 'SPX Express' ? bulkAvailableOrders.length : 0})
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="p-3 flex items-center justify-between text-gray-500">
                      <span className="font-bold text-gray-700">{bulkAvailableOrders.length} Kiện hàng</span>
                      <span>Sắp xếp theo: Hạn gửi hàng (Xa - Gần nhất)</span>
                    </div>

                    {bulkCarrierTab !== 'SPX Express' || bulkAvailableOrders.length === 0 ? (
                      <EmptyState icon={<Package size={32} />} text="Không có dữ liệu" />
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left">
                          <thead className="bg-gray-50 text-gray-500 text-[11px]">
                            <tr>
                              <th className="p-3"><input type="checkbox" checked={bulkAllSelected} onChange={toggleBulkSelectAll} className="accent-[#EE4D2D]" /></th>
                              <th className="p-3">Sản Phẩm</th><th className="p-3">Mã đơn hàng</th><th className="p-3">Người mua</th>
                              <th className="p-3">Đơn vị vận chuyển</th><th className="p-3">Trạng thái Đơn hàng</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {bulkAvailableOrders.map((o) => (
                              <tr key={o.id}>
                                <td className="p-3"><input type="checkbox" checked={bulkSelectedIds.includes(o.id)} onChange={() => toggleBulkSelect(o.id)} className="accent-[#EE4D2D]" /></td>
                                <td className="p-3 flex items-center gap-2"><img src={directProductImage(o.items[0].image, 320)} loading="lazy" decoding="async" className="w-10 h-10 object-cover rounded-sm" /><span className="line-clamp-1 max-w-[200px]">{o.items[0].name}</span></td>
                                <td className="p-3 font-bold text-gray-800">{o.id}</td>
                                <td className="p-3 text-gray-600">{o.customerName}</td>
                                <td className="p-3 text-gray-600">SPX Express</td>
                                <td className="p-3"><span className={`font-bold text-[11px] px-2 py-0.5 rounded-sm ${STATUS_STYLES[o.orderStatus]}`}>{o.orderStatus}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="w-full lg:w-80 flex-shrink-0 bg-white rounded-sm border border-gray-200 p-4 space-y-4 lg:sticky lg:top-4">
                    <h3 className="font-bold text-sm text-gray-800">Chuẩn bị đơn hàng loạt</h3>
                    <p className="text-gray-500">{bulkSelectedIds.length} parcels selected</p>
                    <div className="flex border-b border-gray-100">
                      <button className="flex-1 py-2 text-center font-medium border-b-2 border-[#EE4D2D] text-[#EE4D2D]">Pickup</button>
                      <button className="flex-1 py-2 text-center font-medium text-gray-400">Drop off</button>
                    </div>
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Địa chỉ lấy hàng</span>
                        <button className="text-blue-600">Đổi</button>
                      </div>
                      <p className="text-gray-700 leading-relaxed">{SELLER_USERNAME}<br />Địa chỉ lấy hàng của Shop (có thể chỉnh trong Cài Đặt Vận Chuyển)</p>
                    </div>
                    <div>
                      <label className="block text-gray-500 mb-1">Ngày lấy hàng</label>
                      <select value={pickupDateChoice} onChange={(e) => setPickupDateChoice(e.target.value)} className="w-full border border-gray-200 rounded-sm px-2 py-2 outline-none">
                        <option value="">Chọn ngày</option>
                        <option value={todayStr()}>Hôm nay ({todayStr()})</option>
                        <option value={addDays(1)}>Ngày mai ({addDays(1)})</option>
                      </select>
                    </div>
                    <button onClick={() => requestBulkPickup('pickup')} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-sm font-bold hover:bg-[#f63] transition-colors">
                      Yêu Cầu Đơn Vị Vận Chuyển Đến Lấy Hàng
                    </button>
                    <div className="border-t border-dashed pt-3 space-y-2">
                      <h4 className="font-bold text-gray-700">Drop off</h4>
                      <p className="text-gray-500">Bưu cục gần bạn nhất: Điểm dịch vụ SPX gần nhất (xem trên bản đồ)</p>
                      <button onClick={() => requestBulkPickup('dropoff')} className="w-full bg-[#EE4D2D] text-white py-2.5 rounded-sm font-bold hover:bg-[#f63] transition-colors">
                        Gửi Hàng Tại Bưu Cục
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* BÀN GIAO ĐƠN HÀNG */}
              {sellerPage === 'handover' && (
                <div className="bg-white rounded-sm border border-gray-200">
                  <div className="p-4 border-b border-gray-100">
                    <h2 className="font-bold text-base text-gray-800">Bàn Giao Đơn Hàng</h2>
                  </div>
                  <div className="flex border-b border-gray-200 text-xs">
                    <button onClick={() => setHandoverMethodTab('pickup')} className={`py-3 px-5 font-medium border-b-2 ${handoverMethodTab === 'pickup' ? 'border-[#EE4D2D] text-[#EE4D2D]' : 'border-transparent text-gray-600'}`}>Lấy hàng</button>
                    <button onClick={() => setHandoverMethodTab('dropoff')} className={`py-3 px-5 font-medium border-b-2 ${handoverMethodTab === 'dropoff' ? 'border-[#EE4D2D] text-[#EE4D2D]' : 'border-transparent text-gray-600'}`}>Gửi hàng tại bưu cục</button>
                  </div>
                  <div className="flex border-b border-gray-100 text-xs px-4 pt-3 gap-2">
                    <button onClick={() => setHandoverStatusTab('cho')} className={`px-3 py-1.5 rounded-full font-medium ${handoverStatusTab === 'cho' ? 'bg-[#FFF4F1] text-[#EE4D2D]' : 'text-gray-500'}`}>Chờ lấy hàng</button>
                    <button onClick={() => setHandoverStatusTab('da')} className={`px-3 py-1.5 rounded-full font-medium ${handoverStatusTab === 'da' ? 'bg-[#FFF4F1] text-[#EE4D2D]' : 'text-gray-500'}`}>Đã Lấy hàng</button>
                  </div>

                  {handoverFiltered.length === 0 ? (
                    <EmptyState icon={<Truck size={32} />} text="Không tìm thấy đơn hàng" />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left">
                        <thead className="bg-gray-50 text-gray-500 text-[11px]">
                          <tr>
                            <th className="p-3">Ngày Lấy hàng</th><th className="p-3">Đơn vị vận chuyển</th>
                            <th className="p-3">Đơn lấy dự kiến</th><th className="p-3">Lấy hàng thành công</th>
                            <th className="p-3">Số đơn chờ lấy hàng</th><th className="p-3">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {handoverFiltered.map((b) => (
                            <tr key={b.id}>
                              <td className="p-3">{b.date}</td>
                              <td className="p-3">{b.carrier}</td>
                              <td className="p-3">{b.orderIds.length}</td>
                              <td className="p-3">{b.status === 'da_lay' ? b.orderIds.length : 0}</td>
                              <td className="p-3">{b.status === 'cho_lay' ? b.orderIds.length : 0}</td>
                              <td className="p-3">
                                {b.status === 'cho_lay' ? (
                                  <button onClick={() => confirmBatchPickedUp(b.id)} className="bg-[#EE4D2D] text-white px-3 py-1.5 rounded-sm font-bold text-[11px]">Xác Nhận Đã Lấy Hàng</button>
                                ) : (
                                  <span className="text-emerald-600 flex items-center gap-1"><Check size={12} /> Hoàn tất</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* ĐƠN TRẢ HÀNG/HOÀN TIỀN HOẶC ĐƠN HỦY */}
              {sellerPage === 'returns' && (
                <div className="bg-white rounded-sm border border-gray-200">
                  <div className="p-4 border-b border-gray-100">
                    <h2 className="font-bold text-base text-gray-800">Đơn Trả hàng/Hoàn tiền hoặc Đơn hủy</h2>
                  </div>
                  <div className="flex border-b border-gray-200 text-xs overflow-x-auto">
                    {[{ k: 'TatCa', l: 'Tất cả' }, { k: 'TraHang', l: 'Trả hàng/Hoàn tiền' }, { k: 'DonHuy', l: 'Đơn Hủy' }].map((t) => (
                      <button key={t.k} onClick={() => setReturnsTab(t.k)} className={`py-3.5 px-4 font-medium whitespace-nowrap border-b-2 ${returnsTab === t.k ? 'border-[#EE4D2D] text-[#EE4D2D]' : 'border-transparent text-gray-700 hover:text-[#EE4D2D]'}`}>
                        {t.l} ({returnsCounts[t.k]})
                      </button>
                    ))}
                  </div>
                  <div className="p-3 bg-[#FAFAFA] border-b border-gray-200">
                    <div className="relative flex items-center">
                      <Search size={13} className="absolute left-3 text-gray-400" />
                      <input value={returnsSearch} onChange={(e) => setReturnsSearch(e.target.value)} placeholder="Tìm theo Mã đơn hàng, Tên khách hàng hoặc Tên sản phẩm" className="w-full pl-9 pr-4 py-2 text-xs border border-gray-200 rounded-sm bg-white outline-none focus:border-gray-400" />
                    </div>
                  </div>

                  <div className="space-y-3 p-3 bg-[#F5F5F5]">
                    {returnsFiltered.length === 0 ? (
                      <EmptyState icon={<RotateCcw size={32} />} text="Không có yêu cầu nào" />
                    ) : (
                      returnsFiltered.map((o) => (
                        <div key={o.id} onClick={() => openOrderDetail(o.id, 'returns')} className="bg-white p-4 space-y-3 rounded-sm shadow-sm border border-gray-100 cursor-pointer hover:shadow-md transition-shadow">
                          <div className="flex justify-between items-center border-b pb-2.5 flex-wrap gap-2">
                            <span className="font-bold text-blue-600 hover:underline flex items-center gap-2">#{o.id} <span className="text-gray-400 font-normal">· {o.customerName}</span></span>
                            <span className={`uppercase font-bold text-[11px] px-2 py-0.5 rounded-sm ${STATUS_STYLES[o.orderStatus]}`}>{o.orderStatus}</span>
                          </div>
                          {o.items.map((it, idx) => (
                            <div key={idx} className="flex items-center gap-3">
                              <img src={directProductImage(it.image, 320)} loading="lazy" decoding="async" className="w-14 h-14 object-cover rounded-sm border border-gray-200" />
                              <div className="flex-1">
                                <div className="text-gray-800 line-clamp-1">{it.name}</div>
                                <div className="text-gray-400">{it.variant ? `Phân loại: ${it.variant} x${it.qty}` : `x${it.qty}`}</div>
                              </div>
                              <span className="text-[#EE4D2D] font-bold">{formatVND(it.price * it.qty)}</span>
                            </div>
                          ))}
                          <div className="border-t border-dashed pt-3 grid grid-cols-2 gap-2 text-gray-600">
                            <div><span className="text-gray-400">Lý do: </span>{o.orderStatus === 'Đã hủy' ? (o.cancelReason || 'Người mua yêu cầu hủy đơn') : (o.returnReason || 'Người mua không hài lòng với sản phẩm')}</div>
                            <div className="text-right"><span className="text-gray-400">Hoàn tiền cho người mua: </span><span className="font-bold text-gray-800">{formatVND(o.totalAmount)}</span></div>
                          </div>
                          <div className="pt-1 flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                            {o.returnReason && !['Trả hàng/Hoàn tiền','Đã hủy'].includes(o.orderStatus) ? (
                              <button onClick={() => updateSellerOrderStatus(o.id, o.orderStatus === 'Chờ giao hàng' ? 'Đã hủy' : 'Trả hàng/Hoàn tiền')} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold text-xs">Chấp nhận yêu cầu</button>
                            ) : o.refundResolved ? (
                              <span className="text-emerald-600 flex items-center gap-1"><Check size={12} /> Đã xử lý xong</span>
                            ) : (
                              <button onClick={() => resolveReturn(o.id)} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold text-xs">Xác Nhận Đã Xử Lý</button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* CHI TIẾT ĐƠN HÀNG */}
              {sellerPage === 'orderDetail' && viewingOrderId && (() => {
                const o = orders.find((x) => x.id === viewingOrderId);
                if (!o) return (
                  <div className="p-8 text-center text-gray-400">Không tìm thấy đơn hàng</div>
                );
                const meta = orderStatusMeta(o);
                const subtotal = o.items.reduce((s, it) => s + it.price * it.qty, 0);
                const shippingFee = subtotal === 0 ? 0 : SHIPPING_FEE;
                const isCancelledLike = o.orderStatus === 'Đã hủy' || o.orderStatus === 'Trả hàng/Hoàn tiền';
                const estimatedRevenue = isCancelledLike ? 0 : subtotal;
                const totalQty = o.items.reduce((s, it) => s + it.qty, 0);
                const fullInfoText = `${o.customerName || ''} - ${o.customerPhone || ''} - ${o.customerAddress || ''}`;
                return (
                  <div className="space-y-3">
                    <button onClick={() => goSellerPage(orderDetailBackTo)} className="flex items-center gap-1 text-gray-500 hover:text-[#EE4D2D] text-[11px]">
                      <ChevronLeft size={14} /> Quay lại
                    </button>
                    <h2 className="font-bold text-lg text-gray-800">Chi tiết đơn hàng</h2>

                    <div className="flex gap-4 items-start flex-col lg:flex-row">
                      <div className="flex-1 w-full min-w-0 space-y-3">
                        {/* Trạng thái */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-1.5">
                          <h3 className="font-bold text-gray-800 flex items-center gap-2">
                            <ListOrdered size={15} className="text-[#EE4D2D]" /> {meta.title}
                          </h3>
                          {meta.lines.map((l, i) => <p key={i} className="text-gray-500 pl-6">{l}</p>)}
                        </div>

                        {/* Mã đơn hàng / địa chỉ / vận chuyển */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-bold text-gray-700 mb-1">Mã đơn hàng</h4>
                              <p className="text-gray-600">{o.id}</p>
                            </div>
                            <button onClick={() => copyText('thông tin đặt đơn ngoài', fullInfoText)} className="border border-gray-300 text-gray-600 px-3 py-1.5 rounded-sm text-[11px] flex items-center gap-1 hover:border-[#EE4D2D] hover:text-[#EE4D2D]">
                              <Copy size={12} /> Sao Chép Tên + SĐT + Địa Chỉ
                            </button>
                          </div>
                          <div>
                            <h4 className="font-bold text-gray-700 mb-1">Người nhận hàng</h4>
                            <div className="flex items-center justify-between">
                              <p className="text-gray-700">{o.customerName || '—'}</p>
                              <button onClick={() => copyText('tên', o.customerName)} className="text-gray-400 hover:text-[#EE4D2D]"><Copy size={13} /></button>
                            </div>
                          </div>
                          <div>
                            <h4 className="font-bold text-gray-700 mb-1">Số điện thoại</h4>
                            <div className="flex items-center justify-between">
                              <p className="text-gray-700">{o.customerPhone || '—'}</p>
                              <button onClick={() => copyText('số điện thoại', o.customerPhone)} className="text-gray-400 hover:text-[#EE4D2D]"><Copy size={13} /></button>
                            </div>
                          </div>
                          <div>
                            <h4 className="font-bold text-gray-700 mb-1">Địa chỉ nhận hàng</h4>
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-gray-700">{o.customerAddress || '—'}</p>
                              <button onClick={() => copyText('địa chỉ', o.customerAddress)} className="text-gray-400 hover:text-[#EE4D2D] flex-shrink-0"><Copy size={13} /></button>
                            </div>
                          </div>
                          <div>
                            <h4 className="font-bold text-gray-700 mb-1">Thông tin vận chuyển</h4>
                            <p className="text-gray-600 mb-2">Kiện hàng 1: Nhanh | {['Đã lấy hàng', 'Vận chuyển', 'Đã giao hàng', 'Hoàn thành'].includes(o.orderStatus) ? 'SPX Express' : 'Chưa chọn đơn vị vận chuyển'}</p>
                            <div className="flex items-center gap-2">
                              <img src={directProductImage(o.items[0].image, 320)} loading="lazy" decoding="async" className="w-10 h-10 object-cover rounded-sm border border-gray-100" />
                              <span className="text-gray-500">Total {totalQty} products</span>
                            </div>
                          </div>
                        </div>

                        {/* Người mua */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="w-9 h-9 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center font-bold">{(o.customerName || '?').charAt(0).toUpperCase()}</span>
                            <span className="font-medium text-gray-700">{o.customerName}</span>
                          </div>
                          <div className="flex gap-2">
                            <button className="bg-[#EE4D2D] text-white px-3.5 py-1.5 rounded-sm text-[11px] font-medium">Theo dõi</button>
                            <button type="button" onClick={() => openShopChat({shopId:o.shopId,buyerId:o.buyerId,orderId:o.id,label:o.customerName})} className="border border-gray-300 text-gray-600 px-3.5 py-1.5 rounded-sm text-[11px] flex items-center gap-1 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"><MessageCircle size={12} /> Chat ngay</button>
                          </div>
                        </div>

                        {/* Thông tin thanh toán */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-3">
                          <h4 className="font-bold text-gray-700">Thông tin thanh toán</h4>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left min-w-[520px]">
                              <thead className="text-gray-400 text-[11px] border-b border-gray-100">
                                <tr><th className="py-2">Sản phẩm</th><th className="py-2 text-right">Đơn Giá</th><th className="py-2 text-right">Số lượng</th><th className="py-2 text-right">Thành tiền</th></tr>
                              </thead>
                              <tbody className="divide-y divide-gray-50">
                                {o.items.map((it, idx) => (
                                  <tr key={idx}>
                                    <td className="py-2.5 flex items-center gap-2">
                                      <img src={directProductImage(it.image, 320)} loading="lazy" decoding="async" className="w-10 h-10 object-cover rounded-sm border border-gray-100 flex-shrink-0" />
                                      <div>
                                        <div className="flex items-center gap-1.5">
                                          {isCancelledLike && <span className="bg-gray-200 text-gray-600 text-[9px] font-bold px-1 rounded-sm">{o.orderStatus === 'Đã hủy' ? 'Hủy' : 'Trả hàng'}</span>}
                                          <span className="line-clamp-1 max-w-[220px] text-gray-700">{it.name}</span>
                                        </div>
                                        {it.variant && <div className="text-gray-400">Phân loại: {it.variant}</div>}
                                      </div>
                                    </td>
                                    <td className="py-2.5 text-right text-gray-600 whitespace-nowrap">{formatVND(it.price)}</td>
                                    <td className="py-2.5 text-right text-gray-600">{it.qty}</td>
                                    <td className="py-2.5 text-right font-medium text-gray-800 whitespace-nowrap">{formatVND(it.price * it.qty)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <div className="border-t border-dashed border-gray-200 pt-3 space-y-1.5 text-gray-600">
                            <div className="flex justify-between"><span>Tổng tiền sản phẩm</span><span>{formatVND(isCancelledLike ? 0 : subtotal)}</span></div>
                            <div className="flex justify-between text-gray-400"><span>Giá sản phẩm</span><span>{formatVND(subtotal)}</span></div>
                            {isCancelledLike && <div className="flex justify-between text-gray-400"><span>Số tiền đã hủy</span><span>-{formatVND(subtotal)}</span></div>}
                            <div className="flex justify-between font-medium text-gray-700"><span>Tổng phí vận chuyển ước tính</span><span>{formatVND(isCancelledLike ? 0 : shippingFee)}</span></div>
                            <div className="flex justify-between text-gray-400 pl-3"><span>Phí vận chuyển Người mua trả</span><span>{formatVND(isCancelledLike ? 0 : shippingFee)}</span></div>
                            <div className="flex justify-between text-gray-400 pl-3"><span>Phí vận chuyển ước tính</span><span>{formatVND(0)}</span></div>
                            <div className="flex justify-between font-medium text-gray-700"><span>Tổng phụ dịch vụ giá trị gia tăng cho người mua</span><span>{formatVND(0)}</span></div>
                            <div className="flex justify-between font-bold text-gray-800 pt-1"><span>Doanh thu đơn hàng ước tính</span><span className="text-[#EE4D2D]">{formatVND(estimatedRevenue)}</span></div>
                          </div>
                        </div>

                        {/* Điều chỉnh đặt hàng */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-2">
                          <h4 className="font-bold text-gray-700">Điều chỉnh đặt hàng</h4>
                          <EmptyState icon={<Pencil size={28} />} text="Chưa có điều chỉnh nào được thực hiện theo thứ tự này" />
                        </div>

                        {/* Số tiền cuối cùng */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 flex justify-between items-center">
                          <h4 className="font-bold text-gray-700">Số tiền cuối cùng</h4>
                          <span className="text-[#EE4D2D] font-bold text-lg">{formatVND(estimatedRevenue)}</span>
                        </div>

                        {/* Thanh toán của người mua */}
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-1.5">
                          <h4 className="font-bold text-gray-700 mb-1">Thanh toán của Người Mua</h4>
                          <div className="flex justify-between text-gray-600"><span>Tổng tiền sản phẩm</span><span>{formatVND(subtotal)}</span></div>
                          <div className="flex justify-between text-gray-600"><span>Phí vận chuyển</span><span>{formatVND(shippingFee)}</span></div>
                          <div className="flex justify-between text-gray-600"><span>Shopee Mini Voucher</span><span>{formatVND(0)}</span></div>
                          <div className="flex justify-between text-gray-600"><span>Mã giảm giá của Shop</span><span>{formatVND(0)}</span></div>
                          <div className="flex justify-between font-bold text-gray-800 border-t border-dashed border-gray-200 pt-1.5"><span>Tổng tiền Thanh toán</span><span>{formatVND(subtotal + shippingFee)}</span></div>
                        </div>
                      </div>

                      {/* Sidebar: ghi chú + lịch sử */}
                      <div className="w-full lg:w-72 flex-shrink-0 lg:flex-shrink space-y-3">
                        <div className="bg-white rounded-sm border border-gray-200 p-4 space-y-2">
                          <h4 className="font-bold text-gray-700 flex items-center gap-1.5"><Pencil size={13} /> Thêm 1 ghi chú</h4>
                          <textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="Ghi chú nội bộ cho đơn hàng này..." rows={3} className="w-full border border-gray-200 rounded-sm px-2.5 py-2 outline-none focus:border-[#EE4D2D]" />
                          <button onClick={saveOrderNote} className="w-full bg-[#EE4D2D] text-white py-1.5 rounded-sm font-bold text-[11px]">Lưu Ghi Chú</button>
                        </div>
                        <div className="bg-white rounded-sm border border-gray-200 p-4">
                          <h4 className="font-bold text-gray-700 mb-3">Lịch sử đơn hàng</h4>
                          <div className="space-y-3">
                            {orderHistory(o).map((h, i) => (
                              <div key={i} className="flex gap-2.5">
                                <div className="flex flex-col items-center">
                                  <span className={`w-2.5 h-2.5 rounded-full ${h.done ? 'bg-[#EE4D2D]' : 'bg-gray-300'}`} />
                                  {i < orderHistory(o).length - 1 && <span className="w-px flex-1 bg-gray-200" />}
                                </div>
                                <div className="pb-3">
                                  <div className={h.current ? 'text-[#EE4D2D] font-bold' : 'text-gray-600'}>{h.label}</div>
                                  {h.time && <div className="text-gray-400">{h.time}</div>}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* BANNER TRANG CHỦ (chỉ admin — banner dùng chung toàn site, không thuộc riêng shop nào) */}
              {sellerPage === 'shopDecor' && myUser?.role === 'admin' && (
                <Suspense fallback={<div className="text-gray-300 text-xs py-6 text-center">Đang tải trình chỉnh banner...</div>}>
                  <HomepageBannerEditor
                    draft={bannerDraft}
                    setDraft={setBannerDraft}
                    onSave={saveBanner}
                    saving={savingBanner}
                    onImageFile={handleBannerImageFile}
                  />
                </Suspense>
              )}
              {sellerPage === 'shopDecor' && myUser?.role !== 'admin' && (
                <div className="max-w-3xl text-center text-gray-400 text-[12px] py-10">
                  Bạn không có quyền chỉnh Banner Trang Chủ.
                </div>
              )}

              {/* FLASH SALE CỦA SHOP */}
              {sellerPage === 'flashSaleAdmin' && (
                <>
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-lg text-gray-800 flex items-center gap-2"><Zap size={18} className="text-[#EE4D2D]" /> Flash Sale Của Shop</h2>
                    <span className="text-gray-400">{flashSaleProducts.length} sản phẩm đang Flash Sale</span>
                  </div>
                  <p className="text-gray-500 text-[11px] mb-1">Bật Flash Sale và đặt giá sốc cho sản phẩm — các sản phẩm này sẽ hiển thị ở mục Flash Sale trên Trang Chủ Mua Sắm.</p>
                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr>
                          <th className="p-3">Bật</th><th className="p-3">Sản phẩm</th><th className="p-3">Giá gốc</th>
                          <th className="p-3">Giá Flash Sale</th><th className="p-3">Giảm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {sellerProducts.map((p) => {
                          const discount = p.flashSale && p.flashPrice ? Math.round((1 - p.flashPrice / p.price) * 100) : 0;
                          return (
                            <tr key={p.id}>
                              <td className="p-3"><input type="checkbox" checked={!!p.flashSale} onChange={(e) => toggleFlashSale(p.id, e.target.checked)} className="accent-[#EE4D2D] w-4 h-4" /></td>
                              <td className="p-3 flex items-center gap-2"><img src={directProductImage(p.image, 320)} loading="lazy" decoding="async" className="w-10 h-10 object-cover rounded-sm" /><span className="line-clamp-1 max-w-[220px]">{p.name}</span></td>
                              <td className="p-3 text-gray-500">{formatVND(p.price)}</td>
                              <td className="p-3">
                                <input
                                  type="number"
                                  disabled={!p.flashSale}
                                  value={p.flashPrice ?? ''}
                                  onChange={(e) => setFlashPrice(p.id, Number(e.target.value))}
                                  onBlur={() => commitFlashPrice(p.id)}
                                  className="w-28 border border-gray-200 rounded-sm px-2 py-1.5 outline-none focus:border-[#EE4D2D] disabled:bg-gray-50 disabled:text-gray-300"
                                />
                              </td>
                              <td className="p-3">{p.flashSale && discount > 0 ? <span className="text-[#EE4D2D] font-bold">-{discount}%</span> : <span className="text-gray-300">—</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {sellerProducts.length === 0 && <div className="p-6 text-center text-gray-400">Chưa có sản phẩm nào</div>}
                  </div>
                </>
              )}

              {/* VOUCHER / KHUYẾN MÃI */}
              {sellerPage === 'vouchers' && (
                <>
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-lg text-gray-800 flex items-center gap-2"><Wallet size={18} className="text-[#EE4D2D]" /> Voucher / Khuyến Mãi</h2>
                    <button onClick={() => setVoucherDraft(emptyVoucherDraft())} className="bg-[#EE4D2D] text-white px-4 py-2 rounded-sm font-bold flex items-center gap-1.5 text-[12px]">
                      <Plus size={14} /> Tạo Voucher
                    </button>
                  </div>
                  <p className="text-gray-500 text-[11px] mb-1">
                    {myUser?.role === 'admin'
                      ? 'Voucher Platform (Toàn nền tảng) áp dụng cho mọi đơn hàng, không phân biệt shop. Danh sách dưới đây gồm cả voucher riêng của từng shop để tiện đối soát.'
                      : `Voucher của "${myShop?.name || 'shop bạn'}" — chỉ áp dụng cho đơn hàng mua từ shop này, không ảnh hưởng tới shop khác.`}
                  </p>

                  <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-[11px]">
                        <tr>
                          <th className="p-3">Mã</th>
                          {myUser?.role === 'admin' && <th className="p-3">Phạm vi</th>}
                          <th className="p-3">Giảm giá</th>
                          <th className="p-3">Đơn tối thiểu</th>
                          <th className="p-3">Thời gian hiệu lực</th>
                          <th className="p-3">Lượt dùng</th>
                          <th className="p-3">Trạng thái</th>
                          <th className="p-3"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {visibleVouchers.map((v) => {
                          const expired = new Date(v.endsAt) < new Date();
                          return (
                            <tr key={v.id}>
                              <td className="p-3 font-bold">{v.code}</td>
                              {myUser?.role === 'admin' && (
                                <td className="p-3 text-gray-500">{v.shopId ? (shops.find((s) => s.id === v.shopId)?.name || v.shopId) : 'Toàn nền tảng'}</td>
                              )}
                              <td className="p-3 text-gray-600">
                                {v.discountType === 'percent'
                                  ? `Giảm ${v.discountValue}%${v.maxDiscountAmount ? ' (tối đa ' + formatVND(v.maxDiscountAmount) + ')' : ''}`
                                  : v.discountType === 'fixed'
                                  ? `Giảm ${formatVND(v.discountValue)}`
                                  : 'Miễn phí vận chuyển'}
                              </td>
                              <td className="p-3 text-gray-500">{formatVND(v.minOrderAmount)}</td>
                              <td className="p-3 text-gray-500">
                                {new Date(v.startsAt).toLocaleDateString('vi-VN')} - {new Date(v.endsAt).toLocaleDateString('vi-VN')}
                                {expired && <span className="ml-1.5 text-[10px] text-rose-500 font-bold">Hết hạn</span>}
                              </td>
                              <td className="p-3 text-gray-500">
                                {v.usedCount}{v.usageLimit ? `/${v.usageLimit}` : ''}
                                {v.usageLimitPerUser ? <div className="text-[10px] text-gray-400">Tối đa {v.usageLimitPerUser}/người</div> : null}
                              </td>
                              <td className="p-3">
                                <button
                                  onClick={() => toggleVoucherActive(v)}
                                  className={`text-[10px] font-bold px-2 py-1 rounded-sm ${v.isActive ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-gray-400'}`}
                                >
                                  {v.isActive ? 'Đang bật' : 'Đã tắt'}
                                </button>
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-2">
                                  <button onClick={() => setVoucherDraft({ ...v, startsAt: v.startsAt.slice(0, 16), endsAt: v.endsAt.slice(0, 16), maxDiscountAmount: v.maxDiscountAmount ?? '', usageLimit: v.usageLimit ?? '', usageLimitPerUser: v.usageLimitPerUser ?? '', applicableProductIds: Array.isArray(v.applicableProductIds) ? v.applicableProductIds : [], productScope: Array.isArray(v.applicableProductIds) && v.applicableProductIds.length ? 'selected' : 'all', autoApply: !!v.autoApply })} className="text-gray-400 hover:text-[#EE4D2D]"><Pencil size={14} /></button>
                                  <button onClick={() => deleteVoucherRow(v)} className="text-gray-400 hover:text-rose-500"><Trash2 size={14} /></button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {visibleVouchers.length === 0 && <div className="p-6 text-center text-gray-400">Chưa có voucher nào</div>}
                  </div>

                  <div className="mt-6">
                    <h3 className="font-bold text-gray-700 mb-2 text-[13px]">Lịch Sử Sử Dụng Voucher</h3>
                    <div className="bg-white rounded-sm border border-gray-200 overflow-x-auto">
                      <table className="w-full text-left">
                        <thead className="bg-gray-50 text-gray-500 text-[11px]">
                          <tr>
                            <th className="p-3">Mã</th>
                            <th className="p-3">Đơn hàng</th>
                            <th className="p-3">Số tiền giảm</th>
                            <th className="p-3">Thời gian dùng</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {voucherUsageHistory.map((u) => (
                            <tr key={u.id}>
                              <td className="p-3 font-bold">{u.vouchers?.code || '—'}</td>
                              <td className="p-3 text-gray-500">{u.order_id || '—'}</td>
                              <td className="p-3 text-[#EE4D2D] font-bold">{formatVND(u.discount_amount)}</td>
                              <td className="p-3 text-gray-500">{new Date(u.used_at).toLocaleString('vi-VN')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {voucherUsageHistory.length === 0 && <div className="p-6 text-center text-gray-400">Chưa có lượt sử dụng nào</div>}
                    </div>
                  </div>

                  {voucherDraft && (
                    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => !savingVoucher && setVoucherDraft(null)}>
                      <div className="bg-white rounded-sm max-w-lg w-full p-6 space-y-3.5 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="font-bold text-gray-800">{voucherDraft.id ? 'Sửa Voucher' : 'Tạo Voucher Mới'}</h3>

                        {myUser?.role === 'admin' && !voucherDraft.id && (
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Phạm vi áp dụng</label>
                            <select
                              value={voucherDraft.shopId || ''}
                              onChange={(e) => setVoucherDraft({ ...voucherDraft, shopId: e.target.value || null, applicableProductIds: [], productScope: 'all' })}
                              className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]"
                            >
                              <option value="">Toàn nền tảng (Platform)</option>
                              {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                            </select>
                          </div>
                        )}

                        <div className="border border-gray-100 rounded-sm p-3 space-y-2.5 bg-gray-50/60">
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Sản phẩm áp dụng</label>
                            <select
                              value={voucherDraft.productScope || ((voucherDraft.applicableProductIds || []).length ? 'selected' : 'all')}
                              onChange={(e) => setVoucherDraft({ ...voucherDraft, productScope: e.target.value, applicableProductIds: e.target.value === 'all' ? [] : (voucherDraft.applicableProductIds || []) })}
                              className="w-full border border-gray-200 bg-white rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]"
                            >
                              <option value="all">Tất cả sản phẩm trong phạm vi</option>
                              <option value="selected" disabled={!voucherDraft.shopId}>Chọn sản phẩm cụ thể</option>
                            </select>
                            {!voucherDraft.shopId && (
                              <p className="mt-1.5 text-[10px] text-amber-600">Muốn giới hạn theo từng sản phẩm, hãy chọn shop ở “Phạm vi áp dụng” trước.</p>
                            )}
                          </div>

                          {voucherDraft.productScope === 'selected' && voucherDraft.shopId && (
                            <div>
                              <div className="flex items-center justify-between mb-1.5">
                                <span className="text-[11px] font-medium text-gray-600">Chọn sản phẩm</span>
                                <span className="text-[10px] text-gray-400">Đã chọn {(voucherDraft.applicableProductIds || []).length}</span>
                              </div>
                              <div className="max-h-48 overflow-y-auto border border-gray-200 bg-white rounded-sm divide-y divide-gray-100">
                                {products.filter((p:any) => p.shopId === voucherDraft.shopId && p.status !== 'deleted').length === 0 ? (
                                  <div className="p-3 text-[11px] text-gray-400">Shop này chưa có sản phẩm.</div>
                                ) : products.filter((p:any) => p.shopId === voucherDraft.shopId && p.status !== 'deleted').map((p:any) => {
                                  const checked=(voucherDraft.applicableProductIds || []).includes(p.id);
                                  return (
                                    <label key={p.id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-gray-50">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => {
                                          const ids = Array.isArray(voucherDraft.applicableProductIds) ? voucherDraft.applicableProductIds : [];
                                          setVoucherDraft({ ...voucherDraft, applicableProductIds: checked ? ids.filter((id:string) => id !== p.id) : [...ids, p.id] });
                                        }}
                                        className="accent-[#EE4D2D] w-3.5 h-3.5"
                                      />
                                      {p.image ? <img src={p.image} loading="lazy" decoding="async" className="w-9 h-9 object-cover rounded border border-gray-100" /> : <div className="w-9 h-9 rounded bg-gray-100" />}
                                      <span className="text-[11px] text-gray-700 flex-1 min-w-0 truncate">{p.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block text-gray-600 text-[11px] mb-1.5">Mã voucher <span className="text-[#EE4D2D]">*</span></label>
                          <input value={voucherDraft.code} onChange={(e) => setVoucherDraft({ ...voucherDraft, code: e.target.value.toUpperCase() })} placeholder="VD: GIAM10K" className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D] uppercase" />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Loại giảm giá</label>
                            <select value={voucherDraft.discountType} onChange={(e) => setVoucherDraft({ ...voucherDraft, discountType: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]">
                              <option value="percent">Giảm theo %</option>
                              <option value="fixed">Giảm số tiền cố định</option>
                              <option value="shipping">Miễn phí vận chuyển</option>
                            </select>
                          </div>
                          {voucherDraft.discountType !== 'shipping' && (
                            <div>
                              <label className="block text-gray-600 text-[11px] mb-1.5">{voucherDraft.discountType === 'percent' ? 'Giá trị (%)' : 'Số tiền giảm (đ)'}</label>
                              <input type="number" min={0} max={voucherDraft.discountType === 'percent' ? 100 : undefined} value={voucherDraft.discountValue} onChange={(e) => setVoucherDraft({ ...voucherDraft, discountValue: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Đơn tối thiểu (đ)</label>
                            <input type="number" min={0} value={voucherDraft.minOrderAmount} onChange={(e) => setVoucherDraft({ ...voucherDraft, minOrderAmount: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                          </div>
                          {voucherDraft.discountType === 'percent' && (
                            <div>
                              <label className="block text-gray-600 text-[11px] mb-1.5">Giảm tối đa (đ, để trống = không giới hạn)</label>
                              <input type="number" min={0} value={voucherDraft.maxDiscountAmount} onChange={(e) => setVoucherDraft({ ...voucherDraft, maxDiscountAmount: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Bắt đầu</label>
                            <input type="datetime-local" value={voucherDraft.startsAt} onChange={(e) => setVoucherDraft({ ...voucherDraft, startsAt: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                          </div>
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Kết thúc</label>
                            <input type="datetime-local" value={voucherDraft.endsAt} onChange={(e) => setVoucherDraft({ ...voucherDraft, endsAt: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Giới hạn tổng lượt dùng (để trống = không giới hạn)</label>
                            <input type="number" min={1} value={voucherDraft.usageLimit} onChange={(e) => setVoucherDraft({ ...voucherDraft, usageLimit: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                          </div>
                          <div>
                            <label className="block text-gray-600 text-[11px] mb-1.5">Giới hạn lượt dùng / khách (để trống = không giới hạn)</label>
                            <input type="number" min={1} value={voucherDraft.usageLimitPerUser} onChange={(e) => setVoucherDraft({ ...voucherDraft, usageLimitPerUser: e.target.value })} className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                          </div>
                        </div>

                        <div>
                          <label className="block text-gray-600 text-[11px] mb-1.5">Mô tả (hiển thị khi khách áp mã)</label>
                          <input value={voucherDraft.description} onChange={(e) => setVoucherDraft({ ...voucherDraft, description: e.target.value })} placeholder="VD: Giảm 10K cho đơn từ 100K" className="w-full border border-gray-200 rounded-sm px-3 py-2 outline-none focus:border-[#EE4D2D]" />
                        </div>

                        {(voucherDraft.discountType === 'shipping' || voucherDraft.discountType === 'freeship') && (
                          <label className="flex items-start gap-2 text-[11px] text-gray-600 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={!!voucherDraft.autoApply}
                              onChange={(e) => setVoucherDraft({ ...voucherDraft, autoApply: e.target.checked })}
                              className="mt-0.5 accent-[#EE4D2D]"
                            />
                            <span>
                              <b>Tự động áp dụng ở Thanh Toán</b>
                              <span className="block text-[10px] text-gray-400 mt-0.5">Khách đủ điều kiện sẽ được freeship tự động, không cần nhập/dán mã voucher.</span>
                            </span>
                          </label>
                        )}

                        <label className="flex items-center gap-2 text-gray-600 text-[12px]">
                          <input type="checkbox" checked={voucherDraft.isActive} onChange={(e) => setVoucherDraft({ ...voucherDraft, isActive: e.target.checked })} className="accent-[#EE4D2D] w-3.5 h-3.5" />
                          Kích hoạt ngay
                        </label>

                        <div className="flex gap-2 pt-1">
                          <button onClick={() => setVoucherDraft(null)} disabled={savingVoucher} className="flex-1 border border-gray-200 py-2.5 rounded-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-60">Hủy</button>
                          <button onClick={saveVoucher} disabled={savingVoucher} className="flex-1 bg-[#EE4D2D] text-white py-2.5 rounded-sm font-bold disabled:opacity-60 flex items-center justify-center gap-1.5">
                            {savingVoucher ? 'Đang lưu...' : (<><Check size={15} /> Lưu Voucher</>)}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* TRANG ĐANG PHÁT TRIỂN */}
              {sellerPage === 'placeholder' && (
                <div className="bg-white rounded-sm border border-gray-200 p-16 text-center space-y-3">
                  <div className="flex justify-center text-gray-300"><Settings size={40} /></div>
                  <h3 className="font-bold text-gray-700">{placeholderLabel}</h3>
                  <p className="text-gray-400">Tính năng này đang được phát triển và sẽ sớm ra mắt.</p>
                  <button onClick={() => goSellerPage('overview')} className="mt-2 text-[#EE4D2D] font-medium hover:underline">Quay lại Tổng Quan</button>
                </div>
              )}
            </main>
          </div>
        </div>
      )}
    </div>
  );
}