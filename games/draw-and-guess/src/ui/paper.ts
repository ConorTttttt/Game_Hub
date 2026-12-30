import {
  COLORS,
  Drawing,
  PAPER_HEIGHT,
  PAPER_WIDTH,
  SIZES,
  type Op,
  type Stroke,
} from '../game/drawing';

/** Shows a drawing on a canvas, and turns the pointer into steps of a drawing. */
export class Paper {
  color = 0;
  size = 1;
  enabled = false;

  private readonly context: CanvasRenderingContext2D;
  private drawing = new Drawing();
  private redraws = 0;
  /** How many strokes, and how many numbers of the last one, are on the canvas. */
  private strokesShown = 0;
  private lastShown = 0;
  private stale = true;
  private pointer: number | undefined;
  private last: [number, number] = [0, 0];

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly onDraw: (op: Op) => void,
  ) {
    this.context = canvas.getContext('2d')!;
    new ResizeObserver(() => {
      const width = Math.round(canvas.clientWidth * devicePixelRatio);
      if (!width || width === canvas.width) return;
      canvas.width = width;
      canvas.height = Math.round((width * PAPER_HEIGHT) / PAPER_WIDTH);
      this.stale = true;
      this.show(this.drawing);
    }).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    for (const type of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(type, (e) => {
        if (e.pointerId === this.pointer) this.pointer = undefined;
      });
  }

  /** Adds only what is new, unless something was taken away. */
  show(drawing: Drawing): void {
    const { strokes } = drawing;
    if (this.stale || drawing !== this.drawing || drawing.redraws !== this.redraws) {
      this.context.fillStyle = '#ffffff';
      this.context.fillRect(0, 0, this.canvas.width, this.canvas.height);
      this.drawing = drawing;
      this.redraws = drawing.redraws;
      this.strokesShown = 0;
      this.lastShown = 0;
      this.stale = false;
    }
    for (let i = Math.max(0, this.strokesShown - 1); i < strokes.length; i++) {
      const stroke = strokes[i]!;
      const from = i < this.strokesShown ? this.lastShown : 0;
      if (from < stroke.at.length) this.line(stroke, from);
      this.lastShown = stroke.at.length;
    }
    this.strokesShown = strokes.length;
  }

  private line({ color, size, at }: Stroke, from: number): void {
    const { context } = this;
    const scale = this.canvas.width / PAPER_WIDTH;
    context.strokeStyle = COLORS[color]!;
    context.lineWidth = SIZES[size]! * scale;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    const start = Math.max(0, from - 2);
    context.moveTo(at[start]! * scale, at[start + 1]! * scale);
    for (let i = start; i < at.length; i += 2) context.lineTo(at[i]! * scale, at[i + 1]! * scale);
    context.stroke();
  }

  private at(e: PointerEvent): [number, number] {
    const box = this.canvas.getBoundingClientRect();
    const place = (value: number, max: number) =>
      Math.round(Math.min(max + 100, Math.max(-100, value)));
    return [
      place(((e.clientX - box.left) / box.width) * PAPER_WIDTH, PAPER_WIDTH),
      place(((e.clientY - box.top) / box.height) * PAPER_HEIGHT, PAPER_HEIGHT),
    ];
  }

  private down(e: PointerEvent): void {
    if (!this.enabled || e.button !== 0 || this.pointer !== undefined) return;
    this.pointer = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    this.last = this.at(e);
    this.onDraw({ k: 'start', color: this.color, size: this.size, at: this.last });
  }

  private move(e: PointerEvent): void {
    if (e.pointerId !== this.pointer) return;
    if (!this.enabled) {
      this.pointer = undefined;
      return;
    }
    const events = e.getCoalescedEvents?.() ?? [];
    const points: number[] = [];
    for (const event of events.length ? events : [e]) {
      const point = this.at(event);
      if (Math.hypot(point[0] - this.last[0], point[1] - this.last[1]) < 2) continue;
      points.push(...point);
      this.last = point;
    }
    if (points.length) this.onDraw({ k: 'more', at: points });
  }
}
