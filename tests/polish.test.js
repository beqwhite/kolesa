import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYS, emptyState, exportCode, exportJSON, importCode, importFile, importJSON, openStorage, shiftMarks,
} from '../v2.1.0/storage.js';
import { swipeAxis, swipeStep } from '../v2.1.0/swipe.js';
import { createWriteQueue } from '../v2.1.0/write-queue.js';

function memoryStorage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    get length() { return map.size; },
    key: (index) => [...map.keys()][index],
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}
const course = {
  settings: { daysOn: 21, daysOff: 0, startDate: '2024-02-29' },
  markedDays: { '2024-02-29': 'take', '2024-12-31': 'break' },
};
const appearanceKey = 'beqwhite:kolesa:appearance';
const legacyRaw = {
  current: null,
  legacySettings: JSON.stringify(course.settings),
  legacyMarks: JSON.stringify(course.markedDays),
};

test('JSON file and Base64 round trip, including 2.0 and legacy JSON', async () => {
  for (const json of [exportJSON(course), JSON.stringify(course)]) {
    const file = new File([json], 'backup.json', { type: 'application/json' });
    assert.deepEqual((await importFile(file)).data, course);
  }
  assert.deepEqual(importCode(exportCode(course)), { data: course, legacy: false });
  assert.deepEqual(importJSON('\uFEFF' + exportJSON(course)).data, course);
  assert.equal(importJSON(JSON.stringify(course)).legacy, true);
  assert.throws(() => importJSON('{"app":"beqwhite/kolesa","version":77}'));
  assert.throws(() => importJSON('{malformed'));
  assert.throws(() => importJSON(JSON.stringify({ ...course, markedDays: { '2025-02-29': 'take' } })));
  await assert.rejects(importFile(new File(['x'.repeat(3_000_001)], 'large.json')), /3 МБ/);
});

test('legacy shifts are explicit, preserve start date and reject calendar overflow', () => {
  assert.deepEqual(shiftMarks(course, 0), course);
  assert.deepEqual(shiftMarks(course, 1).markedDays, { '2024-03-01': 'take', '2025-01-01': 'break' });
  assert.deepEqual(shiftMarks(course, -1).markedDays, { '2024-02-28': 'take', '2024-12-30': 'break' });
  assert.equal(shiftMarks(course, 1).settings.startDate, '2024-02-29');
  assert.throws(() => shiftMarks({ ...course, markedDays: { '9999-12-31': 'take' } }, 1));
  assert.throws(() => shiftMarks({ ...course, markedDays: { '0001-01-01': 'take' } }, -1));
  assert.throws(() => shiftMarks(course, 2));
});

test('reads historical snapshots and keeps them after restoring an older snapshot', () => {
  const storage = memoryStorage({
    [KEYS.migration]: JSON.stringify(legacyRaw),
    [KEYS.restore]: JSON.stringify({ current: exportJSON(course) }),
  });
  const store = openStorage(storage);
  store.save(store.load(), course);
  const old = store.listSnapshots().find(({ key }) => key === KEYS.migration);
  assert.equal(old.createdAt, null);
  assert.equal(old.migration, true);
  const shifted = shiftMarks(old.data, 1);
  store.save(store.load(), shifted, 'restore');
  store.save(store.load(), course, 'restore');
  assert.equal(store.listSnapshots().length, 4);
  assert.deepEqual(store.listSnapshots().find(({ key }) => key === old.key).data, course);
  assert.equal(store.listSnapshots().filter(({ createdAt }) => Number.isFinite(Date.parse(createdAt))).length, 2);
});

test('local and imported migration snapshots keep original, unshifted dates', () => {
  const storage = memoryStorage({
    settings: legacyRaw.legacySettings, markedDays: legacyRaw.legacyMarks,
  });
  const store = openStorage(storage);
  store.save(store.load(), shiftMarks(course, 1), 'migrate');
  const source = JSON.stringify(course);
  store.save(store.load(), shiftMarks(course, -1), 'restore', source);
  const copies = store.listSnapshots();
  assert.deepEqual(copies.find(({ kind }) => kind === 'migration').data, course);
  assert.deepEqual(copies.find(({ kind }) => kind === 'source').data, course);
  assert.deepEqual(store.load().data, shiftMarks(course, -1));
});

test('failed write after snapshot and stale restore keep current data', () => {
  const storage = memoryStorage({ [KEYS.state]: exportJSON(course) });
  const store = openStorage(storage);
  const before = store.load();
  const set = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === KEYS.state) throw new DOMException('Full', 'QuotaExceededError');
    set(key, value);
  };
  assert.throws(() => store.save(before, emptyState(), 'restore'), { name: 'QuotaExceededError' });
  assert.deepEqual(store.load().data, course);
  assert.deepEqual(store.listSnapshots()[0].data, course);
  storage.setItem = set;
  store.save(before, emptyState());
  assert.throws(() => store.save(before, course, 'restore'), /другой вкладке/);
  assert.deepEqual(store.load().data, emptyState());
});

test('full reset removes only course snapshots and prevents repeat legacy migration', () => {
  const storage = memoryStorage({
    settings: legacyRaw.legacySettings, markedDays: legacyRaw.legacyMarks,
    'another-app:records': 'keep', [appearanceKey]: 'keep', [KEYS.restore]: '{broken',
  });
  const store = openStorage(storage);
  store.save(store.load(), course, 'migrate');
  store.reset(store.load());
  for (const [key, value] of Object.entries({
    settings: legacyRaw.legacySettings, markedDays: legacyRaw.legacyMarks,
    'another-app:records': 'keep', [appearanceKey]: 'keep',
  })) assert.equal(storage.getItem(key), value);
  assert.deepEqual(store.listSnapshots(), []);
  assert.deepEqual(store.load().data, emptyState());
  assert.equal(store.load().migration, false);
});

test('corrupt current state remains untouched until explicit restore', () => {
  const storage = memoryStorage({ [KEYS.state]: '{broken' });
  const store = openStorage(storage);
  assert.ok(store.load().error);
  assert.throws(() => store.save(store.load(), course));
  assert.equal(storage.getItem(KEYS.state), '{broken');
  store.save(store.load(), course, 'restore');
  assert.deepEqual(store.load().data, course);
  assert.equal(store.listSnapshots().length, 1);
});

test('queued actions read latest state when neither lock API exists', async () => {
  const store = openStorage(memoryStorage());
  const write = createWriteQueue({});
  const operations = ['2024-01-01', '2024-01-02', '2024-01-03'].map((day) => write(() => {
    const before = store.load();
    store.save(before, { ...before.data, markedDays: { ...before.data.markedDays, [day]: 'take' } });
  }));
  await Promise.all(operations);
  assert.equal(Object.keys(store.load().data.markedDays).length, 3);
  await assert.rejects(write(() => { throw new Error('denied'); }));
  assert.equal(await write(() => 'retry'), 'retry');
});

test('swipes distinguish direction, scroll, distance and flicks', () => {
  assert.equal(swipeAxis(2, 1), null);
  assert.equal(swipeAxis(15, 25), 'vertical');
  assert.equal(swipeAxis(-15, 4), 'horizontal');
  assert.equal(swipeStep(-98, 350, 390), 1);
  assert.equal(swipeStep(37, 45, 390), -1);
  assert.equal(swipeStep(-37, 260, 390), 0);
  assert.equal(swipeStep(-8, 8, 390), 0);
});
