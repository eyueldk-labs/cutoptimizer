import type { Problem } from './model.js';
import type { Result } from './solver.js';

export type ExportFormat = 'png' | 'pdf' | 'csv';

export function exportName(result: Result, problem: Problem, ext: string, date?: Date): string;
export function toCsv(result: Result, problem: Problem): string;
export function toPng(result: Result, problem: Problem): Promise<Blob>;
export function toPdf(result: Result, problem: Problem, options?: { date?: Date }): Uint8Array;
