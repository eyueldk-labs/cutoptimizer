import { useSyncExternalStore } from 'react';
import { type ResultDescription, describeResult, goalKey } from '@/lib/drawing.js';
import * as M from '@/lib/model.js';
import type { Board, Job, Part, Problem, Settings, Units } from '@/lib/model.js';
import type { Progress, Result } from '@/lib/solver.js';
import { blockingIssue, isMinimum, rowIssues } from './job';

const STORAGE_KEY = 'cutoptimizer:v1';
const SLOW_RUN_MS = 1500;
// Typing waits for a pause; a click or a pick from a list is a finished change.
export const DELAY = { typing: 600, choice: 150, now: 0 } as const;
type Delay = (typeof DELAY)[keyof typeof DELAY];

/** Where the automatic calculation stands. `pending` covers both the wait after an edit and the run itself. */
export type RunStatus =
  | { kind: 'pending'; slow: boolean; progress: Progress }
  | { kind: 'idle' }
  | { kind: 'blocked'; text: string }
  | { kind: 'stopped' }
  | { kind: 'failed'; text: string };

export interface Shown {
  result: Result;
  problem: Problem;
  desc: ResultDescription;
}

export interface AppState {
  job: Job;
  /** The last good result. It stays on screen, dimmed, while a newer one is worked out. */
  shown: Shown | null;
  status: RunStatus;
  /** Rows whose issue is on screen. A new issue waits for a run to reveal it; a fixed one leaves at once. */
  revealed: ReadonlySet<string>;
  /** The job as it was before Clear, while Undo clear is on offer. */
  undo: Job | null;
}

export type GoalChoice = 'list' | 'ratio' | 'minimum';

const pending = (): RunStatus => ({ kind: 'pending', slow: false, progress: { fraction: 0, message: 'Starting' } });

function takeSharedJob() {
  const shared = M.decodeShare(location.hash);
  if (shared) history.replaceState(null, '', location.pathname + location.search);
  return shared;
}

