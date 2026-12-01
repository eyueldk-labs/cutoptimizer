import * as M from './model.js';
import { WANTED_LABEL, describeCut, describeResult, goalKey, pieceCode, sheetDrawing, textColor } from './drawing.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'cutoptimizer:v1';
const STATUS_LABEL = { ok: 'Fits', partial: 'Partly fits', infeasible: "Doesn't fit" };
// Typing waits for a pause; a click or a pick from a list is a finished change.
const DELAY = { typing: 600, choice: 150, now: 0 };
const SLOW_RUN_MS = 1500;

const ICONS = {
  rotate: 'M20 11a8 8 0 0 0-14.3-4.9L4 8M4 3v5h5M4 13a8 8 0 0 0 14.3 4.9L20 16M20 21v-5h-5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 8v5M12 16.5v.5M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  chevron: 'M6 9l6 6 6-6',
  down: 'M12 5v14M6 13l6 6 6-6',
};

const GOAL_HINT = {
  list: 'Cut exactly these quantities on as few boards as possible. To use as many boards as needed, leave How many blank.',
  ratio: 'Fill your boards with as many full sets as fit, then extras that keep the mix.',
  minimum: 'Fill your boards. Cut at least these quantities, then as many extra pieces as fit.',
};

const $ = (selector) => document.querySelector(selector);
const els = {
  form: $('#inputs'),
  boards: $('#boards'),
  pieces: $('#pieces'),
  fillers: $('#fillers'),
  goalHint: $('#goal-hint'),
  kerf: $('#kerf'),
  trim: $('#edge-trim'),
  results: $('#results'),
  body: $('#results-body'),
  status: $('#run-status'),
  actions: $('#result-actions'),
  actionStatus: $('#action-status'),
  exportMenu: $('#export-menu'),
  peek: $('#peek'),
  announcer: $('#announcer'),
  clear: document.querySelector('[data-action="clear"]'),
};

let state = loadInitialState();
// The last good result. It stays on screen, dimmed, while a newer one is worked out.
let shown = null;
let status = { kind: 'pending' };
let run = null;
let runSeq = 0;
let timer = 0;
let undoState = null;

function takeSharedState() {
  const shared = M.decodeShare(location.hash);
  if (shared) history.replaceState(null, '', location.pathname + location.search);
  return shared;
}

function loadInitialState() {
  const shared = takeSharedState();
  if (shared) return shared;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? M.sanitizeState(JSON.parse(raw)) : null;
    if (saved) return saved;
  } catch {
    // Storage can be blocked or hold old data. The example is a fine fallback.
  }
  return M.exampleState();
}

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(M.toProblem(state)));
    } catch {
      // Private mode or a full quota. The app still works without saving.
    }
  }, 250);
}

