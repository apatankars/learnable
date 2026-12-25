# Learnable

Learnable is a React + TypeScript geography quiz app built around a 3D globe, adaptive learning modes, persistent progress, a leaderboard, and a Supabase-backed realtime versus mode.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project.
4. Apply the SQL in [supabase/](supabase/), in this order: `leaderboard.sql`, `versus.sql`, `account_stats.sql`, `adaptive.sql`, `srs.sql`, `answers.sql`.
5. Start the app with `npm run dev`.

## How learning works

A correct answer is only worth as much as the risk that it would have been forgotten, so repeating something in one sitting earns nothing. Intervals grow only when a place is recalled after a real gap, and nothing is ever finished: everything returns within 90 days.

- **Today** mixes reviews that are due, open mistakes, spot checks on places that aren't due, and new places. Everything is asked cold first. A miss is corrected, then has to be recalled twice more with other questions in between.
- **Learn** shows places before asking about them. Pick a region, then what to go through:
  - *New*: places you haven't met.
  - *From scratch*: the whole selection from the top, in sets of 8 with a test after each. It picks up at the set you reached, or starts over. Nothing learned before is erased.
  - *Struggling*: only open mistakes and places that are fading.
- **Practice** goes round everything you've met, weakest first, until you stop.
- **Fix mistakes** drills places missed in any mode, along with whatever they get mixed up with. A mistake stays open until it survives about a week.
- **Memory check** is a test with no hints and no feedback until the end.

**Against bots** is a versus match against one to three computer players, from easy to expert. It needs no account, and doesn't touch the record against people.

Where to look:

- `src/lib/srs.ts` is the memory model: forgetting curve, scheduling, and fitting intervals to the person.
- `src/lib/studySession.ts` decides what a session contains and what to ask next.
- `src/lib/course.ts` lays out the sets for relearning a region, and remembers where you got to.
- `src/lib/bots.ts` decides how fast and how well each level of bot answers.
- `src/lib/insights.ts` turns the cards and the answer log into the account page.
- `src/lib/study.test.ts` tests all three, including a simulated two months of study.

## The map

The globe is a vector map drawn by MapLibre GL, so it stays sharp at any zoom. Its data is prepared ahead of time: `npm run build:atlas` writes `public/atlas/` and `src/data/atlas.json`. Run it again after changing `scripts/build-atlas.mjs` or the country list, and commit the result.

- `src/lib/globe.ts` holds the one shared map and its layers.
- `src/lib/mapTheme.ts` holds the map colours. Magenta is reserved for the place being asked about.
- `src/components/game/GlobeMap.tsx` moves the camera and handles highlights and clicks.

## Verification

- `npm test`
- `npm run build`
- `npm run lint`

## Deployment guide

The full step-by-step deployment and setup walkthrough is in [DEPLOYMENT.md](DEPLOYMENT.md).
