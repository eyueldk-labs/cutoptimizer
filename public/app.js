import * as M from './model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'cutoptimizer:v1';
const UNIT_NAMES = { mm: 'mm', cm: 'cm', in: 'inches' };
const STATUS_LABEL = { ok: 'Fits', partial: 'Partly fits', infeasible: "Doesn't fit" };

const ICONS = {
  rotate: 'M20 11a8 8 0 0 0-14.3-4.9L4 8M4 3v5h5M4 13a8 8 0 0 0 14.3 4.9L20 16M20 21v-5h-5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  print: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 8v5M12 16.5v.5M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
};

const $ = (selector) => document.querySelector(selector);
const els = {
  form: $('#inputs'),
  boards: $('#boards'),
  pieces: $('#pieces'),
  fillers: $('#fillers'),
  kerf: $('#kerf-field'),
  trim: $('#trim-field'),
  summary: $('#settings-summary'),
  results: $('#results'),
  body: $('#results-body'),
  calculate: $('#calculate'),
  calcStale: $('#calc-stale'),
  calcError: $('#calc-error'),
  announcer: $('#announcer'),
  clear: document.querySelector('[data-action="clear"]'),
};

const start = loadInitialState();
let state = start.state;
let view = { phase: 'empty' };
let attempted = false;
let run = null;
let runSeq = 0;
let undoState = null;

function takeSharedState() {
  const shared = M.decodeShare(location.hash);
  if (shared) history.replaceState(null, '', location.pathname + location.search);
  return shared;
}

function loadInitialState() {
  const shared = takeSharedState();
  if (shared) return { state: shared, fromShare: true };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? M.sanitizeState(JSON.parse(raw)) : null;
    if (saved) return { state: saved, fromShare: false };
  } catch {
    // Storage can be blocked or hold old data. The example is a fine fallback.
  }
  return { state: M.exampleState(), fromShare: false };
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

function icon(name) {
  return h('svg:svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, h('svg:path', { d: ICONS[name] }));
}

const fmt = (v, units = state.settings.units) => M.formatNumber(v, units);
const unitLabel = (units = state.settings.units) => M.UNITS[units].label;
const isMinimum = (goal) => goal.kind === 'maximize' && goal.rule === 'minimum';
const goalValue = (goal) => (goal.kind === 'list' ? 'list' : goal.rule);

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

function renderAll() {
  keepFocus(() => {
    renderBoards();
    renderPieces();
    renderGoal();
    renderSettings();
  });
}

function numberField({ id, label, value, units, data, integer = false, hint, compact = false, placeholder, disabled }) {
  const unit = units ? M.UNITS[units].label : null;
  return h('div', { class: 'field' },
    h('label', { for: id, class: compact ? 'cell-label' : 'field-label' }, label, unit ? h('span', { class: 'sr-only', text: ` (${unit})` }) : null),
    h('div', { class: 'input-wrap' },
      h('input', {
        type: 'number',
        id,
        class: unit ? 'has-unit' : null,
        inputmode: integer ? 'numeric' : 'decimal',
        min: 0,
        step: integer ? 1 : 'any',
        value: value == null ? '' : String(value),
        placeholder,
        disabled,
        data,
        'aria-describedby': hint ? `${id}-hint` : null,
      }),
      unit ? h('span', { class: 'unit', 'aria-hidden': 'true', text: unit }) : null),
    hint ? h('p', { class: 'field-hint', id: `${id}-hint`, text: hint }) : null);
}

function renderBoards() {
  const list = state.goal.kind === 'list';
  els.boards.replaceChildren(...state.boards.map((b, i) => boardCard(b, i, list)));
}

function boardCard(b, i, list) {
  const id = `board-${b.id}`;
  const units = state.settings.units;
  const name = b.label || `board ${i + 1}`;
  const unlimited = list && b.quantity === null;
  return h('div', { class: 'board-card', data: { id: b.id } },
    h('div', { class: 'board-head' },
      h('label', { class: 'sr-only', for: `${id}-label`, text: 'Board name' }),
      h('input', { type: 'text', id: `${id}-label`, class: 'board-name', value: b.label, placeholder: `Board ${i + 1}`, maxlength: M.LIMITS.label, data: { scope: 'board', id: b.id, field: 'label' } }),
      state.boards.length > 1
        ? h('button', { type: 'button', class: 'icon-btn', title: 'Remove this board size', 'aria-label': `Remove ${name}`, data: { action: 'del-board', id: b.id } }, icon('trash'))
        : null),
    h('div', { class: 'board-body' },
      h('div', { class: 'board-fields' },
        numberField({ id: `${id}-w`, label: 'Width', value: b.width, units, data: { scope: 'board', id: b.id, field: 'width' } }),
        numberField({ id: `${id}-h`, label: 'Height', value: b.height, units, data: { scope: 'board', id: b.id, field: 'height' } }),
        h('div', { class: 'qty-group' },
          numberField({ id: `${id}-q`, label: 'How many', value: unlimited ? null : b.quantity, integer: true, placeholder: unlimited ? 'Any' : null, disabled: unlimited, data: { scope: 'board', id: b.id, field: 'quantity' } }),
          list
            ? h('label', { class: 'check' },
              h('input', { type: 'checkbox', id: `${id}-unlimited`, checked: unlimited, data: { scope: 'board', id: b.id, field: 'unlimited' } }),
              h('span', { text: 'As many as needed' }))
            : null)),
      h('div', { class: 'board-preview', 'aria-hidden': 'true' }, boardPreview(b))),
    h('div', { class: 'presets', role: 'group', 'aria-label': `Common sizes for ${name}` },
      h('span', { class: 'presets-label', text: 'Common sizes' }),
      M.PRESETS.map((p, n) => {
        const [w, hgt] = M.presetSize(p, units);
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(b.width === w && b.height === hgt), data: { action: 'preset', id: b.id, preset: n }, text: p.label });
      })),
    h('p', { class: 'field-error', id: `${id}-error` }));
}