function h(tag, props, ...kids) {
  const svg = tag.startsWith('svg:');
  const el = svg ? document.createElementNS(SVG_NS, tag.slice(4)) : document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') el.setAttribute('class', value);
      else if (key === 'text') el.textContent = value;
      else if (key === 'data') for (const [k, v] of Object.entries(value)) el.dataset[k] = v;
      else if (!svg && (key === 'value' || key === 'checked' || key === 'disabled')) el[key] = value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

function icon(name, cls = 'icon') {
  return h('svg:svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, h('svg:path', { d: ICONS[name] }));
}

const fmt = (v, units = state.settings.units) => M.formatNumber(v, units);
const unitLabel = (units = state.settings.units) => M.UNITS[units].label;
const isMinimum = (goal) => goalKey(goal) === 'minimum';
const codeChip = (color, code) => h('span', { class: 'code', style: `background:${color};color:${textColor(color)}`, 'aria-hidden': 'true', text: code });

function announce(message) {
  els.announcer.textContent = '';
  requestAnimationFrame(() => {
    els.announcer.textContent = message;
  });
}

function keepFocus(fn) {
  const id = document.activeElement?.id;
  fn();
  if (id && document.activeElement?.id !== id) document.getElementById(id)?.focus();
}

function focusId(id) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

function pieceName(p, i = state.parts.indexOf(p)) {
  return p.label || `Piece ${i + 1}`;
}

function renderInputs() {
  keepFocus(() => {
    for (const input of document.querySelectorAll('input[name="goal"]')) input.checked = input.value === goalKey(state.goal);
    for (const input of document.querySelectorAll('input[data-scope="setting"][type="radio"]')) input.checked = state.settings[input.dataset.field] === input.value;
    els.kerf.value = String(state.settings.kerf ?? 0);
    els.trim.value = String(state.settings.edgeTrim ?? 0);
    for (const unit of document.querySelectorAll('.settings .unit')) unit.textContent = unitLabel();
    renderBoards();
    renderPieces();
    renderFillers();
    renderGoalHint();
  });
}

function numCell({ id, cls, label, value, integer = false, placeholder, title, data }) {
  return h('div', { class: `num ${cls}` },
    h('label', { for: id, class: 'num-label', text: label }),
    h('input', {
      type: 'number',
      id,
      inputmode: integer ? 'numeric' : 'decimal',
      min: 0,
      step: integer ? 1 : 'any',
      value: value == null || Number.isNaN(value) ? '' : String(value),
      placeholder,
      title,
      data,
    }),
    integer ? null : h('span', { class: 'unit', 'aria-hidden': 'true', text: unitLabel() }));
}

function columnHead(cells) {
  return h('div', { class: 'row-head', 'aria-hidden': 'true' },
    cells.map(([cls, text, unit]) => h('span', { class: cls }, text, unit ? h('span', { class: 'head-unit', text: ` ${unit}` }) : null)));
}

function renderBoards() {
  const list = state.goal.kind === 'list';
  const units = state.settings.units;
  const rows = state.boards.map((b, i) => {
    const id = `board-${b.id}`;
    const select = h('select', { id: `${id}-size`, class: 'size-select', data: { scope: 'board', id: b.id, field: 'preset' } },
      h('option', { value: '', text: 'Custom size' }),
      M.PRESETS.map((p, n) => h('option', { value: String(n), text: p.label })));
    const preset = M.presetIndex(b, units);
    select.value = preset >= 0 ? String(preset) : '';
    return h('div', { class: 'row board-row', data: { id: b.id } },
      h('div', { class: 'c-size select-wrap' },
        h('label', { class: 'sr-only', for: `${id}-size`, text: `Common sizes for board ${i + 1}` }),
        select,
        icon('chevron', 'icon select-icon')),
      numCell({ id: `${id}-w`, cls: 'c-w', label: 'Width', value: b.width, data: { scope: 'board', id: b.id, field: 'width' } }),
      numCell({ id: `${id}-h`, cls: 'c-h', label: 'Height', value: b.height, data: { scope: 'board', id: b.id, field: 'height' } }),
      numCell({
        id: `${id}-q`,
        cls: 'c-q',
        label: 'How many',
        value: b.quantity,
        integer: true,
        placeholder: list ? 'Any' : null,
        title: list ? 'Leave empty to use as many boards as needed' : null,
        data: { scope: 'board', id: b.id, field: 'quantity' },
      }),
      state.boards.length > 1
        ? h('button', { type: 'button', class: 'icon-btn c-del', title: 'Remove this board size', 'aria-label': `Remove board ${i + 1}`, data: { action: 'del-board', id: b.id } }, icon('trash'))
        : null,
      h('p', { class: 'row-error', id: `${id}-error` }));
  });
  els.boards.replaceChildren(columnHead([['c-size', 'Size'], ['c-w', 'Width', unitLabel()], ['c-h', 'Height', unitLabel()], ['c-q', 'How many']]), ...rows);
}

function renderPieces() {
  const qtyLabel = M.quantityLabel(state.goal);
  const rows = state.parts.map((p, i) => {
    const id = `part-${p.id}`;
    const name = pieceName(p, i);
    return h('div', { class: 'row piece-row', data: { id: p.id } },
      h('label', { class: 'c-sw swatch', style: `background:${p.color};color:${textColor(p.color)}`, title: 'Change colour' },
        h('span', { 'aria-hidden': 'true', text: pieceCode(i) }),
        h('input', { type: 'color', id: `${id}-color`, value: p.color, 'aria-label': `Colour for ${name}`, data: { scope: 'part', id: p.id, field: 'color' } })),
      h('div', { class: 'c-name' },
        h('label', { class: 'sr-only', for: `${id}-name`, text: `Name of piece ${i + 1}` }),
        h('input', { type: 'text', id: `${id}-name`, class: 'name', value: p.label, placeholder: `Piece ${i + 1}`, maxlength: M.LIMITS.label, autocomplete: 'off', data: { scope: 'part', id: p.id, field: 'label' } })),
      numCell({ id: `${id}-w`, cls: 'c-w', label: 'Width', value: p.width, data: { scope: 'part', id: p.id, field: 'width' } }),
      numCell({ id: `${id}-h`, cls: 'c-h', label: 'Height', value: p.height, data: { scope: 'part', id: p.id, field: 'height' } }),
      numCell({ id: `${id}-q`, cls: 'c-q', label: qtyLabel, value: p.quantity, integer: true, data: { scope: 'part', id: p.id, field: 'quantity' } }),
      rotateButton(p, name),
      h('button', { type: 'button', class: 'icon-btn c-del', title: 'Delete', 'aria-label': `Delete ${name}`, data: { action: 'del-piece', id: p.id } }, icon('trash')),
      h('p', { class: 'row-error', id: `${id}-error` }));
  });
  const head = columnHead([['c-name', 'Piece'], ['c-w', 'Width', unitLabel()], ['c-h', 'Height', unitLabel()], ['c-q q-head', qtyLabel], ['c-rot', 'Rotate']]);
  els.pieces.replaceChildren(head, ...rows);
  if (!rows.length) els.pieces.append(h('p', { class: 'empty-note', text: 'No pieces yet.' }));
}

function rotateButton(p, name) {
  const btn = h('button', { type: 'button', class: 'icon-btn rot-btn c-rot', id: `part-${p.id}-rot`, data: { action: 'toggle-rotate', id: p.id } });
  setRotateButton(btn, p, name);
  return btn;
}

function setRotateButton(btn, p, name) {
  btn.setAttribute('aria-pressed', String(p.rotate));
  btn.setAttribute('aria-label', `Allow rotating ${name}`);
  btn.title = p.rotate ? 'Can rotate. Turn off to keep a grain or pattern running one way.' : 'Fixed: the width runs along the board width, for grain or a pattern';
  btn.replaceChildren(icon(p.rotate ? 'rotate' : 'lock'));
}

function renderFillers() {
  const show = isMinimum(state.goal) && state.parts.length > 0;
  els.fillers.hidden = !show;
  if (!show) return;
  const chosen = new Set(state.goal.fillers);
  els.fillers.replaceChildren(
    h('span', { class: 'fillers-title', id: 'fillers-title', text: 'Fill extra space with' }),
    ...state.parts.map((p, i) => h('label', { class: 'fill-chip' },
      h('input', { type: 'checkbox', id: `filler-${p.id}`, checked: chosen.has(p.id), data: { scope: 'filler', id: p.id } }),
      codeChip(p.color, pieceCode(i)),
      h('span', { class: 'fill-name', text: pieceName(p, i) }))));
}

function renderGoalHint() {
  const key = goalKey(state.goal);
  const named = state.parts.filter((p) => p.quantity > 0).slice(0, 4).map((p) => `${p.quantity} ${pieceName(p)}`);
  let text = GOAL_HINT[key];
  if (key === 'ratio' && named.length > 1) text += ` One set is ${named.join(', ')}${state.parts.length > 4 ? ', and so on' : ''}.`;
  els.goalHint.textContent = text;
}

function usableBoards() {
  const t = Number(state.settings.edgeTrim) || 0;
  return state.boards
    .filter((b) => b.width > 0 && b.height > 0)
    .map((b) => ({ w: b.width - 2 * t, h: b.height - 2 * t }))
    .filter((b) => b.w > 0 && b.h > 0);
}

function boardIssue(b) {
  if (!(b.width > 0) || !(b.height > 0)) return { field: b.width > 0 ? 'h' : 'w', text: 'Enter a width and a height.' };
  if (b.quantity === null && state.goal.kind !== 'list') return { field: 'q', text: 'Enter how many boards you have.' };
  if (b.quantity !== null && !(Number.isInteger(b.quantity) && b.quantity >= 1)) return { field: 'q', text: 'Enter how many boards you have, 1 or more.' };
  const t = Number(state.settings.edgeTrim) || 0;
  if (b.width - 2 * t <= 0 || b.height - 2 * t <= 0) return { field: 'w', text: 'The edge trim leaves nothing of this board.' };
  return null;
}

const isBlank = (p) => !(p.width > 0) && !(p.height > 0);

// A row with no sizes at all is left out of the job, so adding a row never blocks the result.
function pieceIssue(p) {
  if (isBlank(p)) return null;
  const qtyLabel = M.quantityLabel(state.goal).toLowerCase();
  if (!(p.width > 0) || !(p.height > 0)) return { field: p.width > 0 ? 'h' : 'w', text: 'Enter a width and a height.', blocking: true };
  if (!(Number.isInteger(p.quantity) && p.quantity >= 0)) return { field: 'q', text: `Enter a whole-number ${qtyLabel}, 0 or more.`, blocking: true };
  const boards = usableBoards();
  if (!boards.length) return null;
  const asIs = boards.some((b) => p.width <= b.w && p.height <= b.h);
  const turned = boards.some((b) => p.height <= b.w && p.width <= b.h);
  if (asIs || (turned && p.rotate)) return null;
  if (turned) return { field: 'rot', text: 'Only fits turned 90°. Allow rotating, or check the size.' };
  const big = boards.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
  const trimmed = Number(state.settings.edgeTrim) > 0 ? ' after trim' : '';
  return { field: 'w', text: `Too big for every board. The largest is ${fmt(big.w)} × ${fmt(big.h)} ${unitLabel()}${trimmed}.` };
}

function blockingIssue() {
  for (const [i, b] of state.boards.entries()) {
    const issue = boardIssue(b);
    if (issue) return { text: `${state.boards.length > 1 ? `Board ${i + 1}` : 'Board'}: ${issue.text}` };
  }
  if (!state.parts.some((p) => !isBlank(p))) return { text: 'Add a piece with a width and a height.' };
  for (const p of state.parts) {
    const issue = pieceIssue(p);
    if (issue?.blocking) return { text: `${pieceName(p)}: ${issue.text}` };
  }
  return null;
}

function showIssue(row, prefix, issue, fields) {
  const errorEl = row.querySelector('.row-error');
  for (const f of fields) {
    const input = row.querySelector(`#${prefix}-${f}`);
    if (!input) continue;
    if (issue && issue.field === f) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-errormessage', errorEl.id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-errormessage');
    }
  }
  errorEl.textContent = issue ? issue.text : '';
  row.classList.toggle('has-error', Boolean(issue));
}

