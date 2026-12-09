import { addDays, dayNumber } from './dates.js';

export const MAX_PHASE = 3660;

export function validateSettings(value, requireStart = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('В копии отсутствуют настройки курса.');
  }
  const { daysOn, daysOff, startDate } = value;
  if (!Number.isInteger(daysOn) || daysOn < 1 || daysOn > MAX_PHASE) {
    throw new Error(`Укажите целое число дней приёма от 1 до ${MAX_PHASE}.`);
  }
  if (!Number.isInteger(daysOff) || daysOff < 0 || daysOff > MAX_PHASE) {
    throw new Error(`Укажите целое число дней паузы от 0 до ${MAX_PHASE}.`);
  }
  if ((requireStart || startDate !== null) && !Number.isFinite(dayNumber(startDate))) {
    throw new Error('Укажите действительную дату начала курса.');
  }
  return { daysOn, daysOff, startDate };
}

export function cycleAt(settings, date) {
  const { startDate, daysOn, daysOff } = settings;
  if (!startDate) return { phase: null, nextPack: null };
  const elapsed = dayNumber(date) - dayNumber(startDate);
  if (elapsed < 0) return { phase: null, nextPack: startDate };
  const length = daysOn + daysOff;
  const index = elapsed % length;
  const taking = index < daysOn;
  const phaseDay = taking ? index + 1 : index - daysOn + 1;
  const phaseLength = taking ? daysOn : daysOff;
  return {
    phase: taking ? 'take' : 'break',
    cycleDay: index + 1,
    length,
    phaseDay,
    phaseLength,
    remaining: phaseLength - phaseDay + 1,
    nextPack: addDays(date, length - index),
  };
}
