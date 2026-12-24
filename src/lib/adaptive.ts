import type {
  PromptType, ConfusionEdge, ConfusionPair, ComissPair,
} from '../types';

// ── Elo ratings ────────────────────────────────────────────────────────────────
// Each answer is treated as a match between the user's ability and the item's
// difficulty. A correct answer raises the user's ability and lowers (makes
// "easier") the item's rating for that user; a wrong answer does the reverse.
// This is the same math Khan Academy / chess use, and gives a per-user estimate
// of which items are genuinely hard *for this person* — distinct from raw
// accuracy.

export const DEFAULT_ABILITY = 1500;

// Seed an item's rating from its static difficulty (1=easy … 3=hard).
export function seedRating(difficulty: number): number {
  return { 1: 1300, 2: 1500, 3: 1700 }[difficulty] ?? 1500;
}

export function expectedScore(ability: number, itemRating: number): number {
  return 1 / (1 + Math.pow(10, (itemRating - ability) / 400));
}

// K is larger while an item is "provisional" (few attempts) so it converges fast.
function kFactor(attempts: number): number {
  return attempts < 5 ? 48 : 24;
}

export interface RatingUpdate {
  ability: number;
  itemRating: number;
}

export function updateRatings(
  ability: number,
  itemRating: number,
  correct: boolean,
  itemAttempts: number,
): RatingUpdate {
  const expected = expectedScore(ability, itemRating);
  const k = kFactor(itemAttempts);
  const delta = k * ((correct ? 1 : 0) - expected);
  return {
    ability: ability + delta,
    itemRating: itemRating - delta,
  };
}

// ── Confusion graph ──────────────────────────────────────────────────────────────

// Items most often confused *with* `itemId`, strongest first. Study asks
// about both so they have to be told apart.
export function confusionPartners(
  edges: ConfusionEdge[],
  itemId: string,
  promptType?: PromptType,
): { id: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of edges) {
    if (promptType && e.promptType !== promptType) continue;
    let other: string | null = null;
    if (e.shownId === itemId) other = e.answeredId;
    else if (e.answeredId === itemId) other = e.shownId;
    if (other) counts.set(other, (counts.get(other) ?? 0) + e.count);
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count);
}

// Collapse directed edges into symmetric pairs for display, sorted by total count.
export function topConfusionPairs(edges: ConfusionEdge[], limit = 10): ConfusionPair[] {
  const merged = new Map<string, ConfusionPair>();
  for (const e of edges) {
    const [aId, bId] = e.shownId < e.answeredId
      ? [e.shownId, e.answeredId] : [e.answeredId, e.shownId];
    const key = `${aId}|${bId}|${e.promptType}`;
    const existing = merged.get(key);
    if (existing) existing.count += e.count;
    else merged.set(key, { aId, bId, promptType: e.promptType, count: e.count });
  }
  return [...merged.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

export function topComissPairs(pairs: ComissPair[], limit = 10): ComissPair[] {
  return [...pairs].sort((a, b) => b.count - a.count).slice(0, limit);
}
