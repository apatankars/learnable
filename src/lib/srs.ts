import type {
  AnswerEvent, AttemptResult, CountryProgress, PromptType, SrsCard, SrsGrade,
} from '../types';
import { expectedScore } from './adaptive';

// ── The memory model ─────────────────────────────────────────────────────────
// Each (item, promptType) pair has a card with `stability` (days until the
// chance of recall falls to 90%) and `difficulty` (1..10).
//
// The rule everything rests on: a correct answer is worth as much as the risk
// that it would have been forgotten. Answering again a minute later proves
// nothing, so it earns nothing, however many times it's repeated. Only recall
// across a real gap makes an interval grow. The curve and growth formula follow
// FSRS (github.com/open-spaced-repetition), with rounded default weights.

export const DAY_MS = 24 * 3600 * 1000;

const MAX_STABILITY_DAYS = 365;
const MIN_STABILITY_DAYS = 0.4;
// Nothing is ever finished: even the best-known place returns within 3 months.
export const MAX_INTERVAL_DAYS = 90;
// However strong a memory was, a miss brings it back within two days.
const MAX_LAPSED_STABILITY_DAYS = 2;
// Attempts closer together than this are the same sitting.
export const SPACED_GAP_DAYS = 0.5;

// Below a week it's still being learned; from three weeks it's solid.
export const HOLDING_DAYS = 7;
export const SOLID_DAYS = 21;
const FADING_BELOW = 0.85;

// First ever answer: how long a memory that produced this answer should last.
const FIRST_STABILITY: Record<SrsGrade, number> = { again: 0.4, hard: 1, good: 3, easy: 8 };
const GRADE_GROWTH: Record<Exclude<SrsGrade, 'again'>, number> = { hard: 0.4, good: 1, easy: 1.4 };

export const srsKey = (itemId: string, promptType: PromptType): string =>
  `${itemId}:${promptType}`;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

// ── Reading an attempt ───────────────────────────────────────────────────────
// There are no "how well did you know it?" buttons: speed and slips say it.
const EXACT_FUZZY_EPSILON = 0.05; // above this the answer had typos

export function gradeFromAttempt(result: AttemptResult): SrsGrade {
  if (!result.correct) return 'again';
  // Finding a place takes longer than naming it: the globe has to be turned.
  const pace = result.answerFormat === 'locate' ? 2 : 1;
  const fuzzy = result.fuzzyScore > EXACT_FUZZY_EPSILON;
  if (fuzzy || result.hintUsed || result.timeTaken > 12_000 * pace) return 'hard';
  // Allow for typing: "Fiji" and "Bosnia and Herzegovina" aren't the same race.
  const easyMs = result.answerFormat === 'locate' ? 5_000 : 2_500 + 180 * result.userInput.length;
  return result.timeTaken <= easyMs ? 'easy' : 'good';
}

// ── Forgetting ───────────────────────────────────────────────────────────────

export const elapsedDays = (card: SrsCard, now = Date.now()): number =>
  Math.max(0, now - card.lastReviewAt) / DAY_MS;

export function recallChance(days: number, stability: number): number {
  return Math.pow(1 + (19 / 81) * (days / Math.max(stability, 0.01)), -0.5);
}

export const retrievability = (card: SrsCard, now = Date.now()): number =>
  recallChance(elapsedDays(card, now), card.stability);

// ── Scheduling ───────────────────────────────────────────────────────────────

function startOfTomorrow(now: number): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

// Never the same day (sleep has to come between), never beyond the cap, and
// spread a little so items learned together don't stay in lockstep.
function nextDue(stability: number, scale: number, now: number): number {
  const days = Math.min(MAX_INTERVAL_DAYS, stability * scale) * (0.88 + Math.random() * 0.12);
  return Math.max(startOfTomorrow(now), now + days * DAY_MS);
}

export function createCard(
  itemId: string,
  promptType: PromptType,
  itemRating: number,
  ability: number,
  grade: SrsGrade,
  now = Date.now(),
  scale = 1,
  taught = false,
): SrsCard {
  const base = 8 - 6 * expectedScore(ability, itemRating);
  // Right after a lesson, a right answer only repeats what was on screen.
  const stability = taught ? MIN_STABILITY_DAYS : FIRST_STABILITY[grade];
  return {
    itemId, promptType, stability,
    difficulty: clamp(base + { again: 1.5, hard: 0.5, good: 0, easy: -1 }[grade], 1, 10),
    dueAt: grade === 'again' ? now : nextDue(stability, scale, now),
    reps: 1,
    lapses: grade === 'again' ? 1 : 0,
    lastReviewAt: now,
  };
}

