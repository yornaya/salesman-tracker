/**
 * ORDER BY construction.
 *
 * The list endpoints take a sort *key* from the query string. These cover the
 * two things that matter: the key can never become SQL, and the resulting
 * order is total, so pagination doesn't drop or repeat rows.
 */

const { buildOrderBy, TEXT } = require('../src/utils/sorting');

const SPEC = {
  columns: {
    product_name: TEXT('product_name'),
    category: { expr: TEXT('category'), then: `${TEXT('product_name')} ASC` },
    stock: 'quantity_available',
    price: 'price',
  },
  defaultKey: 'product_name',
  defaultDir: 'asc',
  tiebreaker: 'product_id',
};

describe('buildOrderBy', () => {
  describe('key selection', () => {
    test('uses the requested column', () => {
      const { orderBy, sortBy } = buildOrderBy({ sortBy: 'price' }, SPEC);
      expect(sortBy).toBe('price');
      expect(orderBy).toMatch(/^price ASC/);
    });

    test('falls back to the default when none is given', () => {
      const { sortBy, sortDir } = buildOrderBy({}, SPEC);
      expect(sortBy).toBe('product_name');
      expect(sortDir).toBe('asc');
    });

    test('honours a default direction of desc', () => {
      const { sortDir, orderBy } = buildOrderBy({}, { ...SPEC, defaultDir: 'desc' });
      expect(sortDir).toBe('desc');
      expect(orderBy).toMatch(/DESC/);
    });

    // An unknown key is ignored rather than rejected: a stale bookmark should
    // still render a list, not a 400.
    test.each(['nonsense', 'product_id', ''])('ignores the unknown key %p', (key) => {
      expect(buildOrderBy({ sortBy: key }, SPEC).sortBy).toBe('product_name');
    });

    // `columns` is consulted with hasOwnProperty, so inherited Object members
    // are not sortable keys — otherwise `?sortBy=constructor` would resolve.
    test.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
      'does not treat the prototype member %p as a column',
      (key) => {
        expect(buildOrderBy({ sortBy: key }, SPEC).sortBy).toBe('product_name');
      }
    );

    test('ignores a non-string key', () => {
      // Express gives an array for a repeated param: ?sortBy=price&sortBy=x
      expect(buildOrderBy({ sortBy: ['price', 'x'] }, SPEC).sortBy).toBe('product_name');
      expect(buildOrderBy({ sortBy: { toString: () => 'price' } }, SPEC).sortBy).toBe('product_name');
    });
  });

  describe('injection resistance', () => {
    const PAYLOADS = [
      "price; DROP TABLE inventory--",
      'price UNION SELECT password_hash FROM merchants',
      "1; DELETE FROM orders WHERE 't'='t'",
      'price)--',
    ];

    test.each(PAYLOADS)('never emits %p', (payload) => {
      const { orderBy } = buildOrderBy({ sortBy: payload, sortDir: payload }, SPEC);
      // The clause is assembled only from strings this repo wrote.
      expect(orderBy).toBe('LOWER(product_name) ASC NULLS LAST, product_id');
      expect(orderBy).not.toMatch(/DROP|UNION|DELETE|--|;/i);
    });

    test('direction is a closed set, not passed through', () => {
      expect(buildOrderBy({ sortDir: 'DESC; DROP TABLE x' }, SPEC).sortDir).toBe('asc');
      expect(buildOrderBy({ sortDir: 'DESC' }, SPEC).sortDir).toBe('desc');
      expect(buildOrderBy({ sortDir: 'DeSc' }, SPEC).sortDir).toBe('desc');
    });
  });

  describe('clause shape', () => {
    test('always ends with the unique tiebreaker', () => {
      // Without it, LIMIT/OFFSET over equal sort values can show a row on two
      // pages and skip another entirely.
      for (const key of Object.keys(SPEC.columns)) {
        expect(buildOrderBy({ sortBy: key }, SPEC).orderBy).toMatch(/, product_id$/);
      }
    });

    test('sorts text case-insensitively', () => {
      // Byte order would file 'Zebra' before 'apple'.
      expect(buildOrderBy({ sortBy: 'product_name' }, SPEC).orderBy)
        .toContain('LOWER(product_name)');
    });

    test('keeps empty values at the bottom in both directions', () => {
      expect(buildOrderBy({ sortBy: 'category', sortDir: 'asc' }, SPEC).orderBy)
        .toContain('NULLS LAST');
      expect(buildOrderBy({ sortBy: 'category', sortDir: 'desc' }, SPEC).orderBy)
        .toContain('NULLS LAST');
    });

    test('a grouped column carries its secondary ordering', () => {
      const { orderBy } = buildOrderBy({ sortBy: 'category', sortDir: 'desc' }, SPEC);
      // Category reverses, but names stay A→Z inside each group.
      expect(orderBy).toBe(
        'LOWER(category) DESC NULLS LAST, LOWER(product_name) ASC, product_id'
      );
    });
  });
});
