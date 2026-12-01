import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../src/lib/solver.js';
import { exampleState, toSolverInput } from '../src/lib/model.js';
import { toCsv } from '../src/lib/export.js';
import { cutListText, toHtmlTable, toTsv } from '../src/lib/copy.js';

function job(edit = () => {}) {
  const state = exampleState();
  state.goal = { kind: 'list' };
  edit(state);
  const problem = toSolverInput(state);
  return { problem, result: solve(problem, { seed: 1 }) };
}

const placed = (result) => result.sheets.reduce((a, s) => a + s.placements.length, 0);

test('the copied table has the CSV columns and one tab-separated row per placed piece', () => {
  const { problem, result } = job();
  const rows = toTsv(result, problem).trim().split('\n').map((r) => r.split('\t'));
  const csvHeader = toCsv(result, problem).slice(1).split('\r\n')[0].split(',');
  assert.deepEqual(rows[0], csvHeader);
  assert.equal(rows.length - 1, placed(result));
  assert.ok(rows.every((r) => r.length === csvHeader.length));
});

test('copied table cells never run as formulas and never break a row', () => {
  const { problem, result } = job((s) => {
    s.parts[0].label = '=HYPERLINK("x")';
    s.parts[1].label = 'Two\tcells';
  });
  const tsv = toTsv(result, problem);
  assert.match(tsv, /\t'=HYPERLINK\("x"\)\t/);
  assert.match(tsv, /\tTwo cells\t/);
  assert.ok(tsv.trim().split('\n').every((r) => r.split('\t').length === 10));
});

test('the HTML table holds the same rows, escaped', () => {
  const { problem, result } = job((s) => { s.parts[0].label = '<b>Shelf</b> & co'; });
  const html = toHtmlTable(result, problem);
  assert.match(html, /^<meta charset="utf-8"><table><thead><tr><th>Board<\/th>/);
  assert.equal((html.match(/<tr>/g) ?? []).length, placed(result) + 1);
  assert.ok(html.includes('&lt;b&gt;Shelf&lt;/b&gt; &amp; co'));
  assert.ok(!html.includes('<b>'));
});

test('the cut list text has the verdict, the pieces and a numbered saw sequence', () => {
  const { problem, result } = job();
  const text = cutListText(result, problem);
  assert.ok(text.startsWith(`${result.message}\n`));
  assert.match(text, /^A {2}Small, 100 × 150 mm: 15 \/ 15, all cut$/m);
  assert.match(text, /^Board 1: 2440 × 1220 mm/m);
  assert.match(text, /^Cut sequence:\n1\. \d+ mm from the (top|left) edge/m);
  assert.equal((text.match(/^\d+\. /gm) ?? []).length, result.sheets[0].cuts.length);
});

test('a CNC layout lists no cut sequence', () => {
  const { problem, result } = job((s) => { s.settings.cutStyle = 'free'; });
  assert.ok(!cutListText(result, problem).includes('Cut sequence'));
});
