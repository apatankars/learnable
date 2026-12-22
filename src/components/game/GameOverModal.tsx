import type { User } from '@supabase/supabase-js';
import type { GameSession } from '../../types';

interface GameOverModalProps {
  session: GameSession;
  isNewBest: boolean;
  missed: string[];
  onPlayAgain: () => void;
  onPractice: () => void;
  onViewProgress: () => void;
  onViewLeaderboard: () => void;
  onReturnToMenu: () => void;
  user: User | null;
}

const SHOWN_MISSES = 12;

export function GameOverModal({
  session, isNewBest, missed, onPlayAgain, onPractice, onViewProgress, onViewLeaderboard, onReturnToMenu, user,
}: GameOverModalProps) {
  const right = session.attempts.filter((a) => a.correct).length;
  const accuracy = session.attempts.length > 0 ? Math.round((right / session.attempts.length) * 100) : 0;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Round finished">
      <div className="panel">
        <h2 className="text-xl">{isNewBest && session.score > 0 ? 'Your best score yet' : 'Round finished'}</h2>
        <p className="mt-1 text-6xl font-extrabold lining-nums tabular-nums" style={{ lineHeight: 1 }}>
          {session.score.toLocaleString()} <span className="text-xl font-medium muted">points</span>
        </p>
        <p className="mt-3" style={{ color: 'var(--text-2)' }}>
          {right} right, {accuracy}% accuracy, longest run {session.maxStreak}.
        </p>

        {missed.length > 0 && (
          <div className="mt-5">
            <h3 className="mb-2 text-lg">Look at these again</h3>
            <div className="flex flex-wrap gap-1.5">
              {missed.slice(0, SHOWN_MISSES).map((name) => <span key={name} className="chip">{name}</span>)}
              {missed.length > SHOWN_MISSES && <span className="chip">and {missed.length - SHOWN_MISSES} more</span>}
            </div>
          </div>
        )}

        <div className="mt-6 grid gap-2">
          <button type="button" className="btn btn-primary btn-lg" onClick={onPlayAgain} autoFocus>Play again</button>
          {user && missed.length > 0 && (
            <button type="button" className="btn" onClick={onPractice}>Practice weak spots</button>
          )}
        </div>
        <div className="mt-2 flex flex-wrap justify-center">
          <button type="button" className="btn btn-plain" onClick={onReturnToMenu}>Menu</button>
          <button type="button" className="btn btn-plain" onClick={onViewLeaderboard}>Leaderboard</button>
          {user && <button type="button" className="btn btn-plain" onClick={onViewProgress}>Progress</button>}
        </div>
      </div>
    </div>
  );
}
