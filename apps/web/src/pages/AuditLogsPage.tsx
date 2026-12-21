import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, DataTable, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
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
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exporting, setExporting] = useState(false);
  const pushToast = useToastStore((s) => s.push);

  const params = new URLSearchParams({ page: String(page), limit: '25' });
  if (entityType) params.set('entityType', entityType);
  if (fromDate) params.set('from', new Date(fromDate).toISOString());
  if (toDate) params.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

  const logs = useQuery({
    queryKey: ['audit-logs', page, entityType, fromDate, toDate],
    queryFn: () =>
      apiRequest<{ items: AuditLogRow[]; total: number }>(`/api/v1/audit-logs?${params.toString()}`),
  });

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
    } catch {
      pushToast(t('errorGeneric'), 'danger');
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
            loading={reconcile.isPending}
            onClick={() => reconcile.mutate()}
          >
            Reconcile Ledger
          </Button>
          <Button size="sm" variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
            Export CSV (max 200)
          </Button>
          <select
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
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
          </select>
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
          />
        </div>
      </div>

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
    </section>
  );
}