function boardPreview(b) {
  const box = { w: 120, h: 76 };
  const ok = b.width > 0 && b.height > 0;
  const s = ok ? Math.min(box.w / b.width, box.h / b.height) : 1;
  const w = ok ? Math.max(6, b.width * s) : box.w * 0.8;
  const hgt = ok ? Math.max(6, b.height * s) : box.h * 0.5;
  const x = (box.w - w) / 2;
  const y = (box.h - hgt) / 2;
  return h('svg:svg', { viewBox: `0 0 ${box.w} ${box.h}`, class: 'mini-board' },
    h('svg:rect', { x, y, width: w, height: hgt, rx: 2, class: ok ? 'mini-sheet' : 'mini-sheet is-empty' }),
    ok ? h('svg:text', { x: box.w / 2, y: box.h / 2, class: 'mini-label', 'dominant-baseline': 'central', 'text-anchor': 'middle', text: `${fmt(b.width)} × ${fmt(b.height)}` }) : null);
}

function renderPieces() {
  const qtyLabel = M.quantityLabel(state.goal);
  const header = h('div', { class: 'piece-header', 'aria-hidden': 'true' },
    h('span', { class: 'ph-ident', text: 'Name' }),
    h('span', { text: 'Width' }),
    h('span', { text: 'Height' }),
    h('span', { class: 'ph-qty', text: qtyLabel }),
    h('span', { class: 'ph-rot', text: 'Rotate' }));
  const rows = state.parts.map((p, i) => pieceRow(p, i, qtyLabel));
  els.pieces.replaceChildren(header, ...rows);
  if (!rows.length) els.pieces.append(h('p', { class: 'empty-note', text: 'No pieces yet. Add the first one below.' }));
  refreshDerived();
}

function pieceName(p, i = state.parts.indexOf(p)) {
  return p.label || `Piece ${i + 1}`;
}

function pieceRow(p, i, qtyLabel) {
  const id = `part-${p.id}`;
  const units = state.settings.units;
  const name = pieceName(p, i);
  return h('div', { class: 'piece', data: { id: p.id } },
    h('div', { class: 'piece-ident' },
      h('label', { class: 'sr-only', for: `${id}-color`, text: `Colour for ${name}` }),
      h('input', { type: 'color', id: `${id}-color`, class: 'swatch', value: p.color, data: { scope: 'part', id: p.id, field: 'color' } }),
      h('label', { class: 'sr-only', for: `${id}-name`, text: `Name of piece ${i + 1}` }),
      h('input', { type: 'text', id: `${id}-name`, class: 'piece-name', value: p.label, placeholder: `Piece ${i + 1}`, maxlength: M.LIMITS.label, data: { scope: 'part', id: p.id, field: 'label' } })),
    h('div', { class: 'piece-w' }, numberField({ id: `${id}-w`, label: 'Width', value: p.width, units, compact: true, data: { scope: 'part', id: p.id, field: 'width' } })),
    h('div', { class: 'piece-h' }, numberField({ id: `${id}-h`, label: 'Height', value: p.height, units, compact: true, data: { scope: 'part', id: p.id, field: 'height' } })),
    h('div', { class: 'piece-q' }, numberField({ id: `${id}-q`, label: qtyLabel, value: p.quantity, integer: true, compact: true, data: { scope: 'part', id: p.id, field: 'quantity' } })),
    h('div', { class: 'piece-rot' },
      h('span', { class: 'cell-label', 'aria-hidden': 'true', text: 'Rotate' }),
      rotateButton(p, name)),
    h('div', { class: 'piece-actions' },
      h('button', { type: 'button', class: 'icon-btn', title: 'Duplicate', 'aria-label': `Duplicate ${name}`, data: { action: 'dup-piece', id: p.id } }, icon('copy')),
      h('button', { type: 'button', class: 'icon-btn', title: 'Delete', 'aria-label': `Delete ${name}`, data: { action: 'del-piece', id: p.id } }, icon('trash'))),
    h('p', { class: 'piece-error', id: `${id}-error` }));
}

