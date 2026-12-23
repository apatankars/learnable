import { useState, useEffect } from 'react';
import type { User } from '@supabase/supabase-js';
import { fetchLeaderboard } from '../../lib/leaderboard';
import type { LeaderboardEntry, TimeMode } from '../../lib/leaderboard';
import type { GameMode } from '../../types';
import { PageHeader } from '../ui/PageHeader';
import { Segmented } from '../ui/Segmented';

const MODES: { id: GameMode; label: string }[] = [
  { id: 'country', label: 'Countries' },
  { id: 'capital', label: 'Capitals' },
  { id: 'both', label: 'Both' },
];

const TIMES: { id: TimeMode; label: string }[] = [
  { id: 'blitz', label: '1 minute' },
  { id: 'standard', label: '5 minutes' },
  { id: 'infinite', label: 'No limit' },
];

interface LeaderboardViewProps {
  user: User | null;
  onBack: () => void;
}

export function LeaderboardView({ user, onBack }: LeaderboardViewProps) {
  const [mode, setMode] = useState<GameMode>('both');
  const [timeMode, setTimeMode] = useState<TimeMode>('standard');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetchLeaderboard(mode, timeMode).then(data => {
      setEntries(data);
      setLoading(false);
    });
  }, [mode, timeMode]);

  return (
    <div className="page">
      <PageHeader title="Leaderboard" onBack={onBack} />
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-3 px-4 py-8">
        <Segmented label="Quiz" options={MODES} value={mode} onChange={setMode} />
        <Segmented label="Time" options={TIMES} value={timeMode} onChange={setTimeMode} />

        <div className="panel mt-3 px-5 py-2">
          {loading ? (
            <p className="flex items-center gap-3 py-10 muted"><span className="spinner" /> Loading scores</p>
          ) : entries.length === 0 ? (
            <p className="py-10 text-center">Nobody has a score here yet. Play a round to take first place.</p>
          ) : (
            <table className="w-full border-collapse">
              <thead className="sr-only"><tr><th>Rank</th><th>Player</th><th>Score</th></tr></thead>
              <tbody>
                {entries.map((entry) => {
                  const isMe = entry.userId === user?.id;
                  return (
                    <tr key={entry.userId} className="border-t first:border-t-0" style={{ borderColor: 'var(--line)' }}>
                      <td className="w-10 py-3 lining-nums tabular-nums muted">{entry.rank}</td>
                      <td className="max-w-0 truncate py-3" style={{ fontWeight: isMe || entry.rank <= 3 ? 700 : 500 }}>
                        {entry.username}{isMe && <span className="chip ml-2">You</span>}
                      </td>
                      <td className="w-24 py-3 text-right text-xl font-extrabold lining-nums tabular-nums">{entry.score.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        {!user && <p className="text-center muted">Sign in from the menu to put your scores on the board.</p>}
      </div>
    </div>
  );
}
