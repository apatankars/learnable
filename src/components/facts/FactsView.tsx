import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlobeMap } from '../game/GlobeMap';
import { Bar, Stage } from '../ui/Stage';
import { Segmented } from '../ui/Segmented';
import { FactCard } from './FactCard';
import type { CountryColorState, CountryEntry, GameSettings } from '../../types';
import { getDataset } from '../../lib/dataset';
import { hasFacts } from '../../lib/facts';
import { buildQuestion, questionsForCountry, type FactQuestion } from '../../lib/factQuiz';
import { factPriority, isFactKnown, loadFactsProgress, recordFactAttempt } from '../../lib/factsProgress';

interface FactsViewProps {
  settings: GameSettings;
  onBackToMenu: () => void;
}

type Step =
  | { type: 'card'; countryId: string }
  | { type: 'question'; q: FactQuestion };

const SESSION_SIZE = 6;

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Learn a few countries, then test them:
//   card → 2 quick questions (per country) … → a shuffled review round of
//   "which country is this fact about?" questions → missed questions once more.
function buildSession(pool: CountryEntry[]): { steps: Step[]; countryIds: string[] } {
  const progress = loadFactsProgress();
  const ordered = shuffle(pool).sort((a, b) => factPriority(progress[a.id]) - factPriority(progress[b.id]));
  const picked = ordered.slice(0, SESSION_SIZE);
  const steps: Step[] = [];
  for (const c of picked) {
    steps.push({ type: 'card', countryId: c.id });
    for (const q of questionsForCountry(c, pool)) steps.push({ type: 'question', q });
  }
  for (const c of shuffle(picked)) {
    const q = buildQuestion('which-country', c, pool, Math.floor(Math.random() * 3));
    if (q) steps.push({ type: 'question', q });
  }
  return { steps, countryIds: picked.map(c => c.id) };
}

