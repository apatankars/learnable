import { lazy, startTransition, Suspense, useCallback, useEffect, useState } from 'react';
import { HomeScreen } from './components/menus/HomeScreen';
import { AuthModal } from './components/auth/AuthModal';
import { useProgress } from './hooks/useProgress';
import { useAuth } from './hooks/useAuth';
import { useLeaderboard } from './hooks/useLeaderboard';
import { loadSettings, saveSettings } from './lib/progressStorage';
import {
  loadAccountModule,
  loadBotGameViewModule,
  loadGameViewModule,
  loadLeaderboardViewModule,
  loadStudyViewModule,
  loadVersusGameViewModule,
  loadVersusLobbyModule,
  warmAppViews,
} from './lib/preload';
import { STUDY_MODES, isStudyMode } from './lib/studySession';
import type { GameMode, GameSettings, LearnScope, StudyMode } from './types';

type View = 'home' | 'game' | 'study' | 'account' | 'leaderboard' | 'versus-lobby' | 'bots' | 'facts';
import { useVersusMultiplayer } from './hooks/useVersusMultiplayer';
import { buildQueue } from './hooks/useGameEngine';

const GameView = lazy(() => loadGameViewModule().then((module) => ({ default: module.GameView })));
const StudyView = lazy(() => loadStudyViewModule().then((module) => ({ default: module.StudyView })));
const AccountLanding = lazy(() => loadAccountModule().then((module) => ({ default: module.AccountLanding })));
const LeaderboardView = lazy(() => loadLeaderboardViewModule().then((module) => ({ default: module.LeaderboardView })));
const VersusGameView = lazy(() => loadVersusGameViewModule().then((module) => ({ default: module.VersusGameView })));
const BotGameView = lazy(() => loadBotGameViewModule().then((module) => ({ default: module.BotGameView })));
const VersusLobby = lazy(() => loadVersusLobbyModule().then((module) => ({ default: module.VersusLobby })));
const FactsView = lazy(() => import('./components/facts/FactsView').then((module) => ({ default: module.FactsView })));
const JoinVersusModal = lazy(() => loadVersusLobbyModule().then((module) => ({ default: module.JoinVersusModal })));

const MODES: GameMode[] = ['country', 'capital', 'both', ...STUDY_MODES, 'versus', 'bots', 'facts'];

const DEFAULT_SETTINGS: GameSettings = {
  mode: 'daily',
  topic: 'world',
  timeLimitSeconds: 300,
  noTimeLimit: false,
  blindMode: false,
  regionFilter: [],
  includeDependent: false,
  practicePrompts: 'both',
  versusPrompts: 'both',
};

function getInitialSettings(): GameSettings {
  const saved = loadSettings();
  // Normalize any legacy timeLimitSeconds to valid values (60 or 300)
  if (saved) {
    if (!saved.noTimeLimit && saved.timeLimitSeconds !== 60 && saved.timeLimitSeconds !== 300) {
      saved.timeLimitSeconds = 300;
    }
    // Daily review is now Today.
    if (!MODES.includes(saved.mode)) saved.mode = 'daily';
    saved.blindMode ??= false;
    saved.practicePrompts ??= 'both';
    saved.versusPrompts ??= 'both';
    saved.topic ??= 'world';
    saved.answerFormats ??= 'typed';
    return saved;
  }
  return DEFAULT_SETTINGS;
}

function scheduleIdleWork(task: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }

  const idleApi = window as Window & typeof globalThis & {
    requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
    cancelIdleCallback?: (handle: number) => void;
  };

  if (typeof idleApi.requestIdleCallback === 'function' && typeof idleApi.cancelIdleCallback === 'function') {
    const idleId = idleApi.requestIdleCallback(task, { timeout: 1500 });
    return () => idleApi.cancelIdleCallback?.(idleId);
  }

  const timeoutId = globalThis.setTimeout(task, 250);
  return () => globalThis.clearTimeout(timeoutId);
}

