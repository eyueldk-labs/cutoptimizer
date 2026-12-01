const EPS = 1e-6;
const PILOT_WIDTH = 12;
const MAXRECTS_LIMIT = 400;
const SPLITS = ['SLAS', 'LLAS', 'MAXAS', 'MINAS', 'SAS', 'LAS', 'H', 'V'];
const GUILLOTINE_CHOICES = ['BAF', 'BSSF', 'BLSF'];
const MAXRECTS_CHOICES = ['BSSF', 'BLSF', 'BAF', 'BL', 'CP'];
const ORDERS = ['area', 'maxSide', 'height', 'width', 'perimeter'];

export const EFFORT = {
  fast: { timeMs: 1500, fitRandom: 8, listRandom: 60 },
  thorough: { timeMs: 6000, fitRandom: 60, listRandom: 600 },
};

const now = () => globalThis.performance.now();

export function solve(problem, options = {}) {
  const started = now();
  const effort = EFFORT[problem.settings?.effort] ?? EFFORT.fast;
  const ctx = {
    started,
    deadline: started + (options.timeMs ?? effort.timeMs),
    effort,
    rng: mulberry32(options.seed ?? 1),
    onProgress: options.onProgress,
    lastProgress: -Infinity,
    phase: 'Packing',
    stoppedEarly: false,
    memo: new Map(),
  };
  const model = prepare(problem);
  ctx.portfolio = buildPortfolio(model.guillotine);
  const outcome = model.error ? { packing: null, status: 'infeasible', message: model.error } : runGoal(model, ctx);
  const result = buildResult(model, outcome);
  result.elapsedMs = Math.round(now() - started);
  result.stoppedEarly = ctx.stoppedEarly;
  return result;
}

function runGoal(model, ctx) {
  const { goal } = model;
  if (goal.kind === 'maximize' && goal.rule === 'ratio') return solveRatio(model, ctx);
  if (goal.kind === 'maximize') return solveMinimum(model, ctx);
  return solveList(model, ctx);
}

function prepare({ boards = [], parts = [], settings = {}, goal = { kind: 'list' } }) {
  const kerf = nonNegative(settings.kerf);
  const trim = nonNegative(settings.edgeTrim);
  const units = settings.units ?? 'mm';
  const guillotine = settings.cutStyle !== 'free';
  const maximize = goal.kind === 'maximize';
  const sheetTypes = [];
  for (const board of boards) {
    if (!(board.width > 0 && board.height > 0)) continue;
    const usableW = board.width - 2 * trim;
    const usableH = board.height - 2 * trim;
    if (usableW <= EPS || usableH <= EPS) continue;
    let stock = board.quantity == null ? Infinity : Math.floor(board.quantity);
    // Unlimited stock has no maximum to fill, so "fill my boards" reads it as one board.
    if (maximize && stock === Infinity) stock = 1;
    if (!(stock >= 1)) continue;
    sheetTypes.push({ board, W: usableW + kerf, H: usableH + kerf, area: board.width * board.height, stock });
  }
  const kinds = [];
  for (const part of parts) {
    if (!(part.width > 0 && part.height > 0)) continue;
    const w = part.width + kerf;
    const h = part.height + kerf;
    const kind = {
      idx: kinds.length,
      part,
      w,
      h,
      area: w * h,
      realArea: part.width * part.height,
      rot: part.rotate !== false && Math.abs(w - h) > EPS,
      qty: wholeNonNegative(part.quantity),
    };
    kind.shape = { w, h, rot: kind.rot, kind };
    kind.tshape = { w: h, h: w, rot: kind.rot, kind };
    kind.fitsSomewhere = sheetTypes.some((t) => fitsIn(kind, t.W, t.H));
    kinds.push(kind);
  }
  const model = { kerf, trim, units, guillotine, goal, sheetTypes, kinds, parts };
  if (!sheetTypes.length) model.error = 'Add at least one board with a width and height.';
  else if (!kinds.length) model.error = 'Add at least one piece with a width and height.';
  return model;
}

function fitsIn(kind, W, H) {
  return (kind.w <= W + EPS && kind.h <= H + EPS) || (kind.rot && kind.h <= W + EPS && kind.w <= H + EPS);
}

