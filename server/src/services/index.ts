/**
 * Integrations live behind these interfaces. The prototype ships mock versions
 * that write to the `outbox` table (so the dashboard can show what "was sent").
 * To go live, implement the interface (for example a Twilio or Exotel CallService,
 * a WhatsApp Business MessageService) and pass it to createServices().
 */
import type { DB } from '../db/db.ts';
import { insertOutbox } from '../db/repo.ts';
import type { Clock } from '../clock.ts';

export interface Recipient {
  name: string;
  phone: string;
}

export interface CallService {
  /** Start a call to a family member on behalf of a patient. Returns a reference for logging. */
  call(patientId: number, to: Recipient, reason: string): Promise<{ ok: boolean; ref: string }>;
}

export interface MessageService {
  send(patientId: number, channel: 'sms' | 'whatsapp', to: Recipient, body: string): Promise<void>;
}

export interface NewsService {
  headlines(count: number): Promise<string[]>;
}

export interface Track {
  id: string;
  title: string;
}

export interface MusicService {
  /** Pick a track. The query is her words ("Ram bhajan"), which a real service could search. */
  pick(query: string): Track;
  list(): Track[];
}

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number | null;
}

export interface LocationService {
  /** A shareable map link. OpenStreetMap is free and needs no key. */
  mapUrl(p: GeoPoint): string;
}

export interface Services {
  call: CallService;
  message: MessageService;
  news: NewsService;
  music: MusicService;
  location: LocationService;
}

// ---------------------------------------------------------------------------
// Mock implementations
// ---------------------------------------------------------------------------

export class MockCallService implements CallService {
  private db: DB;
  private clock: Clock;
  constructor(db: DB, clock: Clock) { this.db = db; this.clock = clock; }

  async call(patientId: number, to: Recipient, reason: string) {
    insertOutbox(this.db, patientId, 'call', `${to.name} (${to.phone})`, reason, this.clock.now());
    console.log(`[mock call] → ${to.name} ${to.phone}: ${reason}`);
    return { ok: true, ref: `mock-call-${this.clock.now()}` };
  }
}

export class MockMessageService implements MessageService {
  private db: DB;
  private clock: Clock;
  constructor(db: DB, clock: Clock) { this.db = db; this.clock = clock; }

  async send(patientId: number, channel: 'sms' | 'whatsapp', to: Recipient, body: string) {
    insertOutbox(this.db, patientId, channel, `${to.name} (${to.phone})`, body, this.clock.now());
    console.log(`[mock ${channel}] → ${to.name} ${to.phone}: ${body}`);
  }
}

/** Fixed demo headlines. Swap for RssNewsService (below) or any news API. */
export class MockNewsService implements NewsService {
  async headlines(count: number) {
    return [
      'Prayagraj mein aaj din bhar halki dhoop rahegi, shaam ko thandi hawa chalegi.',
      'Sangam par aaj subah bade utsaah se aarti hui.',
      'Doctor salah dete hain ki sardiyon mein garam paani peete rahein.',
      'Pension se judi jaankari ke liye bank ne naya helpline number shuru kiya.',
    ].slice(0, count);
  }
}

/** Reads <title> entries from any free RSS feed. Falls back to the mock on any error. */
export class RssNewsService implements NewsService {
  private url: string;
  private fallback = new MockNewsService();
  constructor(url: string) { this.url = url; }

  async headlines(count: number) {
    try {
      const res = await fetch(this.url, { signal: AbortSignal.timeout(3000) });
      const xml = await res.text();
      const titles = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)]
        .map((m) => m[1].trim())
        .filter(Boolean);
      return titles.length ? titles.slice(0, count) : this.fallback.headlines(count);
    } catch {
      return this.fallback.headlines(count);
    }
  }
}

/** Bundled tracks. The elder app synthesises these melodies in the browser (no audio files to license). */
export class MockMusicService implements MusicService {
  private tracks: Track[] = [
    { id: 'raghupati', title: 'Raghupati Raghav Raja Ram ki dhun' },
    { id: 'om-jai', title: 'Aarti ki dhun' },
    { id: 'shanti', title: 'Shant sangeet' },
  ];

  list() {
    return this.tracks;
  }

  pick(query: string) {
    const q = query.toLowerCase();
    if (/ram|raghu/.test(q)) return this.tracks[0];
    if (/aarti|jai/.test(q)) return this.tracks[1];
    // Rotate so she does not always hear the same one.
    return this.tracks[new Date().getMinutes() % this.tracks.length];
  }
}

export class OsmLocationService implements LocationService {
  mapUrl(p: GeoPoint) {
    const lat = p.lat.toFixed(5);
    const lng = p.lng.toFixed(5);
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  }
}

export function createServices(db: DB, clock: Clock, env: NodeJS.ProcessEnv = process.env): Services {
  return {
    call: new MockCallService(db, clock),
    message: new MockMessageService(db, clock),
    news: env.NEWS_RSS_URL ? new RssNewsService(env.NEWS_RSS_URL) : new MockNewsService(),
    music: new MockMusicService(),
    location: new OsmLocationService(),
  };
}
