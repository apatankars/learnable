import maplibregl from 'maplibre-gl';
import type { ExpressionSpecification, LineLayerSpecification, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ATLAS, zoomForScale } from './atlas';
import { MAP, STATE_FILL } from './mapTheme';

// One WebGL map for the whole app. Screens borrow it by moving its element into
// their own layout, so going from the menu into a game never reloads the globe.
// It draws only when something changes: a still globe costs nothing.
export interface Globe {
  map: maplibregl.Map;
  element: HTMLDivElement;
  ready: Promise<void>;
}

const EDGES_URL = '/atlas/edges.geojson';
const NOTHING: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const state: ExpressionSpecification = ['coalesce', ['feature-state', 's'], 'default'];
const isTarget: ExpressionSpecification = ['in', state, ['literal', ['current', 'teaching']]];

const fillByState = (fallback: string | ExpressionSpecification): ExpressionSpecification => [
  'match', state,
  ...Object.entries(STATE_FILL).filter(([key]) => key !== 'default').flat(),
  fallback,
] as unknown as ExpressionSpecification;

// Marker dots stand in for a nation until its land is big enough to see.
const DOT_UNTIL_PX = 11;
const untilLandIsVisible = [
  'interpolate', ['linear'], ['zoom'],
  ...Array.from({ length: 13 }, (_, i) => i - 3).flatMap((z) => [z, ['case', ['<', z, ['get', 'until']], 1, 0]]),
] as unknown as ExpressionSpecification;

function graticule(): GeoJSON.Feature {
  const lines: [number, number][][] = [];
  for (let lng = -180; lng < 180; lng += 15) {
    lines.push(Array.from({ length: 33 }, (_, i) => [lng, -80 + i * 5]));
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    lines.push(Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat]));
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } };
}

function dots(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: Object.entries(ATLAS).flatMap(([id, entry]) => (entry.dots ?? []).map((coordinates) => ({
      type: 'Feature' as const,
      properties: { id, until: zoomForScale(DOT_UNTIL_PX / entry.extent, entry.c[1]) },
      geometry: { type: 'Point' as const, coordinates },
    }))),
  };
}

const shoal = {
  type: 'line', source: 'edges', filter: ['get', 'coast'],
  paint: {
    'line-color': MAP.shoal,
    'line-width': ['interpolate', ['linear'], ['zoom'], 1, 3, 4, 12, 8, 26],
  },
} satisfies Omit<LineLayerSpecification, 'id'>;

