import { maxNationalDigits } from '../lib/countries';

/**
 * Phone field that shows the merchant's dial code as a fixed, non-editable
 * prefix and accepts only the national digits.
 *
 * The dial code is never part of the typed value — the server composes the
 * stored E.164 number from the merchant's country. That's what stops "+91"
 * appearing in the input for merchants who aren't in India.
 */
export default function PhoneInput({
  dialCode,
  countryCode,
  value,
  onChange,
  required = false,
  id,
}) {
  const maxDigits = maxNationalDigits(countryCode);

  return (
    <div style={{ display: 'flex', alignItems: 'stretch' }}>
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '0 0.75rem',
          background: 'var(--gray-100)',
          border: '1px solid var(--gray-200)',
          borderRight: 'none',
          borderRadius: '8px 0 0 8px',
          color: 'var(--gray-700)',
          fontSize: '0.95rem',
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
        }}
        aria-hidden="true"
      >
        {dialCode}
      </span>
      <input
        id={id}
        className="form-input"
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        // Digits only — pasting a formatted number still lands correctly.
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, maxDigits))}
        maxLength={maxDigits}
        required={required}
        aria-label={`Phone number, ${dialCode}`}
        style={{ borderRadius: '0 8px 8px 0', marginBottom: 0, flex: 1 }}
      />
    </div>
  );
}
