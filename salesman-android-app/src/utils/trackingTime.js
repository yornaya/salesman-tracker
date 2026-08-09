import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * How long the salesman has been on duty, today and over the past week.
 *
 * All of this used to be copied into four files — the map screen's timer, its
 * stop button, the forced-logout path and the profile screen's logout — each
 * doing the same arithmetic slightly differently, and none of them handling a
 * session that runs past midnight.
 *
 * That gap is what produced a timer stuck at exactly 24:00:00. Starting a
 * session on Monday and opening the app on Tuesday reset the day's counter but
 * left the session anchored to Monday, so "elapsed" was measured from
 * yesterday, overflowed the day, and hit the 24-hour clamp. Pressing Stop then
 * wrote that clamped figure into the weekly log, so Past Week showed 24:00:00
 * as well.
 *
 * The rule this module keeps: a day's total only ever counts time that fell
 * inside that day. A session crossing midnight is split — the part before goes
 * to yesterday, the part after starts today from zero.
 */

const SESSION_START_KEY = 'tracking_session_start';
const CUMULATIVE_KEY = 'tracking_cumulative_seconds';
const TRACKING_DATE_KEY = 'tracking_date';
const WEEKLY_TRACKING_KEY = 'tracking_weekly_log';
const WEEKLY_LOG_DATE_KEY = 'tracking_weekly_log_date';

/** A day cannot hold more than this, whatever the clocks say. */
const MAX_SECONDS_PER_DAY = 86400;

/** How many days of history the weekly figure looks back over. */
const HISTORY_DAYS = 7;

/** Local calendar date as YYYY-MM-DD. Sorts correctly as a string. */
export function dateStr(date = new Date()) {
  return (
    `${date.getFullYear()}-` +
    `${String(date.getMonth() + 1).padStart(2, '0')}-` +
    `${String(date.getDate()).padStart(2, '0')}`
  );
}

