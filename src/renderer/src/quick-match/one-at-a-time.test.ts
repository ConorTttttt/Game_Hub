import { expect, it } from 'vitest';
import { oneAtATime } from './one-at-a-time.js';

it('runs tasks one after the other, also after one that failed', async () => {
  const run = oneAtATime();
  const log: string[] = [];
  const task =
    (name: string, fails = false) =>
    async () => {
      log.push(`${name} starts`);
      await Promise.resolve();
      log.push(`${name} ends`);
      if (fails) throw new Error(name);
      return name;
    };
  const [a, b] = [run(task('a', true)), run(task('b'))];
  await expect(a).rejects.toThrow('a');
  await expect(b).resolves.toBe('b');
  expect(log).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
});
