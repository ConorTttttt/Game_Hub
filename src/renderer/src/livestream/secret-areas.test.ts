import { describe, expect, it } from 'vitest';

import { SecretAreas } from './secret-areas';

const area = (x: number) => ({ x, y: 0.5, width: 0.1, height: 0.1 });
const covered = (areas: SecretAreas, now: number) =>
  areas.at(now)?.map(({ x }) => Math.round(x * 100) / 100 + 0.01);

describe('SecretAreas', () => {
  it('shows nothing before the first report, and nothing once the game is silent', () => {
    const areas = new SecretAreas();
    expect(areas.at(0)).toBeUndefined();
    areas.take([], 100);
    expect(areas.at(200)).toEqual([]);
    expect(areas.at(4000)).toBeUndefined();
  });

  it('covers the old place and the new one while a secret moves', () => {
    const areas = new SecretAreas();
    areas.take([area(0.1)], 0);
    areas.take([area(0.4)], 2000);
    expect(covered(areas, 2100)).toHaveLength(2);
    expect(covered(areas, 2700)).toHaveLength(1);
  });

  it('keeps covering a removed secret until pictures of it have passed', () => {
    const areas = new SecretAreas();
    areas.take([area(0.1)], 0);
    areas.take([], 1000);
    expect(areas.at(1500)).toHaveLength(1);
    expect(areas.at(1700)).toHaveLength(0);
  });

  it('covers a little more than the element', () => {
    const areas = new SecretAreas();
    areas.take([area(0.1)], 0);
    const [{ x, width }] = areas.at(1)!;
    expect(x).toBeLessThan(0.1);
    expect(x + width).toBeGreaterThan(0.2);
  });
});
