import type {
  ConfusionEdge, CountryProgress, GlobalStats, AnswerEvent, SrsCard, UserSettings, CountryEntry,
} from '../types';
import { DEFAULT_ABILITY, seedRating } from './adaptive';
import countriesData from '../data/countries.json';

const SETTINGS_KEY = 'learnable_settings';

const difficultyById = new Map(
  (countriesData as CountryEntry[]).map(c => [c.id, c.difficulty as number]),
);

// What a signed-out visitor has learned. Remembering is the whole point, so it's
// kept on this device until they make an account, which then takes it over.
export interface GuestData {
  progress: Record<string, CountryProgress>;
  stats: GlobalStats;
  srs: Record<string, SrsCard>;
  confusions: ConfusionEdge[];
  answers: AnswerEvent[];
}

const GUEST_KEY = 'learnable_guest';

export function loadGuest(): GuestData {
  const empty: GuestData = { progress: {}, stats: defaultGlobalStats(), srs: {}, confusions: [], answers: [] };
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch {
    return empty;
  }
}

export function saveGuest(data: GuestData): void {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked: carry on for this visit only.
  }
}

export function clearGuest(): void {
  localStorage.removeItem(GUEST_KEY);
}

export function loadSettings(): UserSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSettings(settings: UserSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function defaultGlobalStats(): GlobalStats {
  return {
    totalSessions: 0,
    totalScore: 0,
    bestScore: 0,
    bestStreak: 0,
    daysPlayed: [],
    lastPlayed: 0,
    versusWins: 0,
    versusLosses: 0,
    modeStats: {},
    countryAbility: DEFAULT_ABILITY,
    capitalAbility: DEFAULT_ABILITY,
  };
}

export function defaultProgress(countryId: string): CountryProgress {
  const seed = seedRating(difficultyById.get(countryId) ?? 2);
  return {
    countryId,
    countryAttempts: 0, countryCorrect: 0, countryLastSeen: 0, countryConsecutiveCorrect: 0,
    capitalAttempts: 0, capitalCorrect: 0, capitalLastSeen: 0, capitalConsecutiveCorrect: 0,
    countryRating: seed, capitalRating: seed,
  };
}