function solveList(model, ctx) {
  const counts = model.kinds.map((k) => (k.fitsSomewhere ? k.qty : 0));
  if (sum(counts) === 0 && !tooBig(model, model.kinds.map((k) => k.qty)).length) {
    return { packing: null, status: 'infeasible', message: 'Set a quantity for at least one piece.' };
  }
  const stock = model.sheetTypes.map((t) => t.stock);
  ctx.phase = 'Finding the fewest boards';
  const packing = searchBest(counts, stock, model, ctx, ctx.effort.listRandom);
  const targets = model.kinds.map((k) => k.qty);
  const outcome = { packing, targets };
  const big = tooBig(model, targets);
  const missing = sum(targets) - placedCount(packing);
  const boards = plural(packing.sheets.length, 'board');
  if (big.length) {
    const rest = sum(targets) - big.reduce((a, k) => a + k.qty, 0);
    const restMissing = missing - big.reduce((a, k) => a + k.qty, 0);
    outcome.status = 'infeasible';
    outcome.message = describeTooBig(model, big);
    if (rest > 0) outcome.message += restMissing > 0 ? ` ${plural(restMissing, 'other piece')} didn't fit either.` : ` The other pieces fit on ${boards}.`;
  } else if (missing > 0) {
    outcome.status = 'partial';
    outcome.message = `Not enough boards. ${plural(missing, 'piece')} didn't fit.`;
  } else {
    outcome.status = 'ok';
    outcome.message = `All ${plural(sum(targets), 'piece')} fit on ${boards}.`;
  }
  return outcome;
}

function solveMinimum(model, ctx) {
  const stock = model.sheetTypes.map((t) => t.stock);
  const mins = model.kinds.map((k) => k.qty);
  const big = tooBig(model, mins);
  if (big.length) return partialOutcome(model, ctx, mins, stock, describeTooBig(model, big), 'infeasible');
  const allowed = model.goal.fillers ? new Set(model.goal.fillers) : null;
  const fillers = model.kinds
    .filter((k) => k.fitsSomewhere && (!allowed || allowed.has(k.part.id)))
    .sort((a, b) => a.area - b.area || a.idx - b.idx);
  if (sum(mins) === 0 && !fillers.length) {
    return { packing: null, status: 'infeasible', message: 'Set a minimum for a piece, or tick at least one piece to fill with.' };
  }
  ctx.phase = 'Checking the minimums';
  let best = fits(mins, stock, model, ctx);
  if (!best) {
    return partialOutcome(model, ctx, mins, stock, "The minimums don't all fit on your boards.", 'partial');
  }
  const cur = mins.slice();
  const stockArea = stockAreaOf(model, stock);
  ctx.phase = 'Adding extra pieces';
  for (let pass = 0; pass < 3; pass++) {
    let grew = false;
    for (const f of fillers) {
      const cap = Math.floor((stockArea - areaOf(model, cur)) / f.area + EPS);
      const found = gallop(cap, (n) => {
        const next = cur.slice();
        next[f.idx] += n;
        return fits(next, stock, model, ctx);
      });
      if (found.n > 0) {
        cur[f.idx] += found.n;
        best = found.result;
        grew = true;
      }
    }
    if (!grew || pastDeadline(ctx)) break;
  }
  const extra = sum(cur) - sum(mins);
  const total = placedCount(best);
  const message = sum(mins) === 0
    ? `${plural(total, 'piece')} fit on ${plural(best.sheets.length, 'board')}.`
    : `All minimums fit, plus ${plural(extra, 'extra piece')}. ${plural(total, 'piece')} in total.`;
  return { packing: best, targets: mins, status: 'ok', message };
}

function solveRatio(model, ctx) {
  const stock = model.sheetTypes.map((t) => t.stock);
  const set = model.kinds.map((k) => k.qty);
  if (sum(set) === 0) {
    return { packing: null, status: 'infeasible', message: 'Give at least one piece a ratio above 0.' };
  }
  const big = tooBig(model, set);
  if (big.length) return partialOutcome(model, ctx, set, stock, describeTooBig(model, big), 'infeasible');
  ctx.phase = 'Checking one set';
  const one = fits(set, stock, model, ctx);
  if (!one) {
    return partialOutcome(model, ctx, set, stock, "Not even one complete set fits on your boards.", 'partial');
  }
  ctx.phase = 'Finding how many sets fit';
  const cap = Math.floor(stockAreaOf(model, stock) / areaOf(model, set) + EPS) - 1;
  const more = gallop(cap, (n) => fits(set.map((q) => q * (n + 1)), stock, model, ctx));
  const sets = 1 + more.n;
  let best = more.result ?? one;
  let cur = set.map((q) => q * sets);
  ctx.phase = 'Topping up';
  const active = model.kinds.filter((k) => set[k.idx] > 0);
  const blocked = new Set();
  while (!pastDeadline(ctx)) {
    const candidates = active
      .filter((k) => !blocked.has(k))
      .sort((a, b) => (cur[a.idx] + 1) / set[a.idx] - (cur[b.idx] + 1) / set[b.idx] || a.area - b.area || a.idx - b.idx);
    let added = false;
    for (const k of candidates) {
      const next = cur.slice();
      next[k.idx]++;
      const r = fits(next, stock, model, ctx);
      if (r) {
        cur = next;
        best = r;
        added = true;
        break;
      }
      blocked.add(k);
    }
    if (!added) break;
  }
  const extra = sum(cur) - sets * sum(set);
  const named = active.slice(0, 4).map((k) => `${set[k.idx]} ${k.part.label || `piece ${String.fromCharCode(65 + k.idx)}`}`);
  const mix = `${named.join(' + ')}${active.length > 4 ? ' + …' : ''}`;
  const setWord = sets === 1 ? `1 complete set of ${mix} fits` : `${sets} complete sets of ${mix} fit`;
  const message = `${setWord}${extra ? `, plus ${plural(extra, 'extra piece')}` : ''}. ${plural(sum(cur), 'piece')} in total.`;
  return { packing: best, targets: set.map((q) => q * sets), sets, status: 'ok', message };
}

