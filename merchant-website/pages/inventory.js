import { useEffect, useState, useRef, useMemo } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import ServicesTab from '../components/catalogue/ServicesTab';
import BundlesTab from '../components/catalogue/BundlesTab';
import { inventoryAPI } from '../services/api';
import { formatDateTime } from '../lib/datetime';
import groupByCategory from '../lib/groupByCategory';
import CategoryHeaderRow from '../components/catalogue/CategoryHeaderRow';

const ITEMS_PER_PAGE = 10;

const TABS = [
  { key: 'products', label: 'Products', icon: '📦' },
  { key: 'services', label: 'Services', icon: '🔧' },
  { key: 'bundles',  label: 'Bundles',  icon: '🎁' },
];

// Category is not a column. Every row sits under a banner naming its category,
// so printing it again in a cell says the same thing twice — and it is the
// grouping, not something the table can be ordered by.
const COLUMNS = [
  { key: 'product_name', label: 'Product' },
  { key: 'stock',        label: 'Stock' },
  { key: 'price',        label: 'Price' },
  { key: 'last_updated', label: 'Last Updated' },
];

export default function InventoryPage() {
  const router = useRouter();
  const [products, setProducts] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    productName: '',
    category: '',
    quantityAvailable: 0,
    price: '',
  });
  // Search state
  const [search, setSearch] = useState('');
  const searchDebounce = useRef(null);

  // Which half of the catalogue is on screen. Parts, labour and bundles are
  // three different things to sell, but one place to manage them.
  const [tab, setTab] = useState('products');

  // Sort state — mirrors what the server was last asked for. Category is not
  // part of it: sections are always on, and this orders rows inside them.
  const [sort, setSort] = useState({ key: 'product_name', dir: 'asc' });

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmDeleteText, setConfirmDeleteText] = useState('');

  // Declared above the effect that calls it. Below, the effect closed over a
  // `const` in its temporal dead zone — legal only because effects run after
  // render, and the same shape as the crash this project already had once.
  //
  // `sortOverride` lets a click apply its new order in the same tick, rather
  // than waiting a render for setSort to land.
  const fetchProducts = async (p, searchTerm, sortOverride) => {
    try {
      const params = { page: p || page, limit: ITEMS_PER_PAGE };
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;
      const { key, dir } = sortOverride || sort;
      params.sortBy = key;
      params.sortDir = dir;
      const res = await inventoryAPI.list(params);
      if (res.data.products) {
        // Paginated response
        setProducts(res.data.products);
        setTotal(res.data.total);
      } else {
        // Fallback for non-paginated response
        setProducts(res.data.products || []);
        setTotal(res.data.products?.length || 0);
      }
    } catch {
      toast.error('Failed to load inventory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!Cookies.get(FLAG_COOKIE)) {
      router.push('/login');
      return;
    }
    fetchProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({ productName: '', category: '', quantityAvailable: 0, price: '' });
    setShowModal(true);
  };

  const openEdit = (product) => {
    setEditing(product);
    setForm({
      productName: product.product_name,
      category: product.category || '',
      quantityAvailable: product.quantity_available,
      price: String(product.price),
    });
    setShowModal(true);
  };

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (editing) {
        await inventoryAPI.update(editing.product_id, {
          productName: form.productName,
          category: form.category,
          quantityAvailable: parseInt(form.quantityAvailable, 10),
          price: parseFloat(form.price),
        });
        toast.success('Product updated');
      } else {
        await inventoryAPI.create({
          productName: form.productName,
          category: form.category,
          quantityAvailable: parseInt(form.quantityAvailable, 10),
          price: parseFloat(form.price),
        });
        toast.success('Product created');
      }
      setShowModal(false);
      fetchProducts(1);
      setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save product');
    }
  };

  const handleSearchChange = (e) => {
    const value = e.target.value;
    setSearch(value);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(() => {
      setPage(1);
      fetchProducts(1, value);
    }, 300);
  };

  const requestDelete = (id, name) => {
    setDeleteTarget({ id, name });
    setConfirmDeleteText('');
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    if (confirmDeleteText !== deleteTarget.name) {
      toast.error('Please type the product name to confirm deletion.');
      return;
    }
    try {
      await inventoryAPI.remove(deleteTarget.id);
      // Order history survives: product_id goes NULL and the line keeps its
      // name and price snapshot (migration 005).
      toast.success('Product deleted. Past orders keep their record of it.');
      setDeleteTarget(null);
      setConfirmDeleteText('');
      fetchProducts(1);
      setPage(1);
    } catch (err) {
      const data = err.response?.data;
      // A part inside a bundle cannot be removed — the bundle would quietly
      // become a different bundle. The server names the offenders.
      if (data?.bundles?.length) {
        toast.error(`${data.error} (${data.bundles.join(', ')})`);
      } else {
        toast.error(data?.error || 'Failed to delete product');
      }
    }
  };

  // ── Sorting ────────────────────────────────────────────────────────────
  // Sorting happens in SQL, not here. The page only ever holds ITEMS_PER_PAGE
  // rows, so reordering them client-side would sort *this page* and quietly
  // present it as the whole catalogue.
  const handleSort = (key) => {
    const next =
      sort.key === key
        ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' };
    setSort(next);
    setPage(1); // page 3 of the old order means nothing in the new one
    fetchProducts(1, undefined, next);
  };

  /**
   * Products are always shown in category sections; the sort orders rows
   * *within* a section. The server guarantees category-contiguous rows for
   * every sort, so a section starts wherever the category changes.
   *
   * This deliberately does not depend on sort.key. It used to, and that was a
   * bug: clicking a column set sort.key immediately while `products` still
   * held the previous response, so for one render it grouped rows that were
   * not category-ordered. The fragments produced repeated category names,
   * which as React keys are duplicates — and duplicate keys leave the table
   * visibly corrupted rather than merely wrong for a frame.
   *
   * Built as a list rather than an object because numeric-looking keys
   * ("2024") would be reordered by JS object key ordering.
   */
  const categoryGroups = useMemo(() => groupByCategory(products), [products]);

  return (
    <Layout>
      <div style={{ marginBottom: '1rem' }}>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Catalogue</h1>
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          Everything you sell: parts, labour, and bundles of both
        </p>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        style={{
          display: 'flex', gap: '0.25rem', marginBottom: '1.25rem',
          borderBottom: '1px solid var(--gray-200)',
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            style={{
              background: 'none',
              border: 'none',
              borderBottom: `2px solid ${tab === t.key ? 'var(--primary)' : 'transparent'}`,
              color: tab === t.key ? 'var(--primary)' : 'var(--gray-500)',
              fontWeight: tab === t.key ? 600 : 500,
              padding: '0.6rem 1rem',
              marginBottom: -1,
              cursor: 'pointer',
              font: 'inherit',
              transition: 'color 0.15s, border-color 0.15s',
            }}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'services' && <ServicesTab />}
      {tab === 'bundles' && <BundlesTab />}

      {tab === 'products' && (
      <>
      <div className="flex justify-between items-center" style={{ marginBottom: '1rem' }}>
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          Parts you hold in stock.
        </p>
        <button className="btn btn-primary" onClick={openCreate}>
          + Add Product
        </button>
      </div>

      {/* Search */}
      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="product-search">
          Search products by name or category
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input
            id="product-search"
            className="form-input"
            value={search}
            onChange={handleSearchChange}
            style={{ marginBottom: 0, flex: 1 }}
          />
          {search && (
            <button
              onClick={() => {
                setSearch('');
                setPage(1);
                fetchProducts(1, '');
              }}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                fontSize: '1.1rem',
                color: '#94a3b8',
                padding: '4px 6px',
                borderRadius: 4,
                lineHeight: 1,
              }}
              onMouseEnter={(e) => e.currentTarget.style.color = '#475569'}
              onMouseLeave={(e) => e.currentTarget.style.color = '#94a3b8'}
              title="Clear search"
            >
              ✕
            </button>
          )}
          {!loading && total > 0 && (
            <span style={{ fontSize: '0.8rem', color: '#64748b', whiteSpace: 'nowrap', fontWeight: 500 }}>
              {products.length} of {total}
            </span>
          )}
        </div>
      </div>

      <div className="card">
        {loading ? (
          <p>Loading inventory...</p>
        ) : products.length === 0 ? (
          <p className="text-gray-500" style={{ textAlign: 'center', padding: '2rem' }}>
            {search ? `No products matching "${search}".` : 'No products yet. Click "Add Product" to get started.'}
          </p>
        ) : (
          <>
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
                  {categoryGroups.map((group, i) => (
                    <CategoryGroup
                      // Index included: a category name on its own is not
                      // unique if the server ever returns a fragmented order,
                      // and duplicate keys corrupt the table rather than just
                      // mis-ordering it.
                      key={`${group.category}-${i}`}
                      category={group.category}
                      items={group.items}
                      onEdit={openEdit}
                      onDelete={requestDelete}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={page}
              totalItems={total}
              pageSize={ITEMS_PER_PAGE}
              onPageChange={(p) => {
                setPage(p);
                fetchProducts(p);
              }}
            />
          </>
        )}
      </div>

      {/* Create/Edit Modal */}
      </>
      )}

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{editing ? 'Edit Product' : 'Add Product'}</h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Product Name</label>
                <input
                  className="form-input"
                  name="productName"
                  value={form.productName}
                  onChange={handleChange}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Category</label>
                <input
                  className="form-input"
                  name="category"
                  value={form.category}
                  onChange={handleChange}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Quantity Available</label>
                <input
                  className="form-input"
                  type="number"
                  name="quantityAvailable"
                  value={form.quantityAvailable}
                  onChange={handleChange}
                  min="0"
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Price (₹)</label>
                <input
                  className="form-input"
                  type="number"
                  step="0.01"
                  name="price"
                  value={form.price}
                  onChange={handleChange}
                  min="0"
                  required
                />
              </div>
              <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary">
                  {editing ? 'Update' : 'Create'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Double-confirm Delete Modal */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '450px' }}>
            <h2 style={{ color: '#ef4444' }}>⚠️ Delete Product</h2>
            <p style={{ margin: '1rem 0', lineHeight: 1.6 }}>
              This will permanently delete <strong>{deleteTarget.name}</strong> and all
              <strong> order items</strong> referencing this product. Orders containing this
              product will lose their item records. This action <strong>cannot be undone</strong>.
            </p>
            <div className="form-group">
              <label className="form-label">
                Type <strong>{deleteTarget.name}</strong> to confirm:
              </label>
              <input
                className="form-input"
                value={confirmDeleteText}
                onChange={(e) => setConfirmDeleteText(e.target.value)}
                autoFocus
              />
            </div>
            <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
              <button
                className="btn btn-danger"
                onClick={confirmDelete}
                disabled={confirmDeleteText !== deleteTarget.name}
              >
                {confirmDeleteText === deleteTarget.name ? '✓ Confirm Delete' : 'Type name to confirm'}
              </button>
              <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────

function ProductRow({ p, onEdit, onDelete }) {
  return (
    <tr key={p.product_id}>
      <td style={{ fontWeight: 500 }}>{p.product_name}</td>
      <td>
        <span
          className={`badge ${p.quantity_available > 10 ? 'badge-success' : p.quantity_available > 0 ? 'badge-warning' : 'badge-danger'}`}
        >
          {p.quantity_available}
        </span>
      </td>
      <td>₹{parseFloat(p.price).toFixed(2)}</td>
      <td className="text-sm" style={{ whiteSpace: 'nowrap' }}>
        {formatDateTime(p.last_updated)}
      </td>
      <td>
        <div className="flex gap-2">
          <button className="btn btn-secondary btn-sm" onClick={() => onEdit(p)}>
            Edit
          </button>
          <button className="btn btn-danger btn-sm" onClick={() => onDelete(p.product_id, p.product_name)}>
            Delete
          </button>
        </div>
      </td>
    </tr>
  );
}

function CategoryGroup({ category, items, onEdit, onDelete }) {
  return (
    <>
      <CategoryHeaderRow
        category={category}
        count={items.length}
        noun="product"
        colSpan={5}
      />
      {items.map((p) => (
        <ProductRow key={p.product_id} p={p} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </>
  );
}
