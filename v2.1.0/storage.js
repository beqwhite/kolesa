import { validateSettings } from './cycle.js';
import { addDays, dayNumber } from './dates.js';

const PREFIX = 'beqwhite:kolesa:';
const VERSION = 2;
const MAX_BYTES = 3_000_000;
export const KEYS = {
  state: PREFIX + 'state',
  migration: PREFIX + 'before-migration',
  restore: PREFIX + 'before-restore',
  snapshot: PREFIX + 'snapshot:',
  legacySettings: 'settings',
  legacyMarks: 'markedDays',
};

export function emptyState() {
  return { settings: { daysOn: 21, daysOff: 7, startDate: null }, markedDays: {} };
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateMarks(marks) {
  if (!object(marks)) throw new Error('В данных отсутствует список отметок.');
  const result = {};
  for (const [day, phase] of Object.entries(marks)) {
    if (!Number.isFinite(dayNumber(day)) || (phase !== 'take' && phase !== 'break')) {
      throw new Error('В данных есть недействительная дата или тип отметки.');
    }
    result[day] = phase;
  }
  return result;
}

function validate(data, legacy = false) {
  if (!object(data) || !object(data.settings)) {
    throw new Error('Ожидаются настройки курса и список отметок.');
  }
  const settings = { ...data.settings };
  if (legacy && settings.startDate === '') settings.startDate = null;
  return { settings: validateSettings(settings), markedDays: validateMarks(data.markedDays) };
}

function envelope(data) {
  return { app: 'beqwhite/kolesa', version: VERSION, ...validate(data) };
}

function readVersioned(value) {
  if (value?.app !== 'beqwhite/kolesa' || value.version !== VERSION) {
    throw new Error('Формат или версия данных не поддерживается.');
  }
  return validate(value);
}

function readRaw(raw) {
  if (!object(raw) || !Object.hasOwn(raw, 'current')) throw new Error('Снимок повреждён.');
  if (typeof raw.current === 'string') {
    return { data: readVersioned(JSON.parse(raw.current)), migration: false };
  }
  if (raw.current !== null ||
      ![raw.legacySettings, raw.legacyMarks].every((value) => value === null || typeof value === 'string')) {
    throw new Error('Снимок повреждён.');
  }
  const defaults = emptyState();
  const settings = raw.legacySettings === null ? defaults.settings : JSON.parse(raw.legacySettings);
  const markedDays = raw.legacyMarks === null ? defaults.markedDays : JSON.parse(raw.legacyMarks);
  const migration = raw.legacySettings !== null || raw.legacyMarks !== null;
  try {
    return { data: validate({ settings, markedDays }, true), migration };
  } catch (error) {
    if (!object(settings) || !['daysOn', 'daysOff', 'startDate'].every((key) => Object.hasOwn(settings, key))) {
      throw error;
    }
    return { data: null, migration, error, repair: { settings, markedDays: validateMarks(markedDays) } };
  }
}

export function shiftMarks(data, shift) {
  if (![-1, 0, 1].includes(shift)) throw new Error('Выберите допустимое смещение.');
  const markedDays = {};
  for (const [date, phase] of Object.entries(data.markedDays)) {
    const shifted = addDays(date, shift);
    if (!shifted || Object.hasOwn(markedDays, shifted)) {
      throw new Error('Некоторые отметки выходят за пределы календаря. Выберите другое смещение.');
    }
    markedDays[shifted] = phase;
  }
  return { settings: data.settings, markedDays };
}

export function openStorage(storage) {
  function rawSnapshot() {
    const current = storage.getItem(KEYS.state);
    return current === null ? {
      current,
      legacySettings: storage.getItem(KEYS.legacySettings),
      legacyMarks: storage.getItem(KEYS.legacyMarks),
    } : { current };
  }

  function load() {
    const raw = rawSnapshot();
    try {
      return { ...readRaw(raw), raw };
    } catch (error) {
      return { data: null, raw, migration: false, error };
    }
  }

  function assertCurrent(snapshot) {
    if (JSON.stringify(rawSnapshot()) !== JSON.stringify(snapshot.raw)) {
      throw new Error('Данные изменились в другой вкладке. Повторите действие.');
    }
  }

  function addSnapshot(kind, payload) {
    const createdAt = new Date().toISOString();
    let index = 0;
    let key;
    do {
      key = `${KEYS.snapshot}${createdAt}:${index++}`;
    } while (storage.getItem(key) !== null);
    storage.setItem(key, JSON.stringify({ version: 1, kind, createdAt, ...payload }));
  }

  function isSnapshotKey(key) {
    return key === KEYS.migration || key === KEYS.restore ||
      (key.startsWith(KEYS.snapshot) && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z:\d+$/.test(key.slice(KEYS.snapshot.length)));
  }

  function deleteSnapshot(key, expected) {
    if (!isSnapshotKey(key)) throw new Error('Можно удалить только локальный снимок Kolesa.');
    if (storage.getItem(key) !== expected) {
      throw new Error('Снимок изменился в другой вкладке. Откройте список снова.');
    }
    storage.removeItem(key);
  }

  function snapshotKeys() {
    const keys = [KEYS.migration, KEYS.restore];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(KEYS.snapshot) && isSnapshotKey(key)) keys.push(key);
    }
    return keys;
  }

  function listSnapshots() {
    return snapshotKeys().flatMap((key) => {
      const raw = storage.getItem(key);
      if (raw === null) return [];
      const old = !key.startsWith(KEYS.snapshot);
      const kind = old ? (key === KEYS.migration ? 'migration' : 'restore') : null;
      try {
        const value = JSON.parse(raw);
        if (!old && value?.version !== 1) throw new Error('Версия снимка неизвестна.');
        const contents = old ? readRaw(value)
          : value.kind === 'source' ? { ...importJSON(value.source), migration: true } : readRaw(value.raw);
        return [{
          key, raw, kind: kind ?? value.kind, createdAt: old ? null : value.createdAt,
          ...contents,
        }];
      } catch {
        return [{ key, raw, kind, error: true }];
      }
    }).sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  }

  function save(snapshot, data, operation = 'edit', source = null) {
    const next = JSON.stringify(envelope(data));
    if ((snapshot.error || snapshot.migration) && operation === 'edit') {
      throw new Error('Сначала подтвердите перенос или восстановите данные.');
    }
    assertCurrent(snapshot);
    if (operation === 'migrate' || operation === 'restore') {
      addSnapshot(operation === 'migrate' ? 'migration' : 'restore', { raw: snapshot.raw });
      if (source !== null) addSnapshot('source', { source });
      assertCurrent(snapshot);
    }
    storage.setItem(KEYS.state, next);
    return { data, raw: { current: next }, migration: false };
  }

  function reset(snapshot) {
    // The empty versioned state prevents repeated migration. Legacy keys are shared.
    const keys = snapshotKeys();
    const empty = save(snapshot, emptyState(), 'reset');
    let cleanupFailed = false;
    for (const key of keys) {
      try {
        storage.removeItem(key);
      } catch {
        cleanupFailed = true;
      }
    }
    return { ...empty, cleanupFailed };
  }

  return { load, save, reset, assertCurrent, listSnapshots, deleteSnapshot };
}

export function exportJSON(data) {
  return JSON.stringify(envelope(data), null, 2);
}

export function importJSON(text) {
  if (typeof text !== 'string' || text.length > MAX_BYTES ||
      new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error('Размер копии превышает 3 МБ.');
  }
  const value = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!object(value)) throw new Error('Некорректная структура копии.');
  if (Object.hasOwn(value, 'version') || Object.hasOwn(value, 'app')) {
    return { data: readVersioned(value), legacy: false };
  }
  return { data: validate(value, true), legacy: true, source: text };
}

export function exportCode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope(data)));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function importCode(code) {
  if (code.length > 4_000_000) throw new Error('Код копии слишком длинный.');
  const binary = atob(code.replace(/\s/g, ''));
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true })
      .decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    text = binary;
  }
  return importJSON(text);
}

export async function importFile(file) {
  if (!file || file.size > MAX_BYTES) throw new Error('Выберите JSON-файл размером до 3 МБ.');
  return importJSON(await file.text());
}
