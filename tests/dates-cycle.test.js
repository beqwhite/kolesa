import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayNumber, localDay, monthGrid, shiftMonth, watchLocalDay } from '../v2.1.0/dates.js';
import { cycleAt, validateSettings } from '../v2.1.0/cycle.js';

const scheme = { daysOn: 21, daysOff: 7, startDate: '2024-12-20' };

test('21/7: phase boundaries, next pack and start in the future', () => {
  for (const [date, phase, phaseDay, remaining, nextPack] of [
    ['2024-12-19', null, undefined, undefined, '2024-12-20'],
    ['2024-12-20', 'take', 1, 21, '2025-01-17'],
    ['2025-01-09', 'take', 21, 1, '2025-01-17'],
    ['2025-01-10', 'break', 1, 7, '2025-01-17'],
    ['2025-01-16', 'break', 7, 1, '2025-01-17'],
    ['2025-01-17', 'take', 1, 21, '2025-02-14'],
  ]) {
    const actual = cycleAt(scheme, date);
    assert.deepEqual([actual.phase, actual.phaseDay, actual.remaining, actual.nextPack],
      [phase, phaseDay, remaining, nextPack]);
  }
});

test('zero pause and one-day cycle', () => {
  const continuous = { ...scheme, daysOn: 1, daysOff: 0 };
  assert.deepEqual(cycleAt(continuous, '2024-12-31'), {
    phase: 'take', cycleDay: 1, length: 1, phaseDay: 1, phaseLength: 1, remaining: 1,
    nextPack: '2025-01-01',
  });
});

test('civil date boundaries, leap year and calendar grid', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-28', 2), '2024-03-01');
  assert.equal(addDays('1900-02-28', 1), '1900-03-01');
  assert.equal(addDays('2000-02-28', 1), '2000-02-29');
  assert.equal(addDays('0001-01-01', -1), null);
  assert.equal(addDays('9999-12-31', 1), null);
  assert.equal(shiftMonth('2024-12', 1), '2025-01');
  assert.equal(shiftMonth('2025-01', -1), '2024-12');
  assert.deepEqual(monthGrid('2024-02'), { offset: 3, days: 29 });
  for (const invalid of ['2025-02-29', '2024-13-01', '2024-04-31', '2024-1-01', '0000-01-01', '']) {
    assert.ok(Number.isNaN(dayNumber(invalid)));
  }
});

test('invalid settings are rejected and a zero pause stays zero', () => {
  for (const value of [-1, 1.5, NaN, Infinity, 3661, '7', null, undefined]) {
    assert.throws(() => validateSettings({ ...scheme, daysOn: value }));
    assert.throws(() => validateSettings({ ...scheme, daysOff: value }));
  }
  assert.throws(() => validateSettings({ ...scheme, daysOn: 0 }));
  assert.throws(() => validateSettings({ ...scheme, startDate: '2024-02-30' }));
  assert.throws(() => validateSettings({ ...scheme, startDate: null }, true));
  assert.equal(validateSettings({ ...scheme, daysOff: 0 }, true).daysOff, 0);
});

for (const [tz, expected, dayLengths] of [
  ['Europe/Moscow', '2024-01-01', [24, 24]],
  ['Etc/GMT+5', '2023-12-31', [24, 24]],
  ['America/New_York', '2023-12-31', [23, 25]],
  ['Europe/Berlin', '2024-01-01', [23, 25]],
]) {
  test(`calendar calculation and midnight scheduling in ${tz}`, () => {
    const previousTZ = process.env.TZ;
    process.env.TZ = tz;
    try {
      assert.equal(localDay(new Date('2024-01-01T04:30:00Z')), expected);
      const transitions = tz === 'Europe/Berlin'
        ? [[3, 31, '2024-04-01'], [10, 27, '2024-10-28']]
        : [[3, 10, '2024-03-11'], [11, 3, '2024-11-04']];
      for (const [index, [month, day, tomorrow]] of transitions.entries()) {
        const current = new Date(2024, month - 1, day);
        assert.equal(dayNumber(tomorrow) - dayNumber(localDay(current)), 1);
        assert.equal(cycleAt({ daysOn: 1, daysOff: 1, startDate: localDay(current) }, tomorrow).phase, 'break');
        const changes = [];
        let fire;
        let now = current;
        let delay;
        watchLocalDay((...args) => changes.push(args), {
          now: () => now,
          schedule: (callback, ms) => { fire = callback; delay = ms; },
          cancel: () => {},
        });
        assert.equal(delay / 3600000, dayLengths[index]);
        now = new Date(2024, month - 1, day + 1);
        fire();
        assert.deepEqual(changes, [[tomorrow, localDay(current)]]);
      }
    } finally {
      if (previousTZ === undefined) delete process.env.TZ;
      else process.env.TZ = previousTZ;
    }
  });
}

test('returning after a suspended midnight refreshes only once', () => {
  let now = new Date(2024, 11, 31, 23, 59, 59);
  let onTimer;
  let delay;
  const changes = [];
  const check = watchLocalDay((...args) => changes.push(args), {
    now: () => now,
    schedule: (callback, ms) => { onTimer = callback; delay = ms; },
    cancel: () => {},
  });
  assert.equal(delay, 1000);
  now = new Date(2025, 0, 1, 7);
  check();
  onTimer();
  assert.deepEqual(changes, [['2025-01-01', '2024-12-31']]);
});