// A fixed error clears at once. A new one waits for `reveal`, so a half-typed row is not flagged mid-keystroke.
function refreshIssues(reveal) {
  const check = (row, prefix, issue, fields) => {
    if (!row) return;
    const showing = row.classList.contains('has-error');
    showIssue(row, prefix, issue && (reveal || showing) ? issue : null, fields);
  };
  for (const b of state.boards) {
    check(els.boards.querySelector(`.row[data-id="${b.id}"]`), `board-${b.id}`, boardIssue(b), ['w', 'h', 'q']);
    const select = document.getElementById(`board-${b.id}-size`);
    const preset = M.presetIndex(b, state.settings.units);
    if (select) select.value = preset >= 0 ? String(preset) : '';
  }
  state.parts.forEach((p, i) => {
    const row = els.pieces.querySelector(`.row[data-id="${p.id}"]`);
    if (row) setRotateButton(row.querySelector('.rot-btn'), p, pieceName(p, i));
    check(row, `part-${p.id}`, pieceIssue(p), ['w', 'h', 'q', 'rot']);
  });
}

function readNumber(input) {
  if (input.value.trim() === '') return null;
  const n = input.valueAsNumber;
  return Number.isFinite(n) ? n : null;
}

function readWhole(input) {
  const n = readNumber(input);
  return n !== null && Number.isInteger(n) ? n : n === null ? null : NaN;
}

