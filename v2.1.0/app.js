import { fullDate, renderCalendar } from './calendar.js';
import { cycleAt, validateSettings } from './cycle.js';
import { formatDay, localDay, shiftMonth, watchLocalDay } from './dates.js';
import { emptyState, KEYS, openStorage } from './storage.js';
import { setupBackups } from './backups.js';
import { setupDialogs } from './dialogs.js';
import { setupOffline } from './offline.js';
import { setupSwipe } from './swipe.js';
import { createWriteQueue } from './write-queue.js';

const byId = (id) => document.getElementById(id);
const show = (id, visible) => { byId(id).hidden = !visible; };
const text = (id, value) => {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
};
const button = (id, click) => byId(id).addEventListener('click', click);
const settingsDialog = byId('settingsDialog');
const dataDialog = byId('dataDialog');
const calendar = byId('calendar');
const restoreDialog = byId('restoreDialog');
const dialogs = setupDialogs([settingsDialog, dataDialog, restoreDialog]);
const write = createWriteQueue();
let writesInProgress = 0;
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

const backups = setupBackups({
  dialogs,
  current: () => snapshot,
  list: () => store.listSnapshots(),
  remove: (backup) => change((current) => {
    store.deleteSnapshot(backup.key, backup.raw);
    return current;
  }, 'dataStatus'),
  async apply(request, data) {
    const saved = await change(() => store.save(request.before, data,
      request.migration ? 'migrate' : 'restore', request.source), 'restoreError');
    if (saved) {
      text('actionStatus', request.migration ? 'Данные перенесены. Исходная копия сохранена.'
        : 'Курс и отметки восстановлены.');
      backups.renderSnapshots();
    }
    return saved;
  },
});

function openData(event) {
  vibrate(50);
  dialogs.show(dataDialog, event.currentTarget);
  backups.renderSnapshots();
}

const swipe = setupSwipe(byId('calendarStage'), calendar, step => navigate(step, false));

function renderMonth() {
  const data = (snapshot?.data || snapshot?.repair) ?? emptyState();
  text('monthTitle', formatDay(`${month}-01`, { month: 'long', year: 'numeric' }));
  byId('prevMonth').disabled = !shiftMonth(month, -1);
  byId('nextMonth').disabled = !shiftMonth(month, 1);
  renderCalendar(calendar, month, today,
    snapshot?.repair ? { ...emptyState(), markedDays: data.markedDays } : data,
    Boolean(snapshot?.data && !snapshot.migration));
}

function navigate(step, animate = true) {
  const next = shiftMonth(month, step);
  if (!next) return false;
  if (animate) swipe.cancel();
  month = next;
  renderMonth();
  if (animate) swipe.animate(step);
  return true;
}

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

  renderMonth();
  byId('settingsForm').hidden = !snapshot || Boolean(snapshot.error && !snapshot.repair);
  byId('exportFile').disabled = !editable;
  byId('chooseFile').disabled = !snapshot;
  byId('export').disabled = !editable;
  byId('resetMarks').disabled = !editable;
  byId('import').disabled = !snapshot;
  byId('resetCourse').disabled = !snapshot;
}

async function change(mutator, statusId = 'actionStatus') {
  text(statusId, '');
  writesInProgress++;
  try {
    await write(() => {
      snapshot = mutator(store.load());
      render();
    });
    return true;
  } catch (error) {
    refreshStorage();
    render();
    const message = error.name === 'QuotaExceededError'
      ? 'Хранилище заполнено. В меню «Данные курса» удалите ненужный локальный снимок и повторите действие.'
      : error instanceof DOMException
        ? 'Не удалось изменить данные. Проверьте доступ браузера к хранилищу.'
        : error.message;
    text(statusId, message);
    return false;
  } finally {
    writesInProgress--;
  }
}

