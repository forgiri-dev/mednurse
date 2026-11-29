/**
 * Injectable clock. The scheduler and every timestamp go through it, so the demo
 * can "advance 30 minutes" and tests can control time exactly.
 */
export interface Clock {
  now(): number;
}

export class OffsetClock implements Clock {
  private offset = 0;

  now(): number {
    return Date.now() + this.offset;
  }

  advance(ms: number): void {
    this.offset += ms;
  }

  reset(): void {
    this.offset = 0;
  }

  get offsetMs(): number {
    return this.offset;
  }
}

export class FakeClock implements Clock {
  private t: number;

  constructor(t: number) {
    this.t = t;
  }

  now(): number {
    return this.t;
  }

  set(t: number): void {
    this.t = t;
  }

  advance(ms: number): void {
    this.t += ms;
  }
}
