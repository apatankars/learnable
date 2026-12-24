import Fuse from 'fuse.js';
import type { CountryEntry, MatchResult, MatchTier, Topic, PromptType } from '../types';
import { getDataset, normalizeTopic } from './dataset';

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, ' ');
}

interface SearchDoc extends CountryEntry {
  _name: string;
  _altNames: string[];
  _capital: string;
  _altCapitals: string[];
}

const MIN_FUZZY_LENGTH = 3;

const FUSE_OPTS_BASE = {
  threshold: 0.4,
  distance: 150,
  includeScore: true,
  ignoreLocation: true,
  minMatchCharLength: 2,
};

interface TopicIndex {
  searchDocs: SearchDoc[];
  searchDocById: Map<string, SearchDoc>;
  capitalFuseMap: Map<string, Fuse<SearchDoc>>;
  nameFuse: Fuse<SearchDoc>;
  capitalFuse: Fuse<SearchDoc>; // global capital index (every capital), for confusion attribution
}

function buildIndex(topic: Topic): TopicIndex {
  const entries = getDataset(topic).entries;
  const searchDocs: SearchDoc[] = entries.map(c => ({
    ...c,
    _name: normalize(c.name),
    _altNames: c.altNames.map(normalize),
    _capital: normalize(c.capital),
    _altCapitals: c.altCapitals.map(normalize),
  }));

  const searchDocById = new Map(searchDocs.map(d => [d.id, d]));

  const capitalFuseMap = new Map(
    searchDocs.map(d => [
      d.id,
      new Fuse([d], { ...FUSE_OPTS_BASE, keys: ['_capital', '_altCapitals'] }),
    ]),
  );

  const nameFuse = new Fuse(searchDocs, {
    ...FUSE_OPTS_BASE,
    keys: [
      { name: '_name', weight: 0.7 },
      { name: '_altNames', weight: 0.3 },
    ],
  });

  const capitalFuse = new Fuse(searchDocs, {
    ...FUSE_OPTS_BASE,
    keys: [
      { name: '_capital', weight: 0.7 },
      { name: '_altCapitals', weight: 0.3 },
    ],
  });

  return { searchDocs, searchDocById, capitalFuseMap, nameFuse, capitalFuse };
}

const indexCache = new Map<Topic, TopicIndex>();

function getIndex(topic: Topic | undefined): TopicIndex {
  const t = normalizeTopic(topic);
  let index = indexCache.get(t);
  if (!index) {
    index = buildIndex(t);
    indexCache.set(t, index);
  }
  return index;
}

// Tiers: exact (0–0.05) = 'correct' with perfect bonus
//        fuzzy (0.05–0.4) = 'fuzzy' (accepted, no perfect bonus)
//        wrong (>0.4)     = 'wrong'
function scoreTier(fuseScore: number): MatchTier {
  if (fuseScore <= 0.05) return 'correct';
  if (fuseScore <= 0.4) return 'fuzzy';
  return 'wrong';
}

function exactNameMatch(index: TopicIndex, norm: string) {
  for (const doc of index.searchDocs) {
    if (doc._name === norm || doc._altNames.includes(norm)) {
      return doc;
    }
  }
  return null;
}

function exactCapitalMatch(index: TopicIndex, norm: string, targetId: string) {
  const target = index.searchDocById.get(targetId);
  if (!target) return null;
  if (target._capital === norm || target._altCapitals.includes(norm)) {
    return target;
  }
  return null;
}

export function matchCountry(input: string, targetId?: string, topic?: Topic): MatchResult | null {
  const index = getIndex(topic);
  const norm = normalize(input);
  if (!norm) return null;

  const exact = exactNameMatch(index, norm);
  if (exact) {
    const result: MatchResult = {
      tier: 'correct',
      matchedName: exact.name,
      countryId: exact.id,
      score: 0,
    };
    if (targetId && exact.id !== targetId) {
      return { ...result, tier: 'wrong' };
    }
    return result;
  }

  if (norm.length < MIN_FUZZY_LENGTH) return null;

  const results = index.nameFuse.search(norm);
  if (!results.length) return null;

  const best = results[0];
  const score = best.score ?? 1;

  // Wrong target identified
  if (targetId && best.item.id !== targetId) {
    return { tier: 'wrong', matchedName: best.item.name, countryId: best.item.id, score };
  }

  return { tier: scoreTier(score), matchedName: best.item.name, countryId: best.item.id, score };
}

