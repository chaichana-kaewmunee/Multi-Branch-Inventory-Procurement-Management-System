import { create } from 'zustand';

export type Locale = 'th' | 'en';

const STORAGE_KEY = 'stockflow_locale';

function syncDocumentLang(locale: Locale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

function initialLocale(): Locale {
  let locale: Locale = 'th';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'th' || saved === 'en') locale = saved;
  } catch {
    // ignore storage errors
  }
  syncDocumentLang(locale);
  return locale;
}

const dict = {
  th: {
    appTitle: 'STOCKFLOW',
    appSubtitle: 'ระบบจัดการคลังสินค้าและจัดซื้อหลายสาขา',
    navDashboard: 'แดชบอร์ด',
    navProducts: 'สินค้า',
    navWarehouses: 'คลังสินค้า',
    navSuppliers: 'ผู้ขาย',
    navPurchaseOrders: 'ใบสั่งซื้อ (PO)',
    navGoodsReceipts: 'ใบรับสินค้า (GRN)',
    navTransfers: 'โอนย้ายสินค้า',
    navStockCounts: 'ตรวจนับสต็อก',
    navReports: 'รายงาน',
    loginTitle: 'เข้าสู่ระบบ',
    loginSubtitle: 'กรอกอีเมลและรหัสผ่านเพื่อเข้าใช้งาน',
    email: 'อีเมล',
    password: 'รหัสผ่าน',
    signIn: 'เข้าสู่ระบบ',
    signingIn: 'กำลังเข้าสู่ระบบ...',
    signOut: 'ออกจากระบบ',
    loading: 'กำลังโหลดข้อมูล...',
    empty: 'ไม่พบข้อมูล',
    emptyDescription: 'ยังไม่มีรายการในหน้านี้',
    errorGeneric: 'เกิดข้อผิดพลาดในการโหลดข้อมูล',
    retry: 'ลองใหม่',
    exportCsv: 'ส่งออก CSV',
    kpiActiveProducts: 'สินค้าที่ใช้งาน',
    kpiActiveWarehouses: 'คลังสินค้าที่ใช้งาน',
    kpiTotalStockUnits: 'ยอดสต็อกรวม (หน่วย)',
    kpiOpenPurchaseOrders: 'PO ที่เปิดอยู่',
    kpiPendingTransfers: 'โอนย้ายรอดำเนินการ',
    kpiLowStockItems: 'สินค้าใกล้หมด',
    kpiTotalMovements: 'รายการเคลื่อนไหวทั้งหมด',
    lowStockTitle: 'รายการสินค้าใกล้หมด',
    valuationTitle: 'สรุปมูลค่าคงคลัง',
    totalValue: 'มูลค่ารวม',
    sku: 'รหัสสินค้า (SKU)',
    product: 'สินค้า',
    warehouse: 'คลัง',
    quantity: 'จำนวน',
    unitCost: 'ต้นทุนต่อหน่วย',
    status: 'สถานะ',
    actions: 'จัดการ',
    filter: 'กรองข้อมูล',
    all: 'ทั้งหมด',
    previous: 'ก่อนหน้า',
    next: 'ถัดไป',
    page: 'หน้า',
    showingRecords: 'แสดงรายการ',
    ofTotal: 'จากทั้งหมด',
    close: 'ปิด',
    cancel: 'ยกเลิก',
    confirm: 'ยืนยัน',
    processing: 'กำลังดำเนินการ...',
    reasonLabel: 'เหตุผล',
    reasonPlaceholder: 'ระบุเหตุผล...',
    reasonRequired: 'กรุณาระบุเหตุผล',
    dismissNotification: 'ปิดการแจ้งเตือน',
    comingSoonNote: 'พร้อมเชื่อมต่อ API แล้ว',
  },
  en: {
    appTitle: 'STOCKFLOW',
    appSubtitle: 'Multi-Branch Inventory & Procurement',
    navDashboard: 'Dashboard',
    navProducts: 'Products',
    navWarehouses: 'Warehouses',
    navSuppliers: 'Suppliers',
    navPurchaseOrders: 'Purchase Orders',
    navGoodsReceipts: 'Goods Receipts',
    navTransfers: 'Transfers',
    navStockCounts: 'Stock Counts',
    navReports: 'Reports',
    loginTitle: 'Sign in',
    loginSubtitle: 'Enter your email and password to continue',
    email: 'Email',
    password: 'Password',
    signIn: 'Sign in',
    signingIn: 'Signing in...',
    signOut: 'Sign out',
    loading: 'Loading...',
    empty: 'No records found',
    emptyDescription: 'There are no items to display yet.',
    errorGeneric: 'Failed to load data',
    retry: 'Retry',
    exportCsv: 'Export CSV',
    kpiActiveProducts: 'Active Products',
    kpiActiveWarehouses: 'Active Warehouses',
    kpiTotalStockUnits: 'Total Stock Units',
    kpiOpenPurchaseOrders: 'Open Purchase Orders',
    kpiPendingTransfers: 'Pending Transfers',
    kpiLowStockItems: 'Low Stock Items',
    kpiTotalMovements: 'Total Movements',
    lowStockTitle: 'Low Stock Items',
    valuationTitle: 'Inventory Valuation Summary',
    totalValue: 'Total Value',
    sku: 'SKU',
    product: 'Product',
    warehouse: 'Warehouse',
    quantity: 'Quantity',
    unitCost: 'Unit Cost',
    status: 'Status',
    actions: 'Actions',
    filter: 'Filter',
    all: 'All',
    previous: 'Previous',
    next: 'Next',
    page: 'Page',
    showingRecords: 'Showing',
    ofTotal: 'of',
    close: 'Close',
    cancel: 'Cancel',
    confirm: 'Confirm',
    processing: 'Processing...',
    reasonLabel: 'Reason',
    reasonPlaceholder: 'Enter a reason...',
    reasonRequired: 'Reason is required',
    dismissNotification: 'Dismiss notification',
    comingSoonNote: 'Connected to live API',
  },
} as const;

export type TranslationKey = keyof typeof dict.en;

interface I18nState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
}

export const useI18nStore = create<I18nState>((set, get) => ({
  locale: initialLocale(),
  setLocale: (locale) => {
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // ignore
    }
    syncDocumentLang(locale);
    set({ locale });
  },
  toggleLocale: () => {
    const next: Locale = get().locale === 'th' ? 'en' : 'th';
    get().setLocale(next);
  },
}));

export function useT() {
  const locale = useI18nStore((s) => s.locale);
  return (key: TranslationKey) => dict[locale][key];
}
