// Builds the vector atlas the globe renders. Run with `npm run build:atlas`.
//
//   public/atlas/land.geojson   one MultiPolygon per country (id = alpha-3)
//   public/atlas/edges.geojson  every coast and border exactly once, keyed by
//                               the pair of countries it separates
//   public/atlas/halos.geojson  a buffered "territorial waters" outline for
//                               nations too small to spot from their land alone
//   public/atlas/flat.json      small pre-projected world map for the progress page
//   src/data/atlas.json         per-country camera framing, marker dots, insets
//
// Detail is spent where it is needed: any coastline that belongs to a small
// nation keeps full 1:10m resolution, everything else is simplified. Working on
// shared topology arcs means neighbouring borders can never drift apart.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { geoArea, geoEqualEarth, geoEquirectangular, geoPath } from 'd3-geo';
import { geoProject } from 'd3-geo-projection';
import { feature, mergeArcs, mesh } from 'topojson-client';
import { presimplify, sphericalTriangleArea } from 'topojson-simplify';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// Decoding the quantised arcs once up front keeps every later call cheap.
const quantised = readJson(require.resolve('world-atlas/countries-10m.json'));
const topo = {
  type: 'Topology',
  objects: quantised.objects,
  arcs: quantised.arcs.map((arc) => {
    const { scale: [kx, ky], translate: [dx, dy] } = quantised.transform;
    let x = 0;
    let y = 0;
    return arc.map(([ax, ay]) => [(x += ax) * kx + dx, (y += ay) * ky + dy]);
  }),
};
const countries = readJson(path.join(ROOT, 'src/data/countries.json'));
const capitals = readJson(path.join(ROOT, 'scripts/data/capital-anchors.geojson'));
const numericToAlpha3 = Object.fromEntries(
  [...fs.readFileSync(path.join(ROOT, 'src/lib/geoIds.ts'), 'utf8')
    .matchAll(/"(\d+)": ?"([A-Z]{3})"/g)].map((m) => [m[1], m[2]]),
);

const DEG = 180 / Math.PI;
const KM2 = 6371.0088 ** 2; // steradians → km²
const SMALL_NATION_KM2 = 45_000; // gets marker dots, and every last islet
const COARSE_ISLET_KM2 = 60; // drop islets smaller than this elsewhere
const PRECISION = 1e3; // ~100 m

// Drop vertices whose triangle covers less than this many km². An arc shared by
// two countries keeps the detail the smaller one asks for.
const detailFor = (km2) => (km2 < 3_000 ? 0.01 : km2 < 12_000 ? 0.4 : km2 < 90_000 ? 2 : 9);

// Natural Earth carves these out separately; for a quiz they belong to the
// country around them.
const FOLD_INTO = {
  Baikonur: 'KAZ',
  'Cyprus U.N. Buffer Zone': 'CYP',
  'USNB Guantanamo Bay': 'CUB',
};
const NAME_TO_ID = { Kosovo: 'XKX', "Côte d'Ivoire": 'CIV' };

const round = (n, p = PRECISION) => Math.round(n * p) / p;

// ── 1. One merged geometry per country ──────────────────────────────────────

const grouped = new Map();
for (const g of topo.objects.countries.geometries) {
  const name = g.properties.name;
  const numeric = String(g.id ?? '').replace(/^0+/, '');
  const id = FOLD_INTO[name] ?? NAME_TO_ID[name] ?? numericToAlpha3[numeric] ?? `_${name}`;
  if (!grouped.has(id)) grouped.set(id, []);
  grouped.get(id).push(g);
}

const weighted = presimplify(topo, sphericalTriangleArea);
const ringArea = (ring) => {
  const geometry = feature(topo, { type: 'Polygon', arcs: [ring] }).geometry;
  const a = geoArea(geometry);
  return Math.min(a, 4 * Math.PI - a) * KM2;
};

const shapes = [];
for (const [id, geometries] of grouped) {
  const merged = mergeArcs(topo, geometries);
  const polygons = merged.arcs.map((rings) => ({ rings, km2: ringArea(rings[0]) }));
  const km2 = polygons.reduce((sum, p) => sum + p.km2, 0);
  const biggest = Math.max(...polygons.map((p) => p.km2));
  const small = km2 < SMALL_NATION_KM2;
  shapes.push({
    id, km2, small,
    polygons: small && !id.startsWith('_') ? polygons : polygons.filter((p) => p.km2 > COARSE_ISLET_KM2 || p.km2 === biggest),
  });
}

