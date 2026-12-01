import { UNITS, formatNumber } from './model.js';

export function pieceCode(i) {
  return i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + Math.floor(i / 26) - 1)}${String.fromCharCode(65 + (i % 26))}`;
}

export function textColor(hex) {
  const v = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? '#151515' : '#ffffff';
}

// Everything a renderer needs to show a finished result, keyed the same way for the page and every export.
export function describeResult(result, problem) {
  const units = problem.settings.units;
  const parts = new Map(problem.parts.map((p, i) => [p.id, { ...p, name: p.label || `Piece ${i + 1}`, code: pieceCode(i) }]));
  const groups = [];
  result.sheets.forEach((sheet, index) => {
    const sig = `${sheet.boardId}|${sheet.placements.map((p) => `${p.partId},${p.x},${p.y},${p.w},${p.h}`).join(';')}`;
    const last = groups[groups.length - 1];
    if (last && last.sig === sig) last.count++;
    else groups.push({ sig, sheet, index, count: 1 });
  });
  for (const g of groups) {
    const { sheet } = g;
    g.title = g.count > 1 ? `Boards ${g.index + 1}–${g.index + g.count}` : `Board ${g.index + 1}`;
    g.used = sheet.placements.reduce((a, p) => a + p.w * p.h, 0) / (sheet.width * sheet.height);
    g.meta = `${formatNumber(sheet.width, units)} × ${formatNumber(sheet.height, units)} ${UNITS[units].label} · ${sheet.placements.length} pieces · ${(g.used * 100).toFixed(1)}% used`;
    const counts = new Map();
    for (const p of sheet.placements) counts.set(p.partId, (counts.get(p.partId) ?? 0) + 1);
    g.legend = [...counts].map(([id, n]) => ({ part: parts.get(id), count: n }));
  }
  return { units, parts, groups, rows: partRows(result, problem, parts), stats: stats(result, problem) };
}

export const WANTED_LABEL = { list: 'Wanted', ratio: 'In the mix', minimum: 'At least' };
export const GOAL_NAME = { list: 'Cut my list', ratio: 'Fill my boards, keep a ratio', minimum: 'Fill my boards, at least these' };

export function boardsLine(problem) {
  const units = problem.settings.units;
  const u = UNITS[units].label;
  return problem.boards.filter((b) => b.width > 0 && b.height > 0).map((b) => `${formatNumber(b.width, units)} × ${formatNumber(b.height, units)} ${u} (${b.quantity === null ? 'any number' : `${b.quantity} available`})`).join(', ');
}

// One row per placed piece, so a spreadsheet sorts, filters and pivots it without a second table in the way.
export function placementTable(result, problem) {
  const { units, parts } = describeResult(result, problem);
  const u = UNITS[units].label;
  const fmt = (v) => formatNumber(v, units);
  const rows = [['Board', `Board width (${u})`, `Board height (${u})`, 'Piece', 'Name', `Width (${u})`, `Height (${u})`, 'Rotated', `X from left (${u})`, `Y from top (${u})`]];
  result.sheets.forEach((sheet, i) => {
    for (const p of sheet.placements) {
      const part = parts.get(p.partId);
      rows.push([String(i + 1), fmt(sheet.width), fmt(sheet.height), part.code, part.name, fmt(part.width), fmt(part.height), p.rotated ? 'yes' : 'no', fmt(p.x), fmt(p.y)]);
    }
  });
  return rows;
}

export function goalKey(goal) {
  return goal.kind === 'list' ? 'list' : goal.rule;
}

function partRows(result, problem, parts) {
  const goal = problem.goal;
  const sets = result.sets ?? 1;
  return problem.parts.filter((p) => p.width > 0 && p.height > 0).map((p) => {
    const part = parts.get(p.id);
    const placed = result.counts[p.id] ?? 0;
    const target = goalKey(goal) === 'ratio' ? p.quantity * (result.status === 'ok' ? sets : 1) : p.quantity;
    const diff = placed - target;
    let note = '';
    if (diff < 0) note = `${-diff} short`;
    else if (diff > 0) note = `${diff} extra`;
    else if (placed > 0) note = goal.kind === 'list' ? 'All cut' : 'Exactly';
    return { part, wanted: p.quantity, placed, short: diff < 0, note };
  });
}

function stats(result, problem) {
  const placed = Object.values(result.counts).reduce((a, b) => a + b, 0);
  const finite = problem.boards.every((b) => b.quantity !== null);
  const available = problem.boards.reduce((a, b) => a + (b.quantity ?? 0), 0);
  const area = UNITS[problem.settings.units].area;
  const list = [['Boards used', finite ? `${result.sheets.length} of ${available}` : String(result.sheets.length)]];
  if (result.sets !== undefined) list.push(['Times the mix fits', String(result.sets)]);
  list.push(['Pieces', String(placed)], ['Material used', `${(result.efficiency * 100).toFixed(1)}%`], ['Offcuts', `${(result.wasteArea * area.perUnit2).toFixed(2)} ${area.label}`]);
  return list;
}

function labelFont(lines, boxW, boxH, base) {
  const longest = Math.max(...lines.map((l) => l.length));
  return Math.min(base, (boxH * 0.9) / (lines.length * 1.2), (boxW * 0.9) / (0.6 * longest));
}

function pieceLabel(p, part, units, base) {
  const dims = `${formatNumber(part.width, units)} × ${formatNumber(part.height, units)}`;
  const min = base * 0.72;
  for (const [lines, turned] of [[[part.name, dims], false], [[dims], false], [[part.name, dims], true], [[dims], true], [[part.code], false]]) {
    const size = turned ? labelFont(lines, p.h, p.w, base) : labelFont(lines, p.w, p.h, base);
    if (size < min) continue;
    return {
      cx: p.x + p.w / 2,
      cy: p.y + p.h / 2,
      size,
      turned,
      lines: lines.map((text, i) => ({ text, dy: (-(lines.length - 1) * 0.6 + 0.35 + 1.2 * i) * size, bold: i === 0 && lines.length > 1 })),
    };
  }
  return null;
}

function turn(sheet) {
  return {
    ...sheet,
    width: sheet.height,
    height: sheet.width,
    placements: sheet.placements.map((p) => ({ ...p, x: p.y, y: p.x, w: p.h, h: p.w })),
    cuts: sheet.cuts?.map((c) => ({ ...c, x1: c.y1, y1: c.x1, x2: c.y2, y2: c.x2 })),
  };
}

// Board geometry in board units with y pointing down. `upright` turns landscape boards to portrait for narrow screens.
export function sheetDrawing(source, parts, units, { upright = false } = {}) {
  const turned = upright && source.width > source.height;
  const sheet = turned ? turn(source) : source;
  const W = sheet.width;
  const H = sheet.height;
  const big = Math.max(W, H);
  const pad = big * 0.06;
  const base = big / 44;
  const fmt = (v) => formatNumber(v, units);
  return {
    W,
    H,
    big,
    turned,
    stroke: big / 900,
    view: { x: -pad, y: -pad, w: W + pad * 1.3, h: H + pad * 1.3 },
    pieces: sheet.placements.map((p) => {
      const part = parts.get(p.partId);
      return { ...p, part, ink: textColor(part.color), label: pieceLabel(p, part, units, base) };
    }),
    cuts: sheet.cuts ?? [],
    dims: {
      size: big / 44,
      lines: [
        [0, -pad * 0.45, W, -pad * 0.45], [0, -pad * 0.65, 0, -pad * 0.25], [W, -pad * 0.65, W, -pad * 0.25],
        [-pad * 0.45, 0, -pad * 0.45, H], [-pad * 0.65, 0, -pad * 0.25, 0], [-pad * 0.65, H, -pad * 0.25, H],
      ],
      texts: [
        { x: W / 2, y: -pad * 0.62, text: fmt(W), turned: false },
        { x: -pad * 0.62, y: H / 2, text: fmt(H), turned: true },
      ],
    },
  };
}

export function describeCut(c, units, turned) {
  const [pw, ph] = turned ? [c.panel.h, c.panel.w] : [c.panel.w, c.panel.h];
  const panel = `${formatNumber(pw, units)} × ${formatNumber(ph, units)}`;
  const offset = `${formatNumber(c.offset, units)} ${UNITS[units].label}`;
  return (c.direction === 'horizontal') !== turned
    ? `${offset} from the top edge, straight across the ${panel} panel.`
    : `${offset} from the left edge, straight across the ${panel} panel.`;
}
