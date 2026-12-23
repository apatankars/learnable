import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { GlobeMap as OrbisGlobe } from './GlobeMap';
import { UsStatesMap } from './UsStatesMap';
import { GameOverModal } from './GameOverModal';
import { TeachingPanel } from './TeachingPanel';
import { Bar, Stage } from '../ui/Stage';
import type { MapPadding } from '../ui/Stage';
import { Icon } from '../ui/Icon';
import type { GamePrompt, GameSettings, GlobalStats } from '../../types';
import { useGameEngine, buildAdaptiveQueue, buildReviewQueue } from '../../hooks/useGameEngine';
import { useLearnEngine } from '../../hooks/useLearnEngine';
import { confusionPartners } from '../../lib/adaptive';
import { useTimer } from '../../hooks/useTimer';
import { useProgress } from '../../hooks/useProgress';
import { getTimeMode } from '../../lib/leaderboard';
import type { User } from '@supabase/supabase-js';
import { getDataset, getBorders, normalizeTopic } from '../../lib/dataset';
import { learnPoolCounts } from '../../lib/learnScope';
import { pickFunFact } from '../../lib/facts';
import { DidYouKnow } from '../facts/FactCard';

interface GameViewProps {
  settings: GameSettings;
  globalStats: GlobalStats;
  personalBests: Record<string, number>;
  onBackToMenu: () => void;
  onPlayAgain: () => void;
  onViewProgress: () => void;
  onViewLeaderboard: () => void;
  onPractice: () => void;
  progress: ReturnType<typeof useProgress>;
  user: User | null;
  onSubmitScore: (score: number) => void;
}

type InputState = 'idle' | 'correct' | 'fuzzy' | 'wrong';

const MODE_LABELS: Record<string, string> = {
  country: 'Countries', capital: 'Capitals', both: 'Both',
  practice: 'Practice', learn: 'Learn', review: 'Daily review',
};

const FEEDBACK_DELAY_MS = 90;
// How long the right answer stays up after a miss. Untimed play can afford a
// proper look at where the place is.
const REVEAL_MS = { timed: 1000, untimed: 2000 };

function formatTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function GameView({ settings, globalStats, personalBests, onBackToMenu, onPlayAgain, onViewProgress, onViewLeaderboard, onPractice, progress, user, onSubmitScore }: GameViewProps) {
  const [currentPrompt, setCurrentPrompt] = useState<GamePrompt | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<GamePrompt | null>(null);
  const [inputState, setInputState]         = useState<InputState>('idle');
  const [queueTotal, setQueueTotal]         = useState(0);
  const [isNewBest, setIsNewBest]           = useState(false);
  const [wrongAnswer, setWrongAnswer]       = useState('');
  const [showWrongFeedback, setShowWrongFeedback] = useState(false);
  const [focusToken, setFocusToken]         = useState(0);
  const [isPromptRendering, setIsPromptRendering] = useState(true);
  const [hintUsed, setHintUsed]             = useState(false);
  const [reviewEmpty, setReviewEmpty]       = useState(false);
  // Locate mode: the wrong country that was clicked, coloured while feedback shows.
  const [locateFlash, setLocateFlash]       = useState<Record<string, import('../../types').CountryColorState>>({});
  const [hintMsg, setHintMsg]               = useState('');
  // What just happened, shown beside the next question so play never stalls.
  const [lastResult, setLastResult]         = useState<{ text: string; points: number } | null>(null);
  // A fun fact about the country just answered, shown while the next prompt is up.
  const [recentFact, setRecentFact]         = useState<{ id: string; text: string } | null>(null);
  const factSaltRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerStartedRef = useRef(false);
  const pendingPromptRef = useRef<GamePrompt | null>(null);
  const focusTokenRef = useRef(0);

  const { recordAttempt, finishSession, recordSessionMisses } = progress;
  const sessionRef = useRef<import('../../types').GameSession | null>(null);

  const topic = normalizeTopic(settings.topic);
  const isUsStates = topic === 'us-states';
  const dataset = getDataset(topic);
  const countryMap = dataset.byId;
  const countries = dataset.entries;
  const placeNoun = isUsStates ? 'state' : 'country';
  const revealMs = settings.noTimeLimit ? REVEAL_MS.untimed : REVEAL_MS.timed;

  const timeMode = getTimeMode(settings.timeLimitSeconds, settings.noTimeLimit);
  const modeKey  = `${settings.mode}_${timeMode}`;

  const handleFinish = useCallback((score: number, streak: number) => {
    finishSession(score, streak, settings.mode);
    // Items missed (wrong or skipped) together this session feed the co-miss graph.
    const s = sessionRef.current;
    if (s) {
      const missed = new Set<string>();
      for (const key of s.wrong) missed.add(key.split(':')[0]);
      for (const key of s.skipped) missed.add(key.split(':')[0]);
      recordSessionMisses([...missed]);
    }
    onSubmitScore(score);
    setIsNewBest(score > (personalBests[modeKey] ?? globalStats.bestScore));
  }, [finishSession, recordSessionMisses, onSubmitScore, personalBests, modeKey, globalStats.bestScore, settings.mode]);

  const isLearnMode     = settings.mode === 'learn';
  const standardEngine = useGameEngine(recordAttempt, handleFinish);
  const learnEngine     = useLearnEngine(progress.progress, progress.confusions, globalStats, recordAttempt, handleFinish);
  const engine          = isLearnMode ? learnEngine : standardEngine;
  const { session, getFirstPrompt, submitAnswer, submitSkip, pause, resume, endGame } = engine;
  sessionRef.current = session;
  const acknowledgeTeaching = isLearnMode ? learnEngine.acknowledgeTeaching : () => null;

  const queuePromptForRender = useCallback((nextPrompt: GamePrompt | null) => {
    pendingPromptRef.current = nextPrompt;
    setPendingPrompt(nextPrompt);
    setCurrentPrompt(nextPrompt);
    setIsPromptRendering(Boolean(nextPrompt));

    if (inputRef.current) {
      // Keep focus: blurring would close and reopen the phone keyboard.
      inputRef.current.value = '';
    }

    setHintUsed(false);
    setHintMsg('');

    if (!nextPrompt) {
      return;
    }

    focusTokenRef.current += 1;
    setFocusToken(focusTokenRef.current);
  }, []);

  const colorMap = useMemo(() => {
    const map: Record<string, import('../../types').CountryColorState> = {};
    // Learn mode: while teaching a country, softly light up its land neighbours
    // so it's learned in context. Painted first so any already-learned state
    // (correct/wrong/skipped) or the teaching target itself still wins below.
    if (session.phase === 'teaching') {
      const teachId = (pendingPrompt ?? currentPrompt)?.countryId;
      if (teachId) {
        for (const nb of getBorders(topic, teachId)) map[nb] = 'neighbor';
      }
    }
    for (const key of session.skipped) { const [id] = key.split(':'); map[id] = 'skipped'; }
    for (const key of session.wrong)   { const [id] = key.split(':'); map[id] = 'wrong'; }
    for (const key of session.answered){ const [id] = key.split(':'); map[id] = 'correct'; }
    const activePrompt = pendingPrompt ?? currentPrompt;
    if (activePrompt?.countryId) {
      // Locate/flag prompts never highlight the target — the highlight would
      // answer the question (finding it / naming its flag's owner).
      const hideTarget = (activePrompt.answerFormat === 'locate' || activePrompt.answerFormat === 'flag')
        && session.phase !== 'teaching' && !showWrongFeedback;
      if (!hideTarget) {
        map[activePrompt.countryId] = session.phase === 'teaching' ? 'teaching' : 'current';
      }
    }
    for (const [id, state] of Object.entries(locateFlash)) map[id] = state;
    return map;
  }, [currentPrompt, locateFlash, pendingPrompt, session.answered, session.phase, session.skipped, session.wrong, showWrongFeedback, topic]);

  const handleTimerExpire = useCallback(() => {
    endGame(session.score, session.maxStreak);
  }, [endGame, session.score, session.maxStreak]);

  const { timeRemaining, start: startTimer, pause: pauseTimer, resume: resumeTimer } =
    useTimer(settings.timeLimitSeconds, settings.noTimeLimit, handleTimerExpire);

  const commitRenderedPrompt = useCallback((token: number) => {
    // The map also reports in when it moves to reveal a missed answer; only a
    // waiting prompt needs committing.
    if (token !== focusTokenRef.current || !pendingPromptRef.current) {
      return;
    }

    const nextPrompt = pendingPromptRef.current;
    setPendingPrompt(null);
    pendingPromptRef.current = null;
    setCurrentPrompt(nextPrompt);
    setIsPromptRendering(false);

    if (!settings.noTimeLimit && !timerStartedRef.current && nextPrompt && session.phase === 'playing') {
      timerStartedRef.current = true;
      startTimer();
    }
  }, [session.phase, settings.noTimeLimit, startTimer]);

  useEffect(() => {
    if (isLearnMode) {
      learnEngine.startGame(settings);
    } else if (settings.mode === 'practice') {
      // Adaptive Practice: order the queue by weakness / desirable difficulty /
      // confusion, with confusable pairs interleaved.
      const queue = buildAdaptiveQueue(settings, progress.progress, progress.confusions, globalStats);
      standardEngine.startGame(settings, queue);
    } else if (settings.mode === 'review') {
      // Daily Review: drain the cards due today, most overdue/weakest first.
      const queue = buildReviewQueue(settings, progress.srs, progress.progress, progress.confusions, globalStats);
      if (queue.length === 0) {
        setReviewEmpty(true);
      } else {
        setQueueTotal(queue.length);
        standardEngine.startGame(settings, queue);
      }
    } else {
      standardEngine.startGame(settings);
    }
  }, []); // eslint-disable-line

  useEffect(() => {
    if (session.phase === 'playing' && !currentPrompt && !pendingPromptRef.current) {
      queuePromptForRender(getFirstPrompt());
    }
  }, [currentPrompt, getFirstPrompt, queuePromptForRender, session.phase]);

  useEffect(() => {
    if (session.phase !== 'playing') return;
    if (currentPrompt || pendingPromptRef.current || isPromptRendering) return;

    timerStartedRef.current = false;
    endGame(session.score, session.maxStreak);
  }, [currentPrompt, endGame, isPromptRendering, session.maxStreak, session.phase, session.score]);

  // Compute total queue size
  useEffect(() => {
    const filteredCountryCount = countries.filter(c => {
      if (!settings.includeDependent && !c.independent) return false;
      if (settings.regionFilter.length > 0 && !settings.regionFilter.includes(c.region)) return false;
      return true;
    }).length;

    if (settings.mode === 'learn') {
      // The bar tracks the session's actual set: on 'resume' only the countries
      // still to learn count (falling back to the full filter when everything
      // is already learned and the session runs as a refresher).
      const { total, remaining } = learnPoolCounts(settings, progress.progress);
      setQueueTotal(settings.learnScope === 'scratch' || remaining === 0 ? total : remaining);
      return;
    }
    if (settings.mode === 'review') return; // set from the built queue in the start effect

    const promptCount =
      settings.mode === 'both'
        ? 2
        : settings.mode === 'practice'
          ? (settings.practicePrompts === 'both' ? 2 : 1)
          : 1;

    setQueueTotal(filteredCountryCount * promptCount);
  }, [settings]);


  // Focus input when prompt changes (typed prompts only — locate has no input)
  useEffect(() => {
    if (inputState === 'idle' && session.phase === 'playing' && currentPrompt
      && currentPrompt.answerFormat !== 'locate' && !isPromptRendering) {
      setTimeout(() => inputRef.current?.focus(), 24);
    }
  }, [currentPrompt, inputState, isPromptRendering, session.phase]);

  function handleAcknowledge() {
    const next = acknowledgeTeaching();
    if (next) {
      queuePromptForRender(next);
    }
  }

  // Sprinkle facts into quiz modes (world only; Learn has its own in the
  // teaching card). Untimed sessions get one after every answer; timed ones
  // only after a miss, when a memorable hook helps most and costs least.
  const showFactFor = useCallback((countryId: string, missed: boolean) => {
    if (topic !== 'world' || isLearnMode) return;
    if (!settings.noTimeLimit && !missed) return;
    const text = pickFunFact(countryId, factSaltRef.current++);
    setRecentFact(text ? { id: countryId, text } : null);
  }, [topic, isLearnMode, settings.noTimeLimit]);

  const answerText = useCallback((prompt: GamePrompt) => {
    const entry = countryMap.get(prompt.countryId);
    return (prompt.promptType === 'country' ? entry?.name : entry?.capital) ?? '';
  }, [countryMap]);

  const handleSubmit = useCallback(() => {
    if (!currentPrompt || session.phase !== 'playing') return;
    if (isPromptRendering || showWrongFeedback || inputState !== 'idle') return;
    const trimmed = inputRef.current?.value.trim() ?? '';
    if (!trimmed) return;

    const result = submitAnswer(trimmed, currentPrompt, session.streak, hintUsed);
    if (!result) return;
    showFactFor(currentPrompt.countryId, result.tier === 'wrong');

    if (result.tier === 'wrong') {
      setInputState('wrong');
      setLastResult(null);
      setWrongAnswer(`It’s ${result.correctAnswer}.`);
      setShowWrongFeedback(true);
      setTimeout(() => {
        setShowWrongFeedback(false);
        setInputState('idle');
        queuePromptForRender(result.nextPrompt ?? null);
      }, revealMs);
    } else if (result.tier === 'fuzzy') {
      setInputState('fuzzy');
      setLastResult({ text: `Close enough: ${answerText(currentPrompt)}`, points: result.points ?? 0 });
      setTimeout(() => {
        setInputState('idle');
        queuePromptForRender(result.nextPrompt ?? null);
      }, FEEDBACK_DELAY_MS);
    } else {
      setInputState('correct');
      setLastResult({ text: answerText(currentPrompt), points: result.points ?? 0 });
      setTimeout(() => {
        setInputState('idle');
        queuePromptForRender(result.nextPrompt ?? null);
      }, FEEDBACK_DELAY_MS);
    }
  }, [currentPrompt, session.phase, session.streak, submitAnswer, hintUsed, isPromptRendering, showWrongFeedback, inputState, revealMs, queuePromptForRender, showFactFor, answerText]);

  function handleHint() {
    if (hintUsed || !currentPrompt || session.phase !== 'playing') return;
    const currentCountry = countryMap.get(currentPrompt.countryId);
    if (!currentCountry) return;
    setHintUsed(true);
    if (currentPrompt.answerFormat === 'locate') {
      // The name is already on screen — the useful hint is where to look.
      setHintMsg(`It’s in ${currentCountry.region}.`);
      return;
    }
    setHintMsg(`Starts with ${answerText(currentPrompt)[0].toUpperCase()}.`);
  }

  const handleLocateClick = useCallback((clickedId: string | null) => {
    if (!clickedId || !countryMap.has(clickedId)) return; // open sea, or a territory that isn't in the quiz
    const prompt = currentPrompt;
    if (!prompt || prompt.answerFormat !== 'locate') return;
    if (session.phase !== 'playing' || isPromptRendering || showWrongFeedback) return;

    const result = standardEngine.submitLocate(clickedId, prompt, session.streak, hintUsed);
    if (!result) return;
    showFactFor(prompt.countryId, result.tier === 'wrong');

    if (result.tier === 'wrong') {
      setInputState('wrong');
      setLastResult(null);
      setWrongAnswer(`That’s ${result.clickedName}. ${result.correctAnswer} is here, in magenta.`);
      setShowWrongFeedback(true);
      setLocateFlash({ [clickedId]: 'wrong' });
      setTimeout(() => {
        setLocateFlash({});
        setShowWrongFeedback(false);
        setInputState('idle');
        queuePromptForRender(result.nextPrompt ?? null);
      }, revealMs);
    } else {
      setInputState('correct');
      setLastResult({ text: result.matchedName, points: result.points ?? 0 });
      setTimeout(() => {
        setInputState('idle');
        queuePromptForRender(result.nextPrompt ?? null);
      }, FEEDBACK_DELAY_MS);
    }
  }, [currentPrompt, session.phase, session.streak, isPromptRendering, showWrongFeedback, standardEngine, hintUsed, revealMs, queuePromptForRender, showFactFor, countryMap]);

  function handleSkip() {
    if (!currentPrompt || session.phase !== 'playing' || showWrongFeedback) return;
    const result = submitSkip(currentPrompt);
    if (result) {
      showFactFor(currentPrompt.countryId, true);
      setLastResult(null);
      setWrongAnswer(`It’s ${result.correctAnswer}.`);
      setShowWrongFeedback(true);
      setTimeout(() => {
        setShowWrongFeedback(false);
        queuePromptForRender(result.nextPrompt ?? null);
      }, revealMs);
    }
  }

  function handlePause()  { pause(); pauseTimer(); }
  function handleResume() { resume(); resumeTimer(); }
  function handleEnd() {
    timerStartedRef.current = false;
    endGame(session.score, session.maxStreak);
  }

  const currentCountry   = currentPrompt ? countryMap.get(currentPrompt.countryId) : null;
  const teachingConfusedWith = useMemo(() => {
    if (!isLearnMode || !currentPrompt) return undefined;
    const [top] = confusionPartners(progress.confusions, currentPrompt.countryId, currentPrompt.promptType);
    return top && top.count >= 2 ? countryMap.get(top.id)?.name : undefined;
  }, [isLearnMode, currentPrompt, progress.confusions]);
  const teachingBorders = useMemo(() => {
    if (!isLearnMode || !currentPrompt) return [];
    return getBorders(topic, currentPrompt.countryId)
      .map(id => countryMap.get(id)?.name)
      .filter((n): n is string => Boolean(n))
      .sort((a, b) => a.localeCompare(b));
  }, [isLearnMode, currentPrompt, topic, countryMap]);
  const learnedCountries = useMemo(() => {
    if (!isLearnMode) return 0;
    return new Set(Array.from(session.answered, key => key.split(':')[0])).size;
  }, [isLearnMode, session.answered]);

  const completed        = isLearnMode ? learnedCountries : session.totalQuestions;
  const activePrompt     = pendingPrompt ?? currentPrompt;
  const isLocate         = currentPrompt?.answerFormat === 'locate';
  const isFlag           = currentPrompt?.answerFormat === 'flag';
  // Locate and flag prompts keep the map neutral until the answer is revealed.
  const mapLocateActive  = activePrompt?.answerFormat === 'locate' && !showWrongFeedback;
  const mapTargetHidden  = mapLocateActive || (activePrompt?.answerFormat === 'flag' && !showWrongFeedback);
  const isPlaying        = session.phase === 'playing';
  const isPaused         = session.phase === 'paused';
  const isTeaching       = session.phase === 'teaching' && !showWrongFeedback && inputState === 'idle';
  const isRight          = inputState === 'correct' || inputState === 'fuzzy';

  const question = !currentPrompt || !currentCountry ? ''
    : isLocate ? `Find ${currentCountry.name}`
    : isFlag ? 'Whose flag is this?'
    : currentPrompt.promptType === 'country' ? `Which ${placeNoun} is this?`
    : `What is the capital of ${currentCountry.name}?`;

  const factCountry = recentFact && recentFact.id !== currentPrompt?.countryId && !showWrongFeedback && isPlaying
    ? countryMap.get(recentFact.id) : undefined;

  const mapProps = {
    colorMap,
    currentId: mapTargetHidden ? null : (activePrompt?.countryId ?? null),
    focusToken,
    onLocateClick: mapLocateActive ? handleLocateClick : undefined,
    onTargetReady: commitRenderedPrompt,
  };

  return (
    <>
      <Stage
        layout={isTeaching ? 'sheet' : 'dock'}
        map={(padding: MapPadding) => (isUsStates
          ? <UsStatesMap {...mapProps} padding={padding} />
          : <OrbisGlobe {...mapProps} padding={padding} freezeFocus={mapLocateActive} />)}
        bar={(
          <Bar
            title={isUsStates && settings.mode === 'country' ? 'US states' : MODE_LABELS[settings.mode] ?? settings.mode}
            onBack={onBackToMenu}
            progress={reviewEmpty ? undefined : { done: completed, total: queueTotal }}
          >
            {session.streak > 1 && <span className="bar-stat"><strong>{session.streak}</strong> in a row</span>}
            <span className="bar-stat"><strong>{session.score.toLocaleString()}</strong> pts</span>
            {!settings.noTimeLimit && (
              <span className={`bar-stat ${timeRemaining <= 10 ? 'is-low' : ''}`} role="timer">
                <strong>{formatTime(timeRemaining)}</strong>
              </span>
            )}
            {!settings.noTimeLimit && (
              <button type="button" className="btn btn-plain btn-icon" onClick={handlePause} disabled={!isPlaying} aria-label="Pause">
                <Icon name="pause" />
              </button>
            )}
            <button type="button" className="btn btn-plain" onClick={handleEnd} disabled={!isPlaying && !isTeaching}>Finish</button>
          </Bar>
        )}
        aside={factCountry && recentFact
          ? <DidYouKnow key={recentFact.text} country={factCountry} fact={recentFact.text} />
          : undefined}
      >
        {reviewEmpty ? (
          <div className="flex flex-col items-start gap-3 pb-3">
            <h2 className="text-2xl">Nothing to review today</h2>
            <p>You’re caught up. Come back tomorrow, or learn somewhere new now.</p>
            <button type="button" className="btn btn-primary" onClick={onBackToMenu}>Back to menu</button>
          </div>
        ) : isTeaching && currentCountry && currentPrompt ? (
          <TeachingPanel
            country={currentCountry}
            promptType={currentPrompt.promptType}
            confusedWith={teachingConfusedWith}
            borders={topic === 'world' ? teachingBorders : undefined}
            showFacts={topic === 'world'}
            onAcknowledge={handleAcknowledge}
          />
        ) : currentPrompt ? (
          <>
            <div className="ask">
              {isFlag && currentCountry?.alpha2 && (
                <img className="flag" src={`/flags/${currentCountry.alpha2}.svg`} alt="The flag to identify" width={76} height={76} />
              )}
              <h2>{question}</h2>
              {/* Locate and flag prompts leave the region out: it gives too much away. */}
              {currentCountry && !isLocate && !isFlag && <span className="chip">{currentCountry.region}</span>}
            </div>

            {!isLocate && (
              <div className={`answer ${isRight ? 'is-right' : showWrongFeedback ? 'is-wrong' : ''}`}>
                <input
                  ref={inputRef}
                  type="text"
                  aria-label={question}
                  placeholder="Type your answer"
                  readOnly={!isPlaying || showWrongFeedback || isRight}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                  enterKeyHint="go"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="words"
                  spellCheck={false}
                />
                <button type="button" aria-label="Submit answer" onMouseDown={(e) => e.preventDefault()} onClick={handleSubmit}>
                  <Icon name="submit" />
                </button>
              </div>
            )}

            <div className="ask-actions">
              <p className={`verdict ${showWrongFeedback ? 'is-wrong' : lastResult && !hintMsg ? 'is-right' : ''}`} role="status">
                {showWrongFeedback ? <strong>{wrongAnswer}</strong>
                  : hintMsg ? hintMsg
                  : lastResult ? <><strong>{lastResult.text}</strong> +{lastResult.points}</>
                  : isLocate ? `${matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} it on the map.` : null}
              </p>
              <button type="button" className="btn btn-plain" onMouseDown={(e) => e.preventDefault()} onClick={handleHint} disabled={hintUsed || !isPlaying || showWrongFeedback}>
                Hint, half points
              </button>
              <button type="button" className="btn btn-plain" onMouseDown={(e) => e.preventDefault()} onClick={handleSkip} disabled={!isPlaying || showWrongFeedback}>
                Skip
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-3 pb-3 muted"><span className="spinner" /> Getting the map ready</div>
        )}
      </Stage>

      {isPaused && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Paused">
          <div className="panel flex flex-col gap-4">
            <h2 className="text-3xl">Paused</h2>
            <p>{formatTime(timeRemaining)} left on the clock.</p>
            <button type="button" className="btn btn-primary btn-lg" onClick={handleResume} autoFocus>Resume</button>
          </div>
        </div>
      )}

      {session.phase === 'gameover' && (
        <GameOverModal
          session={session}
          isNewBest={isNewBest}
          missed={[...new Set([...session.wrong, ...session.skipped].map((key) => key.split(':')[0]))]
            .map((id) => countryMap.get(id)?.name).filter((n): n is string => Boolean(n))}
          onPractice={onPractice}
          onViewProgress={onViewProgress}
          onViewLeaderboard={onViewLeaderboard}
          onPlayAgain={onPlayAgain}
          onReturnToMenu={onBackToMenu}
          user={user}
        />
      )}
    </>
  );
}
