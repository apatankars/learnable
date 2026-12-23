import type { AnswerEvent, SrsCard } from '../types';
import {
  DAY_MS, HOLDING_DAYS, SOLID_DAYS, effectiveDue, endOfToday, isSpacedRecall, memoryState, srsKey,
} from './srs';

// Everything the account page says about learning, worked out from the memory
// cards (now) and the answer log (how it got here).

export type Stage = 'solid' | 'holding' | 'fading' | 'learning' | 'unseen';

export function stageOf(card: SrsCard, now = Date.now()): Exclude<Stage, 'unseen'> {
  const state = memoryState(card, now);
  return state === 'holding' && card.stability >= SOLID_DAYS ? 'solid' : state;
}

export function countStages(cards: SrsCard[], total: number, now = Date.now()): Record<Stage, number> {
  const counts = { solid: 0, holding: 0, fading: 0, learning: 0, unseen: Math.max(0, total - cards.length) };
  for (const card of cards) counts[stageOf(card, now)]++;
  return counts;
}

export interface DayValue { day: number; value: number } // day = its last moment

const MAX_HISTORY_DAYS = 90;

// Day by day, stepping by calendar date so clock changes don't shift anything.
function daysFrom(offset: number, count: number, now: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset + i);
    return endOfToday(d.getTime());
  });
}

const daysBetween = (from: number, to: number): number =>
  Math.round((endOfToday(to) - endOfToday(from)) / DAY_MS);

// How many items had been proven to last a week, at the end of each day since
// the log began.
export function stuckOverTime(answers: AnswerEvent[], cards: SrsCard[], now = Date.now()): DayValue[] {
  const log = answers.filter((e) => e.stabilityAfter !== null);
  if (log.length === 0) return [];
  // Where each item stood before its first logged answer. Items answered before
  // logging began, and not since, stand where they are now.
  const stability = new Map<string, number>();
  for (const e of log) {
    const key = srsKey(e.itemId, e.promptType);
    if (!stability.has(key)) stability.set(key, e.stabilityBefore ?? 0);
  }
  for (const card of cards) {
    const key = srsKey(card.itemId, card.promptType);
    if (!stability.has(key)) stability.set(key, card.stability);
  }
  const span = Math.min(MAX_HISTORY_DAYS, daysBetween(log[0].at, now) + 1);
  let next = 0;
  return daysFrom(1 - span, span, now).map((day) => {
    for (; next < log.length && log[next].at <= day; next++) {
      stability.set(srsKey(log[next].itemId, log[next].promptType), log[next].stabilityAfter!);
    }
    let value = 0;
    for (const s of stability.values()) if (s >= HOLDING_DAYS) value++;
    return { day, value };
  });
}

// Reviews falling due on each coming day; anything overdue is due today.
export function forecast(cards: SrsCard[], count = 14, now = Date.now()): DayValue[] {
  const days = daysFrom(0, count, now).map((day) => ({ day, value: 0 }));
  for (const card of cards) {
    const due = effectiveDue(card);
    const slot = days.find((d) => due <= d.day);
    if (slot) slot.value++;
  }
  return days;
}

const PACE_WINDOW_DAYS = 28;
const MIN_PACE_DAYS = 7;

// When everything will have stuck if the recent pace holds. Null when there's
// too little history, or no progress, to say anything honest.
export function projection(history: DayValue[], total: number, now = Date.now()): { perWeek: number; doneAt: number } | null {
  const recent = history.slice(-PACE_WINDOW_DAYS - 1);
  const days = recent.length - 1;
  if (days < MIN_PACE_DAYS) return null;
  const current = recent[days].value;
  const perDay = (current - recent[0].value) / days;
  if (perDay <= 0 || current >= total) return null;
  return { perWeek: perDay * 7, doneAt: now + ((total - current) / perDay) * DAY_MS };
}

export interface AnswerGroup {
  key: string;
  answers: number;
  right: number;
  recalls: number; // answers given after a gap of half a day or more…
  recalled: number; // …and how many of those were right, without a hint
  typicalMs: number | null; // median time of a right answer
}

export function groupAnswers(answers: AnswerEvent[], keyOf: (e: AnswerEvent) => string): AnswerGroup[] {
  const groups = new Map<string, AnswerEvent[]>();
  for (const e of answers) {
    const key = keyOf(e);
    const list = groups.get(key);
    if (list) list.push(e); else groups.set(key, [e]);
  }
  return [...groups].map(([key, list]) => {
    const right = list.filter((e) => e.correct);
    const spaced = list.filter(isSpacedRecall);
    const times = right.map((e) => e.timeMs).sort((a, b) => a - b);
    return {
      key,
      answers: list.length,
      right: right.length,
      recalls: spaced.length,
      recalled: spaced.filter((e) => e.correct && !e.hintUsed).length,
      typicalMs: times.length ? times[Math.floor(times.length / 2)] : null,
    };
  });
}
