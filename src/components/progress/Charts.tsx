import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { DayValue } from '../../lib/insights';

const W = 640;
const H = 190;
const PAD = { top: 22, right: 34, bottom: 26, left: 34 };
const INNER = { w: W - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };
const MARK = '#2477a0';

const dateLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// A round top for the axis that splits into two whole halves.
function niceMax(value: number): number {
  for (let scale = 1; ; scale *= 10) {
    for (const step of [2, 4, 6, 10, 20]) if (value <= step * scale) return step * scale;
  }
}

interface ChartProps {
  data: DayValue[];
  title: string; // read out, and heads the table
  unit: string; // "places", "reviews"
}

function Grid({ max }: { max: number }) {
  return [0, max / 2, max].map((tick) => {
    const y = PAD.top + INNER.h * (1 - tick / max);
    return (
      <g key={tick}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y} y2={y} stroke="var(--line)" strokeWidth={1} />
        <text x={PAD.left - 8} y={y + 5} textAnchor="end" className="chart-text">{tick}</text>
      </g>
    );
  });
}

function Tip({ x, y, value, label }: { x: number; y: number; value: string; label: string }) {
  return (
    <div className="chart-tip" style={{ left: `${Math.min(88, Math.max(12, (x / W) * 100))}%`, top: `${(y / H) * 100}%` }}>
      <strong>{value}</strong> {label}
    </div>
  );
}

function AsTable({ data, title, unit }: ChartProps) {
  return (
    <details className="chart-table">
      <summary>Show as a table</summary>
      <div>
        <table>
          <caption className="sr-only">{title}</caption>
          <thead><tr><th>Day</th><th>{unit[0].toUpperCase() + unit.slice(1)}</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.day}><td>{dateLabel(d.day)}</td><td>{d.value}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function TrendChart({ data, title, unit }: ChartProps) {
  const [active, setActive] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const last = data.length - 1;
  const x = (i: number) => PAD.left + (last === 0 ? INNER.w : (i / last) * INNER.w);
  const y = (v: number) => PAD.top + INNER.h * (1 - v / max);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join('');
  const point = active !== null ? data[active] : undefined;

  const track = (e: PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const at = (((e.clientX - box.left) / box.width) * W - PAD.left) / INNER.w;
    setActive(Math.max(0, Math.min(last, Math.round(at * last))));
  };

  return (
    <div>
      <div className="chart">
        <svg
          ref={ref}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${title}: ${data[0].value} on ${dateLabel(data[0].day)}, ${data[last].value} now.`}
          tabIndex={0}
          onPointerMove={track}
          onPointerDown={track}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onFocus={() => setActive((a) => a ?? last)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
            if (!step) return;
            e.preventDefault();
            setActive((a) => Math.max(0, Math.min(last, (a ?? last) + step)));
          }}
        >
          <Grid max={max} />
          <path d={`${line}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`} fill={MARK} opacity={0.1} />
          <path d={line} fill="none" stroke={MARK} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {active !== null && <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={y(0)} stroke="var(--line-strong)" />}
          <circle cx={x(active ?? last)} cy={y(data[active ?? last].value)} r={5} fill={MARK} stroke="#fff" strokeWidth={2} />
          {active === null && <text x={x(last) + 10} y={y(data[last].value) + 5} className="chart-text is-strong">{data[last].value}</text>}
          <text x={PAD.left} y={H - 6} className="chart-text">{dateLabel(data[0].day)}</text>
          <text x={W - PAD.right} y={H - 6} textAnchor="end" className="chart-text">Today</text>
        </svg>
        {point && <Tip x={x(active!)} y={y(point.value)} value={`${point.value} ${unit}`} label={dateLabel(point.day)} />}
      </div>
      <AsTable data={data} title={title} unit={unit} />
    </div>
  );
}

export function ColumnChart({ data, title, unit }: ChartProps) {
  const [active, setActive] = useState<number | null>(null);
  const top = Math.max(...data.map((d) => d.value), 1);
  const max = niceMax(top);
  const band = INNER.w / data.length;
  const width = Math.min(24, band - 2);
  const point = active !== null ? data[active] : undefined;
  const x = (i: number) => PAD.left + band * (i + 0.5);
  const y = (v: number) => PAD.top + INNER.h * (1 - v / max);

  return (
    <div>
      <div className="chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
          <Grid max={max} />
          {data.map((d, i) => {
            const h = y(0) - y(d.value);
            const r = Math.min(4, h);
            const left = x(i) - width / 2;
            return (
              <g key={d.day}>
                {h > 0 && (
                  <path
                    d={`M${left},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}v${h - r}z`}
                    fill={MARK}
                    opacity={active === null || active === i ? 1 : 0.55}
                  />
                )}
                <rect
                  x={x(i) - band / 2} y={PAD.top} width={band} height={INNER.h} fill="transparent"
                  tabIndex={0} role="img" aria-label={`${dateLabel(d.day)}: ${d.value} ${unit}`}
                  onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} onPointerLeave={() => setActive(null)}
                  onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                />
              </g>
            );
          })}
          <text x={x(0)} y={H - 6} textAnchor="middle" className="chart-text">Today</text>
          <text x={x(data.length - 1)} y={H - 6} textAnchor="middle" className="chart-text">{dateLabel(data[data.length - 1].day)}</text>
        </svg>
        {point && <Tip x={x(active!)} y={y(point.value)} value={`${point.value} ${unit}`} label={dateLabel(point.day)} />}
      </div>
      <AsTable data={data} title={title} unit={unit} />
    </div>
  );
}
