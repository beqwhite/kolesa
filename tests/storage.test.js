import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, exportCode, importCode, KEYS, openStorage } from '../v2.0.0/storage.js';

function memoryStorage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}

const legacySettings = '{"daysOn":21,"daysOff":0,"startDate":"2024-12-20"}';
const legacyMarks = '{"2024-12-19":"take","2024-12-20":"break"}';

test('legacy migration requires explicit operation, backs up bytes and preserves dates', () => {
  const storage = memoryStorage({ settings: legacySettings, markedDays: legacyMarks });
  const store = openStorage(storage);
  const old = store.load();
  assert.equal(old.migration, true);
  assert.equal(old.data.settings.daysOff, 0);
  assert.throws(() => store.save(old, old.data));
  assert.equal(storage.getItem(KEYS.state), null);
  store.save(old, old.data, 'migrate');
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.migration)), old.raw);
  assert.equal(store.load().migration, false);
  assert.deepEqual(store.load().data.markedDays, JSON.parse(legacyMarks));
});

test('invalid legacy scheme can be explicitly repaired while preserving marks', () => {
  const storage = memoryStorage({
    settings: legacySettings.replace('"daysOn":21', '"daysOn":null'),
    markedDays: legacyMarks,
  });
  const store = openStorage(storage);
  const before = store.load();
  assert.equal(before.data, null);
  assert.equal(before.repair.settings.daysOn, null);
  assert.throws(() => store.save(before, { settings: before.repair.settings, markedDays: {} }, 'migrate'));
  store.save(before, { settings: JSON.parse(legacySettings), markedDays: before.repair.markedDays }, 'migrate');
  assert.deepEqual(store.load().data.markedDays, JSON.parse(legacyMarks));
});

test('corrupt JSON and unsupported versions are preserved until explicit recovery', () => {
  for (const raw of ['{broken', '{"app":"beqwhite/kolesa","version":99}']) {
    const storage = memoryStorage({ [KEYS.state]: raw });
    const store = openStorage(storage);
    const before = store.load();
    assert.ok(before.error);
    assert.throws(() => store.save(before, emptyState()));
    assert.equal(storage.getItem(KEYS.state), raw);
    store.save(before, emptyState(), 'restore');
    assert.equal(JSON.parse(storage.getItem(KEYS.restore)).current, raw);
  }
  assert.ok(openStorage(memoryStorage({ markedDays: 'bad' })).load().error);
});

test('versioned and legacy Base64 imports, including UTF-8 input', () => {
  const state = { settings: JSON.parse(legacySettings), markedDays: JSON.parse(legacyMarks) };
  assert.deepEqual(importCode(exportCode(state)), { data: state, legacy: false });
  assert.deepEqual(importCode(btoa(JSON.stringify(state))), { data: state, legacy: true });
  const utf8 = Buffer.from(JSON.stringify({ app: 'beqwhite/kolesa', version: 2, ...state, comment: 'Копия 🗓️' }))
    .toString('base64');
  assert.deepEqual(importCode(utf8), { data: state, legacy: false });
  const noStart = { ...state, settings: { ...state.settings, startDate: '' } };
  assert.equal(importCode(btoa(JSON.stringify(noStart))).data.settings.startDate, null);
  for (const bad of ['', '%%%!', btoa('[]'), btoa('{"version":3}'), btoa(JSON.stringify({
    ...state, markedDays: { '2024-02-30': 'take' },
  })), btoa(JSON.stringify({ ...state, markedDays: { '2024-02-29': 'wrong' } })),
  btoa(JSON.stringify({ ...state, settings: { ...state.settings, daysOff: -1 } }))]) {
    assert.throws(() => importCode(bad));
  }
});

test('reset preserves unrelated keys, with no legacy data resurrection', () => {
  const storage = memoryStorage({ 'other-app:state': 'keep', settings: legacySettings, markedDays: legacyMarks });
  const store = openStorage(storage);
  const migrated = store.save(store.load(), {
    settings: JSON.parse(legacySettings), markedDays: JSON.parse(legacyMarks),
  }, 'migrate');
  const cleared = store.save(migrated, { ...migrated.data, markedDays: {} });
  assert.equal(cleared.data.settings.startDate, '2024-12-20');
  store.reset(cleared);
  assert.equal(storage.getItem('other-app:state'), 'keep');
  for (const key of [KEYS.migration, KEYS.restore, KEYS.legacySettings, KEYS.legacyMarks]) {
    assert.equal(storage.getItem(key), null);
  }
  assert.deepEqual(store.load().data, emptyState());
});

test('read errors propagate, write errors leave the current state intact', () => {
  const storage = memoryStorage({ settings: legacySettings, markedDays: legacyMarks });
  const store = openStorage(storage);
  const old = store.load();
  storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  assert.throws(() => store.save(old, old.data, 'migrate'), { name: 'QuotaExceededError' });
  assert.equal(storage.getItem(KEYS.state), null);
  assert.equal(storage.getItem(KEYS.legacyMarks), legacyMarks);
  storage.getItem = () => { throw new DOMException('Denied', 'SecurityError'); };
  assert.throws(() => store.load(), { name: 'SecurityError' });
});

test('restore snapshots before replacement and rejects stale writes', () => {
  const storage = memoryStorage();
  const store = openStorage(storage);
  const original = store.load();
  const data = { ...emptyState(), markedDays: { '2025-01-01': 'take' } };
  const saved = store.save(original, data);
  assert.throws(() => store.save(original, emptyState()), /другой вкладке/);
  store.save(saved, emptyState(), 'restore');
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.restore)), saved.raw);
  assert.deepEqual(store.load().data, emptyState());
});

test('reset preserves generic legacy key names containing unrelated data', () => {
  const storage = memoryStorage({ settings: '{"theme":"light"}', markedDays: '{"holiday":true}' });
  const store = openStorage(storage);
  store.reset(store.load());
  assert.equal(storage.getItem(KEYS.legacySettings), '{"theme":"light"}');
  assert.equal(storage.getItem(KEYS.legacyMarks), '{"holiday":true}');
  assert.deepEqual(store.load().data, emptyState());
});
