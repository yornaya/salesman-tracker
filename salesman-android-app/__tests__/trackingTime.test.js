/**
 * On-duty Timer Tests
 *
 * The bug these exist for: a session started on one day and still running the
 * next reset the day's counter but left the session anchored to yesterday, so
 * "elapsed" was measured from the previous day. The result overflowed the day
 * and hit the 24-hour clamp, showing exactly 24:00:00 — and pressing Stop then
 * wrote that clamped figure into the weekly log, so the weekly total showed
 * 24:00:00 too.
 *
 * The rule being enforced: a day's total only counts time that fell inside
 * that day.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  dateStr,
  rollOverIfNewDay,
  todaySeconds,
  startSession,
  endSession,
  logToday,
  pastWeekSeconds,
  KEYS,
  MAX_DAY_SECONDS,
} from '../src/utils/trackingTime';

/** Epoch ms for a local date and time, so tests read as wall-clock. */
const at = (y, m, d, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm, 0, 0).getTime();

const HOUR = 3600;

const read = async (key) => AsyncStorage.getItem(key);
const readLog = async () => JSON.parse((await AsyncStorage.getItem(KEYS.WEEKLY_TRACKING_KEY)) || '{}');

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('a session inside one day', () => {
  it('counts from when it started', async () => {
    const start = at(2026, 8, 9, 9, 0);
    await startSession(start);

    expect(await todaySeconds(at(2026, 8, 9, 12, 30))).toBe(3.5 * HOUR);
  });

  it('adds to time already banked today', async () => {
    await startSession(at(2026, 8, 9, 9, 0));
    await endSession(at(2026, 8, 9, 11, 0));
    await startSession(at(2026, 8, 9, 14, 0));

    expect(await todaySeconds(at(2026, 8, 9, 15, 0))).toBe(3 * HOUR);
  });

  it('keeps the total after stopping', async () => {
    await startSession(at(2026, 8, 9, 9, 0));
    await endSession(at(2026, 8, 9, 17, 0));

    expect(await todaySeconds(at(2026, 8, 9, 20, 0))).toBe(8 * HOUR);
  });

  it('is zero before anything happens', async () => {
    expect(await todaySeconds(at(2026, 8, 9, 10, 0))).toBe(0);
  });
});

describe('a session that crosses midnight', () => {
  it('counts only the part that falls today', async () => {
    // On duty from 22:00 Sunday, still on duty at 07:00 Monday.
    await startSession(at(2026, 8, 9, 22, 0));

    const monday = await todaySeconds(at(2026, 8, 10, 7, 0));

    // Seven hours today, not nine, and certainly not the 24-hour clamp.
    expect(monday).toBe(7 * HOUR);
    expect(monday).not.toBe(MAX_DAY_SECONDS);
  });

  it('credits the hours before midnight to the day they happened on', async () => {
    await startSession(at(2026, 8, 9, 22, 0));
    await todaySeconds(at(2026, 8, 10, 7, 0));

    // Without this the tail of an overnight shift simply vanished.
    expect((await readLog())['2026-08-09']).toBe(2 * HOUR);
  });

  it('re-anchors the running session to midnight', async () => {
    await startSession(at(2026, 8, 9, 22, 0));
    await rollOverIfNewDay(at(2026, 8, 10, 7, 0));

    expect(Number(await read(KEYS.SESSION_START_KEY))).toBe(at(2026, 8, 10, 0, 0));
  });

  it('does not carry yesterday\'s banked time into today', async () => {
    await startSession(at(2026, 8, 9, 9, 0));
    await endSession(at(2026, 8, 9, 17, 0));

    expect(await todaySeconds(at(2026, 8, 10, 9, 0))).toBe(0);
  });

  it('stopping the next morning banks only this morning', async () => {
    await startSession(at(2026, 8, 9, 22, 0));
    await endSession(at(2026, 8, 10, 7, 0));

    // This is the write that used to put 86400 into the log.
    expect(await todaySeconds(at(2026, 8, 10, 8, 0))).toBe(7 * HOUR);
    expect(Number(await read(KEYS.CUMULATIVE_KEY))).toBe(7 * HOUR);
  });
});

describe('the app being closed for days', () => {
  it('closes out the day the session began on', async () => {
    await startSession(at(2026, 8, 9, 22, 0));

    // Reopened on the 12th.
    await todaySeconds(at(2026, 8, 12, 10, 0));

    const log = await readLog();
    // The 9th is credited to the end of that day, and capped there.
    expect(log['2026-08-09']).toBe(2 * HOUR);
  });

  it('still reports today from midnight, not from days ago', async () => {
    await startSession(at(2026, 8, 9, 22, 0));

    expect(await todaySeconds(at(2026, 8, 12, 10, 0))).toBe(10 * HOUR);
  });
});

