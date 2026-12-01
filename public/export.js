import { UNITS, formatNumber } from './model.js';
import { WANTED_LABEL, describeCut, describeResult, goalKey, sheetDrawing, textColor } from './drawing.js';
import { createPdf, textWidth } from './pdf.js';

// Exports always use the light palette, whatever theme the page shows.
const INK = { text: '#1c1d1f', muted: '#5d6166', rule: '#e2e0db', edge: '#8f8a80', waste: '#f1eee8', hatch: '#d4cfc4', outline: '#55524d', bad: '#b42318' };
const FONT = 'Helvetica, Arial, sans-serif';
const GOAL_NAME = { list: 'Cut my list', ratio: 'Fill my boards, keep a ratio', minimum: 'Fill my boards, at least these' };

export function exportName(result, problem, ext, date = new Date()) {
  const units = problem.settings.units;
  const sizes = [...new Set(result.sheets.map((s) => `${formatNumber(s.width, units)}x${formatNumber(s.height, units)}`))];
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `cut-optimizer-${sizes.slice(0, 3).join('_') || 'layout'}-${day}.${ext}`;
}

function csvCell(value) {
  let s = String(value);
  // A leading =, +, - or @ would run as a formula when a spreadsheet opens the file.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One row per placed piece, so the file sorts, filters and pivots without a second table in the way.
export function toCsv(result, problem) {
  const { units, parts } = describeResult(result, problem);
  const u = UNITS[units].label;
  const fmt = (v) => formatNumber(v, units);
  const rows = [['Board', `Board width (${u})`, `Board height (${u})`, 'Piece', 'Name', `Width (${u})`, `Height (${u})`, 'Rotated', `X from left (${u})`, `Y from top (${u})`]];
  result.sheets.forEach((sheet, i) => {
    for (const p of sheet.placements) {
      const part = parts.get(p.partId);
      rows.push([i + 1, fmt(sheet.width), fmt(sheet.height), part.code, part.name, fmt(part.width), fmt(part.height), p.rotated ? 'yes' : 'no', fmt(p.x), fmt(p.y)]);
    }
  });
  return `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => Math.round(v * 100) / 100;

function boardSvg(d, n, x, y, width) {
  const v = d.view;
  const height = (v.h / v.w) * width;
  const tile = d.big / 70;
  const out = [`<svg x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" viewBox="${num(v.x)} ${num(v.y)} ${num(v.w)} ${num(v.h)}">`,
    `<defs><pattern id="hatch-${n}" patternUnits="userSpaceOnUse" width="${num(tile)}" height="${num(tile)}" patternTransform="rotate(45)"><rect width="${num(tile)}" height="${num(tile)}" fill="${INK.waste}"/><line x1="0" y1="0" x2="0" y2="${num(tile)}" stroke="${INK.hatch}" stroke-width="${num(d.big / 260)}"/></pattern></defs>`,
    `<rect x="0" y="0" width="${num(d.W)}" height="${num(d.H)}" fill="url(#hatch-${n})" stroke="${INK.edge}" stroke-width="${num(d.stroke * 1.5)}"/>`];
  for (const p of d.pieces) {
    out.push(`<rect x="${num(p.x)}" y="${num(p.y)}" width="${num(p.w)}" height="${num(p.h)}" fill="${p.part.color}" stroke="${INK.outline}" stroke-width="${num(d.stroke)}"/>`);
    const l = p.label;
    if (!l) continue;
    const turn = l.turned ? ` transform="rotate(-90 ${num(l.cx)} ${num(l.cy)})"` : '';
    out.push(`<text font-family="${FONT}" font-size="${num(l.size)}" text-anchor="middle" fill="${p.ink}"${turn}>${l.lines.map((line) => `<tspan x="${num(l.cx)}" y="${num(l.cy + line.dy)}"${line.bold ? ' font-weight="bold"' : ''}>${esc(line.text)}</tspan>`).join('')}</text>`);
  }
  out.push(`<g stroke="${INK.muted}" stroke-width="${num(d.stroke)}">${d.dims.lines.map(([x1, y1, x2, y2]) => `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}"/>`).join('')}</g>`);
  for (const t of d.dims.texts) {
    const turn = t.turned ? ` transform="rotate(-90 ${num(t.x)} ${num(t.y)})"` : '';
    out.push(`<text x="${num(t.x)}" y="${num(t.y)}" font-family="${FONT}" font-size="${num(d.dims.size)}" text-anchor="middle" fill="${INK.muted}"${turn}>${esc(t.text)}</text>`);
  }
  out.push('</svg>');
  return { svg: out.join(''), height };
}

function legendItems(legend, units) {
  return legend.map(({ part, count }) => ({ part, text: `${part.name}  ${formatNumber(part.width, units)} × ${formatNumber(part.height, units)}  × ${count}` }));
}

