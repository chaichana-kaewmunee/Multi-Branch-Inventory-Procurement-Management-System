import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { openapi } from '@elysiajs/openapi';
import { env } from './env.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { catalogRoutes } from './routes/catalog.js';
import { supplierRoutes } from './routes/suppliers.js';
import { purchaseOrderRoutes } from './routes/purchase-orders.js';
import { goodsReceiptRoutes } from './routes/goods-receipts.js';
import { adjustmentRoutes, adjustmentV1Routes } from './routes/adjustments.js';
import { transferRoutes, transferV1Routes } from './routes/transfers.js';
import { stockCountRoutes } from './routes/stock-counts.js';
import { reportRoutes } from './routes/reports.js';
import { auditRoutes } from './routes/audit.js';
import { userApprovalRoutes } from './routes/users.js';
import { AuthError } from './auth/service.js';

const API_VERSION = process.env.npm_package_version ?? '1.0.0';
const SAFE_REQUEST_ID = /^[a-zA-Z0-9._-]{8,64}$/;
const requestIds = new WeakMap<Request, string>();

function resolveRequestId(request: Request): string {
  const existing = requestIds.get(request);
  if (existing) return existing;
  const incoming = request.headers.get('x-request-id')?.trim();
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
  requestIds.set(request, requestId);
  return requestId;
}

function observability() {
  return new Elysia()
    .derive({ as: 'global' }, ({ request, set }) => {
      const requestId = resolveRequestId(request);
      set.headers['X-Request-Id'] = requestId;
      return { requestId, startedAt: Date.now() };
    })
    .onAfterResponse({ as: 'global' }, ({ request, set, requestId, startedAt }) => {
      const url = new URL(request.url);
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'http_request',
          requestId,
          method: request.method,
          path: url.pathname,
          status: typeof set.status === 'number' ? set.status : 200,
          durationMs: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        }),
      );
    });
}

function securityHeaders(isProd: boolean, swaggerEnabled: boolean) {
  return new Elysia().onBeforeHandle({ as: 'global' }, ({ request, set }) => {
    const pathname = new URL(request.url).pathname;
    const isSwaggerDoc =
      swaggerEnabled && (pathname === '/api/docs' || pathname.startsWith('/api/docs/'));
    set.headers['X-Content-Type-Options'] = 'nosniff';
    set.headers['X-Frame-Options'] = 'DENY';
    set.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin';
    set.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()';
    set.headers['Content-Security-Policy'] = isSwaggerDoc
      ? "default-src 'self' https://unpkg.com https://cdn.jsdelivr.net; script-src 'self' 'unsafe-inline' https://unpkg.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://unpkg.com https://cdn.jsdelivr.net; img-src 'self' data: https://validator.swagger.io; frame-ancestors 'none'; base-uri 'self'"
      : "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
    if (isProd) {
      set.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains; preload';
    }
  });
}

export interface CreateAppOptions {
  enableSwagger?: boolean;
  isProd?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const isProd = options.isProd ?? env.nodeEnv === 'production';
  const swaggerEnabled =
    options.enableSwagger ?? (!isProd || process.env.ENABLE_SWAGGER === 'true');

  return new Elysia()
    .use(
      cors({
        origin: env.corsOrigins,
        credentials: true,
        allowedHeaders: [
          'Content-Type',
          'X-CSRF-Token',
          'X-Active-Organization',
          'X-Request-Id',
          'Idempotency-Key',
        ],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      }),
    )
    .use(observability())
    .use(securityHeaders(isProd, swaggerEnabled))
    .use(
      swaggerEnabled
        ? openapi({
            path: '/api/docs',
            specPath: '/api/docs/json',
            provider: 'swagger-ui',
            documentation: {
              openapi: '3.1.0',
              info: {
                title: 'StockFlow API',
                version: API_VERSION,
                description:
                  'Multi-Branch Inventory & Procurement Management System. ' +
                  'Authentication uses an HttpOnly `sf_session` cookie (issued by `POST /api/v1/auth/login`), ' +
                  'an `X-Active-Organization` UUID header for tenant context, and an `X-CSRF-Token` header on all mutating requests.',
              },
              tags: [
                { name: 'Health', description: 'Liveness and database readiness probes' },
                { name: 'Authentication', description: 'Registration, login, logout, session management' },
                { name: 'Users & Memberships', description: 'User approvals, unlock, role and branch access management' },
                { name: 'Catalog', description: 'Products, warehouses, units, and branches' },
                { name: 'Suppliers', description: 'Supplier master data' },
                { name: 'Purchase Orders', description: 'Purchase order creation and approval workflow' },
                { name: 'Goods Receipts', description: 'Receiving against approved purchase orders' },
                { name: 'Stock Adjustments', description: 'Manual inventory adjustments with Separation of Duties' },
                { name: 'Stock Transfers', description: 'Inter-warehouse stock transfer lifecycle' },
                { name: 'Stock Counts', description: 'Physical stocktaking and variance reconciliation' },
                { name: 'Reports', description: 'Dashboard KPIs, valuation, movements, low stock, aging, and CSV export' },
                { name: 'Audit & Notifications', description: 'Organization audit trail, ledger reconciliation, and notifications' },
              ],
              components: {
                securitySchemes: {
                  sessionCookie: {
                    type: 'apiKey',
                    in: 'cookie',
                    name: 'sf_session',
                    description: 'HttpOnly SameSite=Strict session cookie set by POST /api/v1/auth/login',
                  },
                  csrfHeader: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-CSRF-Token',
                    description: 'CSRF token returned by login / GET /api/v1/auth/me; required on POST, PATCH, PUT, DELETE',
                  },
                  activeOrg: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-Active-Organization',
                    description: 'Active organization UUID for multi-tenant scoping',
                  },
                },
                schemas: {
                  ErrorResponse: {
                    type: 'object',
                    required: ['success', 'error'],
                    properties: {
                      success: { type: 'boolean', enum: [false] },
                      error: {
                        type: 'object',
                        required: ['code', 'message'],
                        properties: {
                          code: { type: 'string' },
                          message: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          })
        : new Elysia(),
    )
    .onError({ as: 'global' }, ({ code, error, set, request }) => {
      const requestId = resolveRequestId(request);
      set.headers['X-Request-Id'] = requestId;
      if (error instanceof AuthError) {
        set.status = error.status;
        return { success: false, error: { code: error.code, message: error.message } };
      }
      if (code === 'NOT_FOUND') {
        set.status = 404;
        return { success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } };
      }
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'unhandled_error',
          requestId,
          code,
          message: error instanceof Error ? error.message : String(error),
          timestamp: new Date().toISOString(),
        }),
      );
      set.status = 500;
      return {
        success: false,
        error: { code: 'INTERNAL', message: 'Internal server error' },
      };
    })
    .use(healthRoutes)
    .use(authRoutes)
    .use(catalogRoutes)
    .use(supplierRoutes)
    .use(purchaseOrderRoutes)
    .use(goodsReceiptRoutes)
    .use(adjustmentRoutes)
    .use(adjustmentV1Routes)
    .use(transferRoutes)
    .use(transferV1Routes)
    .use(stockCountRoutes)
    .use(reportRoutes)
    .use(auditRoutes)
    .use(userApprovalRoutes)
    .get('/api/v1', () => ({ success: true, data: { service: 'stockflow-api', version: 'v1' } }));
}
