import { useMemo } from 'react';
import type { User } from '@supabase/supabase-js';
import { VersusGameView } from './VersusGameView';
import { useBotMatch } from '../../hooks/useBotMatch';
import type { useProgress } from '../../hooks/useProgress';
import type { GameSettings } from '../../types';

interface BotGameViewProps {
  settings: GameSettings;
  user: User | null; // no account needed
  emoji: string;
  progress: ReturnType<typeof useProgress>;
  onBackToMenu: () => void;
  onPlayAgain: () => void;
}

export function BotGameView({ settings, user, emoji, progress, onBackToMenu, onPlayAgain }: BotGameViewProps) {
  const you = useMemo(() => ({ id: user?.id ?? 'you', email: user?.email }), [user?.id, user?.email]);
  // The same questions and rules as a match against people.
  const match = useMemo((): GameSettings => ({ ...settings, mode: 'versus', topic: 'world' }), [settings]);
  const connection = useBotMatch(match, { id: you.id, username: you.email?.split('@')[0] ?? 'You', emoji });

  return (
    <VersusGameView
      settings={match}
      user={you}
      versusHook={connection}
      progress={progress}
      recordAs="bots"
      onBackToMenu={onBackToMenu}
      onPlayAgain={onPlayAgain}
    />
  );
}
