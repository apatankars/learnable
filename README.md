# Learnable

Learnable is a React + TypeScript geography quiz app built around a 3D globe, adaptive learning modes, persistent progress, a leaderboard, and a Supabase-backed realtime versus mode.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local`.
3. Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project.
4. Apply the SQL in [supabase/leaderboard.sql](supabase/leaderboard.sql) and [supabase/versus.sql](supabase/versus.sql).
5. Start the app with `npm run dev`.

## The map

The globe is a vector map drawn by MapLibre GL, so it stays sharp at any zoom. Its data is prepared ahead of time: `npm run build:atlas` writes `public/atlas/` and `src/data/atlas.json`. Run it again after changing `scripts/build-atlas.mjs` or the country list, and commit the result.

- `src/lib/globe.ts` holds the one shared map and its layers.
- `src/lib/mapTheme.ts` holds the map colours. Magenta is reserved for the place being asked about.
- `src/components/game/GlobeMap.tsx` moves the camera and handles highlights and clicks.

## Verification

- `npm run build`
- `npm run lint`

## Deployment guide

The full step-by-step deployment and setup walkthrough is in [DEPLOYMENT.md](DEPLOYMENT.md).
