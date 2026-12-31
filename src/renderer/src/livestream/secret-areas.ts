import type { ViewArea } from '@theweave/api';

/** How long an area stays covered after the game moved or removed its secret. */
const LINGER_MS = 600;
/** Without news from the game for this long, where its secrets are is not known. */
const SILENCE_MS = 3500;
/** Covers rounded edges and glow around an element. */
const MARGIN = 0.006;

/**
 * Where the secrets of the game are in a captured picture. A picture and the
 * game's report about it arrive in any order, so an area is covered from its
 * report until some time after the last one that names it.
 */
export class SecretAreas {
  private reports: Array<{ at: number; areas: ViewArea[] }> = [];

  take(areas: ViewArea[], now: number): void {
    this.reports.push({ at: now, areas });
    // The newest report from before the window still held at its start.
    while (this.reports.length > 1 && this.reports[1].at < now - LINGER_MS) this.reports.shift();
  }

  /** The areas to cover, or undefined when the picture must not be shown at all. */
  at(now: number): ViewArea[] | undefined {
    const last = this.reports.at(-1);
    if (!last || now - last.at > SILENCE_MS) return undefined;
    const recent = this.reports.filter(
      (_, i) => (this.reports[i + 1]?.at ?? Infinity) >= now - LINGER_MS,
    );
    return recent.flatMap(({ areas }) => areas).map(withMargin);
  }
}

function withMargin({ x, y, width, height }: ViewArea): ViewArea {
  return {
    x: x - MARGIN,
    y: y - MARGIN,
    width: width + 2 * MARGIN,
    height: height + 2 * MARGIN,
  };
}