function FullscreenFallback({ label }: { label: string }) {
  return (
    <div style={{ height: 'var(--app-height)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
      <div>{label}</div>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState<View>('home');
  const [gameKey, setGameKey] = useState(0);
  const [activeSettings, setActiveSettings] = useState<GameSettings>(getInitialSettings);
  const [showAuth, setShowAuth] = useState(false);
  const [fadedIn, setFadedIn] = useState(true);
  const [versusEmoji, setVersusEmoji] = useState('🌍');
  const [showJoinModal, setShowJoinModal] = useState(false);

  const navigateTo = useCallback((newView: View) => {
    setFadedIn(false);
    setTimeout(() => { setView(newView); setFadedIn(true); }, 160);
  }, []);

  const { user, loading: authLoading, signIn, signUp, signOut } = useAuth();
  const progress = useProgress(user);
  const { personalBests, submitSessionScore } = useLeaderboard(user);
  const versusHook = useVersusMultiplayer(user);

  useEffect(() => {
    if (view !== 'home') {
      return;
    }

    return scheduleIdleWork(() => {
      void warmAppViews();
    });
  }, [view]);

  const handleStart = useCallback((settings: GameSettings) => {
    if (settings.mode === 'versus') {
      if (!user) {
        setShowAuth(true);
        return;
      }
      // Versus is world-only for now (uses the globe map).
      settings = { ...settings, topic: 'world' };
      void loadVersusLobbyModule();
      void loadVersusGameViewModule();
      versusHook.hostLobby(settings, versusEmoji);
      navigateTo('versus-lobby');
      return;
    }
    if (settings.mode === 'facts') {
      // Facts are world-only (fun facts are written per country).
      settings = { ...settings, topic: 'world' };
      saveSettings(settings);
      setActiveSettings(settings);
      navigateTo('facts');
      return;
    }
    const isStudy = isStudyMode(settings.mode);
    const isBots = settings.mode === 'bots';
    void (isStudy ? loadStudyViewModule() : isBots ? loadBotGameViewModule() : loadGameViewModule());
    saveSettings(settings);
    setFadedIn(false);
    setTimeout(() => {
      // All together, so the view on its way out never sees the new settings.
      startTransition(() => {
        setActiveSettings(settings);
        setGameKey(k => k + 1);
        setView(isStudy ? 'study' : isBots ? 'bots' : 'game');
      });
      setFadedIn(true);
    }, 160);
  }, [navigateTo, user, versusEmoji, versusHook]);

  const handleStudy = useCallback((mode: StudyMode, learnScope: LearnScope = activeSettings.learnScope ?? 'new') => {
    handleStart({ ...activeSettings, mode, learnScope });
  }, [activeSettings, handleStart]);

  if (authLoading) {
    return (
      <div style={{ height: 'var(--app-height)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
        <div>Loading…</div>
      </div>
    );
  }

  return (
    <div className="h-full w-full" style={{ opacity: fadedIn ? 1 : 0, transition: 'opacity 0.16s ease' }}>
      {view === 'home' && (
        <HomeScreen
          defaultSettings={activeSettings}
          personalBests={personalBests}
          user={user}
          onStart={handleStart}
          onViewProgress={() => navigateTo('account')}
          onViewLeaderboard={() => navigateTo('leaderboard')}
          onSignIn={() => setShowAuth(true)}
          onSignOut={signOut}
          onVersusMode={() => {
            if (!user) {
              setShowAuth(true);
              return;
            }
            setShowJoinModal(true);
          }}
          versusEmoji={versusEmoji}
          onVersusEmojiChange={setVersusEmoji}
          srs={progress.srs}
          ready={progress.ready}
        />
      )}

      {view === 'game' && (
        <Suspense fallback={<FullscreenFallback label="Loading game…" />}>
          <GameView
            key={gameKey}
            settings={activeSettings}
            globalStats={progress.globalStats}
            personalBests={personalBests}
            onBackToMenu={() => navigateTo('home')}
            onPlayAgain={() => handleStart(activeSettings)}
            onViewProgress={() => navigateTo('account')}
            onViewLeaderboard={() => navigateTo('leaderboard')}
            onFixMistakes={() => handleStudy('mistakes')}
            progress={progress}
            user={user}
            onSubmitScore={(score) => submitSessionScore(score, activeSettings)}
          />
        </Suspense>
      )}

      {view === 'study' && (
        <Suspense fallback={<FullscreenFallback label="Loading…" />}>
          <StudyView
            key={gameKey}
            settings={activeSettings}
            progress={progress}
            onBackToMenu={() => navigateTo('home')}
            onViewProgress={() => navigateTo('account')}
            onStart={handleStudy}
          />
        </Suspense>
      )}

      {view === 'bots' && (
        <Suspense fallback={<FullscreenFallback label="Loading match…" />}>
          <BotGameView
            key={gameKey}
            settings={activeSettings}
            user={user}
            emoji={versusEmoji}
            progress={progress}
            onBackToMenu={() => navigateTo('home')}
            onPlayAgain={() => handleStart(activeSettings)}
          />
        </Suspense>
      )}

      {view === 'facts' && (
        <Suspense fallback={<FullscreenFallback label="Loading facts…" />}>
          <FactsView settings={activeSettings} onBackToMenu={() => navigateTo('home')} />
        </Suspense>
      )}

      {view === 'account' && (
        <Suspense fallback={<FullscreenFallback label="Loading account…" />}>
          <AccountLanding
            user={user}
            progress={progress.progress}
            globalStats={progress.globalStats}
            personalBests={personalBests}
            confusions={progress.confusions}
            comiss={progress.comiss}
            srs={progress.srs}
            answers={progress.answers}
            onBack={() => navigateTo('home')}
            onReset={progress.resetProgress}
            onSignIn={() => setShowAuth(true)}
            onSignOut={signOut}
          />
        </Suspense>
      )}

      {view === 'leaderboard' && (
        <Suspense fallback={<FullscreenFallback label="Loading leaderboard…" />}>
          <LeaderboardView
            user={user}
            onBack={() => navigateTo('home')}
          />
        </Suspense>
      )}

      {view === 'versus-lobby' && (
        <Suspense fallback={<FullscreenFallback label="Loading versus…" />}>
          {versusHook.lobbyState ? (
            versusHook.lobbyState.status === 'playing' ? (
              <VersusGameView
                settings={versusHook.lobbyState.settings || activeSettings}
                user={user!}
                onBackToMenu={() => { versusHook.leaveLobby(); navigateTo('home'); }}
                versusHook={versusHook}
                progress={progress}
              />
            ) : (
              <VersusLobby
                lobbyState={versusHook.lobbyState}
                isHost={versusHook.isHost}
                error={versusHook.error}
                onStartGame={() => {
                  const settings = versusHook.lobbyState!.settings!;
                  const queue = buildQueue(settings);
                  void loadVersusGameViewModule();
                  versusHook.startGame(queue, settings);
                }}
                onLeave={() => { versusHook.leaveLobby(); navigateTo('home'); }}
              />
            )
          ) : versusHook.error ? (
            <div style={{ height: 'var(--app-height)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center', color: '#fff' }}>
              <div>{versusHook.error}</div>
              <button onClick={() => { versusHook.leaveLobby(); navigateTo('home'); }} className="btn">Back to menu</button>
            </div>
          ) : (
            <div style={{ height: 'var(--app-height)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, color: '#fff' }}>
              <span className="spinner" />
              Connecting to the lobby
            </div>
          )}
        </Suspense>
      )}

      {showJoinModal && (
        <Suspense fallback={null}>
          <JoinVersusModal
            onClose={() => setShowJoinModal(false)}
            onJoin={(code) => {
              void loadVersusLobbyModule();
              void loadVersusGameViewModule();
              setShowJoinModal(false);
              versusHook.joinLobby(code, versusEmoji);
              navigateTo('versus-lobby');
            }}
            emoji={versusEmoji}
            onEmojiChange={setVersusEmoji}
          />
        </Suspense>
      )}

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onSignIn={async (email, password) => {
            const err = await signIn(email, password);
            return err;
          }}
          onSignUp={async (email, password) => {
            const err = await signUp(email, password);
            return err;
          }}
        />
      )}
    </div>
  );
}
