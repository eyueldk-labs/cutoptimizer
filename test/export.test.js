import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../src/lib/solver.js';
import { exampleState, toSolverInput } from '../src/lib/model.js';
import { exportName, resultSvg, toCsv, toPdf } from '../src/lib/export.js';

function job(edit = () => {}) {
  const state = exampleState();
  state.goal = { kind: 'list' };
  edit(state);
  const problem = toSolverInput(state);
  return { problem, result: solve(problem, { seed: 1 }) };
}

const placed = (result) => result.sheets.reduce((a, s) => a + s.placements.length, 0);

test('the CSV has one row per placed piece, with units in the headers', () => {
  const { problem, result } = job();
  const csv = toCsv(result, problem);
  assert.ok(csv.startsWith('﻿Board,Board width (mm),Board height (mm),Piece,Name,Width (mm),Height (mm),Rotated,X from left (mm),Y from top (mm)\r\n'));
  const rows = csv.slice(1).trim().split('\r\n');
  assert.equal(rows.length - 1, placed(result));
  assert.match(rows[1], /^1,2440,1220,[ABC],(Small|Medium|Large),\d+,\d+,(yes|no),\d+(\.\d+)?,\d+(\.\d+)?$/);
});

test('CSV names are quoted when needed and never run as formulas', () => {
  const { problem, result } = job((s) => {
    s.parts[0].label = 'Shelf, "left"';
    s.parts[1].label = '=HYPERLINK("x")';
  });
  const csv = toCsv(result, problem);
  assert.ok(csv.includes(',"Shelf, ""left""",'));
  assert.ok(csv.includes(`,"'=HYPERLINK(""x"")",`));
  assert.ok(!/,=/.test(csv));
});

test('exports are named after the board size and the day', () => {
  const { problem, result } = job();
  assert.equal(exportName(result, problem, 'png', new Date(2026, 11, 1)), 'cut-optimizer-2440x1220-2026-12-01.png');
});

test('the PDF is a well-formed file whose cross-reference table points at every object', () => {
  const { problem, result } = job();
  const bytes = toPdf(result, problem);
  const text = String.fromCharCode(...bytes);
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.endsWith('%%EOF\n'));
  const start = Number(/startxref\n(\d+)\n/.exec(text)[1]);
  assert.ok(text.startsWith('xref\n', start));
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((at, i) => assert.ok(text.startsWith(`${i + 1} 0 obj\n`, at), `object ${i + 1} sits at its offset`));
  for (const name of ['Cut list', 'Small', 'Medium', 'Large', 'Cut sequence', 'All 39 pieces fit on 1 board.']) assert.ok(text.includes(`(${name})`), `the PDF says ${name}`);
});

test('the image shows each board with its title and escapes piece names', () => {
  const { problem, result } = job((s) => {
    s.parts[0].label = '<Small & co>';
  });
  const { svg, width, height } = resultSvg(result, problem);
  assert.ok(width > 0 && height > 0);
  assert.ok(svg.includes('Board 1'));
  assert.ok(svg.includes('&lt;Small &amp; co&gt;'));
  assert.ok(!svg.includes('<Small'));
});
