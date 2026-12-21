import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { getDb, closeDb } from '@stockflow/database';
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

function securityHeaders(isProd: boolean) {
  return new Elysia().onBeforeHandle({ as: 'global' }, ({ set }) => {
    set.headers['X-Content-Type-Options'] = 'nosniff';
    set.headers['X-Frame-Options'] = 'DENY';
    set.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin';
    set.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()';
    set.headers['Content-Security-Policy'] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
    if (isProd) {
      set.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains; preload';
    }
  });
}

const app = new Elysia()
  .use(cors({
    origin: env.corsOrigins,
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Active-Organization', 'X-Request-Id', 'Idempotency-Key'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  }))
  .use(observability())
  .use(securityHeaders(env.nodeEnv === 'production'))
  .onError({ as: 'global' }, ({ code, error, set, request }) => {
    const requestId = resolveRequestId(request);
    set.headers['X-Request-Id'] = requestId;
    if (error instanceof AuthError) {
      set.status = error.status;
      return { success: false, error: { code: error.code, message: error.message } };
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

// Ensure the shared database client exists at boot; failures surface immediately.
getDb();

const server = app.listen({ port: env.port, maxRequestBodySize: 1024 * 1024 });

console.log(`[api] listening on port ${env.port}`);

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function shutdown() {
  console.log('[api] shutting down…');
  server.stop();
  await closeDb();
  process.exit(0);
}
