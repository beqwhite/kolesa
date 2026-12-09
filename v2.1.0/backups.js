import { fullDate } from './calendar.js';
import { exportCode, exportJSON, importCode, importFile, shiftMarks } from './storage.js';

const byId = (id) => document.getElementById(id);
const show = (id, visible) => { byId(id).hidden = !visible; };
const text = (id, value) => { byId(id).textContent = value; };
const labels = {
  migration: 'До переноса',
  restore: 'До восстановления',
  source: 'Исходная старая копия',
};

export function setupBackups({ dialogs, current, list, remove, apply }) {
  const dataDialog = byId('dataDialog');
  const restoreDialog = byId('restoreDialog');
  const backupCode = byId('backupCode');
  const fileInput = byId('importFile');
  let prepared;
  let candidate;
  let fileRequest = 0;
  let pending = false;

  function clearBackupForm() {
    backupCode.value = '';
    show('backupForm', false);
  }

  dataDialog.addEventListener('close', () => {
    fileRequest++;
    fileInput.value = '';
    clearBackupForm();
    text('dataStatus', '');
  });

  function preview() {
    const shift = Number(restoreDialog.querySelector('input[name="shift"]:checked').value);
    candidate = null;
    text('restoreError', '');
    text('restoreSummary', '');
    byId('restoreDates').replaceChildren();
    byId('confirmRestore').disabled = true;
    try {
      candidate = shiftMarks(prepared.data, prepared.legacy ? shift : 0);
      const { settings, markedDays } = candidate;
      const dates = Object.keys(markedDays).sort();
      const onset = settings.startDate ? fullDate(settings.startDate) : 'без даты начала';
      text('restoreSummary', `Начало: ${onset}. Приём: ${settings.daysOn} дн. Пауза: ${settings.daysOff} дн. Отметок: ${dates.length}.`);
      const examples = dates.length <= 6 ? dates : [...dates.slice(0, 3), null, ...dates.slice(-3)];
      const fragment = document.createDocumentFragment();
      for (const date of examples) {
        const row = document.createElement('li');
        row.textContent = date ? `${fullDate(date)} · ${markedDays[date] === 'take' ? 'Приём' : 'Пауза'}` : '…';
        fragment.append(row);
      }
      byId('restoreDates').append(fragment);
      byId('confirmRestore').disabled = false;
    } catch (error) {
      text('restoreError', error.message);
    }
  }

  function review(data, { legacy = false, migration = false, source = null, trigger } = {}) {
    prepared = { data, legacy, migration, source, before: current() };
    restoreDialog.querySelector('input[name="shift"][value="0"]').checked = true;
    show('shiftControls', legacy);
    text('restoreTitle', migration ? 'Перенос отметок' : 'Предпросмотр копии');
    text('restoreWarning', legacy
      ? 'Часовой пояс старых отметок неизвестен. Сверьте даты и выберите смещение. Дата начала курса сохранится.'
      : 'Восстановление заменит текущий курс и отметки. Перед записью будет создан отдельный снимок.');
    text('confirmRestore', migration ? 'Перенести данные' : 'Восстановить курс');
    preview();
    dialogs.show(restoreDialog, trigger);
  }
  byId('shiftControls').addEventListener('change', preview);
  byId('confirmRestore').addEventListener('click', async () => {
    if (!candidate || pending) return;
    if (!prepared.migration && !confirm('Заменить текущий курс и отметки данными из этой копии?')) return;
    pending = true;
    byId('confirmRestore').disabled = true;
    const request = prepared;
    const saved = await apply(request, candidate);
    pending = false;
    byId('confirmRestore').disabled = false;
    if (saved && prepared === request) {
      restoreDialog.close();
      if (dataDialog.open) dataDialog.close();
      if (request.migration && byId('settingsDialog').open) byId('settingsDialog').close();
    }
  });

  function showBackup(exporting) {
    text('dataStatus', '');
    show('backupForm', true);
    text('codeLabel', exporting ? 'Код резервной копии' : 'Вставьте код резервной копии');
    backupCode.readOnly = exporting;
    backupCode.value = exporting ? exportCode(current().data) : '';
    show('copy', exporting);
    show('share', exporting && typeof navigator.share === 'function');
    show('restore', !exporting);
    backupCode.focus();
    if (exporting) backupCode.select();
  }
  byId('export').addEventListener('click', () => showBackup(true));
  byId('import').addEventListener('click', () => showBackup(false));

  byId('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(backupCode.value);
      text('dataStatus', 'Код скопирован.');
    } catch {
      backupCode.focus();
      backupCode.select();
      text('dataStatus', 'Скопируйте выделенный код вручную.');
    }
  });
  byId('share').addEventListener('click', async () => {
    text('dataStatus', '');
    try {
      await navigator.share({ title: 'Копия курса приёма', text: backupCode.value });
    } catch (error) {
      if (error.name !== 'AbortError') text('dataStatus', 'Не удалось поделиться. Код можно скопировать.');
    }
  });
  byId('backupForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (backupCode.readOnly) return;
    try {
      const imported = importCode(backupCode.value);
      review(imported.data, { ...imported, trigger: event.submitter });
    } catch {
      text('dataStatus', 'Код повреждён или содержит неподдерживаемые данные.');
    }
  });

  byId('exportFile').addEventListener('click', () => {
    const blob = new Blob([exportJSON(current().data)], { type: 'application/json' });
    const objectURL = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectURL;
    link.download = 'kolesa-backup.json';
    dataDialog.append(link);
    link.click();
    link.remove();
    // Safari can consume the blob after click returns.
    setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
  });
  byId('chooseFile').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    const request = ++fileRequest;
    fileInput.value = '';
    if (!file) return;
    try {
      const imported = await importFile(file);
      if (request === fileRequest && dataDialog.open) {
        review(imported.data, { ...imported, trigger: byId('chooseFile') });
      }
    } catch {
      if (request === fileRequest) text('dataStatus', 'Выберите корректный JSON-файл размером до 3 МБ.');
    }
  });

  function renderSnapshots() {
    const container = byId('snapshots');
    if (!byId('snapshotList').open || !dataDialog.open) return;
    const fragment = document.createDocumentFragment();
    try {
      const backups = list();
      if (!backups.length) {
        const row = document.createElement('li');
        row.textContent = 'Снимков пока нет.';
        fragment.append(row);
      }
      const formatter = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });
      for (const backup of backups) {
        const row = document.createElement('li');
        row.className = 'snapshot-row';
        const button = document.createElement('button');
        const date = Date.parse(backup.createdAt);
        const label = labels[backup.kind] || 'Снимок';
        const title = `${label} · ${Number.isFinite(date) ? formatter.format(date) : 'дата неизвестна'}`;
        button.disabled = !backup.data;
        button.textContent = title
          + (backup.data ? '' : ' · данные повреждены или неполны');
        button.type = 'button';
        button.addEventListener('click', () => review(backup.data, { legacy: backup.migration, trigger: button }));
        const deletion = document.createElement('button');
        deletion.type = 'button';
        deletion.className = 'delete-snapshot';
        deletion.textContent = 'Удалить';
        deletion.setAttribute('aria-label', `Удалить снимок: ${title}`);
        deletion.addEventListener('click', async () => {
          if (!confirm(`Удалить локальный снимок «${title}»? Это действие нельзя отменить.`)) return;
          deletion.disabled = true;
          if (await remove(backup)) {
            renderSnapshots();
            byId('snapshotList').querySelector('summary').focus();
            text('dataStatus', 'Локальный снимок удалён.');
          } else {
            deletion.disabled = false;
          }
        });
        row.append(button, deletion);
        fragment.append(row);
      }
      container.replaceChildren(fragment);
    } catch {
      text('dataStatus', 'Локальные снимки недоступны.');
    }
  }
  byId('snapshotList').addEventListener('toggle', renderSnapshots);
  return { review, renderSnapshots, clearBackupForm };
}
