import type { CountryEntry } from '../../types';
import { formatArea, formatPopulation, getFunFacts, getStats } from '../../lib/facts';

// The headline facts, in a fixed order so they become familiar.
export function KeyStats({ country, compact = false }: { country: CountryEntry; compact?: boolean }) {
  const s = getStats(country.id);
  if (!s) return null;
  const extra = s.languages.length - 4;
  const rows: [string, string][] = [
    ['Population', formatPopulation(s.population)],
    ['Government', s.government],
    ['Capital', country.capital],
    ['Area', `${formatArea(s.area)}${s.landlocked ? ', landlocked' : ''}`],
    [s.languages.length > 1 ? 'Languages' : 'Language', s.languages.slice(0, 4).join(', ') + (extra > 0 ? ` and ${extra} more` : '')],
    ['Currency', s.currency ?? 'None'],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
      {(compact ? rows.slice(0, 2) : rows).map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[15px] muted">{label}</dt>
          <dd className="font-medium leading-snug" style={{ overflowWrap: 'anywhere' }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// One fun fact, used to sprinkle facts through other modes.
export function DidYouKnow({ country, fact }: { country: CountryEntry; fact: string }) {
  return (
    <>
      <p className="font-bold" style={{ color: 'var(--ink)' }}>{country.name}</p>
      <p className="leading-snug" style={{ color: 'var(--text-2)' }}>{fact}</p>
    </>
  );
}

export function FactCard({ country }: { country: CountryEntry }) {
  const s = getStats(country.id);
  const facts = getFunFacts(country.id);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        {country.alpha2 && (
          <img className="flag" src={`/flags/${country.alpha2}.svg`} alt={`Flag of ${country.name}`} width={56} height={56} />
        )}
        <div className="min-w-0">
          <h2 className="text-[27px]">{country.name}</h2>
          <p className="muted">
            {s?.subregion ?? country.region}{s?.demonym ? `. People are ${s.demonym}.` : ""}
          </p>
        </div>
      </div>
      <KeyStats country={country} />
      {facts.length > 0 && (
        <ul className="flex list-disc flex-col gap-2 pl-5 leading-snug marker:text-[var(--line-strong)]">
          {facts.map((f) => <li key={f}>{f}</li>)}
        </ul>
      )}
    </div>
  );
}
