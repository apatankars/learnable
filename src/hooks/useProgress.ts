import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import type { GuestData } from '../lib/progressStorage';
import type { CountryProgress, AttemptResult, GlobalStats, ConfusionEdge, ComissPair, GameMode, ModeStat, AnswerEvent, SrsCard } from '../types';
import {
  loadGuest, saveGuest, clearGuest, defaultGlobalStats, defaultProgress,
} from '../lib/progressStorage';
import { updateRatings } from '../lib/adaptive';
import {
  srsKey, gradeFromAttempt, createCard, reviewCard, seedCardFromHistory, elapsedDays, personalScale,
} from '../lib/srs';
import { supabase } from '../lib/supabase';

// ── Supabase helpers ──────────────────────────────────────────────────────────

// null means the account has no rows yet, undefined that the request failed. The
// two must not be confused: the first moves this device's data into the account.
async function fetchServerProgress(userId: string): Promise<Record<string, CountryProgress> | null | undefined> {
  const { data, error } = await supabase
    .from('user_progress')
    .select('*')
    .eq('user_id', userId);
  if (error || !data) return undefined;
  if (data.length === 0) return null;

  const result: Record<string, CountryProgress> = {};
  for (const row of data) {
    result[row.country_id] = {
      countryId: row.country_id,
      countryAttempts: row.country_attempts,
      countryCorrect: row.country_correct,
      countryLastSeen: row.country_last_seen,
      countryConsecutiveCorrect: row.country_consecutive_correct,
      capitalAttempts: row.capital_attempts,
      capitalCorrect: row.capital_correct,
      capitalLastSeen: row.capital_last_seen,
      capitalConsecutiveCorrect: row.capital_consecutive_correct,
      countryRating: row.country_rating ?? 1500,
      capitalRating: row.capital_rating ?? 1500,
    };
  }
  return result;
}

async function fetchConfusions(userId: string): Promise<ConfusionEdge[]> {
  const { data, error } = await supabase
    .from('user_confusions')
    .select('*')
    .eq('user_id', userId);
  if (error || !data) return [];
  return data.map(row => ({
    shownId: row.shown_id,
    answeredId: row.answered_id,
    promptType: row.prompt_type,
    count: row.count,
    lastSeen: row.last_seen,
  }));
}

async function fetchComiss(userId: string): Promise<ComissPair[]> {
  const { data, error } = await supabase
    .from('user_comiss')
    .select('*')
    .eq('user_id', userId);
  if (error || !data) return [];
  return data.map(row => ({ aId: row.item_a, bId: row.item_b, count: row.count }));
}

// Returns {} when the user simply has no rows yet (triggers backfill) and
// null on a fetch error (so a transient failure doesn't cause a re-seed).
async function fetchSrs(userId: string): Promise<Record<string, SrsCard> | null> {
  const { data, error } = await supabase
    .from('user_srs')
    .select('*')
    .eq('user_id', userId);
  if (error || !data) return null;
  const result: Record<string, SrsCard> = {};
  for (const row of data) {
    result[srsKey(row.item_id, row.prompt_type)] = {
      itemId: row.item_id,
      promptType: row.prompt_type,
      stability: row.stability,
      difficulty: row.difficulty,
      dueAt: row.due_at,
      reps: row.reps,
      lapses: row.lapses,
      lastReviewAt: row.last_review_at,
    };
  }
  return result;
}

function srsRow(userId: string, c: SrsCard) {
  return {
    user_id: userId,
    item_id: c.itemId,
    prompt_type: c.promptType,
    stability: c.stability,
    difficulty: c.difficulty,
    due_at: c.dueAt,
    reps: c.reps,
    lapses: c.lapses,
    last_review_at: c.lastReviewAt,
    updated_at: new Date().toISOString(),
  };
}

async function upsertSrs(userId: string, card: SrsCard) {
  await supabase.from('user_srs')
    .upsert(srsRow(userId, card), { onConflict: 'user_id,item_id,prompt_type' });
}

async function bulkUpsertSrs(userId: string, cards: SrsCard[]) {
  for (let i = 0; i < cards.length; i += 200) {
    await supabase.from('user_srs').upsert(
      cards.slice(i, i + 200).map(c => srsRow(userId, c)),
      { onConflict: 'user_id,item_id,prompt_type' },
    );
  }
}

