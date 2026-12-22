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
    navInventory: 'คงเหลือและเคลื่อนไหว',
    navTransfers: 'โอนย้ายสินค้า',
    navStockCounts: 'ตรวจนับสต็อก',
    navAdjustments: 'ปรับปรุงสต็อก',
    adjustmentsSubtitle: 'สร้างและบันทึกการปรับยอดสต็อกเข้าสู่สมุดบัญชีคลังสินค้า',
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
    groupOverview: 'ภาพรวม',
    groupMasterData: 'ข้อมูลหลัก',
    groupProcurement: 'จัดซื้อ',
    groupWarehouseOps: 'ปฏิบัติการคลัง',
    groupGovernance: 'รายงานและตรวจสอบ',
    navSessions: 'เซสชันที่ใช้งาน',
    navUserApprovals: 'อนุมัติผู้ใช้งาน',
    navRolesAccess: 'สิทธิ์และสาขา',
    rolesAccessSubtitle: 'กำหนดบทบาท (Role) และสิทธิ์การเข้าถึงสาขาสำหรับสมาชิกในองค์กร',
    navAuditLogs: 'ประวัติการใช้งาน',
    auditLogsTitle: 'ประวัติการใช้งานระบบ (Audit Trail)',
    auditLogsSubtitle: 'ตรวจสอบบันทึกการเปลี่ยนแปลงและการเข้าถึงระบบย้อนหลัง',
    userApprovalsTitle: 'อนุมัติบัญชีผู้ใช้งาน',
    userApprovalsSubtitle: 'ตรวจสอบและอนุมัติสิทธิ์การเข้าใช้งานสำหรับบัญชีที่สมัครใหม่',
    registerPendingSuccess: 'สมัครสมาชิกเรียบร้อยแล้ว บัญชีของคุณอยู่ในสถานะ "รออนุมัติ" กรุณารอผู้ดูแลระบบยืนยันก่อนเข้าใช้งาน',
    statusPending: 'รออนุมัติ',
    statusActive: 'ใช้งานได้',
    statusRejected: 'ถูกปฏิเสธ',
    approve: 'อนุมัติ',
    reject: 'ปฏิเสธ',
    approvedEmailSent: 'อนุมัติบัญชีและส่งอีเมลแจ้งเตือนเรียบร้อยแล้ว',
    rejectedSuccess: 'ปฏิเสธบัญชีเรียบร้อยแล้ว',
    registerTitle: 'สมัครสมาชิก',
    registerSubtitle: 'สร้างบัญชีผู้ใช้ใหม่เพื่อเข้าใช้งานระบบ',
    displayName: 'ชื่อที่แสดง',
    confirmPassword: 'ยืนยันรหัสผ่าน',
    passwordMinHint: 'อย่างน้อย 12 ตัวอักษร',
    passwordNeedUpper: 'กรุณาใส่ตัวอักษรพิมพ์ใหญ่',
    passwordNeedLower: 'กรุณาใส่ตัวอักษรพิมพ์เล็ก',
    passwordNeedDigit: 'กรุณาใส่ตัวเลข',
    passwordNeedSpecial: 'กรุณาใส่อักขระพิเศษ',
    passwordMismatch: 'รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน',
    registerValidationError: 'กรุณากรอกข้อมูลและเงื่อนไขรหัสผ่านให้ครบถ้วน',
    createAccount: 'สร้างบัญชี',
    haveAccount: 'มีบัญชีอยู่แล้ว?',
    noAccount: 'ยังไม่มีบัญชี?',
    notifications: 'การแจ้งเตือน',
    markRead: 'อ่านแล้ว',
    noNotifications: 'ไม่มีการแจ้งเตือนใหม่',
    activeOrg: 'องค์กรที่ใช้งาน',
    openMenu: 'เปิดเมนูนำทาง',
    themeLight: 'โหมดสว่าง',
    themeDark: 'โหมดมืด',
    toggleTheme: 'สลับโหมดสีหน้าจอ',
    sessionsTitle: 'เซสชันที่เข้าสู่ระบบอยู่',
    revoke: 'ยกเลิกเซสชัน',
    createdAt: 'สร้างเมื่อ',
    expiresAt: 'หมดอายุ',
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
    navInventory: 'Inventory',
    navTransfers: 'Transfers',
    navStockCounts: 'Stock Counts',
    navAdjustments: 'Stock Adjustments',
    adjustmentsSubtitle: 'Create and post manual stock adjustments to the inventory ledger',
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
    groupOverview: 'Overview',
    groupMasterData: 'Master data',
    groupProcurement: 'Procurement',
    groupWarehouseOps: 'Warehouse ops',
    groupGovernance: 'Insights & governance',
    navSessions: 'Active sessions',
    navUserApprovals: 'User approvals',
    navRolesAccess: 'Roles & branches',
    rolesAccessSubtitle: 'Assign system roles and branch access scopes for organization members',
    navAuditLogs: 'Audit trail',
    auditLogsTitle: 'Audit trail',
    auditLogsSubtitle: 'Inspect historical system actions and document transitions',
    userApprovalsTitle: 'User account approvals',
    userApprovalsSubtitle: 'Review and approve newly registered accounts before they can sign in',
    registerPendingSuccess: 'Registration submitted. Your account is pending Admin approval before you can sign in.',
    statusPending: 'Pending',
    statusActive: 'Active',
    statusRejected: 'Rejected',
    approve: 'Approve',
    reject: 'Reject',
    approvedEmailSent: 'Account approved and notification email sent',
    rejectedSuccess: 'Account rejected',
    registerTitle: 'Create account',
    registerSubtitle: 'Register a new user account to access STOCKFLOW',
    displayName: 'Display name',
    confirmPassword: 'Confirm password',
    passwordMinHint: 'At least 12 characters',
    passwordNeedUpper: 'Please include an uppercase letter',
    passwordNeedLower: 'Please include a lowercase letter',
    passwordNeedDigit: 'Please include a number',
    passwordNeedSpecial: 'Please include a special character',
    passwordMismatch: 'Passwords do not match',
    registerValidationError: 'Please complete all fields and password requirements',
    createAccount: 'Create account',
    haveAccount: 'Already have an account?',
    noAccount: 'Need an account?',
    notifications: 'Notifications',
    markRead: 'Mark read',
    noNotifications: 'No notifications',
    activeOrg: 'Active organization',
    openMenu: 'Open navigation menu',
    themeLight: 'Light mode',
    themeDark: 'Dark mode',
    toggleTheme: 'Toggle display theme',
    sessionsTitle: 'Active sessions',
    revoke: 'Revoke',
    createdAt: 'Created',
    expiresAt: 'Expires',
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
