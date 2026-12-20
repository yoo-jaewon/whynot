import { RuleError, explainDay, findGaps, formatMoment, parseSchedule, suggestRepair } from './src/index.js';
import { MAX_YEAR, MIN_YEAR, daysInMonth, formatDay, fromDayNumber, toDayNumber, weekdayOf } from './src/calendar.js';
import { daysWithin } from './src/repair.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const EXAMPLES = [
  { name: 'Monthly on the 31st', text: 'DTSTART;TZID=America/New_York:20270131T090000\nRRULE:FREQ=MONTHLY', day: '2027-02-28' },
  { name: 'Born on 29 February', text: 'DTSTART;VALUE=DATE:20280229\nRRULE:FREQ=YEARLY', day: '2029-02-28' },
  { name: 'Every other week', text: 'DTSTART:20270104T100000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', day: '2027-01-13' },
  { name: 'Last workday of the month', text: 'DTSTART;VALUE=DATE:20270101\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', day: '2027-01-31' },
  { name: 'The day Samoa skipped', text: 'DTSTART;TZID=Pacific/Apia:20111226T090000\nRRULE:FREQ=DAILY;COUNT=10', day: '2011-12-30' },
];

const CLOCK_NOTES = {
  skipped: 'Clocks jump over the planned time that day, so it moves later.',
  repeated: 'This time happens twice that day. The first one counts.',
};

const $ = (id) => document.getElementById(id);

const state = {
  text: '',
  schedule: null,
  day: '',
  year: 2027,
  /** Days that were in the schedule before a suggestion was applied, or null. */
  before: null,
};

