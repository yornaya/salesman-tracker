import { useEffect, useState, useRef, useMemo, Fragment } from 'react';
import toast from 'react-hot-toast';
import Pagination from '../Pagination';
import SortableTh from '../SortableTh';
import { serviceAPI } from '../../services/api';
import { formatDateTime } from '../../lib/datetime';
import groupByCategory from '../../lib/groupByCategory';
import CategoryHeaderRow from './CategoryHeaderRow';

const ITEMS_PER_PAGE = 10;

// Category is not a column. Every row sits under a banner naming its category,
// so printing it again in a cell says the same thing twice — and it is the
// grouping, not something the table can be ordered by.
const COLUMNS = [
  { key: 'service_name', label: 'Service' },
  { key: 'price', label: 'Price' },
  { key: 'duration', label: 'Duration' },
  { key: 'last_updated', label: 'Last Updated' },
];

const EMPTY = { serviceName: '', category: '', description: '', price: '', durationMinutes: '' };

/**
 * Labour the shop sells: repair, assembly, callouts.
 *
 * The obvious shortcut — a product with unlimited stock — breaks down the
 * moment stock is deducted, so services are their own thing with no quantity
 * at all. Retiring one archives it rather than deleting, because order history
 * has to keep naming something real.
 */
export default function ServicesTab() {
  const [services, setServices] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'service_name', dir: 'asc' });
  const searchDebounce = useRef(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Always sectioned; the sort orders rows inside each section. The server
  // keeps categories contiguous whatever the sort, so this only finds where
  // each run starts.
  const sGroups = useMemo(() => groupByCategory(services), [services]);

  const fetchServices = async (p, searchTerm, sortOverride) => {
    try {
      const { key, dir } = sortOverride || sort;
      const params = { page: p || page, limit: ITEMS_PER_PAGE, sortBy: key, sortDir: dir };
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;

      const res = await serviceAPI.list(params);
      setServices(res.data.services || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error('Failed to load services');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchServices(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sorting happens in SQL — a page holds ITEMS_PER_PAGE rows, so reordering
  // them here would sort one page and present it as the whole list.
  const handleSort = (key) => {
    const next = sort.key === key
      ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: 'asc' };
    setSort(next);
    setPage(1);
    fetchServices(1, undefined, next);
  };

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setShowModal(true);
  };

  const openEdit = (s) => {
    setEditing(s);
    setForm({
      serviceName: s.service_name || '',
      category: s.category || '',
      description: s.description || '',
      price: s.price ?? '',
      durationMinutes: s.duration_minutes ?? '',
    });
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        serviceName: form.serviceName,
        category: form.category || null,
        description: form.description || null,
        price: parseFloat(form.price),
        // Blank means "no indicative time", not zero minutes.
        durationMinutes: form.durationMinutes === '' ? null : parseInt(form.durationMinutes, 10),
      };

      if (editing) {
        await serviceAPI.update(editing.service_id, payload);
        toast.success('Service updated');
      } else {
        await serviceAPI.create(payload);
        toast.success('Service added');
      }
      setShowModal(false);
      fetchServices(editing ? page : 1);
      if (!editing) setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save service');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (s) => {
    try {
      await serviceAPI.setStatus(s.service_id, !s.is_active);
      toast.success(s.is_active ? 'Service archived' : 'Service restored');
      fetchServices(page);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update service');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await serviceAPI.remove(deleteTarget.service_id);
      toast.success('Service deleted');
      setDeleteTarget(null);
      fetchServices(1);
      setPage(1);
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.error || 'Failed to delete service');
      // A service in a bundle or on an order can only be archived.
      if (data?.canArchive) {
        const target = deleteTarget;
        setDeleteTarget(null);
        if (target.is_active) toggleArchive(target);
      }
    }
  };

  const formatDuration = (mins) => {
    if (!mins) return '—';
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  };

  return (
    <>
      <div className="flex justify-between items-center" style={{ marginBottom: '1rem' }}>
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          Labour you charge for — repair, assembly, callouts. No stock to track.
        </p>
        <button className="btn btn-primary" onClick={openCreate}>+ Add Service</button>
      </div>

      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="service-search">Search services</label>
        <input
          id="service-search"
          className="form-input"
          value={search}
          onChange={(e) => {
            const value = e.target.value;
            setSearch(value);
            if (searchDebounce.current) clearTimeout(searchDebounce.current);
            searchDebounce.current = setTimeout(() => {
              setPage(1);
              fetchServices(1, value);
            }, 300);
          }}
          style={{ marginBottom: 0 }}
        />
      </div>

      {loading ? (
        <p>Loading services…</p>
      ) : services.length === 0 ? (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center' }}>
          <p style={{ fontWeight: 500 }}>No services yet</p>
          <p className="text-gray-500" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Add the jobs you charge for, then bundle them with parts.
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
                  {sGroups.map((group, gi) => (
                    // Index in the key as well as the name: a category
                    // name alone is not unique if a fragmented order ever
                    // arrives, and duplicate React keys corrupt a table
                    // rather than merely mis-ordering it.
                    <Fragment key={`${group.category}-${gi}`}>
                      <CategoryHeaderRow
                        category={group.category}
                        count={group.items.length}
                        noun="service"
                        colSpan={5}
                      />
                      {group.items.map((s) => (
                    <tr key={s.service_id} style={{ opacity: s.is_active ? 1 : 0.55 }}>
                      <td style={{ fontWeight: 500 }}>
                        {s.service_name}
                        {!s.is_active && (
                          <span className="badge badge-warning" style={{ marginLeft: 8, fontSize: '0.65rem' }}>
                            archived
                          </span>
                        )}
                        {s.description && (
                          <div className="text-sm text-gray-500" style={{ marginTop: 2 }}>{s.description}</div>
                        )}
                      </td>
                      <td>₹{parseFloat(s.price).toFixed(2)}</td>
                      <td className="text-sm">{formatDuration(s.duration_minutes)}</td>
                      <td className="text-sm" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(s.last_updated)}
                      </td>
                      <td>
                        <div className="flex gap-2">
                          <button className="btn btn-secondary btn-sm" onClick={() => openEdit(s)}>Edit</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => toggleArchive(s)}>
                            {s.is_active ? 'Archive' : 'Restore'}
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(s)}>Delete</button>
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
            onPageChange={(p) => { setPage(p); fetchServices(p); }}
          />
        </>
      )}

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: '1rem' }}>{editing ? 'Edit Service' : 'Add Service'}</h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label" htmlFor="svc-name">Service name</label>
                <input
                  id="svc-name" className="form-input" required
                  value={form.serviceName}
                  onChange={(e) => setForm({ ...form, serviceName: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="svc-category">Category</label>
                <input
                  id="svc-category" className="form-input"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="svc-price">Price (₹)</label>
                <input
                  id="svc-price" className="form-input" type="number" min="0" step="0.01" required
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="svc-duration">Typical duration (minutes)</label>
                <input
                  id="svc-duration" className="form-input" type="number" min="1"
                  value={form.durationMinutes}
                  onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })}
                />
                <span className="text-sm text-gray-500">Optional — shown to the salesman when quoting.</span>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="svc-description">Description</label>
                <textarea
                  id="svc-description" className="form-input" rows={2}
                  style={{ resize: 'vertical', fontFamily: 'inherit' }}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </div>
              <div className="flex gap-2" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editing ? 'Save Changes' : 'Add Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: '0.75rem' }}>Delete service?</h2>
            <p className="text-sm text-gray-500" style={{ marginBottom: '1rem' }}>
              <strong>{deleteTarget.service_name}</strong> will be removed. If it is in a
              bundle or on an existing order it will be archived instead.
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
