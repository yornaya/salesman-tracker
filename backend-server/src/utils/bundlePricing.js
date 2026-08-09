/**
 * Working out what a bundle costs.
 *
 * A bundle prices one of three ways, chosen per bundle:
 *   discount_percent  — that percentage off what the contents come to
 *   discount_flat     — that many rupees off what the contents come to
 *   fixed_price       — this price, regardless of what the contents come to
 *
 * All arithmetic runs in integer paise. `0.1 + 0.2` is the classic reason:
 * money in floating point drifts, and a bundle of twenty parts drifts enough
 * to show up as an off-by-one-paisa on the order total.
 */

/** Rupees (number, string or pg DECIMAL) → integer paise. */
function toPaise(amount) {
  const n = typeof amount === 'number' ? amount : parseFloat(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Integer paise → a 2dp string, the shape DECIMAL(12,2) round-trips as. */
function toRupees(paise) {
  return (paise / 100).toFixed(2);
}

/**
 * @param {object} bundle - pricing_mode plus whichever of the three numbers
 * @param {Array}  components - [{ unit_price, quantity }]
 * @returns {{ listTotal: string, price: string, savings: string }}
 *   listTotal — the contents at their own prices
 *   price     — what the customer actually pays for one of this bundle
 *   savings   — the difference, never negative
 */
function resolveBundlePrice(bundle, components = []) {
  const listPaise = components.reduce(
    (sum, c) => sum + toPaise(c.unit_price) * (parseInt(c.quantity, 10) || 0),
    0
  );

  let pricePaise;
  switch (bundle.pricing_mode) {
    case 'fixed_price':
      pricePaise = toPaise(bundle.fixed_price);
      break;

    case 'discount_flat':
      // A flat discount larger than the contents must not invert into a
      // negative price — the merchant is giving it away, not paying for it.
      pricePaise = Math.max(0, listPaise - toPaise(bundle.discount_flat));
      break;

    case 'discount_percent': {
      const pct = parseFloat(bundle.discount_percent);
      const safePct = Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 100) : 0;
      pricePaise = Math.round((listPaise * (100 - safePct)) / 100);
      break;
    }

    default:
      // An unrecognised mode charges list rather than guessing a discount.
      pricePaise = listPaise;
  }

  return {
    listTotal: toRupees(listPaise),
    price: toRupees(pricePaise),
    // A fixed price above the contents' total is a legitimate choice, but it
    // is a markup, not a saving; savings floors at zero.
    savings: toRupees(Math.max(0, listPaise - pricePaise)),
  };
}

/**
 * How many of this bundle could be built from stock on hand.
 *
 * Services place no limit — labour is not stock. A bundle with no products in
 * it is therefore unlimited, which is why the seed is Infinity.
 */
function bundleStockLimit(components = []) {
  let limit = Infinity;
  for (const c of components) {
    if (c.item_kind !== 'product') continue;
    const per = parseInt(c.quantity, 10) || 0;
    if (per <= 0) continue;
    const have = parseInt(c.quantity_available, 10) || 0;
    limit = Math.min(limit, Math.floor(have / per));
  }
  return limit === Infinity ? null : limit;
}

module.exports = { resolveBundlePrice, bundleStockLimit, toPaise, toRupees };
