import { fullDate, renderCalendar } from './calendar.js';
import { cycleAt, validateSettings } from './cycle.js';
import { formatDay, localDay, shiftMonth, watchLocalDay } from './dates.js';
import { emptyState, exportCode, importCode, KEYS, openStorage } from './storage.js';

const byId = (id) => document.getElementById(id);
const show = (id, visible) => { byId(id).hidden = !visible; };
const text = (id, value) => { byId(id).textContent = value; };
const button = (id, click) => byId(id).addEventListener('click', click);
const settingsDialog = byId('settingsDialog');
const dataDialog = byId('dataDialog');
const calendar = byId('calendar');
const backupCode = byId('backupCode');
const legacyWarning = 'Некоторые даты могли сместиться на день в старой версии. Перенести отметки с сохранёнными датами? Сверьте их по календарю и при необходимости исправьте вручную.';
let store;
let snapshot;
let settingsAtOpen;
let today = localDay();
let month = today.slice(0, 7);

function refreshStorage() {
  try {
    store ??= openStorage(window.localStorage);
    snapshot = store.load();
  } catch {
    snapshot = null;
  }
}

function vibrate(pattern) {
  navigator.vibrate?.(pattern);
}

function showDialog(dialog) {
  if (document.querySelector('dialog[open]')) return;
  vibrate(50);
  dialog.showModal();
}

