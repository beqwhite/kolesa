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
  if (container.dataset.month !== month) {
    const { offset, days } = monthGrid(month);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < offset; i++) fragment.append(document.createElement('span'));
    for (let day = 1; day <= days; day++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.date = `${month}-${String(day).padStart(2, '0')}`;
      const number = document.createElement('span');
      number.textContent = day;
      const marker = document.createElement('span');
      marker.className = 'marker';
      marker.setAttribute('aria-hidden', 'true');
      button.append(number, marker);
      fragment.append(button);
    }
    container.replaceChildren(fragment);
    container.dataset.month = month;
  }

  const { startDate, daysOn, daysOff } = data.settings;
  const schedule = `${month}:${startDate}:${daysOn}:${daysOff}`;
  const planChanged = container.dataset.schedule !== schedule;
  for (const button of container.querySelectorAll('button')) {
    const date = button.dataset.date;
    const mark = data.markedDays[date];
    if (planChanged) button.dataset.phase = cycleAt(data.settings, date).phase || '';
    const state = mark ? `${mark} marked` : button.dataset.phase;
    const className = `day ${state || 'day-neutral'}`;
    if (button.className !== className) {
      button.className = className;
      button.setAttribute('aria-label', [fullDate(date), labels[state]].filter(Boolean).join('. '));
      button.setAttribute('aria-pressed', Boolean(mark));
      button.lastElementChild.textContent = markers[state] || '';
    }
    if (button.disabled !== !editable) button.disabled = !editable;
    if (date === today && !button.hasAttribute('aria-current')) button.setAttribute('aria-current', 'date');
    if (date !== today && button.hasAttribute('aria-current')) button.removeAttribute('aria-current');
  }
  container.dataset.schedule = schedule;
}