// Every board in one image, stacked: one download is easier to keep and share than a file per board.
export function resultSvg(result, problem, { width = 1100 } = {}) {
  const { units, parts, groups } = describeResult(result, problem);
  const margin = 40;
  const inner = width - margin * 2;
  const body = [];
  let y = margin;
  groups.forEach((g, n) => {
    const tag = g.count > 1 ? `  ·  same layout × ${g.count}` : '';
    body.push(`<text x="${margin}" y="${y + 20}" font-family="${FONT}" font-size="20" font-weight="bold" fill="${INK.text}">${esc(g.title)}<tspan font-weight="normal" font-size="15" fill="${INK.muted}">   ${esc(g.meta + tag)}</tspan></text>`);
    y += 34;
    const board = boardSvg(sheetDrawing(g.sheet, parts, units), n, margin, y, inner);
    body.push(board.svg);
    y += board.height + 12;
    let x = margin;
    for (const item of legendItems(g.legend, units)) {
      const w = 30 + textWidth(item.text, 15);
      if (x + w > width - margin && x > margin) {
        x = margin;
        y += 30;
      }
      body.push(`<rect x="${x}" y="${y}" width="22" height="22" rx="4" fill="${item.part.color}" stroke="${INK.outline}" stroke-width="0.6"/><text x="${x + 11}" y="${y + 16}" font-family="${FONT}" font-size="13" font-weight="bold" text-anchor="middle" fill="${textColor(item.part.color)}">${esc(item.part.code)}</text><text x="${x + 30}" y="${y + 16}" font-family="${FONT}" font-size="15" fill="${INK.text}" xml:space="preserve">${esc(item.text)}</text>`);
      x += w + 22;
    }
    y += 30 + (n < groups.length - 1 ? 34 : 8);
  });
  const height = Math.ceil(y + margin - 8);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#ffffff"/>${body.join('')}</svg>`;
  return { svg, width, height };
}

