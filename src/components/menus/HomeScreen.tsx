import { lazy, Suspense, useMemo, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { SettingsPanel } from './SettingsPanel';
import { UserMenu } from '../auth/UserMenu';
import { Icon } from '../ui/Icon';
import { Segmented } from '../ui/Segmented';
import { Stage } from '../ui/Stage';
import { getTimeMode } from '../../lib/leaderboard';
import { getDataset } from '../../lib/dataset';
import { loadGlobeMapModule } from '../../lib/preload';
import { memoryState } from '../../lib/srs';
import { isStudyMode, studyCounts } from '../../lib/studySession';
import type { CountryColorState, GameMode, GameSettings, SrsCard, StudyMode, Topic } from '../../types';

const OrbisGlobe = lazy(() => loadGlobeMapModule().then((module) => ({ default: module.GlobeMap })));

interface HomeScreenProps {
  defaultSettings: GameSettings;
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
  srs: Record<string, SrsCard>;
  ready: boolean; // saved progress has loaded, so a session can be planned
}

const VERSUS_EMOJI = ['🌍', '🦊', '🐼', '🦁', '🐸', '🦉', '🐙', '🐯', '🐻', '🦄', '🐱', '🐶', '🦋', '🐵'];

type QuizMode = 'country' | 'capital' | 'both';
const isQuiz = (mode: GameMode): mode is QuizMode => mode === 'country' || mode === 'capital' || mode === 'both';

const STUDY: { id: StudyMode; label: string; desc: string }[] = [
  { id: 'daily', label: 'Today', desc: 'What’s fading, what you got wrong and a few new places' },
  { id: 'learn', label: 'Learn', desc: 'Get shown new places, then tested on them' },
  { id: 'practice', label: 'Practice', desc: 'As long as you like, on anything you’ve met' },
  { id: 'mistakes', label: 'Fix mistakes', desc: 'Drill what you miss and what you mix it up with' },
  { id: 'check', label: 'Memory check', desc: 'No hints, no feedback until the end: see what stuck' },
];

const MORE: { id: GameMode; label: string; desc: string; account?: boolean }[] = [
  { id: 'facts', label: 'Facts', desc: 'Population, language and a good story' },
  { id: 'versus', label: 'Versus', desc: 'Race a friend on the same questions', account: true },
];

// Settings open below the fold, so bring them into view.
const scrollToSettings = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start', behavior: 'smooth' });

export function HomeScreen({
  defaultSettings, personalBests, user, onStart, onViewProgress, onViewLeaderboard,
  onSignIn, onSignOut, onVersusMode, versusEmoji, onVersusEmojiChange, srs, ready,
}: HomeScreenProps) {
  const [settings, setSettings] = useState<GameSettings>(defaultSettings);
  const [showSettings, setShowSettings] = useState(false);
  const topic: Topic = settings.topic ?? 'world';
  const isUs = topic === 'us-states';
  const mode = settings.mode;

  const quizLabels: Record<QuizMode, string> = { country: isUs ? 'States' : 'Countries', capital: 'Capitals', both: 'Both' };

  const counts = useMemo(() => studyCounts(settings, srs), [settings, srs]);
  const best = isQuiz(mode)
    ? personalBests[`${mode}_${getTimeMode(settings.timeLimitSeconds, settings.noTimeLimit)}`]
    : undefined;

  // The globe on the menu is your memory as it stands today: green where a place
  // is holding, amber where it's still being learned or has started to fade.
  const { memory, holding, fading } = useMemo(() => {
    const memory: Record<string, CountryColorState> = {};
    let holding = 0;
    let fading = 0;
    for (const card of Object.values(srs)) {
      if (card.promptType !== 'country' || !getDataset('world').byId.has(card.itemId)) continue;
      const state = memoryState(card);
      memory[card.itemId] = state === 'holding' ? 'correct' : 'skipped';
      if (state === 'holding') holding++;
      if (state === 'fading') fading++;
    }
    return { memory, holding, fading };
  }, [srs]);
  const intro = holding > 0
    ? `${holding} ${holding === 1 ? 'country is' : 'countries are'} holding in your memory, in green.${fading > 0 ? ` ${fading} ${fading === 1 ? 'is' : 'are'} fading.` : ''}`
    : Object.keys(memory).length > 0 ? 'Amber countries are still settling in. They turn green once you’ve remembered them for a week.'
    : 'Learn where every country is, even the tiny ones, and still know next year.';

  const badge: Record<StudyMode, string | null> = {
    daily: counts.due > 0 ? `${counts.due} due` : counts.seen > 0 ? 'Caught up' : null,
    mistakes: counts.mistakes > 0 ? `${counts.mistakes} open` : counts.seen > 0 ? 'None open' : null,
    learn: counts.unseen > 0 ? `${counts.unseen} new` : 'All met',
    practice: null,
    check: null,
  };

  const region = settings.regionFilter.length ? settings.regionFilter.join(', ') : isUs ? 'all regions' : 'whole world';
  const asks = settings.practicePrompts ?? 'both';
  const summary = (isStudyMode(mode) ? [
    mode === 'practice' ? 'Until you stop' : `Up to ${settings.studySize ?? 20} places`,
    asks === 'both' ? `${isUs ? 'states' : 'countries'} and capitals` : quizLabels[asks].toLowerCase(),
    region,
  ] : [
    settings.noTimeLimit ? 'No time limit' : settings.timeLimitSeconds === 60 ? '1 minute' : '5 minutes',
    region,
    ...(mode === 'versus' ? [] : [{
      typed: 'typed answers', locate: 'find it on the map', flag: 'name the flag', mixed: 'mixed questions',
    }[settings.answerFormats ?? 'typed']]),
  ]).join(', ');

  const startLabel = !ready ? 'Loading your progress'
    : isQuiz(mode) ? `Start ${mode === 'both' ? 'quiz' : quizLabels[mode].toLowerCase()}`
    : mode === 'daily' ? (counts.seen > 0 ? 'Start today’s session' : 'Start learning')
    : mode === 'learn' ? 'Learn new places'
    : mode === 'practice' ? 'Start practice'
    : mode === 'mistakes' ? 'Fix mistakes'
    : mode === 'check' ? 'Check my memory' : 'Explore facts';

  const modeRow = (m: { id: GameMode; label: string; desc: string; account?: boolean }, note?: string | null) => (
    <li key={m.id}>
      <button
        type="button"
        className="mode-row"
        aria-pressed={mode === m.id}
        onClick={() => (m.account && !user ? onSignIn() : setSettings((s) => ({ ...s, mode: m.id })))}
      >
        <span><b>{m.label}</b>{m.desc}</span>
        {m.account && !user ? <em>Sign in</em> : note ? <em>{note}</em> : null}
      </button>
    </li>
  );

  return (
    <Stage
      layout="home"
      map={(padding) => (
        <Suspense fallback={null}>
          <OrbisGlobe decorative colorMap={memory} padding={padding} />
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
        {intro}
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
        <h2>Study</h2>
        <ul className="mode-list">{STUDY.map((m) => modeRow(m, badge[m.id]))}</ul>
      </section>

      <section className="home-section">
        <h2>Quiz</h2>
        <Segmented
          label="Quiz on"
          options={(['country', 'capital', 'both'] as const).map((id) => ({ id, label: quizLabels[id] }))}
          value={isQuiz(mode) ? mode : null}
          onChange={(id) => setSettings((s) => ({ ...s, mode: id }))}
        />
      </section>

      {!isUs && (
        <section className="home-section">
          <h2>More</h2>
          <ul className="mode-list">{MORE.map((m) => modeRow(m))}</ul>
        </section>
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
          <button type="button" className="btn btn-primary btn-lg w-full" disabled={!ready} onClick={() => onStart(settings)}>{startLabel}</button>
        )}
      </div>
    </Stage>
  );
}
