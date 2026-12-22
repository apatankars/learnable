import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { CountryColorState } from '../../types';
import { ATLAS, angularDistance, scaleForZoom, zoomForScale } from '../../lib/atlas';
import { getGlobe, setOutline } from '../../lib/globe';
import type { Globe } from '../../lib/globe';
import type { MapPadding } from '../ui/Stage';

interface GlobeMapProps {
  colorMap?: Record<string, CountryColorState>;
  currentId?: string | null;
  // Slowly turning backdrop: no controls, no target.
  decorative?: boolean;
  // Bump to move to currentId. Every bump ends in onTargetReady(token).
  focusToken?: number;
  // Locate mode: leave the camera alone, because moving it would give the
  // answer away.
  freezeFocus?: boolean;
  // Clicks resolve to a country id, or null for open sea.
  onLocateClick?: (id: string | null) => void;
  recenterToken?: number;
  onReady?: () => void;
  onTargetReady?: (token: number) => void;
  // Parts of the map covered by panels; the target is centred in what's left.
  padding?: MapPadding;
}

const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
const NO_COLORS: Record<string, CountryColorState> = {};
const FLY_MS = 750;
const BEACON_PX = 46;
const LOAD_TIMEOUT_MS = 12_000;
const TURN_DEGREES_PER_SECOND = 3;
const SLOW_FRAME_MS = 70;
const TURN_FRAME_MS = 33;

const isTargetState = (s?: CountryColorState) => s === 'current' || s === 'teaching';

type Point = { x: number; y: number };

// Resolve a click to a country. Tiny nations win over whatever surrounds them,
// and get a generous near-miss radius, so they are as fair to find as Brazil.
function countryAt({ map }: Globe, point: Point, touch: boolean): string | null {
  const at = (layer: string, pad = 0): string | null => {
    const area: [[number, number], [number, number]] = [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]];
    const hit = map.queryRenderedFeatures(area, { layers: [layer] })[0];
    return (hit?.properties?.id as string | undefined) ?? null;
  };

  const exact = at('land');
  const center = map.getCenter();
  const pxPerDegree = scaleForZoom(map.getZoom(), center.lat);
  if (exact && ATLAS[exact] && ATLAS[exact].extent * pxPerDegree < 28) return exact;

  const nearLand = exact ? null : at('land', touch ? 10 : 5);
  let nearest: string | null = null;
  // A dot reaches less far over land, or just off a coast, than in open water.
  let best = exact || nearLand ? (touch ? 16 : 11) : (touch ? 30 : 22);
  for (const [id, entry] of Object.entries(ATLAS)) {
    if (!entry.dots || entry.extent * pxPerDegree > 28) continue;
    for (const dot of entry.dots) {
      if (angularDistance(dot, [center.lng, center.lat]) > 80) continue;
      const p = map.project(dot);
      const distance = Math.hypot(p.x - point.x, p.y - point.y);
      if (distance < best) {
        best = distance;
        nearest = id;
      }
    }
  }
  return nearest ?? exact ?? nearLand ?? at('halo');
}

