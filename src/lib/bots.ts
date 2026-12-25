import type { BotLevel, CountryEntry, GamePrompt, GamePhase, VersusPlayerState, VersusPowerup } from '../types';
import { getDataset } from './dataset';
import { calculatePoints } from './scoring';

// ── Bot opponents ────────────────────────────────────────────────────────────
// A bot goes through the same questions as you at its own pace: it looks, thinks,
// types, and is sometimes wrong, more often on obscure places and capitals. All
// of it is plain code driven by a clock, so it can be simulated.

interface Skill {
  knows: [number, number, number]; // chance of being right, by place difficulty 1 to 3
  capitals: number; // multiplies that chance for capitals
  thinkMs: [number, number];
  perLetterMs: number;
  attackChance: number; // of using a power-up it has earned on someone
}

const SKILLS: Record<BotLevel, Skill> = {
  easy: { knows: [0.65, 0.35, 0.15], capitals: 0.6, thinkMs: [4000, 8500], perLetterMs: 320, attackChance: 0 },
  medium: { knows: [0.9, 0.65, 0.4], capitals: 0.75, thinkMs: [2200, 5500], perLetterMs: 230, attackChance: 0.3 },
  hard: { knows: [0.97, 0.88, 0.7], capitals: 0.88, thinkMs: [1300, 3200], perLetterMs: 160, attackChance: 0.6 },
  expert: { knows: [1, 0.97, 0.92], capitals: 0.97, thinkMs: [900, 1800], perLetterMs: 110, attackChance: 0.8 },
};

export const BOT_LEVELS: { id: BotLevel; label: string; desc: string }[] = [
  { id: 'easy', label: 'Easy', desc: 'Slow, and only sure of the famous places.' },
  { id: 'medium', label: 'Medium', desc: 'Knows most countries, shaky on capitals.' },
  { id: 'hard', label: 'Hard', desc: 'Quick, and rarely caught out.' },
  { id: 'expert', label: 'Expert', desc: 'Fast, and knows nearly everything.' },
];

const CAST = [
  { username: 'Magellan', emoji: '🐙' },
  { username: 'Amelia', emoji: '🦉' },
  { username: 'Marco', emoji: '🐯' },
  { username: 'Sacagawea', emoji: '🦋' },
  { username: 'Ibn Battuta', emoji: '🦁' },
  { username: 'Nellie', emoji: '🦊' },
];

const LOOK_MS = 900; // the map has to turn for a bot too
const MISS_PAUSE_MS = 650; // the correction is up as long as it is for you
const FOG_SLOWDOWN_MS = 1500;

export interface Bot {
  player: VersusPlayerState;
  level: BotLevel;
  nextAt: number; // when its current answer lands
  tookMs: number;
  right: boolean;
}

export interface BotAttack { from: VersusPlayerState; powerup: Extract<VersusPowerup, 'fog' | 'lock'> }

type Rng = () => number;

export function createBots(level: BotLevel, count: number, rng: Rng = Math.random): Bot[] {
  const cast = CAST.map((c) => ({ c, r: rng() })).sort((a, b) => a.r - b.r).map(({ c }) => c);
  return cast.slice(0, count).map((c, i) => ({
    level,
    nextAt: Infinity,
    tookMs: 0,
    right: false,
    player: {
      userId: `bot-${i}`, username: c.username, emoji: c.emoji,
      score: 0, timeRemaining: 0, phase: 'idle' as GamePhase, streak: 0, currentPromptIndex: 0,
      heldPowerups: [], activeEffect: null, powerupCooldownUntil: 0, currentCorrectStreakRewardState: 'none',
    },
  }));
}

const placeOf = (prompt: GamePrompt): CountryEntry | undefined => getDataset('world').byId.get(prompt.countryId);

// Decide its answer to the question it's on, and when that will be given.
function think(bot: Bot, queue: GamePrompt[], from: number, rng: Rng): Bot {
  const prompt = queue[bot.player.currentPromptIndex];
  const place = prompt && placeOf(prompt);
  if (!place) return { ...bot, nextAt: Infinity, player: { ...bot.player, phase: 'gameover' } };
  const skill = SKILLS[bot.level];
  const isCapital = prompt.promptType === 'capital';
  const chance = skill.knows[place.difficulty - 1] * (isCapital ? skill.capitals : 1);
  const [quick, slow] = skill.thinkMs;
  const letters = (isCapital ? place.capital : place.name).length;
  const tookMs = LOOK_MS + quick + rng() * (slow - quick) + letters * skill.perLetterMs;
  return { ...bot, right: rng() < chance, tookMs, nextAt: from + tookMs };
}

export function startBot(bot: Bot, queue: GamePrompt[], now: number, rng: Rng = Math.random): Bot {
  return think({ ...bot, player: { ...bot.player, phase: 'playing' } }, queue, now, rng);
}

// Play on until `now`, or until time is up.
export function advanceBot(
  bot: Bot, queue: GamePrompt[], now: number, deadline: number, rng: Rng = Math.random,
): { bot: Bot; attacks: BotAttack[] } {
  const attacks: BotAttack[] = [];
  const until = Math.min(now, deadline);
  while (bot.player.phase === 'playing' && bot.nextAt <= until) {
    const place = placeOf(queue[bot.player.currentPromptIndex])!;
    const { player, right, tookMs, nextAt } = bot;
    const streak = right ? player.streak + 1 : 0;
    const next: VersusPlayerState = {
      ...player,
      streak,
      score: player.score + (right ? calculatePoints(place, player.streak, tookMs, 0) : 0),
      currentPromptIndex: player.currentPromptIndex + 1,
    };
    // Power-ups come at 3 and 5 in a row, as they do for you.
    if (right && (streak === 3 || streak === 5) && rng() < SKILLS[bot.level].attackChance) {
      attacks.push({ from: next, powerup: rng() < 0.5 ? 'fog' : 'lock' });
    }
    bot = think({ ...bot, player: next }, queue, nextAt + (right ? 0 : MISS_PAUSE_MS), rng);
  }
  if (bot.player.phase === 'playing' && now >= deadline) {
    bot = { ...bot, nextAt: Infinity, player: { ...bot.player, phase: 'gameover' } };
  }
  return { bot, attacks };
}

// Your power-ups cost a bot time, as theirs cost you.
export function hitBot(bot: Bot, powerup: VersusPowerup, durationMs: number): Bot {
  return { ...bot, nextAt: bot.nextAt + (powerup === 'lock' ? durationMs : FOG_SLOWDOWN_MS) };
}