/** Builds an element. Text always goes in as text, so pasted input cannot become markup. */
function element(tag, { className, text, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function button(text, onClick, attributes = {}) {
  const node = element('button', { type: 'button', text, ...attributes });
  node.addEventListener('click', onClick);
  return node;
}

function daysOfYear(schedule, year) {
  return daysWithin(schedule, toDayNumber(year, 1, 1), toDayNumber(year, 12, 31));
}

function load(text, day) {
  state.text = text;
  state.before = null;
  if (day) selectDay(day);
  read();
}

function read() {
  try {
    state.schedule = parseSchedule(state.text);
    showProblem(null);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    state.schedule = null;
    showProblem(error.message);
  }
  render();
}

function showProblem(message) {
  $('problem').hidden = message === null;
  $('problem').textContent = message ?? '';
  $('source').setAttribute('aria-invalid', String(message !== null));
}

function selectDay(day) {
  state.day = day;
  state.year = Number(day.slice(0, 4));
}

function render() {
  if ($('source').value !== state.text) $('source').value = state.text;
  renderYear();
  renderAnswer();
  const link = new URLSearchParams({ event: state.text, on: state.day });
  history.replaceState(null, '', `#${link}`);
}

function renderYear() {
  const { schedule, year, before } = state;
  $('year-title').textContent = year;
  $('previous-year').disabled = year <= MIN_YEAR;
  $('next-year').disabled = year >= MAX_YEAR;

  const happening = schedule ? daysOfYear(schedule, year) : new Set();
  const old = before ? daysOfYear(before, year) : happening;
  const gaps = new Set(schedule ? gapsIn(schedule, year) : []);

  $('months').replaceChildren(
    ...MONTHS.map((name, index) => {
      const first = toDayNumber(year, index + 1, 1);
      const title = element('h3', { text: name });
      if (gaps.has(`${name} ${year}`)) title.append(element('span', { text: 'skipped' }));
      const grid = element('div', { className: 'days' });
      for (const letter of 'MTWTFSS') grid.append(element('i', { text: letter, 'aria-hidden': 'true' }));
      for (let i = 0; i < daysInMonth(year, index + 1); i += 1) {
        const node = dayButton(first + i, happening.has(first + i), !old.has(first + i));
        if (i === 0) node.style.gridColumnStart = weekdayOf(first) + 1;
        grid.append(node);
      }
      return element('div', { className: 'month' }, title, grid);
    }),
  );
}

/** Gaps are counted from the start of the schedule, so look far enough to cover the year shown. */
function gapsIn(schedule, year) {
  const years = year - fromDayNumber(schedule.start.day).year + 1;
  return findGaps(schedule, Math.max(0, years) * 12).map(({ label }) => label);
}

function dayButton(dayNumber, happens, isNew) {
  const day = formatDay(dayNumber);
  const isSelected = day === state.day;
  const node = button(String(fromDayNumber(dayNumber).day), () => { ask(day); showAnswer(); }, {
    'data-day': day,
    'aria-label': `${day}, ${happens ? 'happens' : 'nothing'}`,
    'aria-pressed': String(isSelected),
    tabindex: isSelected || (dayNumber === toDayNumber(state.year, 1, 1) && !state.day.startsWith(`${state.year}-`)) ? '0' : '-1',
  });
  if (happens) node.classList.add('happens');
  if (happens && isNew) node.classList.add('added');
  return node;
}

function ask(day) {
  selectDay(day);
  render();
  document.querySelector(`[data-day="${day}"]`)?.focus({ preventScroll: true });
}

/** On a narrow screen the answer is above the calendar, so bring it into view. */
function showAnswer() {
  if (matchMedia('(max-width: 860px)').matches) $('answer').scrollIntoView({ block: 'start' });
}

function renderAnswer() {
  const { schedule, day } = state;
  if (!schedule || !day) {
    $('answer').replaceChildren(
      element('h2', { text: schedule ? 'Click a day' : 'Nothing to explain yet' }),
      element('p', { text: schedule ? 'The answer appears here.' : 'Fix the event lines above first.' }),
    );
    return;
  }

  const { happens, occurrences, reasons, previous, next } = explainDay(schedule, day);
  const content = [element('h2', { text: happens ? 'Yes, it happens on ' : 'No, nothing happens on ' }, element('span', { text: day }))];
  for (const { wall, clock } of occurrences.slice(0, 5)) {
    content.push(element('p', { text: formatMoment(wall, schedule.start) }));
    if (CLOCK_NOTES[clock]) content.push(element('p', { text: CLOCK_NOTES[clock] }));
  }
  if (occurrences.length > 5) content.push(element('p', { text: `and ${occurrences.length - 5} more times` }));
  if (reasons.length > 0) {
    content.push(
      element('ul', { className: 'reasons' }, ...reasons.map(({ part, implied, text }) =>
        element('li', {}, element('b', { text: implied ? `${part}, taken from DTSTART` : part }), text))),
    );
  }
  content.push(neighbours(previous, next, schedule.start));
  const repair = suggestRepair(schedule, day);
  if (repair) content.push(suggestion(repair));
  $('answer').replaceChildren(...content);
}

function neighbours(previous, next, start) {
  const value = (occurrence) => {
    if (!occurrence) return element('dd', { text: 'nothing' });
    const label = formatMoment(occurrence.wall, start);
    return element('dd', {}, button(label, () => ask(label.slice(3, 13))));
  };
  return element('dl', { className: 'neighbours' },
    element('dt', { text: 'Before' }), value(previous),
    element('dt', { text: 'After' }), value(next));
}

function suggestion(repair) {
  const changed = repair.added.length + repair.removed.length;
  const effect = changed === 0
    ? 'No other day within a year changes.'
    : `Within a year it also adds ${repair.added.length} and removes ${repair.removed.length} other days.`;
  return element('div', { className: 'suggestion' },
    element('h3', { text: `A rule that includes ${repair.day}` }),
    element('code', { text: repair.schedule }),
    element('p', { text: `Checked by running it. ${effect}` }),
    button('Use this rule', () => {
      state.before = state.schedule;
      state.text = repair.schedule;
      read();
    }));
}

function moveWithArrows(event) {
  const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  const step = steps[event.key];
  const from = event.target.dataset?.day;
  if (!step || !from) return;
  event.preventDefault();
  const [year, month, day] = from.split('-').map(Number);
  const target = toDayNumber(year, month, day) + step;
  if (target < toDayNumber(MIN_YEAR, 1, 1) || target > toDayNumber(MAX_YEAR, 12, 31)) return;
  ask(formatDay(target));
}

$('source').addEventListener('input', () => {
  state.text = $('source').value;
  state.before = null;
  read();
});
$('previous-year').addEventListener('click', () => { state.year -= 1; renderYear(); });
$('next-year').addEventListener('click', () => { state.year += 1; renderYear(); });
$('months').addEventListener('keydown', moveWithArrows);
$('examples').append(...EXAMPLES.map(({ name, text, day }) => element('li', {}, button(name, () => load(text, day)))));

/** Opens the event in the link, so an answer can be shared. A damaged link opens the first example. */
function open() {
  const link = new URLSearchParams(location.hash.slice(1));
  const text = link.get('event');
  const day = link.get('on') ?? '';
  const isDay = /^(1[6-9]|[2-9]\d)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day);
  if (text === null) load(EXAMPLES[0].text, EXAMPLES[0].day);
  else load(text, isDay ? day : '');
}
open();