function onInput(event) {
  const t = event.target;
  const { scope, id, field } = t.dataset;
  if (!scope || t.type === 'radio' || t.type === 'checkbox' || t.tagName === 'SELECT') return;
  if (scope === 'board') {
    const b = state.boards.find((x) => x.id === id);
    if (field === 'quantity') b.quantity = readWhole(t);
    else {
      const n = readNumber(t);
      b[field] = n !== null && n > 0 ? n : null;
    }
  } else if (scope === 'part') {
    const p = state.parts.find((x) => x.id === id);
    if (field === 'label' || field === 'color') {
      p[field] = t.value;
      if (field === 'color') {
        const swatch = t.closest('.swatch');
        swatch.style.background = t.value;
        swatch.style.color = textColor(t.value);
      }
      renderFillers();
    } else if (field === 'quantity') {
      p.quantity = readWhole(t);
    } else {
      const n = readNumber(t);
      p[field] = n !== null && n > 0 ? n : null;
    }
  } else if (scope === 'setting') {
    const n = readNumber(t);
    state.settings[field] = n !== null && n >= 0 ? n : 0;
  }
  changed(t.type === 'color' ? DELAY.choice : DELAY.typing);
}

function onChange(event) {
  const t = event.target;
  const { scope, id, field } = t.dataset;
  if (t.name === 'goal') {
    setGoal(t.value);
  } else if (t.type === 'radio' && scope === 'setting') {
    if (field === 'units') {
      state = M.convertUnits(state, t.value);
      renderInputs();
    } else {
      state.settings[field] = t.value;
    }
    changed(DELAY.choice);
  } else if (t.tagName === 'SELECT' && field === 'preset') {
    if (t.value === '') return;
    const b = state.boards.find((x) => x.id === id);
    [b.width, b.height] = M.presetSize(M.PRESETS[Number(t.value)], state.settings.units);
    for (const [f, value] of [['w', b.width], ['h', b.height]]) document.getElementById(`board-${b.id}-${f}`).value = String(value);
    changed(DELAY.choice);
  } else if (scope === 'filler') {
    const set = new Set(state.goal.fillers);
    if (t.checked) set.add(id);
    else set.delete(id);
    state.goal.fillers = state.parts.map((p) => p.id).filter((pid) => set.has(pid));
    changed(DELAY.choice);
  }
}

function setGoal(value) {
  const previous = state.goal;
  if (value === 'list') state.goal = { kind: 'list' };
  else if (value === 'ratio') state.goal = { kind: 'maximize', rule: 'ratio' };
  else state.goal = { kind: 'maximize', rule: 'minimum', fillers: isMinimum(previous) ? previous.fillers : state.parts.map((p) => p.id) };
  if (state.goal.kind === 'maximize') for (const b of state.boards) if (b.quantity === null) b.quantity = 1;
  renderInputs();
  changed(DELAY.choice);
}

