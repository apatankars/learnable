import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameSettings, VersusActiveEffect, VersusLobbyState, VersusPlayerState } from '../types';
import type { VersusConnection } from './useVersusMultiplayer';
import { buildQueue } from './useGameEngine';
import { advanceBot, createBots, hitBot, startBot } from '../lib/bots';
import type { Bot, BotAttack } from '../lib/bots';
import { FOG_DURATION_MS, LOCK_DURATION_MS, VERSUS_POWERUP_LABELS } from '../lib/versusPowerups';

const TICK_MS = 200;

// Stands in for the realtime connection: the other players live here instead of
// on another device, so the versus screen can't tell the difference.
export function useBotMatch(settings: GameSettings, you: { id: string; username: string; emoji: string }): VersusConnection {
  const youId = you.id;
  const [initialBots] = useState(() => createBots(settings.botLevel ?? 'medium', settings.botCount ?? 1));
  const [lobbyState, setLobbyState] = useState<VersusLobbyState>(() => ({
    roomCode: '',
    hostId: you.id,
    status: 'playing',
    settings,
    queue: buildQueue(settings),
    effectLog: [],
    players: [
      { ...initialBots[0].player, userId: you.id, username: you.username, emoji: you.emoji },
      ...initialBots.map((b) => b.player),
    ],
  }));
  const [queue] = useState(() => lobbyState.queue!);
  const bots = useRef<Bot[]>(initialBots);
  const deadline = useRef(Infinity);
  const started = useRef(false);
  const lastHit = useRef(0);

  const patchPlayer = useCallback((userId: string, patch: Partial<VersusPlayerState>) => {
    setLobbyState((prev) => ({
      ...prev, players: prev.players.map((p) => (p.userId === userId ? { ...p, ...patch } : p)),
    }));
  }, []);

  const applyEffect = useCallback((userId: string, effect: VersusActiveEffect, message: string) => {
    bots.current = bots.current.map((b) => (b.player.userId === userId
      ? hitBot(b, effect.type, (effect.expiresAt ?? effect.startedAt) - effect.startedAt) : b));
    setLobbyState((prev) => ({
      ...prev,
      players: prev.players.map((p) => (p.userId === userId ? { ...p, activeEffect: effect } : p)),
      effectLog: [...(prev.effectLog ?? []), {
        id: `${userId}:${effect.type}:${effect.startedAt}`, message, createdAt: Date.now(), targetUserId: userId,
      }].slice(-8),
    }));
  }, []);

  const attack = useCallback(({ from, powerup }: BotAttack) => {
    const now = Date.now();
    // With several bots, never one hit straight after another.
    if (now - lastHit.current < 8000) return;
    lastHit.current = now;
    const effect: VersusActiveEffect = {
      type: powerup, sourceUserId: from.userId, sourceUsername: from.username, targetUserId: youId,
      startedAt: now, expiresAt: now + (powerup === 'lock' ? LOCK_DURATION_MS : FOG_DURATION_MS),
    };
    applyEffect(youId, effect, `${from.username} used ${VERSUS_POWERUP_LABELS[powerup]} on you`);
  }, [applyEffect, youId]);

  const playUntil = useCallback((now: number, fight: boolean) => {
    const before = bots.current;
    const attacks: BotAttack[] = [];
    bots.current = before.map((b) => {
      const step = advanceBot(b, queue, now, deadline.current);
      attacks.push(...step.attacks);
      return step.bot;
    });
    if (bots.current.some((b, i) => b.player !== before[i].player)) {
      const latest = new Map(bots.current.map((b) => [b.player.userId, b.player]));
      setLobbyState((prev) => ({
        ...prev,
        // Effects are tracked here, everything else by the bot.
        players: prev.players.map((p) => (latest.has(p.userId) ? { ...latest.get(p.userId)!, activeEffect: p.activeEffect } : p)),
      }));
    }
    if (fight && attacks.length) attack(attacks[0]);
  }, [attack, queue]);

  // Bots set off when your first question is on screen, not while the map loads.
  const markReady = useCallback(() => {
    if (started.current) return;
    started.current = true;
    const now = Date.now();
    if (!settings.noTimeLimit) deadline.current = now + settings.timeLimitSeconds * 1000;
    bots.current = bots.current.map((b) => startBot(b, queue, now));
  }, [queue, settings.noTimeLimit, settings.timeLimitSeconds]);

  useEffect(() => {
    const id = window.setInterval(() => { if (started.current) playUntil(Date.now(), true); }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playUntil]);

  // Once you're done there's nobody left to wait for, so the bots play out the
  // rest of their time at once.
  const broadcastState = useCallback((state: VersusPlayerState) => {
    if (state.phase === 'gameover' && bots.current.some((b) => b.player.phase === 'playing')) playUntil(Infinity, false);
  }, [playUntil]);

  const expireEffect = useCallback((userId: string) => patchPlayer(userId, { activeEffect: null }), [patchPlayer]);
  const nothing = useCallback(() => undefined, []);

  return useMemo(() => ({
    lobbyState, isHost: true, startGame: nothing, usePowerup: nothing,
    broadcastState, syncPowerupState: patchPlayer, applyEffect, expireEffect, markReady,
  }), [lobbyState, nothing, broadcastState, patchPlayer, applyEffect, expireEffect, markReady]);
}
