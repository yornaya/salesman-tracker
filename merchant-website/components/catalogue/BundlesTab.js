import { useEffect, useState, useRef, useMemo, Fragment } from 'react';
import toast from 'react-hot-toast';
import Pagination from '../Pagination';
import SortableTh from '../SortableTh';
import { bundleAPI, inventoryAPI, serviceAPI } from '../../services/api';
import { formatDateTime } from '../../lib/datetime';
import { previewBundlePrice, PRICING_MODES } from '../../lib/bundlePricing';
import groupByCategory from '../../lib/groupByCategory';
import CategoryHeaderRow from './CategoryHeaderRow';

const ITEMS_PER_PAGE = 10;
// Matches the server's MAX_LIMIT — the pickers ask for one bounded page.
const PICKER_LIMIT = 200;

// Category is not a column. Every row sits under a banner naming its category,
// so printing it again in a cell says the same thing twice — and it is the
// grouping, not something the table can be ordered by.
//
// Price and Buildable are computed rather than stored — the server orders by
// them with correlated subqueries — but from here they behave like any other
// sortable column. Contents is listed only to hold its place in the header.
const COLUMNS = [
  { key: 'bundle_name', label: 'Bundle' },
  { key: 'last_updated', label: 'Last Updated' },
  { key: 'contents', label: 'Contents', sortable: false },
  { key: 'price', label: 'Price' },
  { key: 'buildable', label: 'Buildable' },
];

const EMPTY = {
  bundleName: '',
  category: '',
  description: '',
  pricingMode: 'discount_percent',
  discountPercent: '10',
  discountFlat: '',
  fixedPrice: '',
};

/**
 * Bundles: parts and labour sold together at a set price.
 *
 * The price shown here is a preview only — the server recomputes it from live
 * component prices on every read, so a bundle can never drift away from what
 * is actually in it.
 */