function onClick(event) {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  const partIndex = state.parts.findIndex((p) => p.id === id);
  switch (action) {
    case 'add-board': {
      const [w, hgt] = M.presetSize(M.PRESETS[0], state.settings.units);
      const b = { id: M.newId('b', state.boards), width: w, height: hgt, quantity: state.goal.kind === 'list' ? null : 1 };
      state.boards.push(b);
      keepFocus(renderBoards);
      focusId(`board-${b.id}-size`);
      break;
    }
    case 'del-board': {
      const i = state.boards.findIndex((b) => b.id === id);
      state.boards.splice(i, 1);
      renderBoards();
      focusId(`board-${state.boards[Math.max(0, i - 1)].id}-w`);
      announce('Board size removed');
      break;
    }
    case 'add-piece': {
      const p = M.blankPart(state.parts);
      state.parts.push(p);
      if (isMinimum(state.goal)) state.goal.fillers.push(p.id);
      renderPieces();
      renderFillers();
      focusId(`part-${p.id}-name`);
      break;
    }
    case 'del-piece': {
      state.parts.splice(partIndex, 1);
      if (isMinimum(state.goal)) state.goal.fillers = state.goal.fillers.filter((f) => f !== id);
      renderPieces();
      renderFillers();
      const next = state.parts[Math.min(partIndex, state.parts.length - 1)];
      if (next) focusId(`part-${next.id}-name`);
      else document.querySelector('[data-action="add-piece"]').focus();
      announce('Piece deleted');
      break;
    }
    case 'toggle-rotate':
      state.parts[partIndex].rotate = !state.parts[partIndex].rotate;
      break;
    case 'load-example':
      state = M.convertUnits(M.exampleState(), state.settings.units);
      renderInputs();
      changed(DELAY.now);
      announce('Example loaded');
      return;
    case 'clear': {
      const before = structuredClone(state);
      state = M.clearedState(state);
      shown = null;
      renderInputs();
      renderResults();
      changed(DELAY.now);
      undoState = before;
      setClearButton(true);
      announce('Cleared. Press Undo clear to bring everything back.');
      focusId(`part-${state.parts[0].id}-name`);
      return;
    }
    case 'undo-clear':
      state = undoState;
      renderInputs();
      changed(DELAY.now);
      announce('Restored');
      return;
    case 'cancel':
      cancelRun();
      return;
    case 'recalculate':
      startRun();
      return;
    case 'copy-link':
      copyLink();
      return;
    case 'export':
      els.exportMenu.open = false;
      exportResult(btn.dataset.format);
      return;
    case 'copy-image':
      copyImage();
      return;
    default:
      return;
  }
  changed(DELAY.choice);
}

function setClearButton(undo) {
  els.clear.textContent = undo ? 'Undo clear' : 'Clear';
  els.clear.dataset.action = undo ? 'undo-clear' : 'clear';
}

function changed(delay) {
  save();
  renderGoalHint();
  refreshIssues(false);
  if (undoState) {
    undoState = null;
    setClearButton(false);
  }
  stopWorker();
  clearTimeout(timer);
  if (!(status.kind === 'blocked' && blockingIssue())) setStatus({ kind: 'pending' });
  timer = setTimeout(startRun, delay);
}

function setStatus(next) {
  status = next;
  renderStatus();
}

function startRun() {
  clearTimeout(timer);
  stopWorker();
  refreshIssues(true);
  const issue = blockingIssue();
  if (issue) {
    setStatus({ kind: 'blocked', text: issue.text });
    return;
  }
  const problem = M.toSolverInput(state);
  const id = ++runSeq;
  run = { id, worker: null, slow: false, progress: { fraction: 0, message: 'Starting' } };
  run.slowTimer = setTimeout(() => {
    if (run?.id !== id) return;
    run.slow = true;
    renderStatus();
  }, SLOW_RUN_MS);
  setStatus({ kind: 'pending' });
  const done = (result) => {
    if (run?.id !== id) return;
    stopWorker();
    const previous = shown?.result.message;
    shown = { result, problem, desc: describeResult(result, problem) };
    status = { kind: 'idle' };
    renderResults();
    renderStatus();
    if (result.message !== previous) announce(`${STATUS_LABEL[result.status]}. ${result.message}`);
  };
  const failed = (message) => {
    if (run?.id !== id) return;
    stopWorker();
    setStatus({ kind: 'failed', text: message });
  };
  try {
    const worker = new Worker(new URL('./solver-worker.js', import.meta.url), { type: 'module' });
    run.worker = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') updateProgress(data);
      else if (data.type === 'done') done(data.result);
      else failed(data.message);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      solveInline(problem, done, failed);
    };
    worker.postMessage({ problem, options: { seed: 1 } });
  } catch {
    solveInline(problem, done, failed);
  }
}