async function toggleMark(date) {
  checkDay();
  if (!snapshot?.data || snapshot.migration) return;
  const future = date > today;
  const futureAdd = future && !snapshot.data.markedDays[date];
  if (futureAdd && !confirm(`Отметить будущую дату ${fullDate(date)} как выполненную?`)) return;

  let removed;
  if (await change((before) => {
    if (!before.data || before.migration) throw new Error('Сначала завершите перенос или восстановите курс.');
    const { data } = before;
    removed = future ? !futureAdd : Boolean(data.markedDays[date]);
    const markedDays = { ...data.markedDays };
    if (removed) delete markedDays[date];
    else markedDays[date] = cycleAt(data.settings, date).phase || 'take';
    return store.save(before, { ...data, markedDays });
  })) {
    vibrate(removed ? [15, 30, 15] : 10);
    text('actionStatus', removed ? 'Отметка снята.' : 'Отметка сохранена.');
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

button('prevMonth', () => navigate(-1));
button('nextMonth', () => navigate(1));
button('todayMonth', () => {
  checkDay();
  swipe.cancel();
  month = today.slice(0, 7);
  renderMonth();
});

function openSettings(event) {
  const settings = (snapshot?.data || snapshot?.repair)?.settings;
  if (settings) {
    settingsAtOpen = JSON.stringify(settings);
    byId('daysOn').value = settings.daysOn ?? '';
    byId('daysOff').value = settings.daysOff ?? '';
    byId('startDate').value = settings.startDate ?? '';
  }
  text('settingsError', '');
  vibrate(50);
  dialogs.show(settingsDialog, event.currentTarget);
}

button('openSettings', openSettings);
button('openData', openData);
button('openRecovery', openData);
button('migrate', (event) => backups.review(snapshot.data, {
  legacy: true, migration: true, trigger: event.currentTarget,
}));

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
    if (snapshot.migration) {
      backups.review({ settings, markedDays: current.markedDays }, { legacy: true, migration: true, trigger: event.submitter });
      return;
    }
    const expectedSettings = settingsAtOpen;
    if (await change((before) => {
      if (!before.data || JSON.stringify(before.data.settings) !== expectedSettings) {
        throw new Error('Настройки изменились в другой вкладке. Откройте настройки снова.');
      }
      return store.save(before, { settings, markedDays: before.data.markedDays });
    }, 'settingsError')) {
      dialogs.close(settingsDialog);
      text('actionStatus', 'Настройки сохранены.');
    }
  } catch (error) {
    text('settingsError', error.message);
  }
});

button('resetMarks', async () => {
  const before = snapshot;
  if (!confirm('Удалить все отметки? Расписание сохранится. Отменить удаление можно только с помощью резервной копии.')) return;
  if (await change(() => store.save(before, { ...before.data, markedDays: {} }), 'dataStatus')) {
    vibrate(50);
    text('dataStatus', 'Все отметки удалены.');
  }
});

button('resetCourse', async () => {
  const before = snapshot;
  if (!confirm('Удалить расписание, отметки и локальные снимки курса? Отменить сброс можно только с помощью отдельно сохранённой копии.')) return;
  if (await change(() => store.reset(before), 'dataStatus')) {
    vibrate(50);
    text('dataStatus', snapshot.cleanupFailed
      ? 'Курс сброшен. Браузер заблокировал удаление части старых записей.'
      : 'Курс сброшен.');
    backups.clearBackupForm();
    backups.renderSnapshots();
  }
});

const checkDay = watchLocalDay((next, previous) => {
  if (month === previous.slice(0, 7)) {
    if (month !== next.slice(0, 7)) swipe.cancel();
    month = next.slice(0, 7);
  }
  today = next;
  render();
});
for (const event of ['focus', 'pageshow']) window.addEventListener(event, checkDay);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
function storeArea() {
  try { return window.localStorage; } catch { return null; }
}

window.addEventListener('storage', (event) => {
  if (!event.storageArea || event.storageArea !== storeArea()) return;
  if (event.key === null || [KEYS.state, KEYS.legacySettings, KEYS.legacyMarks].includes(event.key)) {
    refreshStorage();
    render();
  }
  if (event.key === null || event.key?.startsWith(KEYS.snapshot) ||
      event.key === KEYS.migration || event.key === KEYS.restore) backups.renderSnapshots();
});

refreshStorage();
render();

setupOffline(() => !writesInProgress && !document.querySelector('dialog[open]'));
