/** The paper, in its own units. Every screen scales it to fit. */
export const PAPER_WIDTH = 1000;
export const PAPER_HEIGHT = 700;

export const COLORS = [
  '#1b1b1f',
  '#7a7f87',
  '#ffffff',
  '#e5383b',
  '#f77f00',
  '#ffcf33',
  '#38a34a',
  '#22b8cf',
  '#2f6fed',
  '#8e44ec',
  '#f06cab',
  '#8a5a34',
] as const;
export const SIZES = [6, 14, 30, 60] as const;

const MAX_COORDS_PER_OP = 2000;
export const MAX_OPS = 20_000;

/** One step of a drawing. Points are flat: x, y, x, y. */
export type Op =
  | { k: 'start'; color: number; size: number; at: number[] }
  | { k: 'more'; at: number[] }
  | { k: 'undo' }
  | { k: 'clear' };

export interface Stroke {
  color: number;
  size: number;
  at: number[];
}

export function isOp(value: unknown): value is Op {
  if (typeof value !== 'object' || value === null) return false;
  const op = value as Record<string, unknown>;
  if (op.k === 'undo' || op.k === 'clear') return true;
  if (op.k === 'start' && !(isIndex(op.color, COLORS.length) && isIndex(op.size, SIZES.length)))
    return false;
  return (
    (op.k === 'start' || op.k === 'more') &&
    Array.isArray(op.at) &&
    op.at.length >= 2 &&
    op.at.length <= MAX_COORDS_PER_OP &&
    op.at.length % 2 === 0 &&
    op.at.every((n) => typeof n === 'number' && n >= -200 && n <= PAPER_WIDTH + 200)
  );
}

function isIndex(value: unknown, length: number): boolean {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;
}

/** A drawing as the list of steps that made it, so a player who missed some can be sent the rest. */
export class Drawing {
  readonly ops: Op[] = [];
  strokes: Stroke[] = [];
  /** Changes when something other than a longer or new stroke happened. */
  redraws = 0;
  private cleared: Stroke[] | undefined;
  private readonly early = new Map<number, Op>();

  add(op: Op): void {
    this.ops.push(op);
    switch (op.k) {
      case 'start':
        this.strokes.push({ color: op.color, size: op.size, at: [...op.at] });
        this.cleared = undefined;
        break;
      case 'more':
        this.strokes.at(-1)?.at.push(...op.at);
        break;
      case 'undo':
        if (this.cleared) {
          this.strokes = this.cleared;
          this.cleared = undefined;
        } else this.strokes.pop();
        this.redraws++;
        break;
      case 'clear':
        if (this.strokes.length) this.cleared = this.strokes;
        this.strokes = [];
        this.redraws++;
    }
  }

  /** Takes steps in any order, and keeps back those that follow a missing one. */
  receive(from: number, ops: Op[]): void {
    ops.forEach((op, i) => {
      const n = from + i;
      if (n >= this.ops.length && n < MAX_OPS) this.early.set(n, op);
    });
    for (;;) {
      const next = this.early.get(this.ops.length);
      if (!next) break;
      this.early.delete(this.ops.length);
      this.add(next);
    }
  }
}
