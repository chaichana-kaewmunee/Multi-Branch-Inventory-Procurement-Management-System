import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { openapi } from '@elysiajs/openapi';
import { env } from './env.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { catalogRoutes } from './routes/catalog.js';
import { supplierRoutes } from './routes/suppliers.js';
import { purchaseOrderRoutes } from './routes/purchase-orders.js';
import { purchaseRequisitionRoutes } from './routes/purchase-requisitions.js';
import { quarantineRoutes } from './routes/quarantine.js';
import { goodsReceiptRoutes } from './routes/goods-receipts.js';
import { adjustmentRoutes, adjustmentV1Routes } from './routes/adjustments.js';
import { transferRoutes, transferV1Routes } from './routes/transfers.js';
import { stockCountRoutes } from './routes/stock-counts.js';
import { reportRoutes } from './routes/reports.js';
import { auditRoutes } from './routes/audit.js';
import { inventoryRoutes } from './routes/inventory.js';
import { organizationRoutes } from './routes/organizations.js';
import { userApprovalRoutes } from './routes/users.js';
import { AuthError } from './auth/service.js';
import {
  API_QUICK_START_DESCRIPTION,
  enrichOpenApiSpec,
  ORDERED_TAGS,
  SWAGGER_UI_CUSTOM_CSS,
} from './openapi-metadata.js';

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
    .mapResponse({ as: 'global' }, async ({ request, responseValue }) => {
      if (!swaggerEnabled) return undefined;
      const pathname = new URL(request.url).pathname;
      if (pathname === '/api/docs/json') {
        if (responseValue instanceof Response) {
          const spec = (await responseValue.json()) as Record<string, unknown>;
          return new Response(JSON.stringify(enrichOpenApiSpec(spec)), {
            status: responseValue.status,
            headers: responseValue.headers,
          });
        }
        if (responseValue && typeof responseValue === 'object') {
          return new Response(JSON.stringify(enrichOpenApiSpec(responseValue as Record<string, unknown>)), {
            headers: { 'content-type': 'application/json; charset=utf-8' },
          });
        }
      }
      return undefined;
    })
    .use(
      swaggerEnabled
        ? new Elysia()
            .use(
              openapi({
                path: '/api/docs/_ui',
                specPath: '/api/docs/json',
                provider: 'swagger-ui',
                documentation: {
                  openapi: '3.1.0',
                  info: {
                    title: 'StockFlow API',
                    version: API_VERSION,
                    description: API_QUICK_START_DESCRIPTION,
                  },
                  tags: [...ORDERED_TAGS],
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
              }),
            )
            .get(
              '/api/docs',
              () =>
                new Response(
                  `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>StockFlow API — Swagger UI</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" crossorigin="anonymous" referrerpolicy="no-referrer" />
  ${SWAGGER_UI_CUSTOM_CSS}
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js" crossorigin="anonymous" referrerpolicy="no-referrer"></script>
  <script>
    window.onload = () => {
      window.ui = SwaggerUIBundle({
        dom_id: "#swagger-ui",
        url: "/api/docs/json",
        filter: true,
        docExpansion: "none",
        defaultModelsExpandDepth: -1,
        persistAuthorization: true,
        displayRequestDuration: true
      });
    };
  </script>
</body>
</html>`,
                  { headers: { 'content-type': 'text/html; charset=utf-8' } },
                ),
              { detail: { hide: true } },
            )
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
    .use(purchaseRequisitionRoutes)
    .use(quarantineRoutes)
    .use(goodsReceiptRoutes)
    .use(adjustmentRoutes)
    .use(adjustmentV1Routes)
    .use(transferRoutes)
    .use(transferV1Routes)
    .use(stockCountRoutes)
    .use(reportRoutes)
    .use(auditRoutes)
    .use(inventoryRoutes)
    .use(organizationRoutes)
    .use(userApprovalRoutes)
    .get('/api/v1', () => ({ success: true, data: { service: 'stockflow-api', version: 'v1' } }));
}