// ── 2. Arc-aware simplification ─────────────────────────────────────────────

const arcUsers = new Map();
for (const shape of shapes) {
  for (const { rings } of shape.polygons) {
    for (const raw of rings.flat()) {
      const arc = raw < 0 ? ~raw : raw;
      if (!arcUsers.has(arc)) arcUsers.set(arc, []);
      arcUsers.get(arc).push(shape);
    }
  }
}

const outArcs = weighted.arcs.map((points, i) => {
  const users = arcUsers.get(i);
  if (!users) return points.map(([x, y]) => [x, y]).slice(0, 2);
  const weight = Math.min(...users.map((u) => (u.id.startsWith('_') ? 9 : detailFor(u.km2)))) / KM2;
  let kept = points.filter((p) => p[2] >= weight);
  if (kept.length < 6) {
    const cutoff = points.map((p) => p[2]).sort((a, b) => b - a)[Math.min(5, points.length - 1)];
    kept = points.filter((p) => p[2] >= cutoff);
  }
  return kept.map(([x, y]) => [x, y]);
});
const out = { type: 'Topology', objects: {}, arcs: outArcs };

// Cut at the antimeridian: MapLibre works on a plane, so a polygon that crosses
// 180° must be split or it smears across the whole world.
const plate = geoEquirectangular().scale(DEG).translate([0, 0]).precision(0);
const cut = (geometry) => {
  const projected = geoProject(geometry, plate);
  const flip = (c) => (typeof c[0] === 'number' ? [round(c[0]), round(-c[1])] : c.map(flip));
  return { type: projected.type, coordinates: flip(projected.coordinates) };
};

// Simplifying a sliver can turn it inside out, and on a sphere an inside-out
// ring covers everything else on Earth. Force outer rings and holes the right
// way round.
const covers = (ring) => geoArea({ type: 'Polygon', coordinates: [ring] }) > 2 * Math.PI;
function geometryOf(polygons) {
  const { coordinates } = feature(out, { type: 'MultiPolygon', arcs: polygons.map((p) => p.rings) }).geometry;
  return {
    type: 'MultiPolygon',
    coordinates: coordinates.map((rings) => rings
      .filter((ring, i) => i === 0 || new Set(ring.map(String)).size > 2)
      .map((ring, i) => (covers(ring) === (i > 0) ? ring : [...ring].reverse()))),
  };
}

// ── 3. Coasts and borders, each drawn once ──────────────────────────────────

const edgeGroups = new Map();
for (const [arc, users] of arcUsers) {
  const ids = [...new Set(users.map((u) => u.id))].sort();
  const key = ids.join('|');
  if (!edgeGroups.has(key)) edgeGroups.set(key, { ids, arcs: [] });
  edgeGroups.get(key).arcs.push([arc]);
}
const edgeKeys = [...edgeGroups.keys()].sort();
const edgesByCountry = new Map();
const edgeFeatures = edgeKeys.map((key, id) => {
  const { ids, arcs } = edgeGroups.get(key);
  for (const c of ids) {
    if (!edgesByCountry.has(c)) edgesByCountry.set(c, []);
    edgesByCountry.get(c).push(id);
  }
  return {
    type: 'Feature', id,
    properties: { coast: ids.length === 1 },
    geometry: cut(mesh(out, { type: 'MultiLineString', arcs })),
  };
});

// ── 4. Per-country framing ──────────────────────────────────────────────────

const unwrap = (lng, around) => lng - 360 * Math.round((lng - around) / 360);
const bboxOf = (points, around) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) {
    const x = unwrap(lng, around);
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (lat < y0) y0 = lat;
    if (lat > y1) y1 = lat;
  }
  return [x0, y0, x1, y1];
};
const extentOf = ([x0, y0, x1, y1]) =>
  Math.max(y1 - y0, (x1 - x0) * Math.cos(((y0 + y1) / 2) / DEG));
const centerOf = ([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2];
const bboxGap = (a, b) => {
  const shift = unwrap(b[0], a[0]) - b[0];
  const dx = Math.max(0, a[0] - (b[2] + shift), b[0] + shift - a[2]);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx * Math.cos(((a[1] + b[1]) / 2) / DEG), dy);
};

// Group a country's polygons into clusters of nearby islands.
function cluster(parts, reach) {
  const clusters = [];
  for (const part of parts) {
    const touching = clusters.filter((c) => c.some((p) => bboxGap(p.bbox, part.bbox) <= reach));
    const joined = [part, ...touching.flat()];
    for (const c of touching) clusters.splice(clusters.indexOf(c), 1);
    clusters.push(joined);
  }
  return clusters;
}

