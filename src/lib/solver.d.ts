import type { Problem } from './model.js';

export interface Placement {
  partId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
}

export interface Cut {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  direction: 'horizontal' | 'vertical';
  offset: number;
  panel: { w: number; h: number };
  order: number;
}

export interface Sheet {
  boardId: string;
  width: number;
  height: number;
  placements: Placement[];
  cuts?: Cut[];
}

export type ResultStatus = 'ok' | 'partial' | 'infeasible';

export interface Result {
  status: ResultStatus;
  message: string;
  sheets: Sheet[];
  counts: Record<string, number>;
  sets?: number;
  efficiency: number;
  wasteArea: number;
  stoppedEarly: boolean;
  elapsedMs: number;
}

export interface Progress {
  fraction: number;
  message: string;
}

export function solve(problem: Problem, options?: { seed?: number; timeMs?: number; onProgress?: (p: Progress) => void }): Result;
