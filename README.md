# KIRAKIRA-Lycoris

KIRAKIRA's console


### Install
Run this command after you clone this repo.
```bash
pnpm install
```

### Development
Start development server.\
You need to run the backend service [KIRAKIRA-Rosales](https://github.com/KIRAKIRA-DOUGA/KIRAKIRA-Rosales) separately, otherwise the program will not work as expected.
```bash
pnpm run dev-local
```
Then you should be able to access the development server in https://localhost:3000

### Review playback

Update `src/helpers/player` and `src/workers/player/video.ts` alongside changes to the playback engine in Cerasus. Record the source Cerasus commit in the file headers and copy the dav1d assets to the version expected by the engine. Lycoris uses Vite's `import.meta.env.DEV` flag. Run `pnpm typecheck` and `pnpm build`, then play DASH and MP4 in the review console.

### EdgeOne deployment

Deploy the Vite output from `dist` and set `VITE_BACKEND_URI` for the target Rosales environment. EdgeOne Pages detects the single-page app and serves `index.html` for client-side routes. Verify a direct visit to `/video/review/<kvid>` and confirm requests under `/dav1d/1.5.5/` return the JavaScript and WASM assets.

Keep COOP and COEP disabled in EdgeOne for this release so the review console uses single-threaded dav1d. Before enabling multi-threading, configure report-only response headers and check the media origins. See the [EdgeOne Pages routing and headers documentation](https://pages.edgeone.ai/document/edgeone-json).