for (const dialog of [settingsDialog, dataDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}
dataDialog.addEventListener('close', () => {
  backupCode.value = '';
  show('backupForm', false);
  text('dataStatus', '');
});

function render() {
  const data = snapshot?.data || emptyState();
  const status = cycleAt(data.settings, today);
  const editable = Boolean(snapshot?.data && !snapshot.migration);
  const notice = !snapshot ? 'Хранилище недоступно. Проверьте настройки браузера и откройте приложение снова.'
    : snapshot.repair ? 'Старая схема содержит недопустимые значения. Исправьте их в настройках, чтобы перенести отметки.'
    : snapshot.error ? 'Сохранённые данные повреждены или используют неподдерживаемый формат. Можно восстановить копию или явно сбросить курс.'
    : snapshot.migration ? 'Обнаружены данные старой версии. Проверьте даты отметок и подтвердите перенос.' : '';
  show('storageNotice', Boolean(notice));
  text('storageText', notice);
  show('migrate', Boolean(snapshot?.migration && snapshot.data));
  show('openRecovery', Boolean(snapshot?.error && !snapshot.repair));

  byId('todayDate').dateTime = today;
  text('todayDate', formatDay(today, { day: 'numeric', month: 'short' }));
  byId('phase').dataset.phase = status.phase || '';
  text('phaseTitle', status.phase === 'take' ? 'Приём' : status.phase === 'break' ? 'Пауза'
    : data.settings.startDate ? 'Курс ещё не начался' : 'Укажите дату начала');
  text('cycleDay', status.phase ? `День ${status.cycleDay} из ${status.length} в цикле`
    : data.settings.startDate ? fullDate(data.settings.startDate) : 'Настройте своё расписание приёма');
  show('phaseProgress', Boolean(status.phase));
  if (status.phase) {
    byId('progress').max = status.phaseLength;
    byId('progress').value = status.phaseDay;
    text('phaseDay', `День фазы ${status.phaseDay} из ${status.phaseLength}`);
    text('remaining', `Осталось ${status.remaining} дн.`);
  }

  const mark = data.markedDays[today];
  const markToday = byId('markToday');
  markToday.disabled = !editable || (!mark && !status.phase);
  markToday.textContent = mark ? 'Снять сегодняшнюю отметку'
    : status.phase === 'break' ? 'Отметить паузу' : 'Отметить приём';
  markToday.setAttribute('aria-pressed', Boolean(mark));

  show('nextPack', Boolean(status.nextPack));
  if (status.nextPack) {
    text('packTitle', status.phase ? 'Следующая пачка' : 'Первая пачка');
    byId('packDate').dateTime = status.nextPack;
    text('packDate', fullDate(status.nextPack));
  }

  text('monthTitle', formatDay(`${month}-01`, { month: 'long', year: 'numeric' }));
  byId('prevMonth').disabled = !shiftMonth(month, -1);
  byId('nextMonth').disabled = !shiftMonth(month, 1);
  renderCalendar(calendar, month, today, data, editable);
  byId('openSettings').disabled = !snapshot || Boolean(snapshot.error && !snapshot.repair);
  byId('export').disabled = !editable;
  byId('resetMarks').disabled = !editable;
  byId('import').disabled = !snapshot;
  byId('resetCourse').disabled = !snapshot;
}

async function change(mutator, statusId = 'actionStatus') {
  const before = snapshot;
  text(statusId, '');
  try {
    const apply = () => mutator(before);
    snapshot = navigator.locks
      ? await navigator.locks.request(KEYS.state, apply)
      : apply();
    render();
    return true;
  } catch (error) {
    refreshStorage();
    render();
    const message = error instanceof DOMException
      ? 'Не удалось сохранить данные. Проверьте доступ к хранилищу и свободное место.'
      : error.message;
    text(statusId, message);
    return false;
  }
}

async function toggleMark(date) {
  checkDay();
  if (!snapshot?.data || snapshot.migration) return;
  const data = snapshot.data;
  const previous = data.markedDays[date];
  const phase = cycleAt(data.settings, date).phase || 'take';
  if (!previous && date > today &&
      !confirm(`Отметить будущую дату ${fullDate(date)} как выполненную?`)) return;

  const markedDays = { ...data.markedDays };
  if (previous) delete markedDays[date];
  else markedDays[date] = phase;
  if (await change((before) => store.save(before, { ...data, markedDays }))) {
    vibrate(previous ? [15, 30, 15] : 10);
    text('actionStatus', previous ? 'Отметка снята.' : 'Отметка сохранена.');
  }
}

button('markToday', () => {
  checkDay();
  if (!byId('markToday').disabled) toggleMark(today);
});
calendar.addEventListener('click', (event) => {
  const day = event.target.closest('button[data-date]');
  if (day) toggleMark(day.dataset.date);
});

button('prevMonth', () => { month = shiftMonth(month, -1) || month; render(); });
button('nextMonth', () => { month = shiftMonth(month, 1) || month; render(); });
button('todayMonth', () => { checkDay(); month = today.slice(0, 7); render(); });

function openSettings() {
  const settings = (snapshot.data || snapshot.repair).settings;
  settingsAtOpen = JSON.stringify(settings);
  byId('daysOn').value = settings.daysOn ?? '';
  byId('daysOff').value = settings.daysOff ?? '';
  byId('startDate').value = settings.startDate ?? '';
  text('settingsError', '');
  showDialog(settingsDialog);
}

button('openSettings', openSettings);
button('openData', () => showDialog(dataDialog));
button('openRecovery', () => showDialog(dataDialog));
button('migrate', async () => {
  if (!confirm(legacyWarning)) return;
  if (await change((before) => store.save(before, before.data, 'migrate'))) {
    text('actionStatus', 'Данные перенесены. Исходная копия сохранена.');
  }
});

byId('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const current = snapshot?.data || snapshot?.repair;
    if (!current || JSON.stringify(current.settings) !== settingsAtOpen) {
      throw new Error('Настройки изменились в другой вкладке. Закройте и откройте настройки снова.');
    }
    const settings = validateSettings({
      daysOn: byId('daysOn').valueAsNumber,
      daysOff: byId('daysOff').valueAsNumber,
      startDate: byId('startDate').value,
    }, true);
    const migrating = snapshot.migration;
    if (migrating && !confirm(legacyWarning)) return;
    if (await change((before) => store.save(before, {
      settings, markedDays: (before.data || before.repair).markedDays,
    }, migrating ? 'migrate' : 'edit'), 'settingsError')) {
      settingsDialog.close();
      text('actionStatus', 'Настройки сохранены.');
    }
  } catch (error) {
    text('settingsError', error.message);
  }
});

