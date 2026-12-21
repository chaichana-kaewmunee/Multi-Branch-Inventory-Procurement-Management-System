import { describe, expect, it } from 'vitest';

// AuditService & auth/service initialize config/db wrappers at import time;
// no network connection is made unless a query/transaction is executed.
process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgres://unit:unit@127.0.0.1:5432/unit_test';
process.env.SESSION_SECRET ??= 'unit-test-session-secret-must-be-at-least-32-chars';

const { createPurchaseOrder, MAX_PURCHASE_ORDER_ITEMS } = await import(
  '../../src/procurement/purchase-order-service.js'
);
const { purchaseOrderRoutes } = await import('../../src/routes/purchase-orders.js');

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-000000000002';
const SUPPLIER_ID = '00000000-0000-4000-8000-000000000003';
const WAREHOUSE_ID = '00000000-0000-4000-8000-000000000004';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000005';

function makeItems(count: number) {
  return Array.from({ length: count }, () => ({
    productId: PRODUCT_ID,
    orderedQuantity: 1,
    unitCost: 10,
  }));
}

describe('purchase order item bounds (unit)', () => {
  it('exports MAX_PURCHASE_ORDER_ITEMS as 100', () => {
    expect(MAX_PURCHASE_ORDER_ITEMS).toBe(100);
  });

  it('service rejects 0 items before opening a database transaction', async () => {
    const res = await createPurchaseOrder(ORG_ID, USER_ID, {
      supplierId: SUPPLIER_ID,
      warehouseId: WAREHOUSE_ID,
      items: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(422);
      expect(res.error.code).toBe('EMPTY_ITEMS');
    }
  });

  it('service rejects missing items before opening a database transaction', async () => {
    const res = await createPurchaseOrder(ORG_ID, USER_ID, {
      supplierId: SUPPLIER_ID,
      warehouseId: WAREHOUSE_ID,
      items: undefined as unknown as [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(422);
      expect(res.error.code).toBe('EMPTY_ITEMS');
    }
  });

  it('service rejects 101 items before opening a database transaction', async () => {
    const res = await createPurchaseOrder(ORG_ID, USER_ID, {
      supplierId: SUPPLIER_ID,
      warehouseId: WAREHOUSE_ID,
      items: makeItems(101),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(422);
      expect(res.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('service rejects 1000 items before opening a database transaction', async () => {
    const res = await createPurchaseOrder(ORG_ID, USER_ID, {
      supplierId: SUPPLIER_ID,
      warehouseId: WAREHOUSE_ID,
      items: makeItems(1000),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(422);
      expect(res.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it.each([
    ['0 items', { supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID, items: [] }],
    ['missing items', { supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID }],
    ['101 items', { supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID, items: makeItems(101) }],
    ['1000 items', { supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID, items: makeItems(1000) }],
  ])('HTTP route schema rejects %s with 422 before handler/DB', async (_label, payload) => {
    const res = await purchaseOrderRoutes.handle(
      new Request('http://localhost/api/v1/purchase-orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    );
    expect(res.status).toBe(422);
  });
});
