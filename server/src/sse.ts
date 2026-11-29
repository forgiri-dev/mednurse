/**
 * Server-Sent Events bus. Channels are per patient:
 *   elder:<id>      the elder's phone (reminders, prompts)
 *   caregiver:<id>  dashboards watching that patient
 *   admin           the admin panel (every change, every patient)
 */
import type { Response } from 'express';

export const elderChannel = (patientId: number) => `elder:${patientId}`;
export const caregiverChannel = (patientId: number) => `caregiver:${patientId}`;
export const ADMIN_CHANNEL = 'admin';

export interface BusEvent {
  channel: string;
  event: string;
  data: unknown;
}

export class EventBus {
  private clients = new Map<string, Set<Response>>();
  private heartbeat: NodeJS.Timeout | undefined;
  /** Called when an elder phone connects or disconnects. */
  onElderPresence?: (patientId: number, connected: number) => void;

  private set(channel: string): Set<Response> {
    let s = this.clients.get(channel);
    if (!s) {
      s = new Set();
      this.clients.set(channel, s);
    }
    return s;
  }

  attach(channel: string, res: Response): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const set = this.set(channel);
    set.add(res);
    const elder = channel.startsWith('elder:') ? Number(channel.slice(6)) : null;
    if (elder !== null) this.onElderPresence?.(elder, set.size);
    res.on('close', () => {
      set.delete(res);
      if (elder !== null) this.onElderPresence?.(elder, set.size);
    });
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.ping(), 25_000);
      this.heartbeat.unref();
    }
  }

  send(channel: string, event: string, data: unknown = {}): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients.get(channel) ?? []) res.write(payload);
  }

  /** Tell dashboards watching this patient, and the admin panel, to refetch. */
  changed(patientId: number, reason: string): void {
    this.send(caregiverChannel(patientId), 'update', { reason });
    this.send(ADMIN_CHANNEL, 'update', { patientId, reason });
  }

  /** A change not tied to one patient (caregiver accounts, links). */
  adminChanged(reason: string): void {
    this.send(ADMIN_CHANNEL, 'update', { reason });
  }

  count(channel: string): number {
    return this.clients.get(channel)?.size ?? 0;
  }

  /** Close every stream on a channel (for example when a patient is deleted). */
  closeChannel(channel: string): void {
    for (const res of this.clients.get(channel) ?? []) res.end();
    this.clients.delete(channel);
  }

  private ping(): void {
    for (const set of this.clients.values()) for (const res of set) res.write(': ping\n\n');
  }
}