// `scale` stretches or shrinks intervals to fit how fast this person forgets
// (see personalScale). `taught`: the place was shown in a lesson moments ago.
export function reviewCard(card: SrsCard, grade: SrsGrade, now = Date.now(), scale = 1, taught = false): SrsCard {
  const gap = elapsedDays(card, now);
  const spaced = gap >= SPACED_GAP_DAYS;

  if (grade === 'again') {
    const relearned = 0.9 * Math.pow(card.stability, 0.35) * (1.2 - 0.04 * card.difficulty);
    return {
      ...card,
      stability: clamp(Math.min(card.stability, relearned), MIN_STABILITY_DAYS, MAX_LAPSED_STABILITY_DAYS),
      // Missing it twice in one sitting is one slip, not two.
      difficulty: clamp(card.difficulty + (spaced ? 1 : 0), 1, 10),
      lapses: card.lapses + (spaced || card.lapses === 0 ? 1 : 0),
      dueAt: now, // stays due until it's been recalled
      reps: card.reps + 1,
      lastReviewAt: now,
    };
  }

  // Echoing a lesson says nothing about the memory from before it, so that is
  // neither raised nor lowered. It has to prove itself tomorrow instead.
  if (taught) {
    return { ...card, dueAt: nextDue(MIN_STABILITY_DAYS, scale, now), reps: card.reps + 1, lastReviewAt: now };
  }

  const risk = 1 - recallChance(gap, card.stability);
  const growth = 4.4 * (11 - card.difficulty) * Math.pow(card.stability, -0.14)
    * (Math.exp(0.94 * risk) - 1) * GRADE_GROWTH[grade];
  const stability = clamp(card.stability * (1 + growth), MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
  const drift = spaced ? { hard: 0.4, good: -0.1, easy: -0.4 }[grade] : 0;
  return {
    ...card,
    stability,
    difficulty: clamp(card.difficulty + drift, 1, 10),
    // Repeating it in the same sitting can't put off a review already set.
    dueAt: !spaced && card.dueAt > now ? card.dueAt : nextDue(stability, scale, now),
    reps: card.reps + 1,
    lastReviewAt: now,
  };
}

// Backfill for attempts from before cards existed. That history can't tell a
// spaced answer from a crammed one, so it only earns a week: the item then has
// to prove itself.
export function seedCardFromHistory(
  progress: CountryProgress,
  promptType: PromptType,
  ability: number,
  now = Date.now(),
): SrsCard | null {
  const isCountry = promptType === 'country';
  const attempts = isCountry ? progress.countryAttempts : progress.capitalAttempts;
  if (attempts === 0) return null;
  const correct = isCountry ? progress.countryCorrect : progress.capitalCorrect;
  const run = isCountry ? progress.countryConsecutiveCorrect : progress.capitalConsecutiveCorrect;
  const rating = isCountry ? progress.countryRating : progress.capitalRating;
  const lastSeen = (isCountry ? progress.countryLastSeen : progress.capitalLastSeen) || now;
  const p = expectedScore(ability, rating);
  const stability = run === 0 ? MIN_STABILITY_DAYS : clamp((0.5 + 4 * p * p) * (1 + 0.3 * run), 0.5, HOLDING_DAYS);
  return {
    itemId: progress.countryId, promptType, stability,
    difficulty: clamp(8 - 6 * p, 1, 10),
    dueAt: lastSeen + stability * DAY_MS,
    reps: attempts,
    lapses: run < 2 && correct < attempts ? 1 : 0,
    lastReviewAt: lastSeen,
  };
}

// An answer given after a real gap, never a same-session repeat: the only
// evidence of whether something has actually stuck.
type SpacedRecall = AnswerEvent & { elapsedDays: number; stabilityBefore: number };
export const isSpacedRecall = (e: AnswerEvent): e is SpacedRecall =>
  e.format !== 'flag' && e.stabilityBefore !== null && (e.elapsedDays ?? 0) >= SPACED_GAP_DAYS;

// ── Fitting the schedule to the person ───────────────────────────────────────
// The model predicts how often each spaced recall should succeed. If this
// person does worse than predicted their intervals shrink; if better, they
// stretch. Maximum likelihood over a small grid, held near 1 by a prior so a
// bad day can't swing it.
const SCALES = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5];
const MIN_EVENTS_TO_FIT = 15;

