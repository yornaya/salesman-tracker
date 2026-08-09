import coreWebVitals from 'eslint-config-next/core-web-vitals';

/**
 * ESLint 9 flat config.
 *
 * Replaces .eslintrc.json, which ESLint 9 no longer reads by default, and the
 * `next lint` command, which Next 16 removed — the script is now `eslint .`.
 *
 * eslint-config-next 16 ships as a flat config already, so it is spread in
 * directly. Passing it through FlatCompat, as create-next-app used to
 * generate, tries to validate it against the old schema and dies on a
 * circular structure.
 */
export default [
  {
    ignores: ['.next/**', 'node_modules/**', 'out/**', 'coverage/**'],
  },
  ...coreWebVitals,
  {
    rules: {
      // Navigation here is a mix of <a> with a router.push handler and real
      // links; the rule fires on the former without a problem to fix.
      '@next/next/no-html-link-for-pages': 'off',

      // ─── React Compiler rules, new in eslint-config-next 16 ──────────
      //
      // refs and immutability are clean and stay errors, so the hazards they
      // caught cannot come back: ref writes during render in the map pickers,
      // and effects closing over a `const` still in its temporal dead zone —
      // the second being the exact shape of a crash this project already had.
      //
      // set-state-in-effect is a warning, and the remaining seven are all one
      // pattern: a page fetching its first page of data on mount. The state
      // updates all happen after an await, and there is no way to load data
      // on mount without eventually setting state; clearing the rule would
      // mean adding a data-fetching library, which is a much larger decision
      // than a lint fix. Left visible rather than switched off.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
];
