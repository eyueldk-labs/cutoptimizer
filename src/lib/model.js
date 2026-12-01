export const UNITS = {
  mm: { label: 'mm', perMm: 1, decimals: 1, area: { label: 'm²', perUnit2: 1e-6 } },
  cm: { label: 'cm', perMm: 0.1, decimals: 2, area: { label: 'm²', perUnit2: 1e-4 } },
  in: { label: 'in', perMm: 1 / 25.4, decimals: 3, area: { label: 'ft²', perUnit2: 1 / 144 } },
};

export const PALETTE = ['#7fb3d5', '#f5b97f', '#9ed6a5', '#e59aa6', '#b8a6e0', '#f2d47a', '#8ed1c9', '#d3b28f', '#a9c4eb', '#e6a57e', '#c5d88a', '#d9a3cf'];

export const PRESETS = [
  { label: '2440 × 1220', mm: [2440, 1220] },
  { label: '2500 × 1250', mm: [2500, 1250] },
  { label: '2800 × 2070', mm: [2800, 2070] },
  { label: '3050 × 1525', mm: [3050, 1525] },
  { label: '4 × 8 ft', mm: [2438, 1219], in: [96, 48] },
  { label: '5 × 10 ft', mm: [3048, 1524], in: [120, 60] },
];

export const LIMITS = { boards: 12, parts: 100, quantity: 99999, boardQuantity: 9999, size: 1e6, label: 40 };

export function exampleState() {
  return {
    boards: [{ id: 'b1', width: 2440, height: 1220, quantity: 1 }],
    parts: [
      { id: 'p1', label: 'Small', width: 100, height: 150, quantity: 15, rotate: true, color: PALETTE[0] },
      { id: 'p2', label: 'Medium', width: 200, height: 300, quantity: 12, rotate: true, color: PALETTE[1] },
      { id: 'p3', label: 'Large', width: 400, height: 400, quantity: 12, rotate: true, color: PALETTE[2] },
    ],
    settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'maximize', rule: 'minimum', fillers: ['p1', 'p2', 'p3'] },
  };
}

export function clearedState(previous) {
  const units = previous?.settings?.units ?? 'mm';
  const [w, h] = presetSize(PRESETS[0], units);
  return {
    boards: [{ id: 'b1', width: w, height: h, quantity: null }],
    parts: [blankPart([])],
    settings: previous?.settings ? { ...previous.settings } : exampleState().settings,
    goal: { kind: 'list' },
  };
}

export function blankPart(parts) {
  return { id: newId('p', parts), label: '', width: null, height: null, quantity: 1, rotate: true, color: nextColor(parts) };
}