export function personalScale(answers: AnswerEvent[]): number {
  const recent = answers.filter(isSpacedRecall).slice(-200);
  if (recent.length < MIN_EVENTS_TO_FIT) return 1;
  let best = 1;
  let bestScore = -Infinity;
  for (const scale of SCALES) {
    let score = -4 * Math.log(scale) ** 2;
    for (const e of recent) {
      const p = clamp(recallChance(e.elapsedDays, e.stabilityBefore * scale), 0.01, 0.99);
      score += Math.log(e.correct && !e.hintUsed ? p : 1 - p);
    }
    if (score > bestScore) { bestScore = score; best = scale; }
  }
  return best;
}

// ── What a card says right now ───────────────────────────────────────────────

// 0..1. Combines how long the memory has been proven to last with how much of
// it is left today, so it sinks again when a place is neglected.
export function memoryStrength(card: SrsCard | undefined, now = Date.now()): number {
  if (!card) return 0;
  return Math.min(1, Math.sqrt(card.stability / SOLID_DAYS)) * retrievability(card, now);
}

export type MemoryState = 'learning' | 'holding' | 'fading';

export function memoryState(card: SrsCard, now = Date.now()): MemoryState {
  if (card.stability < HOLDING_DAYS) return 'learning';
  return retrievability(card, now) < FADING_BELOW ? 'fading' : 'holding';
}

// Missed, and not yet recalled across a gap long enough to call it fixed.
export const isOpenMistake = (card: SrsCard): boolean =>
  card.lapses > 0 && card.stability < HOLDING_DAYS;

// Worth going over again: open mistakes, and places that were known but are
// slipping away.
export const isStruggling = (card: SrsCard, now = Date.now()): boolean =>
  isOpenMistake(card) || memoryState(card, now) === 'fading';

export function endOfToday(now = Date.now()): number {
  return startOfTomorrow(now) - 1;
}

// Schedules saved before the interval cap existed can lie a year out, so the
// cap is applied here too.
export const effectiveDue = (card: SrsCard): number =>
  Math.min(card.dueAt, card.lastReviewAt + MAX_INTERVAL_DAYS * DAY_MS);

export function isDue(card: SrsCard, now = Date.now()): boolean {
  return effectiveDue(card) <= endOfToday(now);
}

// "tomorrow", "in 5 days", "in 3 weeks"
export function whenDue(card: SrsCard, now = Date.now()): string {
  const days = Math.ceil((effectiveDue(card) - endOfToday(now)) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 14) return `in ${days} days`;
  return days < 60 ? `in ${Math.round(days / 7)} weeks` : `in ${Math.round(days / 30)} months`;
}

export function dueCounts(cards: SrsCard[], now = Date.now()): { today: number; tomorrow: number; week: number } {
  const today = endOfToday(now);
  const counts = { today: 0, tomorrow: 0, week: 0 };
  for (const c of cards) {
    const due = effectiveDue(c);
    if (due <= today) counts.today++;
    else if (due <= today + DAY_MS) counts.tomorrow++;
    if (due <= today + 6 * DAY_MS) counts.week++;
  }
  return counts;
}

// Share recalled after each length of gap: the honest measure of retention.
export const RECALL_BUCKETS = [
  { label: 'After 1 to 3 days', min: SPACED_GAP_DAYS, max: 3 },
  { label: 'After 3 to 14 days', min: 3, max: 14 },
  { label: 'After 2 weeks or more', min: 14, max: Infinity },
];

export function recallByGap(events: { elapsedDays: number; correct: boolean }[]) {
  return RECALL_BUCKETS.map(({ label, min, max }) => {
    const hits = events.filter((e) => e.elapsedDays >= min && e.elapsedDays < max);
    return { label, total: hits.length, right: hits.filter((e) => e.correct).length };
  });
}
