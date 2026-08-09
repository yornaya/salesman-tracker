import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import { orderAPI, inventoryAPI, clientAPI } from '../services/api';
import { formatDateTime } from '../lib/datetime';

const statusColors = {
  pending: 'badge-warning',
  confirmed: 'badge-info',
  shipped: 'badge-info',
  delivered: 'badge-success',
  cancelled: 'badge-danger',
};

const ITEMS_PER_PAGE = 10;
// Mirrors the server's validator.
const MAX_REMARKS = 500;
// Matches the server's MAX_LIMIT — the picker asks for one bounded page.
const PRODUCT_PICKER_LIMIT = 200;
const statusFlow = ['pending', 'confirmed', 'shipped', 'delivered'];

// Order ID is deliberately absent: a UUID has no ordering a merchant can use.
// Keys must match the whitelist in the backend's orderController.
const ORDER_COLUMNS = [
  { key: 'client',     label: 'Client' },
  { key: 'salesman',   label: 'Salesman' },
  { key: 'items',      label: 'Items' },
  { key: 'total',      label: 'Total' },
  { key: 'status',     label: 'Status' },
  { key: 'created_at', label: 'Date' },
];

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Search state
  const [search, setSearch] = useState('');
  const searchDebounce = useRef(null);

  // Sort state
  const [sort, setSort] = useState({ key: 'created_at', dir: 'desc' });

  // Edit order state
  const [editOrder, setEditOrder] = useState(null);
  // Orders name a client by ID (migration 009) — client details are no longer
  // free text, so an edit reassigns the order rather than retyping them.
  const [editClientId, setEditClientId] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editItems, setEditItems] = useState([]);
  const [allProducts, setAllProducts] = useState([]);
  const [allClients, setAllClients] = useState([]);

  // Delete confirm state
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Declared above the effect that calls it. Below, the effect closed over a
  // `const` still in its temporal dead zone — legal only because effects run
  // after render, and the same shape as a crash this project already had.
  const fetchOrders = async (p, f, searchTerm, sortOverride) => {
    try {
      const pg = p || page;
      const fl = f !== undefined ? f : filter;
      const params = { page: pg, limit: ITEMS_PER_PAGE };
      if (fl !== 'all') params.status = fl;
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;
      const { key, dir } = sortOverride || sort;
      params.sortBy = key;
      params.sortDir = dir;
      const res = await orderAPI.list(params);
      if (res.data.orders && Array.isArray(res.data.orders)) {
        setOrders(res.data.orders);
        setTotal(res.data.total || res.data.orders.length);
      } else {
        setOrders([]);
        setTotal(0);
      }
    } catch {
      toast.error('Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!Cookies.get(FLAG_COOKIE)) {
      router.push('/login');
      return;
    }
    fetchOrders();
  }, []);


  const handleStatusUpdate = async (orderId, newStatus) => {
    try {
      await orderAPI.updateStatus(orderId, newStatus);
      toast.success(`Order ${newStatus}!`);
      fetchOrders(1);
      setPage(1);
      // Refresh the detail view to show the new status in the timeline
      if (selectedOrder?.order_id === orderId) {
        fetchOrderDetail({ order_id: orderId });
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update status');
    }
  };

  const openEditOrder = async (order) => {
    setEditOrder(order);
    setEditClientId(order.client_id || '');
    setEditRemarks(order.remarks || '');
    // Load inventory products for the item picker
    setEditItems((order.items || []).map(i => ({ ...i, tempId: i.order_item_id || Math.random().toString() })));
    try {
      // Bounded reads — the pickers don't need unbounded dumps.
      const [productRes, clientRes] = await Promise.all([
        inventoryAPI.list({ page: 1, limit: PRODUCT_PICKER_LIMIT }),
        clientAPI.list({ page: 1, limit: PRODUCT_PICKER_LIMIT }),
      ]);
      setAllProducts(productRes.data.products || []);
      setAllClients(clientRes.data.clients || []);
    } catch {
      toast.error('Failed to load products or clients');
    }
  };

  const handleEditItemQuantity = (tempId, quantity) => {
    setEditItems(prev => prev.map(i => i.tempId === tempId ? { ...i, quantity: parseInt(quantity, 10) || 0 } : i));
  };

  const handleRemoveEditItem = (tempId) => {
    setEditItems(prev => prev.filter(i => i.tempId !== tempId));
  };

  const handleAddEditItem = (product) => {
    const existing = editItems.find(i => i.product_id === product.product_id);
    if (existing) {
      handleEditItemQuantity(existing.tempId, (existing.quantity || 1) + 1);
    } else {
      setEditItems(prev => [...prev, {
        product_id: product.product_id,
        product_name: product.product_name,
        unit_price: product.price,
        quantity: 1,
        tempId: Math.random().toString(),
      }]);
    }
  };

  const handleEditOrder = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        clientId: editClientId,
        // Always sent, so clearing the box actually clears the note.
        remarks: editRemarks.trim(),
        items: editItems
          .filter(i => i.quantity > 0)
          .map(i => ({ productId: i.product_id, quantity: i.quantity })),
      };
      await orderAPI.updateOrder(editOrder.order_id, payload);
      toast.success('Order updated');
      setEditOrder(null);
      fetchOrders(1);
      setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update order');
    }
  };

  const requestDelete = (order) => {
    setDeleteTarget(order);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await orderAPI.deleteOrder(deleteTarget.order_id);
      toast.success('Order deleted');
      setDeleteTarget(null);
      if (selectedOrder?.order_id === deleteTarget.order_id) setSelectedOrder(null);
      fetchOrders(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete order');
    }
  };

  const getNextStatus = (currentStatus) => {
    const idx = statusFlow.indexOf(currentStatus);
    if (idx === -1 || idx >= statusFlow.length - 1) return null;
    return statusFlow[idx + 1];
  };

  // ── Sorting ──────────────────────────────────────────────────────────
  // Applied in SQL. Items and Total in particular can only be sorted server-
  // side — they aggregate order_items, so the true ordering isn't derivable
  // from the ITEMS_PER_PAGE rows this page happens to hold.
  const handleSort = (key) => {
    const next =
      sort.key === key
        ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' };
    setSort(next);
    setPage(1);
    fetchOrders(1, undefined, undefined, next);
  };

  // Fetch order detail with status history for the timeline
  const fetchOrderDetail = async (order) => {
    try {
      const res = await orderAPI.getById(order.order_id);
      setSelectedOrder(res.data.order || order);
    } catch {
      // Fall back to the list data if API fails
      setSelectedOrder(order);
    }
  };

  // Filtering + pagination is now done server-side
  // `orders` already contains only the current page's data
  // `total` is the total count across all pages

  const totalValue = (items) =>
    (items || []).reduce((sum, item) => sum + (parseFloat(item.unit_price) || 0) * (item.quantity || 0), 0);

  const canEdit = (status) => status === 'pending' || status === 'confirmed';
  const canDelete = (status) => status === 'delivered' || status === 'cancelled';

  return (
    <Layout>
      <div className="flex justify-between items-center" style={{ marginBottom: '0.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Orders</h1>
          <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
            Manage and track all orders from your sales team
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => fetchOrders(page)}>
          ↻ Refresh
        </button>
      </div>

      {/* Search */}
      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="order-search">
          Search by Order ID, Salesman or Client
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input
            id="order-search"
            className="form-input"
            value={search}
            onChange={(e) => {
              const value = e.target.value;
              setSearch(value);
              if (searchDebounce.current) clearTimeout(searchDebounce.current);
              searchDebounce.current = setTimeout(() => {
                setPage(1);
                setSelectedOrder(null);
                fetchOrders(1, undefined, value);
              }, 300);
            }}
            style={{ marginBottom: 0, flex: 1 }}
          />
          {search && (
            <button
              onClick={() => {
                setSearch('');
                setPage(1);
                setSelectedOrder(null);
                fetchOrders(1, undefined, '');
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
              {orders.length} of {total}
            </span>
          )}
        </div>
      </div>

      <div className="flex gap-2" style={{ marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        {['all', 'pending', 'confirmed', 'shipped', 'delivered', 'cancelled'].map((s) => (
          <button
            key={s}
            className={`btn btn-sm ${filter === s ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              setFilter(s);
              setPage(1);
              fetchOrders(1, s);
            }}
          >
            {s.charAt(0).toUpperCase() + s.slice(1)}
          </button>
        ))}
      </div>

      {loading ? (
        <p>Loading orders...</p>
      ) : orders.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <p className="text-gray-500">No orders found for this filter.</p>
        </div>
      ) : (
        <div className="card">
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Order ID</th>
                  {ORDER_COLUMNS.map((col) => (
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
                {orders.map((order) => {
                  const items = order.items || [];
                  const nextStatus = getNextStatus(order.status);
                  return (
                    <tr key={order.order_id}>
                      <td style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                        {order.order_id?.slice(0, 8)}...
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{order.client_name}</div>
                        {order.client_contact && (
                          <div className="text-sm text-gray-500">{order.client_contact}</div>
                        )}
                        {/* One truncated line; the full note is in Details.
                            title= gives the merchant the rest on hover. */}
                        {order.remarks && (
                          <div
                            title={order.remarks}
                            style={{
                              fontSize: '0.72rem', color: '#64748b', fontStyle: 'italic',
                              marginTop: 3, maxWidth: 220, whiteSpace: 'nowrap',
                              overflow: 'hidden', textOverflow: 'ellipsis',
                            }}
                          >
                            📝 {order.remarks}
                          </div>
                        )}
                      </td>
                      <td className="text-sm">{order.employee_name || '—'}</td>
                      <td className="text-sm">{items.length} item{items.length !== 1 ? 's' : ''}</td>
                      <td style={{ fontWeight: 600 }}>
                        ₹{totalValue(items).toFixed(2)}
                      </td>
                      <td>
                        <span className={`badge ${statusColors[order.status] || 'badge-info'}`}>
                          {order.status}
                        </span>
                        {order.updated_at && (
                          <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: 2, whiteSpace: 'nowrap' }}>
                            Updated {formatDateTime(order.updated_at)}
                          </div>
                        )}
                      </td>
                      <td className="text-sm" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(order.created_at)}
                      </td>
                      <td>
                        <div className="flex gap-2" style={{ flexDirection: 'column', gap: '0.25rem' }}>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              if (selectedOrder?.order_id === order.order_id) {
                                setSelectedOrder(null);
                              } else {
                                fetchOrderDetail(order);
                              }
                            }}
                          >
                            {selectedOrder?.order_id === order.order_id ? '▲ Hide' : '▼ Details'}
                          </button>
                          {nextStatus && (
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleStatusUpdate(order.order_id, nextStatus)}
                            >
                              → {nextStatus.charAt(0).toUpperCase() + nextStatus.slice(1)}
                            </button>
                          )}
                          {canEdit(order.status) && (
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEditOrder(order)}
                            >
                              ✏️ Edit
                            </button>
                          )}
                          {order.status !== 'cancelled' && order.status !== 'delivered' && (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => handleStatusUpdate(order.order_id, 'cancelled')}
                            >
                              ✕ Cancel
                            </button>
                          )}
                          {canDelete(order.status) && (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => requestDelete(order)}
                            >
                              🗑️ Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={page}
            totalItems={total}
            pageSize={ITEMS_PER_PAGE}
            onPageChange={(p) => {
              setPage(p);
              setSelectedOrder(null);
              fetchOrders(p);
            }}
          />
        </div>
      )}

      {/* Order Detail Modal */}
      {selectedOrder && (
        <div className="modal-overlay" onClick={() => setSelectedOrder(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px' }}>
            <div className="flex justify-between items-start" style={{ marginBottom: '1rem' }}>
              <div>
                <h2>Order Details</h2>
                {selectedOrder.updated_at && (
                  <p style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: 2 }}>
                    Last updated {formatDateTime(selectedOrder.updated_at)}
                  </p>
                )}
              </div>
              <span className={`badge ${statusColors[selectedOrder.status] || 'badge-info'}`}>
                {selectedOrder.status}
              </span>
            </div>

            <div style={{ marginBottom: '1rem', fontSize: '0.9rem' }}>
              <p><strong>Client:</strong> {selectedOrder.client_name}</p>
              {selectedOrder.client_contact && <p><strong>Contact:</strong> {selectedOrder.client_contact}</p>}
              {selectedOrder.client_address && <p><strong>Address:</strong> {selectedOrder.client_address}</p>}
              <p><strong>Salesman:</strong> {selectedOrder.employee_name || '—'}</p>
              <p><strong>Order ID:</strong> <code>{selectedOrder.order_id}</code></p>
              <p><strong>Date:</strong> {new Date(selectedOrder.created_at).toLocaleString('en-IN')}</p>
              {selectedOrder.remarks && (
                <p style={{ marginTop: '0.5rem' }}>
                  <strong>Remarks:</strong>{' '}
                  {/* preserve the salesman's line breaks */}
                  <span style={{ whiteSpace: 'pre-wrap' }}>{selectedOrder.remarks}</span>
                </p>
              )}
            </div>

            {/* Status Timeline */}
            <div style={{
              background: 'var(--bg-secondary, #f8fafc)',
              borderRadius: 10,
              padding: '1rem 1.25rem',
              marginBottom: '1.25rem',
              border: '1px solid var(--border-color, #e2e8f0)',
            }}>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem', color: '#334155' }}>
                📋 Status Timeline
              </h3>
              <div style={{ position: 'relative', paddingLeft: 28 }}>
                {/* Vertical line */}
                <div style={{
                  position: 'absolute',
                  left: 10,
                  top: 6,
                  bottom: 6,
                  width: 2,
                  backgroundColor: '#cbd5e1',
                  borderRadius: 1,
                }} />

                {/* Order placed — initial event */}
                <TimelineItem
                  icon="📋"
                  label="Order placed"
                  subtitle="Pending"
                  time={new Date(selectedOrder.created_at).toLocaleString('en-IN', {
                    day: 'numeric', month: 'short', year: 'numeric',
                    hour: '2-digit', minute: '2-digit',
                  })}
                />

                {/* Status changes from history */}
                {(selectedOrder.statusHistory || []).map((entry, idx) => (
                  <TimelineItem
                    key={entry.log_id || idx}
                    icon={getStatusIcon(entry.new_status)}
                    label={capitalize(entry.new_status)}
                    subtitle={entry.old_status
                      ? `${capitalize(entry.old_status)} → ${capitalize(entry.new_status)}`
                      : capitalize(entry.new_status)
                    }
                    time={new Date(entry.created_at).toLocaleString('en-IN', {
                      day: 'numeric', month: 'short', year: 'numeric',
                      hour: '2-digit', minute: '2-digit',
                    })}
                    isActive={entry.new_status === selectedOrder.status}
                  />
                ))}
              </div>
            </div>

            <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem' }}>
              Items ({selectedOrder.items?.length || 0})
            </h3>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Qty</th>
                  <th>Unit Price</th>
                  <th>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {(selectedOrder.items || []).map((item, idx) => (
                  <tr key={idx}>
                    <td>{item.item_name || 'Item'}</td>
                    <td>{item.quantity}</td>
                    <td>₹{parseFloat(item.unit_price).toFixed(2)}</td>
                    <td style={{ fontWeight: 500 }}>
                      ₹{(parseFloat(item.unit_price) * item.quantity).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} style={{ textAlign: 'right', fontWeight: 700 }}>Total:</td>
                  <td style={{ fontWeight: 700, color: 'var(--primary)' }}>
                    ₹{totalValue(selectedOrder.items).toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>

            <div className="flex gap-3" style={{ marginTop: '1.5rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setSelectedOrder(null)}>Close</button>
              {getNextStatus(selectedOrder.status) && (
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    const next = getNextStatus(selectedOrder.status);
                    handleStatusUpdate(selectedOrder.order_id, next);
                  }}
                >
                  Mark as {getNextStatus(selectedOrder.status).charAt(0).toUpperCase() + getNextStatus(selectedOrder.status).slice(1)}
                </button>
              )}
              {canEdit(selectedOrder.status) && (
                <button className="btn btn-secondary" onClick={() => { setSelectedOrder(null); openEditOrder(selectedOrder); }}>
                  ✏️ Edit
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Order Modal */}
      {editOrder && (
        <div className="modal-overlay" onClick={() => setEditOrder(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Edit Order</h2>
            <p className="text-sm text-gray-500" style={{ marginBottom: '1rem' }}>
              You can edit pending or confirmed orders only. Client details are
              managed on the Clients page — here you choose which client the
              order belongs to.
            </p>
            <form onSubmit={handleEditOrder}>
              <div className="form-group">
                <label className="form-label">Client</label>
                <select
                  className="form-input"
                  value={editClientId}
                  onChange={(e) => setEditClientId(e.target.value)}
                  required
                >
                  <option value="" disabled>Select a client…</option>
                  {allClients.map((c) => (
                    <option key={c.client_id} value={c.client_id}>
                      {c.business_name} — {c.phone_number}
                      {c.is_active ? '' : ' (archived)'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="edit-remarks">
                  Remarks
                </label>
                <textarea
                  id="edit-remarks"
                  className="form-input"
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  maxLength={MAX_REMARKS}
                  rows={3}
                  style={{ resize: 'vertical', fontFamily: 'inherit' }}
                />
                <span className="text-sm text-gray-500">
                  {editRemarks.length}/{MAX_REMARKS}
                </span>
              </div>

              <h3 style={{ fontSize: '1rem', fontWeight: 600, marginTop: '1.5rem', marginBottom: '0.5rem' }}>
                Order Items
              </h3>
              {editItems.length === 0 ? (
                <p className="text-sm text-gray-500" style={{ marginBottom: '0.75rem' }}>No items in this order.</p>
              ) : (
                editItems.map((item) => (
                  <div key={item.tempId} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                    <span style={{ flex: 1, fontSize: '0.9rem' }}>{item.item_name || 'Item'}</span>
                    <span style={{ fontSize: '0.85rem', color: '#64748b' }}>×</span>
                    <input
                      type="number"
                      min="1"
                      value={item.quantity}
                      onChange={(e) => handleEditItemQuantity(item.tempId, e.target.value)}
                      style={{
                        width: 60,
                        padding: '4px 8px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 6,
                        fontSize: '0.9rem',
                        textAlign: 'center',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveEditItem(item.tempId)}
                      style={{ color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem' }}
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}

              <div style={{ marginTop: '0.75rem' }}>
                <select
                  style={{
                    padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: '0.9rem',
                    marginRight: '0.5rem',
                  }}
                  defaultValue=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const product = allProducts.find(p => p.product_id === e.target.value);
                    if (product) handleAddEditItem(product);
                    e.target.value = '';
                  }}
                >
                  <option value="" disabled>+ Add product</option>
                  {allProducts.filter(p => !editItems.some(i => i.product_id === p.product_id)).map(p => (
                    <option key={p.product_id} value={p.product_id}>{p.product_name} — ₹{parseFloat(p.price).toFixed(2)}</option>
                  ))}
                </select>
              </div>

              <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary">Save Changes</button>
                <button type="button" className="btn btn-secondary" onClick={() => setEditOrder(null)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '400px' }}>
            <h2 style={{ color: '#ef4444' }}>🗑️ Delete Order</h2>
            <p style={{ margin: '1rem 0' }}>
              Are you sure you want to delete this order for <strong>{deleteTarget.client_name}</strong>?
              This action cannot be undone.
            </p>
            <div className="flex gap-3" style={{ marginTop: '1.5rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-danger" onClick={confirmDelete}>
                Yes, Delete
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

// ─── Helper Functions ──────────────────────────────────────────────────

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function getStatusIcon(status) {
  const icons = {
    pending: '⏳',
    confirmed: '✅',
    shipped: '📦',
    delivered: '🎉',
    cancelled: '✕',
  };
  return icons[status] || '📋';
}

// ─── Timeline Item Component ───────────────────────────────────────────

function TimelineItem({ icon, label, subtitle, time, isActive }) {
  return (
    <div style={{ position: 'relative', marginBottom: '0.75rem', paddingLeft: 8 }}>
      {/* Dot on the timeline */}
      <div style={{
        position: 'absolute',
        left: -21,
        top: 4,
        width: isActive ? 14 : 10,
        height: isActive ? 14 : 10,
        borderRadius: '50%',
        backgroundColor: isActive ? '#6366f1' : '#e2e8f0',
        border: isActive ? '2px solid #fff' : '2px solid #f8fafc',
        boxShadow: isActive ? '0 0 0 2px #6366f1' : 'none',
        zIndex: 1,
        transition: 'all 0.2s ease',
      }} />
      {/* Content */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '6px 10px',
        borderRadius: 8,
        backgroundColor: isActive ? 'rgba(99,102,241,0.08)' : 'transparent',
        transition: 'background-color 0.2s ease',
      }}>
        <span style={{ fontSize: '1rem', lineHeight: '1.4' }}>{icon}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: '0.9rem',
            fontWeight: isActive ? 600 : 500,
            color: isActive ? '#4338ca' : '#334155',
          }}>
            {label}
          </div>
          {subtitle && (
            <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 1 }}>
              {subtitle}
            </div>
          )}
        </div>
        <span style={{
          fontSize: '0.75rem',
          color: '#94a3b8',
          whiteSpace: 'nowrap',
          marginTop: 2,
        }}>
          {time}
        </span>
      </div>
    </div>
  );
}