export const GlobeMap = memo(function GlobeMap({
  colorMap = NO_COLORS,
  currentId = null,
  decorative = false,
  focusToken = 0,
  freezeFocus = false,
  onLocateClick,
  recenterToken = 0,
  onReady,
  onTargetReady,
  padding = NO_PADDING,
}: GlobeMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [globe, setGlobe] = useState<Globe | null>(null);
  const [failed, setFailed] = useState(false);

  // Latest values for listeners that live as long as the map does.
  const latest = useRef({ padding, onReady, onTargetReady, onLocateClick, currentId, decorative, freezeFocus });
  useEffect(() => {
    latest.current = { padding, onReady, onTargetReady, onLocateClick, currentId, decorative, freezeFocus };
  });
  // Whether the current view is one we chose, rather than one the user made.
  const ownsCamera = useRef(true);
  const onCountry = useRef(false);

  // ── Borrow the shared map ──
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let live = true;
    let shared: Globe;
    try {
      shared = getGlobe();
    } catch {
      setFailed(true);
      latest.current.onReady?.();
      return;
    }
    host.prepend(shared.element);
    shared.element.style.opacity = '0'; // until the camera is in place
    shared.map.resize();
    const timeout = window.setTimeout(() => { if (live) setFailed(true); }, LOAD_TIMEOUT_MS);
    void shared.ready.then(() => {
      window.clearTimeout(timeout);
      if (!live) return;
      setFailed(false);
      setGlobe(shared);
      latest.current.onReady?.();
    });
    return () => {
      live = false;
      window.clearTimeout(timeout);
      shared.map.stop();
      if (shared.element.parentElement === host) shared.element.remove();
    };
  }, []);

  // ── Camera ──
  const moveTo = useCallback((shared: Globe, id: string | null, animate: boolean) => {
    const { map, element } = shared;
    const pad = latest.current.padding;
    const width = Math.max(160, element.clientWidth - pad.left - pad.right);
    const height = Math.max(160, element.clientHeight - pad.top - pad.bottom);
    const short = Math.min(width, height);
    const entry = id ? ATLAS[id] : undefined;

    const center: [number, number] = entry ? entry.c : [map.getCenter().lng, Math.max(-30, Math.min(35, map.getCenter().lat))];
    // Overview: the whole disc, filling most of the free space.
    const pxPerDegree = entry ? short / entry.span : (short * 0.57 * Math.PI) / 180;
    const camera = { center, zoom: zoomForScale(pxPerDegree, center[1]), padding: pad };

    ownsCamera.current = true;
    onCountry.current = Boolean(entry);
    if (animate) map.flyTo({ ...camera, duration: FLY_MS, curve: 1.2 });
    else map.jumpTo(camera);
  }, []);

  // In locate mode the camera must never give the answer away.
  const focusId = useCallback(() => (latest.current.freezeFocus ? null : latest.current.currentId), []);

  const hasMoved = useRef(false);
  useEffect(() => {
    if (!globe) return;
    // In locate mode only step back from a country we zoomed to ourselves.
    if (!freezeFocus || !hasMoved.current || (ownsCamera.current && onCountry.current)) {
      moveTo(globe, freezeFocus ? null : currentId, hasMoved.current);
      hasMoved.current = true;
      globe.element.style.opacity = '1';
    }
    // Answering opens as soon as the highlight is on screen; no need to wait
    // for the camera to land.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => latest.current.onTargetReady?.(focusToken));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [globe, currentId, focusToken, freezeFocus, moveTo]);

  useEffect(() => {
    if (globe && recenterToken) moveTo(globe, focusId(), true);
  }, [globe, recenterToken, moveTo, focusId]);

  useEffect(() => {
    if (!globe) return;
    const { map } = globe;
    // Only gestures carry an originalEvent.
    const onMoveStart = (e: { originalEvent?: unknown }) => { if (e.originalEvent) ownsCamera.current = false; };
    // Window resized or the on-screen keyboard opened: keep the target framed.
    const onResize = () => {
      if (ownsCamera.current && hasMoved.current) moveTo(globe, focusId(), false);
    };
    map.on('movestart', onMoveStart);
    map.on('resize', onResize);
    return () => {
      map.off('movestart', onMoveStart);
      map.off('resize', onResize);
    };
  }, [globe, moveTo, focusId]);

  // The panel grew or shrank: keep the target centred in what is left.
  const framed = useRef(padding);
  useEffect(() => {
    const before = framed.current;
    framed.current = padding;
    if (!globe || !hasMoved.current || !ownsCamera.current) return;
    const shift = Math.max(Math.abs(before.left - padding.left), Math.abs(before.top - padding.top), Math.abs(before.bottom - padding.bottom));
    if (shift > 24) moveTo(globe, focusId(), true);
  }, [globe, padding, moveTo, focusId]);

  // ── Colours ── Only what changed is sent to the GPU.
  const painted = useRef<Record<string, CountryColorState>>({});
  useEffect(() => {
    if (!globe) return;
    const { map } = globe;
    const before = painted.current;
    for (const id of new Set([...Object.keys(before), ...Object.keys(colorMap)])) {
      if (before[id] === colorMap[id] || !ATLAS[id]) continue;
      const s = colorMap[id] ?? 'default';
      for (const source of ['land', 'halos', 'dots']) map.setFeatureState({ source, id }, { s });
    }
    const outlined = (colors: Record<string, CountryColorState>) => new Set(
      Object.keys(colors).filter((id) => isTargetState(colors[id])).flatMap((id) => ATLAS[id]?.edges ?? []),
    );
    const was = outlined(before);
    const now = outlined(colorMap);
    if (was.size !== now.size || [...now].some((id) => !was.has(id))) void setOutline(map, now);
    painted.current = colorMap;
  }, [globe, colorMap]);

  // Hand the map back clean.
  useEffect(() => {
    if (!globe) return;
    return () => {
      for (const source of ['land', 'halos', 'dots']) globe.map.removeFeatureState({ source });
      void setOutline(globe.map, []);
      painted.current = {};
    };
  }, [globe]);

  // ── Beacon ── A fixed-size ring around targets too small to see.
  const beaconId = currentId && isTargetState(colorMap[currentId]) && ATLAS[currentId]?.dots ? currentId : null;
  useEffect(() => {
    if (!globe || !beaconId) return;
    const { map } = globe;
    const entry = ATLAS[beaconId];
    const element = document.createElement('div');
    element.className = 'beacon';
    element.innerHTML = '<i></i><i></i>';
    const marker = new maplibregl.Marker({ element, opacityWhenCovered: '0' }).setLngLat(entry.c).addTo(map);
    const size = Math.max(entry.extent, (entry.halo ?? 0) + (entry.halo ? entry.span * 0.044 : 0));
    const update = () => {
      element.classList.toggle('is-off', size * scaleForZoom(map.getZoom(), entry.c[1]) > BEACON_PX);
    };
    update();
    map.on('zoom', update);
    return () => {
      map.off('zoom', update);
      marker.remove();
    };
  }, [globe, beaconId]);

  // ── Clicking and hovering ──
  const clickable = Boolean(onLocateClick);
  useEffect(() => {
    if (!globe || !clickable) return;
    const { map } = globe;
    const canvas = map.getCanvas();
    let hovered: string | null = null;
    let frame = 0;

    const setHover = (id: string | null) => {
      if (id === hovered) return;
      for (const source of ['land', 'dots']) {
        if (hovered) map.setFeatureState({ source, id: hovered }, { hover: false });
        if (id) map.setFeatureState({ source, id }, { hover: true });
      }
      hovered = id;
      canvas.style.cursor = id ? 'pointer' : '';
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const touch = (e.originalEvent as PointerEvent).pointerType === 'touch' || matchMedia('(pointer: coarse)').matches;
      latest.current.onLocateClick?.(countryAt(globe, e.point, touch));
    };
    const onMove = (e: maplibregl.MapMouseEvent) => {
      const { point } = e;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const id = map.isMoving() ? null : countryAt(globe, point, false);
        setHover(id && ATLAS[id] ? id : null);
      });
    };
    const onLeave = () => { cancelAnimationFrame(frame); setHover(null); };

    map.on('click', onClick);
    const canHover = matchMedia('(hover: hover)').matches;
    if (canHover) {
      map.on('mousemove', onMove);
      map.on('mouseout', onLeave);
    }
    return () => {
      map.off('click', onClick);
      map.off('mousemove', onMove);
      map.off('mouseout', onLeave);
      onLeave();
    };
  }, [globe, clickable]);

  // ── Backdrop ──
  useEffect(() => {
    if (!globe || !decorative) return;
    const { map } = globe;
    map.scrollZoom.disable();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => { map.scrollZoom.enable(); };
    let last = performance.now();
    let previous = last;
    let slowFrames = 0;
    let frame = requestAnimationFrame(function turn(now) {
      // Turning is only decoration: give up on devices that can't keep pace.
      slowFrames = now - previous > SLOW_FRAME_MS ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      previous = now;
      if (slowFrames > 5) return;
      frame = requestAnimationFrame(turn); // paused by the browser in hidden tabs
      if (now - last < TURN_FRAME_MS) return;
      const step = Math.min(100, now - last) / 1000;
      last = now;
      if (map.isMoving()) return;
      const { lng, lat } = map.getCenter();
      map.jumpTo({ center: [lng - TURN_DEGREES_PER_SECOND * step, lat] });
    });
    return () => {
      cancelAnimationFrame(frame);
      map.scrollZoom.enable();
    };
  }, [globe, decorative]);

  const inset = currentId && isTargetState(colorMap[currentId]) ? ATLAS[currentId]?.inset : undefined;
  const zoomBy = (delta: number) => {
    if (!globe) return;
    ownsCamera.current = false;
    globe.map.easeTo({ zoom: globe.map.getZoom() + delta, duration: 220 });
  };

  return (
    <div ref={hostRef} className="globe">
      {failed && !globe && (
        <p className="globe-message">
          The globe can’t be drawn. Check your connection, turn on hardware acceleration in your
          browser settings, then reload.
        </p>
      )}
      {!decorative && (
        <div className="globe-corner">
          {inset && <Inset key={currentId} d={inset.d} km={inset.km} />}
          <div className="globe-controls">
            <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1)}><Glyph d="M12 5v14M5 12h14" /></button>
            <button type="button" aria-label="Zoom out" onClick={() => zoomBy(-1)}><Glyph d="M5 12h14" /></button>
            <button type="button" aria-label="Recenter" onClick={() => globe && moveTo(globe, currentId, true)}>
              <Glyph d="M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

// The shape of a country that is tiny at map scale, with a scale bar so its real
// size still registers.
function Inset({ d, km }: { d: string; km: number }) {
  const bar = useMemo(() => {
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
    return [...steps].reverse().find((s) => s <= km * 0.45) ?? steps[0];
  }, [km]);
  return (
    <figure className="inset">
      <svg viewBox="-4 -4 108 108" role="img" aria-label="Enlarged outline of the highlighted country">
        <path d={d} />
      </svg>
      <figcaption>
        <span style={{ width: `${(bar / km) * 92}%` }} />
        {bar < 1 ? `${bar * 1000} m` : `${bar} km`}
      </figcaption>
    </figure>
  );
}