export async function toPng(result, problem) {
  const { svg, width, height } = resultSvg(result, problem);
  // Phones cap canvas area near 16.7 million pixels, so very tall stacks drop below 2x.
  const scale = Math.min(2, Math.sqrt(16e6 / (width * height)));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(width * scale);
    canvas.height = Math.floor(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be made.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function wrap(text, width, size, bold) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, bold) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function boardsLine(problem) {
  const units = problem.settings.units;
  const u = UNITS[units].label;
  return problem.boards.filter((b) => b.width > 0 && b.height > 0).map((b) => `${formatNumber(b.width, units)} × ${formatNumber(b.height, units)} ${u} (${b.quantity === null ? 'any number' : `${b.quantity} available`})`).join(', ');
}

export function toPdf(result, problem, { date = new Date() } = {}) {
  const info = describeResult(result, problem);
  const { units, parts, groups, rows, stats } = info;
  const u = UNITS[units].label;
  const fmt = (v) => formatNumber(v, units);
  const s = problem.settings;
  const pdf = createPdf({ title: 'Cut list' });
  const M = 40;
  const W = pdf.width - M * 2;
  const bottom = pdf.height - M;
  let y = 0;
  const page = () => {
    pdf.addPage();
    y = M;
  };
  const room = (h) => {
    if (y + h > bottom) page();
  };
  const para = (text, { size = 10, bold = false, color = INK.text, gap = 4 } = {}) => {
    for (const line of wrap(text, W, size, bold)) {
      room(size * 1.35);
      pdf.text(line, M, y + size, { size, bold, color });
      y += size * 1.35;
    }
    y += gap;
  };

  page();
  pdf.text('Cut list', M, y + 18, { size: 18, bold: true, color: INK.text });
  pdf.text(`Cut Optimizer · ${date.toISOString().slice(0, 10)}`, M + W, y + 18, { size: 9, color: INK.muted, align: 'right' });
  y += 30;
  const cutStyle = s.cutStyle === 'free' ? 'CNC, any layout' : 'Saw, straight cuts edge to edge';
  para(`Goal: ${GOAL_NAME[goalKey(problem.goal)]}. Boards: ${boardsLine(problem)}. Kerf ${fmt(s.kerf)} ${u}, edge trim ${fmt(s.edgeTrim)} ${u}. Cuts: ${cutStyle}.`, { size: 9, color: INK.muted, gap: 8 });
  para(result.message, { size: 12, bold: true, color: result.status === 'ok' ? INK.text : INK.bad });
  para(stats.map(([k, v]) => `${k} ${v}`).join('  ·  '), { size: 9.5, color: INK.muted, gap: 12 });

  const cols = [{ label: 'Piece', x: 0 }, { label: `Size (${u})`, x: 300, align: 'right' }, { label: WANTED_LABEL[goalKey(problem.goal)], x: 370, align: 'right' }, { label: 'Placed', x: 430, align: 'right' }, { label: 'Difference', x: 445 }];
  room(18 * (rows.length + 1));
  for (const c of cols) pdf.text(c.label, M + c.x, y + 9, { size: 8.5, bold: true, color: INK.muted, align: c.align });
  y += 14;
  pdf.line(M, y, M + W, y, { stroke: INK.rule });
  for (const r of rows) {
    room(18);
    chip(pdf, r.part, M, y + 3.5, 11);
    pdf.text(r.part.name, M + 17, y + 12, { size: 9.5, color: INK.text });
    pdf.text(`${fmt(r.part.width)} × ${fmt(r.part.height)}`, M + 300, y + 12, { size: 9.5, align: 'right', color: INK.text });
    pdf.text(String(r.wanted), M + 370, y + 12, { size: 9.5, align: 'right', color: INK.text });
    pdf.text(String(r.placed), M + 430, y + 12, { size: 9.5, bold: true, align: 'right', color: INK.text });
    pdf.text(r.note, M + 445, y + 12, { size: 9.5, bold: r.short, color: r.short ? INK.bad : INK.muted });
    y += 18;
    pdf.line(M, y, M + W, y, { stroke: INK.rule });
  }
  y += 14;

  for (const g of groups) {
    const d = sheetDrawing(g.sheet, parts, units);
    const scale = Math.min(W / d.view.w, (bottom - M - 60) / d.view.h);
    const dh = d.view.h * scale;
    room(26 + dh + 24);
    pdf.text(g.title, M, y + 12, { size: 12, bold: true, color: INK.text });
    pdf.text(`${g.meta}${g.count > 1 ? ` · same layout × ${g.count}` : ''}`, M + textWidth(g.title, 12, true) + 10, y + 12, { size: 9, color: INK.muted });
    y += 20;
    drawBoard(pdf, d, M, y, scale);
    y += dh + 6;
    let x = M;
    for (const item of legendItems(g.legend, units)) {
      const w = 16 + textWidth(item.text, 8.5);
      if (x + w > M + W && x > M) {
        x = M;
        y += 15;
      }
      room(15);
      chip(pdf, item.part, x, y, 11);
      pdf.text(item.text, x + 15, y + 8.5, { size: 8.5, color: INK.text });
      x += w + 14;
    }
    y += 22;
    if (g.sheet.cuts?.length) y = cutColumns(pdf, g.sheet.cuts.map((c, i) => `${i + 1}. ${describeCut(c, units, false)}`), M, y, W, bottom, page) + 12;
  }
  return pdf.toBytes();
}

function chip(pdf, part, x, top, size) {
  pdf.rect(x, top, size, size, { fill: part.color, stroke: INK.outline, lineWidth: 0.4 });
  pdf.text(part.code, x + size / 2, top + size * 0.74, { size: size * 0.62, bold: true, align: 'center', color: textColor(part.color) });
}

function drawBoard(pdf, d, ox, oy, s) {
  const X = (x) => ox + (x - d.view.x) * s;
  const Y = (y) => oy + (y - d.view.y) * s;
  pdf.rect(X(0), Y(0), d.W * s, d.H * s, { fill: INK.waste, stroke: INK.edge, lineWidth: 0.8 });
  for (const p of d.pieces) {
    pdf.rect(X(p.x), Y(p.y), p.w * s, p.h * s, { fill: p.part.color, stroke: INK.outline, lineWidth: 0.4 });
    const l = p.label;
    if (!l) continue;
    for (const line of l.lines) {
      const opts = { size: l.size * s, bold: line.bold, color: p.ink, align: 'center', turned: l.turned };
      if (l.turned) pdf.text(line.text, X(l.cx + line.dy), Y(l.cy), opts);
      else pdf.text(line.text, X(l.cx), Y(l.cy + line.dy), opts);
    }
  }
  for (const [x1, y1, x2, y2] of d.dims.lines) pdf.line(X(x1), Y(y1), X(x2), Y(y2), { stroke: INK.muted, lineWidth: 0.4 });
  for (const t of d.dims.texts) pdf.text(t.text, X(t.x), Y(t.y), { size: d.dims.size * s, color: INK.muted, align: 'center', turned: t.turned });
}

function cutColumns(pdf, items, left, top, width, bottom, newPage) {
  const gap = 18;
  const colW = (width - gap) / 2;
  const size = 8.5;
  const lh = size * 1.3;
  const blocks = items.map((text) => {
    const lines = wrap(text, colW, size, false);
    return { lines, h: lines.length * lh + 2 };
  });
  if (top + 40 > bottom) {
    newPage();
    top = 40;
  }
  pdf.text('Cut sequence', left, top + 10, { size: 10, bold: true, color: INK.text });
  let y = top + 18;
  let end = y;
  while (blocks.length) {
    const total = blocks.reduce((a, b) => a + b.h, 0);
    const colHeight = Math.min(bottom - y, total / 2 + lh);
    for (let col = 0; col < 2 && blocks.length; col++) {
      let cy = y;
      const limit = col === 0 ? y + colHeight : bottom;
      while (blocks.length && (cy === y || cy + blocks[0].h <= limit)) {
        const { lines, h } = blocks.shift();
        lines.forEach((line, i) => pdf.text(line, left + col * (colW + gap), cy + size + i * lh, { size, color: INK.text }));
        cy += h;
      }
      end = Math.max(end, cy);
    }
    if (blocks.length) {
      newPage();
      y = 40;
      end = y;
    }
  }
  return end;
}