export function newId(prefix, items) {
  const taken = new Set(items.map((i) => i.id));
  let n = items.length + 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function nextColor(parts) {
  const used = new Set(parts.map((p) => p.color));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[parts.length % PALETTE.length];
}

export function presetIndex(board, units) {
  return PRESETS.findIndex((p) => {
    const [w, h] = presetSize(p, units);
    return (board.width === w && board.height === h) || (board.width === h && board.height === w);
  });
}

export function presetSize(preset, units) {
  if (preset[units]) return preset[units];
  return preset.mm.map((v) => round(v * UNITS[units].perMm, UNITS[units].decimals));
}

export function round(v, decimals) {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

export function formatNumber(v, units) {
  if (v == null || !Number.isFinite(v)) return '';
  return String(round(v, UNITS[units]?.decimals ?? 2));
}

export function convertUnits(state, to) {
  const from = state.settings.units;
  if (from === to || !UNITS[to]) return state;
  const factor = UNITS[to].perMm / UNITS[from].perMm;
  const d = UNITS[to].decimals;
  const conv = (v) => (v == null ? v : round(v * factor, d));
  return {
    ...state,
    boards: state.boards.map((b) => ({ ...b, width: conv(b.width), height: conv(b.height) })),
    parts: state.parts.map((p) => ({ ...p, width: conv(p.width), height: conv(p.height) })),
    settings: { ...state.settings, units: to, kerf: conv(state.settings.kerf), edgeTrim: conv(state.settings.edgeTrim) },
  };
}

export function quantityLabel(goal) {
  if (goal.kind !== 'maximize') return 'Quantity';
  return goal.rule === 'ratio' ? 'Ratio' : 'At least';
}

export function toProblem(state) {
  const { boards, parts, settings, goal } = state;
  return { boards, parts, settings, goal };
}

// The page always asks the solver for its thorough search; the progress bar and Cancel cover long runs.
export function toSolverInput(state) {
  const problem = structuredClone(toProblem(state));
  problem.settings.effort = 'thorough';
  return problem;
}

const ID = /^[A-Za-z0-9_-]{1,24}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

function text(v) {
  return typeof v === 'string' ? v.slice(0, LIMITS.label) : '';
}

function size(v) {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) && n > 0 && n <= LIMITS.size ? n : null;
}

function whole(v, min, max) {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function measure(v, max) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : 0;
}

function uniqueIds(items, prefix) {
  const seen = new Set();
  for (const item of items) {
    if (!ID.test(item.id) || seen.has(item.id)) item.id = newId(prefix, items);
    seen.add(item.id);
  }
  return items;
}

// State arrives from localStorage or a shared link, so every field is checked here and nowhere else.
export function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const units = UNITS[settings.units] ? settings.units : 'mm';
  const boards = uniqueIds((Array.isArray(raw.boards) ? raw.boards : []).slice(0, LIMITS.boards).filter((b) => b && typeof b === 'object').map((b) => ({
    id: String(b.id ?? ''),
    width: size(b.width),
    height: size(b.height),
    quantity: b.quantity === null ? null : whole(b.quantity, 1, LIMITS.boardQuantity) ?? 1,
  })), 'b');
  const parts = uniqueIds((Array.isArray(raw.parts) ? raw.parts : []).slice(0, LIMITS.parts).filter((p) => p && typeof p === 'object').map((p, i) => ({
    id: String(p.id ?? ''),
    label: text(p.label),
    width: size(p.width),
    height: size(p.height),
    quantity: whole(p.quantity, 0, LIMITS.quantity) ?? 0,
    rotate: p.rotate !== false,
    color: COLOR.test(p.color) ? p.color.toLowerCase() : PALETTE[i % PALETTE.length],
  })), 'p');
  if (!boards.length) return null;
  const partIds = new Set(parts.map((p) => p.id));
  const g = raw.goal && typeof raw.goal === 'object' ? raw.goal : {};
  let goal = { kind: 'list' };
  if (g.kind === 'maximize' && g.rule === 'ratio') goal = { kind: 'maximize', rule: 'ratio' };
  else if (g.kind === 'maximize') {
    const fillers = Array.isArray(g.fillers) ? g.fillers.filter((id) => partIds.has(id)) : [...partIds];
    goal = { kind: 'maximize', rule: 'minimum', fillers: [...new Set(fillers)] };
  }
  if (goal.kind === 'maximize') for (const b of boards) if (b.quantity === null) b.quantity = 1;
  return {
    boards,
    parts,
    settings: {
      units,
      kerf: measure(settings.kerf, 100),
      edgeTrim: measure(settings.edgeTrim, 1000),
      cutStyle: settings.cutStyle === 'free' ? 'free' : 'guillotine',
    },
    goal,
  };
}

export function encodeShare(state) {
  const bytes = new TextEncoder().encode(JSON.stringify(toProblem(state)));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `s=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

export function decodeShare(hash) {
  const m = /(?:^#?|&)s=([A-Za-z0-9_-]+)/.exec(hash ?? '');
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    return sanitizeState(JSON.parse(json));
  } catch {
    return null;
  }
}
