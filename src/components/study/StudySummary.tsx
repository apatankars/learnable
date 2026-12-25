import type { GameSettings, LearnScope, SrsCard, StudyMode } from '../../types';
import { dueCounts, recallByGap } from '../../lib/srs';
import { studyCounts } from '../../lib/studySession';
import type { StudyOutcome } from '../../lib/studySession';

export interface MissedAnswer { name: string; given?: string }

interface StudySummaryProps {
  mode: StudyMode;
  settings: GameSettings;
  srs: Record<string, SrsCard>;
  outcomes: StudyOutcome[];
  missed: MissedAnswer[];
  recalls: { elapsedDays: number; correct: boolean }[];
  scope: LearnScope; // Learn only
  reachedEnd: boolean; // rather than stopped early
  onStart: (mode: StudyMode, scope?: LearnScope) => void;
  onViewProgress: () => void;
  onBackToMenu: () => void;
}

const EMPTY: Record<StudyMode, [string, string]> = {
  daily: ['Nothing left for today', 'You’ve been over everything here. Leaving a gap is what makes it stick, so come back tomorrow.'],
  learn: ['Nothing new to learn here', 'You’ve met every place in this selection. Pick another region, or practice the ones you know.'],
  practice: ['Nothing practiced yet', 'Answer a few questions and they’ll be summed up here.'],
  mistakes: ['No open mistakes', 'Places you miss, in any mode, collect here until you recall them after a week’s gap.'],
  check: ['Nothing to check yet', 'You’ve answered everything here today, so a check would only test your short-term memory. Try again tomorrow.'],
};

const EMPTY_WEAK: [string, string] = ['Nothing you’re struggling with', 'Places you keep missing, or start to forget, will turn up here.'];

interface Next { mode: StudyMode; scope?: LearnScope; label: string }

export function StudySummary({
  mode, settings, srs, outcomes, missed, recalls, scope, reachedEnd, onStart, onViewProgress, onBackToMenu,
}: StudySummaryProps) {
  // In a course the tests after each set are the score; the questions straight
  // after a lesson are only practice.
  const tests = outcomes.filter((o) => o.kind === 'recap');
  const scored = tests.length > 0 ? tests : outcomes;
  const right = scored.filter((o) => o.firstTry).length;
  const isCourse = mode === 'learn' && scope !== 'new';
  const counts = studyCounts(settings, srs);
  const upcoming = dueCounts(Object.values(srs));
  const gaps = recallByGap(recalls).filter((g) => g.total > 0);
  const empty = outcomes.length === 0;
  const [emptyTitle, emptyText] = isCourse && scope === 'weak' ? EMPTY_WEAK
    : isCourse && !reachedEnd ? ['Nothing answered yet', 'Read a few places and you’ll be asked about them.'] : EMPTY[mode];
  const canContinue = counts.due > 0 || (counts.unseen > 0 && settings.studyNew !== 'none');

  // A check leaves its misses open, so fix them next. The other modes repair as
  // they go; drilling again straight after would only be cramming.
  const today: Next | null = canContinue ? { mode: 'daily', label: mode === 'daily' ? 'Keep going' : 'Study for today' } : null;
  const next: Next | null = mode === 'check' && missed.length > 0 ? { mode: 'mistakes', label: 'Fix these now' }
    : mode === 'practice' ? { mode: 'practice', label: 'Practice again' }
    : mode !== 'learn' ? today
    : isCourse && !reachedEnd ? { mode: 'learn', scope, label: 'Carry on' }
    : scope === 'all' && counts.struggling > 0 ? { mode: 'learn', scope: 'weak', label: 'Go over what I’m struggling with' }
    : scope === 'new' && counts.unseen > 0 ? { mode: 'learn', scope: 'new', label: 'Learn more' }
    : scope === 'new' && empty ? { mode: 'learn', scope: 'all', label: 'Go over them from scratch' }
    : today;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={empty ? emptyTitle : 'Session finished'}>
      <div className="panel">
        {empty ? (
          <>
            <h2 className="text-3xl">{emptyTitle}</h2>
            <p className="mt-2" style={{ color: 'var(--text-2)' }}>{emptyText}</p>
          </>
        ) : (
          <>
            <h2 className="text-xl">{mode === 'check' ? 'What you really remember' : isCourse && reachedEnd ? 'You’ve been through all of it' : 'Session finished'}</h2>
            <p className="mt-1 text-6xl font-extrabold lining-nums tabular-nums" style={{ lineHeight: 1 }}>
              {right} <span className="text-xl font-medium muted">of {scored.length} {tests.length > 0 ? 'right in the set tests' : 'right first time'}</span>
            </p>

            {gaps.length > 0 && (
              <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1" style={{ color: 'var(--text-2)' }}>
                {gaps.map((g) => (
                  <div key={g.label} className="contents">
                    <dt>{g.label}</dt>
                    <dd className="font-bold tabular-nums">{g.right} of {g.total}</dd>
                  </div>
                ))}
              </dl>
            )}

            {missed.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2 text-lg">{mode === 'check' ? 'What you missed' : 'What slipped'}</h3>
                <ul className="flex max-h-52 flex-col gap-1 overflow-y-auto">
                  {missed.map((m) => (
                    <li key={m.name}><strong>{m.name}</strong>{m.given && <span className="muted">, you said {m.given}</span>}</li>
                  ))}
                </ul>
                {mode !== 'check' && (
                  <p className="mt-2 text-base muted">Getting these right just now doesn’t count as knowing them. They’ll be back to prove it.</p>
                )}
              </div>
            )}

            <p className="mt-5" style={{ color: 'var(--text-2)' }}>
              {counts.due > 0 ? `${counts.due} still due today. ` : 'Nothing else is due today. '}
              {upcoming.tomorrow > 0 && `${upcoming.tomorrow} due tomorrow.`}
            </p>
          </>
        )}

        <div className="mt-6 grid gap-2">
          {next && (
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onStart(next.mode, next.scope)} autoFocus>
              {next.label}
            </button>
          )}
          <button type="button" className={`btn ${next ? '' : 'btn-primary btn-lg'}`} onClick={onBackToMenu} autoFocus={!next}>
            {next ? 'Stop here' : 'Menu'}
          </button>
        </div>
        <div className="mt-2 flex justify-center">
          <button type="button" className="btn btn-plain" onClick={onViewProgress}>Progress</button>
        </div>
      </div>
    </div>
  );
}
