export const loadGameViewModule = () => import('../components/game/GameView');
export const loadVersusGameViewModule = () => import('../components/game/VersusGameView');
export const loadAccountModule = () => import('../components/account/AccountLanding');
export const loadLeaderboardViewModule = () => import('../components/leaderboard/LeaderboardView');
export const loadVersusLobbyModule = () => import('../components/menus/VersusLobby');
export const loadGlobeMapModule = () => import('../components/game/GlobeMap');

let warmAppViewsPromise: Promise<void> | null = null;

export function warmAppViews(): Promise<void> {
  if (!warmAppViewsPromise) {
    warmAppViewsPromise = Promise.all([
      loadGameViewModule(),
      loadVersusGameViewModule(),
      loadAccountModule(),
      loadLeaderboardViewModule(),
      loadVersusLobbyModule(),
      loadGlobeMapModule(),
    ]).then(() => undefined);
  }

  return warmAppViewsPromise;
}