function partialOutcome(model, ctx, targets, stock, reason, status) {
  ctx.phase = 'Finding the best partial layout';
  const counts = targets.map((q, i) => (model.kinds[i].fitsSomewhere ? q : 0));
  const packing = searchBest(counts, stock, model, ctx, ctx.effort.listRandom);
  const placed = placedCount(packing);
  return {
    packing,
    targets,
    status,
    message: `${reason} The best layout places ${placed} of ${sum(targets)}.`,
  };
}

function tooBig(model, counts) {
  return model.kinds.filter((k) => counts[k.idx] > 0 && !k.fitsSomewhere);
}

function describeTooBig(model, kinds) {
  const names = kinds.map((k) => `${k.part.label || 'A piece'} (${fmt(k.part.width)} × ${fmt(k.part.height)} ${model.units})`);
  const turned = kinds.some((k) => !k.rot && model.sheetTypes.some((t) => k.h <= t.W + EPS && k.w <= t.H + EPS));
  const verb = kinds.length === 1 ? 'is' : 'are';
  return `${names.join(', ')} ${verb} bigger than every board${turned ? ' unless rotated' : ''}.`;
}

function gallop(cap, test) {
  let lo = 0;
  let loResult = null;
  let hi = cap + 1;
  let step = 1;
  while (lo + 1 < hi) {
    const n = Math.min(lo + step, hi - 1);
    const r = test(n);
    if (!r) {
      hi = n;
      break;
    }
    lo = n;
    loResult = r;
    step *= 2;
  }
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    const r = test(mid);
    if (r) {
      lo = mid;
      loResult = r;
    } else {
      hi = mid;
    }
  }
  return { n: lo, result: loResult };
}

function fits(counts, stock, model, ctx) {
  const key = counts.join(',');
  if (ctx.memo.has(key)) return ctx.memo.get(key);
  let found = null;
  const feasible = counts.every((c, i) => c === 0 || model.kinds[i].fitsSomewhere)
    && areaOf(model, counts) <= stockAreaOf(model, stock) + EPS;
  if (feasible) {
    const total = ctx.portfolio.length + ctx.effort.fitRandom;
    for (let i = 0; i < total; i++) {
      if (pastDeadline(ctx)) break;
      const strategy = i < ctx.portfolio.length ? ctx.portfolio[i] : randomStrategy(ctx.rng, model.guillotine);
      const packing = packStock(strategy, counts, stock, model, ctx.rng);
      progress(ctx);
      if (packing.unplaced === 0) {
        found = packing;
        break;
      }
    }
  }
  ctx.memo.set(key, found);
  return found;
}

function searchBest(counts, stock, model, ctx, randomRuns) {
  const total = sum(counts);
  const biggest = Math.max(...model.sheetTypes.map((t) => t.W * t.H));
  const lowerBound = total ? Math.max(1, Math.ceil(areaOf(model, counts) / biggest - EPS)) : 0;
  let best = null;
  const runs = ctx.portfolio.length + randomRuns;
  for (let i = 0; i < runs; i++) {
    if (best && pastDeadline(ctx)) break;
    const strategy = i < ctx.portfolio.length ? ctx.portfolio[i] : randomStrategy(ctx.rng, model.guillotine);
    const packing = packStock(strategy, counts, stock, model, ctx.rng);
    if (!best || compareKeys(listKey(packing), listKey(best)) < 0) best = packing;
    progress(ctx);
    if (best.unplaced === 0 && best.sheets.length <= lowerBound) break;
  }
  return best;
}

