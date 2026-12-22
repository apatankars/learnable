import { useState, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import type { CountryProgress, GlobalStats, GameMode, ConfusionEdge, ComissPair, SrsCard } from '../../types';
import { getMastery } from '../../lib/progressStorage';
import { topConfusionPairs, topComissPairs } from '../../lib/adaptive';
import { dueCounts } from '../../lib/srs';
import countriesData from '../../data/countries.json';
import type { CountryEntry } from '../../types';
import { ProgressMap } from '../progress/ProgressMap';
import { ConfusionGraph } from '../progress/ConfusionGraph';
import { PageHeader } from '../ui/PageHeader';
import { Segmented } from '../ui/Segmented';

const countries = countriesData as CountryEntry[];
const TAB_LABELS = { all: 'All', needs_improvement: 'Needs work', killing_it: 'Going well' } as const;
const nameById = new Map(countries.map(c => [c.id, c.name]));

const MODE_META: { id: GameMode; label: string; blurb: string }[] = [
  { id: 'country', label: 'Countries', blurb: 'Name the nation' },
  { id: 'capital', label: 'Capitals', blurb: 'Name the capital' },
  { id: 'both', label: 'Both', blurb: 'Countries & capitals' },
  { id: 'practice', label: 'Practice', blurb: 'Focus weak spots' },
  { id: 'learn', label: 'Learn', blurb: 'Spaced repetition' },
  { id: 'versus', label: 'Versus', blurb: 'Multiplayer duels' },
];

interface AccountLandingProps {
  user: User | null;
  progress: Record<string, CountryProgress>;
  globalStats: GlobalStats;
  personalBests: Record<string, number>;
  confusions: ConfusionEdge[];
  comiss: ComissPair[];
  srs?: Record<string, SrsCard>;
  onBack: () => void;
  onReset: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function AccountLanding({
  user, progress, globalStats, personalBests, confusions, comiss, srs = {}, onBack, onReset, onSignIn, onSignOut,
}: AccountLandingProps) {
  const [activeTab, setActiveTab] = useState<'all' | 'needs_improvement' | 'killing_it'>('all');

  const studied = useMemo(
    () => countries.filter(c => {
      const p = progress[c.id];
      return p && (p.countryAttempts + p.capitalAttempts) > 0;
    }),
    [progress],
  );

  const withMastery = useMemo(() => {
    return studied.map(c => {
      const p = progress[c.id];
      const cm = getMastery(p, 'country');
      const km = getMastery(p, 'capital');
      const avg = (cm + km) / 2;
      return { country: c, progress: p, cm, km, avg };
    });
  }, [studied, progress]);

  const masteryMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const { country, avg } of withMastery) map[country.id] = avg;
    return map;
  }, [withMastery]);

  // Lifetime accuracy across every attempt
  const accuracy = useMemo(() => {
    let correct = 0;
    let attempts = 0;
    for (const p of Object.values(progress)) {
      correct += p.countryCorrect + p.capitalCorrect;
      attempts += p.countryAttempts + p.capitalAttempts;
    }
    return attempts > 0 ? correct / attempts : null;
  }, [progress]);

  const avgScore = globalStats.totalSessions > 0
    ? Math.round(globalStats.totalScore / globalStats.totalSessions)
    : 0;

  const bestForMode = useMemo(() => {
    // Highest personal-best across that mode's time variants (key = `${mode}_${timeMode}`)
    const map: Record<string, number> = {};
    for (const [key, score] of Object.entries(personalBests)) {
      const mode = key.split('_')[0];
      map[mode] = Math.max(map[mode] ?? 0, score);
    }
    return map;
  }, [personalBests]);

  const filteredCountries = useMemo(() => {
    if (activeTab === 'needs_improvement') {
      return withMastery.filter(x => x.avg < 0.6).sort((a, b) => a.avg - b.avg);
    }
    if (activeTab === 'killing_it') {
      return withMastery.filter(x => x.avg >= 0.6).sort((a, b) => b.avg - a.avg);
    }
    return [...withMastery].sort((a, b) => a.country.name.localeCompare(b.country.name));
  }, [withMastery, activeTab]);

  // ── Adaptive insights ──
  const mixedUp = useMemo(() => topConfusionPairs(confusions, 8), [confusions]);
  const oftenMissed = useMemo(() => topComissPairs(comiss, 8), [comiss]);
  const hardestForYou = useMemo(() => {
    return withMastery
      .map(({ country, progress: p }) => {
        const ratings: number[] = [];
        if (p.countryAttempts > 0) ratings.push(p.countryRating);
        if (p.capitalAttempts > 0) ratings.push(p.capitalRating);
        return { country, rating: ratings.length ? Math.max(...ratings) : 0 };
      })
      .filter(x => x.rating > 0)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, 8);
  }, [withMastery]);
  const srsCards = useMemo(() => Object.values(srs), [srs]);
  const reviewForecast = useMemo(() => dueCounts(srsCards), [srsCards]);
  const hasInsights = mixedUp.length > 0 || oftenMissed.length > 0 || hardestForYou.length > 0
    || srsCards.length > 0;

  function masteryColor(m: number): string {
    if (m >= 0.6) return '#5fae7b';
    if (m >= 0.3) return '#e2a33a';
    return '#b5562f';
  }

  const initials = user?.email?.slice(0, 2).toUpperCase() ?? '🌍';
  const memberSince = user?.created_at
    ? new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
    : null;

  const hasData = globalStats.totalSessions > 0 || studied.length > 0;

  return (
    <div className="page">
      <PageHeader title="Your progress" onBack={onBack}>
        {studied.length > 0 && <button type="button" className="btn btn-plain" onClick={onReset}>Reset</button>}
      </PageHeader>

      <div style={{ flex: 1, padding: '32px clamp(16px, 4vw, 24px)', maxWidth: 840, margin: '0 auto', width: '100%' }}>
        {/* Account details */}
        <div style={{
          background: 'var(--s1)', borderRadius: 10, border: '1px solid var(--border)',
          padding: '20px 22px', display: 'flex', alignItems: 'center', gap: 18, marginBottom: 32,
        }}>
          <div style={{
            width: 56, height: 56, borderRadius: '50%', background: 'var(--ink)', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--ff-u)', fontWeight: 700, fontSize: 21, flexShrink: 0,
          }}>
            {initials}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {user ? (
              <>
                <div style={{ fontFamily: 'var(--ff-u)', fontWeight: 700, fontSize: 18, color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.email}
                </div>
                <div style={{ fontSize: 15, color: 'var(--t3)', fontFamily: 'var(--ff-u)', marginTop: 2 }}>
                  {memberSince ? `Member since ${memberSince}` : 'Signed in'}
                </div>
              </>
            ) : (
              <>
                <div style={{ fontFamily: 'var(--ff-u)', fontWeight: 700, fontSize: 18, color: 'var(--t1)' }}>
                  Guest
                </div>
                <div style={{ fontSize: 15, color: 'var(--t3)', fontFamily: 'var(--ff-u)', marginTop: 2 }}>
                  Sign in to save your progress across devices.
                </div>
              </>
            )}
          </div>
          <button
            onClick={user ? onSignOut : onSignIn}
            style={{
              padding: '9px 16px', borderRadius: 10, fontFamily: 'var(--ff-u)', fontSize: 16, fontWeight: 700,
              border: '1.5px solid var(--border-hi)', cursor: 'pointer', whiteSpace: 'nowrap',
              color: user ? 'var(--miss)' : 'var(--ink)',
              background: 'var(--bg)',
            }}
          >
            {user ? 'Sign out' : 'Sign in'}
          </button>
        </div>

        {/* Lifetime stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 24 }}>
          <StatCard label="Sessions" value={String(globalStats.totalSessions)} />
          <StatCard label="Best score" value={globalStats.bestScore.toLocaleString()} />
          <StatCard label="Average score" value={avgScore.toLocaleString()} />
          <StatCard label="Longest run" value={String(globalStats.bestStreak)} />
          <StatCard label="Days played" value={String(globalStats.daysPlayed.length)} />
          <StatCard label="Countries studied" value={String(studied.length)} />
          <StatCard label="Accuracy" value={accuracy !== null ? `${Math.round(accuracy * 100)}%` : 'None yet'} />
          <StatCard label="Versus won / lost" value={`${globalStats.versusWins} / ${globalStats.versusLosses}`} />
        </div>


        {/* Game-mode breakdown */}
        <h2 style={{ fontFamily: 'var(--ff-d)', fontWeight: 700, fontSize: 21, color: 'var(--t1)', marginBottom: 14 }}>
          By mode
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12, marginBottom: 32 }}>
          {MODE_META.map(({ id, label, blurb }) => {
            const ms = globalStats.modeStats[id];
            const sessions = ms?.sessions ?? 0;
            const played = sessions > 0;
            const best = id === 'versus'
              ? globalStats.versusWins
              : (ms?.bestScore ?? bestForMode[id] ?? 0);
            const avg = ms && ms.sessions > 0 ? Math.round(ms.totalScore / ms.sessions) : 0;
            return (
              <div key={id} style={{
                background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)',
                padding: '14px 16px', opacity: played ? 1 : 0.55,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
                  <span style={{ fontFamily: 'var(--ff-u)', fontWeight: 700, fontSize: 17, color: 'var(--t1)', whiteSpace: 'nowrap' }}>{label}</span>
                  <span style={{ fontFamily: 'var(--ff-u)', fontSize: 15, color: 'var(--t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{blurb}</span>
                </div>
                {played ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <ModeMetric label={id === 'versus' ? 'Games' : 'Sessions'} value={String(sessions)} />
                    <ModeMetric label={id === 'versus' ? 'Wins' : 'Best'} value={best.toLocaleString()} />
                    {id !== 'versus' && <ModeMetric label="Avg" value={avg.toLocaleString()} />}
                  </div>
                ) : (
                  <div style={{ fontFamily: 'var(--ff-u)', fontSize: 15, color: 'var(--t3)', fontWeight: 500 }}>
                    Not played yet
                  </div>
                )}
              </div>
            );
          })}
        </div>


        {!hasData ? (
          <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--t3)', fontFamily: 'var(--ff-u)' }}>
            <p>Play a round and the places you know will fill in here.</p>
          </div>
        ) : (
          <>
            {/* Map progress */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
              <h2 style={{ fontFamily: 'var(--ff-d)', fontWeight: 700, fontSize: 21, color: 'var(--t1)' }}>
                On the map
              </h2>
              <span style={{ fontFamily: 'var(--ff-u)', fontSize: 15, color: 'var(--t3)' }}>
                {studied.length} / {countries.length} countries studied
              </span>
            </div>
            <div className="panel mb-8 overflow-hidden">
              <ProgressMap masteryMap={masteryMap} />
            </div>


            {/* Adaptive insights */}
            {hasInsights && (
              <>
                <h2 style={{ fontFamily: 'var(--ff-d)', fontWeight: 700, fontSize: 21, color: 'var(--t1)', marginBottom: 14 }}>
                  What trips you up
                </h2>
                <ConfusionGraph confusions={confusions} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 32 }}>
                  {mixedUp.length > 0 && (
                    <InsightCard title="Most mixed up" hint="Pairs you confuse for each other">
                      {mixedUp.map((p, i) => (
                        <InsightRow
                          key={i}
                          left={`${nameById.get(p.aId) ?? p.aId} ↔ ${nameById.get(p.bId) ?? p.bId}`}
                          right={`${p.count}×`}
                          tag={p.promptType}
                        />
                      ))}
                    </InsightCard>
                  )}
                  {hardestForYou.length > 0 && (
                    <InsightCard title="Hardest for you" hint="By how often you trip on them">
                      {hardestForYou.map(({ country }, i) => (
                        <InsightRow key={i} left={country.name} right={country.region} />
                      ))}
                    </InsightCard>
                  )}
                  {oftenMissed.length > 0 && (
                    <InsightCard title="Often missed together" hint="Weak spots that cluster">
                      {oftenMissed.map((p, i) => (
                        <InsightRow
                          key={i}
                          left={`${nameById.get(p.aId) ?? p.aId} + ${nameById.get(p.bId) ?? p.bId}`}
                          right={`${p.count}×`}
                        />
                      ))}
                    </InsightCard>
                  )}
                  {srsCards.length > 0 && (
                    <InsightCard title="Review forecast" hint="Spaced-repetition schedule">
                      <InsightRow left="Due today" right={`${reviewForecast.today}`} />
                      <InsightRow left="Due this week" right={`${reviewForecast.week}`} />
                      <InsightRow left="Scheduled in total" right={`${srsCards.length}`} />
                    </InsightCard>
                  )}
                </div>

              </>
            )}

            {/* Per-country list */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <Segmented
                label="Filter countries"
                options={(['all', 'needs_improvement', 'killing_it'] as const).map((id) => ({ id, label: TAB_LABELS[id] }))}
                value={activeTab}
                onChange={setActiveTab}
              />

              {filteredCountries.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--t3)', fontFamily: 'var(--ff-u)' }}>
                  <p>No countries match this filter.</p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {filteredCountries.map(({ country, cm, km }) => (
                    <div key={country.id} className="progress-country-row" style={{
                      background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)',
                      padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 16,
                      transition: 'border-color 0.14s',
                    }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontFamily: 'var(--ff-u)', fontWeight: 700, fontSize: 17, color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {country.name}
                        </div>
                        <div style={{ fontSize: 15, color: 'var(--t3)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {country.capital} <span style={{ color: 'var(--border-hi)', margin: '0 4px' }}>·</span> {country.region}
                        </div>
                      </div>
                      <div className="progress-row-metrics" style={{ display: 'flex', gap: 16, alignItems: 'center', textAlign: 'right' }}>
                        <MasteryPip label="Country" value={cm} color={masteryColor(cm)} />
                        <MasteryPip label="Capital" value={km} color={masteryColor(km)} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div style={{
      background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)',
      padding: '16px', textAlign: 'center',
    }}>
      <div style={{ fontFamily: 'var(--ff-d)', fontWeight: 700, fontSize: 28, color: 'var(--t1)', marginBottom: 4 }}>
        {value}
      </div>
      <div style={{ fontSize: 15, color: 'var(--t3)', fontFamily: 'var(--ff-u)' }}>
        {label}
      </div>
    </div>
  );
}

function InsightCard({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div style={{
      background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)', padding: '16px 18px',
    }}>
      <div style={{ fontFamily: 'var(--ff-d)', fontSize: 18, color: 'var(--t1)', marginBottom: 2 }}>{title}</div>
      <div style={{ fontSize: 15, color: 'var(--t3)', fontFamily: 'var(--ff-u)', marginBottom: 12 }}>{hint}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div>
    </div>
  );
}

function InsightRow({ left, right, tag }: { left: string; right: string; tag?: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
      fontFamily: 'var(--ff-u)', fontSize: 16, color: 'var(--t1)',
    }}>
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {left}
        {tag && <span style={{ color: 'var(--t3)', fontSize: 14, marginLeft: 6 }}>{tag}</span>}
      </span>
      <span style={{ color: 'var(--t3)', fontSize: 15, flexShrink: 0 }}>{right}</span>
    </div>
  );
}

function ModeMetric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
      <span style={{ fontFamily: 'var(--ff-d)', fontWeight: 700, fontSize: 18, color: 'var(--t1)', lineHeight: 1.1, fontVariantNumeric: 'lining-nums tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
      <span style={{ fontFamily: 'var(--ff-u)', fontSize: 14, color: 'var(--t3)', marginTop: 3 }}>{label}</span>
    </div>
  );
}

function MasteryPip({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minWidth: 48 }}>
      <div style={{ width: '100%', background: 'var(--s1)', borderRadius: 10, height: 6, overflow: 'hidden', border: '1px solid var(--border)' }}>
        <div style={{ height: '100%', borderRadius: 10, background: color, transition: 'width 0.5s', width: `${Math.round(value * 100)}%` }} />
      </div>
      <span style={{ fontSize: 14, color: 'var(--t3)', fontFamily: 'var(--ff-u)' }}>{label}</span>
    </div>
  );
}
