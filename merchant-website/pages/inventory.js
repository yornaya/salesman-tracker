import { useEffect, useState, useRef, useMemo } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import { inventoryAPI } from '../services/api';
import { formatDateTime } from '../lib/datetime';

const ITEMS_PER_PAGE = 10;

/** Column definitions for sorting. */
const COLUMNS = [
  { key: 'product_name', label: 'Product' },
  { key: 'category',     label: 'Category' },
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

  // Sort state — mirrors what the server was last asked for.
  const [sort, setSort] = useState({ key: 'product_name', dir: 'asc' });

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmDeleteText, setConfirmDeleteText] = useState('');

  useEffect(() => {
    if (!Cookies.get('merchant_token')) {
      router.push('/login');
      return;
    }
    fetchProducts();
  }, []);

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
      toast.success('Product deleted. Related order items were also removed.');
      setDeleteTarget(null);
      setConfirmDeleteText('');
      fetchProducts(1);
      setPage(1);
    } catch {
      toast.error('Failed to delete product');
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

  // Rows arrive already ordered by category, so a group starts wherever the
  // category changes. Built as a list rather than an object because numeric-
  // looking keys ("2024") would be reordered by JS object key ordering.
  const categoryGroups = useMemo(() => {
    if (sort.key !== 'category') return null;
    const groups = [];
    for (const p of products) {
      const category = p.category || 'Uncategorized';
      const current = groups[groups.length - 1];
      if (!current || current.category !== category) groups.push({ category, items: [p] });
      else current.items.push(p);
    }
    return groups;
  }, [products, sort.key]);

  return (
    <Layout>
      <div className="flex justify-between items-center" style={{ marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Inventory</h1>
          <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
            Manage your product catalog
          </p>
        </div>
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
                    {COLUMNS.map((col) => (
                      <SortableTh
                        key={col.key}
                        label={col.label}
                        sortKey={col.key}
                        activeKey={sort.key}
                        dir={sort.dir}
                        onSort={handleSort}
                      />
                    ))}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {categoryGroups
                    ? categoryGroups.map((group) => (
                        <CategoryGroup
                          key={group.category}
                          category={group.category}
                          items={group.items}
                          onEdit={openEdit}
                          onDelete={requestDelete}
                        />
                      ))
                    : products.map((p) => (
                        <ProductRow
                          key={p.product_id}
                          p={p}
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
      <td>{p.category || '—'}</td>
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
      <tr className="category-header-row">
        <td colSpan={6} className="category-header-cell" style={{
          background: 'var(--gray-100)',
          fontWeight: 700,
          fontSize: '0.9rem',
          padding: '0.6rem 1rem',
          color: 'var(--gray-600)',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          borderBottom: '2px solid var(--gray-200)',
        }}>
          {category}
          <span style={{ fontWeight: 400, fontSize: '0.75rem', color: 'var(--gray-400)', marginLeft: 8 }}>
            {items.length} product{items.length !== 1 ? 's' : ''}
          </span>
        </td>
      </tr>
      {items.map((p) => (
        <ProductRow key={p.product_id} p={p} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </>
  );
}
