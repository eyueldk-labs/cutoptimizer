import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../src/lib/solver.js';

const EPS = 1e-6;

function reference(goal, settings = {}) {
  return {
    boards: [{ id: 'sheet', label: 'Sheet', width: 2440, height: 1220, quantity: 1 }],
    parts: [
      { id: 'S', label: 'Small', width: 100, height: 150, quantity: 15, rotate: true, color: '#7fb3d5' },
      { id: 'M', label: 'Medium', width: 200, height: 300, quantity: 12, rotate: true, color: '#f5b97f' },
      { id: 'L', label: 'Large', width: 400, height: 400, quantity: 12, rotate: true, color: '#9ed6a5' },
    ],
    settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine', ...settings },
    goal,
  };
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

function assertValidLayout(problem, result) {
  const kerf = problem.settings.kerf ?? 0;
  const trim = problem.settings.edgeTrim ?? 0;
  const parts = new Map(problem.parts.map((p) => [p.id, p]));
  const used = new Map();
  const tally = {};
  for (const sheet of result.sheets) {
    const board = problem.boards.find((b) => b.id === sheet.boardId);
    assert.ok(board, `sheet uses a known board ${sheet.boardId}`);
    used.set(board.id, (used.get(board.id) ?? 0) + 1);
    for (const p of sheet.placements) {
      const part = parts.get(p.partId);
      tally[p.partId] = (tally[p.partId] ?? 0) + 1;
      const asIs = Math.abs(p.w - part.width) < EPS && Math.abs(p.h - part.height) < EPS;
      const turned = Math.abs(p.w - part.height) < EPS && Math.abs(p.h - part.width) < EPS;
      assert.ok(asIs || turned, `${p.partId} keeps its size`);
      if (part.rotate === false) assert.ok(asIs && !p.rotated, `${p.partId} is never rotated when rotation is off`);
      assert.ok(p.x >= trim - EPS && p.y >= trim - EPS, `${p.partId} starts inside the trimmed board`);
      assert.ok(p.x + p.w <= board.width - trim + EPS && p.y + p.h <= board.height - trim + EPS, `${p.partId} ends inside the trimmed board`);
    }
    const ps = sheet.placements;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i];
        const b = ps[j];
        const apart = a.x + a.w + kerf <= b.x + EPS || b.x + b.w + kerf <= a.x + EPS
          || a.y + a.h + kerf <= b.y + EPS || b.y + b.h + kerf <= a.y + EPS;
        assert.ok(apart, `pieces ${i} and ${j} are at least one kerf apart`);
      }
    }
    if (sheet.cuts) {
      for (const c of sheet.cuts) {
        const horizontal = c.y1 === c.y2;
        for (const p of ps) {
          const crosses = horizontal
            ? c.y1 > p.y + EPS && c.y1 < p.y + p.h - EPS && c.x1 < p.x + p.w - EPS && c.x2 > p.x + EPS
            : c.x1 > p.x + EPS && c.x1 < p.x + p.w - EPS && c.y1 < p.y + p.h - EPS && c.y2 > p.y + EPS;
          assert.ok(!crosses, `cut ${c.order} does not pass through a piece`);
        }
      }
    }
  }
  for (const [id, n] of used) {
    const q = problem.boards.find((b) => b.id === id).quantity;
    if (q != null) assert.ok(n <= q, `board ${id} used ${n} times, only ${q} available`);
  }
  for (const part of problem.parts) assert.equal(result.counts[part.id] ?? 0, tally[part.id] ?? 0, `counts match placements for ${part.id}`);
}

test('reference case, cut my list: all 39 pieces on one board', () => {
  const problem = reference({ kind: 'list' });
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.equal(result.sheets.length, 1);
  assert.deepEqual(result.counts, { S: 15, M: 12, L: 12 });
  assert.deepEqual(result.unplaced, {});
  assertValidLayout(problem, result);
});

test('reference case, at least these then fill: minimums met and at least 40 pieces', () => {
  const problem = reference({ kind: 'maximize', rule: 'minimum', fillers: ['S', 'M', 'L'] });
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.ok(result.counts.S >= 15 && result.counts.M >= 12 && result.counts.L >= 12, JSON.stringify(result.counts));
  assert.ok(total(result.counts) >= 40, `placed ${total(result.counts)}`);
  assert.equal(result.sheets.length, 1);
  assertValidLayout(problem, result);
});

test('reference case, keep a ratio: the mix fits at least once', () => {
  const problem = reference({ kind: 'maximize', rule: 'ratio' });
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.ok(result.sets >= 1);
  assert.ok(result.counts.S >= 15 * result.sets && result.counts.M >= 12 * result.sets && result.counts.L >= 12 * result.sets);
  assertValidLayout(problem, result);
});

test('fillers limit which pieces are added beyond the minimums', () => {
  const problem = reference({ kind: 'maximize', rule: 'minimum', fillers: ['M'] });
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.equal(result.counts.S, 15);
  assert.equal(result.counts.L, 12);
  assert.ok(result.counts.M >= 12);
  assertValidLayout(problem, result);
});