export function FactsView({ settings, onBackToMenu }: FactsViewProps) {
  const dataset = getDataset('world');
  const pool = useMemo(
    () => dataset.entries.filter(c =>
      hasFacts(c.id) && (settings.regionFilter.length === 0 || settings.regionFilter.includes(c.region))),
    [dataset, settings.regionFilter],
  );

  // Explore ignores the study region filter: any country on the globe is fair game.
  const explorePool = useMemo(() => dataset.entries.filter(c => hasFacts(c.id)), [dataset]);
  const [exploreNotice, setExploreNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<'study' | 'explore'>('study');
  const [session, setSession] = useState(() => buildSession(pool));
  const [stepIndex, setStepIndex] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const [missed, setMissed] = useState<FactQuestion[]>([]);
  const [requeued, setRequeued] = useState(false);
  const [exploreId, setExploreId] = useState<string>(() => explorePool[Math.floor(Math.random() * explorePool.length)]?.id ?? 'FRA');
  const [focusToken, setFocusToken] = useState(1);
  const [recenterToken, setRecenterToken] = useState(0);
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  const steps = session.steps;
  const step = steps[stepIndex] as Step | undefined;
  const done = tab === 'study' && !step;
  const focusId = tab === 'explore' ? exploreId : step ? (step.type === 'card' ? step.countryId : step.q.countryId) : null;
  // Don't fly to (or highlight) the answer while a "which country?" question is open.
  const hideTarget = tab === 'study' && step?.type === 'question' && step.q.kind === 'which-country' && chosen === null;

  useEffect(() => { setFocusToken(t => t + 1); }, [focusId, hideTarget]);
  useEffect(() => { if (chosen !== null || step?.type === 'card') nextBtnRef.current?.focus({ preventScroll: true }); }, [chosen, step]);

  const colorMap = useMemo(() => {
    const map: Record<string, CountryColorState> = {};
    if (tab === 'study') {
      const progress = loadFactsProgress();
      for (const id of session.countryIds) if (isFactKnown(progress[id])) map[id] = 'correct';
    }
    if (focusId && !hideTarget) map[focusId] = 'teaching';
    return map;
  }, [tab, session.countryIds, focusId, hideTarget, stepIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const advance = useCallback(() => {
    setChosen(null);
    if (stepIndex + 1 >= steps.length && !requeued && missed.length > 0) {
      // One more pass at whatever was missed, in a new order.
      setRequeued(true);
      setSession(s => ({ ...s, steps: [...s.steps, ...shuffle(missed).map(q => ({ type: 'question' as const, q }))] }));
    }
    setStepIndex(i => i + 1);
  }, [stepIndex, steps.length, requeued, missed]);

  function answer(option: string) {
    if (!step || step.type !== 'question' || chosen !== null) return;
    const correct = option === step.q.answer;
    setChosen(option);
    setScore(s => ({ correct: s.correct + (correct ? 1 : 0), total: s.total + 1 }));
    recordFactAttempt(step.q.countryId, correct);
    if (!correct) setMissed(m => [...m, { ...step.q, options: shuffle(step.q.options) }]);
  }

  function restart() {
    setSession(buildSession(pool));
    setStepIndex(0);
    setChosen(null);
    setScore({ correct: 0, total: 0 });
    setMissed([]);
    setRequeued(false);
  }

  const handleGlobeClick = useCallback((id: string | null) => {
    if (!id) { setExploreNotice(null); return; }
    if (explorePool.some(c => c.id === id)) {
      setExploreId(id);
      setExploreNotice(null);
    } else {
      setExploreNotice(`No facts for ${dataset.byId.get(id)?.name ?? 'that place'} yet. Try another.`);
    }
  }, [explorePool, dataset]);

  return (
    <Stage
      layout="sheet"
      bar={(
        <Bar
          title="Facts"
          onBack={onBackToMenu}
          progress={tab === 'study' && !done
            ? { done: stepIndex, total: steps.length, label: score.total ? `${score.correct} of ${score.total} right` : '' } : undefined}
        >
          <div className="w-52">
            <Segmented
              label="Facts mode"
              options={[{ id: 'study', label: 'Study' }, { id: 'explore', label: 'Explore' }]}
              value={tab}
              onChange={(id) => { setTab(id); setRecenterToken((t) => t + 1); }}
            />
          </div>
        </Bar>
      )}
      map={(padding) => (
        <GlobeMap
          colorMap={colorMap}
          currentId={hideTarget ? null : focusId}
          focusToken={focusToken}
          onLocateClick={tab === 'explore' ? handleGlobeClick : undefined}
          recenterToken={recenterToken}
          padding={padding}
        />
      )}
    >
      {tab === 'explore' ? (
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <p className="muted">{exploreNotice ?? 'Pick any country on the globe.'}</p>
            <button
              type="button"
              className="btn shrink-0"
              onClick={() => {
                setExploreId(explorePool[Math.floor(Math.random() * explorePool.length)].id);
                setExploreNotice(null);
              }}
            >
              Surprise me
            </button>
          </div>
          <FactCard country={dataset.byId.get(exploreId)!} />
        </div>
      ) : done ? (
        <Summary
          countries={session.countryIds.map((id) => dataset.byId.get(id)!)}
          score={score}
          onAgain={restart}
          onExplore={() => setTab('explore')}
          onBack={onBackToMenu}
        />
      ) : step?.type === 'card' ? (
        <div className="flex flex-col gap-5">
          <p className="muted">Country {session.countryIds.indexOf(step.countryId) + 1} of {session.countryIds.length}</p>
          <FactCard country={dataset.byId.get(step.countryId)!} />
          <button ref={nextBtnRef} type="button" className="btn btn-primary btn-lg sticky bottom-0" onClick={advance}>Quiz me</button>
        </div>
      ) : step ? (
        <QuestionPanel key={stepIndex} q={step.q} chosen={chosen} onAnswer={answer} onNext={advance} nextRef={nextBtnRef} />
      ) : null}
    </Stage>
  );
}

function QuestionPanel({ q, chosen, onAnswer, onNext, nextRef }: {
  q: FactQuestion; chosen: string | null;
  onAnswer: (o: string) => void; onNext: () => void; nextRef: React.Ref<HTMLButtonElement>;
}) {
  const answered = chosen !== null;
  const correct = chosen === q.answer;

  // Number keys 1–4 pick an option.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (!answered && n >= 1 && n <= q.options.length) onAnswer(q.options[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answered, q, onAnswer]);

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-[25px]">{q.prompt}</h2>
      {q.clue && <p className="note">{q.clue}</p>}
      <div className="flex flex-col gap-2">
        {q.options.map((o, i) => {
          const isAnswer = answered && o === q.answer;
          const isMiss = answered && o === chosen && !isAnswer;
          return (
            <button
              key={o}
              type="button"
              className="btn"
              onClick={() => onAnswer(o)}
              disabled={answered}
              style={{
                justifyContent: 'flex-start',
                minHeight: 50,
                textAlign: 'left',
                ...(isAnswer && { opacity: 1, borderColor: 'var(--ok)', background: 'var(--ok-soft)', color: 'var(--ok)' }),
                ...(isMiss && { opacity: 1, borderColor: 'var(--miss)', background: 'var(--miss-soft)', color: 'var(--miss)' }),
              }}
            >
              <span className="w-4 font-medium muted">{i + 1}</span>
              <span className="flex-1">{o}</span>
              {isAnswer && 'Right answer'}
              {isMiss && 'Your pick'}
            </button>
          );
        })}
      </div>
      {answered && (
        <>
          <p role="status">
            <strong style={{ color: correct ? 'var(--ok)' : 'var(--miss)' }}>{correct ? 'Correct.' : 'Not quite.'}</strong> {q.explain}
          </p>
          <button ref={nextRef} type="button" className="btn btn-primary btn-lg" onClick={onNext}>Next</button>
        </>
      )}
    </div>
  );
}

function Summary({ countries, score, onAgain, onExplore, onBack }: {
  countries: CountryEntry[]; score: { correct: number; total: number };
  onAgain: () => void; onExplore: () => void; onBack: () => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-[27px]">{score.correct} of {score.total} right</h2>
        <p className="muted">You studied {countries.length} countries this time.</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {countries.map((c) => <span key={c.id} className="chip">{c.name}</span>)}
      </div>
      <button type="button" className="btn btn-primary btn-lg" onClick={onAgain}>Next {countries.length} countries</button>
      <div className="flex gap-2">
        <button type="button" className="btn flex-1" onClick={onExplore}>Explore</button>
        <button type="button" className="btn flex-1" onClick={onBack}>Menu</button>
      </div>
    </div>
  );
}