function listKey(packing) {
  const last = packing.sheets[packing.sheets.length - 1];
  return [
    packing.unplaced,
    packing.sheets.length,
    packing.sheets.reduce((a, s) => a + s.type.area, 0),
    last ? last.placements.reduce((a, p) => a + p.kind.area, 0) : 0,
  ];
}

function packStock(strategy, counts, stock, model, rng) {
  const remaining = counts.slice();
  const left = stock.slice();
  const sheets = [];
  let total = sum(remaining);
  while (total > 0) {
    const items = orderedItems(strategy, remaining, model, rng);
    let best = null;
    for (let t = 0; t < model.sheetTypes.length; t++) {
      if (left[t] <= 0) continue;
      const type = model.sheetTypes[t];
      const placements = packSheet(strategy, type.W, type.H, items);
      if (!placements.length) continue;
      const area = placements.reduce((a, p) => a + p.kind.area, 0);
      if (!best || area > best.area + EPS || (Math.abs(area - best.area) <= EPS && type.area < best.type.area)) {
        best = { t, type, placements, area };
      }
    }
    if (!best) break;
    sheets.push({ type: best.type, placements: best.placements });
    left[best.t]--;
    for (const p of best.placements) remaining[p.kind.idx]--;
    total -= best.placements.length;
  }
  return { sheets, remaining, unplaced: total };
}

function orderedItems(strategy, remaining, model, rng) {
  const kinds = model.kinds.filter((k) => remaining[k.idx] > 0);
  if (strategy.order === 'shuffle') shuffle(kinds, rng);
  else kinds.sort(KIND_ORDERS[strategy.order]);
  const items = [];
  for (const k of kinds) {
    const shape = strategy.transpose ? k.tshape : k.shape;
    for (let i = 0; i < remaining[k.idx]; i++) items.push(shape);
  }
  return items;
}

const maxSide = (k) => Math.max(k.w, k.h);
const KIND_ORDERS = {
  area: (a, b) => b.area - a.area || maxSide(b) - maxSide(a) || a.idx - b.idx,
  maxSide: (a, b) => maxSide(b) - maxSide(a) || b.area - a.area || a.idx - b.idx,
  width: (a, b) => b.w - a.w || b.h - a.h || a.idx - b.idx,
  height: (a, b) => b.h - a.h || b.w - a.w || a.idx - b.idx,
  perimeter: (a, b) => b.w + b.h - (a.w + a.h) || b.area - a.area || a.idx - b.idx,
};

function packSheet(strategy, W, H, items) {
  let packer = PACKERS[strategy.packer];
  let params = strategy.params;
  if (strategy.packer === 'maxrects' && items.length > MAXRECTS_LIMIT) {
    packer = packGuillotine;
    params = { choice: 'BSSF', split: 'SLAS' };
  }
  if (!strategy.transpose) return packer(W, H, items, params);
  return packer(H, W, items, params).map((p) => ({ kind: p.kind, x: p.y, y: p.x, w: p.h, h: p.w, rotated: p.rotated }));
}

function buildPortfolio(guillotine) {
  const list = [];
  for (const order of ORDERS) {
    for (const transpose of [false, true]) {
      list.push({ packer: 'blocks', order, transpose, params: { pilot: true, rank: 'count', split: 'SLAS' } });
    }
  }
  if (!guillotine) {
    for (const order of ORDERS) {
      for (const choice of MAXRECTS_CHOICES) list.push({ packer: 'maxrects', order, transpose: false, params: { choice } });
    }
  }
  for (const order of ORDERS) {
    for (const transpose of [false, true]) {
      for (const rank of ['count', 'tight']) {
        for (const split of SPLITS) list.push({ packer: 'blocks', order, transpose, params: { pilot: false, rank, split } });
      }
    }
  }
  for (const order of ORDERS) {
    for (const choice of GUILLOTINE_CHOICES) {
      for (const split of ['SLAS', 'LLAS', 'MAXAS', 'MINAS']) {
        list.push({ packer: 'guillotine', order, transpose: false, params: { choice, split } });
      }
    }
  }
  return list;
}

function randomStrategy(rng, guillotine) {
  const roll = rng();
  const packer = roll < 0.5 ? 'blocks' : guillotine || roll < 0.75 ? 'guillotine' : 'maxrects';
  return {
    packer,
    order: 'shuffle',
    transpose: rng() < 0.5,
    params: {
      pilot: packer === 'blocks' && rng() < 0.3,
      rank: pick(rng, ['count', 'tight']),
      split: pick(rng, SPLITS),
      choice: pick(rng, packer === 'maxrects' ? MAXRECTS_CHOICES : GUILLOTINE_CHOICES),
    },
  };
}