test('kerf takes material between pieces', () => {
  const make = (kerf) => ({
    boards: [{ id: 'strip', width: 1000, height: 100, quantity: null }],
    parts: [{ id: 'sq', label: 'Square', width: 100, height: 100, quantity: 20, rotate: true }],
    settings: { units: 'mm', kerf, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'list' },
  });
  const noKerf = solve(make(0));
  assert.equal(noKerf.sheets.length, 2);
  const withKerf = make(3);
  const result = solve(withKerf);
  assert.equal(result.sheets.length, 3, '9 + 9 + 2 pieces once each cut takes 3 mm');
  assert.equal(result.status, 'ok');
  assertValidLayout(withKerf, result);
});

test('edge trim shrinks the usable board', () => {
  const make = (edgeTrim) => ({
    boards: [{ id: 'b', width: 1000, height: 400, quantity: null }],
    parts: [{ id: 'p', label: 'Panel', width: 250, height: 200, quantity: 8, rotate: true }],
    settings: { units: 'mm', kerf: 0, edgeTrim, cutStyle: 'guillotine' },
    goal: { kind: 'list' },
  });
  assert.equal(solve(make(0)).sheets.length, 1, 'a 4 × 2 grid fills 1000 × 400 exactly');
  const trimmed = make(1);
  const result = solve(trimmed);
  assert.equal(result.sheets.length, 2, 'a 998 × 398 board holds one row of 4');
  assertValidLayout(trimmed, result);
});

test('rotation off keeps every piece in its given orientation', () => {
  const make = (rotate) => ({
    boards: [{ id: 'b', width: 1200, height: 400, quantity: 1 }],
    parts: [{ id: 'p', label: 'Door', width: 400, height: 300, quantity: 0, rotate }],
    settings: { units: 'mm', kerf: 0, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'maximize', rule: 'minimum', fillers: ['p'] },
  });
  const locked = make(false);
  const lockedResult = solve(locked);
  assert.equal(lockedResult.counts.p, 3);
  assertValidLayout(locked, lockedResult);
  const free = solve(make(true));
  assert.equal(free.counts.p, 4, 'turning the pieces fits one more');
});

test('a piece bigger than every board is reported as infeasible', () => {
  const problem = {
    boards: [{ id: 'b', width: 1000, height: 500, quantity: 1 }],
    parts: [
      { id: 'big', label: 'Tabletop', width: 1200, height: 600, quantity: 2, rotate: true },
      { id: 'ok', label: 'Shelf', width: 300, height: 200, quantity: 3, rotate: true },
    ],
    settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'list' },
  };
  const result = solve(problem);
  assert.equal(result.status, 'infeasible');
  assert.equal(result.unplaced.big, 2);
  assert.equal(result.counts.ok, 3);
  assert.match(result.message, /Tabletop/);
  assertValidLayout(problem, result);
});

test('minimums that do not fit give a partial result with the best layout', () => {
  const problem = reference({ kind: 'maximize', rule: 'minimum', fillers: [] });
  problem.parts[2].quantity = 30;
  const result = solve(problem);
  assert.equal(result.status, 'partial');
  assert.ok(result.unplaced.L > 0);
  assert.ok(total(result.counts) > 0);
  assertValidLayout(problem, result);
});

test('multiple board types: big board first, smallest board that fits for the leftovers', () => {
  const problem = {
    boards: [
      { id: 'full', width: 2440, height: 1220, quantity: null },
      { id: 'half', width: 1220, height: 1220, quantity: null },
    ],
    parts: [{ id: 'p', label: 'Panel', width: 600, height: 600, quantity: 12, rotate: true }],
    settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'list' },
  };
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.sheets.map((s) => s.boardId), ['full', 'half']);
  assertValidLayout(problem, result);
});

test('limited stock reports what did not fit', () => {
  const problem = {
    boards: [
      { id: 'full', width: 2440, height: 1220, quantity: 1 },
      { id: 'half', width: 1220, height: 1220, quantity: 1 },
    ],
    parts: [{ id: 'p', label: 'Panel', width: 600, height: 600, quantity: 14, rotate: true }],
    settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' },
    goal: { kind: 'list' },
  };
  const result = solve(problem);
  assert.equal(result.status, 'partial');
  assert.equal(result.counts.p, 12);
  assert.equal(result.unplaced.p, 2);
  assertValidLayout(problem, result);
});

test('free (CNC) layouts are valid and carry no cut sequence', () => {
  const problem = reference({ kind: 'list' }, { cutStyle: 'free' });
  const result = solve(problem);
  assert.equal(result.status, 'ok');
  assert.equal(result.sheets[0].cuts, undefined);
  assertValidLayout(problem, result);
});

test('guillotine layouts come with an ordered edge-to-edge cut sequence', () => {
  const problem = reference({ kind: 'list' });
  const { sheets } = solve(problem);
  const { cuts } = sheets[0];
  assert.ok(cuts.length > 0);
  assert.deepEqual(cuts.map((c) => c.order), cuts.map((_, i) => i + 1));
  for (const c of cuts) assert.ok(c.x1 === c.x2 || c.y1 === c.y2, 'cuts are straight lines');
});

test('the same seed gives the same layout', () => {
  const problem = reference({ kind: 'maximize', rule: 'minimum', fillers: ['S', 'M', 'L'] });
  const a = solve(problem, { seed: 7 });
  const b = solve(problem, { seed: 7 });
  assert.deepEqual(a.sheets, b.sheets);
});
