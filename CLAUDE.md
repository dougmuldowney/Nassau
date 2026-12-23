# Nassau Ledger

Phone-first scorekeeper for a golf Nassau. Used on a course, often with no signal.

## Layout

- `index.html`: the whole app, plain JavaScript, no build step. State is one object, saved to `localStorage`, and `render()` rebuilds the page from it.
- `sw.js`: keeps a copy of the app on the phone so it opens offline.
- `netlify/functions/`: `courses.mjs` (shared course list) and `scan-scorecard.mjs` (reads a photo with Claude).
- `netlify/lib/`: `course-store.mjs` (storage rules) and `access.mjs` (group code).
- `docs/scorecard-fixtures.md`: hand-checked scorecards for judging the scanner.

## Rules

- Pushing to `main` deploys. New pages or assets must be added to the build line in `netlify.toml` or they will not ship.
- Never permanently delete course data. Deleting hides a course in the catalog; `history/` and `scans/` blobs are never changed.
- `courseKey()` in `index.html` and `keyOf()` in `course-store.mjs` must behave identically.
- Save on the phone first, then sync. Nothing in a match may wait on the network.
- Run names and any other outside text through `esc()` before putting it in `innerHTML`.
- A bet is pressed once; further presses chain off the last press. Run the tests after touching bets, strokes, or storage.

## Commands

- `npm install`, then `npm test`.

## Netlify environment

- `ANTHROPIC_API_KEY`: required for scanning.
- `NASSAU_CODE`: optional group code. When set, scanning and changing the course list require it.