function splitHorizontal(rule, f, w, h) {
  const lw = f.w - w;
  const lh = f.h - h;
  switch (rule) {
    case 'SAS': return f.w <= f.h;
    case 'LAS': return f.w > f.h;
    case 'LLAS': return lw > lh;
    case 'MINAS': return w * lh > lw * h;
    case 'MAXAS': return w * lh <= lw * h;
    case 'H': return true;
    case 'V': return false;
    default: return lw <= lh;
  }
}

function guillotineSplit(f, w, h, horizontal) {
  if (horizontal) {
    return [
      { x: f.x, y: f.y + h, w: f.w, h: f.h - h },
      { x: f.x + w, y: f.y, w: f.w - w, h },
    ];
  }
  return [
    { x: f.x + w, y: f.y, w: f.w - w, h: f.h },
    { x: f.x, y: f.y + h, w, h: f.h - h },
  ];
}

function minSideOf(items) {
  let m = Infinity;
  for (const it of items) m = Math.min(m, it.w, it.h);
  return m;
}

const usable = (r, minSide) => r.w >= minSide - EPS && r.h >= minSide - EPS;

function packGuillotine(W, H, items, { choice, split }) {
  const minSide = minSideOf(items);
  const free = [{ x: 0, y: 0, w: W, h: H }];
  const out = [];
  for (const it of items) {
    let best = null;
    for (let i = 0; i < free.length; i++) {
      const f = free[i];
      for (let r = 0; r < (it.rot ? 2 : 1); r++) {
        const w = r ? it.h : it.w;
        const h = r ? it.w : it.h;
        if (w > f.w + EPS || h > f.h + EPS) continue;
        const lw = f.w - w;
        const lh = f.h - h;
        let s1;
        let s2;
        if (choice === 'BAF') [s1, s2] = [f.w * f.h - w * h, Math.min(lw, lh)];
        else if (choice === 'BLSF') [s1, s2] = [Math.max(lw, lh), Math.min(lw, lh)];
        else [s1, s2] = [Math.min(lw, lh), Math.max(lw, lh)];
        if (!best || s1 < best.s1 - EPS || (Math.abs(s1 - best.s1) <= EPS && s2 < best.s2 - EPS)) {
          best = { i, w, h, r, s1, s2 };
        }
      }
    }
    if (!best) continue;
    const f = free[best.i];
    free[best.i] = free[free.length - 1];
    free.pop();
    out.push({ kind: it.kind, x: f.x, y: f.y, w: best.w, h: best.h, rotated: best.r === 1 });
    for (const part of guillotineSplit(f, best.w, best.h, splitHorizontal(split, f, best.w, best.h))) {
      if (usable(part, minSide)) free.push(part);
    }
  }
  return out;
}

function packMaxRects(W, H, items, { choice }) {
  const minSide = minSideOf(items);
  let free = [{ x: 0, y: 0, w: W, h: H }];
  const used = [];
  const out = [];
  for (const it of items) {
    let best = null;
    for (const f of free) {
      for (let r = 0; r < (it.rot ? 2 : 1); r++) {
        const w = r ? it.h : it.w;
        const h = r ? it.w : it.h;
        if (w > f.w + EPS || h > f.h + EPS) continue;
        const lw = f.w - w;
        const lh = f.h - h;
        let s1;
        let s2;
        if (choice === 'BLSF') [s1, s2] = [Math.max(lw, lh), Math.min(lw, lh)];
        else if (choice === 'BAF') [s1, s2] = [f.w * f.h - w * h, Math.min(lw, lh)];
        else if (choice === 'BL') [s1, s2] = [f.y + h, f.x];
        else if (choice === 'CP') [s1, s2] = [-contactScore(f.x, f.y, w, h, used, W, H), 0];
        else [s1, s2] = [Math.min(lw, lh), Math.max(lw, lh)];
        if (!best || s1 < best.s1 - EPS || (Math.abs(s1 - best.s1) <= EPS && s2 < best.s2 - EPS)) {
          best = { x: f.x, y: f.y, w, h, r, s1, s2 };
        }
      }
    }
    if (!best) continue;
    const node = { x: best.x, y: best.y, w: best.w, h: best.h };
    const next = [];
    for (const f of free) {
      if (node.x >= f.x + f.w - EPS || node.x + node.w <= f.x + EPS || node.y >= f.y + f.h - EPS || node.y + node.h <= f.y + EPS) {
        next.push(f);
        continue;
      }
      if (node.x > f.x + EPS) next.push({ x: f.x, y: f.y, w: node.x - f.x, h: f.h });
      if (node.x + node.w < f.x + f.w - EPS) next.push({ x: node.x + node.w, y: f.y, w: f.x + f.w - node.x - node.w, h: f.h });
      if (node.y > f.y + EPS) next.push({ x: f.x, y: f.y, w: f.w, h: node.y - f.y });
      if (node.y + node.h < f.y + f.h - EPS) next.push({ x: f.x, y: node.y + node.h, w: f.w, h: f.y + f.h - node.y - node.h });
    }
    free = pruneContained(next.filter((r) => usable(r, minSide)));
    used.push(node);
    out.push({ kind: it.kind, ...node, rotated: best.r === 1 });
  }
  return out;
}

