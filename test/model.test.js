import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearedState, convertUnits, decodeShare, encodeShare, exampleState, presetIndex, quantityLabel, sanitizeState, toSolverInput } from '../src/lib/model.js';

test('a share link restores the same boards, pieces, settings, and goal', () => {
  const state = exampleState();
  state.parts[0].label = 'Drawer front – left';
  assert.deepEqual(decodeShare(`#${encodeShare(state)}`), state);
});

test('a damaged or foreign hash loads nothing', () => {
  assert.equal(decodeShare('#s=!!!'), null);
  assert.equal(decodeShare('#other=1'), null);
  assert.equal(decodeShare(`#s=${btoa('{"boards":"nope"}')}`), null);
});

test('sanitizing rejects bad numbers and keeps labels as plain text', () => {
  const state = sanitizeState({
    boards: [{ id: 'b1', width: 2440, height: -5, quantity: 2.5 }],
    parts: [
      { id: 'p1', label: '<img src=x onerror=alert(1)>', width: '300', height: 1e9, quantity: -1, color: 'red' },
      { id: 'p1', label: 'Duplicate id', width: 10, height: 10, quantity: 3 },
    ],
    settings: { units: 'furlong', kerf: 'wide', cutStyle: 'laser' },
    goal: { kind: 'maximize', fillers: ['p1', 'ghost'] },
  });
  assert.equal(state.boards[0].height, null);
  assert.equal(state.boards[0].quantity, 1);
  assert.equal(state.parts[0].label, '<img src=x onerror=alert(1)>');
  assert.equal(state.parts[0].width, 300);
  assert.equal(state.parts[0].height, null);
  assert.equal(state.parts[0].quantity, 0);
  assert.match(state.parts[0].color, /^#[0-9a-f]{6}$/);
  assert.notEqual(state.parts[1].id, state.parts[0].id);
  assert.deepEqual(state.settings, { units: 'mm', kerf: 0, edgeTrim: 0, cutStyle: 'guillotine' });
  assert.deepEqual(state.goal, { kind: 'maximize', rule: 'minimum', fillers: ['p1'] });
});

test('old saved or shared states with a search effort still load, without it', () => {
  const old = { ...exampleState(), settings: { ...exampleState().settings, effort: 'thorough' } };
  assert.deepEqual(decodeShare(`#${encodeShare(old)}`), exampleState());
});

test('the solver is always asked for the thorough search', () => {
  const problem = toSolverInput(exampleState());
  assert.equal(problem.settings.effort, 'thorough');
  assert.equal(exampleState().settings.effort, undefined);
});

test('fill goals never keep an unlimited board', () => {
  const state = sanitizeState({ ...exampleState(), boards: [{ id: 'b1', width: 100, height: 100, quantity: null }] });
  assert.equal(state.boards[0].quantity, 1);
  const list = sanitizeState({ ...exampleState(), goal: { kind: 'list' }, boards: [{ id: 'b1', width: 100, height: 100, quantity: null }] });
  assert.equal(list.boards[0].quantity, null);
});

test('switching units converts every length', () => {
  const inches = convertUnits(exampleState(), 'in');
  assert.equal(inches.settings.units, 'in');
  assert.equal(inches.boards[0].width, 96.063);
  assert.equal(inches.parts[2].width, 15.748);
  assert.equal(inches.settings.kerf, 0.118);
  const back = convertUnits(inches, 'mm');
  assert.equal(back.boards[0].width, 2440);
});

test('the quantity column is named after the goal', () => {
  assert.equal(quantityLabel({ kind: 'list' }), 'Quantity');
  assert.equal(quantityLabel({ kind: 'maximize', rule: 'ratio' }), 'Ratio');
  assert.equal(quantityLabel({ kind: 'maximize', rule: 'minimum', fillers: [] }), 'At least');
});

test('boards carry no name, and old named boards still load', () => {
  const state = sanitizeState({ ...exampleState(), boards: [{ id: 'b1', label: 'MDF sheet', width: 2440, height: 1220, quantity: 2 }] });
  assert.deepEqual(state.boards, [{ id: 'b1', width: 2440, height: 1220, quantity: 2 }]);
});

test('a board matches a common size either way round', () => {
  assert.equal(presetIndex({ width: 2440, height: 1220 }, 'mm'), 0);
  assert.equal(presetIndex({ width: 1220, height: 2440 }, 'mm'), 0);
  assert.equal(presetIndex({ width: 96, height: 48 }, 'in'), presetIndex({ width: 2438, height: 1219 }, 'mm'));
  assert.equal(presetIndex({ width: 2000, height: 1000 }, 'mm'), -1);
});

test('a cleared job uses as many boards as needed', () => {
  assert.equal(clearedState(exampleState()).boards[0].quantity, null);
});
