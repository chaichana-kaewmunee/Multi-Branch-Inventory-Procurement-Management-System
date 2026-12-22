import { describe, expect, it } from 'vitest';

// Initialize env fallbacks before importing createApp() in unit-test mode (no DB connection made).
process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgres://unit:unit@127.0.0.1:5432/unit_test';
process.env.SESSION_SECRET ??= 'unit-test-session-secret-must-be-at-least-32-chars';

const { createApp } = await import('../../src/app.js');

describe('Swagger / OpenAPI documentation', () => {
  const devApp = createApp({ enableSwagger: true, isProd: false });
  const prodApp = createApp({ enableSwagger: false, isProd: true });

  it('serves Swagger UI HTML at GET /api/docs when enabled', async () => {
    const res = await devApp.handle(new Request('http://localhost/api/docs'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type') ?? '').toContain('text/html');
    const html = await res.text();
    expect(html.toLowerCase()).toContain('swagger');
    expect(html).toContain('url: "/api/docs/json"');
  });

  it('serves valid OpenAPI 3.x JSON at GET /api/docs/json with metadata, security schemes, and all core route prefixes', async () => {
    const res = await devApp.handle(new Request('http://localhost/api/docs/json'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type') ?? '').toContain('application/json');

    const spec = (await res.json()) as {
      openapi: string;
      info: { title: string; version: string; description: string };
      paths: Record<string, Record<string, unknown>>;
      components?: {
        securitySchemes?: Record<string, unknown>;
        schemas?: Record<string, unknown>;
      };
    };

    expect(spec.openapi).toMatch(/^3\.(0|1)\./);
    expect(spec.info.title).toBe('StockFlow API');
    expect(spec.info.description).toContain('Multi-Branch Inventory & Procurement Management System');

    // Security schemes match actual cookie + CSRF + org-header auth
    expect(spec.components?.securitySchemes).toHaveProperty('sessionCookie');
    expect(spec.components?.securitySchemes).toHaveProperty('csrfHeader');
    expect(spec.components?.securitySchemes).toHaveProperty('activeOrg');
    expect(spec.components?.schemas).toHaveProperty('ErrorResponse');

    // Verify all 12 registered route modules are present in OpenAPI paths
    const normalizedPaths = Object.keys(spec.paths).map((p) => (p.length > 1 ? p.replace(/\/$/, '') : p));
    const expectedPrefixes = [
      '/health',
      '/health/ready',
      '/api/v1/auth/login',
      '/api/v1/auth/register',
      '/api/v1/auth/logout',
      '/api/v1/auth/me',
      '/api/v1/organizations',
      '/api/v1/users',
      '/api/v1/users/invite',
      '/api/v1/products',
      '/api/v1/categories',
      '/api/v1/units',
      '/api/v1/branches',
      '/api/v1/warehouses',
      '/api/v1/suppliers',
      '/api/v1/purchase-orders',
      '/api/v1/goods-receipts',
      '/api/v1/inventory/balances',
      '/api/v1/inventory/movements',
      '/api/v1/adjustments',
      '/api/v1/transfers',
      '/api/v1/stock-counts',
      '/api/v1/reports/dashboard',
      '/api/v1/audit-logs',
      '/api/v1/audit/reconcile',
    ];
    for (const expected of expectedPrefixes) {
      expect(normalizedPaths, `Expected OpenAPI spec to document ${expected}`).toContain(expected);
    }

    // Never expose secrets or credentials in the generated OpenAPI document
    const serialized = JSON.stringify(spec);
    expect(serialized).not.toContain(process.env.SESSION_SECRET!);
    expect(serialized).not.toContain('postgres://unit:unit');

    // Every operation must belong to a real module tag (zero 'default' tags) and have a summary
    for (const [p, ops] of Object.entries(spec.paths)) {
      for (const [m, rawOp] of Object.entries(ops)) {
        const op = rawOp as { tags?: string[]; summary?: string; deprecated?: boolean };
        expect(op.tags && op.tags.length > 0, `${m.toUpperCase()} ${p} missing tags`).toBe(true);
        expect(op.tags, `${m.toUpperCase()} ${p} must not use default tag`).not.toContain('default');
        expect(op.summary && op.summary.length > 0, `${m.toUpperCase()} ${p} missing summary`).toBe(true);
        if (p.startsWith('/inventory/')) {
          expect(op.deprecated, `Legacy ${m.toUpperCase()} ${p} must be marked deprecated`).toBe(true);
        }
      }
    }
  });

  it('disables /api/docs and /api/docs/json in production by default (404)', async () => {
    const uiRes = await prodApp.handle(new Request('http://localhost/api/docs'));
    expect(uiRes.status).toBe(404);

    const jsonRes = await prodApp.handle(new Request('http://localhost/api/docs/json'));
    expect(jsonRes.status).toBe(404);
  });

  it('does not bypass authentication or RBAC on protected endpoints when Swagger is enabled', async () => {
    const auditRes = await devApp.handle(new Request('http://localhost/api/v1/audit-logs'));
    expect(auditRes.status).toBe(401);

    const poRes = await devApp.handle(new Request('http://localhost/api/v1/purchase-orders'));
    expect(poRes.status).toBe(401);

    // Strict CSP remains enforced on API routes even when Swagger is enabled
    expect(auditRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
  });
});