const style = (): StyleSpecification => ({
  version: 8,
  projection: { type: 'globe' },
  sources: {
    graticule: { type: 'geojson', data: graticule() },
    land: { type: 'geojson', data: '/atlas/land.geojson', promoteId: 'id', maxzoom: 7, tolerance: 0.375 },
    edges: { type: 'geojson', data: EDGES_URL, maxzoom: 7, tolerance: 0.375 },
    // Only the outline being shown right now. Drawing it from `edges` would
    // push every border on Earth through the GPU two more times per frame.
    outline: { type: 'geojson', data: NOTHING, maxzoom: 7, tolerance: 0.3 },
    halos: { type: 'geojson', data: '/atlas/halos.geojson', promoteId: 'id', maxzoom: 5 },
    dots: { type: 'geojson', data: dots(), promoteId: 'id', maxzoom: 5 },
  },
  layers: [
    { id: 'sea', type: 'background', paint: { 'background-color': MAP.sea } },
    { id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': MAP.graticule, 'line-width': 0.8 } },
    // Pale shallows hugging every coast, as on a chart; also lifts small
    // islands off the open sea. Round joins are costly with the whole world in
    // view, and only noticeable up close.
    { ...shoal, id: 'shoal-far', maxzoom: 3, layout: { 'line-join': 'bevel' } },
    { ...shoal, id: 'shoal-near', minzoom: 3, layout: { 'line-join': 'round', 'line-cap': 'round' } },
    {
      id: 'land', type: 'fill', source: 'land',
      paint: {
        'fill-antialias': true,
        'fill-color': fillByState([
          'case', ['boolean', ['feature-state', 'hover'], false], MAP.hover,
          ['==', ['slice', ['get', 'id'], 0, 1], '_'], MAP.territory,
          MAP.land,
        ]),
      },
    },
    {
      id: 'border', type: 'line', source: 'edges', filter: ['!', ['get', 'coast']],
      layout: { 'line-join': 'bevel' },
      paint: { 'line-color': MAP.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 4, 1.2, 8, 2] },
    },
    {
      id: 'coast', type: 'line', source: 'edges', filter: ['get', 'coast'],
      layout: { 'line-join': 'bevel' },
      paint: { 'line-color': MAP.coast, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 4, 1, 8, 1.6] },
    },
    {
      // Always hit-testable so a click in an archipelago's waters counts;
      // only painted for the target.
      id: 'halo', type: 'fill', source: 'halos',
      paint: { 'fill-color': MAP.target, 'fill-opacity': ['case', isTarget, 0.16, 0] },
    },
    {
      id: 'halo-edge', type: 'line', source: 'halos',
      layout: { 'line-join': 'round' },
      paint: { 'line-color': MAP.target, 'line-width': 2.5, 'line-opacity': ['case', isTarget, 1, 0] },
    },
    {
      id: 'target-casing', type: 'line', source: 'outline',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.9 },
    },
    {
      id: 'target-edge', type: 'line', source: 'outline',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': MAP.targetEdge, 'line-width': 2 },
    },
    {
      id: 'dots', type: 'circle', source: 'dots',
      paint: {
        'circle-color': fillByState(['case', ['boolean', ['feature-state', 'hover'], false], MAP.hover, '#ffffff']),
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          0, ['case', isTarget, 6, ['boolean', ['feature-state', 'hover'], false], 5, 1.6],
          1.5, ['case', isTarget, 6, ['boolean', ['feature-state', 'hover'], false], 6, 3.2]],
        'circle-stroke-color': ['case', isTarget, '#ffffff', MAP.ink],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 0, ['case', isTarget, 2, 0.8], 1.5, ['case', isTarget, 2, 1.2]],
        'circle-opacity': untilLandIsVisible,
        'circle-stroke-opacity': untilLandIsVisible,
      },
    },
  ],
});

let globe: Globe | null = null;

// Throws when WebGL is unavailable; callers show a message instead.
export function getGlobe(): Globe {
  if (globe) return globe;

  const element = document.createElement('div');
  element.style.cssText = 'position:absolute;inset:0';

  const map = new maplibregl.Map({
    container: element,
    style: style(),
    center: [-24, 18],
    zoom: 1.5,
    minZoom: -2,
    maxZoom: 8,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    fadeDuration: 0,
    pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    // Dense screens hide jagged edges by themselves; skip the extra GPU work.
    canvasContextAttributes: { antialias: window.devicePixelRatio < 2, powerPreference: 'high-performance' },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.getCanvas().setAttribute('aria-label', 'Globe. Drag to turn it, scroll to zoom.');

  globe = { map, element, ready: new Promise((resolve) => { map.once('load', () => resolve()); }) };
  return globe;
}

let edges: Promise<Map<number, GeoJSON.Feature>> | null = null;
let outlineRequest = 0;

// Draws the crisp outline around the given edges, replacing the previous one.
export async function setOutline(map: maplibregl.Map, ids: Iterable<number>): Promise<void> {
  const request = ++outlineRequest;
  const source = map.getSource<maplibregl.GeoJSONSource>('outline');
  const wanted = [...ids];
  if (!wanted.length) {
    source?.setData(NOTHING);
    return;
  }
  edges ??= fetch(EDGES_URL)
    .then((res) => res.json() as Promise<GeoJSON.FeatureCollection>)
    .then((fc) => new Map(fc.features.map((f) => [f.id as number, f])));
  try {
    const byId = await edges;
    if (request !== outlineRequest) return;
    source?.setData({ type: 'FeatureCollection', features: wanted.flatMap((id) => byId.get(id) ?? []) });
  } catch {
    edges = null; // the fill still marks the place; try again next time
  }
}
