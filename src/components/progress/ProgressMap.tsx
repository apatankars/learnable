import { useEffect, useState } from 'react';
import countriesData from '../../data/countries.json';
import { MAP } from '../../lib/mapTheme';
import type { CountryEntry } from '../../types';

const countryById = new Map((countriesData as CountryEntry[]).map((c) => [c.id, c]));

// Pre-projected by scripts/build-atlas.mjs.
interface FlatMap {
  sphere: string;
  borders: string;
  countries: { id: string; d: string; dot?: [number, number] }[];
}

const LEGEND = [
  { label: 'Not tried', color: MAP.land },
  { label: 'Needs work', color: '#c96a3f' },
  { label: 'Getting there', color: '#e2a33a' },
  { label: 'Holding', color: '#5fae7b' },
];

function fillFor(mastery: number | undefined): string {
  if (mastery === undefined) return LEGEND[0].color;
  return LEGEND[mastery >= 0.6 ? 3 : mastery >= 0.3 ? 2 : 1].color;
}

export function ProgressMap({ masteryMap }: { masteryMap: Record<string, number> }) {
  const [map, setMap] = useState<FlatMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/atlas/flat.json')
      .then((r) => r.json())
      .then((data: FlatMap) => { if (live) setMap(data); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const country = hovered ? countryById.get(hovered) : undefined;
  const mastery = hovered ? masteryMap[hovered] : undefined;
  const select = (id: string) => ({
    onMouseEnter: () => setHovered(id),
    onMouseLeave: () => setHovered(null),
    onClick: () => setHovered(id),
  });

  return (
    <figure>
      {map ? (
        <svg viewBox="0 0 1000 488" className="block w-full" role="img" aria-label="World map coloured by how well you know each country">
          <path d={map.sphere} fill={MAP.sea} />
          {map.countries.map((c) => (
            <path key={c.id} d={c.d} fill={fillFor(masteryMap[c.id])} stroke={MAP.coast} strokeWidth={hovered === c.id ? 1.6 : 0.3} {...select(c.id)} />
          ))}
          <path d={map.borders} fill="none" stroke={MAP.border} strokeWidth={0.5} pointerEvents="none" />
          {map.countries.map((c) => c.dot && (
            <circle
              key={c.id}
              cx={c.dot[0]}
              cy={c.dot[1]}
              r={hovered === c.id ? 5.5 : 3.6}
              fill={masteryMap[c.id] === undefined ? '#fff' : fillFor(masteryMap[c.id])}
              stroke={MAP.ink}
              strokeWidth={1}
              {...select(c.id)}
            />
          ))}
        </svg>
      ) : (
        <p className="grid aspect-[1000/488] place-items-center muted">
          {failed ? 'The map didn’t load. Reload the page to try again.' : 'Loading the map'}
        </p>
      )}
      <figcaption className="flex min-h-12 flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 text-base">
        {country ? (
          <span><strong>{country.name}</strong> {mastery === undefined ? 'not tried yet' : `${Math.round(mastery * 100)}% strength`}</span>
        ) : LEGEND.map(({ label, color }) => (
          <span key={label} className="inline-flex items-center gap-2">
            <i className="h-3.5 w-3.5 rounded-full" style={{ background: color, border: `1px solid ${MAP.coast}` }} />{label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