// Enough for a year or so of regular study. The server keeps everything; a
// guest's log lives in localStorage, so it's shorter.
const ANSWERS_KEPT = { account: 6000, guest: 2000 };
const PAGE = 1000; // the most Supabase returns at once

// Newest answers, oldest first. Empty if answers.sql hasn't been applied.
async function fetchAnswers(userId: string): Promise<AnswerEvent[]> {
  const answers: AnswerEvent[] = [];
  for (let from = 0; from < ANSWERS_KEPT.account; from += PAGE) {
    const { data, error } = await supabase
      .from('user_answers')
      .select('*')
      .eq('user_id', userId)
      .order('at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error || !data) break;
    for (const row of data) {
      answers.push({
        itemId: row.item_id,
        promptType: row.prompt_type,
        mode: row.mode,
        format: row.format,
        correct: row.correct,
        hintUsed: row.hint_used,
        timeMs: row.time_ms,
        elapsedDays: row.elapsed_days,
        stabilityBefore: row.stability_before,
        stabilityAfter: row.stability_after,
        confusedWithId: row.confused_with ?? undefined,
        at: row.at,
      });
    }
    if (data.length < PAGE) break;
  }
  return answers.reverse();
}

async function insertAnswers(userId: string, events: AnswerEvent[]) {
  for (let i = 0; i < events.length; i += 500) {
    await supabase.from('user_answers').insert(events.slice(i, i + 500).map(e => ({
      user_id: userId,
      item_id: e.itemId,
      prompt_type: e.promptType,
      mode: e.mode,
      format: e.format,
      correct: e.correct,
      hint_used: e.hintUsed,
      time_ms: e.timeMs,
      elapsed_days: e.elapsedDays,
      stability_before: e.stabilityBefore,
      stability_after: e.stabilityAfter,
      confused_with: e.confusedWithId ?? null,
      at: e.at,
    })));
  }
}

// Cards for a history that predates them, or whose schedule couldn't be read.
function seedCards(progress: Record<string, CountryProgress>, stats: GlobalStats, now: number): Record<string, SrsCard> {
  const seeded: Record<string, SrsCard> = {};
  for (const p of Object.values(progress)) {
    for (const pt of ['country', 'capital'] as const) {
      const card = seedCardFromHistory(p, pt, pt === 'country' ? stats.countryAbility : stats.capitalAbility, now);
      if (card) seeded[srsKey(card.itemId, pt)] = card;
    }
  }
  return seeded;
}

// As with progress: null for no row, undefined for a failed request.
async function fetchServerStats(userId: string): Promise<GlobalStats | null | undefined> {
  const { data, error } = await supabase
    .from('user_stats')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return undefined;
  if (!data) return null;
  return {
    totalSessions: data.total_sessions,
    totalScore: data.total_score,
    bestScore: data.best_score,
    bestStreak: data.best_streak,
    daysPlayed: data.days_played ?? [],
    lastPlayed: data.last_played,
    versusWins: data.versus_wins ?? 0,
    versusLosses: data.versus_losses ?? 0,
    modeStats: data.mode_stats ?? {},
    countryAbility: data.country_ability ?? 1500,
    capitalAbility: data.capital_ability ?? 1500,
  };
}

async function upsertProgress(userId: string, p: CountryProgress) {
  await supabase.from('user_progress').upsert({
    user_id: userId,
    country_id: p.countryId,
    country_attempts: p.countryAttempts,
    country_correct: p.countryCorrect,
    country_last_seen: p.countryLastSeen,
    country_consecutive_correct: p.countryConsecutiveCorrect,
    capital_attempts: p.capitalAttempts,
    capital_correct: p.capitalCorrect,
    capital_last_seen: p.capitalLastSeen,
    capital_consecutive_correct: p.capitalConsecutiveCorrect,
    country_rating: p.countryRating,
    capital_rating: p.capitalRating,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,country_id' });
}

async function incrementConfusion(userId: string, e: ConfusionEdge) {
  await supabase.rpc('increment_confusion', {
    p_user: userId,
    p_shown: e.shownId,
    p_answered: e.answeredId,
    p_prompt_type: e.promptType,
    p_now: e.lastSeen,
  });
}

async function incrementComiss(userId: string, aId: string, bId: string) {
  const [a, b] = aId < bId ? [aId, bId] : [bId, aId];
  await supabase.rpc('increment_comiss', { p_user: userId, p_a: a, p_b: b });
}

async function upsertStats(userId: string, stats: GlobalStats) {
  await supabase.from('user_stats').upsert({
    user_id: userId,
    total_sessions: stats.totalSessions,
    total_score: stats.totalScore,
    best_score: stats.bestScore,
    best_streak: stats.bestStreak,
    days_played: stats.daysPlayed,
    last_played: stats.lastPlayed,
    versus_wins: stats.versusWins,
    versus_losses: stats.versusLosses,
    mode_stats: stats.modeStats,
    country_ability: stats.countryAbility,
    capital_ability: stats.capitalAbility,
  }, { onConflict: 'user_id' });
}

async function moveGuestToServer(userId: string, guest: GuestData) {
  for (const p of Object.values(guest.progress)) {
    await upsertProgress(userId, p);
  }
  await upsertStats(userId, guest.stats);
  await bulkUpsertSrs(userId, Object.values(guest.srs));
  await insertAnswers(userId, guest.answers);
  for (const e of guest.confusions) {
    // The server only counts up by one at a time; the cap keeps this short.
    for (let i = 0; i < Math.min(e.count, 5); i++) await incrementConfusion(userId, e);
  }
}

// Loads are retried, because playing on without them would save a blank slate
// over the real record.
async function insist<T>(load: () => Promise<T | undefined>): Promise<T | undefined> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await load();
    if (result !== undefined) return result;
    await new Promise(resolve => setTimeout(resolve, 600 * (attempt + 1)));
  }
  return undefined;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useProgress(user: User | null = null) {
  const [guest] = useState(loadGuest);
  const [progress, setProgress] = useState<Record<string, CountryProgress>>(guest.progress);
  const [globalStats, setGlobalStats] = useState<GlobalStats>(guest.stats);
  const [confusions, setConfusions] = useState<ConfusionEdge[]>(guest.confusions);
  const [comiss, setComiss] = useState<ComissPair[]>([]);
  const [srs, setSrs] = useState<Record<string, SrsCard>>(guest.srs);
  const [answers, setAnswers] = useState<AnswerEvent[]>(guest.answers);
  // Whose data is in state: a user id, 'guest', or null while switching.
  // Sessions are planned from this data, so they wait for it.
  const [owner, setOwner] = useState<string | null>(user ? null : 'guest');
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  // Mirrors of state so the (stable) callbacks can read the latest values
  // without re-creating — Elo updates need both the item rating and the ability.
  const statsRef = useRef<GlobalStats>(globalStats);
  statsRef.current = globalStats;
  const progressRef = useRef<Record<string, CountryProgress>>(progress);
  progressRef.current = progress;
  const srsRef = useRef<Record<string, SrsCard>>(srs);
  srsRef.current = srs;
  // False until the account's saved data has been read, so guesses made in its
  // absence never overwrite it. Schedules can fail on their own if srs.sql
  // hasn't been applied.
  const writable = useRef(false);
  const srsWritable = useRef(false);
  const saveId = () => (writable.current ? userRef.current?.id : undefined);
  const scale = useMemo(() => personalScale(answers), [answers]);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  // Load the right person's data on sign-in and sign-out
  useEffect(() => {
    let live = true;
    const show = (data: GuestData, pairs: ComissPair[], id: string) => {
      if (!live) return;
      setProgress(data.progress);
      setGlobalStats(data.stats);
      setSrs(data.srs);
      setConfusions(data.confusions);
      setAnswers(data.answers);
      setComiss(pairs);
      setOwner(id);
    };

    writable.current = false;
    srsWritable.current = false;
    if (!user) {
      show(loadGuest(), [], 'guest');
      return;
    }
    setOwner(null);
    (async () => {
      const [serverProgress, serverStats, serverConfusions, serverComiss, serverSrs, serverAnswers] = await Promise.all([
        insist(() => fetchServerProgress(user.id)), insist(() => fetchServerStats(user.id)), fetchConfusions(user.id),
        fetchComiss(user.id), fetchSrs(user.id), fetchAnswers(user.id),
      ]);
      if (!live) return;
      writable.current = serverProgress !== undefined && serverStats !== undefined;
      srsWritable.current = writable.current && serverSrs !== null;

      if (serverProgress === null && serverStats === null) {
        // New account: it takes over what was learned on this device.
        const local = loadGuest();
        show(local, [], user.id);
        await moveGuestToServer(user.id, local);
        // Let go of the local copy only once it has clearly arrived.
        const arrived = await fetchServerProgress(user.id);
        if (Object.keys(arrived ?? {}).length >= Object.keys(local.progress).length) clearGuest();
        return;
      }

      const stats = serverStats ?? defaultGlobalStats();
      const history = serverProgress ?? {};
      let cards = serverSrs;
      if (!cards || (Object.keys(cards).length === 0 && serverProgress)) {
        cards = seedCards(history, stats, Date.now());
        if (srsWritable.current) void bulkUpsertSrs(user.id, Object.values(cards));
      }
      show({ progress: history, stats, srs: cards, confusions: serverConfusions, answers: serverAnswers }, serverComiss, user.id);
    })();
    return () => { live = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Signed-out progress stays on this device.
  useEffect(() => {
    if (owner === 'guest' && !user) saveGuest({ progress, stats: globalStats, srs, confusions, answers });
  }, [owner, user, progress, globalStats, srs, confusions, answers]);

  // Returns the updated card, so study can say when the place will be back.
  const recordAttempt = useCallback((result: AttemptResult, mode: GameMode): SrsCard | undefined => {
    const now = Date.now();
    const isCountry = result.promptType === 'country';
    const abilityKey = isCountry ? 'countryAbility' : 'capitalAbility';

    // ── Per-user Elo: compute once from pre-update values so the item rating and
    //    the matching ability move by the same (opposite-signed) delta. ──
    const prevEntry = progressRef.current[result.countryId] ?? defaultProgress(result.countryId);
    const ability = statsRef.current[abilityKey];
    const itemRating = isCountry ? prevEntry.countryRating : prevEntry.capitalRating;
    const attemptsBefore = isCountry ? prevEntry.countryAttempts : prevEntry.capitalAttempts;
    const { ability: newAbility, itemRating: newItemRating } =
      updateRatings(ability, itemRating, result.correct, attemptsBefore);

    setProgress(prev => {
      const existing = prev[result.countryId] ?? defaultProgress(result.countryId);
      const updated = { ...existing };

      if (isCountry) {
        updated.countryAttempts++;
        updated.countryLastSeen = now;
        updated.countryRating = newItemRating;
        if (result.correct) { updated.countryCorrect++; updated.countryConsecutiveCorrect++; }
        else updated.countryConsecutiveCorrect = 0;
      } else {
        updated.capitalAttempts++;
        updated.capitalLastSeen = now;
        updated.capitalRating = newItemRating;
        if (result.correct) { updated.capitalCorrect++; updated.capitalConsecutiveCorrect++; }
        else updated.capitalConsecutiveCorrect = 0;
      }

      const next = { ...prev, [result.countryId]: updated };
      const uid = saveId();
      if (uid) upsertProgress(uid, updated);
      return next;
    });

    setGlobalStats(prev => {
      const nextStats: GlobalStats = { ...prev, [abilityKey]: newAbility };
      const uid = saveId();
      if (uid) upsertStats(uid, nextStats);
      return nextStats;
    });

    // ── SRS: every attempt in any mode updates the memory card. Repeats within a
    //    sitting add nothing to it; reviewCard sees to that. Flags are the
    //    exception: knowing a flag isn't knowing where the country is. ──
    let card: SrsCard | undefined;
    const uid = saveId();
    const format = result.answerFormat ?? 'typed';
    const key = srsKey(result.countryId, result.promptType);
    const existing = format === 'flag' ? undefined : srsRef.current[key];
    if (format !== 'flag') {
      const grade = gradeFromAttempt(result);
      card = existing
        ? reviewCard(existing, grade, now, scaleRef.current, result.taught)
        : createCard(result.countryId, result.promptType, itemRating, ability, grade, now, scaleRef.current, result.taught);
      const saved = card;
      srsRef.current = { ...srsRef.current, [key]: saved };
      setSrs(prev => ({ ...prev, [key]: saved }));
      if (uid && srsWritable.current) upsertSrs(uid, saved);
    }

    const event: AnswerEvent = {
      itemId: result.countryId,
      promptType: result.promptType,
      mode,
      format,
      correct: result.correct,
      hintUsed: Boolean(result.hintUsed),
      timeMs: Math.round(result.timeTaken),
      // A lesson moments ago counts as having just seen it.
      elapsedDays: !existing ? null : result.taught ? 0 : elapsedDays(existing, now),
      stabilityBefore: existing?.stability ?? null,
      stabilityAfter: card?.stability ?? null,
      confusedWithId: result.confusedWithId,
      at: now,
    };
    setAnswers(prev => [...prev, event].slice(-(userRef.current ? ANSWERS_KEPT.account : ANSWERS_KEPT.guest)));
    if (uid) insertAnswers(uid, [event]);

    // ── Confusion graph: record which country the wrong answer was mistaken for ──
    if (result.confusedWithId) {
      const edge: ConfusionEdge = {
        shownId: result.countryId,
        answeredId: result.confusedWithId,
        promptType: result.promptType,
        count: 1,
        lastSeen: now,
      };
      setConfusions(prev => {
        const idx = prev.findIndex(e =>
          e.shownId === edge.shownId && e.answeredId === edge.answeredId && e.promptType === edge.promptType);
        if (idx === -1) return [...prev, edge];
        const next = [...prev];
        next[idx] = { ...next[idx], count: next[idx].count + 1, lastSeen: now };
        return next;
      });
      if (uid) incrementConfusion(uid, edge);
    }
    return card;
  }, []);

  // Record items missed together in one session ("correlated mistakes").
  // Caps the work at the top ~150 unordered pairs to bound the table.
  const recordSessionMisses = useCallback((missedIds: string[]) => {
    const unique = [...new Set(missedIds)];
    if (unique.length < 2) return;
    const pairs: [string, string][] = [];
    for (let i = 0; i < unique.length; i++) {
      for (let j = i + 1; j < unique.length; j++) {
        const [a, b] = unique[i] < unique[j] ? [unique[i], unique[j]] : [unique[j], unique[i]];
        pairs.push([a, b]);
      }
    }
    const capped = pairs.slice(0, 150);

    setComiss(prev => {
      const map = new Map(prev.map(p => [`${p.aId}|${p.bId}`, { ...p }]));
      for (const [a, b] of capped) {
        const key = `${a}|${b}`;
        const ex = map.get(key);
        if (ex) ex.count++;
        else map.set(key, { aId: a, bId: b, count: 1 });
      }
      return [...map.values()];
    });

    const uid = saveId();
    if (uid) capped.forEach(([a, b]) => incrementComiss(uid, a, b));
  }, []);

  const finishSession = useCallback((score: number, streak: number, mode: GameMode) => {
    setGlobalStats(prev => {
      const today = new Date().toISOString().slice(0, 10);
      const days = prev.daysPlayed.includes(today)
        ? prev.daysPlayed
        : [...prev.daysPlayed, today];
      const prevMode: ModeStat = prev.modeStats[mode] ?? { sessions: 0, bestScore: 0, totalScore: 0 };
      const next: GlobalStats = {
        ...prev,
        totalSessions: prev.totalSessions + 1,
        totalScore: prev.totalScore + score,
        bestScore: Math.max(prev.bestScore, score),
        bestStreak: Math.max(prev.bestStreak, streak),
        daysPlayed: days,
        lastPlayed: Date.now(),
        modeStats: {
          ...prev.modeStats,
          [mode]: {
            sessions: prevMode.sessions + 1,
            bestScore: Math.max(prevMode.bestScore, score),
            totalScore: prevMode.totalScore + score,
          },
        },
      };
      const uid = saveId();
      if (uid) upsertStats(uid, next);
      return next;
    });
  }, []);

  // Matches against bots are counted, but stay out of the record against people.
  const recordVersusResult = useCallback((win: boolean, mode: 'versus' | 'bots' = 'versus') => {
    setGlobalStats(prev => {
      const people = mode === 'versus';
      const prevMode: ModeStat = prev.modeStats[mode] ?? { sessions: 0, bestScore: 0, totalScore: 0 };
      const next: GlobalStats = {
        ...prev,
        versusWins: prev.versusWins + (people && win ? 1 : 0),
        versusLosses: prev.versusLosses + (people && !win ? 1 : 0),
        modeStats: {
          ...prev.modeStats,
          [mode]: { ...prevMode, sessions: prevMode.sessions + 1 },
        },
      };
      const uid = saveId();
      if (uid) upsertStats(uid, next);
      return next;
    });
  }, []);

  const resetProgress = useCallback(() => {
    setProgress({});
    setSrs({});
    setAnswers([]);
    setConfusions([]);
  }, []);

  return {
    progress, globalStats, confusions, comiss, srs, answers,
    ready: owner === (user?.id ?? 'guest'),
    recordAttempt, finishSession, resetProgress,
    recordVersusResult, recordSessionMisses,
  };
}