async function solveInline(problem, done, failed) {
  try {
    const { solve } = await import('./solver.js');
    setTimeout(() => done(solve(problem, { seed: 1 })), 0);
  } catch (error) {
    failed(String(error?.message ?? error));
  }
}

function stopWorker() {
  if (!run) return;
  clearTimeout(run.slowTimer);
  run.worker?.terminate();
  run = null;
}

function cancelRun() {
  stopWorker();
  setStatus({ kind: 'stopped' });
  announce('Calculation stopped');
  focusId('status-action');
}

function updateProgress({ fraction, message }) {
  if (!run) return;
  run.progress = { fraction, message };
  const bar = els.status.querySelector('.progress');
  if (!bar) return;
  const pct = Math.round(fraction * 100);
  bar.setAttribute('aria-valuenow', String(pct));
  bar.firstChild.style.width = `${pct}%`;
  els.status.querySelector('.run-phase').textContent = message;
}

const STATUS_VIEW = {
  idle: () => ({ tone: 'idle', kids: [] }),
  pending: () => {
    const kids = [h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { class: 'run-text', text: 'Calculating…' })];
    if (run?.slow) {
      const pct = Math.round(run.progress.fraction * 100);
      kids.push(
        h('span', { class: 'run-phase', text: run.progress.message }),
        h('button', { type: 'button', class: 'btn btn-small', data: { action: 'cancel' }, text: 'Cancel' }),
        h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
          h('div', { class: 'progress-bar', style: `width:${pct}%` })));
    }
    return { tone: 'busy', kids };
  },
  blocked: (stale) => ({
    tone: stale ? 'warn' : 'quiet',
    kids: [stale ? icon('alert') : null, h('span', { class: 'run-text', text: stale ? `Out of date. ${status.text}` : status.text })],
  }),
  stopped: (stale) => ({
    tone: 'warn',
    kids: [h('span', { class: 'run-text', text: stale ? 'Stopped. This result is out of date.' : 'Stopped before a layout was found.' }),
      h('button', { type: 'button', class: 'btn btn-small', id: 'status-action', data: { action: 'recalculate' }, text: stale ? 'Calculate again' : 'Calculate' })],
  }),
  failed: () => ({
    tone: 'bad',
    kids: [icon('alert'), h('span', { class: 'run-text', text: `Something went wrong. ${status.text}` }),
      h('button', { type: 'button', class: 'btn btn-small', id: 'status-action', data: { action: 'recalculate' }, text: 'Try again' })],
  }),
};

function renderStatus() {
  const { tone, kids } = STATUS_VIEW[status.kind](Boolean(shown));
  els.status.className = `run-status tone-${tone}`;
  els.status.replaceChildren(...kids.filter(Boolean));
  const stale = status.kind !== 'idle';
  els.body.querySelector('.result')?.classList.toggle('is-stale', stale);
  els.actions.hidden = !shown;
  for (const b of els.actions.querySelectorAll('[data-action="export"], [data-action="copy-image"]')) b.disabled = stale;
  if (stale) els.exportMenu.open = false;
  renderPeek();
}

function renderPeek() {
  let tone = 'idle';
  let text = '';
  if (status.kind === 'pending') [tone, text] = ['busy', 'Calculating…'];
  else if (status.kind === 'blocked') [tone, text] = ['warn', status.text];
  else if (status.kind === 'stopped') [tone, text] = ['warn', 'Stopped'];
  else if (status.kind === 'failed') [tone, text] = ['bad', 'Something went wrong'];
  else if (shown) [tone, text] = [{ ok: 'ok', partial: 'warn', infeasible: 'bad' }[shown.result.status], shown.result.message];
  els.peek.className = `peek tone-${tone}`;
  els.peek.replaceChildren(
    tone === 'busy' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : icon(tone === 'ok' ? 'check' : 'alert'),
    h('span', { class: 'peek-text', text }),
    h('span', { class: 'peek-go' }, 'Result', icon('down')));
}

function renderResults() {
  if (!shown) {
    els.body.replaceChildren(h('div', { class: 'empty' },
      h('svg:svg', { class: 'empty-art', viewBox: '0 0 120 64', 'aria-hidden': 'true' },
        h('svg:rect', { x: 2, y: 2, width: 116, height: 60, rx: 3 }),
        h('svg:path', { d: 'M46 2v60M2 30h44M46 40h72M84 2v38' })),
      h('p', { class: 'empty-title', text: 'Your layout appears here' }),
      h('p', { text: 'It updates by itself once the boards and pieces are filled in.' })));
    return;
  }
  els.body.replaceChildren(resultView(shown, status.kind !== 'idle'));
}

const narrow = matchMedia('(max-width: 640px)');

