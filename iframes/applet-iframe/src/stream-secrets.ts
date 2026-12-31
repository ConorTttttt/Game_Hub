import { STREAM_HIDE_ATTRIBUTE, type ViewArea } from '@theweave/api';

/** The host streams only while it keeps hearing from the view. */
const HEARTBEAT_MS = 1000;

function secretAreas(): ViewArea[] {
  const { innerWidth, innerHeight } = window;
  return [...document.querySelectorAll(`[${STREAM_HIDE_ATTRIBUTE}]`)]
    .map((element) => element.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0)
    .map(({ x, y, width, height }) => ({
      x: x / innerWidth,
      y: y / innerHeight,
      width: width / innerWidth,
      height: height / innerHeight,
    }));
}

/**
 * Tells the host where the secrets of the game are, in every frame in which
 * they moved, for as long as the host streams this view.
 */
export function reportStreamSecrets(
  report: (areas: ViewArea[]) => Promise<unknown>,
): (live: boolean) => void {
  let live = false;
  let last = '';
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const send = (always: boolean) => {
    const areas = secretAreas();
    const text = JSON.stringify(areas);
    if (!always && text === last) return;
    last = text;
    report(areas).catch((e) => console.warn('Reporting the hidden areas failed', e));
  };
  const everyFrame = () => {
    if (!live) return;
    send(false);
    requestAnimationFrame(everyFrame);
  };
  const changes = new MutationObserver(() => send(false));

  return (nowLive) => {
    if (nowLive === live) return;
    live = nowLive;
    clearInterval(heartbeat);
    changes.disconnect();
    if (!live) return;
    send(true);
    heartbeat = setInterval(() => send(true), HEARTBEAT_MS);
    // A new secret is reported before the browser paints it.
    changes.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [STREAM_HIDE_ATTRIBUTE, 'class', 'style', 'hidden'],
    });
    requestAnimationFrame(everyFrame);
  };
}