const contains = (a, b) => b.x >= a.x - EPS && b.y >= a.y - EPS && b.x + b.w <= a.x + a.w + EPS && b.y + b.h <= a.y + a.h + EPS;

function pruneContained(rects) {
  return rects.filter((r, i) => !rects.some((o, j) => j !== i && contains(o, r) && (!contains(r, o) || j < i)));
}

function overlap(a1, a2, b1, b2) {
  return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

function contactScore(x, y, w, h, used, W, H) {
  let s = 0;
  if (x <= EPS) s += h;
  if (x + w >= W - EPS) s += h;
  if (y <= EPS) s += w;
  if (y + h >= H - EPS) s += w;
  for (const u of used) {
    if (Math.abs(u.x - (x + w)) <= EPS || Math.abs(u.x + u.w - x) <= EPS) s += overlap(u.y, u.y + u.h, y, y + h);
    if (Math.abs(u.y - (y + h)) <= EPS || Math.abs(u.y + u.h - y) <= EPS) s += overlap(u.x, u.x + u.w, x, x + w);
  }
  return s;
}

// Places grids of identical pieces (rows or columns of one part) into guillotine free rectangles.
// This is the strip/shelf generator: one block per part type per free rectangle.
function packBlocks(W, H, items, params) {
  const groups = [];
  const index = new Map();
  for (const it of items) {
    let g = index.get(it);
    if (g === undefined) {
      g = groups.length;
      index.set(it, g);
      groups.push({ it, n: 0 });
    }
    groups[g].n++;
  }
  const env = { groups, params, minSide: minSideOf(items), totalArea: items.reduce((a, it) => a + it.w * it.h, 0) };
  const start = { free: [{ x: 0, y: 0, w: W, h: H }], counts: groups.map((g) => g.n), blocks: [], area: 0 };
  const end = params.pilot ? runPilot(env, start) : runGreedy(env, start, 0);
  return expandBlocks(end.blocks);
}

function blockShape(f, pw, ph, n, byRow) {
  const maxCols = Math.floor((f.w + EPS) / pw);
  const maxRows = Math.floor((f.h + EPS) / ph);
  if (byRow) {
    const rows = Math.min(Math.ceil(n / Math.min(n, maxCols)), maxRows);
    const cnt = Math.min(n, maxCols * rows);
    const cols = Math.ceil(cnt / rows);
    return { cols, rows, cnt, bw: cols * pw, bh: rows * ph };
  }
  const cols = Math.min(Math.ceil(n / Math.min(n, maxRows)), maxCols);
  const cnt = Math.min(n, maxRows * cols);
  const rows = Math.ceil(cnt / cols);
  return { cols, rows, cnt, bw: cols * pw, bh: rows * ph };
}

function blockCandidates(env, state, g, bothSplits) {
  const { it } = env.groups[g];
  const n = state.counts[g];
  const out = [];
  state.free.forEach((f, i) => {
    for (let r = 0; r < (it.rot ? 2 : 1); r++) {
      const pw = r ? it.h : it.w;
      const ph = r ? it.w : it.h;
      if (pw > f.w + EPS || ph > f.h + EPS) continue;
      for (const byRow of [true, false]) {
        const b = blockShape(f, pw, ph, n, byRow);
        const splits = bothSplits ? [true, false] : [splitHorizontal(env.params.split, f, b.bw, b.bh)];
        for (const hor of splits) out.push({ g, i, f, r, pw, ph, byRow, hor, ...b });
      }
    }
  });
  return out;
}

function blockRank(c, mode) {
  const waste = c.f.w * c.f.h - c.bw * c.bh;
  const short = Math.min(c.f.w - c.bw, c.f.h - c.bh);
  return mode === 'tight' ? [short, -c.cnt, waste] : [-c.cnt, waste, short];
}

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i] - EPS) return -1;
    if (a[i] > b[i] + EPS) return 1;
  }
  return 0;
}