const capitalOf = { NRU: [166.9209, -0.5477] };
for (const f of capitals.features) {
  const id = f.properties.adm0_a3 === 'KOS' ? 'XKX' : f.properties.adm0_a3;
  if (f.properties.featurecla === 'Admin-0 capital' || !capitalOf[id]) capitalOf[id] = f.geometry.coordinates;
}

function hull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    return h.slice(0, -1);
  };
  return [...half(pts), ...half(pts.reverse())];
}

const unit = ([lng, lat]) => {
  const c = Math.cos(lat / DEG);
  return [c * Math.cos(lng / DEG), c * Math.sin(lng / DEG), Math.sin(lat / DEG)];
};
const vectors = new Map();
for (const shape of shapes) {
  shape.parts = shape.polygons.map((p) => {
    const points = feature(out, { type: 'Polygon', arcs: [p.rings[0]] }).geometry.coordinates[0];
    return { ...p, points, bbox: bboxOf(points, points[0][0]) };
  });
  vectors.set(shape.id, shape.parts.flatMap((p) => p.points.map(unit)));
}

const VIEW_PX = 640; // typical short side of the visible map
const atlas = {};
const halos = [];

for (const shape of shapes) {
  if (shape.id.startsWith('_')) continue;
  const largest = shape.parts.reduce((a, b) => (b.km2 > a.km2 ? b : a));

  let clusters;
  let main;
  if (shape.small) {
    clusters = cluster(shape.parts, 2.5);
    const cap = capitalOf[shape.id] ?? centerOf(largest.bbox);
    const capBox = [cap[0], cap[1], cap[0], cap[1]];
    main = clusters.reduce((a, b) => {
      const gap = (c) => Math.min(...c.map((p) => bboxGap(p.bbox, capBox)));
      return gap(b) < gap(a) ? b : a;
    });
  } else {
    const reach = Math.min(5, Math.max(3, extentOf(largest.bbox) * 0.35));
    main = shape.parts.filter((p) => {
      const gap = bboxGap(largest.bbox, p.bbox);
      return gap <= reach || (gap <= 15 && p.km2 > largest.km2 * 0.2);
    });
    clusters = [main];
  }

  const around = main[0].bbox[0];
  const bbox = bboxOf(main.flatMap((p) => p.points), around);
  const center = centerOf(bbox);
  const extent = extentOf(bbox);

  // Pull back far enough that recognisable neighbours are in frame: a lone
  // island in empty ocean can't be identified by anyone.
  const here = unit(center);
  const near = shapes
    .filter((s) => s !== shape && !s.id.startsWith('_'))
    .map((s) => {
      let best = -1;
      for (const v of vectors.get(s.id)) {
        const dot = v[0] * here[0] + v[1] * here[1] + v[2] * here[2];
        if (dot > best) best = dot;
      }
      return Math.acos(Math.min(1, best)) * DEG;
    })
    .sort((a, b) => a - b);
  const context = Math.min(shape.small ? 34 : 24, near[2] * 2.2);
  const span = Math.min(80, Math.max(extent * 1.5, context, 10));

  const mainLargest = main.reduce((a, b) => (b.km2 > a.km2 ? b : a));
  const solidExtent = extentOf(mainLargest.bbox);
  const entry = {
    c: center.map((n) => round(unwrap(n, 0), 1e3)),
    span: round(span, 10),
    extent: round(solidExtent, 1e3),
    edges: edgesByCountry.get(shape.id),
  };
  entry.c[1] = round(center[1], 1e3);

  if (shape.small) {
    // Mark the biggest island of each group, not the empty sea between them.
    entry.dots = clusters.map((c) => {
      const [x, y] = centerOf(c.reduce((a, b) => (b.km2 > a.km2 ? b : a)).bbox);
      return [round(unwrap(x, 0), 1e3), round(y, 1e3)];
    });
  }

  if ((solidExtent / span) * VIEW_PX < 40) {
    entry.halo = round(extent, 1e3);
    for (const c of clusters) {
      const base = c[0].bbox[0];
      const box = bboxOf(c.flatMap((p) => p.points), base);
      const pad = Math.max(span * 0.022, extentOf(box) * 0.1);
      const k = Math.cos(centerOf(box)[1] / DEG);
      const ring = hull(c.flatMap((p) => p.points).flatMap(([lng, lat]) =>
        Array.from({ length: 24 }, (_, i) => {
          const t = (i / 24) * 2 * Math.PI;
          return [unwrap(lng, base) + (Math.cos(t) * pad) / k, lat + Math.sin(t) * pad];
        })));
      halos.push({
        type: 'Feature', properties: { id: shape.id },
        geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]].map((p) => p.map((n) => round(n, 1e3)))] },
      });
    }
  }

  // An enlarged drawing of the shape itself, like the inset boxes in an atlas.
  // (Vatican City is surveyed too coarsely at 1:10m to be worth enlarging.)
  if (shape.small && extent / span < 0.17 && extent > 0.02) {
    const k = Math.cos(center[1] / DEG);
    const scale = 92 / extent;
    const d = main.map((p) => {
      let last = '';
      const cmds = [];
      for (const [lng, lat] of p.points) {
        const s = `${round(50 + (unwrap(lng, around) - center[0]) * k * scale, 10)},${round(50 - (lat - center[1]) * scale, 10)}`;
        if (s !== last) cmds.push(s);
        last = s;
      }
      return cmds.length > 2 ? `M${cmds.join('L')}Z` : `M${cmds[0]}h.1`;
    }).join('');
    entry.inset = { d, km: round((100 / scale) * 111.2, 10) };
  }

  atlas[shape.id] = entry;
}