/** Local midnight at the start of the given day, in epoch milliseconds. */
function startOfDayMs(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const readInt = async (key) => parseInt(await AsyncStorage.getItem(key), 10) || 0;

const clampDay = (seconds) => Math.max(0, Math.min(seconds, MAX_SECONDS_PER_DAY));

/** Read the weekly log, tolerating a missing or corrupt entry. */
async function readLog() {
  try {
    const raw = await AsyncStorage.getItem(WEEKLY_TRACKING_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Write the weekly log, dropping anything older than the history window. */
async function writeLog(log) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - HISTORY_DAYS);
  const oldest = dateStr(cutoff);

  const trimmed = {};
  for (const [date, seconds] of Object.entries(log)) {
    if (date >= oldest) trimmed[date] = clampDay(parseInt(seconds, 10) || 0);
  }
  await AsyncStorage.setItem(WEEKLY_TRACKING_KEY, JSON.stringify(trimmed));
}

/** Set once the values left behind by the old timer have been discarded. */
const HEALED_KEY = 'tracking_time_healed_v1';

/**
 * Discard totals the previous version fabricated.
 *
 * The old timer measured a running session from whenever it began rather than
 * from midnight, so a shift left un-stopped overnight produced a number larger
 * than a day, which the 24-hour cap turned into exactly 86400. Stopping then
 * wrote that to storage, where it stayed: fixing the arithmetic prevents new
 * ones, but a device that already has 86400 recorded for today keeps showing
 * 24:00:00 until the date changes.
 *
 * Anything sitting exactly on the cap is treated as one of those. In principle
 * a real day could reach it, but only by tracking continuously for a full
 * twenty-four hours, and such a value would be indistinguishable from the bug
 * anyway. Runs once, so a genuine one recorded later survives.
 */
async function healCappedTotals() {
  if (await AsyncStorage.getItem(HEALED_KEY)) return;

  if ((await readInt(CUMULATIVE_KEY)) >= MAX_SECONDS_PER_DAY) {
    await AsyncStorage.setItem(CUMULATIVE_KEY, '0');
  }

  const log = await readLog();
  const kept = Object.fromEntries(
    Object.entries(log).filter(([, seconds]) => (parseInt(seconds, 10) || 0) < MAX_SECONDS_PER_DAY)
  );
  if (Object.keys(kept).length !== Object.keys(log).length) {
    await AsyncStorage.setItem(WEEKLY_TRACKING_KEY, JSON.stringify(kept));
  }

  await AsyncStorage.setItem(HEALED_KEY, '1');
}

/**
 * Bring stored state in line with the wall clock, splitting any session that
 * has crossed midnight.
 *
 * Safe to call as often as you like. Everything else in this module calls it
 * first, so no caller has to remember to.
 *
 * @param {number} [now]
 * @returns {Promise<string>} today's date string
 */
export async function rollOverIfNewDay(now = Date.now()) {
  await healCappedTotals();

  const today = dateStr(new Date(now));
  const storedDate = await AsyncStorage.getItem(TRACKING_DATE_KEY);

  if (storedDate === today) {
    // Same day, but the anchor can still predate it — the old version left one
    // behind on every device that crossed midnight while tracking. Pull it
    // forward so no other path can measure from before today.
    const staleStart = await readInt(SESSION_START_KEY);
    const midnight = startOfDayMs(new Date(now));
    if (staleStart && staleStart < midnight) {
      await AsyncStorage.setItem(SESSION_START_KEY, String(midnight));
    }
    return today;
  }

  const cumulative = await readInt(CUMULATIVE_KEY);
  const sessionStart = await readInt(SESSION_START_KEY);

  // Whatever ran before midnight belongs to the day it ran on, not to today
  // and not to nothing. Without this the tail of an overnight shift vanished.
  if (storedDate) {
    let closingTotal = cumulative;

    if (sessionStart) {
      // The end of the stored day, or of the day the session began if the app
      // was closed for longer than that.
      const endOfStoredDay = startOfDayMs(new Date(`${storedDate}T00:00:00`)) + MAX_SECONDS_PER_DAY * 1000;
      const ranUntil = Math.min(endOfStoredDay, now);
      closingTotal += Math.max(0, Math.floor((ranUntil - sessionStart) / 1000));
    }

    const log = await readLog();
    log[storedDate] = clampDay(closingTotal);
    await writeLog(log);
  }

  // Today starts empty. A session still running is re-anchored to midnight, so
  // its elapsed time is measured from the start of today rather than from
  // whenever it began.
  await AsyncStorage.setItem(CUMULATIVE_KEY, '0');
  await AsyncStorage.setItem(TRACKING_DATE_KEY, today);
  if (sessionStart) {
    await AsyncStorage.setItem(SESSION_START_KEY, String(startOfDayMs(new Date(now))));
  }

  return today;
}

/**
 * Seconds tracked today, including a session still in progress.
 * @returns {Promise<number>}
 */
export async function todaySeconds(now = Date.now()) {
  await rollOverIfNewDay(now);

  const cumulative = await readInt(CUMULATIVE_KEY);
  const sessionStart = await readInt(SESSION_START_KEY);
  if (!sessionStart) return clampDay(cumulative);

  // Never count from before midnight, even if the roll-over has not run for
  // some reason — the clamp should be a backstop, not the thing being read.
  const from = Math.max(sessionStart, startOfDayMs(new Date(now)));
  return clampDay(cumulative + Math.floor((now - from) / 1000));
}

/** Begin a session now, after settling any day boundary first. */
export async function startSession(now = Date.now()) {
  await rollOverIfNewDay(now);
  await AsyncStorage.setItem(SESSION_START_KEY, String(now));
}

/**
 * Fold a session in progress into today's total and clear it.
 * Does nothing when no session is running, so it is safe to call twice.
 */
export async function endSession(now = Date.now()) {
  await rollOverIfNewDay(now);

  const sessionStart = await readInt(SESSION_START_KEY);
  if (!sessionStart) return;

  const cumulative = await readInt(CUMULATIVE_KEY);
  const from = Math.max(sessionStart, startOfDayMs(new Date(now)));
  const total = clampDay(cumulative + Math.floor((now - from) / 1000));

  await AsyncStorage.setItem(CUMULATIVE_KEY, String(total));
  await AsyncStorage.removeItem(SESSION_START_KEY);
}

/** Record today's total in the weekly log. */
export async function logToday(now = Date.now()) {
  const today = await rollOverIfNewDay(now);

  const log = await readLog();
  log[today] = clampDay(await readInt(CUMULATIVE_KEY));
  await writeLog(log);
  await AsyncStorage.setItem(WEEKLY_LOG_DATE_KEY, today);
}

/**
 * Seconds tracked over the history window, excluding today.
 * @returns {Promise<number>}
 */
export async function pastWeekSeconds(now = Date.now()) {
  const today = await rollOverIfNewDay(now);

  const log = await readLog();
  let total = 0;
  for (const [date, seconds] of Object.entries(log)) {
    if (date !== today) total += clampDay(parseInt(seconds, 10) || 0);
  }
  return total;
}

export const KEYS = {
  HEALED_KEY,
  SESSION_START_KEY,
  CUMULATIVE_KEY,
  TRACKING_DATE_KEY,
  WEEKLY_TRACKING_KEY,
  WEEKLY_LOG_DATE_KEY,
};

export const MAX_DAY_SECONDS = MAX_SECONDS_PER_DAY;
