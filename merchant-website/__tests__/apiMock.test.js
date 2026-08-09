/**
 * Guards jest.setup.js against drifting from services/api.js.
 *
 * The mock used to omit locationAPI entirely plus several methods, so
 * components importing them got `undefined`, threw, and had the failure
 * swallowed by a silent catch — a stale mock hid real breakage instead of
 * exposing it. This test fails the moment a new API method is added without a
 * matching mock.
 */
import * as mockedApi from '../services/api';

// The real module, bypassing the jest.mock in jest.setup.js.
const realApi = jest.requireActual('../services/api');

const API_GROUPS = [
  'authAPI', 'employeeAPI', 'inventoryAPI',
  // The catalogue is three kinds now: parts, labour and bundles of both.
  'serviceAPI', 'bundleAPI', 'catalogAPI',
  'clientAPI', 'locationAPI', 'orderAPI',
];

describe('jest.setup.js API mock', () => {
  test.each(API_GROUPS)('mocks every method exported by %s', (group) => {
    expect(mockedApi[group]).toBeDefined();

    const expected = Object.keys(realApi[group]).sort();
    const actual = Object.keys(mockedApi[group]).sort();

    expect(actual).toEqual(expected);
  });

  test.each(API_GROUPS)('every %s mock is callable', (group) => {
    for (const [name, fn] of Object.entries(mockedApi[group])) {
      expect(typeof fn).toBe('function');
      expect(jest.isMockFunction(fn)).toBe(true);
      expect(`${group}.${name}`).toBeTruthy();
    }
  });

  test('covers every API group the real module exports', () => {
    const realGroups = Object.keys(realApi).filter((k) => k !== 'default').sort();
    expect(realGroups).toEqual([...API_GROUPS].sort());
  });
});
