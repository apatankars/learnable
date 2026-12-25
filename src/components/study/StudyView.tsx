import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlobeMap as OrbisGlobe } from '../game/GlobeMap';
import { UsStatesMap } from '../game/UsStatesMap';
import { Bar, Stage } from '../ui/Stage';
import type { MapPadding } from '../ui/Stage';
import { Icon } from '../ui/Icon';
import { CorrectionPanel } from './CorrectionPanel';
import { StudySummary } from './StudySummary';
import type { MissedAnswer } from './StudySummary';
import type { AttemptResult, CountryColorState, GameSettings, LearnScope, StudyMode } from '../../types';
import type { useProgress } from '../../hooks/useProgress';
import { getBorders, getDataset, normalizeTopic } from '../../lib/dataset';
import { matchStrict } from '../../lib/fuzzy';
import { SPACED_GAP_DAYS, elapsedDays, srsKey, whenDue } from '../../lib/srs';
import { clearCourse, loadCourse, newCourse, planCourse, saveCourse, weakCourse } from '../../lib/course';
import { StudySession, planSession } from '../../lib/studySession';
import type { StudyPrompt } from '../../lib/studySession';

interface StudyViewProps {
  settings: GameSettings;
  progress: ReturnType<typeof useProgress>;
  onBackToMenu: () => void;
  onViewProgress: () => void;
  onStart: (mode: StudyMode, scope?: LearnScope) => void;
}

const TITLES: Record<StudyMode, string> = { daily: 'Today', learn: 'Learn', practice: 'Practice', mistakes: 'Fix mistakes', check: 'Memory check' };
const FEEDBACK_MS = 90;

interface Miss { given: string; mixedUpWith?: string }

