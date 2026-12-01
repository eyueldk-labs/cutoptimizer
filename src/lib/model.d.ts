export type Units = 'mm' | 'cm' | 'in';
export type CutStyle = 'guillotine' | 'free';

export interface UnitInfo {
  label: string;
  perMm: number;
  decimals: number;
  area: { label: string; perUnit2: number };
}

export interface Preset {
  label: string;
  mm: [number, number];
  in?: [number, number];
}

export interface Board {
  id: string;
  width: number | null;
  height: number | null;
  /** null means "as many as needed" and is only valid for the list goal. */
  quantity: number | null;
}

export interface Part {
  id: string;
  label: string;
  width: number | null;
  height: number | null;
  /** NaN while the field holds a non-whole number, null while it is empty. */
  quantity: number | null;
  rotate: boolean;
  color: string;
}

export interface Settings {
  units: Units;
  kerf: number;
  edgeTrim: number;
  cutStyle: CutStyle;
}

export type Goal =
  | { kind: 'list' }
  | { kind: 'maximize'; rule: 'ratio' }
  | { kind: 'maximize'; rule: 'minimum'; fillers: string[] };

export interface Job {
  boards: Board[];
  parts: Part[];
  settings: Settings;
  goal: Goal;
}

export interface Problem extends Job {
  settings: Settings & { effort?: 'fast' | 'thorough' };
}

export const UNITS: Record<Units, UnitInfo>;
export const PALETTE: readonly string[];
export const PRESETS: readonly Preset[];
export const LIMITS: { boards: number; parts: number; quantity: number; boardQuantity: number; size: number; label: number };

export function exampleState(): Job;
export function clearedState(previous?: Job): Job;
export function blankPart(parts: readonly Part[]): Part;
export function newId(prefix: string, items: readonly { id: string }[]): string;
export function nextColor(parts: readonly Part[]): string;
export function presetIndex(board: Board, units: Units): number;
export function presetSize(preset: Preset, units: Units): [number, number];
export function round(v: number, decimals: number): number;
export function formatNumber(v: number | null | undefined, units: Units): string;
export function convertUnits(state: Job, to: Units): Job;
export function quantityLabel(goal: Goal): string;
export function toProblem(state: Job): Job;
export function toSolverInput(state: Job): Problem;
export function sanitizeState(raw: unknown): Job | null;
export function encodeShare(state: Job): string;
export function decodeShare(hash: string | null | undefined): Job | null;
