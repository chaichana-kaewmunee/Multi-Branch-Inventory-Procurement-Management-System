import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, Select, statusToBadgeVariant, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  unitId: string;
  unitCost: string;
  imageUrl?: string | null;
  variantAttributes?: Record<string, string> | null;
  binLocation?: string | null;
  status: string;
  createdAt: string;
}

interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
}

interface UnitRow {
  id: string;
  name: string;
  dimension: 'unit' | 'weight' | 'volume' | 'length' | 'time';
}

export function ProductsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canCreate = useHasPermission('product.create');
  const canUpdate = useHasPermission('product.update');
  const canDelete = useHasPermission('product.delete');

  const [tab, setTab] = useState<'products' | 'categories' | 'units'>('products');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ProductRow | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [unitCost, setUnitCost] = useState('0');
  const [imageUrl, setImageUrl] = useState('');
  const [binLocation, setBinLocation] = useState('');
  const [variantText, setVariantText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [catDrawerOpen, setCatDrawerOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryRow | null>(null);
  const [catName, setCatName] = useState('');
  const [catParentId, setCatParentId] = useState('');
  const [catError, setCatError] = useState<string | null>(null);

  const [unitDrawerOpen, setUnitDrawerOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<UnitRow | null>(null);
  const [unitName, setUnitName] = useState('');
  const [unitDimension, setUnitDimension] = useState<UnitRow['dimension']>('unit');
  const [unitError, setUnitError] = useState<string | null>(null);

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (search.trim()) params.set('search', search.trim());

  const products = useQuery({
    queryKey: ['products', search, page],
    queryFn: () => apiRequest<{ items: ProductRow[]; total: number }>(`/api/v1/products?${params.toString()}`),
  });

  const units = useQuery({
    queryKey: ['units'],
    queryFn: () => apiRequest<UnitRow[]>('/api/v1/units'),
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiRequest<CategoryRow[]>('/api/v1/categories'),
  });

  function parseVariantText(text: string): Record<string, string> | undefined {
    const entries = text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((pair) => {
        const idx = pair.indexOf(':');
        if (idx === -1) return null;
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        return k && v ? ([k, v] as const) : null;
      })
      .filter((x): x is readonly [string, string] => x !== null);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }

  const save = useMutation({
    mutationFn: () => {
      const variantAttributes = parseVariantText(variantText);
      if (editingId) {
        return apiRequest(`/api/v1/products/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            categoryId: categoryId || undefined,
            unitCost,
            imageUrl: imageUrl.trim() || null,
            binLocation: binLocation.trim() || null,
            variantAttributes: variantAttributes ?? null,
          }),
        });
      }
      return apiRequest('/api/v1/products', {
        method: 'POST',
        body: JSON.stringify({
          sku: sku.trim(),
          name: name.trim(),
          categoryId: categoryId || undefined,
          unitId: unitId || units.data?.[0]?.id,
          unitCost,
          imageUrl: imageUrl.trim() || undefined,
          binLocation: binLocation.trim() || undefined,
          variantAttributes,
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setEditingId(null);
      pushToast(editingId ? 'Product updated' : 'Product created', 'success');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeactivateTarget(null);
      pushToast('Product deactivated', 'success');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const saveCategory = useMutation({
    mutationFn: () => {
      if (editingCat) {
        return apiRequest(`/api/v1/categories/${editingCat.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: catName.trim(), parentId: catParentId || null }),
        });
      }
      return apiRequest('/api/v1/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName.trim(), parentId: catParentId || undefined }),
      });
    },
    onSuccess: () => {
      setCatError(null);
      setCatDrawerOpen(false);
      setEditingCat(null);
      pushToast(editingCat ? 'Category updated' : 'Category created', 'success');
      void qc.invalidateQueries({ queryKey: ['categories'] });
    },
    onError: (err) => {
      setCatError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const saveUnit = useMutation({
    mutationFn: () => {
      if (editingUnit) {
        return apiRequest(`/api/v1/units/${editingUnit.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: unitName.trim(), dimension: unitDimension }),
        });
      }
      return apiRequest('/api/v1/units', {
        method: 'POST',
        body: JSON.stringify({ name: unitName.trim(), dimension: unitDimension }),
      });
    },
    onSuccess: () => {
      setUnitError(null);
      setUnitDrawerOpen(false);
      setEditingUnit(null);
      pushToast(editingUnit ? 'Unit updated' : 'Unit created', 'success');
      void qc.invalidateQueries({ queryKey: ['units'] });
    },
    onError: (err) => {
      setUnitError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function startCreate() {
    setEditingId(null);
    setSku('');
    setName('');
    setCategoryId('');
    setUnitId(units.data?.[0]?.id ?? '');
    setUnitCost('0');
    setImageUrl('');
    setBinLocation('');
    setVariantText('');
    setFormError(null);
    setDrawerOpen(true);
  }

  function startEdit(p: ProductRow) {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setCategoryId(p.categoryId ?? '');
    setUnitId(p.unitId);
    setUnitCost(p.unitCost);
    setImageUrl(p.imageUrl ?? '');
    setBinLocation(p.binLocation ?? '');
    setVariantText(
      p.variantAttributes
        ? Object.entries(p.variantAttributes)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')
        : '',
    );
    setFormError(null);
    setDrawerOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || (!editingId && !sku.trim())) {
      setFormError('SKU and product name are required');
      return;
    }
    save.mutate();
  }

  const items = products.data?.items ?? [];
  const total = products.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navProducts')}</h1>
          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            {(['products', 'categories', 'units'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium capitalize ${tab === item ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'products' && (
            <>
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={`${t('sku')} / ${t('product')}...`}
                className="sf-focus-ring w-56 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-subtle)]"
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  downloadCsv(
                    `products-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['sku', 'name', 'unitCost', 'status', 'createdAt'],
                    items.map((p) => [p.sku, p.name, p.unitCost, p.status, p.createdAt]),
                  )
                }
                disabled={items.length === 0}
              >
                Export CSV
              </Button>
              {canCreate && (
                <Button size="sm" onClick={startCreate}>
                  + New Product
                </Button>
              )}
            </>
          )}
          {tab === 'categories' && canCreate && (
            <Button
              size="sm"
              onClick={() => {
                setEditingCat(null);
                setCatName('');
                setCatParentId('');
                setCatError(null);
                setCatDrawerOpen(true);
              }}
            >
              + New Category
            </Button>
          )}
          {tab === 'units' && canCreate && (
            <Button
              size="sm"
              onClick={() => {
                setEditingUnit(null);
                setUnitName('');
                setUnitDimension('unit');
                setUnitError(null);
                setUnitDrawerOpen(true);
              }}
            >
              + New Unit
            </Button>
          )}
        </div>
      </div>

      {tab === 'products' && (
        <DataTable
          rows={items}
          rowKey={(p) => p.id}
          loading={products.isLoading}
          error={products.isError ? products.error.message : null}
          onRetry={() => void products.refetch()}
          pagination={{ page, limit: 20, total, onPageChange: setPage }}
          columns={[
            {
              key: 'sku',
              header: t('sku'),
              render: (p) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{p.sku}</span>,
            },
            {
              key: 'name',
              header: t('product'),
              render: (p) => (
                <div className="flex items-center gap-2">
                  {p.imageUrl && (
                    <img
                      src={p.imageUrl}
                      alt={p.name}
                      className="h-7 w-7 rounded object-cover border border-[var(--border-hairline)]"
                    />
                  )}
                  <div>
                    <div className="font-medium text-[var(--ink-primary)]">{p.name}</div>
                    {(p.binLocation || (p.variantAttributes && Object.keys(p.variantAttributes).length > 0)) && (
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {p.binLocation ? `Bin: ${p.binLocation}` : ''}
                        {p.binLocation && p.variantAttributes ? ' · ' : ''}
                        {p.variantAttributes
                          ? Object.entries(p.variantAttributes)
                              .map(([k, v]) => `${k}:${v}`)
                              .join(', ')
                          : ''}
                      </div>
                    )}
                  </div>
                </div>
              ),
            },
            {
              key: 'unitCost',
              header: t('unitCost'),
              align: 'right',
              numeric: true,
              render: (p) => <span className="sf-tabular font-mono text-xs text-[var(--ink-muted)]">{p.unitCost}</span>,
            },
            {
              key: 'status',
              header: t('status'),
              render: (p) => <Badge variant={statusToBadgeVariant(p.status)}>{p.status}</Badge>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (p) => (
                <div className="inline-flex gap-1.5">
                  {canUpdate && (
                    <Button size="sm" variant="secondary" onClick={() => startEdit(p)}>
                      Edit
                    </Button>
                  )}
                  {canDelete && p.status === 'active' && (
                    <Button size="sm" variant="danger" onClick={() => setDeactivateTarget(p)}>
                      Deactivate
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === 'categories' && (
        <DataTable
          rows={categories.data ?? []}
          rowKey={(c) => c.id}
          loading={categories.isLoading}
          error={categories.isError ? categories.error.message : null}
          onRetry={() => void categories.refetch()}
          columns={[
            {
              key: 'name',
              header: 'Category Name',
              render: (c) => <span className="font-medium text-[var(--ink-primary)]">{c.name}</span>,
            },
            {
              key: 'parent',
              header: 'Parent',
              render: (c) => (
                <span className="text-xs text-[var(--ink-muted)]">
                  {c.parentId ? ((categories.data ?? []).find((p) => p.id === c.parentId)?.name ?? c.parentId.slice(0, 8)) : '—'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (c) =>
                canUpdate ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditingCat(c);
                      setCatName(c.name);
                      setCatParentId(c.parentId ?? '');
                      setCatError(null);
                      setCatDrawerOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      )}

      {tab === 'units' && (
        <DataTable
          rows={units.data ?? []}
          rowKey={(u) => u.id}
          loading={units.isLoading}
          error={units.isError ? units.error.message : null}
          onRetry={() => void units.refetch()}
          columns={[
            {
              key: 'name',
              header: 'Unit Name',
              render: (u) => <span className="font-medium text-[var(--ink-primary)]">{u.name}</span>,
            },
            {
              key: 'dimension',
              header: 'Dimension',
              render: (u) => <Badge variant="neutral">{u.dimension}</Badge>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (u) =>
                canUpdate ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditingUnit(u);
                      setUnitName(u.name);
                      setUnitDimension(u.dimension);
                      setUnitError(null);
                      setUnitDrawerOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingId ? 'Edit Product' : 'New Product'}
        subtitle={editingId ? sku : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="product-form" loading={save.isPending}>
              {editingId ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
          <Input
            label={`${t('sku')} *`}
            value={sku}
            disabled={Boolean(editingId)}
            onChange={(e) => setSku(e.target.value)}
            placeholder="SKU-001"
          />
          <Input
            label={`${t('product')} *`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Product name"
          />
          <Select
            label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">— None —</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            label="Unit"
            value={unitId || units.data?.[0]?.id || ''}
            disabled={Boolean(editingId)}
            onChange={(e) => setUnitId(e.target.value)}
          >
            {(units.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
          <Input
            type="number"
            min="0"
            step="0.001"
            label={t('unitCost')}
            value={unitCost}
            onChange={(e) => setUnitCost(e.target.value)}
          />
          <Input
            label="Bin / Shelf Location"
            value={binLocation}
            onChange={(e) => setBinLocation(e.target.value)}
            placeholder="A-01-03"
          />
          <Input
            label="Variant Attributes (key:value, comma-separated)"
            value={variantText}
            onChange={(e) => setVariantText(e.target.value)}
            placeholder="color: Black, size: L"
          />
          <Input
            type="url"
            label="Image URL"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://example.com/product.jpg"
          />
          {formError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {formError}
            </div>
          )}
        </form>
      </Drawer>

      <Drawer
        open={catDrawerOpen}
        onClose={() => setCatDrawerOpen(false)}
        title={editingCat ? 'Edit Category' : 'New Category'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCatDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="cat-form" loading={saveCategory.isPending}>
              {editingCat ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form
          id="cat-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!catName.trim()) {
              setCatError('Category name is required');
              return;
            }
            saveCategory.mutate();
          }}
          className="space-y-4"
        >
          <Input
            label="Category Name *"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            placeholder="Electronics"
          />
          <Select label="Parent Category" value={catParentId} onChange={(e) => setCatParentId(e.target.value)}>
            <option value="">— None —</option>
            {(categories.data ?? [])
              .filter((c) => c.id !== editingCat?.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
          {catError && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
              {catError}
            </div>
          )}
        </form>
      </Drawer>

      <Drawer
        open={unitDrawerOpen}
        onClose={() => setUnitDrawerOpen(false)}
        title={editingUnit ? 'Edit Unit' : 'New Unit'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setUnitDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="unit-form" loading={saveUnit.isPending}>
              {editingUnit ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form
          id="unit-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!unitName.trim()) {
              setUnitError('Unit name is required');
              return;
            }
            saveUnit.mutate();
          }}
          className="space-y-4"
        >
          <Input
            label="Unit Name *"
            value={unitName}
            onChange={(e) => setUnitName(e.target.value)}
            placeholder="pcs / kg / box"
          />
          <Select
            label="Dimension *"
            value={unitDimension}
            onChange={(e) => setUnitDimension(e.target.value as UnitRow['dimension'])}
          >
            {(['unit', 'weight', 'volume', 'length', 'time'] as const).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
          {unitError && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
              {unitError}
            </div>
          )}
        </form>
      </Drawer>

      <ConfirmDialog
        open={deactivateTarget !== null}
        title="Deactivate product"
        description={deactivateTarget ? `${deactivateTarget.sku} — ${deactivateTarget.name}` : ''}
        confirmLabel="Deactivate"
        loading={deactivate.isPending}
        onCancel={() => setDeactivateTarget(null)}
        onConfirm={() => {
          if (deactivateTarget) deactivate.mutate(deactivateTarget.id);
        }}
      />
    </div>
  );
}