describe('the weekly total', () => {
  it('sums past days and leaves today out', async () => {
    await startSession(at(2026, 8, 7, 9, 0));
    await endSession(at(2026, 8, 7, 17, 0));
    await logToday(at(2026, 8, 7, 17, 0));

    await startSession(at(2026, 8, 8, 9, 0));
    await endSession(at(2026, 8, 8, 13, 0));
    await logToday(at(2026, 8, 8, 13, 0));

    await startSession(at(2026, 8, 9, 9, 0));
    await endSession(at(2026, 8, 9, 12, 0));
    await logToday(at(2026, 8, 9, 12, 0));

    // 8h + 4h from the earlier days; today's 3h is shown separately.
    expect(await pastWeekSeconds(at(2026, 8, 9, 12, 0))).toBe(12 * HOUR);
  });

  it('discards a clamped day left behind by the old version', async () => {
    // A log written by the previous version, with a fabricated full 24h.
    await AsyncStorage.setItem(KEYS.WEEKLY_TRACKING_KEY, JSON.stringify({ '2026-08-08': MAX_DAY_SECONDS }));
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-09');

    expect(await pastWeekSeconds(at(2026, 8, 9, 10, 0))).toBe(0);
  });

  it('keeps real days while discarding the fabricated one', async () => {
    await AsyncStorage.setItem(KEYS.WEEKLY_TRACKING_KEY, JSON.stringify({
      '2026-08-07': 6 * HOUR,
      '2026-08-08': MAX_DAY_SECONDS,
    }));
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-09');

    expect(await pastWeekSeconds(at(2026, 8, 9, 10, 0))).toBe(6 * HOUR);
  });

  it('forgets days beyond the window', async () => {
    await AsyncStorage.setItem(
      KEYS.WEEKLY_TRACKING_KEY,
      JSON.stringify({ '2026-07-01': 5 * HOUR, '2026-08-08': 4 * HOUR })
    );
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-09');

    await logToday(at(2026, 8, 9, 12, 0));

    expect(Object.keys(await readLog()).sort()).toEqual(['2026-08-08', '2026-08-09']);
  });

  it('is zero with no history', async () => {
    expect(await pastWeekSeconds(at(2026, 8, 9, 10, 0))).toBe(0);
  });
});

describe('healing what the old version stored', () => {
  it('clears a poisoned total for today, which no day change would', async () => {
    // Exactly the state on a device that hit the bug: today already recorded
    // at the cap, so the screen kept reading 24:00:00 even after the fix.
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-10');
    await AsyncStorage.setItem(KEYS.CUMULATIVE_KEY, String(MAX_DAY_SECONDS));
    await AsyncStorage.setItem(KEYS.SESSION_START_KEY, String(at(2026, 8, 7, 18, 0)));

    expect(await todaySeconds(at(2026, 8, 10, 8, 15))).toBe(8 * HOUR + 15 * 60);
  });

  it('pulls a stale anchor forward even when the date has not changed', async () => {
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-10');
    await AsyncStorage.setItem(KEYS.SESSION_START_KEY, String(at(2026, 8, 7, 18, 0)));

    await rollOverIfNewDay(at(2026, 8, 10, 8, 15));

    expect(Number(await read(KEYS.SESSION_START_KEY))).toBe(at(2026, 8, 10, 0, 0));
  });

  it('runs once, so a legitimate full day recorded later survives', async () => {
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-09');
    await todaySeconds(at(2026, 8, 9, 10, 0));           // heal runs here
    expect(await read(KEYS.HEALED_KEY)).toBe('1');

    await AsyncStorage.setItem(KEYS.WEEKLY_TRACKING_KEY, JSON.stringify({ '2026-08-08': MAX_DAY_SECONDS }));

    expect(await pastWeekSeconds(at(2026, 8, 9, 11, 0))).toBe(MAX_DAY_SECONDS);
  });
});

describe('robustness', () => {
  it('survives a corrupt weekly log', async () => {
    await AsyncStorage.setItem(KEYS.WEEKLY_TRACKING_KEY, 'not json at all');

    await expect(pastWeekSeconds(at(2026, 8, 9, 10, 0))).resolves.toBe(0);
  });

  it('caps a single day at 24 hours', async () => {
    // A clock jump, or a device asleep with the session open. The one-time
    // heal is marked done, so this exercises the ongoing backstop rather than
    // the migration.
    await AsyncStorage.setItem(KEYS.HEALED_KEY, '1');
    await AsyncStorage.setItem(KEYS.TRACKING_DATE_KEY, '2026-08-09');
    await AsyncStorage.setItem(KEYS.CUMULATIVE_KEY, String(30 * HOUR));

    expect(await todaySeconds(at(2026, 8, 9, 23, 0))).toBe(MAX_DAY_SECONDS);
  });

  it('never reports a negative total if the clock moves back', async () => {
    await startSession(at(2026, 8, 9, 12, 0));

    expect(await todaySeconds(at(2026, 8, 9, 11, 0))).toBe(0);
  });

  it('ending a session twice does not double count', async () => {
    await startSession(at(2026, 8, 9, 9, 0));
    await endSession(at(2026, 8, 9, 11, 0));
    await endSession(at(2026, 8, 9, 13, 0));

    expect(await todaySeconds(at(2026, 8, 9, 13, 0))).toBe(2 * HOUR);
  });

  it('formats dates so they sort as strings', () => {
    expect(dateStr(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(dateStr(new Date(2026, 11, 25))).toBe('2026-12-25');
    expect('2026-01-05' < '2026-12-25').toBe(true);
  });
});
