import { lazy, Suspense, useMemo, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { SettingsPanel } from './SettingsPanel';
import { UserMenu } from '../auth/UserMenu';
import { Icon } from '../ui/Icon';
import { Segmented } from '../ui/Segmented';
import { Stage } from '../ui/Stage';
import { getTimeMode } from '../../lib/leaderboard';
import { loadGlobeMapModule } from '../../lib/preload';
import { learnPoolCounts } from '../../lib/learnScope';
import { getMastery } from '../../lib/progressStorage';
import type { CountryColorState, CountryProgress, GameMode, GameSettings, GlobalStats, Topic } from '../../types';

const OrbisGlobe = lazy(() => loadGlobeMapModule().then((module) => ({ default: module.GlobeMap })));

interface HomeScreenProps {
  defaultSettings: GameSettings;
  globalStats: GlobalStats;
  personalBests: Record<string, number>;
  user: User | null;
  onStart: (settings: GameSettings) => void;
  onViewProgress: () => void;
  onViewLeaderboard: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onVersusMode: () => void;
  versusEmoji: string;
  onVersusEmojiChange: (emoji: string) => void;
  dueToday?: number;
  progressData?: Record<string, CountryProgress>;
}

const VERSUS_EMOJI = ['🌍', '🦊', '🐼', '🦁', '🐸', '🦉', '🐙', '🐯', '🐻', '🦄', '🐱', '🐶', '🦋', '🐵'];

type QuizMode = 'country' | 'capital' | 'both';
const isQuiz = (mode: GameMode): mode is QuizMode => mode === 'country' || mode === 'capital' || mode === 'both';

const STUDY: { id: GameMode; label: string; desc: string; account?: boolean }[] = [
  { id: 'learn', label: 'Learn', desc: 'Meet new places, then get tested on them', account: true },
  { id: 'review', label: 'Daily review', desc: 'Catch places just before you forget them', account: true },
  { id: 'practice', label: 'Practice', desc: 'Drill the ones you miss most', account: true },
  { id: 'facts', label: 'Facts', desc: 'Population, language and a good story' },
  { id: 'versus', label: 'Versus', desc: 'Race a friend on the same questions', account: true },
];

const KNOWN = 0.6;

// Settings open below the fold, so bring them into view.
const scrollToSettings = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start', behavior: 'smooth' });

export function HomeScreen({
  defaultSettings, globalStats, personalBests, user, onStart, onViewProgress, onViewLeaderboard,
  onSignIn, onSignOut, onVersusMode, versusEmoji, onVersusEmojiChange, dueToday = 0, progressData,
}: HomeScreenProps) {
  const [settings, setSettings] = useState<GameSettings>(defaultSettings);
  const [showSettings, setShowSettings] = useState(false);
  const topic: Topic = settings.topic ?? 'world';
  const isUs = topic === 'us-states';
  const mode = settings.mode;

  const quizLabels: Record<QuizMode, string> = { country: isUs ? 'States' : 'Countries', capital: 'Capitals', both: 'Both' };
  const placeNoun = (n: number) => (isUs ? (n === 1 ? 'state' : 'states') : (n === 1 ? 'country' : 'countries'));

  const learnCounts = useMemo(
    () => (mode === 'learn' && progressData ? learnPoolCounts(settings, progressData) : null),
    [mode, settings, progressData],
  );
  const best = isQuiz(mode)
    ? personalBests[`${mode}_${getTimeMode(settings.timeLimitSeconds, settings.noTimeLimit)}`]
    : undefined;

  // The globe on the menu is your progress: every country you know is coloured in.
  const known = useMemo(() => {
    const map: Record<string, CountryColorState> = {};
    for (const p of Object.values(progressData ?? {})) {
      if (getMastery(p, 'country') >= KNOWN) map[p.countryId] = 'correct';
    }
    return map;
  }, [progressData]);
  const knownCount = Object.keys(known).length;

  const summary = [
    mode === 'review' || settings.noTimeLimit ? 'No time limit' : settings.timeLimitSeconds === 60 ? '1 minute' : '5 minutes',
    settings.regionFilter.length ? settings.regionFilter.join(', ') : isUs ? 'all regions' : 'whole world',
    ...(mode === 'versus' || mode === 'learn' ? [] : [{
      typed: 'typed answers', locate: 'find it on the map', flag: 'name the flag', mixed: 'mixed questions',
    }[settings.answerFormats ?? 'typed']]),
  ].join(', ');

  const startLabel = isQuiz(mode) ? `Start ${mode === 'both' ? 'quiz' : quizLabels[mode].toLowerCase()}`
    : mode === 'review' ? 'Start review'
    : mode === 'facts' ? 'Explore facts'
    : mode === 'practice' ? 'Start practice' : 'Start learning';

  return (
    <Stage
      layout="home"
      map={(padding) => (
        <Suspense fallback={null}>
          <OrbisGlobe decorative colorMap={known} padding={padding} />
        </Suspense>
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <h1 className="wordmark" aria-label="orbis">
          {/* The o is the ring that marks a country on the map. */}
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <circle cx="20" cy="20" r="15.5" fill="none" stroke="var(--target)" strokeWidth="8.500" />
            <circle cx="20" cy="20" r="4.500" fill="var(--target)" />
          </svg>
          rbis
        </h1>
        <div className="flex items-center">
          <button type="button" className="btn btn-plain btn-icon" aria-label="Leaderboard" title="Leaderboard" onClick={onViewLeaderboard}><Icon name="trophy" /></button>
          <button type="button" className="btn btn-plain btn-icon" aria-label="Your progress" title="Your progress" onClick={onViewProgress}><Icon name="person" /></button>
          {user ? <UserMenu user={user} onSignOut={onSignOut} /> : <button type="button" className="btn" onClick={onSignIn}>Sign in</button>}
        </div>
      </header>
      <p className="mt-2 text-lg" style={{ color: 'var(--text-2)' }}>
        {knownCount > 0
          ? `You know ${knownCount} ${knownCount === 1 ? 'country' : 'countries'}. They’re green on the globe.`
          : 'Learn where every country is, even the tiny ones.'}
        {globalStats.bestStreak > 1 && ` Longest run: ${globalStats.bestStreak}.`}
      </p>

      <div className="home-section">
        <Segmented
          label="Map"
          options={[{ id: 'world', label: 'World' }, { id: 'us-states', label: 'US states' }]}
          value={topic}
          onChange={(id) => setSettings((s) => ({
            ...s,
            topic: id,
            regionFilter: [],
            // Flags and facts only exist for countries.
            answerFormats: id === 'us-states' && s.answerFormats === 'flag' ? 'typed' : s.answerFormats,
            mode: id === 'us-states' && (s.mode === 'facts' || s.mode === 'versus') ? 'country' : s.mode,
          }))}
        />
      </div>

      <section className="home-section">
        <h2>Quiz</h2>
        <Segmented
          label="Quiz on"
          options={(['country', 'capital', 'both'] as const).map((id) => ({ id, label: quizLabels[id] }))}
          value={isQuiz(mode) ? mode : null}
          onChange={(id) => setSettings((s) => ({ ...s, mode: id }))}
        />
      </section>

      <section className="home-section">
        <h2>Study</h2>
        <ul className="mode-list">
          {STUDY.filter((m) => !isUs || (m.id !== 'facts' && m.id !== 'versus')).map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className="mode-row"
                aria-pressed={mode === m.id}
                onClick={() => (m.account && !user ? onSignIn() : setSettings((s) => ({ ...s, mode: m.id })))}
              >
                <span><b>{m.label}</b>{m.desc}</span>
                {m.account && !user ? <em>Sign in</em>
                  : m.id === 'review' ? <em>{dueToday > 0 ? `${dueToday} due` : 'All done'}</em> : null}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {learnCounts && learnCounts.remaining < learnCounts.total && (
        <div className="mt-5">
          <Segmented
            label="Where to begin"
            options={[
              { id: 'resume', label: 'Pick up where I left off', sub: learnCounts.remaining > 0 ? `${learnCounts.remaining} ${placeNoun(learnCounts.remaining)} left` : 'All learned, refresher' },
              { id: 'scratch', label: 'Start over', sub: `All ${learnCounts.total}` },
            ]}
            value={settings.learnScope ?? 'resume'}
            onChange={(id) => setSettings((s) => ({ ...s, learnScope: id }))}
          />
        </div>
      )}

      {mode === 'versus' && (
        <div className="mt-5">
          <h3 className="mb-2 text-lg">Play as</h3>
          <div className="flex flex-wrap gap-1">
            {VERSUS_EMOJI.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`Play as ${emoji}`}
                aria-pressed={versusEmoji === emoji}
                onClick={() => onVersusEmojiChange(emoji)}
                className="h-11 w-11 rounded-full border-2 text-xl"
                style={{ borderColor: versusEmoji === emoji ? 'var(--ink)' : 'transparent', background: versusEmoji === emoji ? 'var(--water)' : 'transparent' }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}

      {showSettings && mode !== 'facts' && (
        <div ref={scrollToSettings} className="home-section"><SettingsPanel settings={settings} onChange={setSettings} /></div>
      )}

      <div className="home-start">
        {mode !== 'facts' && (
          <div className="home-options">
            <p>{summary}{best ? `. Your best: ${best.toLocaleString()}` : ''}</p>
            <button type="button" className="btn" aria-expanded={showSettings} onClick={() => setShowSettings((s) => !s)}>
              {showSettings ? 'Done' : 'Change'}
            </button>
          </div>
        )}
        {mode === 'versus' ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onStart(settings)}>Host a match</button>
            <button type="button" className="btn btn-lg" onClick={onVersusMode}>Join a match</button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => onStart(settings)}>{startLabel}</button>
        )}
      </div>
    </Stage>
  );
}
