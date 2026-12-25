export const loadGameViewModule = () => import('../components/game/GameView');
export const loadStudyViewModule = () => import('../components/study/StudyView');
export const loadVersusGameViewModule = () => import('../components/game/VersusGameView');
export const loadBotGameViewModule = () => import('../components/game/BotGameView');
export const loadAccountModule = () => import('../components/account/AccountLanding');
export const loadLeaderboardViewModule = () => import('../components/leaderboard/LeaderboardView');
export const loadVersusLobbyModule = () => import('../components/menus/VersusLobby');
export const loadGlobeMapModule = () => import('../components/game/GlobeMap');

let warmAppViewsPromise: Promise<void> | null = null;

export function warmAppViews(): Promise<void> {
  if (!warmAppViewsPromise) {
    warmAppViewsPromise = Promise.all([
      loadGameViewModule(),
      loadStudyViewModule(),
      loadVersusGameViewModule(),
      loadBotGameViewModule(),
      loadAccountModule(),
      loadLeaderboardViewModule(),
      loadVersusLobbyModule(),
      loadGlobeMapModule(),
    ]).then(() => undefined);
  }

  return warmAppViewsPromise;
}