function bestCandidate(cands, mode) {
  let best = cands[0];
  let bestKey = blockRank(best, mode);
  for (let i = 1; i < cands.length; i++) {
    const key = blockRank(cands[i], mode);
    if (compareKeys(key, bestKey) < 0) {
      best = cands[i];
      bestKey = key;
    }
  }
  return best;
}

function applyBlock(env, state, c) {
  const { f } = c;
  const free = state.free.filter((_, i) => i !== c.i);
  const missing = c.cols * c.rows - c.cnt;
  if (missing > 0) {
    free.push(c.byRow
      ? { x: f.x + (c.cols - missing) * c.pw, y: f.y + (c.rows - 1) * c.ph, w: missing * c.pw, h: c.ph }
      : { x: f.x + (c.cols - 1) * c.pw, y: f.y + (c.rows - missing) * c.ph, w: c.pw, h: missing * c.ph });
  }
  for (const part of guillotineSplit(f, c.bw, c.bh, c.hor)) free.push(part);
  const counts = state.counts.slice();
  counts[c.g] -= c.cnt;
  const { it } = env.groups[c.g];
  return {
    free: free.filter((r) => usable(r, env.minSide)),
    counts,
    blocks: [...state.blocks, { it, x: f.x, y: f.y, pw: c.pw, ph: c.ph, r: c.r, cols: c.cols, rows: c.rows, cnt: c.cnt, byRow: c.byRow }],
    area: state.area + c.cnt * it.w * it.h,
  };
}

function runGreedy(env, state, from) {
  for (let g = from; g < env.groups.length; g++) {
    while (state.counts[g] > 0) {
      const cands = blockCandidates(env, state, g, false);
      if (!cands.length) break;
      state = applyBlock(env, state, bestCandidate(cands, env.params.rank));
    }
  }
  return state;
}

function runPilot(env, state) {
  for (let g = 0; g < env.groups.length; g++) {
    while (state.counts[g] > 0) {
      const cands = blockCandidates(env, state, g, true);
      if (!cands.length) break;
      const ranked = cands
        .map((c) => ({ c, key: blockRank(c, env.params.rank) }))
        .sort((a, b) => compareKeys(a.key, b.key))
        .slice(0, PILOT_WIDTH);
      let chosen = null;
      let chosenArea = -1;
      for (const { c } of ranked) {
        const next = applyBlock(env, state, c);
        const end = runGreedy(env, next, g);
        if (end.area >= env.totalArea - EPS) return end;
        if (end.area > chosenArea + EPS) {
          chosen = next;
          chosenArea = end.area;
        }
      }
      state = chosen;
    }
  }
  return state;
}

function expandBlocks(blocks) {
  const out = [];
  for (const b of blocks) {
    for (let k = 0; k < b.cnt; k++) {
      const col = b.byRow ? k % b.cols : Math.floor(k / b.rows);
      const row = b.byRow ? Math.floor(k / b.cols) : k % b.rows;
      out.push({ kind: b.it.kind, x: b.x + col * b.pw, y: b.y + row * b.ph, w: b.pw, h: b.ph, rotated: b.r === 1 });
    }
  }
  return out;
}

const PACKERS = { blocks: packBlocks, guillotine: packGuillotine, maxrects: packMaxRects };

// Recovers the edge-to-edge cut order from a finished layout. Returns null when the layout is not guillotine.
export function cutSequence(region, pieces, kerf) {
  const cuts = [];
  const ok = splitRegion(region, pieces, kerf, cuts);
  return ok ? cuts.map((c, i) => ({ ...c, order: i + 1 })) : null;
}

const AXES = {
  y: { start: 'y', size: 'h', crossStart: 'x', crossSize: 'w' },
  x: { start: 'x', size: 'w', crossStart: 'y', crossSize: 'h' },
};

