import { cycleAt } from './cycle.js';
import { calendarFormatter, monthGrid } from './dates.js';

const labels = {
  take: 'Запланирован приём',
  break: 'Запланирована пауза',
  'take marked': 'Приём отмечен',
  'break marked': 'Пауза отмечена',
};
const markers = { take: '●', break: '−', 'take marked': '✓', 'break marked': '✓−' };

export const fullDate = calendarFormatter({ day: 'numeric', month: 'long', year: 'numeric' });

export function renderCalendar(container, month, today, data, editable) {
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.date : null;
  const { offset, days } = monthGrid(month);
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < offset; i++) fragment.append(document.createElement('span'));

  for (let day = 1; day <= days; day++) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const mark = data.markedDays[date];
    const phase = cycleAt(data.settings, date).phase;
    const state = mark ? `${mark} marked` : phase;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `day ${state || 'day-neutral'}`;
    button.dataset.date = date;
    button.disabled = !editable;
    button.setAttribute('aria-label', [fullDate(date), labels[state]].filter(Boolean).join('. '));
    button.setAttribute('aria-pressed', Boolean(mark));
    if (date === today) button.setAttribute('aria-current', 'date');

    const number = document.createElement('span');
    number.textContent = day;
    const marker = document.createElement('span');
    marker.className = 'marker';
    marker.textContent = markers[state] || '';
    marker.setAttribute('aria-hidden', 'true');
    button.append(number, marker);
    fragment.append(button);
  }
  container.replaceChildren(fragment);
  if (focused) container.querySelector(`[data-date="${focused}"]`)?.focus({ preventScroll: true });
}
