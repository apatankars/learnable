import { useEffect, useRef } from 'react';
import type { CountryEntry, PromptType } from '../../types';
import { DidYouKnow } from '../facts/FactCard';
import { pickFunFact } from '../../lib/facts';

interface CorrectionPanelProps {
  country: CountryEntry;
  promptType: PromptType;
  given: string; // what was typed; empty if they said they didn't know
  mixedUpWith?: CountryEntry; // the place the wrong answer belongs to
  borders?: string[]; // world only
  answeredName: boolean; // the answer was a place, not a capital
  isNew: boolean;
  onContinue: () => void;
}

// Ignore the tail of the key press that submitted the answer.
const GUARD_MS = 450;

// Shown after a miss, or as the lesson in Learn. It stays until dismissed: it
// only works if it's read.
export function CorrectionPanel({ country, promptType, given, mixedUpWith, borders, answeredName, isNew, onContinue }: CorrectionPanelProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const shownAt = useRef(0);
  const isPlace = promptType === 'country';
  const fact = borders ? pickFunFact(country.id, isPlace ? 0 : 1) : undefined;

  useEffect(() => {
    shownAt.current = Date.now();
    buttonRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4" role="status">
        {country.alpha2 && (
          <img className="flag" src={`/flags/${country.alpha2}.svg`} alt={`Flag of ${country.name}`} width={56} height={56} />
        )}
        <div>
          <h2 className="text-[27px]">{isPlace ? country.name : country.capital}</h2>
          <p className="muted">{isPlace ? country.region : `Capital of ${country.name}`}</p>
        </div>
      </div>

      {mixedUpWith ? (
        <div className="note" style={{ background: 'var(--miss-soft)' }}>
          <p>You said <strong>{isPlace ? mixedUpWith.name : given}</strong>.</p>
          <p>
            {isPlace ? <>Its capital is {mixedUpWith.capital}; the capital of {country.name} is {country.capital}.</>
              : answeredName ? <>The capital of {mixedUpWith.name} is {mixedUpWith.capital}.</>
              : <>That’s the capital of {mixedUpWith.name}.</>}
            {' '}{mixedUpWith.name} is marked in rust on the map.
          </p>
        </div>
      ) : given && (
        <p className="note" style={{ background: 'var(--miss-soft)' }}>You said <strong>{given}</strong>.</p>
      )}

      {isPlace && borders && (borders.length > 0 ? (
        <div>
          <h3 className="mb-2 text-lg">Borders</h3>
          <div className="flex flex-wrap gap-1.5">
            {borders.map((name) => <span key={name} className="chip" style={{ background: 'var(--target-soft)' }}>{name}</span>)}
          </div>
        </div>
      ) : <p className="muted">No land borders.</p>)}

      {fact && <div className="note"><DidYouKnow country={country} fact={fact} /></div>}

      <div className="sticky bottom-0 bg-white pt-1">
        <button
          ref={buttonRef}
          type="button"
          className="btn btn-primary btn-lg w-full"
          onClick={() => { if (Date.now() - shownAt.current > GUARD_MS) onContinue(); }}
        >
          Got it
        </button>
        <p className="mt-2 text-center text-[15px] muted">
          {isNew ? 'New to you. You’ll be asked in a few questions.' : 'You’ll be asked about this in a few questions.'}
        </p>
      </div>
    </div>
  );
}