export default function BundlesTab() {
  const [bundles, setBundles] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'bundle_name', dir: 'asc' });
  const searchDebounce = useRef(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  // [{ kind, id, name, unitPrice, quantity }]
  const [picked, setPicked] = useState([]);
  const [products, setProducts] = useState([]);
  const [services, setServices] = useState([]);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [expanded, setExpanded] = useState(null);

  // Always sectioned; the sort orders rows inside each section.
  const bGroups = useMemo(() => groupByCategory(bundles), [bundles]);

  const fetchBundles = async (p, searchTerm, sortOverride) => {
    try {
      const { key, dir } = sortOverride || sort;
      const params = { page: p || page, limit: ITEMS_PER_PAGE, sortBy: key, sortDir: dir };
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;

      const res = await bundleAPI.list(params);
      setBundles(res.data.bundles || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error('Failed to load bundles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBundles(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSort = (key) => {
    const next = sort.key === key
      ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: 'asc' };
    setSort(next);
    setPage(1);
    fetchBundles(1, undefined, next);
  };

  /** Both pickers, loaded once the builder is opened rather than on page load. */
  const loadPickers = async () => {
    try {
      const [p, s] = await Promise.all([
        inventoryAPI.list({ page: 1, limit: PICKER_LIMIT }),
        serviceAPI.list({ page: 1, limit: PICKER_LIMIT, status: 'active' }),
      ]);
      setProducts(p.data.products || []);
      setServices(s.data.services || []);
    } catch {
      toast.error('Failed to load products or services');
    }
  };

  const openCreate = async () => {
    setEditing(null);
    setForm(EMPTY);
    setPicked([]);
    setShowModal(true);
    loadPickers();
  };

  const openEdit = async (b) => {
    setEditing(b);
    setForm({
      bundleName: b.bundle_name || '',
      category: b.category || '',
      description: b.description || '',
      pricingMode: b.pricing_mode,
      discountPercent: b.discount_percent ?? '',
      discountFlat: b.discount_flat ?? '',
      fixedPrice: b.fixed_price ?? '',
    });
    setPicked((b.components || []).map((c) => ({
      kind: c.item_kind,
      id: c.product_id || c.service_id,
      name: c.item_name,
      unitPrice: c.unit_price,
      quantity: c.quantity,
    })));
    setShowModal(true);
    loadPickers();
  };

  const addComponent = (kind, item) => {
    const id = kind === 'product' ? item.product_id : item.service_id;
    const name = kind === 'product' ? item.product_name : item.service_name;
    setPicked((prev) => {
      const existing = prev.find((c) => c.kind === kind && c.id === id);
      // The same thing twice is one line with quantity 2 — the database has a
      // unique index saying exactly that.
      if (existing) {
        return prev.map((c) =>
          c.kind === kind && c.id === id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [...prev, { kind, id, name, unitPrice: item.price, quantity: 1 }];
    });
  };

  const setQuantity = (kind, id, quantity) => {
    setPicked((prev) => prev.map((c) =>
      c.kind === kind && c.id === id ? { ...c, quantity: Math.max(1, parseInt(quantity, 10) || 1) } : c
    ));
  };

  const removeComponent = (kind, id) =>
    setPicked((prev) => prev.filter((c) => !(c.kind === kind && c.id === id)));

  const preview = useMemo(() => previewBundlePrice(form, picked), [form, picked]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (picked.length === 0) {
      toast.error('Add at least one product or service to the bundle.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        bundleName: form.bundleName,
        category: form.category || null,
        description: form.description || null,
        pricingMode: form.pricingMode,
        components: picked.map((c) => ({ kind: c.kind, id: c.id, quantity: c.quantity })),
      };
      // Only the number belonging to the chosen mode is sent; the server nulls
      // the others so a mode change cannot inherit a stale figure.
      if (form.pricingMode === 'discount_percent') payload.discountPercent = parseFloat(form.discountPercent);
      if (form.pricingMode === 'discount_flat') payload.discountFlat = parseFloat(form.discountFlat);
      if (form.pricingMode === 'fixed_price') payload.fixedPrice = parseFloat(form.fixedPrice);

      if (editing) {
        await bundleAPI.update(editing.bundle_id, payload);
        toast.success('Bundle updated');
      } else {
        await bundleAPI.create(payload);
        toast.success('Bundle created');
      }
      setShowModal(false);
      fetchBundles(editing ? page : 1);
      if (!editing) setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save bundle');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (b) => {
    try {
      await bundleAPI.setStatus(b.bundle_id, !b.is_active);
      toast.success(b.is_active ? 'Bundle archived' : 'Bundle restored');
      fetchBundles(page);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update bundle');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await bundleAPI.remove(deleteTarget.bundle_id);
      toast.success('Bundle deleted');
      setDeleteTarget(null);
      fetchBundles(1);
      setPage(1);
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.error || 'Failed to delete bundle');
      if (data?.canArchive) {
        const target = deleteTarget;
        setDeleteTarget(null);
        if (target.is_active) toggleArchive(target);
      }
    }
  };

  return (
    <>
      <div className="flex justify-between items-center" style={{ marginBottom: '1rem' }}>
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          Parts and labour sold together at a set price.
        </p>
        <button className="btn btn-primary" onClick={openCreate}>+ Add Bundle</button>
      </div>

      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="bundle-search">Search bundles</label>
        <input
          id="bundle-search"
          className="form-input"
          value={search}
          onChange={(e) => {
            const value = e.target.value;
            setSearch(value);
            if (searchDebounce.current) clearTimeout(searchDebounce.current);
            searchDebounce.current = setTimeout(() => {
              setPage(1);
              fetchBundles(1, value);
            }, 300);
          }}
          style={{ marginBottom: 0 }}
        />
      </div>

      {loading ? (
        <p>Loading bundles…</p>
      ) : bundles.length === 0 ? (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center' }}>
          <p style={{ fontWeight: 500 }}>No bundles yet</p>
          <p className="text-gray-500" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Combine parts and labour — a build with assembly, say — at a discount.
          </p>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    {COLUMNS.map((col) =>
                      col.sortable === false ? (
                        <th key={col.key}>{col.label}</th>
                      ) : (
                        <SortableTh
                          key={col.key}
                          label={col.label}
                          sortKey={col.key}
                          activeKey={sort.key}
                          dir={sort.dir}
                          onSort={handleSort}
                        />
                      )
                    )}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {bGroups.map((group, gi) => (
                    // Index in the key as well as the name: a category
                    // name alone is not unique if a fragmented order ever
                    // arrives, and duplicate React keys corrupt a table
                    // rather than merely mis-ordering it.
                    <Fragment key={`${group.category}-${gi}`}>
                      <CategoryHeaderRow
                        category={group.category}
                        count={group.items.length}
                        noun="bundle"
                        colSpan={6}
                      />
                      {group.items.map((b) => (
                    <tr key={b.bundle_id} style={{ opacity: b.is_active ? 1 : 0.55 }}>
                      <td style={{ fontWeight: 500 }}>
                        {b.bundle_name}
                        {!b.is_active && (
                          <span className="badge badge-warning" style={{ marginLeft: 8, fontSize: '0.65rem' }}>
                            archived
                          </span>
                        )}
                      </td>
                      <td className="text-sm" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(b.last_updated)}
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setExpanded(expanded === b.bundle_id ? null : b.bundle_id)}
                          style={{
                            background: 'none', border: 'none', padding: 0, font: 'inherit',
                            color: 'var(--primary)', cursor: 'pointer',
                          }}
                        >
                          {b.components.length} item{b.components.length === 1 ? '' : 's'}
                          {expanded === b.bundle_id ? ' ▲' : ' ▼'}
                        </button>
                        {expanded === b.bundle_id && (
                          <div className="text-sm text-gray-500" style={{ marginTop: 4 }}>
                            {b.components.map((c) => (
                              <div key={c.bundle_component_id}>
                                {c.item_kind === 'service' ? '🔧' : '📦'} {c.item_name} × {c.quantity}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600 }}>₹{parseFloat(b.price).toFixed(2)}</div>
                        {parseFloat(b.savings) > 0 && (
                          <div className="text-sm" style={{ color: 'var(--success)' }}>
                            saves ₹{parseFloat(b.savings).toFixed(2)}
                          </div>
                        )}
                      </td>
                      <td>
                        {/* null = nothing in it is stock-limited (labour only). */}
                        {b.stock_limit === null ? (
                          <span className="text-sm text-gray-500">unlimited</span>
                        ) : (
                          <span className={`badge ${b.stock_limit > 3 ? 'badge-success' : b.stock_limit > 0 ? 'badge-warning' : 'badge-danger'}`}>
                            {b.stock_limit}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="flex gap-2">
                          <button className="btn btn-secondary btn-sm" onClick={() => openEdit(b)}>Edit</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => toggleArchive(b)}>
                            {b.is_active ? 'Archive' : 'Restore'}
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(b)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination
            currentPage={page}
            totalItems={total}
            pageSize={ITEMS_PER_PAGE}
            onPageChange={(p) => { setPage(p); fetchBundles(p); }}
          />
        </>
      )}

      {/* ─── Builder ─────────────────────────────────────────────────── */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
            <h2 style={{ marginBottom: '1rem' }}>{editing ? 'Edit Bundle' : 'Add Bundle'}</h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label" htmlFor="bundle-name">Bundle name</label>
                <input
                  id="bundle-name" className="form-input" required
                  value={form.bundleName}
                  onChange={(e) => setForm({ ...form, bundleName: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="bundle-category">Category</label>
                <input
                  id="bundle-category" className="form-input"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                />
              </div>

              {/* ─── Contents ─── */}
              <h3 style={{ fontSize: '1rem', fontWeight: 600, marginTop: '1.25rem', marginBottom: '0.5rem' }}>
                What is in it
              </h3>

              {picked.length === 0 ? (
                <p className="text-sm text-gray-500" style={{ marginBottom: '0.75rem' }}>
                  Nothing added yet.
                </p>
              ) : (
                <div style={{ marginBottom: '0.75rem' }}>
                  {picked.map((c) => (
                    <div
                      key={`${c.kind}-${c.id}`}
                      className="flex gap-2 items-center"
                      style={{ marginBottom: '0.375rem' }}
                    >
                      <span style={{ flex: 1, fontSize: '0.9rem' }}>
                        {c.kind === 'service' ? '🔧' : '📦'} {c.name}
                        <span className="text-gray-500"> — ₹{parseFloat(c.unitPrice || 0).toFixed(2)}</span>
                      </span>
                      <input
                        type="number" min="1" className="form-input"
                        aria-label={`Quantity of ${c.name}`}
                        style={{ width: 70, marginBottom: 0 }}
                        value={c.quantity}
                        onChange={(e) => setQuantity(c.kind, c.id, e.target.value)}
                      />
                      <button
                        type="button" className="btn btn-danger btn-sm"
                        onClick={() => removeComponent(c.kind, c.id)}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2" style={{ marginBottom: '1rem' }}>
                <select
                  className="form-input" style={{ marginBottom: 0 }}
                  aria-label="Add a product"
                  value=""
                  onChange={(e) => {
                    const p = products.find((x) => x.product_id === e.target.value);
                    if (p) addComponent('product', p);
                    e.target.value = '';
                  }}
                >
                  <option value="">+ Add a product…</option>
                  {products.map((p) => (
                    <option key={p.product_id} value={p.product_id}>
                      {p.product_name} — ₹{parseFloat(p.price).toFixed(2)}
                    </option>
                  ))}
                </select>
                <select
                  className="form-input" style={{ marginBottom: 0 }}
                  aria-label="Add a service"
                  value=""
                  onChange={(e) => {
                    const s = services.find((x) => x.service_id === e.target.value);
                    if (s) addComponent('service', s);
                    e.target.value = '';
                  }}
                >
                  <option value="">+ Add a service…</option>
                  {services.map((s) => (
                    <option key={s.service_id} value={s.service_id}>
                      {s.service_name} — ₹{parseFloat(s.price).toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>

              {/* ─── Pricing ─── */}
              <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.5rem' }}>Pricing</h3>
              <div className="form-group">
                <label className="form-label" htmlFor="pricing-mode">How this bundle is priced</label>
                <select
                  id="pricing-mode" className="form-input"
                  value={form.pricingMode}
                  onChange={(e) => setForm({ ...form, pricingMode: e.target.value })}
                >
                  {PRICING_MODES.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>

              {form.pricingMode === 'discount_percent' && (
                <div className="form-group">
                  <label className="form-label" htmlFor="disc-pct">Discount (%)</label>
                  <input
                    id="disc-pct" className="form-input" type="number" min="0" max="100" step="0.01" required
                    value={form.discountPercent}
                    onChange={(e) => setForm({ ...form, discountPercent: e.target.value })}
                  />
                </div>
              )}
              {form.pricingMode === 'discount_flat' && (
                <div className="form-group">
                  <label className="form-label" htmlFor="disc-flat">Discount (₹)</label>
                  <input
                    id="disc-flat" className="form-input" type="number" min="0" step="0.01" required
                    value={form.discountFlat}
                    onChange={(e) => setForm({ ...form, discountFlat: e.target.value })}
                  />
                </div>
              )}
              {form.pricingMode === 'fixed_price' && (
                <div className="form-group">
                  <label className="form-label" htmlFor="fixed-price">Bundle price (₹)</label>
                  <input
                    id="fixed-price" className="form-input" type="number" min="0" step="0.01" required
                    value={form.fixedPrice}
                    onChange={(e) => setForm({ ...form, fixedPrice: e.target.value })}
                  />
                </div>
              )}

              {/* Preview only — the server recomputes from live prices on read. */}
              <div className="card" style={{ padding: '0.75rem 1rem', marginBottom: '1rem', background: 'var(--gray-50)' }}>
                <div className="flex justify-between" style={{ fontSize: '0.875rem' }}>
                  <span className="text-gray-500">Contents come to</span>
                  <span>₹{preview.listTotal}</span>
                </div>
                <div className="flex justify-between" style={{ fontSize: '0.875rem', color: 'var(--success)' }}>
                  <span>Saving</span>
                  <span>−₹{preview.savings}</span>
                </div>
                <div className="flex justify-between" style={{ fontWeight: 700, marginTop: 4 }}>
                  <span>Bundle price</span>
                  <span>₹{preview.price}</span>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="bundle-description">Description</label>
                <textarea
                  id="bundle-description" className="form-input" rows={2}
                  style={{ resize: 'vertical', fontFamily: 'inherit' }}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </div>

              <div className="flex gap-2" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Bundle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: '0.75rem' }}>Delete bundle?</h2>
            <p className="text-sm text-gray-500" style={{ marginBottom: '1rem' }}>
              <strong>{deleteTarget.bundle_name}</strong> will be removed. The parts and
              services inside it are not affected. If it appears on an existing order it
              will be archived instead.
            </p>
            <div className="flex gap-2" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
