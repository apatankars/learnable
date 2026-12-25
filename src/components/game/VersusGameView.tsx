import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { GlobeMap as OrbisGlobe } from './GlobeMap';
import { Bar, Stage } from '../ui/Stage';
import { Icon } from '../ui/Icon';
import type { AttemptResult,
  CountryEntry,
  GamePrompt,
  GameSettings,
  VersusActiveEffect,
  VersusPlayerState,
  VersusPowerup,
  VersusStreakRewardState,
} from '../../types';
import { useGameEngine, buildQueue } from '../../hooks/useGameEngine';
import { useTimer } from '../../hooks/useTimer';
import type { VersusConnection } from '../../hooks/useVersusMultiplayer';
import type { useProgress } from '../../hooks/useProgress';
import type { User } from '@supabase/supabase-js';
import countriesData from '../../data/countries.json';
import {
  drawRandomPowerup,
  FOG_CAPITAL_DURATION_MS,
  FOG_DURATION_MS,
  LOCK_DURATION_MS,
  MAX_HELD_POWERUPS,
  POWERUP_COOLDOWN_MS,
  TIME_BANK_SECONDS,
  VERSUS_POWERUP_DESCRIPTIONS,
  VERSUS_POWERUP_LABELS,
} from '../../lib/versusPowerups';

const countries = countriesData as CountryEntry[];
const countryMap = new Map(countries.map(c => [c.id, c]));

type Player = Pick<User, 'id' | 'email'>;

interface VersusGameViewProps {
  settings: GameSettings;
  user: Player;
  onBackToMenu: () => void;
  onPlayAgain?: () => void;
  versusHook: VersusConnection;
  progress: ReturnType<typeof useProgress>;
  recordAs?: 'versus' | 'bots';
}

type InputState = 'idle' | 'correct' | 'fuzzy' | 'wrong';

const FEEDBACK_DELAY_MS = 90;
const SKIP_DELAY_MS = 420;
const WRONG_DELAY_MS = 650;

function getAnswerText(prompt: GamePrompt | null): string {
  if (!prompt) return '';
  const country = countryMap.get(prompt.countryId);
  if (!country) return '';
  return prompt.promptType === 'country' ? country.name : country.capital;
}

function getHintLetter(prompt: GamePrompt | null): string | null {
  const answer = getAnswerText(prompt).trim();
  return answer ? answer.charAt(0).toUpperCase() : null;
}

function effectEquals(a: VersusActiveEffect | null, b: VersusActiveEffect | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.type === b.type
    && a.startedAt === b.startedAt
    && a.sourceUserId === b.sourceUserId
    && a.targetUserId === b.targetUserId
    && a.expiresAt === b.expiresAt
    && a.promptIndex === b.promptIndex
    && a.promptsRemaining === b.promptsRemaining
    && a.applyToNextPrompt === b.applyToNextPrompt;
}

function createPlayerState(
  user: Player,
  emoji: string,
  score: number,
  timeRemaining: number,
  phase: VersusPlayerState['phase'],
  streak: number,
  currentPromptIndex: number,
  heldPowerups: VersusPowerup[],
  activeEffect: VersusActiveEffect | null,
  powerupCooldownUntil: number,
  currentCorrectStreakRewardState: VersusStreakRewardState,
): VersusPlayerState {
  return {
    userId: user.id,
    username: user.email?.split('@')[0] || 'Player',
    emoji,
    score,
    timeRemaining,
    phase,
    streak,
    currentPromptIndex,
    heldPowerups,
    activeEffect,
    powerupCooldownUntil,
    currentCorrectStreakRewardState,
  };
}

