import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { geoAlbersUsa, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { FeatureCollection, Geometry } from 'geojson';
import type { CountryColorState } from '../../types';
import { getDataset } from '../../lib/dataset';
import { MAP, STATE_FILL } from '../../lib/mapTheme';
import type { MapPadding } from '../ui/Stage';

interface UsStatesMapProps {
  colorMap?: Record<string, CountryColorState>;
  currentId?: string | null;
  focusToken?: number;
  // Locate mode: clicks on a state resolve to its id. When set, states get a
  // hover highlight and a pointer cursor.
  onLocateClick?: (id: string) => void;
  onReady?: () => void;
  onTargetReady?: (token: number) => void;
  padding?: MapPadding;
}

interface StateShape {
  id: string;
  name: string;
  d: string;
  bounds: [[number, number], [number, number]];
}

const VIEW_W = 975;
const VIEW_H = 610;

let topologyPromise: Promise<StateShape[]> | null = null;

function loadStateShapes(): Promise<StateShape[]> {
  if (!topologyPromise) {
    topologyPromise = fetch('/us-states-10m.json')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then((res) => res.json() as Promise<any>)
      .then((topo) => {
        const fc = feature(topo, topo.objects.states) as unknown as
          FeatureCollection<Geometry, { name: string }>;

        // Map full state names → our dataset ids (postal codes).
        const nameToId = new Map(
          getDataset('us-states').entries.map((s) => [s.name.toLowerCase(), s.id]),
        );

        const projection = geoAlbersUsa().fitSize([VIEW_W, VIEW_H], fc);
        const path = geoPath(projection);

        const shapes: StateShape[] = [];
        for (const f of fc.features) {
          const id = nameToId.get((f.properties?.name ?? '').toLowerCase());
          if (!id) continue; // skip DC / territories not in our dataset
          const d = path(f);
          const bounds = path.bounds(f);
          if (!d) continue;
          shapes.push({ id, name: f.properties.name, d, bounds });
        }
        return shapes;
      })
      .catch(() => [] as StateShape[]);
  }
  return topologyPromise;
}

export const UsStatesMap = memo(function UsStatesMap({
  colorMap = {},
  currentId = null,
  focusToken = 0,
  onLocateClick,
  onReady,
  onTargetReady,
  padding,
}: UsStatesMapProps) {
  const [shapes, setShapes] = useState<StateShape[] | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const onReadyRef = useRef(onReady);
  const onTargetReadyRef = useRef(onTargetReady);
  const readyNotifiedRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onReadyRef.current = onReady;
    onTargetReadyRef.current = onTargetReady;
  }, [onReady, onTargetReady]);

  useEffect(() => {
    let cancelled = false;
    loadStateShapes().then((s) => {
      if (!cancelled) setShapes(s);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => () => {
    if (settleTimerRef.current != null) window.clearTimeout(settleTimerRef.current);
  }, []);

  const shapeById = useMemo(() => {
    const map = new Map<string, StateShape>();
    for (const s of shapes ?? []) map.set(s.id, s);
    return map;
  }, [shapes]);

  // Compute the SVG group transform that zooms toward the active state.
  const transform = useMemo(() => {
    const current = currentId ? shapeById.get(currentId) : null;
    if (!current) return 'translate(0px, 0px) scale(1)';
    const [[x0, y0], [x1, y1]] = current.bounds;
    const dx = Math.max(x1 - x0, 1);
    const dy = Math.max(y1 - y0, 1);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    // Fill about a quarter of the view so the neighbours stay recognisable, and
    // never pan past the edge of the country into empty sea.
    const scale = Math.max(1, Math.min(7, 0.28 / Math.max(dx / VIEW_W, dy / VIEW_H)));
    const tx = Math.min(0, Math.max(VIEW_W * (1 - scale), VIEW_W / 2 - scale * cx));
    const ty = Math.min(0, Math.max(VIEW_H * (1 - scale), VIEW_H / 2 - scale * cy));
    return `translate(${tx}px, ${ty}px) scale(${scale})`;
  }, [currentId, shapeById]);

  // Answering opens as soon as the highlight shows (mirrors GlobeMap).
  useEffect(() => {
    if (!shapes) return;
    if (settleTimerRef.current != null) window.clearTimeout(settleTimerRef.current);

    const token = focusToken;
    settleTimerRef.current = window.setTimeout(() => {
      if (!readyNotifiedRef.current) {
        readyNotifiedRef.current = true;
        onReadyRef.current?.();
      }
      onTargetReadyRef.current?.(token);
    }, 0);
  }, [focusToken, shapes, currentId]);

  // Paint the active state last so its outline isn't clipped by neighbours.
  const ordered = useMemo(() => {
    if (!shapes) return null;
    const active = shapes.filter((s) => colorMap[s.id] === 'current' || colorMap[s.id] === 'teaching');
    return [...shapes.filter((s) => !active.includes(s)), ...active];
  }, [shapes, colorMap]);

  return (
    <div
      className="absolute inset-0"
      style={{
        background: MAP.sea,
        padding: padding && `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
      }}
    >
      {ordered ? (
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="h-full w-full overflow-visible" role="img" aria-label="Map of the United States">
          <g style={{ transition: 'transform 0.5s cubic-bezier(0.22, 0.61, 0.36, 1)', transform }}>
            {ordered.map((s) => {
              const state = colorMap[s.id] ?? 'default';
              const active = state === 'current' || state === 'teaching';
              const hovered = Boolean(onLocateClick) && hoveredId === s.id && state === 'default';
              return (
                <path
                  key={s.id}
                  d={s.d}
                  fill={hovered ? MAP.hover : STATE_FILL[state]}
                  stroke={active ? MAP.targetEdge : MAP.border}
                  strokeWidth={active ? 2.5 : 1.2}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  onClick={onLocateClick ? () => onLocateClick(s.id) : undefined}
                  onMouseEnter={onLocateClick ? () => setHoveredId(s.id) : undefined}
                  onMouseLeave={onLocateClick ? () => setHoveredId((prev) => (prev === s.id ? null : prev)) : undefined}
                  style={{ cursor: onLocateClick ? 'pointer' : undefined }}
                />
              );
            })}
          </g>
        </svg>
      ) : (
        <div className="flex h-full items-center justify-center gap-3"><span className="spinner" /> Getting the map ready</div>
      )}
    </div>
  );
});