export function matchCapital(input: string, targetId: string, topic?: Topic): MatchResult | null {
  const index = getIndex(topic);
  const norm = normalize(input);
  if (!norm) return null;

  const target = index.searchDocById.get(targetId);
  if (!target) return null;

  const exact = exactCapitalMatch(index, norm, targetId);
  if (exact) {
    return {
      tier: 'correct',
      matchedName: target.capital,
      countryId: targetId,
      score: 0,
    };
  }

  if (norm.length < MIN_FUZZY_LENGTH) return null;

  const directFuse = index.capitalFuseMap.get(targetId);
  if (!directFuse) return { tier: 'wrong', matchedName: target.capital, countryId: targetId, score: 1 };

  const directMatch = directFuse.search(norm);

  if (directMatch.length) {
    const directScore = directMatch[0].score ?? 1;
    return {
      tier: scoreTier(directScore),
      matchedName: target.capital,
      countryId: targetId,
      score: directScore,
    };
  }

  return { tier: 'wrong', matchedName: target.capital, countryId: targetId, score: 1 };
}

export function matchFreeCountry(input: string, topic?: Topic): MatchResult | null {
  const index = getIndex(topic);
  const norm = normalize(input);
  if (!norm) return null;
  const exact = exactNameMatch(index, norm);
  if (exact) {
    return { tier: 'correct', matchedName: exact.name, countryId: exact.id, score: 0 };
  }
  if (norm.length < MIN_FUZZY_LENGTH) return null;
  const results = index.nameFuse.search(norm);
  if (!results.length) return null;
  const best = results[0];
  const score = best.score ?? 1;
  return { tier: scoreTier(score), matchedName: best.item.name, countryId: best.item.id, score };
}

// Attributes a free-form capital answer to whichever country owns that capital.
// `countryId` is the matched country; `matchedName` is that country's capital.
export function matchFreeCapital(input: string, topic?: Topic): MatchResult | null {
  const index = getIndex(topic);
  const norm = normalize(input);
  if (!norm) return null;
  for (const doc of index.searchDocs) {
    if (doc._capital === norm || doc._altCapitals.includes(norm)) {
      return { tier: 'correct', matchedName: doc.capital, countryId: doc.id, score: 0 };
    }
  }
  if (norm.length < MIN_FUZZY_LENGTH) return null;
  const results = index.capitalFuse.search(norm);
  if (!results.length) return null;
  const best = results[0];
  const score = best.score ?? 1;
  return { tier: scoreTier(score), matchedName: best.item.capital, countryId: best.item.id, score };
}

// Given a wrong answer, returns the country the user most likely confused the
// target with (or undefined if the answer matches nothing / matches the target).
export function attributeConfusion(
  input: string,
  promptType: PromptType,
  targetId: string,
  topic?: Topic,
): string | undefined {
  const m = promptType === 'country' ? matchFreeCountry(input, topic) : matchFreeCapital(input, topic);
  if (!m || m.tier === 'wrong') return undefined;
  if (m.countryId === targetId) return undefined;
  return m.countryId;
}

// ── Strict matching, for study ───────────────────────────────────────────────
// The quizzes forgive a lot, which is right for a race. Study has to catch
// mistakes, so here only spelling slips pass: "Slovinia" is Slovenia, but "del"
// isn't New Delhi and "Kingston" isn't Kingstown.

const plain = (s: string): string =>
  normalize(s).replace(/-/g, ' ').replace(/^the /, '').replace(/\s+/g, ' ').trim();

// Edits apart, counting a swap of neighbouring letters as one.
function editDistance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2][j - 2] + 1);
      rows[i][j] = best;
    }
  }
  return rows[a.length][b.length];
}

const slipsAllowed = (length: number): number => (length <= 4 ? 0 : length <= 7 ? 1 : 2);

export interface StrictMatch {
  tier: MatchTier;
  mistakenFor?: string; // id of the place the answer actually names
}

export function matchStrict(input: string, answer: 'name' | 'capital', targetId: string, topic?: Topic): StrictMatch {
  const typed = plain(input);
  if (!typed) return { tier: 'wrong' };
  let target = Infinity;
  let other = Infinity;
  let otherId: string | undefined;
  for (const entry of getDataset(topic).entries) {
    const accepted = answer === 'name' ? [entry.name, ...entry.altNames] : [entry.capital, ...entry.altCapitals];
    for (const word of accepted.map(plain)) {
      if (Math.abs(word.length - typed.length) > 2) continue;
      const distance = editDistance(typed, word);
      if (distance > slipsAllowed(word.length)) continue;
      if (entry.id === targetId) target = Math.min(target, distance);
      else if (distance < other) { other = distance; otherId = entry.id; }
    }
  }
  if (target === 0) return { tier: 'correct' };
  // Nearer to somewhere else than to the answer: that's a mix-up, not a typo.
  if (target < other) return { tier: 'fuzzy' };
  return { tier: 'wrong', mistakenFor: otherId };
}
