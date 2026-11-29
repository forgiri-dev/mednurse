/**
 * Server-Sent Events bus. The elder app and the caregiver dashboard each keep one
 * EventSource open; the server pushes reminders, prompts and "something changed".
 */
import type { Response } from 'express';

export type Channel = 'elder' | 'caregiver';

export interface BusEvent {
  channel: Channel;
  event: string;
  data: unknown;
}

export class EventBus {
  private clients = new Map<Channel, Set<Response>>([['elder', new Set()], ['caregiver', new Set()]]);
  private heartbeat: NodeJS.Timeout | undefined;
  /** Every event sent, kept for tests. */
  readonly history: BusEvent[] = [];
  /** Called when an elder client connects or disconnects. */
  onElderPresence?: (connected: number) => void;

  private keepHistory: boolean;

  constructor(keepHistory = false) {
    this.keepHistory = keepHistory;
  }

  attach(channel: Channel, res: Response): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const set = this.clients.get(channel)!;
    set.add(res);
    if (channel === 'elder') this.onElderPresence?.(set.size);
    res.on('close', () => {
      set.delete(res);
      if (channel === 'elder') this.onElderPresence?.(set.size);
    });
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.ping(), 25_000);
      this.heartbeat.unref();
    }
  }

  send(channel: Channel, event: string, data: unknown = {}): void {
    if (this.keepHistory) this.history.push({ channel, event, data });
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients.get(channel)!) res.write(payload);
  }

  /** Tell the dashboard to refetch. */
  changed(reason: string): void {
    this.send('caregiver', 'update', { reason });
  }

  count(channel: Channel): number {
    return this.clients.get(channel)!.size;
  }

  private ping(): void {
    for (const set of this.clients.values()) for (const res of set) res.write(': ping\n\n');
  }
}
