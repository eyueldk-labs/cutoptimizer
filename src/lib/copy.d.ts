import type { Problem } from './model.js';
import type { Result } from './solver.js';

export function toTsv(result: Result, problem: Problem): string;
export function toHtmlTable(result: Result, problem: Problem): string;
export function cutListText(result: Result, problem: Problem): string;