function resultView({ result, problem, desc }, stale) {
  const tone = { ok: 'ok', partial: 'warn', infeasible: 'bad' }[result.status];
  return h('div', { class: `result${stale ? ' is-stale' : ''}` },
    h('div', { class: `verdict tone-${tone}` },
      icon(result.status === 'ok' ? 'check' : 'alert'),
      h('p', null, h('span', { class: 'sr-only', text: `${STATUS_LABEL[result.status]}: ` }), result.message),
      result.stoppedEarly ? h('p', { class: 'verdict-note', text: 'The search hit its time limit, so a better layout may exist.' }) : null),
    h('dl', { class: 'stats' }, desc.stats.map(([label, value]) => h('div', { class: 'stat' }, h('dt', { text: label }), h('dd', { text: value })))),
    h('div', { class: `sheets${desc.groups.length === 1 ? ' single' : ''}` },
      desc.groups.map((g, n) => sheetFigure(g, n, desc, result.status !== 'ok'))),
    partTable(desc, problem));
}

function sheetFigure(group, n, desc, partial) {
  const d = sheetDrawing(group.sheet, desc.parts, desc.units, { upright: narrow.matches });
  return h('figure', { class: 'sheet' },
    h('figcaption', null,
      h('span', { class: 'sheet-title', text: group.title }),
      h('span', { class: 'sheet-meta', text: group.meta }),
      group.count > 1 ? h('span', { class: 'tag', text: `Same layout × ${group.count}` }) : null,
      partial ? h('span', { class: 'tag tag-warn', text: 'Incomplete: not every piece fits' }) : null),
    h('div', { class: 'sheet-canvas', style: `aspect-ratio:${(d.view.w / d.view.h).toFixed(4)}` }, sheetSvg(d, n, desc.units)),
    h('ul', { class: 'legend', 'aria-label': 'Pieces on this board' },
      group.legend.map(({ part, count }) => h('li', null,
        codeChip(part.color, part.code),
        h('span', { text: `${part.name} ${fmt(part.width, desc.units)} × ${fmt(part.height, desc.units)}` }),
        h('span', { class: 'legend-count', text: `× ${count}` })))),
    d.turned ? h('p', { class: 'sheet-note', text: 'Shown upright to fit your screen. Pieces keep their real sizes.' }) : null,
    group.sheet.cuts?.length ? cutList(group.sheet.cuts, desc.units, d.turned) : null);
}

function sheetSvg(d, n, units) {
  const v = d.view;
  const hatch = `hatch-${n}`;
  const tile = d.big / 70;
  const svg = h('svg:svg', {
    class: 'sheet-svg',
    viewBox: `${v.x} ${v.y} ${v.w} ${v.h}`,
    preserveAspectRatio: 'xMidYMin meet',
    role: 'img',
    'aria-label': `Board layout, ${fmt(d.W, units)} by ${fmt(d.H, units)}, ${d.pieces.length} pieces. Hatched areas are offcuts.`,
  },
  h('svg:defs', null,
    h('svg:pattern', { id: hatch, patternUnits: 'userSpaceOnUse', width: tile, height: tile, patternTransform: 'rotate(45)' },
      h('svg:rect', { width: tile, height: tile, class: 'hatch-bg' }),
      h('svg:line', { x1: 0, y1: 0, x2: 0, y2: tile, class: 'hatch-line', 'stroke-width': d.big / 260 }))),
  h('svg:rect', { x: 0, y: 0, width: d.W, height: d.H, fill: `url(#${hatch})`, class: 'sheet-board', 'stroke-width': d.stroke * 1.5 }));
  for (const p of d.pieces) {
    const l = p.label;
    svg.append(h('svg:g', { class: 'piece-shape' },
      h('svg:title', { text: `${p.part.name}: ${fmt(p.part.width, units)} × ${fmt(p.part.height, units)}${p.rotated ? ', rotated' : ''}` }),
      h('svg:rect', { x: p.x, y: p.y, width: p.w, height: p.h, fill: p.part.color, class: 'piece-rect', 'stroke-width': d.stroke }),
      l ? h('svg:text', { 'font-size': l.size.toFixed(1), 'text-anchor': 'middle', fill: p.ink, class: 'piece-label', transform: l.turned ? `rotate(-90 ${l.cx} ${l.cy})` : null },
        l.lines.map((line) => h('svg:tspan', { x: l.cx, y: l.cy + line.dy, class: line.bold ? 'piece-name-label' : null, text: line.text }))) : null));
  }
  if (d.cuts.length) {
    svg.append(h('svg:g', { class: 'cut-lines' },
      d.cuts.map((c) => h('svg:line', { x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, class: 'cut-line', 'stroke-width': d.stroke * 3, data: { order: c.order } }))));
  }
  svg.append(h('svg:g', { class: 'dims', 'font-size': d.dims.size },
    d.dims.lines.map(([x1, y1, x2, y2]) => h('svg:line', { x1, y1, x2, y2, 'stroke-width': d.stroke })),
    d.dims.texts.map((t) => h('svg:text', { x: t.x, y: t.y, 'text-anchor': 'middle', transform: t.turned ? `rotate(-90 ${t.x} ${t.y})` : null, text: t.text }))));
  return svg;
}