// ── 5. Write ────────────────────────────────────────────────────────────────

const missing = countries.filter((c) => !atlas[c.id]).map((c) => c.id);
if (missing.length) throw new Error(`No geometry for: ${missing.join(', ')}`);
for (const id of Object.keys(atlas)) if (!countries.some((c) => c.id === id)) delete atlas[id];

const landFeatures = shapes.map((s) => {
  const geometry = geometryOf(s.polygons);
  if (geoArea(geometry) > 1) throw new Error(`${s.id} covers an implausible share of the globe`);
  return { type: 'Feature', properties: { id: s.id }, geometry: cut(geometry) };
});

// The flat map is ~800px wide, so nearly all of the detail can go.
const FLAT = { width: 1000, height: 488 };
const flatProjection = geoEqualEarth().fitExtent([[4, 4], [FLAT.width - 4, FLAT.height - 4]], { type: 'Sphere' });
const flatPath = geoPath(flatProjection).digits(1);
const flatTopo = {
  type: 'Topology', objects: {},
  arcs: weighted.arcs.map((points) => {
    const kept = points.filter((p) => p[2] >= 500 / KM2);
    return (kept.length > 3 ? kept : points.filter((_, i) => i % Math.ceil(points.length / 5) === 0 || i === points.length - 1))
      .map(([x, y]) => [x, y]);
  }),
};
const flat = {
  sphere: flatPath({ type: 'Sphere' }),
  borders: flatPath(mesh(flatTopo, { type: 'MultiLineString', arcs: [...arcUsers].filter(([, u]) => u.length > 1).map(([arc]) => [arc]) })),
  countries: shapes.map((s) => {
    const polygons = s.polygons.filter((p) => p.km2 > 300);
    const { coordinates } = feature(flatTopo, { type: 'MultiPolygon', arcs: polygons.map((p) => p.rings) }).geometry;
    const d = flatPath({
      type: 'MultiPolygon',
      coordinates: coordinates.map((rings) => rings.map((ring, i) => (covers(ring) === (i > 0) ? ring : [...ring].reverse()))),
    }) ?? '';
    const dot = s.km2 < 3_000 && atlas[s.id] ? flatProjection(atlas[s.id].c).map((n) => round(n, 10)) : undefined;
    return { id: s.id, d, dot };
  }).filter((c) => c.d || c.dot),
};

const write = (file, data) => {
  const json = JSON.stringify(data);
  fs.writeFileSync(path.join(ROOT, file), json);
  console.log(file.padEnd(30), `${(json.length / 1024).toFixed(0)} KB`);
};
const collection = (features) => ({ type: 'FeatureCollection', features });
fs.mkdirSync(path.join(ROOT, 'public/atlas'), { recursive: true });
write('public/atlas/land.geojson', collection(landFeatures));
write('public/atlas/edges.geojson', collection(edgeFeatures));
write('public/atlas/halos.geojson', collection(halos));
write('public/atlas/flat.json', flat);
write('src/data/atlas.json', atlas);

const list = (f) => countries.filter((c) => f(atlas[c.id])).map((c) => c.id).join(' ');
console.log('halo ', list((a) => a.halo));
console.log('inset', list((a) => a.inset));
console.log('dots ', list((a) => a.dots));
