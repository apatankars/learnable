import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import type {
  AnswerEvent, ComissPair, ConfusionEdge, CountryProgress, GameMode, GlobalStats, PromptType, SrsCard, Topic,
} from '../../types';
import { topComissPairs, topConfusionPairs } from '../../lib/adaptive';
import { getDataset } from '../../lib/dataset';
import { countStages, forecast, groupAnswers, projection, stageOf, stuckOverTime } from '../../lib/insights';
import type { AnswerGroup, Stage } from '../../lib/insights';
import { isSpacedRecall, memoryStrength, recallByGap, retrievability, srsKey, whenDue } from '../../lib/srs';
import { ColumnChart, TrendChart } from '../progress/Charts';
import { ConfusionGraph } from '../progress/ConfusionGraph';
import { ProgressMap } from '../progress/ProgressMap';
import { PageHeader } from '../ui/PageHeader';
import { Segmented } from '../ui/Segmented';

interface AccountLandingProps {
  user: User | null;
  progress: Record<string, CountryProgress>;
  globalStats: GlobalStats;
  personalBests: Record<string, number>;
  confusions: ConfusionEdge[];
  comiss: ComissPair[];
  srs: Record<string, SrsCard>;
  answers: AnswerEvent[];
  onBack: () => void;
  onReset: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

const STAGES: { id: Stage; label: string; note: string; color: string }[] = [
  { id: 'solid', label: 'Solid', note: 'should last three weeks or more', color: '#1f7a4a' },
  { id: 'holding', label: 'Holding', note: 'should last a week or more', color: '#5fae7b' },
  { id: 'fading', label: 'Fading', note: 'known, but overdue a look', color: '#b5562f' },
  { id: 'learning', label: 'Learning', note: 'not proven over a week yet', color: '#e2a33a' },
  { id: 'unseen', label: 'Not met', note: 'still to come', color: '#d5e2e7' },
];

const MODES: { id: GameMode; label: string }[] = [
  { id: 'daily', label: 'Today' },
  { id: 'learn', label: 'Learn' },
  { id: 'practice', label: 'Practice' },
  { id: 'mistakes', label: 'Fix mistakes' },
  { id: 'check', label: 'Memory check' },
  { id: 'country', label: 'Places quiz' },
  { id: 'capital', label: 'Capitals quiz' },
  { id: 'both', label: 'Both quiz' },
  { id: 'versus', label: 'Versus' },
  { id: 'bots', label: 'Bots' },
];

const QUESTIONS: { id: string; label: string }[] = [
  { id: 'country:typed', label: 'Name the place' },
  { id: 'country:locate', label: 'Find it on the map' },
  { id: 'country:flag', label: 'Name the flag' },
  { id: 'capital:typed', label: 'Name the capital' },
  { id: 'capital:reverse', label: 'Match the capital to its place' },
];

type Ask = 'both' | PromptType;
type ListTab = 'risk' | 'all';

const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

export function AccountLanding({
  user, progress, globalStats, personalBests, confusions, comiss, srs, answers, onBack, onReset, onSignIn, onSignOut,
}: AccountLandingProps) {
  const [topic, setTopic] = useState<Topic>('world');
  const [ask, setAsk] = useState<Ask>('both');
  const [breakdown, setBreakdown] = useState<'mode' | 'question'>('mode');
  const [tab, setTab] = useState<ListTab>('risk');

  const { entries, byId } = getDataset(topic);
  const isUs = topic === 'us-states';
  const places = isUs ? 'states' : 'countries';
  const types = useMemo<PromptType[]>(() => (ask === 'both' ? ['country', 'capital'] : [ask]), [ask]);
  const what = ask === 'capital' ? 'capitals' : ask === 'country' ? places : `${places} and capitals`;

  // Everything below is scoped to the chosen map and question.
  const scope = useMemo(() => {
    const inScope = (id: string, type: PromptType) => byId.has(id) && types.includes(type);
    const cards = Object.values(srs).filter((c) => inScope(c.itemId, c.promptType));
    const log = answers.filter((e) => inScope(e.itemId, e.promptType));
    const spaced = log.filter(isSpacedRecall).map((e) => ({ elapsedDays: e.elapsedDays, correct: e.correct && !e.hintUsed }));
    const total = entries.length * types.length;
    const history = stuckOverTime(log, cards);
    let attempts = 0;
    for (const p of Object.values(progress)) {
      if (!byId.has(p.countryId)) continue;
      if (types.includes('country')) attempts += p.countryAttempts;
      if (types.includes('capital')) attempts += p.capitalAttempts;
    }
    return {
      cards, log, spaced, total, history, attempts,
      byGap: recallByGap(spaced),
      due: forecast(cards),
      pace: projection(history, total),
      rightNow: cards.reduce((sum, c) => sum + retrievability(c), 0),
      modes: groupAnswers(log, (e) => e.mode),
      questions: groupAnswers(log, (e) => `${e.promptType}:${e.format}`),
    };
  }, [srs, answers, progress, entries, byId, types]);

  const strengthMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of entries) {
      const cards = types.map((t) => srs[srsKey(c.id, t)]).filter(Boolean);
      if (cards.length) map[c.id] = cards.reduce((sum, card) => sum + memoryStrength(card), 0) / cards.length;
    }
    return map;
  }, [srs, entries, types]);

  const list = useMemo(() => {
    const rows = scope.cards.map((card) => ({ card, place: byId.get(card.itemId)! }));
    return tab === 'risk'
      ? rows.sort((a, b) => retrievability(a.card) - retrievability(b.card)).slice(0, 12)
      : rows.sort((a, b) => a.place.name.localeCompare(b.place.name) || b.card.promptType.localeCompare(a.card.promptType));
  }, [scope.cards, tab, byId]);

  const mixups = useMemo(
    () => confusions.filter((e) => byId.has(e.shownId) && byId.has(e.answeredId) && types.includes(e.promptType)),
    [confusions, byId, types],
  );
  const pairs = useMemo(() => topConfusionPairs(mixups, 8), [mixups]);
  const together = useMemo(() => topComissPairs(comiss.filter((p) => byId.has(p.aId) && byId.has(p.bId)), 8), [comiss, byId]);

  const recalled = scope.spaced.filter((e) => e.correct).length;
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const hasCards = scope.cards.length > 0;

  function bestFor(mode: string): string {
    if (mode === 'versus') return globalStats.versusWins + globalStats.versusLosses === 0 ? '' : `${globalStats.versusWins} won, ${globalStats.versusLosses} lost`;
    if (mode === 'bots') return globalStats.modeStats.bots ? `${globalStats.modeStats.bots.sessions} played` : '';
    const best = Math.max(0, globalStats.modeStats[mode]?.bestScore ?? 0,
      ...Object.entries(personalBests).filter(([key]) => key.startsWith(`${mode}_`)).map(([, score]) => score));
    return best > 0 ? `${best.toLocaleString()} pts` : '';
  }

  return (
    <div className="page">
      <PageHeader title="Your progress" onBack={onBack}>
        {Object.keys(srs).length > 0 && <button type="button" className="btn btn-plain" onClick={onReset}>Reset</button>}
      </PageHeader>

      <div className="report">
        <div className="report-who">
          <p>
            {user ? <strong>{user.email}</strong> : <><strong>Guest.</strong> Your progress is kept on this device. Sign in to have it everywhere.</>}
          </p>
          <button type="button" className="btn" onClick={user ? onSignOut : onSignIn}>{user ? 'Sign out' : 'Sign in'}</button>
        </div>

        <div className="report-filters">
          <Segmented label="Map" options={[{ id: 'world', label: 'World' }, { id: 'us-states', label: 'US states' }]} value={topic} onChange={setTopic} />
          <Segmented
            label="Show"
            options={[{ id: 'both', label: 'Both' }, { id: 'country', label: isUs ? 'States' : 'Countries' }, { id: 'capital', label: 'Capitals' }]}
            value={ask}
            onChange={setAsk}
          />
        </div>

        {!hasCards ? (
          <section className="panel">
            <h2>Nothing here yet</h2>
            <p className="muted">Do a session on {what} and what you’ve learned will show up here.</p>
          </section>
        ) : (
          <>
            {/* ── Now ── */}
            <section className="panel">
              <h2>Where you are</h2>
              <p className="report-lead">
                You’d likely get <strong>{Math.round(scope.rightNow)}</strong> of the {scope.cards.length} you’ve met right, if asked now.
              </p>
              {types.map((type) => (
                <StageBar
                  key={type}
                  title={type === 'country' ? (isUs ? 'States' : 'Countries') : 'Capitals'}
                  counts={countStages(scope.cards.filter((c) => c.promptType === type), entries.length)}
                  total={entries.length}
                />
              ))}
              <dl className="stage-key">
                {STAGES.map((s) => (
                  <div key={s.id}><dt><i style={{ background: s.color }} />{s.label}</dt><dd>{s.note}</dd></div>
                ))}
              </dl>
              <dl className="report-stats">
                <Stat label="Right after a gap" value={scope.spaced.length ? percent(recalled, scope.spaced.length) : 'Not yet'} />
                <Stat label="Questions answered" value={scope.attempts.toLocaleString()} />
                <Stat label="Days studied" value={String(globalStats.daysPlayed.length)} />
              </dl>
            </section>

            {!isUs && <div className="panel overflow-hidden"><ProgressMap masteryMap={strengthMap} /></div>}

            {/* ── So far ── */}
            <section className="panel">
              <h2>What has stuck</h2>
              <p className="muted">How many {what} you’ve shown you can remember for a week or more.</p>
              {scope.history.length > 1
                ? <TrendChart data={scope.history} title={`${what} that have stuck`} unit="stuck" />
                : <p className="note mt-3">Your line starts tomorrow. It only moves when you remember something after a gap.</p>}
              <h3>Right after a gap of</h3>
              <ul className="meters">
                {scope.byGap.map((g) => (
                  <li key={g.label}>
                    <span>{g.label.replace('After ', '')}</span>
                    <span className="meter">{g.total > 0 && <i style={{ width: percent(g.right, g.total) }} />}</span>
                    <span>{g.total > 0 ? <><strong>{percent(g.right, g.total)}</strong> of {g.total}</> : 'Not tested yet'}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* ── Next ── */}
            <section className="panel">
              <h2>Where you’re going</h2>
              <p className="report-lead">
                {scope.pace
                  ? <>You’re making about <strong>{scope.pace.perWeek < 1 ? scope.pace.perWeek.toFixed(1) : Math.round(scope.pace.perWeek)}</strong> stick each week. At that pace, all {scope.total} would by <strong>{new Date(scope.pace.doneAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>.</>
                  : 'After a week or so of progress, this will show when you’re on course to know them all.'}
              </p>
              <h3>Reviews coming up</h3>
              <p className="muted">Places return just before you’d forget them, and always within three months.</p>
              <ColumnChart data={scope.due} title="Reviews due over the next two weeks" unit="due" />
            </section>

            {/* ── By game ── */}
            <section className="panel">
              <h2>How each kind of game is going</h2>
              <div className="my-3">
                <Segmented
                  label="Break down by"
                  options={[{ id: 'mode', label: 'By mode' }, { id: 'question', label: 'By question' }]}
                  value={breakdown}
                  onChange={setBreakdown}
                />
              </div>
              {breakdown === 'mode'
                ? <Breakdown rows={MODES} groups={scope.modes} first="Mode" best={bestFor} />
                : <Breakdown rows={QUESTIONS.filter((q) => (!isUs || q.id !== 'country:flag') && types.some((t) => q.id.startsWith(t)))} groups={scope.questions} first="Question" />}
              <p className="mt-3 text-[15px] muted">
                “After a gap” counts only answers given half a day or more since you last saw the place. That’s memory; the rest is partly momentum.
              </p>
            </section>

            {/* ── Trouble ── */}
            {(pairs.length > 0 || together.length > 0) && (
              <section className="panel">
                <h2>What trips you up</h2>
                <div className="mt-3"><ConfusionGraph confusions={mixups} /></div>
                <div className="grid gap-6 sm:grid-cols-2">
                  {pairs.length > 0 && (
                    <PairList title="Mixed up with each other" rows={pairs.map((p) => ({ a: nameOf(p.aId), b: nameOf(p.bId), count: p.count, tag: p.promptType === 'capital' ? 'capitals' : undefined }))} />
                  )}
                  {together.length > 0 && (
                    <PairList title="Missed in the same session" rows={together.map((p) => ({ a: nameOf(p.aId), b: nameOf(p.bId), count: p.count }))} />
                  )}
                </div>
              </section>
            )}

            {/* ── Each place ── */}
            <section className="panel">
              <h2>Place by place</h2>
              <div className="my-3">
                <Segmented
                  label="List"
                  options={[{ id: 'risk', label: 'Most likely to slip' }, { id: 'all', label: `All ${scope.cards.length} you’ve met` }]}
                  value={tab}
                  onChange={setTab}
                />
              </div>
              <ul className="place-list">
                {list.map(({ card, place }) => {
                  const stage = STAGES.find((s) => s.id === stageOf(card))!;
                  return (
                    <li key={srsKey(card.itemId, card.promptType)}>
                      <span>
                        <b>{card.promptType === 'country' ? place.name : place.capital}</b>
                        <small>{card.promptType === 'country' ? place.region : `Capital of ${place.name}`}</small>
                      </span>
                      <span className="place-stage"><i style={{ background: stage.color }} />{stage.label}</span>
                      <span className="place-due"><b>{Math.round(retrievability(card) * 100)}%</b><small>Back {whenDue(card)}</small></span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-[15px] muted">The percentage is the chance you’d remember it right now.</p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

function StageBar({ title, counts, total }: { title: string; counts: Record<Stage, number>; total: number }) {
  const shown = STAGES.filter((s) => counts[s.id] > 0);
  return (
    <div className="stage-row">
      <h3>{title}</h3>
      <div className="stage-bar" aria-hidden="true">
        {shown.map((s) => <i key={s.id} title={`${s.label}: ${counts[s.id]}`} style={{ flexGrow: counts[s.id], background: s.color }} />)}
      </div>
      <p>
        {shown.map((s) => <span key={s.id}><i style={{ background: s.color }} /><strong>{counts[s.id]}</strong> {s.label.toLowerCase()}</span>)}
        <span className="muted">of {total}</span>
      </p>
    </div>
  );
}

function Breakdown({ rows, groups, first, best }: {
  rows: { id: string; label: string }[];
  groups: AnswerGroup[];
  first: string;
  best?: (id: string) => string;
}) {
  const byKey = new Map(groups.map((g) => [g.key, g]));
  return (
    <div className="overflow-x-auto">
      <table className="breakdown">
        <thead>
          <tr><th>{first}</th><th>Answers</th><th>Right</th><th>After a gap</th><th>Typical time</th>{best && <th>Best</th>}</tr>
        </thead>
        <tbody>
          {rows.map(({ id, label }) => {
            const g = byKey.get(id);
            const record = best?.(id);
            return (
              <tr key={id} className={g ? '' : 'is-empty'}>
                <th scope="row">{label}</th>
                {g ? (
                  <>
                    <td>{g.answers.toLocaleString()}</td>
                    <td>{percent(g.right, g.answers)}</td>
                    <td>{g.recalls > 0 ? <strong>{percent(g.recalled, g.recalls)}</strong> : 'None yet'}</td>
                    <td>{g.typicalMs === null ? '' : `${(g.typicalMs / 1000).toFixed(1)} s`}</td>
                  </>
                ) : <td colSpan={4}>Not played yet</td>}
                {best && <td>{record}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PairList({ title, rows }: { title: string; rows: { a: string; b: string; count: number; tag?: string }[] }): ReactNode {
  return (
    <div>
      <h3 className="mb-2 text-lg">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={`${r.a}${r.b}${r.tag}`} className="flex justify-between gap-3">
            <span>{r.a} and {r.b}{r.tag && <span className="muted"> ({r.tag})</span>}</span>
            <span className="muted">{r.count}×</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
