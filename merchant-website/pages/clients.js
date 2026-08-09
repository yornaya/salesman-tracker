import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import Pagination from '../components/Pagination';
import PhoneInput from '../components/PhoneInput';
import LocationPicker from '../components/LocationPicker';
import SortableTh from '../components/SortableTh';
import { clientAPI } from '../services/api';
import { useMerchantCountry } from '../lib/useMerchant';
import { toNational } from '../lib/countries';
import { mediaUrl } from '../lib/media';

const ITEMS_PER_PAGE = 10;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const EMPTY_FORM = {
  businessName: '',
  phoneNumber: '',
  address: '',
  location: null, // { lat, lng }
};

export default function ClientsPage() {
  const router = useRouter();
  const [clients, setClients] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const searchDebounce = useRef(null);

  // From the cookie store, not an effect: the dial code is right on the
  // first render instead of correcting itself a moment later.
  const country = useMerchantCountry();

  // Create / edit modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null); // client row, or null when creating
  const [form, setForm] = useState(EMPTY_FORM);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef(null);

  // Sort state — the client book is always ordered by business name; only the
  // direction is up to the merchant.
  const [sortDir, setSortDir] = useState('asc');

  const [deleteTarget, setDeleteTarget] = useState(null);

  // Declared above the effect that calls it. Below, the effect closed over a
  // `const` still in its temporal dead zone — legal only because effects run
  // after render, and the same shape as a crash this project already had.
  const fetchClients = async (p, searchTerm, dirOverride) => {
    try {
      const params = { page: p || page, limit: ITEMS_PER_PAGE };
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;
      params.sortBy = 'business_name';
      params.sortDir = dirOverride || sortDir;

      const res = await clientAPI.list(params);
      setClients(res.data.clients || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error('Failed to load clients');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!Cookies.get(FLAG_COOKIE)) {
      router.push('/login');
      return;
    }
    fetchClients(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Object URLs must be revoked or the blob leaks for the page's lifetime.
  useEffect(() => {
    return () => {
      if (imagePreview?.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);


  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setImagePreview(null);
    setShowModal(true);
  };

  const openEdit = (client) => {
    setEditing(client);
    setForm({
      businessName: client.business_name || '',
      phoneNumber: toNational(client.phone_number, country.countryCode),
      address: client.address || '',
      location: { lat: client.latitude, lng: client.longitude },
    });
    setImageFile(null);
    setImagePreview(mediaUrl(client.imageUrl));
    setShowModal(true);
  };

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Mirrors the server's checks so the user hears about it before uploading.
    if (!/\.jpe?g$/i.test(file.name) && file.type !== 'image/jpeg') {
      toast.error('Please choose a JPEG (.jpg) image.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error('Image must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }

    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!form.location) {
      toast.error('Pick the client’s location on the map.');
      return;
    }

    setSaving(true);
    try {
      const payload = new FormData();
      payload.append('businessName', form.businessName);
      payload.append('phoneNumber', form.phoneNumber);
      payload.append('latitude', String(form.location.lat));
      payload.append('longitude', String(form.location.lng));
      payload.append('address', form.address || '');
      if (imageFile) payload.append('image', imageFile);

      if (editing) {
        await clientAPI.update(editing.client_id, payload);
        toast.success('Client updated');
      } else {
        await clientAPI.create(payload);
        toast.success('Client added');
      }

      setShowModal(false);
      fetchClients(editing ? page : 1);
      if (!editing) setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save client');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (client) => {
    try {
      await clientAPI.setStatus(client.client_id, !client.is_active);
      toast.success(client.is_active ? 'Client archived' : 'Client restored');
      fetchClients(page);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update client');
    }
  };

  // ── Business Name Sorting ────────────────────────────────────────────
  // Reversing in SQL, not here: the page holds ITEMS_PER_PAGE rows, so a local
  // sort would only ever reverse the slice already on screen.
  const handleSort = () => {
    const next = sortDir === 'asc' ? 'desc' : 'asc';
    setSortDir(next);
    setPage(1);
    fetchClients(1, undefined, next);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await clientAPI.remove(deleteTarget.client_id);
      toast.success('Client deleted');
      setDeleteTarget(null);
      fetchClients(1);
      setPage(1);
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.error || 'Failed to delete client');
      // A client with orders can only be archived — offer that instead.
      if (data?.canArchive) {
        setDeleteTarget(null);
        toggleArchive(deleteTarget);
      }
    }
  };

  return (
    <Layout>
      <div className="flex justify-between items-center" style={{ marginBottom: '0.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Clients</h1>
          <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
            Verified shops your salesmen can place orders for
          </p>
        </div>
        <button className="btn btn-primary" onClick={openCreate}>+ Add Client</button>
      </div>

      {/* Search */}
      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="client-search">
          Search by business name, phone or address
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input
            id="client-search"
            className="form-input"
            value={search}
            onChange={(e) => {
              const value = e.target.value;
              setSearch(value);
              if (searchDebounce.current) clearTimeout(searchDebounce.current);
              searchDebounce.current = setTimeout(() => {
                setPage(1);
                fetchClients(1, value);
              }, 300);
            }}
            style={{ marginBottom: 0, flex: 1 }}
          />
          {!loading && total > 0 && (
            <span style={{ fontSize: '0.8rem', color: '#64748b', whiteSpace: 'nowrap', fontWeight: 500 }}>
              {clients.length} of {total}
            </span>
          )}
        </div>
      </div>

      {loading ? (
        <p>Loading clients…</p>
      ) : clients.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <p className="text-gray-500" style={{ marginBottom: '1rem' }}>
            No clients yet. Salesmen can only order for clients you add here.
          </p>
          <button className="btn btn-primary" onClick={openCreate}>+ Add your first client</button>
        </div>
      ) : (
        <div className="card">
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Storefront</th>
                  <SortableTh
                    label="Business"
                    sortKey="business_name"
                    activeKey="business_name"
                    dir={sortDir}
                    onSort={handleSort}
                  />
                  <th>Phone</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => (
                  <tr key={client.client_id} style={{ opacity: client.is_active ? 1 : 0.55 }}>
                    <td>
                      {client.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={mediaUrl(client.imageUrl)}
                          alt={`${client.business_name} storefront`}
                          style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6 }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 64, height: 48, borderRadius: 6, background: 'var(--gray-100)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '1.1rem',
                          }}
                          title="No photo"
                        >
                          🏪
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{client.business_name}</div>
                      {client.address && (
                        <div className="text-sm text-gray-500">{client.address}</div>
                      )}
                    </td>
                    <td className="text-sm">{client.phone_number}</td>
                    <td className="text-sm" style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>
                      {client.latitude.toFixed(4)}, {client.longitude.toFixed(4)}
                    </td>
                    <td>
                      <span className={`badge ${client.is_active ? 'badge-success' : 'badge-warning'}`}>
                        {client.is_active ? 'active' : 'archived'}
                      </span>
                    </td>
                    <td>
                      <div className="flex gap-2" style={{ flexDirection: 'column', gap: '0.25rem' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => openEdit(client)}>
                          ✏️ Edit
                        </button>
                        <button className="btn btn-secondary btn-sm" onClick={() => toggleArchive(client)}>
                          {client.is_active ? '📦 Archive' : '↩ Restore'}
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(client)}>
                          🗑️ Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={page}
            totalItems={total}
            pageSize={ITEMS_PER_PAGE}
            onPageChange={(p) => { setPage(p); fetchClients(p); }}
          />
        </div>
      )}

      {/* Create / Edit modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => !saving && setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px' }}>
            <h2 style={{ marginBottom: '1rem' }}>
              {editing ? 'Edit Client' : 'Add Client'}
            </h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Business Name</label>
                <input
                  className="form-input"
                  value={form.businessName}
                  onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Phone Number</label>
                <PhoneInput
                  dialCode={country.dialCode}
                  countryCode={country.countryCode}
                  value={form.phoneNumber}
                  onChange={(phoneNumber) => setForm({ ...form, phoneNumber })}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Location</label>
                <LocationPicker
                  value={form.location}
                  onChange={(location) => setForm((f) => ({ ...f, location }))}
                  onAddressResolved={(placeName) =>
                    setForm((f) => ({ ...f, address: f.address || placeName }))
                  }
                />
              </div>

              <div className="form-group">
                <label className="form-label">Address / Landmark <span className="text-gray-500">(optional)</span></label>
                <input
                  className="form-input"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">
                  Storefront Photo <span className="text-gray-500">(JPEG, optional, max 5 MB)</span>
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,.jpg,.jpeg"
                  onChange={handleImageChange}
                  className="form-input"
                  style={{ padding: '0.5rem' }}
                />
                {imagePreview && (
                  <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imagePreview}
                      alt="Storefront preview"
                      style={{ width: 140, height: 100, objectFit: 'cover', borderRadius: 8 }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setImageFile(null);
                        setImagePreview(editing ? mediaUrl(editing.imageUrl) : null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                    >
                      Reset
                    </button>
                  </div>
                )}
              </div>

              <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editing ? 'Save Changes' : 'Add Client'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowModal(false)}
                  disabled={saving}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px' }}>
            <h2 style={{ color: '#ef4444' }}>🗑️ Delete Client</h2>
            <p style={{ margin: '1rem 0' }}>
              Delete <strong>{deleteTarget.business_name}</strong>? If they already have
              orders this will archive them instead, so the order history survives.
            </p>
            <div className="flex gap-3" style={{ marginTop: '1.5rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-danger" onClick={confirmDelete}>Yes, Delete</button>
              <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
