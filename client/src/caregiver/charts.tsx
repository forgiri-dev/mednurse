/**
 * Two small charts: 7-day adherence bars (one series, one hue) and a 14-day mood
 * strip (each day labelled in words, so meaning never depends on colour alone).
 * Every mark has a hover/focus tooltip, and a table view sits underneath.
 */
import { useState } from 'react';
import { fmtDate, fmtTime, fmtWeekday } from '../api.ts';
import type { Mood } from './types.ts';

interface Day { date: string; taken: number; total: number }

const dayTs = (date: string) => new Date(`${date}T12:00:00+05:30`).getTime();

export function AdherenceBars({ days }: { days: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320;
  const H = 120;
  const gap = 8;
  const bw = (W - gap * (days.length - 1)) / days.length;
  return (
    <figure className="chart">
      <div className="chart-plot" style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label="Doses taken per day, last 7 days">
          {[0, 50, 100].map((p) => (
            <line key={p} x1={0} x2={W} y1={H - (H * p) / 100} y2={H - (H * p) / 100} className="grid" />
          ))}
          {days.map((d, i) => {
            const pct = d.total ? d.taken / d.total : 0;
            const h = d.taken ? Math.max(6, H * pct) : 0;
            const x = i * (bw + gap);
            return (
              <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}>
                {/* Hit target bigger than the bar. */}
                <rect x={x} y={0} width={bw} height={H} fill="transparent" />
                {h > 0 && (
                  <path className={`bar ${hover === i ? 'bar-hover' : ''}`}
                    d={`M${x},${H} v${-(h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${h - 4} z`} />
                )}
                <text x={x + bw / 2} y={H + 16} textAnchor="middle" className="axis">{fmtWeekday(dayTs(d.date))}</text>
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div className="tooltip" style={{ left: `${((hover + 0.5) / days.length) * 100}%` }}>
            <strong>{fmtDate(dayTs(days[hover].date))}</strong>
            <span>{days[hover].total ? `${days[hover].taken} of ${days[hover].total} doses taken` : 'No doses due yet'}</span>
          </div>
        )}
      </div>
      <details className="table-view">
        <summary>Table view</summary>
        <table><thead><tr><th>Day</th><th>Taken</th><th>Due</th></tr></thead>
          <tbody>{days.map((d) => <tr key={d.date}><td>{fmtDate(dayTs(d.date))}</td><td>{d.taken}</td><td>{d.total}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

const MOOD_WORD: Record<Mood['label'], string> = { good: 'Good', okay: 'Okay', low: 'Low' };

export function MoodStrip({ moods, now }: { moods: Mood[]; now: number }) {
  const [hover, setHover] = useState<string | null>(null);
  // Latest mood per IST day, for the last 14 days.
  const byDay = new Map<string, Mood>();
  for (const m of moods) byDay.set(new Date(m.created_at + 330 * 60000).toISOString().slice(0, 10), m);
  const days = Array.from({ length: 14 }, (_, i) => {
    const ts = now - (13 - i) * 86400000;
    const key = new Date(ts + 330 * 60000).toISOString().slice(0, 10);
    return { key, ts, mood: byDay.get(key) };
  });
  const hovered = days.find((d) => d.key === hover);
  return (
    <figure className="chart">
      <div className="mood-strip" style={{ position: 'relative' }}>
        {days.map((d) => (
          <button key={d.key} type="button" className={`mood-day mood-${d.mood?.label ?? 'none'}`}
            onMouseEnter={() => setHover(d.key)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(d.key)} onBlur={() => setHover(null)}
            aria-label={`${fmtDate(d.ts)}: ${d.mood ? `${MOOD_WORD[d.mood.label]}, she said "${d.mood.text}"` : 'no check-in'}`}>
            <span className="mood-word">{d.mood ? MOOD_WORD[d.mood.label] : '–'}</span>
            <span className="mood-date">{fmtDate(d.ts)}</span>
          </button>
        ))}
        {hovered && (
          <div className="tooltip" style={{ left: `${((days.indexOf(hovered) % 7 + 0.5) / 7) * 100}%`, top: days.indexOf(hovered) >= 7 ? '50%' : '-8px' }}>
            <strong>{fmtDate(hovered.ts)}{hovered.mood ? ` · ${fmtTime(hovered.mood.created_at)}` : ''}</strong>
            <span>{hovered.mood ? `${MOOD_WORD[hovered.mood.label]}: “${hovered.mood.text}”` : 'No check-in'}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