function loadInitialJob(): Job {
  const shared = takeSharedJob();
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

function createStore() {
  let state: AppState = { job: loadInitialJob(), shown: null, status: pending(), revealed: new Set(), undo: null };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let run: { id: number; worker: Worker | null; slowTimer: ReturnType<typeof setTimeout> } | null = null;
  let runSeq = 0;

  const set = (patch: Partial<AppState>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(M.toProblem(state.job)));
      } catch {
        // Private mode or a full quota. The app still works without saving.
      }
    }, 250);
  }

  function stopWorker() {
    if (!run) return;
    clearTimeout(run.slowTimer);
    run.worker?.terminate();
    run = null;
  }

  /** Every edit goes through here: it saves, hides fixed issues, and schedules a fresh run. */
  function change(job: Job, delay: Delay) {
    const issues = rowIssues(job);
    const revealed = new Set([...state.revealed].filter((id) => issues.has(id)));
    stopWorker();
    clearTimeout(timer);
    const keepBlocked = state.status.kind === 'blocked' && blockingIssue(job);
    set({ job, revealed, undo: null, status: keepBlocked ? state.status : pending() });
    save();
    timer = setTimeout(startRun, delay);
  }

  function startRun() {
    clearTimeout(timer);
    stopWorker();
    const { job } = state;
    const revealed = new Set(rowIssues(job).keys());
    const blocked = blockingIssue(job);
    if (blocked) {
      set({ revealed, status: { kind: 'blocked', text: blocked } });
      return;
    }
    const problem = M.toSolverInput(job);
    const id = ++runSeq;
    const slowTimer = setTimeout(() => {
      if (run?.id === id && state.status.kind === 'pending') set({ status: { ...state.status, slow: true } });
    }, SLOW_RUN_MS);
    run = { id, worker: null, slowTimer };
    set({ revealed, status: pending() });
    const done = (result: Result) => {
      if (run?.id !== id) return;
      stopWorker();
      set({ shown: { result, problem, desc: describeResult(result, problem) }, status: { kind: 'idle' } });
    };
    const failed = (text: string) => {
      if (run?.id !== id) return;
      stopWorker();
      set({ status: { kind: 'failed', text } });
    };
    try {
      const worker = new Worker(new URL('../lib/solver-worker.js', import.meta.url), { type: 'module' });
      run.worker = worker;
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') {
          if (run?.id === id && state.status.kind === 'pending') set({ status: { ...state.status, progress: { fraction: data.fraction, message: data.message } } });
        } else if (data.type === 'done') done(data.result);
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

  async function solveInline(problem: Problem, done: (r: Result) => void, failed: (m: string) => void) {
    try {
      const { solve } = await import('../lib/solver.js');
      setTimeout(() => done(solve(problem, { seed: 1 })), 0);
    } catch (error) {
      failed(String((error as Error)?.message ?? error));
    }
  }

  const job = () => state.job;
  const mapBoards = (fn: (b: Board) => Board) => ({ ...job(), boards: job().boards.map(fn) });
  const mapParts = (fn: (p: Part) => Part) => ({ ...job(), parts: job().parts.map(fn) });

  const actions = {
    setGoal(choice: GoalChoice) {
      const prev = job();
      const goal: Job['goal'] = choice === 'list'
        ? { kind: 'list' }
        : choice === 'ratio'
          ? { kind: 'maximize', rule: 'ratio' }
          : { kind: 'maximize', rule: 'minimum', fillers: prev.goal.kind === 'maximize' && prev.goal.rule === 'minimum' ? prev.goal.fillers : prev.parts.map((p) => p.id) };
      // A board count of "any" only makes sense when cutting a list.
      const boards = goal.kind === 'maximize' ? prev.boards.map((b) => (b.quantity === null ? { ...b, quantity: 1 } : b)) : prev.boards;
      change({ ...prev, goal, boards }, DELAY.choice);
    },
    setUnits(units: Units) {
      change(M.convertUnits(job(), units), DELAY.choice);
    },
    setSetting<K extends 'kerf' | 'edgeTrim' | 'cutStyle'>(field: K, value: Settings[K], delay: Delay) {
      change({ ...job(), settings: { ...job().settings, [field]: value } }, delay);
    },
    updateBoard(id: string, patch: Partial<Board>, delay: Delay = DELAY.typing) {
      change(mapBoards((b) => (b.id === id ? { ...b, ...patch } : b)), delay);
    },
    pickPreset(id: string, index: number) {
      const [width, height] = M.presetSize(M.PRESETS[index], job().settings.units);
      actions.updateBoard(id, { width, height }, DELAY.choice);
    },
    addBoard() {
      const [width, height] = M.presetSize(M.PRESETS[0], job().settings.units);
      const b: Board = { id: M.newId('b', job().boards), width, height, quantity: job().goal.kind === 'list' ? null : 1 };
      change({ ...job(), boards: [...job().boards, b] }, DELAY.choice);
      return b.id;
    },
    removeBoard(id: string) {
      const i = job().boards.findIndex((b) => b.id === id);
      const boards = job().boards.filter((b) => b.id !== id);
      change({ ...job(), boards }, DELAY.choice);
      return boards[Math.max(0, i - 1)].id;
    },
    updatePart(id: string, patch: Partial<Part>, delay: Delay = DELAY.typing) {
      change(mapParts((p) => (p.id === id ? { ...p, ...patch } : p)), delay);
    },
    addPiece() {
      const p = M.blankPart(job().parts);
      const goal = job().goal;
      change({ ...job(), parts: [...job().parts, p], goal: goal.kind === 'maximize' && goal.rule === 'minimum' ? { ...goal, fillers: [...goal.fillers, p.id] } : goal }, DELAY.choice);
      return p.id;
    },
    /** Returns the piece that takes focus next, or null when none is left. */
    removePiece(id: string) {
      const i = job().parts.findIndex((p) => p.id === id);
      const parts = job().parts.filter((p) => p.id !== id);
      const goal = job().goal;
      change({ ...job(), parts, goal: goal.kind === 'maximize' && goal.rule === 'minimum' ? { ...goal, fillers: goal.fillers.filter((f) => f !== id) } : goal }, DELAY.choice);
      return parts[Math.min(i, parts.length - 1)]?.id ?? null;
    },
    toggleRotate(id: string) {
      change(mapParts((p) => (p.id === id ? { ...p, rotate: !p.rotate } : p)), DELAY.choice);
    },
    setFiller(id: string, on: boolean) {
      const goal = job().goal;
      if (!(goal.kind === 'maximize' && goal.rule === 'minimum')) return;
      const chosen = new Set(goal.fillers);
      if (on) chosen.add(id);
      else chosen.delete(id);
      change({ ...job(), goal: { ...goal, fillers: job().parts.map((p) => p.id).filter((pid) => chosen.has(pid)) } }, DELAY.choice);
    },
    loadExample() {
      change(M.convertUnits(M.exampleState(), job().settings.units), DELAY.now);
    },
    clear() {
      const before = job();
      change(M.clearedState(before), DELAY.now);
      set({ shown: null, undo: before });
      return job().parts[0].id;
    },
    undoClear() {
      if (state.undo) change(state.undo, DELAY.now);
    },
    loadShared() {
      const shared = takeSharedJob();
      if (shared) change(shared, DELAY.now);
    },
    runNow: startRun,
    cancel() {
      stopWorker();
      set({ status: { kind: 'stopped' } });
    },
  };

  return {
    actions,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: startRun,
  };
}

export const store = createStore();
export const actions = store.actions;

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}

export const isStale = (s: AppState) => s.status.kind !== 'idle';
export const goalChoice = (job: Job): GoalChoice => goalKey(job.goal);
export { isMinimum };
