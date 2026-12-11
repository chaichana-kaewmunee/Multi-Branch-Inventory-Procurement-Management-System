import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface SupplierRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
}

export function SuppliersPage() {
  const t = useT();
  const qc = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ items: SupplierRow[]; total: number } | SupplierRow[]>('/api/v1/suppliers'),
  });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      };
      if (editingId) {
        return apiRequest(`/api/v1/suppliers/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/v1/suppliers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setShowForm(false);
      setEditingId(null);
      setName('');
      setEmail('');
      setPhone('');
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/suppliers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function startCreate() {
    setEditingId(null);
    setName('');
    setEmail('');
    setPhone('');
    setShowForm(true);
  }

  function startEdit(s: SupplierRow) {
    setEditingId(s.id);
    setName(s.name);
    setEmail(s.email ?? '');
    setPhone(s.phone ?? '');
    setShowForm(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setActionError('Supplier name is required');
      return;
    }
    save.mutate();
  }

  const items = Array.isArray(suppliers.data) ? suppliers.data : (suppliers.data?.items ?? []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navSuppliers')}</h1>
        <button
          type="button"
          onClick={startCreate}
          className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
        >
          + New Supplier
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Supplier name *"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={save.isPending}
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
            >
              {editingId ? 'Save Changes' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
          {actionError}
        </div>
      )}

      {suppliers.isLoading ? (
        <LoadingState />
      ) : suppliers.isError ? (
        <ErrorState message={suppliers.error.message} onRetry={() => void suppliers.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">{t('navSuppliers')}</th>
                <th className="px-4 py-2.5">{t('email')}</th>
                <th className="px-4 py-2.5">Phone</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-medium text-[var(--ink-primary)]">{s.name}</td>
                  <td className="px-4 py-2.5 text-[var(--ink-muted)]">{s.email ?? '—'}</td>
                  <td className="px-4 py-2.5 text-[var(--ink-muted)]">{s.phone ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        s.isActive ? 'border border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-ink)] font-medium' : 'bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {s.isActive ? 'active' : 'inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(s)}
                        className="rounded border border-[var(--border-strong)] px-2.5 py-1 text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Edit
                      </button>
                      {s.isActive && (
                        <button
                          type="button"
                          disabled={deactivate.isPending}
                          onClick={() => deactivate.mutate(s.id)}
                          className="rounded border border-[var(--status-danger-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] disabled:opacity-40"
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
