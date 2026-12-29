import { describe, expect, it } from 'vitest';
import { parseKeyCode, PushToTalk } from './pushToTalk';

function setup() {
  const events: boolean[] = [];
  const ptt = new PushToTalk((held) => events.push(held));
  return { events, ptt };
}

describe('PushToTalk', () => {
  it('reports the key going down and up once, without repeats', () => {
    const { events, ptt } = setup();
    ptt.watch('Backquote');
    ptt.keyInput({ type: 'keyDown', code: 'Backquote' });
    ptt.keyInput({ type: 'keyDown', code: 'Backquote' });
    ptt.keyInput({ type: 'keyUp', code: 'Backquote' });
    expect(events).toEqual([true, false]);
  });

  it('ignores other keys, and all keys while nothing is watched', () => {
    const { events, ptt } = setup();
    ptt.keyInput({ type: 'keyDown', code: 'Backquote' });
    ptt.watch('Backquote');
    ptt.keyInput({ type: 'keyDown', code: 'KeyA' });
    expect(events).toEqual([]);
  });

  it('releases when the focus is lost or the key changes while it is held', () => {
    const { events, ptt } = setup();
    ptt.watch('Backquote');
    ptt.keyInput({ type: 'keyDown', code: 'Backquote' });
    ptt.release();
    ptt.keyInput({ type: 'keyDown', code: 'Backquote' });
    ptt.watch(null);
    expect(events).toEqual([true, false, true, false]);
  });

  it('accepts only key codes', () => {
    expect(parseKeyCode(null)).toBeNull();
    expect(parseKeyCode('ControlRight')).toBe('ControlRight');
    expect(() => parseKeyCode({})).toThrow();
    expect(() => parseKeyCode('')).toThrow();
  });
});
