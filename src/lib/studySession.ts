import type {
  AnswerFormat, ConfusionEdge, CountryEntry, GameMode, GameSettings, PromptType, SrsCard, StudyMode, Topic,
} from '../types';
import { getDataset, normalizeTopic } from './dataset';
import { confusionPartners } from './adaptive';
import {
  SPACED_GAP_DAYS, elapsedDays, isDue, isOpenMistake, isStruggling, memoryState, memoryStrength, retrievability, srsKey,
} from './srs';

export const STUDY_MODES: StudyMode[] = ['daily', 'learn', 'practice', 'mistakes', 'check'];
export const isStudyMode = (mode: GameMode): mode is StudyMode => (STUDY_MODES as GameMode[]).includes(mode);

// ── Study sessions ───────────────────────────────────────────────────────────
// planSession decides what a sitting should contain; StudySession decides what
// to ask next. Both are plain code with no React, so they can be simulated.
//
// Principles:
//  - Everything is asked cold first, new places included. Trying before being
//    told helps the answer stick, and skips lessons nobody needed. Learn is
//    the exception: there you've asked to be shown.
//  - Going over a whole region is a course: small sets, each shown, asked and
//    then tested with a few places from earlier sets (see course.ts).
//  - Right first time means done for today. Asking again would only measure
//    short-term memory.
//  - A miss is corrected, then must be recalled twice later in the session,
//    with other questions in between. That repairs it for today; only recall
//    on later days makes it count as known.
//  - A share of every session checks places that aren't due, so nothing is
//    ever filed away as finished.
//  - Practice goes on for as long as you like. It can't do harm, because
//    repeats in one sitting don't count as knowing (see srs.ts).

// 'lesson' is a place shown again in a course; 'recap' is the test after a set.
export type StudyKind = 'review' | 'mistake' | 'check' | 'new' | 'mixup' | 'lesson' | 'recap';

export interface StudyItem {
  id: string;
  promptType: PromptType;
  kind: StudyKind;
  set?: number; // courses only, from 0
}

export interface StudyPrompt extends StudyItem {
  format: AnswerFormat;
  attempt: number; // 1 = first time this session; 0 = a lesson, not a question
  taught: boolean; // the lesson was earlier this session and this is the first question since
}

export interface StudyPlan {
  mode: StudyMode;
  topic: Topic;
  items: StudyItem[];
  // Known places used as spacing when there's nothing else left to ask.
  spacers: StudyItem[];
  maxNewMisses: number;
  sets?: number; // courses only: how many in total
}

const CHECK_SHARE = 0.15;
const NEW_SHARE = { none: 0, some: 0.3, lots: 0.6 } as const;
// New places missed before a session stops adding more. Ones already known
// cost nothing, so only the misses count.
const NEW_MISSES = { none: 0, some: 6, lots: 12 } as const;

type Rng = () => number;

