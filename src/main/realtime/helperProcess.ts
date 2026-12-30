// One running realtime helper: spawn, request and reply, data in and out.
// Plain Node, so tests run it without Electron.

import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

import { createFrameReader, encodeFrame, FRAME_KIND, type FrameKind } from './frames';

export interface HelperAddress {
  /** The iroh endpoint id, 64 hex digits. */
  id: string;
  /** `relay:<url>` and `ip:<address>` tokens, separated by spaces. */
  address: string;
}

export interface HelperEvents {
  onData(session: number, kind: FrameKind, body: Uint8Array): void;
  onEvent(session: number, event: Record<string, unknown>): void;
  onExit(reason: string): void;
  onLog(line: string): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(e: Error): void;
}

export class HelperProcess {
  private readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private exited = false;

  constructor(
    binary: string,
    private readonly events: HelperEvents,
  ) {
    // The helper gets none of the hub's environment, except the variable that
    // Windows needs to load its socket library.
    const { SystemRoot } = process.env;
    const env = SystemRoot ? { SystemRoot } : {};
    this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'], env });
    this.child.stdout.on(
      'data',
      createFrameReader(({ kind, session, body }) => {
        if (kind === FRAME_KIND.control) this.onControl(session, body);
        else this.events.onData(session, kind as FrameKind, body);
      }),
    );
    this.child.stderr.on('data', (b: Buffer) => this.events.onLog(b.toString('utf8').trimEnd()));
    this.child.stdin.on('error', () => undefined);
    this.child.once('error', (e) => this.end(e.message));
    this.child.once('exit', (code, signal) => this.end(`exited (${signal ?? code})`));
  }

  get alive(): boolean {
    return !this.exited;
  }

  request(session: number, op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (this.exited) return Promise.reject(new Error('The realtime helper is not running'));
    const id = this.nextId++;
    const body = Buffer.from(JSON.stringify({ ...args, id, op }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(encodeFrame(FRAME_KIND.control, session, body));
    });
  }

  send(session: number, kind: FrameKind, body: Uint8Array): void {
    if (!this.exited) this.child.stdin.write(encodeFrame(kind, session, body));
  }

  /** Ends the helper by closing its input; it leaves its peers before it exits. */
  stop(): void {
    this.child.stdin.end();
  }

  private onControl(session: number, body: Uint8Array): void {
    const message = JSON.parse(Buffer.from(body).toString('utf8')) as Record<string, unknown>;
    if (typeof message.id !== 'number') return this.events.onEvent(session, message);
    const waiter = this.pending.get(message.id);
    this.pending.delete(message.id);
    if (typeof message.error === 'string') waiter?.reject(new Error(message.error));
    else waiter?.resolve(message.ok);
  }

  private end(reason: string): void {
    if (this.exited) return;
    this.exited = true;
    for (const p of this.pending.values()) p.reject(new Error(`The realtime helper ${reason}`));
    this.pending.clear();
    this.events.onExit(reason);
  }
}