function splitRegion(r, pieces, kerf, cuts) {
  if (!pieces.length) return true;
  if (pieces.length === 1) {
    const p = pieces[0];
    if (Math.abs(p.x - r.x) <= EPS && Math.abs(p.y - r.y) <= EPS && Math.abs(p.w - r.w) <= EPS && Math.abs(p.h - r.h) <= EPS) return true;
  }
  const order = r.w >= r.h ? ['y', 'x'] : ['x', 'y'];
  for (const axisName of order) {
    const axis = AXES[axisName];
    const positions = cutPositions(r, pieces, kerf, axis);
    if (!positions.length) continue;
    const lo = r[axis.start];
    const hi = lo + r[axis.size];
    const bounds = [lo, ...positions.map((c) => c + kerf)];
    const ends = [...positions, hi];
    let from = lo;
    for (const c of positions) {
      cuts.push(axisName === 'y'
        ? { x1: r.x, y1: c, x2: r.x + r.w, y2: c, direction: 'horizontal', offset: c - from, panel: { w: r.w, h: hi - from } }
        : { x1: c, y1: r.y, x2: c, y2: r.y + r.h, direction: 'vertical', offset: c - from, panel: { w: hi - from, h: r.h } });
      from = c + kerf;
    }
    for (let i = 0; i < bounds.length; i++) {
      const a = bounds[i];
      const b = ends[i];
      if (b - a <= EPS) continue;
      const inside = pieces.filter((p) => p[axis.start] >= a - EPS && p[axis.start] < b - EPS);
      const sub = { [axis.start]: a, [axis.size]: b - a, [axis.crossStart]: r[axis.crossStart], [axis.crossSize]: r[axis.crossSize] };
      if (!splitRegion(sub, inside, kerf, cuts)) return false;
    }
    return true;
  }
  return false;
}

function cutPositions(r, pieces, kerf, axis) {
  const lo = r[axis.start];
  const hi = lo + r[axis.size];
  const candidates = [];
  for (const p of pieces) candidates.push(p[axis.start] + p[axis.size], p[axis.start] - kerf);
  candidates.sort((a, b) => a - b);
  const out = [];
  for (const c of candidates) {
    if (c <= lo + EPS || c >= hi - EPS) continue;
    if (out.length && c < out[out.length - 1] + kerf + EPS) continue;
    if (!pieces.every((p) => p[axis.start] + p[axis.size] <= c + EPS || p[axis.start] >= c + kerf - EPS)) continue;
    out.push(c);
  }
  return out;
}

function buildResult(model, outcome) {
  const { packing } = outcome;
  const sheets = packing ? packing.sheets.map((s) => toSheet(model, s)) : [];
  const counts = {};
  const unplaced = {};
  for (const k of model.kinds) counts[k.part.id] = 0;
  for (const s of sheets) for (const p of s.placements) counts[p.partId]++;
  const targets = outcome.targets ?? model.kinds.map(() => 0);
  for (const k of model.kinds) {
    const missing = targets[k.idx] - counts[k.part.id];
    if (missing > 0) unplaced[k.part.id] = missing;
  }
  const usedArea = sheets.reduce((a, s) => a + s.placements.reduce((b, p) => b + p.w * p.h, 0), 0);
  const boardArea = sheets.reduce((a, s) => a + s.width * s.height, 0);
  const result = {
    sheets,
    counts,
    unplaced,
    usedArea,
    wasteArea: boardArea - usedArea,
    efficiency: boardArea ? usedArea / boardArea : 0,
    status: outcome.status,
    message: outcome.message,
  };
  if (outcome.sets !== undefined) result.sets = outcome.sets;
  return result;
}

function toSheet(model, sheet) {
  const { board } = sheet.type;
  const t = model.trim;
  const placements = sheet.placements
    .map((p) => ({
      partId: p.kind.part.id,
      x: t + p.x,
      y: t + p.y,
      w: p.rotated ? p.kind.part.height : p.kind.part.width,
      h: p.rotated ? p.kind.part.width : p.kind.part.height,
      rotated: p.rotated,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const out = { boardId: board.id, width: board.width, height: board.height, placements };
  if (model.guillotine) {
    const region = { x: t, y: t, w: board.width - 2 * t, h: board.height - 2 * t };
    const cuts = cutSequence(region, placements, model.kerf);
    if (cuts) out.cuts = cuts;
  }
  return out;
}

function progress(ctx) {
  if (!ctx.onProgress) return;
  const t = now();
  if (t - ctx.lastProgress < 100) return;
  ctx.lastProgress = t;
  ctx.onProgress({ fraction: Math.min(0.99, (t - ctx.started) / (ctx.deadline - ctx.started)), message: ctx.phase });
}

function pastDeadline(ctx) {
  if (now() <= ctx.deadline) return false;
  ctx.stoppedEarly = true;
  return true;
}

function placedCount(packing) {
  return packing ? packing.sheets.reduce((a, s) => a + s.placements.length, 0) : 0;
}

function areaOf(model, counts) {
  return model.kinds.reduce((a, k) => a + counts[k.idx] * k.area, 0);
}

function stockAreaOf(model, stock) {
  return model.sheetTypes.reduce((a, t, i) => a + (stock[i] === Infinity ? Infinity : stock[i] * t.W * t.H), 0);
}

function sum(list) {
  return list.reduce((a, b) => a + b, 0);
}

function nonNegative(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function wholeNonNegative(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function fmt(n) {
  return String(Math.round(n * 100) / 100);
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
