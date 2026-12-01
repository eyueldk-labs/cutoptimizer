import type { Goal, Part, Problem, Units } from './model.js';
import type { Cut, Placement, Result, Sheet } from './solver.js';

export type GoalKey = 'list' | 'ratio' | 'minimum';

export interface NamedPart extends Part {
  name: string;
  code: string;
}

export interface SheetGroup {
  sheet: Sheet;
  index: number;
  count: number;
  title: string;
  meta: string;
  used: number;
  legend: { part: NamedPart; count: number }[];
}

export interface PartRow {
  part: NamedPart;
  wanted: number;
  placed: number;
  short: boolean;
  note: string;
}

export interface ResultDescription {
  units: Units;
  parts: Map<string, NamedPart>;
  groups: SheetGroup[];
  rows: PartRow[];
  stats: [string, string][];
}

export interface PieceLabel {
  cx: number;
  cy: number;
  size: number;
  turned: boolean;
  lines: { text: string; dy: number; bold: boolean }[];
}

export interface Drawing {
  W: number;
  H: number;
  big: number;
  turned: boolean;
  stroke: number;
  view: { x: number; y: number; w: number; h: number };
  pieces: (Placement & { part: NamedPart; ink: string; label: PieceLabel | null })[];
  cuts: Cut[];
  dims: {
    size: number;
    lines: [number, number, number, number][];
    texts: { x: number; y: number; text: string; turned: boolean }[];
  };
}

export const WANTED_LABEL: Record<GoalKey, string>;
export function pieceCode(i: number): string;
export function textColor(hex: string): string;
export function goalKey(goal: Goal): GoalKey;
export function describeResult(result: Result, problem: Problem): ResultDescription;
export function sheetDrawing(sheet: Sheet, parts: Map<string, NamedPart>, units: Units, options?: { upright?: boolean }): Drawing;
export function describeCut(cut: Cut, units: Units, turned: boolean): string;
export function placementTable(result: Result, problem: Problem): string[][];
export const GOAL_NAME: Record<GoalKey, string>;
export function boardsLine(problem: Problem): string;
