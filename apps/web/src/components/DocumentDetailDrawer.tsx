import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from './AsyncState';
import { Badge, Button, Drawer, statusToBadgeVariant } from './ui';
import { apiRequest } from '../lib/api';

interface DocumentDetailDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  endpoint: string | null;
}

interface GenericDocument {
  id?: string;
  documentNo?: string;
  referencePeriod?: string;
  status?: string;
  createdAt?: string;
  receivedAt?: string;
  notes?: string | null;
  items?: Array<Record<string, unknown>>;
}

function normalizeDocument(raw: GenericDocument | undefined): GenericDocument | undefined {
  if (!raw) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.grn && typeof r.grn === 'object') {
    return { ...(r.grn as GenericDocument), items: Array.isArray(r.items) ? (r.items as Array<Record<string, unknown>>) : [] };
  }
  if (r.stockCount && typeof r.stockCount === 'object') {
    return { ...(r.stockCount as GenericDocument), items: Array.isArray(r.items) ? (r.items as Array<Record<string, unknown>>) : [] };
  }
  return raw;
}

export function DocumentDetailDrawer({ open, onClose, title, endpoint }: DocumentDetailDrawerProps) {
  const detail = useQuery({
    queryKey: ['document-detail', endpoint],
    queryFn: () => apiRequest<GenericDocument>(endpoint!),
    enabled: open && Boolean(endpoint),
  });

  const doc = normalizeDocument(detail.data);
  const items = Array.isArray(doc?.items) ? doc.items : [];

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={title}
      subtitle={doc?.documentNo ?? doc?.referencePeriod ?? undefined}
      widthClassName="max-w-xl"
      headerActions={
        doc ? (
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            🖨 Print / PDF
          </Button>
        ) : undefined
      }
    >
      {detail.isLoading ? (
        <LoadingState />
      ) : detail.isError ? (
        <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
      ) : !doc ? (
        <EmptyState />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs">
            <div>
              <div className="text-[var(--ink-muted)]">Document / Period</div>
              <div className="mt-0.5 font-mono font-medium text-[var(--ink-primary)]">
                {doc.documentNo ?? doc.referencePeriod ?? doc.id?.slice(0, 8)}
              </div>
            </div>
            <div>
              <div className="text-[var(--ink-muted)]">Status</div>
              <div className="mt-0.5">
                {doc.status ? <Badge variant={statusToBadgeVariant(doc.status)}>{doc.status}</Badge> : '—'}
              </div>
            </div>
            <div>
              <div className="text-[var(--ink-muted)]">Timestamp</div>
              <div className="sf-tabular mt-0.5 text-[var(--ink-primary)]">
                {doc.createdAt || doc.receivedAt
                  ? new Date((doc.createdAt ?? doc.receivedAt)!).toLocaleString()
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[var(--ink-muted)]">Line Items</div>
              <div className="sf-tabular mt-0.5 font-semibold text-[var(--ink-primary)]">{items.length}</div>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Line Items
            </h3>
            {items.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)]">
                    <tr>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Unit Cost / Variance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {items.map((item, idx) => {
                      const prodLabel =
                        (item.sku as string | undefined) ??
                        (item.productName as string | undefined) ??
                        (typeof item.productId === 'string' ? `${item.productId.slice(0, 8)}…` : `#${idx + 1}`);
                      const qtyVal =
                        item.orderedQuantity ??
                        item.receivedQuantity ??
                        item.quantity ??
                        item.countedQuantity ??
                        item.systemQuantity ??
                        '—';
                      const secondary =
                        item.unitCost !== undefined
                          ? String(item.unitCost)
                          : item.estimatedUnitCost !== undefined
                            ? String(item.estimatedUnitCost)
                            : item.variance !== undefined
                              ? String(item.variance)
                              : item.damagedQuantity !== undefined
                                ? `dmg: ${String(item.damagedQuantity)}`
                                : '—';
                      return (
                        <tr key={String(item.id ?? idx)} className="hover:bg-[var(--bg-surface-hover)]">
                          <td className="px-3 py-2 font-mono text-[var(--ink-primary)]">{prodLabel}</td>
                          <td className="sf-tabular px-3 py-2 text-right font-mono font-medium text-[var(--ink-primary)]">
                            {String(qtyVal)}
                          </td>
                          <td className="sf-tabular px-3 py-2 text-right font-mono text-[var(--ink-muted)]">
                            {secondary}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}