export function shuffle<T>(list: T[], rng: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function studyPromptTypes(settings: GameSettings): PromptType[] {
  const p = settings.practicePrompts ?? 'both';
  return p === 'both' ? ['country', 'capital'] : [p];
}

export function inScope(settings: GameSettings): CountryEntry[] {
  return getDataset(settings.topic).entries.filter((c) =>
    (settings.includeDependent || c.independent)
    && (settings.regionFilter.length === 0 || settings.regionFilter.includes(c.region)));
}

interface Pool {
  cards: SrsCard[];
  unseen: StudyItem[]; // easiest first
}

function poolFor(settings: GameSettings, srs: Record<string, SrsCard>, rng: Rng): Pool {
  const types = studyPromptTypes(settings);
  const cards: SrsCard[] = [];
  const unseen: (StudyItem & { rank: number })[] = [];
  for (const c of inScope(settings)) {
    for (const promptType of types) {
      const card = srs[srsKey(c.id, promptType)];
      if (card) { cards.push(card); continue; }
      // Learn where a place is before learning its capital.
      if (promptType === 'capital' && types.length > 1 && !srs[srsKey(c.id, 'country')]) continue;
      unseen.push({ id: c.id, promptType, kind: 'new', rank: c.difficulty + rng() * 0.9 });
    }
  }
  unseen.sort((a, b) => a.rank - b.rank);
  return { cards, unseen: unseen.map(({ id, promptType, kind }) => ({ id, promptType, kind })) };
}

export interface StudyCounts { due: number; mistakes: number; struggling: number; seen: number; unseen: number }

export function studyCounts(settings: GameSettings, srs: Record<string, SrsCard>, now = Date.now()): StudyCounts {
  const types = studyPromptTypes(settings);
  const counts = { due: 0, mistakes: 0, struggling: 0, seen: 0, unseen: 0 };
  for (const c of inScope(settings)) {
    for (const promptType of types) {
      const card = srs[srsKey(c.id, promptType)];
      if (!card) { counts.unseen++; continue; }
      counts.seen++;
      if (isDue(card, now)) counts.due++;
      if (isOpenMistake(card)) counts.mistakes++;
      if (isStruggling(card, now)) counts.struggling++;
    }
  }
  return counts;
}

export function planSession(
  mode: StudyMode,
  settings: GameSettings,
  srs: Record<string, SrsCard>,
  confusions: ConfusionEdge[],
  now = Date.now(),
  rng: Rng = Math.random,
): StudyPlan {
  const size = settings.studySize ?? 20;
  const pace = settings.studyNew ?? 'some';
  const { cards, unseen } = poolFor(settings, srs, rng);
  const topic = normalizeTopic(settings.topic);

  // One question per place per session: "What is the capital of Chad?" would
  // give away "Which country is this?" a minute later.
  const used = new Set<string>();
  const items: StudyItem[] = [];
  const take = (from: StudyItem[], limit: number) => {
    let taken = 0;
    for (const item of from) {
      if (taken >= limit || items.length >= size) break;
      if (used.has(item.id)) continue;
      used.add(item.id);
      items.push(item);
      taken++;
    }
  };
  const as = (kind: StudyKind) => (c: SrsCard): StudyItem => ({ id: c.itemId, promptType: c.promptType, kind });

  const rested = cards.filter((c) => elapsedDays(c, now) >= SPACED_GAP_DAYS);
  const due = cards.filter((c) => isDue(c, now)).sort((a, b) => retrievability(a, now) - retrievability(b, now));
  // Longest unseen first, with some luck so checks can't be predicted.
  const notDue = rested.filter((c) => !isDue(c, now))
    .map((c) => ({ c, rank: elapsedDays(c, now) * (0.5 + rng()) }))
    .sort((a, b) => b.rank - a.rank).map(({ c }) => c);

  if (mode === 'check') {
    // A sample of everything seen, whether due or not. Anything answered
    // earlier today is left out: it would only flatter the result.
    take(shuffle(rested, rng).map(as('review')), size);
    take(unseen, size);
    return { mode, topic, items: shuffle(items, rng), spacers: [], maxNewMisses: Infinity };
  }

  if (mode === 'practice') {
    // Everything met so far, weakest first with some luck, going round and
    // round. Early on, new places fill it out.
    const pool = cards.map((c) => ({ item: as('review')(c), rank: memoryStrength(c, now) + rng() * 0.5 }))
      .sort((a, b) => a.rank - b.rank).map(({ item }) => item);
    if (pool.length < size) pool.push(...unseen.slice(0, size - pool.length));
    return { mode, topic, items: pool, spacers: [], maxNewMisses: Infinity };
  }

  if (mode === 'learn') {
    take(unseen, size);
    // Nothing left to meet: go over what's still settling in.
    take([...cards].filter((c) => memoryState(c, now) === 'learning')
      .sort((a, b) => memoryStrength(a, now) - memoryStrength(b, now)).map(as('review')), size);
  } else if (mode === 'mistakes') {
    const open = cards.filter(isOpenMistake)
      .sort((a, b) => Number(isDue(b, now)) - Number(isDue(a, now)) || b.lapses - a.lapses);
    // Bring in what each one gets mixed up with, so the two are told apart.
    const drills: StudyItem[] = [];
    for (const card of open) {
      drills.push(as('mistake')(card));
      const partner = confusionPartners(confusions, card.itemId, card.promptType)
        .find(({ id }) => srs[srsKey(id, card.promptType)]);
      if (partner) drills.push({ id: partner.id, promptType: card.promptType, kind: 'mixup' });
    }
    const scope = new Set(inScope(settings).map((c) => c.id));
    take(drills.filter((d) => scope.has(d.id)), size);
  } else {
    const checks = Math.min(notDue.length, Math.max(1, Math.round(size * CHECK_SHARE)));
    // With a backlog, catching up comes before anything new.
    const drowning = due.length > size * 2;
    const fresh = pace === 'none' || drowning ? 0 : Math.min(unseen.length, Math.round(size * NEW_SHARE[pace]));
    take(due.map((c) => as(isOpenMistake(c) ? 'mistake' : 'review')(c)), size - checks - fresh);
    take(notDue.map(as('check')), checks);
    // Room left over goes to new places, then to more checks.
    if (pace !== 'none' && !drowning) take(unseen, size);
    take(due.map(as('review')), size);
    take(notDue.map(as('check')), size);
  }

  const spacers = notDue.filter((c) => !used.has(c.itemId) && memoryState(c, now) !== 'learning')
    .slice(0, Math.ceil(size / 4)).map(as('check'));
  if (mode === 'learn') return { mode, topic, items, spacers, maxNewMisses: Infinity };
  return { mode, topic, items: shuffle(items, rng), spacers, maxNewMisses: NEW_MISSES[pace] };
}

// ── Running a session ────────────────────────────────────────────────────────

const RECOVERIES = 2; // spaced recalls owed after a miss
const GAP_AFTER_LESSON = 2; // other questions or lessons before a new place is asked
const GAP_AFTER_MISS = 3; // other questions before a missed item returns…
const GAP_AFTER_RECOVERY = 7; // …and before its second recall
const MAX_REPAIRING = 6; // missed items in play before anything else is added
const MAX_LEARNING = 4; // the same, for places just taught in Learn
const PRACTICE_GAP = 8; // questions before practice returns to a place, if it can
const MAX_MISSES = 3; // then leave it for tomorrow: more tries today won't help
const MAX_MIXUPS = 5; // look-alikes pulled in by mistakes

interface Entry extends StudyItem {
  owed: number;
  asked: number;
  misses: number;
  lastAsked: number;
  readyAt: number;
  lastFormat?: AnswerFormat;
  firstTry?: boolean;
  taught?: boolean;
}

export interface StudyOutcome extends StudyItem {
  firstTry: boolean;
  repaired: boolean;
}

export class StudySession {
  readonly plan: StudyPlan;
  private waiting: Entry[];
  private repairing: Entry[] = [];
  private finished: Entry[] = [];
  private answered = new Set<Entry>();
  private lastSeen = new Map<string, number>(); // by place, whatever the question
  private spacers: Entry[];
  private current: Entry | null = null;
  private clock = 0;
  private newMisses = 0;
  private mixups = 0;
  private varied: boolean;
  private rng: Rng;

  constructor(plan: StudyPlan, varied = true, rng: Rng = Math.random) {
    this.plan = plan;
    this.varied = varied;
    this.rng = rng;
    this.waiting = plan.items.map((i) => this.entry(i));
    this.spacers = plan.spacers.map((i) => this.entry(i));
  }

  private entry(item: StudyItem): Entry {
    return {
      ...item, asked: 0, misses: 0, lastAsked: -Infinity, readyAt: 0,
      // In the mistakes drill one right answer isn't enough to let it go.
      owed: this.plan.mode === 'mistakes' && item.kind === 'mistake' ? RECOVERIES : 1,
    };
  }

  get progress() {
    return {
      done: this.finished.length,
      total: this.finished.length + this.waiting.length + this.repairing.length
        + (this.current && !this.repairing.includes(this.current) ? 1 : 0),
      repairing: this.repairing.filter((e) => e.misses > 0).length,
    };
  }

  isRepairing(id: string): boolean {
    return this.repairing.some((e) => e.id === id);
  }

  get outcomes(): StudyOutcome[] {
    return [...this.answered].map((e) => ({
      id: e.id, promptType: e.promptType, kind: e.kind,
      firstTry: Boolean(e.firstTry), repaired: e.misses > 0 && e.owed === 0,
    }));
  }

  next(): StudyPrompt | null {
    const entry = this.pick();
    if (!entry) { this.current = null; return null; }
    this.current = entry;
    this.clock++;
    entry.lastAsked = this.clock;
    this.lastSeen.set(entry.id, this.clock);
    if (this.plan.mode === 'learn' && startsWithLesson(entry) && !entry.taught) {
      return { id: entry.id, promptType: entry.promptType, kind: entry.kind, set: entry.set, format: 'typed', attempt: 0, taught: false };
    }
    entry.asked++;
    entry.lastFormat = this.formatFor(entry);
    return { id: entry.id, promptType: entry.promptType, kind: entry.kind, set: entry.set, format: entry.lastFormat, attempt: entry.asked, taught: Boolean(entry.taught) && entry.asked === 1 };
  }

  // The lesson has been read; ask about it once something else has come between.
  finishLesson(): void {
    const entry = this.current;
    if (!entry) return;
    this.current = null;
    entry.taught = true;
    entry.owed = RECOVERIES;
    this.hold(entry, GAP_AFTER_LESSON);
  }

  // `clean` is false when a hint did part of the work.
  answer({ correct, clean = true, mistakenFor }: { correct: boolean; clean?: boolean; mistakenFor?: string }): void {
    const entry = this.current;
    if (!entry) return;
    this.current = null;
    entry.firstTry ??= correct && clean;
    this.answered.add(entry);

    // A memory check only measures; repair happens afterwards.
    if (this.plan.mode === 'check') { this.finished.push(entry); return; }

    if (correct) {
      if (clean) entry.owed--;
      if (entry.owed <= 0) return this.finish(entry);
      this.hold(entry, clean ? GAP_AFTER_RECOVERY : GAP_AFTER_MISS);
      return;
    }

    if (entry.kind === 'new' && entry.misses === 0) this.newMisses++;
    entry.misses++;
    entry.owed = RECOVERIES;
    if (mistakenFor) this.addMixup(mistakenFor, entry.promptType);
    if (entry.misses >= MAX_MISSES) return this.finish(entry);
    this.hold(entry, GAP_AFTER_MISS);
  }

  private finish(entry: Entry) {
    this.repairing = this.repairing.filter((e) => e !== entry);
    if (this.plan.mode === 'practice') {
      // Back of the line for another go later.
      entry.owed = 1;
      entry.misses = 0;
      this.waiting.push(entry);
    } else {
      this.finished.push(entry);
    }
  }

  private hold(entry: Entry, gap: number) {
    entry.readyAt = this.clock + gap + Math.floor(this.rng() * 3);
    if (!this.repairing.includes(entry)) this.repairing.push(entry);
  }

  // Ask about the place it was mistaken for too, a few questions later.
  private addMixup(id: string, promptType: PromptType) {
    const known = [...this.waiting, ...this.repairing, ...this.finished].some((e) => e.id === id);
    if (known || this.mixups >= MAX_MIXUPS || !getDataset(this.plan.topic).byId.has(id)) return;
    this.mixups++;
    this.spacers = this.spacers.filter((e) => e.id !== id);
    this.waiting.splice(Math.min(this.waiting.length, 2 + Math.floor(this.rng() * 3)), 0, this.entry({ id, promptType, kind: 'mixup' }));
  }

  private pick(): Entry | null {
    if (this.newMisses >= this.plan.maxNewMisses) {
      this.waiting = this.waiting.filter((e) => e.kind !== 'new');
    }
    const repairs = [...this.repairing].sort((a, b) => a.readyAt - b.readyAt);
    // An item is ready once enough other questions have been asked since.
    const ready = repairs.find((e) => e.readyAt <= this.clock && this.sinceSeen(e.id) >= 2);
    if (ready) return ready;

    // With this many in play they space each other out.
    if (repairs.length >= (this.plan.mode === 'learn' ? MAX_LEARNING : MAX_REPAIRING)) {
      const rested = repairs.find((e) => this.sinceSeen(e.id) >= GAP_AFTER_LESSON);
      if (rested) return rested;
    }
    if (this.plan.mode === 'practice') {
      // Not the same place again too soon, even as a different question.
      for (const gap of [PRACTICE_GAP, 2]) {
        const recent = new Set([...this.waiting, ...this.repairing].filter((e) => this.clock - e.lastAsked < gap).map((e) => e.id));
        const index = this.waiting.findIndex((e) => !recent.has(e.id));
        if (index !== -1) return this.waiting.splice(index, 1)[0];
      }
    } else if (this.plan.sets) {
      return this.pickInCourse(repairs);
    } else if (this.waiting.length) {
      return this.waiting.shift()!;
    }

    if (repairs.length) {
      const spacer = this.spacers.shift();
      if (spacer) return spacer;
      // Out of other things to ask: come back early, but never straight away.
      const early = repairs.find((e) => this.clock - e.lastAsked >= 2);
      if (early) return early;
      // Only an echo is left. Stop; it's still due and comes back next time.
    }
    return null;
  }

  // Nothing is ready to repeat. Finish testing this set before showing the next.
  private pickInCourse(repairs: Entry[]): Entry | null {
    const take = (index: number) => this.waiting.splice(index, 1)[0];
    const lesson = this.waiting.findIndex(startsWithLesson);
    // Not a place's capital straight after a question about the place.
    const fresh = this.waiting.findIndex((e) =>
      startsWithLesson(e) && e.set === this.waiting[lesson].set && this.sinceSeen(e.id) >= 2);
    if (lesson === 0 && fresh !== -1) return take(fresh);

    // A place still being repaired isn't ready for the test.
    const held = new Set(this.repairing.map((e) => e.id));
    const tests = lesson === -1 ? this.waiting : this.waiting.slice(0, lesson);
    for (const gap of [GAP_AFTER_MISS, 2]) {
      const index = tests.findIndex((e) => !held.has(e.id) && this.sinceSeen(e.id) >= gap);
      if (index !== -1) return take(index);
    }
    const early = repairs.find((e) => this.sinceSeen(e.id) >= 2);
    if (early) return early;
    return lesson === -1 ? null : take(fresh === -1 ? lesson : fresh);
  }

  private sinceSeen(id: string): number {
    return this.clock - (this.lastSeen.get(id) ?? -Infinity);
  }

  // Change the cue between recalls so it's the place that's learned, not the
  // question.
  private formatFor(entry: Entry): AnswerFormat {
    if (!this.varied) return 'typed';
    const other: AnswerFormat = entry.promptType === 'country' ? 'locate'
      : capitalNamesPlace(this.plan.topic, entry.id) ? 'typed' : 'reverse';
    if (entry.asked === 1) return startsWithLesson(entry) || this.rng() < 0.5 ? 'typed' : other;
    // First retry repeats the question that was missed; after that, switch.
    if (entry.owed === RECOVERIES) return entry.lastFormat ?? 'typed';
    return entry.lastFormat === 'typed' ? other : 'typed';
  }
}

const startsWithLesson = (item: StudyItem): boolean => item.kind === 'new' || item.kind === 'lesson';

// "Kuwait City is the capital of which country?" isn't a question.
function capitalNamesPlace(topic: Topic, id: string): boolean {
  const entry = getDataset(topic).byId.get(id);
  if (!entry) return true;
  const [name, capital] = [entry.name.toLowerCase(), entry.capital.toLowerCase()];
  return capital.includes(name) || name.includes(capital);
}
