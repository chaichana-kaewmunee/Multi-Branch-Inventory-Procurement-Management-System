/** Document status enums shared across API, database and web. */

export const DOCUMENT_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'partially_received',
  'received',
  'dispatched',
  'in_transit',
  'cancelled',
  'rejected',
  'completed',
  'posted',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const STOCK_MOVEMENT_TYPES = [
  'purchase_receipt',
  'sales_issue',
  'transfer_out',
  'transfer_in',
  'adjustment_in',
  'adjustment_out',
  'count_adjustment',
  'damage',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const PRODUCT_STATUS = ['active', 'inactive'] as const;
export type ProductStatus = (typeof PRODUCT_STATUS)[number];

export const ORGANIZATION_STATUS = ['active', 'suspended'] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUS)[number];

export const UNIT_DIMENSION = [
  'unit',
  'weight',
  'volume',
  'length',
  'time',
] as const;
export type UnitDimension = (typeof UNIT_DIMENSION)[number];

/** Standard API error codes (see docs/05-API.md §7). */
export const API_ERROR_CODES = [
  // generic
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
  // security
  'SESSION_EXPIRED',
  'CSRF_FAILED',
  // domain
  'INSUFFICIENT_STOCK',
  'NEGATIVE_STOCK',
  'DUPLICATE_SKU',
  'DUPLICATE_REQUEST',
  'INVALID_STATE_TRANSITION',
  'SELF_APPROVAL_NOT_ALLOWED',
  'OVER_RECEIVING_NOT_ALLOWED',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Standard success envelope (see docs/05-API.md §7). */
export type ApiResponse<T> = {
  success: true;
  data: T;
};

/** Standard error envelope (see docs/05-API.md §7). */
export type ApiErrorBody = {
  success: false;
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
};

/** Extract the data payload from a standard response envelope. */
export function unwrap<T>(response: ApiResponse<T>): T {
  return response.data;
}