function showBackup(mode) {
  const exporting = mode === 'export';
  text('dataStatus', '');
  show('backupForm', true);
  text('codeLabel', exporting ? 'Код резервной копии' : 'Вставьте код резервной копии');
  backupCode.readOnly = exporting;
  backupCode.value = exporting ? exportCode(snapshot.data) : '';
  show('copy', exporting);
  show('share', exporting && typeof navigator.share === 'function');
  show('restore', !exporting);
  backupCode.focus();
  if (exporting) backupCode.select();
}
button('export', () => showBackup('export'));
button('import', () => showBackup('import'));

button('copy', async () => {
  try {
    await navigator.clipboard.writeText(backupCode.value);
    text('dataStatus', 'Код скопирован.');
  } catch {
    backupCode.focus();
    backupCode.select();
    text('dataStatus', 'Автоматическое копирование недоступно. Скопируйте выделенный код вручную.');
  }
});
button('share', async () => {
  text('dataStatus', '');
  try {
    await navigator.share({ title: 'Копия курса приёма', text: backupCode.value });
  } catch (error) {
    if (error.name !== 'AbortError') text('dataStatus', 'Не удалось открыть меню «Поделиться». Код можно скопировать.');
  }
});

byId('backupForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (backupCode.readOnly) return;
  let imported;
  try {
    imported = importCode(backupCode.value);
  } catch {
    text('dataStatus', 'Код копии повреждён или содержит неподдерживаемые настройки либо отметки.');
    return;
  }
  if (imported.legacy && !confirm(legacyWarning)) return;
  if (!confirm('Заменить текущий курс и отметки? Приложение сохранит копию текущих данных на этом устройстве.')) return;
  if (await change((before) => store.save(before, imported.data, 'restore'), 'dataStatus')) {
    dataDialog.close();
    text('actionStatus', 'Курс и отметки восстановлены.');
  }
});

button('resetMarks', async () => {
  if (!confirm('Удалить все отметки? Расписание сохранится. Отменить удаление можно только с помощью резервной копии.')) return;
  if (await change((before) => store.save(before, { ...before.data, markedDays: {} }), 'dataStatus')) {
    vibrate(50);
    text('dataStatus', 'Все отметки удалены.');
  }
});

button('resetCourse', async () => {
  if (!confirm('Удалить расписание, отметки и локальные снимки курса? Отменить сброс можно только с помощью отдельно сохранённой копии.')) return;
  if (await change((before) => store.reset(before), 'dataStatus')) {
    vibrate(50);
    text('dataStatus', snapshot.cleanupFailed
      ? 'Курс сброшен. Браузер заблокировал удаление части старых записей.'
      : 'Курс сброшен.');
    show('backupForm', false);
    backupCode.value = '';
  }
});

const checkDay = watchLocalDay((next, previous) => {
  if (month === previous.slice(0, 7)) month = next.slice(0, 7);
  today = next;
  render();
});
for (const event of ['focus', 'pageshow']) window.addEventListener(event, checkDay);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
window.addEventListener('storage', (event) => {
  if (!event.storageArea || event.storageArea === window.sessionStorage) return;
  if (event.key === null || [KEYS.state, KEYS.legacySettings, KEYS.legacyMarks].includes(event.key)) {
    refreshStorage();
    render();
  }
});

refreshStorage();
render();

async function prepareOffline() {
  if (!('serviceWorker' in navigator)) {
    text('offlineStatus', 'Офлайн-режим недоступен в этом браузере.');
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    function updateStatus() {
      if (registration.waiting && navigator.serviceWorker.controller) {
        text('offlineStatus', 'Обновление готово. Закройте все окна приложения и откройте его снова.');
      } else if (navigator.serviceWorker.controller) {
        text('offlineStatus', 'Готово к работе офлайн');
      } else if (!registration.installing || registration.installing.state === 'redundant') {
        text('offlineStatus', 'Офлайн-режим ещё не готов. Откройте приложение снова при подключении к интернету.');
      }
    }
    function watchInstall() {
      registration.installing?.addEventListener('statechange', updateStatus);
    }
    registration.addEventListener('updatefound', watchInstall);
    navigator.serviceWorker.addEventListener('controllerchange', updateStatus);
    watchInstall();
    updateStatus();
  } catch {
    text('offlineStatus', 'Не удалось подготовить офлайн-режим. Откройте приложение снова при подключении к интернету.');
  }
}
prepareOffline();
