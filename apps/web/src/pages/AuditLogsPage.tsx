import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, DataTable, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useAuthStore } from '../lib/auth';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface AuditLogRow {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
}

export function AuditLogsPage() {
  const t = useT();
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [userId, setUserId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exporting, setExporting] = useState(false);
  const pushToast = useToastStore((s) => s.push);

  const user = useAuthStore((s) => s.user);
  const activeOrgId = useAuthStore((s) => s.activeOrganizationId);
  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);

  // Server-derived capability flags from /api/v1/auth/me (fall back to API enforcement when undefined)
  const hasAuditReadPerm = activeOrg?.permissions ? activeOrg.permissions.includes('audit.read') : true;
  const serverAllowsAuditLogs = activeOrg?.canReadAuditLogs ?? hasAuditReadPerm;
  const serverAllowsReconcile = activeOrg?.canReconcileAudit ?? hasAuditReadPerm;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const params = new URLSearchParams({ page: String(page), limit: '25' });
  if (entityType) params.set('entityType', entityType);
  if (UUID_RE.test(entityId.trim())) params.set('entityId', entityId.trim());
  if (UUID_RE.test(userId.trim())) params.set('userId', userId.trim());
  if (fromDate) params.set('from', new Date(fromDate).toISOString());
  if (toDate) params.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

  const logs = useQuery({
    queryKey: ['audit-logs', activeOrgId, page, entityType, entityId, userId, fromDate, toDate],
    queryFn: () =>
      apiRequest<{ items: AuditLogRow[]; total: number }>(`/api/v1/audit-logs?${params.toString()}`),
    enabled: Boolean(activeOrgId) && serverAllowsAuditLogs,
    retry: false,
  });

  const isForbidden =
    !serverAllowsAuditLogs ||
    (logs.isError && logs.error instanceof ApiClientError && logs.error.status === 403);

  const forbiddenMessage = !hasAuditReadPerm
    ? 'Permission denied: your role does not grant audit.read access in this organization.'
    : !serverAllowsAuditLogs
      ? 'Org-wide access (owner role or access to all organization branches) is required to view organization-wide audit logs. You can still reconcile ledger balances for your assigned branch scope.'
      : logs.isError
        ? logs.error.message
        : null;

  const canReconcile =
    serverAllowsReconcile &&
    !(logs.isError && logs.error instanceof ApiClientError && logs.error.message === 'Permission denied');

  const canExportCsv =
    !isForbidden && !logs.isLoading && !logs.isError && (logs.data?.items.length ?? 0) > 0;

  const reconcile = useMutation({
    mutationFn: () =>
      apiRequest<{ totalRows: number; mismatches: number }>('/api/v1/audit/reconcile', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      if (res.mismatches === 0) {
        pushToast(`Ledger reconciled cleanly (${res.totalRows} balance rows verified)`, 'success');
      } else {
        pushToast(`Ledger reconciliation found ${res.mismatches} mismatch(es) across ${res.totalRows} rows`, 'danger');
      }
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  async function exportCsv() {
    setExporting(true);
    try {
      const p = new URLSearchParams(params);
      p.set('page', '1');
      p.set('limit', '200');
      const res = await apiRequest<{ items: AuditLogRow[] }>(`/api/v1/audit-logs?${p.toString()}`);
      downloadCsv(
        `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
        ['createdAt', 'action', 'entityType', 'entityId', 'userId'],
        res.items.map((r) => [r.createdAt, r.action, r.entityType, r.entityId, r.userId]),
      );
    } catch (err) {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
            {t('auditLogsTitle')}
          </h1>
          <p className="text-xs text-[var(--ink-muted)]">{t('auditLogsSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={!canReconcile}
            loading={reconcile.isPending}
            onClick={() => reconcile.mutate()}
          >
            Reconcile Ledger
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!canExportCsv}
            loading={exporting}
            onClick={() => void exportCsv()}
          >
            Export CSV (max 200)
          </Button>
          <select
            aria-label="Entity type"
            disabled={isForbidden}
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] disabled:opacity-60"
          >
            <option value="">{t('all')} — Entity</option>
            <option value="user">user</option>
            <option value="session">session</option>
            <option value="product">product</option>
            <option value="warehouse">warehouse</option>
            <option value="supplier">supplier</option>
            <option value="purchase_order">purchase_order</option>
            <option value="goods_receipt">goods_receipt</option>
            <option value="stock_transfer">stock_transfer</option>
            <option value="stock_count">stock_count</option>
            <option value="inventory_adjustment">inventory_adjustment</option>
            <option value="membership">membership</option>
          </select>
          <input
            type="text"
            aria-label="Entity ID (UUID)"
            placeholder="Entity UUID..."
            disabled={isForbidden}
            value={entityId}
            onChange={(e) => {
              setEntityId(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring w-36 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
          <input
            type="text"
            aria-label="User ID (UUID)"
            placeholder="User UUID..."
            disabled={isForbidden}
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring w-36 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
          <input
            type="date"
            aria-label="From date"
            disabled={isForbidden}
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
          <input
            type="text"
            aria-label="Entity ID (UUID)"
            placeholder="Entity UUID..."
            disabled={isForbidden}
            value={entityId}
            onChange={(e) => {
              setEntityId(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring w-36 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
          <input
            type="text"
            aria-label="User ID (UUID)"
            placeholder="User UUID..."
            disabled={isForbidden}
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring w-36 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
          <input
            type="date"
            aria-label="To date"
            disabled={isForbidden}
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)] disabled:opacity-60"
          />
        </div>
      </div>

      {serverAllowsAuditLogs ? (
        <DataTable
          rows={logs.data?.items ?? []}
          rowKey={(r) => r.id}
          loading={logs.isLoading}
          error={logs.isError ? logs.error.message : null}
          onRetry={() => void logs.refetch()}
          pagination={{ page, limit: 25, total: logs.data?.total ?? 0, onPageChange: setPage }}
          columns={[
            {
              key: 'createdAt',
              header: t('createdAt'),
              render: (r) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(r.createdAt).toLocaleString()}</span>,
            },
            {
              key: 'action',
              header: 'Action',
              render: (r) => <Badge variant="info">{r.action}</Badge>,
            },
            {
              key: 'entityType',
              header: 'Entity',
              render: (r) => <span className="font-mono text-xs text-[var(--ink-primary)]">{r.entityType}</span>,
            },
            {
              key: 'entityId',
              header: 'Entity ID',
              render: (r) => <span className="font-mono text-xs text-[var(--ink-muted)]">{r.entityId.slice(0, 8)}…</span>,
            },
            {
              key: 'userId',
              header: 'User ID',
              render: (r) => <span className="font-mono text-xs text-[var(--ink-muted)]">{r.userId.slice(0, 8)}…</span>,
            },
          ]}
        />
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-xs text-[var(--ink-muted)]">
          {forbiddenMessage}
        </div>
      )}
    </section>
  );
}