function cutList(cuts, units, turned) {
  return h('details', { class: 'cuts' },
    h('summary', { text: `Cut sequence (${cuts.length} cuts)` }),
    h('ol', { class: 'cut-list' }, cuts.map((c) => h('li', { tabindex: 0, data: { order: c.order }, text: describeCut(c, units, turned) }))));
}

function partTable(desc, problem) {
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'part-table' },
      h('caption', { class: 'sr-only', text: 'Pieces placed' }),
      h('thead', null, h('tr', null,
        h('th', { scope: 'col', text: 'Piece' }),
        h('th', { scope: 'col', class: 'num col-size', text: `Size (${M.UNITS[desc.units].label})` }),
        h('th', { scope: 'col', class: 'num', text: WANTED_LABEL[goalKey(problem.goal)] }),
        h('th', { scope: 'col', class: 'num', text: 'Placed' }),
        h('th', { scope: 'col', text: 'Difference' }))),
      h('tbody', null, desc.rows.map((r) => h('tr', { class: r.short ? 'is-short' : null },
        h('th', { scope: 'row' }, h('span', { class: 'piece-cell' }, codeChip(r.part.color, r.part.code), h('span', { text: r.part.name }))),
        h('td', { class: 'num col-size', text: `${fmt(r.part.width, desc.units)} × ${fmt(r.part.height, desc.units)}` }),
        h('td', { class: 'num', text: String(r.wanted) }),
        h('td', { class: 'num strong', text: String(r.placed) }),
        h('td', { class: 'note', text: r.note }))))));
}

function highlightCut(event) {
  const li = event.target.closest?.('.cut-list li');
  const figure = event.target.closest?.('.sheet');
  if (!figure) return;
  for (const line of figure.querySelectorAll('.cut-line.is-active')) line.classList.remove('is-active');
  for (const item of figure.querySelectorAll('.cut-list li.is-active')) item.classList.remove('is-active');
  if (!li) return;
  li.classList.add('is-active');
  figure.querySelector(`.cut-line[data-order="${li.dataset.order}"]`)?.classList.add('is-active');
}

function say(message) {
  els.actionStatus.textContent = message;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => {
    els.actionStatus.textContent = '';
  }, 4000);
}

async function copyLink() {
  const hash = M.encodeShare(state);
  const url = `${location.origin}${location.pathname}#${hash}`;
  try {
    await navigator.clipboard.writeText(url);
    say('Link copied');
  } catch {
    history.replaceState(null, '', `#${hash}`);
    say('Copy the link from the address bar');
  }
}

async function copyImage() {
  if (!shown || status.kind !== 'idle') return;
  const { result, problem } = shown;
  const png = import('./export.js').then((ex) => ex.toPng(result, problem));
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    say('Image copied');
  } catch {
    await exportResult('png');
    say('Copying images is not supported here, so the image was saved instead');
  }
}

const EXPORT_TYPE = { csv: 'text/csv;charset=utf-8', pdf: 'application/pdf' };

async function exportResult(format) {
  if (!shown || status.kind !== 'idle') return;
  const { result, problem } = shown;
  try {
    const ex = await import('./export.js');
    const blob = format === 'png'
      ? await ex.toPng(result, problem)
      : new Blob([format === 'pdf' ? ex.toPdf(result, problem) : ex.toCsv(result, problem)], { type: EXPORT_TYPE[format] });
    const name = ex.exportName(result, problem, format);
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    say(`Saved ${name}`);
  } catch (error) {
    say(`Export failed. ${error?.message ?? ''}`.trim());
  }
}

function closeMenuOutside(event) {
  if (els.exportMenu.open && !els.exportMenu.contains(event.target)) els.exportMenu.open = false;
}

function bindEvents() {
  document.addEventListener('click', closeMenuOutside);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && els.exportMenu.open) {
      els.exportMenu.open = false;
      els.exportMenu.querySelector('summary').focus();
    }
  });
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    startRun();
  });
  document.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => {
    const shared = takeSharedState();
    if (!shared) return;
    state = shared;
    renderInputs();
    changed(DELAY.now);
  });
  els.peek.addEventListener('click', (event) => {
    event.preventDefault();
    els.results.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    els.results.focus({ preventScroll: true });
  });
  els.body.addEventListener('pointerover', highlightCut);
  els.body.addEventListener('focusin', highlightCut);
  els.body.addEventListener('toggle', (event) => {
    if (event.target.matches('details.cuts')) event.target.closest('.sheet').classList.toggle('show-cuts', event.target.open);
  }, true);
  narrow.addEventListener('change', () => { if (shown) renderResults(); });
}

renderInputs();
renderResults();
bindEvents();
startRun();
