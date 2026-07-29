import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PhoneInput from '../components/PhoneInput';
import { COUNTRIES, toNational, dialCodeFor, maxNationalDigits } from '../lib/countries';

/**
 * The point of this component: the dial code is displayed, never typed. A
 * merchant in Singapore must not see "+91" sitting in the input.
 */
describe('PhoneInput', () => {
  const setup = (props = {}) => {
    const onChange = jest.fn();
    const utils = render(
      <PhoneInput
        dialCode="+91"
        countryCode="IN"
        value=""
        onChange={onChange}
        {...props}
      />
    );
    return { onChange, input: utils.container.querySelector('input'), ...utils };
  };

  test('shows the dial code outside the editable field', () => {
    const { input } = setup();

    expect(screen.getByText('+91')).toBeInTheDocument();
    expect(input).toHaveValue('');
  });

  test('renders the merchant country dial code, not a hardcoded +91', () => {
    setup({ dialCode: '+65', countryCode: 'SG' });

    expect(screen.getByText('+65')).toBeInTheDocument();
    expect(screen.queryByText('+91')).not.toBeInTheDocument();
  });

  test('reports only the digits typed', async () => {
    const { onChange, input } = setup();

    await userEvent.type(input, '9');

    expect(onChange).toHaveBeenCalledWith('9');
  });

  test('strips non-digits from pasted input', async () => {
    const { onChange, input } = setup();

    await userEvent.click(input);
    await userEvent.paste('(987) 654-3210');

    expect(onChange).toHaveBeenCalledWith('9876543210');
  });

  test('refuses to accept a pasted country code as digits', async () => {
    const { onChange, input } = setup();

    await userEvent.click(input);
    await userEvent.paste('+91 98765 43210');

    // The "+" is dropped and the result is clipped to the national length,
    // so the dial code can never end up duplicated in the stored number.
    expect(onChange).toHaveBeenCalledWith('9198765432');
  });

  test('caps input at the national length for the country', async () => {
    const { onChange, input } = setup({ dialCode: '+65', countryCode: 'SG' });

    await userEvent.click(input);
    await userEvent.paste('98765432109999');

    expect(onChange).toHaveBeenCalledWith('98765432'); // Singapore is 8 digits
    expect(input).toHaveAttribute('maxLength', '8');
  });

  test('uses a numeric keypad on mobile', () => {
    const { input } = setup();

    expect(input).toHaveAttribute('inputMode', 'numeric');
    expect(input).toHaveAttribute('type', 'tel');
  });
});

describe('country helpers', () => {
  test('every supported country resolves to a dial code', () => {
    for (const c of COUNTRIES) {
      expect(dialCodeFor(c.code)).toBe(c.dialCode);
      expect(maxNationalDigits(c.code)).toBe(Math.max(...c.nationalDigits));
    }
  });

  test('unknown country falls back to the default market', () => {
    expect(dialCodeFor('XX')).toBe('+91');
  });

  test('toNational strips the stored dial code for edit forms', () => {
    expect(toNational('+919876543210', 'IN')).toBe('9876543210');
    expect(toNational('+6598765432', 'SG')).toBe('98765432');
  });

  test('toNational tolerates a number already in national form', () => {
    expect(toNational('9876543210', 'IN')).toBe('9876543210');
    expect(toNational('', 'IN')).toBe('');
    expect(toNational(null, 'IN')).toBe('');
  });
});