export function VersusGameView({ settings, user, onBackToMenu, onPlayAgain, versusHook, progress, recordAs = 'versus' }: VersusGameViewProps) {
  const [currentPrompt, setCurrentPrompt] = useState<GamePrompt | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<GamePrompt | null>(null);
  const [inputState, setInputState] = useState<InputState>('idle');
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [wrongAnswer, setWrongAnswer] = useState('');
  const [showWrongFeedback, setShowWrongFeedback] = useState(false);
  const [promptIndex, setPromptIndex] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  const [isPromptRendering, setIsPromptRendering] = useState(true);
  const [heldPowerups, setHeldPowerups] = useState<VersusPowerup[]>([]);
  const [activeEffect, setActiveEffect] = useState<VersusActiveEffect | null>(null);
  const [powerupCooldownUntil, setPowerupCooldownUntil] = useState(0);
  const [cooldownNow, setCooldownNow] = useState(0);
  const [rewardState, setRewardState] = useState<VersusStreakRewardState>('none');
  const [effectBanner, setEffectBanner] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recordedResultRef = useRef(false);
  const timerStartedRef = useRef(false);
  const pendingPromptRef = useRef<GamePrompt | null>(null);
  const focusTokenRef = useRef(0);
  const effectBannerTimeoutRef = useRef<number | null>(null);

  const { recordAttempt, recordVersusResult } = progress;
  const currentLobbyPlayer = versusHook.lobbyState?.players.find(player => player.userId === user.id);
  const currentPlayerEmoji = currentLobbyPlayer?.emoji ?? '🌍';
  const effectLog = useMemo(() => versusHook.lobbyState?.effectLog ?? [], [versusHook.lobbyState?.effectLog]);
  const otherPlayers = useMemo(() => {
    const players = versusHook.lobbyState?.players ?? [];
    return players.filter(player => player.userId !== user.id);
  }, [user.id, versusHook.lobbyState?.players]);
  // Power-ups go to whoever is in front.
  const opponent = otherPlayers.reduce<VersusPlayerState | null>((top, p) => (!top || p.score > top.score ? p : top), null);
  const { markReady } = versusHook;

  const handleFinish = useCallback(() => {
    // Finish handled internally.
  }, []);

  const recordAnswer = useCallback((result: AttemptResult) => recordAttempt(result, recordAs), [recordAttempt, recordAs]);
  const engine = useGameEngine(recordAnswer, handleFinish);
  const { session, getFirstPrompt, submitAnswer, submitSkip, endGame } = engine;

  const showBanner = useCallback((message: string) => {
    setEffectBanner(message);
    if (effectBannerTimeoutRef.current) {
      window.clearTimeout(effectBannerTimeoutRef.current);
    }
    effectBannerTimeoutRef.current = window.setTimeout(() => {
      setEffectBanner(null);
    }, 2200);
  }, []);

  const syncSelfPowerupState = useCallback((patch: Partial<VersusPlayerState>) => {
    versusHook.syncPowerupState(user.id, patch);
  }, [user.id, versusHook]);

  const setActiveEffectState = useCallback((next: VersusActiveEffect | null) => {
    setActiveEffect(next);
    syncSelfPowerupState({ activeEffect: next });
  }, [syncSelfPowerupState]);

  const expireCurrentEffect = useCallback((expectedType?: VersusPowerup) => {
    if (!activeEffect || (expectedType && activeEffect.type !== expectedType)) return;
    setActiveEffect(null);
    versusHook.expireEffect(user.id, activeEffect.type);
    syncSelfPowerupState({ activeEffect: null });
  }, [activeEffect, syncSelfPowerupState, user.id, versusHook]);

  const queuePromptForRender = useCallback((nextPrompt: GamePrompt | null) => {
    pendingPromptRef.current = nextPrompt;
    setPendingPrompt(nextPrompt);
    setCurrentPrompt(nextPrompt);
    setIsPromptRendering(Boolean(nextPrompt));

    if (inputRef.current) {
      inputRef.current.value = '';
    }

    if (!nextPrompt) return;

    focusTokenRef.current += 1;
    setFocusToken(focusTokenRef.current);
  }, []);

  const handleTimerExpire = useCallback(() => {
    endGame(session.score, session.maxStreak);
  }, [endGame, session.maxStreak, session.score]);

  const { timeRemaining, start: startTimer, addSeconds } =
    useTimer(settings.timeLimitSeconds, settings.noTimeLimit, handleTimerExpire);

  const commitRenderedPrompt = useCallback((token: number) => {
    if (token !== focusTokenRef.current || !pendingPromptRef.current) return;

    const nextPrompt = pendingPromptRef.current;
    setPendingPrompt(null);
    pendingPromptRef.current = null;
    setCurrentPrompt(nextPrompt);
    setIsPromptRendering(false);
    markReady?.();

    if (!settings.noTimeLimit && !timerStartedRef.current && nextPrompt && session.phase === 'playing') {
      timerStartedRef.current = true;
      startTimer();
    }
  }, [markReady, session.phase, settings.noTimeLimit, startTimer]);

  useEffect(() => {
    return () => {
      if (effectBannerTimeoutRef.current) {
        window.clearTimeout(effectBannerTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!currentLobbyPlayer) return;
    if (currentLobbyPlayer.heldPowerups.length > 0 && heldPowerups.length === 0) {
      setHeldPowerups(currentLobbyPlayer.heldPowerups);
    }
    if (currentLobbyPlayer.powerupCooldownUntil > powerupCooldownUntil) {
      setPowerupCooldownUntil(currentLobbyPlayer.powerupCooldownUntil);
    }
    if (rewardState === 'none' && currentLobbyPlayer.currentCorrectStreakRewardState !== 'none') {
      setRewardState(currentLobbyPlayer.currentCorrectStreakRewardState);
    }
    if (!effectEquals(activeEffect, currentLobbyPlayer.activeEffect)) {
      setActiveEffect(currentLobbyPlayer.activeEffect);
    }
  }, [activeEffect, currentLobbyPlayer, heldPowerups.length, powerupCooldownUntil, rewardState]);

  useEffect(() => {
    if (effectLog.length === 0) return;
    const last = effectLog[effectLog.length - 1];
    if (!last) return;
    const isRelevant = !last.targetUserId || last.targetUserId === user.id || last.message.includes('(You)');
    if (isRelevant) {
      showBanner(last.message);
    }
  }, [effectLog, showBanner, user.id]);

  useEffect(() => {
    if (session.phase !== 'idle') return;

    const queue = versusHook.lobbyState?.queue;
    if (queue && queue.length > 0) {
      engine.startGame(settings, queue);
      return;
    }

    if (versusHook.isHost) {
      const generatedQueue = buildQueue(settings);
      versusHook.startGame(generatedQueue, settings);
      engine.startGame(settings, generatedQueue);
    }
  }, [engine, session.phase, settings, versusHook]);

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

  useEffect(() => {
    if (!user) return;
    const playerState = createPlayerState(
      user,
      currentPlayerEmoji,
      session.score,
      timeRemaining,
      session.phase,
      session.streak,
      promptIndex,
      heldPowerups,
      activeEffect,
      powerupCooldownUntil,
      rewardState,
    );
    versusHook.broadcastState(playerState);
  }, [
    activeEffect,
    currentPlayerEmoji,
    heldPowerups,
    powerupCooldownUntil,
    promptIndex,
    rewardState,
    session.phase,
    session.score,
    session.streak,
    timeRemaining,
    user,
    versusHook,
  ]);

  useEffect(() => {
    if (inputState === 'idle' && session.phase === 'playing' && currentPrompt && !isPromptRendering) {
      window.setTimeout(() => inputRef.current?.focus(), 24);
    }
  }, [currentPrompt, inputState, isPromptRendering, session.phase]);

  useEffect(() => {
    if (!powerupCooldownUntil) {
      setCooldownNow(0);
      return;
    }

    const updateCooldownNow = () => setCooldownNow(Date.now());
    updateCooldownNow();

    const interval = window.setInterval(updateCooldownNow, 250);
    return () => window.clearInterval(interval);
  }, [powerupCooldownUntil]);

  useEffect(() => {
    if (!activeEffect?.expiresAt) return;
    const delay = Math.max(0, activeEffect.expiresAt - Date.now());
    const timeout = window.setTimeout(() => {
      expireCurrentEffect(activeEffect.type);
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [activeEffect, expireCurrentEffect]);

  useEffect(() => {
    if (!activeEffect) return;
    if (activeEffect.type === 'scout' && promptIndex > (activeEffect.promptIndex ?? -1) + 1) {
      expireCurrentEffect('scout');
    }
    if (activeEffect.type === 'streak-shield' && promptIndex - (activeEffect.promptIndex ?? 0) >= 3) {
      expireCurrentEffect('streak-shield');
    }
  }, [activeEffect, expireCurrentEffect, promptIndex]);

  const currentCountry = currentPrompt ? countryMap.get(currentPrompt.countryId) : null;
  const scoutAppliesToCurrentPrompt = activeEffect?.type === 'scout'
    && activeEffect.applyToNextPrompt
    && promptIndex > (activeEffect.promptIndex ?? -1);
  const hintLetter = scoutAppliesToCurrentPrompt ? getHintLetter(currentPrompt) : null;
  const streakShieldReady = activeEffect?.type === 'streak-shield';
  const freezeActive = activeEffect?.type === 'lock';
  const fogActive = activeEffect?.type === 'fog';
  const isCapitalPrompt = currentPrompt?.promptType === 'capital';
  const isPlaying = session.phase === 'playing';
  const isRight = inputState === 'correct' || inputState === 'fuzzy';

  const grantEarnedPowerup = useCallback((nextRewardState: VersusStreakRewardState) => {
    setRewardState(nextRewardState);
    syncSelfPowerupState({ currentCorrectStreakRewardState: nextRewardState });

    if (heldPowerups.length >= MAX_HELD_POWERUPS) return;
    const next = [...heldPowerups, drawRandomPowerup(settings)];
    setHeldPowerups(next);
    syncSelfPowerupState({ heldPowerups: next });
  }, [heldPowerups, settings, syncSelfPowerupState]);

  const consumeActiveEffectIfNeeded = useCallback((effectType: VersusPowerup | null) => {
    if (!effectType) return;
    if (activeEffect?.type === effectType) {
      expireCurrentEffect(effectType);
    }
  }, [activeEffect, expireCurrentEffect]);

  const moveToNextPrompt = useCallback((nextPrompt: GamePrompt | null) => {
    queuePromptForRender(nextPrompt ?? null);
    setPromptIndex(i => i + 1);
  }, [queuePromptForRender]);

  const handleSubmit = useCallback(() => {
    if (!currentPrompt || session.phase !== 'playing' || freezeActive) return;
    if (isPromptRendering || showWrongFeedback || inputState !== 'idle') return;
    const trimmed = inputRef.current?.value.trim() ?? '';
    if (!trimmed) return;

    const preserveStreakOnWrong = streakShieldReady;
    const result = submitAnswer(trimmed, currentPrompt, session.streak, false, preserveStreakOnWrong);
    if (!result) return;

    if (result.tier === 'wrong') {
      if (!preserveStreakOnWrong) {
        setRewardState('none');
        syncSelfPowerupState({ currentCorrectStreakRewardState: 'none' });
      } else {
        consumeActiveEffectIfNeeded('streak-shield');
      }
      if (scoutAppliesToCurrentPrompt) {
        consumeActiveEffectIfNeeded('scout');
      }

      setInputState('wrong');
      setLastResult(null);
      setWrongAnswer(`It’s ${result.correctAnswer}.`);
      setShowWrongFeedback(true);
      window.setTimeout(() => {
        setShowWrongFeedback(false);
        setInputState('idle');
        moveToNextPrompt(result.nextPrompt ?? null);
      }, WRONG_DELAY_MS);
      return;
    }

    const newStreak = session.streak + 1;
    if (rewardState === 'none' && newStreak === 3) {
      grantEarnedPowerup('earned3');
    } else if (rewardState === 'earned3' && newStreak === 5) {
      grantEarnedPowerup('earned5');
    }

    if (scoutAppliesToCurrentPrompt) {
      consumeActiveEffectIfNeeded('scout');
    }

    setInputState(result.tier === 'fuzzy' ? 'fuzzy' : 'correct');
    setLastResult(`${getAnswerText(currentPrompt)} +${result.points ?? 0}`);
    window.setTimeout(() => {
      setInputState('idle');
      moveToNextPrompt(result.nextPrompt ?? null);
    }, FEEDBACK_DELAY_MS);
  }, [
    consumeActiveEffectIfNeeded,
    currentPrompt,
    grantEarnedPowerup,
    moveToNextPrompt,
    rewardState,
    scoutAppliesToCurrentPrompt,
    session.phase,
    session.streak,
    streakShieldReady,
    submitAnswer,
    syncSelfPowerupState,
    freezeActive,
    isPromptRendering,
    showWrongFeedback,
    inputState,
  ]);

  const handleSkip = useCallback(() => {
    if (!currentPrompt || session.phase !== 'playing' || showWrongFeedback) return;
    const preserveStreak = streakShieldReady;
    const result = submitSkip(currentPrompt, preserveStreak);
    if (!result) return;

    if (!preserveStreak) {
      setRewardState('none');
      syncSelfPowerupState({ currentCorrectStreakRewardState: 'none' });
    } else {
      consumeActiveEffectIfNeeded('streak-shield');
    }
    if (scoutAppliesToCurrentPrompt) {
      consumeActiveEffectIfNeeded('scout');
    }

    setLastResult(null);
      setWrongAnswer(`It’s ${result.correctAnswer}.`);
    setShowWrongFeedback(true);
    window.setTimeout(() => {
      setShowWrongFeedback(false);
      moveToNextPrompt(result.nextPrompt ?? null);
    }, SKIP_DELAY_MS);
  }, [
    consumeActiveEffectIfNeeded,
    currentPrompt,
    moveToNextPrompt,
    scoutAppliesToCurrentPrompt,
    session.phase,
    showWrongFeedback,
    streakShieldReady,
    submitSkip,
    syncSelfPowerupState,
  ]);

  const activatePowerup = useCallback((powerup: VersusPowerup) => {
    const now = Date.now();
    if (!isPlaying) return;
    if (powerup === 'time-bank' && settings.noTimeLimit) return;
    if (powerupCooldownUntil > now) return;
    if (activeEffect) return;
    if (!heldPowerups.includes(powerup)) return;

    const username = user.email?.split('@')[0] || 'Player';
    const nextHeldPowerups = heldPowerups.filter((_, index) => {
      const removeIndex = heldPowerups.indexOf(powerup);
      return index !== removeIndex;
    });

    setHeldPowerups(nextHeldPowerups);
    setPowerupCooldownUntil(now + POWERUP_COOLDOWN_MS);
    syncSelfPowerupState({
      heldPowerups: nextHeldPowerups,
      powerupCooldownUntil: now + POWERUP_COOLDOWN_MS,
    });
    versusHook.usePowerup(powerup, username, opponent?.userId);
    showBanner(`You used ${VERSUS_POWERUP_LABELS[powerup]}`);

    if (powerup === 'scout') {
      const effect: VersusActiveEffect = {
        type: 'scout',
        sourceUserId: user.id,
        sourceUsername: username,
        targetUserId: user.id,
        startedAt: now,
        promptIndex,
        promptsRemaining: 2,
        applyToNextPrompt: true,
      };
      setActiveEffectState(effect);
      return;
    }

    if (powerup === 'streak-shield') {
      const effect: VersusActiveEffect = {
        type: 'streak-shield',
        sourceUserId: user.id,
        sourceUsername: username,
        targetUserId: user.id,
        startedAt: now,
        promptIndex,
        promptsRemaining: 3,
      };
      setActiveEffectState(effect);
      return;
    }

    if (powerup === 'time-bank') {
      addSeconds(TIME_BANK_SECONDS);
      const effect: VersusActiveEffect = {
        type: 'time-bank',
        sourceUserId: user.id,
        sourceUsername: username,
        targetUserId: user.id,
        startedAt: now,
        expiresAt: now + 1200,
      };
      setActiveEffectState(effect);
      return;
    }

    if (!opponent) return;

    if (powerup === 'fog') {
      const duration = currentPrompt?.promptType === 'capital' ? FOG_CAPITAL_DURATION_MS : FOG_DURATION_MS;
      const effect: VersusActiveEffect = {
        type: 'fog',
        sourceUserId: user.id,
        sourceUsername: username,
        targetUserId: opponent.userId,
        startedAt: now,
        expiresAt: now + duration,
        promptIndex: opponent.currentPromptIndex,
      };
      versusHook.applyEffect(opponent.userId, effect, `${username} used ${VERSUS_POWERUP_LABELS.fog} on ${opponent.username}`);
      return;
    }

    const effect: VersusActiveEffect = {
      type: 'lock',
      sourceUserId: user.id,
      sourceUsername: username,
      targetUserId: opponent.userId,
      startedAt: now,
      expiresAt: now + LOCK_DURATION_MS,
    };
    versusHook.applyEffect(opponent.userId, effect, `${username} used ${VERSUS_POWERUP_LABELS.lock} on ${opponent.username}`);
  }, [
    activeEffect,
    addSeconds,
    currentPrompt?.promptType,
    heldPowerups,
    isPlaying,
    opponent,
    powerupCooldownUntil,
    promptIndex,
    settings.noTimeLimit,
    showBanner,
    syncSelfPowerupState,
    user.email,
    user.id,
    versusHook,
    setActiveEffectState,
  ]);

  const colorMap = useMemo(() => {
    const map: Record<string, import('../../types').CountryColorState> = {};
    for (const key of session.skipped) {
      const [id] = key.split(':');
      map[id] = 'skipped';
    }
    for (const key of session.wrong) {
      const [id] = key.split(':');
      map[id] = 'wrong';
    }
    for (const key of session.answered) {
      const [id] = key.split(':');
      map[id] = 'correct';
    }
    const activePrompt = pendingPrompt ?? currentPrompt;
    if (activePrompt?.countryId) {
      map[activePrompt.countryId] = 'current';
    }
    return map;
  }, [currentPrompt, pendingPrompt, session.answered, session.skipped, session.wrong]);

  const leaderboardPlayers = useMemo(() => {
    const selfState = createPlayerState(
      user,
      currentPlayerEmoji,
      session.score,
      timeRemaining,
      session.phase,
      session.streak,
      promptIndex,
      heldPowerups,
      activeEffect,
      powerupCooldownUntil,
      rewardState,
    );

    const players = [...otherPlayers, selfState];
    return players.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.currentPromptIndex !== a.currentPromptIndex) return b.currentPromptIndex - a.currentPromptIndex;
      return a.username.localeCompare(b.username);
    });
  }, [
    activeEffect,
    currentPlayerEmoji,
    heldPowerups,
    otherPlayers,
    powerupCooldownUntil,
    promptIndex,
    rewardState,
    session.phase,
    session.score,
    session.streak,
    timeRemaining,
    user,
  ]);

  const topScore = leaderboardPlayers[0]?.score ?? 0;
  const leaders = leaderboardPlayers.filter(player => player.score === topScore);
  const isTopTie = leaders.length > 1;
  const didUserWin = topScore > 0 && leaders.length === 1 && leaders[0]?.userId === user.id;
  const didUserDraw = leaders.some(player => player.userId === user.id) && isTopTie;
  const hostDisconnected = versusHook.lobbyState?.status === 'finished';
  const allPlayersFinished = leaderboardPlayers.length > 0 && leaderboardPlayers.every(player => player.phase === 'gameover');
  const isLocalGameOver = session.phase === 'gameover';
  const isMatchFinished = hostDisconnected || allPlayersFinished;
  const isWaitingForOpponent = isLocalGameOver && !isMatchFinished;
  const cooldownMsRemaining = cooldownNow ? Math.max(0, powerupCooldownUntil - cooldownNow) : 0;
  const cooldownSecondsRemaining = Math.ceil(cooldownMsRemaining / 1000);

  useEffect(() => {
    if (isMatchFinished && otherPlayers.length > 0 && !recordedResultRef.current) {
      recordedResultRef.current = true;
      if (recordVersusResult) recordVersusResult(didUserWin, recordAs);
    }
  }, [didUserWin, isMatchFinished, otherPlayers.length, recordAs, recordVersusResult]);

  const question = !currentPrompt || !currentCountry ? ''
    : isCapitalPrompt ? `What is the capital of ${currentCountry.name}?` : 'Which country is this?';

  const standings = (
    <ol className="flex flex-col gap-1">
      {leaderboardPlayers.map((player) => (
        <li
          key={player.userId}
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5"
          style={{ background: player.userId === user.id ? 'var(--water)' : undefined }}
        >
          <span className="text-xl">{player.emoji}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{player.userId === user.id ? 'You' : player.username}</span>
          {player.streak > 1 && <span className="text-[15px] muted">{player.streak} in a row</span>}
          <strong className="text-xl lining-nums tabular-nums">{player.score}</strong>
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <Stage
        layout="dock"
        mapStyle={{ filter: fogActive && !isCapitalPrompt ? 'blur(5px)' : undefined }}
        map={(padding) => (
          <OrbisGlobe
            colorMap={colorMap}
            currentId={pendingPrompt?.countryId ?? currentPrompt?.countryId ?? null}
            focusToken={focusToken}
            onTargetReady={commitRenderedPrompt}
            padding={padding}
          />
        )}
        bar={(
          <Bar title={recordAs === 'bots' ? 'Against bots' : 'Versus'} onBack={onBackToMenu} backLabel="Leave">
            {session.streak > 1 && <span className="bar-stat"><strong>{session.streak}</strong> in a row</span>}
            <span className="bar-stat"><strong>{session.score.toLocaleString()}</strong> pts</span>
            {!settings.noTimeLimit && (
              <span className={`bar-stat ${timeRemaining <= 10 ? 'is-low' : ''}`} role="timer">
                <strong>{Math.floor(timeRemaining / 60)}:{String(timeRemaining % 60).padStart(2, '0')}</strong>
              </span>
            )}
          </Bar>
        )}
        aside={standings}
      >
        {effectBanner && <p className="note mb-3" role="status">{effectBanner}</p>}

        {isMatchFinished ? null
          : isWaitingForOpponent || session.phase === 'idle' || !currentPrompt ? (
            <div className="flex items-center gap-3 pb-3 muted">
              <span className="spinner" />
              {isWaitingForOpponent ? 'You’re done. Waiting for the others to finish' : 'Getting the map ready'}
            </div>
          ) : (
            <>
              <div className="ask">
                <h2>{question}</h2>
                {currentCountry && <span className="chip">{currentCountry.region}</span>}
              </div>

              <div className={`answer ${isRight ? 'is-right' : showWrongFeedback ? 'is-wrong' : ''}`}>
                <input
                  ref={inputRef}
                  type="text"
                  aria-label={question}
                  placeholder={freezeActive ? 'Frozen by your opponent' : 'Type your answer'}
                  readOnly={!isPlaying || showWrongFeedback || isRight}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                  enterKeyHint="go"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="words"
                  spellCheck={false}
                  style={{ filter: fogActive && isCapitalPrompt ? 'blur(3px)' : undefined }}
                />
                <button type="button" aria-label="Submit answer" disabled={freezeActive} onMouseDown={(e) => e.preventDefault()} onClick={handleSubmit}>
                  {freezeActive ? 'Frozen' : <Icon name="submit" />}
                </button>
              </div>

              <div className="ask-actions">
                <p className={`verdict ${showWrongFeedback ? 'is-wrong' : !hintLetter && lastResult ? 'is-right' : ''}`} role="status">
                  {showWrongFeedback ? <strong>{wrongAnswer}</strong>
                    : hintLetter ? `Scout: it starts with ${hintLetter}.`
                    : lastResult ? <strong>{lastResult}</strong>
                    : streakShieldReady ? 'Your streak is shielded.' : null}
                </p>
                <button type="button" className="btn btn-plain" onMouseDown={(e) => e.preventDefault()} onClick={handleSkip} disabled={!isPlaying || showWrongFeedback}>Skip</button>
              </div>

              {/* Powerups are earned at 3 and 5 in a row. */}
              <div className="grid grid-cols-2 gap-2 pb-2 pt-1">
                {[0, 1].map((slot) => {
                  const powerup = heldPowerups[slot];
                  if (!powerup) {
                    return (
                      <p key={slot} className="note flex items-center text-[15px] muted">
                        {slot === 0 || heldPowerups.length ? `Get ${rewardState === 'none' ? 3 : 5} in a row to earn a power-up` : 'Empty slot'}
                      </p>
                    );
                  }
                  return (
                    <button
                      key={slot}
                      type="button"
                      className="btn flex-col !items-start !gap-0 text-left"
                      onClick={() => activatePowerup(powerup)}
                      disabled={cooldownMsRemaining > 0 || !!activeEffect || !isPlaying}
                    >
                      {VERSUS_POWERUP_LABELS[powerup]}
                      <span className="text-[15px] font-medium muted">
                        {cooldownSecondsRemaining > 0 ? `Ready in ${cooldownSecondsRemaining}s` : VERSUS_POWERUP_DESCRIPTIONS[powerup]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
      </Stage>

      {isMatchFinished && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Match finished">
          <div className="panel flex flex-col gap-5">
            <h2 className="text-4xl">
              {hostDisconnected ? 'The host left' : didUserWin ? 'You won' : didUserDraw ? 'It’s a draw' : 'You lost this one'}
            </h2>
            {standings}
            <div className="grid gap-2">
              {onPlayAgain && <button type="button" className="btn btn-primary btn-lg" onClick={onPlayAgain} autoFocus>Play again</button>}
              <button type="button" className={`btn ${onPlayAgain ? '' : 'btn-primary btn-lg'}`} onClick={onBackToMenu} autoFocus={!onPlayAgain}>Back to menu</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
