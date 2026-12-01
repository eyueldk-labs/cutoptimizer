import { goalKey } from '@/lib/drawing.js';
import * as M from '@/lib/model.js';
import type { Board, Job, Part } from '@/lib/model.js';

export type Field = 'w' | 'h' | 'q' | 'rot';

export interface Issue {
  field: Field;
  text: string;
  /** A blocking issue stops the solver from running. A non-blocking one still shows on its row. */
  blocking: boolean;
}

export const positive = (v: number | null): v is number => v !== null && v > 0;
export const isMinimum = (job: Job) => goalKey(job.goal) === 'minimum';
export const isBlank = (p: Part) => !positive(p.width) && !positive(p.height);
export const pieceName = (job: Job, p: Part) => p.label || `Piece ${job.parts.indexOf(p) + 1}`;
export const fmt = (job: Job, v: number | null) => M.formatNumber(v, job.settings.units);
export const unitLabel = (job: Job) => M.UNITS[job.settings.units].label;

function usableBoards(job: Job) {
  const t = job.settings.edgeTrim || 0;
  return job.boards
    .filter((b) => positive(b.width) && positive(b.height))
    .map((b) => ({ w: b.width! - 2 * t, h: b.height! - 2 * t }))
    .filter((b) => b.w > 0 && b.h > 0);
}

export function boardIssue(job: Job, b: Board): Issue | null {
  if (!positive(b.width) || !positive(b.height)) return { field: positive(b.width) ? 'h' : 'w', text: 'Enter a width and a height.', blocking: true };
  if (b.quantity === null && job.goal.kind !== 'list') return { field: 'q', text: 'Enter how many boards you have.', blocking: true };
  if (b.quantity !== null && !(Number.isInteger(b.quantity) && b.quantity >= 1)) return { field: 'q', text: 'Enter how many boards you have, 1 or more.', blocking: true };
  const t = job.settings.edgeTrim || 0;
  if (b.width - 2 * t <= 0 || b.height - 2 * t <= 0) return { field: 'w', text: 'The edge trim leaves nothing of this board.', blocking: true };
  return null;
}

// A row with no sizes at all is left out of the job, so adding a row never blocks the result.
export function pieceIssue(job: Job, p: Part): Issue | null {
  if (isBlank(p)) return null;
  if (!positive(p.width) || !positive(p.height)) return { field: positive(p.width) ? 'h' : 'w', text: 'Enter a width and a height.', blocking: true };
  if (!(Number.isInteger(p.quantity) && p.quantity! >= 0)) {
    return { field: 'q', text: `Enter a whole-number ${M.quantityLabel(job.goal).toLowerCase()}, 0 or more.`, blocking: true };
  }
  const boards = usableBoards(job);
  if (!boards.length) return null;
  const asIs = boards.some((b) => p.width! <= b.w && p.height! <= b.h);
  const turned = boards.some((b) => p.height! <= b.w && p.width! <= b.h);
  if (asIs || (turned && p.rotate)) return null;
  if (turned) return { field: 'rot', text: 'Only fits turned 90°. Allow rotating, or check the size.', blocking: false };
  const big = boards.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
  const trimmed = job.settings.edgeTrim > 0 ? ' after trim' : '';
  return { field: 'w', text: `Too big for every board. The largest is ${fmt(job, big.w)} × ${fmt(job, big.h)} ${unitLabel(job)}${trimmed}.`, blocking: false };
}

/** Every row's issue, keyed by board or part id. */
export function rowIssues(job: Job): Map<string, Issue> {
  const out = new Map<string, Issue>();
  for (const b of job.boards) {
    const issue = boardIssue(job, b);
    if (issue) out.set(b.id, issue);
  }
  for (const p of job.parts) {
    const issue = pieceIssue(job, p);
    if (issue) out.set(p.id, issue);
  }
  return out;
}

/** The first thing that stops a run, worded for the status line, or null when the job can run. */
export function blockingIssue(job: Job): string | null {
  for (const [i, b] of job.boards.entries()) {
    const issue = boardIssue(job, b);
    if (issue) return `${job.boards.length > 1 ? `Board ${i + 1}` : 'Board'}: ${issue.text}`;
  }
  if (!job.parts.some((p) => !isBlank(p))) return 'Add a piece with a width and a height.';
  for (const p of job.parts) {
    const issue = pieceIssue(job, p);
    if (issue?.blocking) return `${pieceName(job, p)}: ${issue.text}`;
  }
  return null;
}

export function ratioHint(job: Job) {
  const named = job.parts.filter((p) => (p.quantity ?? 0) > 0).slice(0, 4).map((p) => `${p.quantity} ${pieceName(job, p)}`);
  return named.length > 1 ? ` One set is ${named.join(', ')}${job.parts.length > 4 ? ', and so on' : ''}.` : '';
}
