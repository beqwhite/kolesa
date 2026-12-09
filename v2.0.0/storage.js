import { validateSettings } from './cycle.js';
import { dayNumber } from './dates.js';

const PREFIX = 'beqwhite:kolesa:';
const VERSION = 2;
export const KEYS = {
  state: PREFIX + 'state',
  migration: PREFIX + 'before-migration',
  restore: PREFIX + 'before-restore',
  legacySettings: 'settings',
  legacyMarks: 'markedDays',
};

export function emptyState() {
  return {
    settings: { daysOn: 21, daysOff: 7, startDate: null },
    markedDays: {},
  };
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isLegacySettings(value) {
  return object(value) && ['daysOn', 'daysOff', 'startDate'].every((key) => Object.hasOwn(value, key));
}

function legacyKeysForReset(storage) {
  const keys = [];
  let ownsSettings = false;
  try {
    ownsSettings = isLegacySettings(JSON.parse(storage.getItem(KEYS.legacySettings)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (ownsSettings) keys.push(KEYS.legacySettings);

  try {
    const raw = storage.getItem(KEYS.legacyMarks);
    if (raw !== null) {
      const marks = validateMarks(JSON.parse(raw));
      if (ownsSettings || Object.keys(marks).length) keys.push(KEYS.legacyMarks);
    }
  } catch (error) {
    if (ownsSettings && error instanceof SyntaxError) keys.push(KEYS.legacyMarks);
    else if (error instanceof DOMException) throw error;
  }
  return keys;
}

function validate(data, legacy = false) {
  if (!object(data) || !object(data.settings) || !object(data.markedDays)) {
    throw new Error('Ожидаются настройки курса и список отметок.');
  }
  const settings = { ...data.settings };
  if (legacy && settings.startDate === '') settings.startDate = null;
  return { settings: validateSettings(settings), markedDays: validateMarks(data.markedDays) };
}

function validateMarks(marks) {
  if (!object(marks)) throw new Error('В данных отсутствует список отметок.');
  const markedDays = {};
  for (const [day, phase] of Object.entries(marks)) {
    if (!Number.isFinite(dayNumber(day)) || (phase !== 'take' && phase !== 'break')) {
      throw new Error('В данных есть недействительная дата или тип отметки.');
    }
    markedDays[day] = phase;
  }
  return markedDays;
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
      if (raw.current !== null) {
        return { data: readVersioned(JSON.parse(raw.current)), raw, migration: false };
      }
      const defaults = emptyState();
      const legacySettings = raw.legacySettings === null
        ? defaults.settings : JSON.parse(raw.legacySettings);
      const markedDays = raw.legacyMarks === null
        ? defaults.markedDays : JSON.parse(raw.legacyMarks);
      const legacy = { settings: legacySettings, markedDays };
      const migration = raw.legacySettings !== null || raw.legacyMarks !== null;
      try {
        return { data: validate(legacy, true), raw, migration };
      } catch (error) {
        if (!isLegacySettings(legacySettings)) throw error;
        return {
          data: null, raw, migration, error,
          repair: { settings: legacySettings, markedDays: validateMarks(markedDays) },
        };
      }
    } catch (error) {
      return { data: null, raw, migration: false, error };
    }
  }

  function assertCurrent(snapshot) {
    if (JSON.stringify(rawSnapshot()) !== JSON.stringify(snapshot.raw)) {
      throw new Error('Данные изменились в другой вкладке. Повторите действие.');
    }
  }

  function save(snapshot, data, operation = 'edit') {
    const next = JSON.stringify(envelope(data));
    if ((snapshot.error || snapshot.migration) && operation === 'edit') {
      throw new Error('Сначала подтвердите перенос или восстановите данные.');
    }
    assertCurrent(snapshot);
    if (operation === 'migrate' || operation === 'restore') {
      const key = snapshot.migration && operation !== 'restore' ? KEYS.migration : KEYS.restore;
      storage.setItem(key, JSON.stringify(snapshot.raw));
    }
    storage.setItem(KEYS.state, next);
    return { data, raw: { current: next }, migration: false };
  }

  function reset(snapshot) {
    assertCurrent(snapshot);
    // Write the empty course first so a partially cleaned legacy store cannot reappear.
    const legacyKeys = legacyKeysForReset(storage);
    const empty = save(snapshot, emptyState(), 'reset');
    let cleanupFailed = false;
    for (const key of [...legacyKeys, KEYS.migration, KEYS.restore]) {
      try {
        storage.removeItem(key);
      } catch {
        cleanupFailed = true;
      }
    }
    return { ...empty, cleanupFailed };
  }

  return { load, save, reset };
}

export function exportCode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope(data)));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function importCode(code) {
  const normalized = code.replace(/\s/g, '');
  if (!normalized || normalized.length > 4_000_000) {
    throw new Error('Проверьте размер и содержимое кода копии.');
  }
  const binary = atob(normalized);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true })
      .decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    // The old encoder used btoa directly on a Latin-1 JSON string.
    text = binary;
  }
  const value = JSON.parse(text);
  if (!object(value)) throw new Error('Некорректная структура копии.');
  if (Object.hasOwn(value, 'version') || Object.hasOwn(value, 'app')) {
    return { data: readVersioned(value), legacy: false };
  }
  return { data: validate(value, true), legacy: true };
}
