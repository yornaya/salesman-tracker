const statusColors = {
  active: 'badge-success',
  suspended: 'badge-danger',
};

export default function EmployeeCard({ employee, onStatusChange, onEdit, onDelete, onResetPassword }) {
  const statusClass = statusColors[employee.status] || 'badge-info';

  return (
    <div className="card">
      <div className="flex justify-between items-center" style={{ marginBottom: '0.75rem' }}>
        <div className="flex items-center gap-3">
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              background: 'var(--primary-light)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--primary)',
              fontWeight: 700,
              fontSize: '1rem',
            }}
          >
            {employee.name?.charAt(0).toUpperCase()}
          </div>
          <div>
            <div style={{ fontWeight: 600 }}>{employee.name}</div>
            <div className="text-sm text-gray-500">{employee.phone_number}</div>
          </div>
        </div>
        <span className={`badge ${statusClass}`}>{employee.status}</span>
      </div>

      <div style={{ display: 'flex', gap: '2rem', fontSize: '0.875rem', color: 'var(--gray-600)' }}>
        <div>
          <span className="text-gray-500">Code:</span>{' '}
          <span style={{ fontWeight: 600, fontFamily: 'monospace' }}>{employee.employee_code}</span>
        </div>
        <div>
          <span className="text-gray-500">Region:</span>{' '}
          {employee.assigned_region || 'Unassigned'}
        </div>
      </div>

      <div style={{ marginTop: '1rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => onEdit(employee)}
        >
          ✏️ Edit
        </button>
        {employee.status !== 'active' && (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => onStatusChange(employee.employee_id, 'active')}
          >
            Activate
          </button>
        )}
        {employee.status === 'active' && (
          <button
            className="btn btn-danger btn-sm"
            onClick={() => onStatusChange(employee.employee_id, 'suspended')}
          >
            Suspend
          </button>
        )}
        {onResetPassword && (
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onResetPassword(employee)}
          >
            🔑 Reset Password
          </button>
        )}
        {onDelete && (
          <button
            className="btn btn-outline-danger btn-sm"
            onClick={() => onDelete(employee)}
            style={{ marginLeft: 'auto' }}
          >
            🗑️ Delete
          </button>
        )}
      </div>
    </div>
  );
}
