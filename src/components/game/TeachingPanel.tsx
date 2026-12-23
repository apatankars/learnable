import { useEffect, useRef } from 'react';
import type { CountryEntry } from '../../types';
import { DidYouKnow, KeyStats } from '../facts/FactCard';
import { pickFunFact } from '../../lib/facts';

interface TeachingPanelProps {
  country: CountryEntry;
  promptType: 'country' | 'capital';
  confusedWith?: string; // name of the country this is most often mixed up with
  borders?: string[];    // names of bordering countries, for context
  showFacts?: boolean;   // world topic: key stats + a fun fact alongside the lesson
  onAcknowledge: () => void;
}

export function TeachingPanel({ country, promptType, confusedWith, borders, showFacts, onAcknowledge }: TeachingPanelProps) {
  const fact = showFacts ? pickFunFact(country.id, promptType === 'country' ? 0 : 1) : undefined;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isPlace = promptType === 'country';

  // Enter and Space continue, so a run of new places never needs the mouse.
  useEffect(() => { buttonRef.current?.focus({ preventScroll: true }); }, [country, promptType]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        {country.alpha2 && (
          <img className="flag" src={`/flags/${country.alpha2}.svg`} alt={`Flag of ${country.name}`} width={56} height={56} />
        )}
        <div>
          <h2 className="text-[27px]">{isPlace ? country.name : country.capital}</h2>
          <p className="muted">{isPlace ? country.region : `Capital of ${country.name}`}</p>
        </div>
      </div>

      {confusedWith && (
        <p className="note" style={{ background: 'var(--miss-soft)' }}>
          You often mix this up with <strong>{confusedWith}</strong>.
        </p>
      )}

      {isPlace && borders && (borders.length > 0 ? (
        <div>
          <h3 className="mb-2 text-lg">Borders</h3>
          <div className="flex flex-wrap gap-1.5">
            {borders.map((name) => <span key={name} className="chip" style={{ background: 'var(--target-soft)' }}>{name}</span>)}
          </div>
        </div>
      ) : <p className="muted">An island nation with no land borders.</p>)}

      {showFacts && <KeyStats country={country} compact />}
      {fact && <div className="note"><DidYouKnow country={country} fact={fact} /></div>}

      <button ref={buttonRef} type="button" className="btn btn-primary btn-lg sticky bottom-0" onClick={onAcknowledge}>
        Got it
      </button>
    </div>
  );
}