export function StudyView({ settings, progress, onBackToMenu, onViewProgress, onStart }: StudyViewProps) {
  const mode = settings.mode as StudyMode;
  const isCheck = mode === 'check';
  const topic = normalizeTopic(settings.topic);
  const isUs = topic === 'us-states';
  const { byId } = getDataset(topic);
  const { recordAttempt, finishSession, recordSessionMisses } = progress;

  const scope: LearnScope = mode === 'learn' ? settings.learnScope ?? 'new' : 'new';
  const [course] = useState(() => (scope === 'all' ? loadCourse(settings) ?? newCourse(settings)
    : scope === 'weak' ? weakCourse(settings, progress.srs) : null));
  const [session] = useState(() => new StudySession(
    course ? planCourse(course, settings) : planSession(mode, settings, progress.srs, progress.confusions),
    settings.studyFormats !== 'typed',
  ));
  const [prompt, setPrompt] = useState<StudyPrompt | null>(null);
  const [phase, setPhase] = useState<'asking' | 'lesson' | 'accepted' | 'corrected' | 'finished'>('asking');
  const [miss, setMiss] = useState<Miss | null>(null);
  const [feedback, setFeedback] = useState<{ name: string; note: string } | null>(null);
  const [hint, setHint] = useState('');
  const [focusToken, setFocusToken] = useState(0);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [set, setSet] = useState(course?.done ?? 0);
  const [shown, setShown] = useState(false);
  const shownAt = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const missed = useRef<MissedAnswer[]>([]);
  // First tries across a real gap, for the summary.
  const recalls = useRef<{ elapsedDays: number; correct: boolean }[]>([]);
  const bestRun = useRef({ now: 0, best: 0 });
  const closed = useRef(false);

  const finish = useCallback(() => {
    setPhase('finished');
    if (closed.current || session.outcomes.length === 0) return;
    closed.current = true;
    finishSession(0, bestRun.current.best, mode);
    recordSessionMisses(session.outcomes.filter((o) => !o.firstTry).map((o) => o.id));
  }, [session, finishSession, recordSessionMisses, mode]);

  const advance = useCallback(() => {
    if (closed.current) return;
    const next = session.next();
    setMiss(null);
    setHint('');
    if (inputRef.current) inputRef.current.value = '';
    setPrompt(next);
    if (next) {
      if (next.set !== undefined) setSet(next.set);
      // The set before this one is behind you, so a later visit starts here.
      if (course && scope === 'all' && next.kind === 'lesson' && next.set! > course.done) saveCourse(settings, { ...course, done: next.set! });
      setPhase(next.attempt === 0 ? 'lesson' : 'asking');
      setShown(false);
      setFocusToken((t) => t + 1);
      return;
    }
    if (scope === 'all') clearCourse(settings);
    setReachedEnd(true);
    finish();
  }, [session, finish, course, scope, settings]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    advance();
  }, [advance]);

  // The clock starts when the question is on screen.
  const onTargetReady = useCallback(() => {
    setShown((was) => {
      if (!was) shownAt.current = Date.now();
      return true;
    });
  }, []);

  useEffect(() => {
    if (phase === 'asking' && shown && prompt?.format !== 'locate') inputRef.current?.focus();
  }, [phase, shown, prompt]);

  const country = prompt ? byId.get(prompt.id) : undefined;
  const answersName = Boolean(prompt && (prompt.promptType === 'country' || prompt.format === 'reverse'));

  function record(correct: boolean, given: string, exact: boolean, mixedUpWith?: string) {
    if (!prompt || !country) return;
    const before = progress.srs[srsKey(prompt.id, prompt.promptType)];
    const result: AttemptResult = {
      countryId: prompt.id,
      promptType: prompt.promptType,
      userInput: given,
      correct,
      fuzzyScore: exact ? 0 : correct ? 0.2 : 1,
      timeTaken: Date.now() - shownAt.current,
      pointsAwarded: 0,
      confusedWithId: mixedUpWith,
      hintUsed: Boolean(hint),
      taught: prompt.taught,
      answerFormat: prompt.format,
    };
    const card = recordAttempt(result, mode);
    const clean = !hint;

    if (prompt.attempt === 1) {
      if (before && !prompt.taught && elapsedDays(before) >= SPACED_GAP_DAYS) {
        recalls.current.push({ elapsedDays: elapsedDays(before), correct: correct && clean });
      }
      const run = bestRun.current;
      run.now = correct ? run.now + 1 : 0;
      run.best = Math.max(run.best, run.now);
      const name = prompt.promptType === 'country' ? country.name : `${country.capital} (${country.name})`;
      // A course asks about a place more than once.
      if (!correct && !missed.current.some((m) => m.name === name)) {
        missed.current.push({
          name,
          given: given || undefined,
        });
      }
    }

    const wasNew = !before && !prompt.taught;
    session.answer({ correct, clean, mistakenFor: mixedUpWith });

    if (isCheck) {
      // No verdict until the end, so one answer can't coach the next.
      setPhase('accepted');
      setTimeout(advance, FEEDBACK_MS);
    } else if (!correct) {
      setFeedback(null);
      setMiss({ given, mixedUpWith });
      setPhase('corrected');
    } else {
      const answer = answersName ? country.name : country.capital;
      const repeats = session.isRepairing(prompt.id);
      setFeedback({
        name: exact ? answer : `Close: it’s spelled ${answer}`,
        note: repeats ? 'Once more later, to be sure.'
          : card ? `${wasNew ? 'You knew that. ' : ''}Back ${whenDue(card)}.` : '',
      });
      setPhase('accepted');
      setTimeout(advance, FEEDBACK_MS);
    }
  }

  function submit() {
    if (!prompt || phase !== 'asking' || !shown) return;
    const given = inputRef.current?.value.trim() ?? '';
    if (!given) return;
    const match = matchStrict(given, answersName ? 'name' : 'capital', prompt.id, topic);
    record(match.tier !== 'wrong', given, match.tier === 'correct', match.mistakenFor);
  }

  function pickOnMap(id: string | null) {
    if (!id || !byId.has(id) || !prompt || phase !== 'asking' || !shown) return;
    const right = id === prompt.id;
    record(right, byId.get(id)!.name, right, right ? undefined : id);
  }
  const pickRef = useRef(pickOnMap);
  pickRef.current = pickOnMap;
  const onLocateClick = useCallback((id: string | null) => pickRef.current(id), []);

  function showHint() {
    if (!prompt || !country || hint) return;
    setHint(prompt.format === 'locate' ? `It’s in ${isUs ? 'the ' : ''}${country.region}.`
      : `Starts with ${(answersName ? country.name : country.capital)[0].toUpperCase()}.`);
    inputRef.current?.focus();
  }

  const lesson = phase === 'lesson';
  const corrected = phase === 'corrected' || lesson; // the answer is on show
  const hidden = !corrected && (prompt?.format === 'locate' || prompt?.format === 'reverse');
  const locating = prompt?.format === 'locate' && !corrected;

  // Only this question is coloured. Marking earlier answers would give away
  // the ones that are coming back.
  const colorMap = useMemo(() => {
    const map: Record<string, CountryColorState> = {};
    if (!prompt || hidden || phase === 'finished') return map;
    if (corrected) {
      for (const id of getBorders(topic, prompt.id)) map[id] = 'neighbor';
      if (miss?.mixedUpWith) map[miss.mixedUpWith] = 'wrong';
    }
    map[prompt.id] = corrected ? 'teaching' : 'current';
    return map;
  }, [prompt, hidden, corrected, phase, miss, topic]);

  const borders = useMemo(() => (prompt && !isUs
    ? getBorders(topic, prompt.id).map((id) => byId.get(id)?.name).filter((n): n is string => Boolean(n)).sort((a, b) => a.localeCompare(b))
    : undefined), [prompt, isUs, topic, byId]);

  const question = !prompt || !country ? ''
    : prompt.format === 'locate' ? `Find ${country.name}`
    : prompt.format === 'reverse' ? `${country.capital} is the capital of which ${isUs ? 'state' : 'country'}?`
    : prompt.promptType === 'country' ? `Which ${isUs ? 'state' : 'country'} is this?`
    : `What is the capital of ${country.name}?`;

  const mapProps = {
    colorMap,
    currentId: hidden || phase === 'finished' ? null : prompt?.id ?? null,
    focusToken,
    onLocateClick: locating && phase === 'asking' ? onLocateClick : undefined,
    onTargetReady,
  };
  const { done, total, repairing } = session.progress;
  const { sets } = session.plan;
  const barProgress = mode === 'practice' ? { done: 0, total: 0, label: `${session.outcomes.length} practiced` }
    : total === 0 ? undefined
    : sets ? { done, total, label: `Set ${set + 1} of ${sets}` } : { done, total };
  const busy = phase !== 'asking' || !shown;

  return (
    <>
      <Stage
        layout={corrected ? 'sheet' : 'dock'}
        map={(padding: MapPadding) => (isUs
          ? <UsStatesMap {...mapProps} padding={padding} />
          : <OrbisGlobe {...mapProps} padding={padding} freezeFocus={locating} />)}
        bar={(
          <Bar title={TITLES[mode]} onBack={onBackToMenu} progress={barProgress}>
            {repairing > 0 && <span className="bar-stat"><strong>{repairing}</strong> to repair</span>}
            <button type="button" className="btn btn-plain" onClick={finish} disabled={phase === 'finished'}>Finish</button>
          </Bar>
        )}
      >
        {phase === 'finished' ? null : corrected && country && prompt ? (
          <CorrectionPanel
            key={focusToken}
            country={country}
            promptType={prompt.promptType}
            given={miss?.given ?? ''}
            mixedUpWith={miss?.mixedUpWith ? byId.get(miss.mixedUpWith) : undefined}
            borders={borders}
            answeredName={answersName}
            isNew={prompt.kind === 'new' && prompt.attempt <= 1 && !prompt.taught}
            onContinue={() => { if (lesson) session.finishLesson(); advance(); }}
          />
        ) : prompt && country ? (
          <>
            <div className="ask">
              <h2>{question}</h2>
              {prompt.kind === 'new' && prompt.attempt === 1 && !prompt.taught && !isCheck && <span className="chip">New</span>}
              {prompt.kind === 'check' && !isCheck && <span className="chip">Spot check</span>}
              {prompt.kind === 'recap' && prompt.attempt === 1 && <span className="chip">Set test</span>}
            </div>

            {prompt.format !== 'locate' && (
              <div className={`answer ${phase === 'accepted' && !isCheck ? 'is-right' : ''}`}>
                <input
                  ref={inputRef}
                  type="text"
                  aria-label={question}
                  placeholder="Type your answer"
                  readOnly={busy}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) submit(); }}
                  enterKeyHint="go"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="words"
                  spellCheck={false}
                />
                <button type="button" aria-label="Submit answer" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
                  <Icon name="submit" />
                </button>
              </div>
            )}

            <div className="ask-actions">
              <p className={`verdict ${feedback && !hint ? 'is-right' : ''}`} role="status">
                {hint ? hint
                  : isCheck ? 'You’ll see how you did at the end.'
                  : feedback ? <><strong>{feedback.name}.</strong> {feedback.note}</>
                  : locating ? 'Pick it on the map.'
                  : prompt.kind === 'new' && prompt.attempt === 1 && !prompt.taught ? 'Take a guess. Even a wrong one helps it stick.' : null}
              </p>
              {!isCheck && (
                <button type="button" className="btn btn-plain" onMouseDown={(e) => e.preventDefault()} onClick={showHint} disabled={Boolean(hint) || busy}>Hint</button>
              )}
              <button type="button" className="btn btn-plain" onMouseDown={(e) => e.preventDefault()} onClick={() => record(false, '', false)} disabled={busy}>
                Don’t know
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-3 pb-3 muted"><span className="spinner" /> Getting the map ready</div>
        )}
      </Stage>

      {phase === 'finished' && (
        <StudySummary
          mode={mode}
          settings={settings}
          srs={progress.srs}
          outcomes={session.outcomes}
          scope={scope}
          reachedEnd={reachedEnd}
          missed={missed.current}
          recalls={recalls.current}
          onStart={onStart}
          onViewProgress={onViewProgress}
          onBackToMenu={onBackToMenu}
        />
      )}
    </>
  );
}