function rotateButton(p, name) {
  const btn = h('button', { type: 'button', class: 'rot-btn', id: `part-${p.id}-rot`, data: { action: 'toggle-rotate', id: p.id } });
  setRotateButton(btn, p, name);
  return btn;
}

function setRotateButton(btn, p, name) {
  btn.setAttribute('aria-pressed', String(p.rotate));
  btn.setAttribute('aria-label', `Allow rotating ${name}`);
  btn.title = p.rotate ? 'Can rotate (MDF has no grain)' : 'Fixed: the width runs along the board width, for grain';
  btn.replaceChildren(icon(p.rotate ? 'rotate' : 'lock'));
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

function pieceIssue(p) {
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

function showIssue(container, prefix, issue, errorEl, fields) {
  for (const f of fields) {
    const input = container.querySelector(`#${prefix}-${f}`);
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
  container.classList.toggle('has-error', Boolean(issue));
}

function refreshDerived() {
  for (const b of state.boards) {
    const card = els.boards.querySelector(`.board-card[data-id="${b.id}"]`);
    if (!card) continue;
    const prefix = `board-${b.id}`;
    card.querySelector('.board-preview').replaceChildren(boardPreview(b));
    for (const chip of card.querySelectorAll('.chip')) {
      const [w, hgt] = M.presetSize(M.PRESETS[Number(chip.dataset.preset)], state.settings.units);
      chip.setAttribute('aria-pressed', String(b.width === w && b.height === hgt));
    }
    showIssue(card, prefix, boardIssue(b), card.querySelector('.field-error'), ['w', 'h', 'q']);
  }
  state.parts.forEach((p, i) => {
    const row = els.pieces.querySelector(`.piece[data-id="${p.id}"]`);
    if (!row) return;
    const prefix = `part-${p.id}`;
    setRotateButton(row.querySelector('.rot-btn'), p, pieceName(p, i));
    const blank = !(p.width > 0) && !(p.height > 0) && !attempted;
    showIssue(row, prefix, blank ? null : pieceIssue(p), row.querySelector('.piece-error'), ['w', 'h', 'q', 'rot']);
  });
  renderSettingsSummary();
}

const PIECES_HINT = {
  list: 'The parts you want to cut. Sizes are finished sizes.',
  ratio: 'Quantities are a ratio. 15 : 12 : 12 means each set has 15, 12 and 12 pieces.',
  minimum: 'Quantities are minimums. Extra pieces are added once these all fit.',
};

function renderPiecesHint() {
  const key = state.goal.kind === 'list' ? 'list' : state.goal.rule;
  const named = state.parts.filter((p) => p.quantity > 0).slice(0, 4).map((p) => `${p.quantity} ${pieceName(p)}`);
  const text = key === 'ratio' && named.length > 1
    ? `Quantities are a ratio. Each set is ${named.join(', ')}${state.parts.length > 4 ? ', and so on' : ''}.`
    : PIECES_HINT[key];
  document.getElementById('pieces-hint').textContent = text;
}

function renderGoal() {
  for (const input of els.form.querySelectorAll('input[name="goal"]')) input.checked = input.value === goalValue(state.goal);
  renderFillers();
}

function renderFillers() {
  const show = isMinimum(state.goal);
  els.fillers.hidden = !show;
  if (!show) return;
  const chosen = new Set(state.goal.fillers);
  els.fillers.replaceChildren(
    h('legend', { text: 'Fill the extra space with' }),
    h('p', { class: 'field-hint', text: 'Smaller pieces are tried first, so you get the most pieces.' }),
    h('div', { class: 'filler-list' },
      state.parts.map((p, i) => h('label', { class: 'check filler' },
        h('input', { type: 'checkbox', id: `filler-${p.id}`, checked: chosen.has(p.id), data: { scope: 'filler', id: p.id } }),
        h('span', { class: 'dot', style: `background:${p.color}` }),
        h('span', { text: pieceName(p, i) })))));
}

function renderSettings() {
  const s = state.settings;
  for (const input of els.form.querySelectorAll('input[data-scope="setting"][type="radio"]')) input.checked = s[input.dataset.field] === input.value;
  els.kerf.replaceChildren(numberField({ id: 'kerf', label: 'Blade kerf', value: s.kerf, units: s.units, hint: 'The width of the saw cut. Most blades take about 3 mm (1/8 in).', data: { scope: 'setting', field: 'kerf' } }));
  els.trim.replaceChildren(numberField({ id: 'edge-trim', label: 'Edge trim', value: s.edgeTrim, units: s.units, hint: 'Cut off each edge first, for chipped factory edges.', data: { scope: 'setting', field: 'edgeTrim' } }));
  renderSettingsSummary();
}

function renderSettingsSummary() {
  const s = state.settings;
  const bits = [UNIT_NAMES[s.units], `${fmt(s.kerf ?? 0)} ${unitLabel()} kerf`];
  if (s.edgeTrim > 0) bits.push(`${fmt(s.edgeTrim)} ${unitLabel()} trim`);
  bits.push(s.cutStyle === 'free' ? 'CNC' : 'Saw', s.effort === 'thorough' ? 'Thorough' : 'Fast');
  els.summary.textContent = bits.join(' · ');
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
  if (!scope || t.type === 'radio') return;
  if (scope === 'board') {
    const b = state.boards.find((x) => x.id === id);
    if (field === 'label') b.label = t.value;
    else if (field === 'unlimited') {
      b.quantity = t.checked ? null : 1;
      keepFocus(renderBoards);
    } else if (field === 'quantity') {
      const n = readWhole(t);
      b.quantity = n === null || Number.isNaN(n) ? 0 : n;
    } else {
      const n = readNumber(t);
      b[field] = n !== null && n > 0 ? n : null;
    }
  } else if (scope === 'part') {
    const p = state.parts.find((x) => x.id === id);
    if (field === 'label' || field === 'color') {
      p[field] = t.value;
      if (!els.fillers.contains(document.activeElement)) renderFillers();
    } else if (field === 'quantity') {
      p.quantity = readWhole(t);
    } else {
      const n = readNumber(t);
      p[field] = n !== null && n > 0 ? n : null;
    }
  } else if (scope === 'setting') {
    const n = readNumber(t);
    state.settings[field] = n !== null && n >= 0 ? n : 0;
  } else if (scope === 'filler') {
    const set = new Set(state.goal.fillers);
    if (t.checked) set.add(id);
    else set.delete(id);
    state.goal.fillers = state.parts.map((p) => p.id).filter((pid) => set.has(pid));
  }
  changed();
}

function onChange(event) {
  const t = event.target;
  if (t.name === 'goal') setGoal(t.value);
  else if (t.type === 'radio' && t.dataset.scope === 'setting') {
    const { field } = t.dataset;
    if (field === 'units') {
      state = M.convertUnits(state, t.value);
      keepFocus(() => {
        renderBoards();
        renderPieces();
        renderSettings();
      });
    } else {
      state.settings[field] = t.value;
      renderSettingsSummary();
    }
    changed();
  }
}

function setGoal(value) {
  const previous = state.goal;
  if (value === 'list') state.goal = { kind: 'list' };
  else if (value === 'ratio') state.goal = { kind: 'maximize', rule: 'ratio' };
  else state.goal = { kind: 'maximize', rule: 'minimum', fillers: isMinimum(previous) ? previous.fillers : state.parts.map((p) => p.id) };
  if (state.goal.kind === 'maximize') for (const b of state.boards) if (b.quantity === null) b.quantity = 1;
  keepFocus(() => {
    renderBoards();
    renderPieces();
    renderFillers();
    renderPiecesHint();
  });
  changed();
}

function changed() {
  save();
  renderPiecesHint();
  refreshDerived();
  els.calcError.textContent = '';
  if (undoState) {
    undoState = null;
    els.clear.textContent = 'Clear';
    els.clear.dataset.action = 'clear';
  }
  if (view.phase === 'done' && !view.stale) {
    view.stale = true;
    els.body.querySelector('.result')?.classList.add('is-stale');
    els.body.querySelector('.stale-note')?.removeAttribute('hidden');
    syncCalcButton();
  }
}

function syncCalcButton() {
  const stale = view.phase === 'done' && view.stale;
  els.calcStale.hidden = !stale || Boolean(run);
  els.calculate.textContent = run ? 'Calculating…' : stale ? 'Calculate again' : 'Calculate';
}

function focusId(id) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

function onClick(event) {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  const partIndex = state.parts.findIndex((p) => p.id === id);
  switch (action) {
    case 'add-board': {
      const [w, hgt] = M.presetSize(M.PRESETS[0], state.settings.units);
      const b = { id: M.newId('b', state.boards), label: '', width: w, height: hgt, quantity: 1 };
      state.boards.push(b);
      renderBoards();
      focusId(`board-${b.id}-w`);
      break;
    }
    case 'del-board': {
      const i = state.boards.findIndex((b) => b.id === id);
      state.boards.splice(i, 1);
      renderBoards();
      focusId(`board-${state.boards[Math.max(0, i - 1)].id}-label`);
      break;
    }
    case 'preset': {
      const b = state.boards.find((x) => x.id === id);
      [b.width, b.height] = M.presetSize(M.PRESETS[Number(btn.dataset.preset)], state.settings.units);
      for (const [field, value] of [['w', b.width], ['h', b.height]]) document.getElementById(`board-${b.id}-${field}`).value = String(value);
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
    case 'dup-piece': {
      const src = state.parts[partIndex];
      const copy = { ...src, id: M.newId('p', state.parts), label: src.label ? `${src.label} copy`.slice(0, M.LIMITS.label) : '', color: M.nextColor(state.parts) };
      state.parts.splice(partIndex + 1, 0, copy);
      if (isMinimum(state.goal) && state.goal.fillers.includes(src.id)) state.goal.fillers.push(copy.id);
      renderPieces();
      renderFillers();
      focusId(`part-${copy.id}-name`);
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
      renderAll();
      setResultsEmpty();
      announce('Example loaded');
      break;
    case 'clear':
      undoState = structuredClone(state);
      state = M.clearedState(state);
      renderAll();
      setResultsEmpty();
      save();
      els.clear.textContent = 'Undo clear';
      els.clear.dataset.action = 'undo-clear';
      announce('Cleared. Press Undo clear to bring everything back.');
      focusId(`part-${state.parts[0].id}-name`);
      return;
    case 'undo-clear':
      state = undoState;
      renderAll();
      announce('Restored');
      break;
    case 'cancel':
      cancelRun();
      return;
    case 'recalculate':
      calculate();
      return;
    case 'print':
      window.print();
      return;
    case 'copy-link':
      copyLink(btn);
      return;
    default:
      return;
  }
  changed();
}

function bindEvents() {
  els.form.addEventListener('input', onInput);
  els.form.addEventListener('change', onChange);
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    calculate();
  });
  document.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => {
    const shared = takeSharedState();
    if (!shared) return;
    state = shared;
    renderAll();
    save();
    calculate();
  });
  els.body.addEventListener('pointerover', highlightCut);
  els.body.addEventListener('focusin', highlightCut);
  els.body.addEventListener('toggle', (event) => {
    if (event.target.matches('details.cuts')) event.target.closest('.sheet').classList.toggle('show-cuts', event.target.open);
  }, true);
  let reopen = [];
  window.addEventListener('beforeprint', () => {
    reopen = [...els.body.querySelectorAll('details.cuts:not([open])')];
    for (const d of reopen) d.open = true;
  });
  window.addEventListener('afterprint', () => {
    for (const d of reopen) d.open = false;
  });
}

function blockingIssue() {
  if (!state.boards.length) return { el: document.querySelector('[data-action="add-board"]'), text: 'Add a board first.' };
  for (const b of state.boards) {
    const issue = boardIssue(b);
    if (issue) return { el: document.getElementById(`board-${b.id}-${issue.field}`), text: issue.text };
  }
  if (!state.parts.length) return { el: document.querySelector('[data-action="add-piece"]'), text: 'Add at least one piece.' };
  for (const p of state.parts) {
    const issue = pieceIssue(p);
    if (issue?.blocking) return { el: document.getElementById(`part-${p.id}-${issue.field}`), text: `${pieceName(p)}: ${issue.text}` };
  }
  return null;
}

function calculate() {
  if (!attempted) {
    attempted = true;
    refreshDerived();
  }
  const issue = blockingIssue();
  if (issue) {
    els.calcError.textContent = issue.text;
    issue.el?.focus();
    return;
  }
  els.calcError.textContent = '';
  stopWorker();
  const problem = structuredClone(M.toProblem(state));
  const id = ++runSeq;
  run = { id, worker: null, timer: setTimeout(showRunning, 150) };
  syncCalcButton();
  const done = (result) => {
    if (run?.id !== id) return;
    stopWorker();
    view = { phase: 'done', result, problem, stale: false };
    syncCalcButton();
    renderResults();
    announce(`${STATUS_LABEL[result.status]}. ${result.message}`);
    revealResults();
  };
  const failed = (message) => {
    if (run?.id !== id) return;
    stopWorker();
    view = { phase: 'error', message };
    renderResults();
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
  clearTimeout(run.timer);
  run.worker?.terminate();
  run = null;
  syncCalcButton();
}

function cancelRun() {
  stopWorker();
  renderResults();
  announce('Calculation cancelled');
  els.calculate.focus();
}

function showRunning() {
  els.body.replaceChildren(h('div', { class: 'running' },
    h('p', { class: 'running-title', text: 'Working out the best layout…' }),
    h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 },
      h('div', { class: 'progress-bar' })),
    h('p', { class: 'running-phase', text: 'Starting' }),
    h('button', { type: 'button', class: 'btn', data: { action: 'cancel' }, text: 'Cancel' })));
}

function updateProgress({ fraction, message }) {
  const bar = els.body.querySelector('.progress');
  if (!bar) return;
  const pct = Math.round(fraction * 100);
  bar.setAttribute('aria-valuenow', String(pct));
  bar.firstChild.style.width = `${pct}%`;
  els.body.querySelector('.running-phase').textContent = message;
}

function setResultsEmpty() {
  stopWorker();
  view = { phase: 'empty' };
  renderResults();
}

function revealResults() {
  const rect = els.results.getBoundingClientRect();
  if (rect.top < 0 || rect.top > window.innerHeight * 0.3) {
    els.results.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  els.results.focus({ preventScroll: true });
}

function renderResults() {
  if (view.phase === 'error') {
    els.body.replaceChildren(h('div', { class: 'banner banner-bad', role: 'alert' },
      h('p', { class: 'banner-message' }, icon('alert'), h('span', { text: `Something went wrong. ${view.message}` }))));
    return;
  }
  if (view.phase !== 'done') {
    els.body.replaceChildren(h('div', { class: 'empty' },
      h('svg:svg', { class: 'empty-art', viewBox: '0 0 120 64', 'aria-hidden': 'true' },
        h('svg:rect', { x: 2, y: 2, width: 116, height: 60, rx: 3 }),
        h('svg:path', { d: 'M46 2v60M2 30h44M46 40h72M84 2v38' })),
      h('p', { class: 'empty-title', text: 'Your layout will appear here' }),
      h('p', { text: 'Pick a goal, check the boards and pieces, then press Calculate.' })));
    return;
  }
  els.body.replaceChildren(resultView(view.result, view.problem, view.stale));
}

function pieceCode(i) {
  return i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + Math.floor(i / 26) - 1)}${String.fromCharCode(65 + (i % 26))}`;
}

function swatch(part) {
  return h('span', { class: 'code-dot', style: `background:${part.color};color:${textColor(part.color)}`, 'aria-hidden': 'true', text: part.code });
}

function resultView(result, problem, stale) {
  const units = problem.settings.units;
  const parts = new Map(problem.parts.map((p, i) => [p.id, { ...p, name: p.label || `Piece ${i + 1}`, code: pieceCode(i) }]));
  const boards = new Map(problem.boards.map((b, i) => [b.id, { ...b, name: b.label || `Board ${i + 1}` }]));
  return h('div', { class: `result${stale ? ' is-stale' : ''}` },
    h('div', { class: 'stale-note', hidden: !stale },
      h('p', { text: 'You changed the inputs since this result.' }),
      h('button', { type: 'button', class: 'btn btn-small', data: { action: 'recalculate' }, text: 'Calculate again' })),
    banner(result, parts),
    summary(result, problem),
    partTable(result, problem, parts, units),
    h('div', { class: 'result-actions' },
      h('button', { type: 'button', class: 'btn', data: { action: 'print' } }, icon('print'), h('span', { text: 'Print' })),
      h('button', { type: 'button', class: 'btn', data: { action: 'copy-link' } }, icon('link'), h('span', { text: 'Copy share link' })),
      h('span', { class: 'copy-status', role: 'status' })),
    sheetList(result, parts, boards, units));
}

function banner(result, parts) {
  const tone = { ok: 'ok', partial: 'warn', infeasible: 'bad' }[result.status];
  return h('div', { class: `banner banner-${tone}` },
    h('p', { class: 'banner-message' }, icon(result.status === 'ok' ? 'check' : 'alert'), h('span', { class: 'sr-only', text: `${STATUS_LABEL[result.status]}: ` }), h('span', { text: result.message })),
    result.stoppedEarly ? h('p', { class: 'banner-note', text: 'The search hit its time limit. Try Thorough in More settings for a better layout.' }) : null);
}

function summary(result, problem) {
  const placed = Object.values(result.counts).reduce((a, b) => a + b, 0);
  const finite = problem.boards.every((b) => b.quantity !== null);
  const available = problem.boards.reduce((a, b) => a + (b.quantity ?? 0), 0);
  const area = M.UNITS[problem.settings.units].area;
  const chips = [
    ['Boards used', finite ? `${result.sheets.length} of ${available}` : String(result.sheets.length)],
    ['Pieces', String(placed)],
    ['Material used', `${(result.efficiency * 100).toFixed(1)}%`, `${(result.wasteArea * area.perUnit2).toFixed(2)} ${area.label} offcuts`],
  ];
  if (result.sets !== undefined) chips.splice(1, 0, ['Complete sets', String(result.sets)]);
  return h('dl', { class: 'chips', style: `--n:${chips.length}` }, chips.map(([label, value, sub]) => h('div', { class: 'stat' }, h('dt', { text: label }), h('dd', null, h('span', { text: value }), sub ? h('span', { class: 'stat-sub', text: sub }) : null))));
}

function partTable(result, problem, parts, units) {
  const goal = problem.goal;
  const wantedLabel = goal.kind === 'list' ? 'Wanted' : goal.rule === 'ratio' ? 'Per set' : 'At least';
  const sets = result.sets ?? 1;
  const rows = problem.parts.filter((p) => p.width > 0 && p.height > 0).map((p) => {
    const part = parts.get(p.id);
    const placed = result.counts[p.id] ?? 0;
    const target = goal.kind === 'maximize' && goal.rule === 'ratio' ? p.quantity * (result.status === 'ok' ? sets : 1) : p.quantity;
    const diff = placed - target;
    let note = '';
    if (diff < 0) note = `${-diff} short`;
    else if (diff > 0) note = `${diff} extra`;
    else if (placed > 0) note = goal.kind === 'list' ? 'All cut' : 'Exactly';
    return h('tr', { class: diff < 0 ? 'is-short' : null },
      h('th', { scope: 'row' }, swatch(part), h('span', { text: part.name })),
      h('td', { class: 'num col-size', text: `${fmt(p.width, units)} × ${fmt(p.height, units)}` }),
      h('td', { class: 'num', text: String(p.quantity) }),
      h('td', { class: 'num strong', text: String(placed) }),
      h('td', { class: 'note', text: note }));
  });
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'part-table' },
      h('caption', { class: 'sr-only', text: 'Pieces placed' }),
      h('thead', null, h('tr', null,
        h('th', { scope: 'col', text: 'Piece' }),
        h('th', { scope: 'col', class: 'num col-size', text: `Size (${M.UNITS[units].label})` }),
        h('th', { scope: 'col', class: 'num', text: wantedLabel }),
        h('th', { scope: 'col', class: 'num', text: 'Placed' }),
        h('th', { scope: 'col', text: 'Difference' }))),
      h('tbody', null, rows)));
}

function sheetList(result, parts, boards, units) {
  const groups = [];
  result.sheets.forEach((sheet, index) => {
    const sig = `${sheet.boardId}|${sheet.placements.map((p) => `${p.partId},${p.x},${p.y},${p.w},${p.h}`).join(';')}`;
    const last = groups[groups.length - 1];
    if (last && last.sig === sig) last.count++;
    else groups.push({ sig, sheet, index, count: 1 });
  });
  return h('div', { class: 'sheets' }, groups.map((g, n) => sheetFigure(g, n, parts, boards, units, result.status !== 'ok')));
}

function sheetFigure(group, n, parts, boards, units, partial) {
  const { sheet, index, count } = group;
  const board = boards.get(sheet.boardId);
  const used = sheet.placements.reduce((a, p) => a + p.w * p.h, 0) / (sheet.width * sheet.height);
  const title = count > 1 ? `Boards ${index + 1}–${index + count}` : `Board ${index + 1}`;
  return h('figure', { class: 'sheet' },
    h('figcaption', null,
      h('span', { class: 'sheet-title', text: title }),
      count > 1 ? h('span', { class: 'badge', text: `Same layout × ${count}` }) : null,
      partial ? h('span', { class: 'sheet-tag', text: 'Incomplete: not every piece fits' }) : null,
      h('span', { class: 'sheet-meta', text: `${board?.name ?? 'Board'} · ${fmt(sheet.width, units)} × ${fmt(sheet.height, units)} ${M.UNITS[units].label} · ${sheet.placements.length} pieces · ${(used * 100).toFixed(1)}% used` })),
    sheetSvg(sheet, parts, units, n),
    sheetLegend(sheet, parts, units),
    narrow.matches && sheet.width > sheet.height ? h('p', { class: 'sheet-note', text: 'Shown upright to fit your screen. Pieces keep their real sizes.' }) : null,
    sheet.cuts?.length ? cutList(sheet.cuts, units, narrow.matches && sheet.width > sheet.height) : null);
}

function sheetLegend(sheet, parts, units) {
  const counts = new Map();
  for (const p of sheet.placements) counts.set(p.partId, (counts.get(p.partId) ?? 0) + 1);
  return h('ul', { class: 'legend', 'aria-label': 'Pieces on this board' },
    [...counts].map(([id, n]) => {
      const part = parts.get(id);
      return h('li', null, swatch(part), h('span', { text: `${part.name} ${fmt(part.width, units)} × ${fmt(part.height, units)}` }), h('span', { class: 'legend-count', text: `× ${n}` }));
    }));
}

function textColor(hex) {
  const v = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? '#151515' : '#ffffff';
}

function labelFont(lines, boxW, boxH, base) {
  const longest = Math.max(...lines.map((l) => l.length));
  return Math.min(base, (boxH * 0.9) / (lines.length * 1.2), (boxW * 0.9) / (0.6 * longest));
}

function pieceLabel(p, part, units, base) {
  const dims = `${fmt(part.width, units)} × ${fmt(part.height, units)}`;
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  const min = base * 0.72;
  for (const [lines, turned] of [[[part.name, dims], false], [[dims], false], [[part.name, dims], true], [[dims], true], [[part.code], false]]) {
    const size = turned ? labelFont(lines, p.h, p.w, base) : labelFont(lines, p.w, p.h, base);
    if (size < min) continue;
    const text = h('svg:text', {
      x: cx,
      y: cy,
      'font-size': size.toFixed(1),
      'text-anchor': 'middle',
      fill: textColor(part.color),
      class: 'piece-label',
      transform: turned ? `rotate(-90 ${cx} ${cy})` : null,
    });
    lines.forEach((line, i) => {
      text.append(h('svg:tspan', { x: cx, dy: i === 0 ? `${(-(lines.length - 1) * 0.6 + 0.35).toFixed(2)}em` : '1.2em', class: i === 0 && lines.length > 1 ? 'piece-name-label' : null, text: line }));
    });
    return text;
  }
  return null;
}

const narrow = matchMedia('(max-width: 640px)');

function upright(sheet) {
  if (!narrow.matches || sheet.width <= sheet.height) return sheet;
  return {
    ...sheet,
    width: sheet.height,
    height: sheet.width,
    placements: sheet.placements.map((p) => ({ ...p, x: p.y, y: p.x, w: p.h, h: p.w })),
    cuts: sheet.cuts?.map((c) => ({ ...c, x1: c.y1, y1: c.x1, x2: c.y2, y2: c.x2 })),
    turned: true,
  };
}

function sheetSvg(source, parts, units, n) {
  const sheet = upright(source);
  const W = sheet.width;
  const H = sheet.height;
  const big = Math.max(W, H);
  const pad = big * 0.06;
  const base = big / 44;
  const hatch = `hatch-${n}`;
  const stroke = big / 900;
  const svg = h('svg:svg', {
    class: 'sheet-svg',
    viewBox: `${-pad} ${-pad} ${W + pad * 1.3} ${H + pad * 1.3}`,
    role: 'img',
    'aria-label': `Board layout, ${fmt(W, units)} by ${fmt(H, units)}, ${sheet.placements.length} pieces. Hatched areas are offcuts.`,
  },
  h('svg:defs', null,
    h('svg:pattern', { id: hatch, patternUnits: 'userSpaceOnUse', width: big / 70, height: big / 70, patternTransform: 'rotate(45)' },
      h('svg:rect', { width: big / 70, height: big / 70, class: 'hatch-bg' }),
      h('svg:line', { x1: 0, y1: 0, x2: 0, y2: big / 70, class: 'hatch-line', 'stroke-width': big / 260 }))),
  h('svg:rect', { x: 0, y: 0, width: W, height: H, fill: `url(#${hatch})`, class: 'sheet-board', 'stroke-width': stroke * 1.5 }));
  for (const p of sheet.placements) {
    const part = parts.get(p.partId);
    svg.append(h('svg:g', { class: 'piece-shape' },
      h('svg:title', { text: `${part.name}: ${fmt(p.w, units)} × ${fmt(p.h, units)}${p.rotated ? ', rotated' : ''}` }),
      h('svg:rect', { x: p.x, y: p.y, width: p.w, height: p.h, fill: part.color, class: 'piece-rect', 'stroke-width': stroke }),
      pieceLabel(p, part, units, base)));
  }
  if (sheet.cuts?.length) {
    svg.append(h('svg:g', { class: 'cut-lines' },
      sheet.cuts.map((c) => h('svg:line', { x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, class: 'cut-line', 'stroke-width': stroke * 3, data: { order: c.order } }))));
  }
  const dim = big / 44;
  svg.append(
    h('svg:g', { class: 'dims', 'font-size': dim },
      h('svg:line', { x1: 0, y1: -pad * 0.45, x2: W, y2: -pad * 0.45, 'stroke-width': stroke }),
      h('svg:line', { x1: 0, y1: -pad * 0.65, x2: 0, y2: -pad * 0.25, 'stroke-width': stroke }),
      h('svg:line', { x1: W, y1: -pad * 0.65, x2: W, y2: -pad * 0.25, 'stroke-width': stroke }),
      h('svg:text', { x: W / 2, y: -pad * 0.62, 'text-anchor': 'middle', text: fmt(W, units) }),
      h('svg:line', { x1: -pad * 0.45, y1: 0, x2: -pad * 0.45, y2: H, 'stroke-width': stroke }),
      h('svg:line', { x1: -pad * 0.65, y1: 0, x2: -pad * 0.25, y2: 0, 'stroke-width': stroke }),
      h('svg:line', { x1: -pad * 0.65, y1: H, x2: -pad * 0.25, y2: H, 'stroke-width': stroke }),
      h('svg:text', { x: -pad * 0.62, y: H / 2, 'text-anchor': 'middle', transform: `rotate(-90 ${-pad * 0.62} ${H / 2})`, text: fmt(H, units) })));
  return svg;
}

function describeCut(c, units, turned) {
  const [pw, ph] = turned ? [c.panel.h, c.panel.w] : [c.panel.w, c.panel.h];
  const panel = `${fmt(pw, units)} × ${fmt(ph, units)}`;
  const offset = `${fmt(c.offset, units)} ${M.UNITS[units].label}`;
  return (c.direction === 'horizontal') !== turned
    ? `${offset} from the top edge, straight across the ${panel} panel.`
    : `${offset} from the left edge, straight across the ${panel} panel.`;
}

function cutList(cuts, units, turned) {
  return h('details', { class: 'cuts' },
    h('summary', { text: `Cut sequence (${cuts.length} cuts)` }),
    h('ol', { class: 'cut-list' }, cuts.map((c) => h('li', { tabindex: 0, data: { order: c.order }, text: describeCut(c, units, turned) }))));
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

async function copyLink(btn) {
  const hash = M.encodeShare(state);
  const url = `${location.origin}${location.pathname}#${hash}`;
  const status = btn.parentElement.querySelector('.copy-status');
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = 'Link copied';
  } catch {
    history.replaceState(null, '', `#${hash}`);
    status.textContent = 'Copy the link from the address bar';
  }
}

renderAll();
renderPiecesHint();
renderResults();
bindEvents();
narrow.addEventListener('change', () => { if (view.phase === 'done') renderResults(); });
if (start.fromShare) calculate();
