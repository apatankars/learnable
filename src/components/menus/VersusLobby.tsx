import { useState } from 'react';
import type { VersusLobbyState } from '../../types';

interface VersusLobbyProps {
  lobbyState: VersusLobbyState;
  isHost: boolean;
  onStartGame: () => void;
  onLeave: () => void;
  error?: string | null;
}

export function VersusLobby({ lobbyState, isHost, onStartGame, onLeave, error }: VersusLobbyProps) {
  const canStart = lobbyState.players.some((p) => p.userId !== lobbyState.hostId);

  return (
    <div className="page grid place-items-center">
      <div className="panel w-full max-w-[460px] p-8">
        <h1 className="text-3xl">Versus</h1>
        <p className="mt-1 muted">Give this code to whoever you want to play.</p>
        <p className="my-6 rounded-xl py-4 text-center text-5xl font-extrabold select-all" style={{ background: 'var(--water)', letterSpacing: '0.14em' }}>
          {lobbyState.roomCode}
        </p>

        {error && <p className="note mb-4" style={{ background: 'var(--miss-soft)', color: 'var(--miss)' }} role="alert">{error}</p>}

        <ul className="mb-6">
          {lobbyState.players.map((player) => (
            <li key={player.userId} className="flex min-h-12 items-center gap-3 border-b" style={{ borderColor: 'var(--line)' }}>
              <span className="text-2xl">{player.emoji}</span>
              <span className="flex-1 truncate font-medium">{player.username}</span>
              {player.userId === lobbyState.hostId && <span className="muted">Host</span>}
            </li>
          ))}
          {!canStart && (
            <li className="flex min-h-12 items-center gap-3 muted"><span className="spinner" /> Waiting for someone to join</li>
          )}
        </ul>

        <div className="flex gap-2">
          <button type="button" className="btn btn-lg" onClick={onLeave}>Leave</button>
          {isHost ? (
            <button type="button" className="btn btn-primary btn-lg flex-1" onClick={onStartGame} disabled={!canStart}>Start match</button>
          ) : (
            <p className="flex flex-1 items-center justify-center muted">The host starts the match</p>
          )}
        </div>
      </div>
    </div>
  );
}

const EMOJI_OPTIONS = ['🌍', '🦊', '🐼', '🦁', '🐸', '🦉', '🐙', '🐯', '🐻', '🦄'];

export function JoinVersusModal({
  onClose,
  onJoin,
  emoji,
  onEmojiChange,
}: {
  onClose: () => void;
  onJoin: (code: string) => void;
  emoji: string;
  onEmojiChange: (emoji: string) => void;
}) {
  const [code, setCode] = useState('');

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Join a match">
      <form className="panel flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) onJoin(code); }}>
        <h2 className="text-2xl">Join a match</h2>
        <label className="font-bold">
          Room code
          <input
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={6}
            autoComplete="off"
            autoCapitalize="characters"
            className="field mt-1 text-center text-2xl font-extrabold"
            style={{ letterSpacing: '0.14em' }}
          />
        </label>
        <div>
          <h3 className="mb-2 text-lg">Play as</h3>
          <div className="flex flex-wrap gap-1">
            {EMOJI_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-label={`Play as ${option}`}
                aria-pressed={emoji === option}
                onClick={() => onEmojiChange(option)}
                className="h-11 w-11 rounded-full border-2 text-xl"
                style={{ borderColor: emoji === option ? 'var(--ink)' : 'transparent', background: emoji === option ? 'var(--water)' : 'transparent' }}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-lg" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary btn-lg flex-1" disabled={code.length < 6}>Join match</button>
        </div>
      </form>
    </div>
  );
}
