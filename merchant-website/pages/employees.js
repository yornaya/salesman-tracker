import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import EmployeeCard from '../components/EmployeeCard';
import Pagination from '../components/Pagination';
import { employeeAPI } from '../services/api';
import PhoneInput from '../components/PhoneInput';
import GeofencePicker from '../components/GeofencePicker';
import { useMerchantCountry } from '../lib/useMerchant';
import { toNational } from '../lib/countries';

const ITEMS_PER_PAGE = 10;

export default function EmployeesPage() {
  const router = useRouter();
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [newEmployee, setNewEmployee] = useState({
    name: '',
    phoneNumber: '',
    assignedRegion: '',
    geofence: null,
  });
  const [editForm, setEditForm] = useState({
    name: '',
    phoneNumber: '',
    assignedRegion: '',
    geofence: null,
  });
  // Read after hydration so server and client markup match.
  // From the cookie store, not an effect: the dial code is right on the
  // first render instead of correcting itself a moment later.
  const country = useMerchantCountry();
  const [createdCredentials, setCreatedCredentials] = useState(null);
  const [creating, setCreating] = useState(false);

  // Search state
  const [search, setSearch] = useState('');
  const searchDebounce = useRef(null);

  const handleSearchChange = (e) => {
    const value = e.target.value;
    setSearch(value);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(() => {
      setPage(1);
      fetchEmployees(1, value);
    }, 300);
  };

  // Reset password state
  const [resetPasswordData, setResetPasswordData] = useState(null);
  const [resettingPassword, setResettingPassword] = useState(false);

  // Delete confirmation
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingEmployee, setDeletingEmployee] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Declared above the effect that calls it. Below, the effect closed over a
  // `const` still in its temporal dead zone — legal only because effects run
  // after render, and the same shape as a crash this project already had.
  const fetchEmployees = async (p, searchTerm) => {
    try {
      const params = { page: p || page, limit: ITEMS_PER_PAGE };
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;
      if (effectiveSearch) params.search = effectiveSearch;
      const res = await employeeAPI.list(params);
      setEmployees(res.data.employees || []);
      if (res.data.total !== undefined) setTotal(res.data.total);
    } catch {
      toast.error('Failed to load employees');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!Cookies.get(FLAG_COOKIE)) {
      router.push('/login');
      return;
    }
    fetchEmployees(1);
  }, []);


  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await employeeAPI.create(newEmployee);
      setCreatedCredentials({
        employeeCode: res.data.employee?.employeeCode,
        password: res.data.credentials?.password,
      });
      toast.success('Employee created!');
      setNewEmployee({ name: '', phoneNumber: '', assignedRegion: '', geofence: null });
      fetchEmployees(1);
      setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create employee');
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (employee) => {
    setEditingEmployee(employee);
    setEditForm({
      name: employee.name || '',
      // Stored numbers are E.164; the form edits the national part only.
      phoneNumber: toNational(employee.phone_number, country.countryCode),
      assignedRegion: employee.assigned_region || '',
      // Reconstructed from the flat columns the API returns.
      geofence: employee.geofence_radius_m
        ? {
            latitude: parseFloat(employee.geofence_latitude),
            longitude: parseFloat(employee.geofence_longitude),
            radiusM: employee.geofence_radius_m,
          }
        : null,
    });
    setShowEditModal(true);
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    try {
      await employeeAPI.update(editingEmployee.employee_id, editForm);
      toast.success('Employee updated');
      setShowEditModal(false);
      setEditingEmployee(null);
      fetchEmployees(1);
      setPage(1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update employee');
    }
  };

  const handleStatusChange = async (id, status) => {
    try {
      await employeeAPI.updateStatus(id, status);
      toast.success(`Employee status updated to ${status}`);
      fetchEmployees();
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleResetPassword = async (employee) => {
    setResettingPassword(true);
    try {
      const res = await employeeAPI.resetPassword(employee.employee_id);
      setResetPasswordData({
        name: employee.name,
        password: res.data.credentials?.password,
      });
      toast.success('Password reset for ' + employee.name);
    } catch {
      toast.error('Failed to reset password.');
    } finally {
      setResettingPassword(false);
    }
  };

  const handleDelete = (employee) => {
    setDeletingEmployee(employee);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!deletingEmployee) return;
    setDeleting(true);
    try {
      await employeeAPI.remove(deletingEmployee.employee_id);
      toast.success('Employee deleted successfully.');
      setShowDeleteModal(false);
      setDeletingEmployee(null);
      fetchEmployees(1);
      setPage(1);
    } catch {
      toast.error('Failed to delete employee.');
    } finally {
      setDeleting(false);
    }
  };

  const closeDeleteModal = () => {
    if (deleting) return;
    setShowDeleteModal(false);
    setDeletingEmployee(null);
  };

  const closeModal = () => {
    setShowCreateModal(false);
    setCreatedCredentials(null);
  };

  return (
    <Layout>
      <div className="flex justify-between items-center" style={{ marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Employees</h1>
          <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
            Manage your sales team
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
          + Add Salesman
        </button>
      </div>

      {/* Search */}
      <div className="card" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
        <label className="form-label" htmlFor="employee-search">
          Search employees by name or code
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input
            id="employee-search"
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
                fetchEmployees(1, '');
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
              {employees.length} of {total}
            </span>
          )}
        </div>
      </div>

      {loading ? (
        <p>Loading employees...</p>
      ) : employees.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <p className="text-gray-500">
            {search ? `No employees matching "${search}".` : 'No employees yet. Click "Add Salesman" to create one.'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid-2">
            {employees.map((emp) => (
                <EmployeeCard
                  key={emp.employee_id}
                  employee={emp}
                  onStatusChange={handleStatusChange}
                  onEdit={openEdit}
                  onDelete={handleDelete}
                  onResetPassword={handleResetPassword}
                />
              ))}
          </div>
          <Pagination
            currentPage={page}
            totalItems={total}
            pageSize={ITEMS_PER_PAGE}
            onPageChange={(p) => {
              setPage(p);
              fetchEmployees(p);
            }}
          />
        </>
      )}

      {/* Create Employee Modal */}
      {showCreateModal && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            {createdCredentials ? (
              <>
                <h2>Employee Created!</h2>
                <div
                  className="card"
                  style={{
                    background: 'var(--success)',
                    color: '#fff',
                    border: 'none',
                    marginBottom: '1rem',
                  }}
                >
                  <p style={{ fontWeight: 600, marginBottom: '0.5rem' }}>
                    ⚠️ Share these credentials securely with the employee
                  </p>
                  <p>Employee Code: <strong>{createdCredentials.employeeCode}</strong></p>
                  <p>Password: <strong>{createdCredentials.password}</strong></p>
                </div>
                <button className="btn btn-primary" onClick={closeModal}>
                  Done
                </button>
              </>
            ) : (
              <>
                <h2>Add Salesman</h2>
                <form onSubmit={handleCreate}>
                  <div className="form-group">
                    <label className="form-label">Full Name</label>
                    <input
                      className="form-input"
                      value={newEmployee.name}
                      onChange={(e) => setNewEmployee({ ...newEmployee, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Phone Number</label>
                    <PhoneInput
                      dialCode={country.dialCode}
                      countryCode={country.countryCode}
                      value={newEmployee.phoneNumber}
                      onChange={(phoneNumber) => setNewEmployee({ ...newEmployee, phoneNumber })}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Assigned Region</label>
                    <input
                      className="form-input"
                      value={newEmployee.assignedRegion}
                      onChange={(e) => setNewEmployee({ ...newEmployee, assignedRegion: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Working area (optional)</label>
                    <GeofencePicker
                      value={newEmployee.geofence}
                      onChange={(g) => setNewEmployee({ ...newEmployee, geofence: g })}
                    />
                  </div>
                  <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                    <button type="submit" className="btn btn-primary" disabled={creating}>
                      {creating ? 'Creating...' : 'Create'}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={closeModal}>
                      Cancel
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPasswordData && (
        <div className="modal-overlay" onClick={() => setResetPasswordData(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>🔑</div>
              <h2 style={{ marginBottom: '0.5rem' }}>Password Reset</h2>
              <p style={{ color: '#64748b', fontSize: '0.95rem', marginBottom: '1rem' }}>
                Password has been reset for <strong>{resetPasswordData.name}</strong>.
                Share the new password securely with the employee.
              </p>
              <div
                className="card"
                style={{
                  background: '#eef2ff',
                  border: '1px solid #c7d2fe',
                  marginBottom: '1rem',
                  padding: '1rem',
                }}
              >
                <p style={{ fontSize: '0.8rem', color: '#4338ca', marginBottom: '0.25rem', fontWeight: 600 }}>
                  New Password
                </p>
                <p style={{ fontSize: '1.5rem', fontWeight: 700, color: '#6366f1', fontFamily: 'monospace', letterSpacing: 2 }}>
                  {resetPasswordData.password}
                </p>
              </div>
              <button className="btn btn-primary" onClick={() => setResetPasswordData(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Employee Confirmation Modal */}
      {showDeleteModal && deletingEmployee && (
        <div className="modal-overlay" onClick={closeDeleteModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>🗑️</div>
              <h2 style={{ color: '#dc2626', marginBottom: '0.5rem' }}>Delete Employee?</h2>
              <p style={{ color: '#64748b', fontSize: '0.95rem', marginBottom: '1rem', lineHeight: 1.5 }}>
                Are you sure you want to delete <strong>{deletingEmployee.name}</strong>?
              </p>
              <div
                className="card"
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#991b1b',
                  fontSize: '0.85rem',
                  textAlign: 'left',
                  marginBottom: '1.5rem',
                  padding: '0.75rem 1rem',
                }}
              >
                ⚠️ This will permanently remove the employee and all their associated data
                (orders, location logs, etc.). <strong>This action cannot be undone.</strong>
              </div>
              <div className="flex gap-3" style={{ justifyContent: 'center' }}>
                <button
                  className="btn btn-danger"
                  onClick={confirmDelete}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting...' : 'Yes, Delete'}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={closeDeleteModal}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Employee Modal */}
      {showEditModal && editingEmployee && (
        <div className="modal-overlay" onClick={() => setShowEditModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Edit Employee</h2>
            <form onSubmit={handleEditSubmit}>
              <div className="form-group">
                <label className="form-label">Full Name</label>
                <input
                  className="form-input"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Phone Number</label>
                <PhoneInput
                  dialCode={country.dialCode}
                  countryCode={country.countryCode}
                  value={editForm.phoneNumber}
                  onChange={(phoneNumber) => setEditForm({ ...editForm, phoneNumber })}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Assigned Region</label>
                <input
                  className="form-input"
                  value={editForm.assignedRegion}
                  onChange={(e) => setEditForm({ ...editForm, assignedRegion: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Working area (optional)</label>
                <GeofencePicker
                  value={editForm.geofence}
                  onChange={(g) => setEditForm({ ...editForm, geofence: g })}
                />
              </div>
              <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary">
                  Save Changes
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setShowEditModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Layout>
  );
}
