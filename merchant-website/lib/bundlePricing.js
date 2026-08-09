/**
 * Bundle price preview for the builder.
 *
 * MUST match backend-server/src/utils/bundlePricing.js. The server's answer is
 * authoritative — this exists only so the merchant sees the price move as they
 * add parts, rather than after saving. If the two ever disagree, the server is
 * right and this is the bug.
 *
 * Integer paise for the same reason as the server: float drift across a
 * twenty-part bundle shows up as an off-by-a-paisa total.
 */

const toPaise = (amount) => {
  const n = typeof amount === 'number' ? amount : parseFloat(amount);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

const toRupees = (paise) => (paise / 100).toFixed(2);

export const PRICING_MODES = [
  { value: 'discount_percent', label: 'Percentage off the contents' },
  { value: 'discount_flat', label: 'Fixed amount off the contents' },
  { value: 'fixed_price', label: 'Fixed price for the bundle' },
];

/**
 * @param {{pricingMode, discountPercent, discountFlat, fixedPrice}} pricing
 * @param {Array<{unitPrice, quantity}>} components
 */
export function previewBundlePrice(pricing, components = []) {
  const listPaise = components.reduce(
    (sum, c) => sum + toPaise(c.unitPrice) * (parseInt(c.quantity, 10) || 0),
    0
  );

  let pricePaise;
  switch (pricing.pricingMode) {
    case 'fixed_price':
      pricePaise = toPaise(pricing.fixedPrice);
      break;
    case 'discount_flat':
      // A discount larger than the contents gives the bundle away; it must not
      // invert into the merchant paying the customer.
      pricePaise = Math.max(0, listPaise - toPaise(pricing.discountFlat));
      break;
    case 'discount_percent': {
      const pct = parseFloat(pricing.discountPercent);
      const safe = Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 100) : 0;
      pricePaise = Math.round((listPaise * (100 - safe)) / 100);
      break;
    }
    default:
      pricePaise = listPaise;
  }

  return {
    listTotal: toRupees(listPaise),
    price: toRupees(pricePaise),
    // A fixed price above the contents is a markup, not a saving.
    savings: toRupees(Math.max(0, listPaise - pricePaise)),
  };
}
