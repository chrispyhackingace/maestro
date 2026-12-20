# 08 — Build, repo hygiene and deployment readiness

Part 08 of the [software plan](README.md). This part covers the S0 cleanup, self-hosting MediaPipe, CRA vs Vite, the public/research split, host config (prepared, **not connected**), CI, and the checklist for domain day. No account, host, domain or DNS was touched. Everything below ran in the council's experiment folder `work-08-deploy` (session scratch space, not in the repo).

**Decisions**
1. **S0 fixes `npm ci` by regenerating the lockfile with npm 10.9.** Reproduced: `Missing: yaml@2.9.1 from lock file`. After the dependency cleanup, `rm -rf node_modules && npm ci && npm test && npm run build` passes from clean.
2. **Self-host Holistic by copying from `node_modules` at build time. Don't commit the files.** Load `holistic.js` as a classic `<script>` from the same versioned folder. This works in CRA **and** Vite (Vite 8 cannot bundle `import { Holistic }`: "Missing export"). It also keeps MediaPipe out of first load: 0 MediaPipe requests before "Start camera".
3. **The Google Fonts link is dead code.** Fraunces is never used, and `.maestro { font: … "Segoe UI" }` overrides Nunito everywhere. Delete the 3 `<link>` tags. There is nothing to self-host.
4. **Move CRA → Vite at milestone D (late May/June), not in S0, and not "never".** `src/core` stays toolchain-neutral in the meantime. Tested: `src/core/package.json {"type":"module"}` plus `.js` extensions works in CRA build, CRA Jest and Node 22.
5. **One flag, `REACT_APP_FLAVOUR` (unset = public).** [part 03](03-logger-replay.md) and 07 already use it. Research code is reached only through the literal `process.env.REACT_APP_FLAVOUR === "research"` at each `import()`. A post-build scan fails CI if research APIs appear. The research build also refuses to run on any host except localhost.
6. **Host to use later: Cloudflare static assets (Pages, or Workers static assets).** Static requests are free and unlimited, `_headers` works, and the 25 MiB per-file limit fits (largest file 16.1 MiB). Netlify is the fallback with the same `_headers` file. The CSP below was **tested** in headless Chrome 158 with a fake camera: 0 violations, Holistic tracking. Removing any one source caused violations.
7. **No COOP/COEP isolation is needed.** No threads or SharedArrayBuffer in Holistic or tasks-vision.
8. **Add CI in S0** (tests + builds + repo-hygiene guard). It deploys nothing.

---

## 0. What I verified

| # | Experiment | Result |
|---|---|---|
| E1 | `npm ci` with the repo's `package.json` and lockfile (Node 22.23.5, npm 10.9.9) | `EUSAGE … Missing: yaml@2.9.1 from lock file`. The lockfile lacks `node_modules/tailwindcss/node_modules/yaml`, an optional peer of `postcss-load-config@6.0.1` (react-scripts → tailwindcss 3.4.19). `npm install` adds it. |
| E2 | Remove 11 unused deps, regenerate lockfile, `rm -rf node_modules && npm ci` | Passes. 1,317 packages, 442 MB (was 554 MB). With tooling in `devDependencies`, `npm audit --omit=dev`: **0** (full audit: 88, all in react-scripts' build tooling) |
| E3 | Which Holistic files load (modelComplexity 1) | `holistic.binarypb`, `…packed_assets_loader.js`, `…packed_assets.data`, `…simd_wasm_bin.js/.wasm`, `pose_landmark_full.tflite` = **30.1 MB**. Heavy (27.7 MB) and lite are never requested. The non-SIMD pair is fetched only if the SIMD probe fails. |
| E4 | CSP test, CRA build, `scripts/serve-build.mjs` + Playwright + `--use-fake-device-for-media-stream` | 0 violations, 0 page errors, 30 frames processed in 12–17 s (software GL) |
| E5 | Same, without `'wasm-unsafe-eval'` | 862 violations, 0 frames. The hook retried every frame: **574 wasm downloads in 40 s** |
| E6 | Upload paths (audio stem, JPEG, `.heic`) with and without `blob:` | Without `blob:`: violations on `media-src`, `img-src`, `worker-src` (heic-to worker). With `blob:`: 0. |
| E7 | tasks-vision 1.0.1 `HolisticLandmarker`, self-hosted, same CSP | 0 violations, 31 frames |
| E8 | Vite 8.4.4 + Vitest 5.1.2 trial migration | `import { Holistic }` fails the build ("Missing export"). With the classic-script loader: build OK, 5/5 tests, 0 CSP violations |
| E9 | Flavour gating, CRA 5 and Vite 8 | Literal `process.env…=== "research"` at the `import()` site: no research chunk in the public build. Gating through an imported `IS_RESEARCH` constant: **chunk still emitted** in both bundlers. |
| E10 | `src/core` ESM in CRA/Jest/Node | `{"type":"module"}` + `.js` extensions: CRA build OK, Jest OK, `node` OK |
| E11 | First load of the public build | 305 KiB uncompressed (JS 232 KiB = 74.7 kB gz, CSS 10 KiB, `control.jpg` 60 KiB). 0 MediaPipe requests. |
| E12 | Research build at `http://research.example:4100` (host-resolver mapped) | Shows "only runs on the lab computer"; 0 buttons. At `localhost:4100` the full app loads. |

The full S0 rehearsal is a clone with all changes applied (`s0-rehearsal/`). Patch: `work-08-deploy/s0-rehearsal.patch` (council experiment, not in the repo). Deletions: `s0-deleted-files.txt`.

---

## 1. S0 cleanup, exactly (January, week 1)

### 1.1 Delete

| Path | Size | Evidence it's unused |
|---|---|---|
| `public/mediapipe/hands/` (11 files) | 24 MB | Nothing references `/mediapipe/hands`. Holistic loads its own files. |
| `server/` (`index.js`, `audioPipeline.js`, `package.json`) | 16 KB | No `fetch` to `:8787`/`/api` in `src/`. It is its own package (express 5). |
| `pdf-practice/` | 1 file | Only a Next.js `package.json`. No code. |
| `src/config/conductingConfig.js` | 1.3 KB | Never imported (grep) |
| `src/reportWebVitals.js` | — | Never imported |
| `src/logo.svg`, `src/index.css` | — | Never imported. `index.js` imports `App.css`. |
| `package.json` scripts `server`, `dev`, `eject` | — | `eject` is one-way and dangerous for students |

Don't rewrite git history to purge the old Hands binaries. The pack is 11.7 MiB, and two people have open branches.

### 1.2 npm dependencies

| Remove | Evidence (`grep -r` over `src/ server/ scripts/ public/index.html`) |
|---|---|
| `@mediapipe/camera_utils`, `drawing_utils`, `hands`, `pose` | no import anywhere |
| `@mediapipe/tasks-vision` | no import. Re-add at an **exact** version if camera plan B′ happens (01) |
| `@testing-library/user-event` | no import |
| `cors`, `express` | only `server/` (deleted) |
| `multer`, `fingerpose` | no import |
| `web-vitals` | only `reportWebVitals.js` (deleted) |

| Keep | Why |
|---|---|
| `@mediapipe/holistic` → **`"0.5.1675471629"`** (exact, no caret) | the camera path |
| `heic-to`, `idb-keyval`, `react`, `react-dom` | used by Podium/app |
| devDependencies: `react-scripts`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/dom` | build/test only. `dom` is a required peer of RTL 16. |

**Fix for `npm ci`** (commands, run once with Node 22 / npm 10.9):
```
npm uninstall @mediapipe/camera_utils @mediapipe/drawing_utils @mediapipe/hands @mediapipe/pose @mediapipe/tasks-vision @testing-library/user-event cors express multer fingerpose web-vitals
npm install --save-exact @mediapipe/holistic@0.5.1675471629
# move react-scripts + @testing-library/* to "devDependencies" in package.json, then:
npm install
rm -rf node_modules && npm ci && npm test && npm run build      # must pass
```
The new lockfile contains `tailwindcss/node_modules/yaml@2.9.1`. The cause of the original drift is unknown: probably a different npm version or flags. Pinning npm (below) prevents a repeat.

### 1.3 Node pinning
- `.nvmrc`: `22`. Cloudflare's build image reads it (default there is 22.23.4). Cloudflare does **not** read `engines`.
- `package.json`: `"engines": { "node": ">=22.12 <23", "npm": ">=10.9 <11" }`
- `.npmrc`: `engine-strict=true`. A wrong Node/npm fails loudly instead of rewriting the lockfile. Fix: `nvm use` or `fnm use` (Windows: fnm or nvm-windows).
- Node 22 reaches end of life on **2027-04-30** **(verify)**, during data collection. That doesn't matter for a frozen local study build. **Don't upgrade Node on the study laptop or in CI between `prereg-v1.0` and the test-set run**, even after that date; `replay.env.json` records the version. Move to Node 24 (supported to 2028-04-30) at milestone D, together with Vite.

### 1.4 `.gitignore` and `.gitattributes`
*Reconciled (D28):* this is the **one** ignore list for the repo. It replaces the earlier blocks in this part and in [part 03](03-logger-replay.md) §7. Append it to `.gitignore`. Re-tested with `git check-ignore` on 31 sample paths: every session file, `phone/`, `annotations/P07/T05.csv`, `DEV01-…`, `analysis/.cache/` and `*.gz` are ignored; `**/fixtures/**` (including fixture `session.json`, `hub.bin` and `.gz` files), `study/allocation.json`, `study/config/*` and source files named `results.py` or `Results.jsx` stay trackable.
```
# --- research data: NEVER commit participant data, video or photos (PLAN §12, §15; D14, D28) ---
/data/
sessions/
phone/
annotations/
annotations_double/
ratings/
clips/
results/
report/
replay-*/
/analysis/.cache/
session.json
frames*.jsonl
imu.csv
events.jsonl
hub.bin
hub_chunks.csv
sync.csv
SHA256SUMS
*.webm
*.mp4
*.mov
*.MOV
*.mkv
*.heic
*.HEIC
*.gz
!**/fixtures/**
# --- generated ---
/public/mediapipe/
/public/models/
/build-public/
/build-research/
/analysis/out/
.pytest_cache/
.ipynb_checkpoints/
*.pyc
```
- The data itself lives outside the repo, on the encrypted SSD (`<SSD>/maestro-data/`), so this list is a second line of defence.
- The third line is 03's `scripts/check-no-participant-data.mjs`, run in `npm test` and CI. It fails on any tracked path matching `/(^|\/)(P|PILOT|DEV)\d{2,}([-_\/.]|$)/` and on any staged file whose content contains `"participant":{"code":"P` ([part 03](03-logger-replay.md) §7).
- If a source folder ever needs one of the ignored names (`results/`, `report/`, `clips/` …), rename the folder rather than weakening the list.
(`.venv/`, `__pycache__/`, `node_modules/` are already there.) In `.gitattributes`, add `eol=lf` for `*.js *.mjs *.jsx *.json *.jsonl *.csv *.py *.md _headers`. On Windows with `core.autocrlf`, fixtures would otherwise get CRLF and break "two replays are byte-identical". Also mark `*.wasm *.tflite *.task *.data *.binarypb *.webm *.jpg *.png *.ico` as `binary`.

### 1.5 `package.json` scripts (S0 version)
```json
"scripts": {
  "prestart": "node scripts/copy-mediapipe.mjs",
  "start": "react-scripts start",
  "test": "react-scripts test",
  "check:core": "node scripts/check-core.mjs",
  "build": "node scripts/build.mjs public",
  "build:public": "node scripts/build.mjs public",
  "build:research": "node scripts/build.mjs research",
  "check:public": "node scripts/check-public-build.mjs build-public",
  "serve:public": "node scripts/serve-build.mjs build-public 5050",
  "serve:research": "node scripts/serve-build.mjs build-research 4100"
}
```
Plus `.env.development` = `REACT_APP_FLAVOUR=research` (so `npm start` shows everything) and `.env.production` = `REACT_APP_FLAVOUR=public` (a bare build is safe). Both are committed. They hold no secrets.

The scripts are tested and ready to copy from `work-08-deploy/s0-rehearsal/scripts/` (council experiment, not in the repo). They are plain Node, so they work in PowerShell too, where `VAR=x cmd` doesn't:
- **`build.mjs public|research`**
  - Runs `copy-mediapipe.mjs`.
  - Runs 03's `scripts/build-info.mjs`, which writes `BUILD_INFO` (sha, describe, dirty). That generator is the only source of build info; no `REACT_APP_GIT_*` variables are set.
  - Sets `REACT_APP_FLAVOUR`, `BUILD_PATH=build-<flavour>`, `INLINE_RUNTIME_CHUNK=false` (otherwise CRA inlines a `<script>` that the CSP blocks) and `IMAGE_INLINE_SIZE_LIMIT=0` (no `data:` URLs).
  - Source maps: only in research.
  - Deletes `_headers` and `404.html` from `build-research/`.
- **`serve-build.mjs <dir> <port>`**
  - Static server bound to **127.0.0.1 only**. It applies `<dir>/_headers` when present, and sets correct MIME types (`.wasm` → `application/wasm`).
  - No SPA fallback.
  - Research sessions always use `http://localhost:4100`: OPFS storage is per origin (03).
- **`copy-mediapipe.mjs`**: see §2.
- **`check-core.mjs`, `check-public-build.mjs`**: see §4 and §6.

**Done when (S0, my part):**
- A clean clone passes `npm ci && npm test && npm run build`.
- `git ls-files` has no file > 5 MB.
- `npm audit --omit=dev` reports 0.
- `npm run serve:public` → Chrome DevTools shows no request to jsdelivr/googleapis and no CSP errors, and the camera tracks.

---

## 2. Self-hosting MediaPipe

**Copy, don't commit.**
- Committing adds about 25–28 MiB packed per MediaPipe version. `.data` and `.tflite` barely compress: 16.9 → 13.7 MB and 6.4 → 6.0 MB gzip. That roughly triples the clone, and every version bump adds the same again.
- Copying from `node_modules` costs nothing in git. The lockfile's sha512 integrity pins the tarball. The copy script also writes `manifest.json` with a SHA-256 per file.

`scripts/copy-mediapipe.mjs` (in the rehearsal):
- Reads the version from the installed package.
- Wipes `public/mediapipe/holistic/`.
- Copies 9 files (35.2 MiB on disk) into `public/mediapipe/holistic/<version>/`: `holistic.js`, `holistic.binarypb`, `holistic_solution_packed_assets_loader.js`, `holistic_solution_packed_assets.data`, `holistic_solution_simd_wasm_bin.{js,wasm}`, `holistic_solution_wasm_bin.{js,wasm}`, `pose_landmark_full.tflite`.
- Fails if any file is > 25 MiB.

It runs from `prestart` and `build.mjs`. Not `postinstall`: `npm install <pkg>` doesn't run root lifecycle scripts (observed). File table with sizes: [part 01](01-camera.md) §"Self-hosting A".

**Loader** (in `useMediaPipeConducting.js` now; 01's `poseRunner` later). It replaces the bundled `import { Holistic }`:
```js
import holisticPkg from "@mediapipe/holistic/package.json";
const MP_BASE = `${process.env.PUBLIC_URL}/mediapipe/holistic/${holisticPkg.version}/`; // Vite: import.meta.env.BASE_URL
function loadHolistic() {           // closure-compiled script attaches window.Holistic
  if (window.Holistic) return Promise.resolve(window.Holistic);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = MP_BASE + "holistic.js"; s.crossOrigin = "anonymous";
    s.onload = () => window.Holistic ? resolve(window.Holistic) : reject(new Error("Holistic missing"));
    s.onerror = () => reject(new Error("Could not load " + s.src));
    document.head.appendChild(s);
  });
}
// in start(): const Holistic = await loadHolistic(); new Holistic({ locateFile: f => MP_BASE + f })
```
- Put the loader **after** all imports: CRA's ESLint `import/first` fails the build otherwise (hit this).
- Main bundle drops from 101.9 to 74.7 kB gzip.

**Pitfall (E5):** if initialisation fails, today's frame loop calls `send()` again every frame and re-downloads the wasm each time. 01's runner must stop after the first init failure and show an error. On a public host this would also burn bandwidth.

**MIME types:**

| Extension | Type | Why |
|---|---|---|
| `.wasm` | `application/wasm` | Needed for `instantiateStreaming`. Otherwise it falls back to a slower ArrayBuffer compile, with a console warning. |
| `.data`, `.tflite`, `.binarypb`, `.task` | `application/octet-stream` | fetched as bytes |

Cloudflare and Netlify set these by extension **(verify on the preview URL with `curl -sI`)**.

**tasks-vision (if 01's plan B′ happens):**
- Copy `wasm/vision_wasm_internal.{js,wasm}` (11.2 MiB) and the `nosimd` pair from `node_modules/@mediapipe/tasks-vision`.
- The model `holistic_landmarker.task` (13,683,609 B, SHA-256 `e2dab611…50c3f8`) is **not on npm**. Use a `scripts/fetch-models.mjs` that downloads a pinned URL and checks the SHA-256, into gitignored `public/models/<sha8>/`.
- Same CSP (E7).

**Fonts:** delete the preconnects and the stylesheet link in `public/index.html`. If the June UI wants a web font, use `@fontsource-variable/nunito-sans` (OFL-1.1, 31 KB latin `wght` woff2), imported from CSS so the bundler hashes it. `font-src 'self'` already allows it.

**HEIC:**
- Switch `import("heic-to")` to `import("heic-to/csp")`. The default build contains `new Function` (it would need `'unsafe-eval'`); the `csp` build has none.
- The test then needs `jest.mock("heic-to/csp", f, {virtual:true})`, because Jest 27 ignores package `exports`.

---

## 3. CRA vs Vite: migrate at milestone D

| | S0 (now) | **D (late May–June)** | Never |
|---|---|---|---|
| Risk to study | Medium: toolchain change during IRB/demo month; new test runner while `src/core` is moving | **None**: the research build is tagged `prereg-v1.0` and built from the tag | None now, growing later |
| Blocks `src/core`? | No: neutral ESM works under CRA (E10) | — | — |
| Cost of waiting | — | Jest-style core tests port with `jest.fn→vi.fn` only | Unmaintained dev server (88 audit findings, dev-only), Jest 27 without `exports`, React-version drift |

**Recommendation: D, first task after the test-set run.** The public site launches after it, so it ships on a maintained toolchain.

Step list (tested in `work-08-deploy/app-vite/` (council experiment, not in the repo); about **7 h** for Student B including ESLint and CI):
1. `npm i -D vite @vitejs/plugin-react vitest jsdom` and remove `react-scripts`. Add `"type": "module"` to the root `package.json`, then delete `src/core/package.json`.
2. Move `public/index.html` to `./index.html`, replace `%PUBLIC_URL%/` with `/`, and add `<script type="module" src="/src/main.jsx">`.
3. Rename files containing JSX to `.jsx` (`App.js`, `index.js` → `main.jsx`, `App.test.js`). Vite won't parse JSX in `.js`.
4. Create `vite.config.js`: `plugins:[react()]`, `build:{outDir:"build-<flavour>", sourcemap:false, assetsInlineLimit:0}`, `test:{environment:"jsdom", globals:true, setupFiles:"./src/setupTests.js"}`.
5. Env vars: `process.env.REACT_APP_FLAVOUR` → `import.meta.env.VITE_FLAVOUR` (still literal at each `import()`, E9). `process.env.PUBLIC_URL` → `import.meta.env.BASE_URL`. Same for the git vars. Update `build.mjs`.
6. Tests: `jest.fn/mock` → `vi.fn/mock`; drop `{virtual:true}`; `setupTests.js` imports `@testing-library/jest-dom/vitest`. The `import.meta.url` worker line no longer needs mocking (03).
7. ESLint 9 flat config with `eslint-plugin-react-hooks` plus 03's `no-restricted-imports` rule.
8. `_headers`: `/static/*` → `/assets/*`.
9. `.nvmrc` → `24`; `engines` to match.
10. Re-run `check:public`, the Playwright CSP test and `serve:public`.

**Done when:** same 5 tests green under Vitest, `check:public` OK, 0 CSP violations, and replay output on the golden fixture unchanged.

---

## 4. Two flavours, enforced

| Layer | Rule |
|---|---|
| Flag | `REACT_APP_FLAVOUR=public\|research`. Unset or misspelled = public (safe). |
| Code location | Research-only code lives in `src/research/`, `src/logger/`, `src/capture/hubReader*`, `src/capture/hubWorker*`, `src/capture/recorder*`, `src/capture/reprocess*` and `src/hooks/useHub*`: Web Serial, logger, recorder, reprocessing, trial runner, `ResearchSession.jsx`. This is the same list as 03's ESLint rule. |
| Gate | `if (process.env.REACT_APP_FLAVOUR === "research") { … import("./research/…") }` written **literally at every site**. A re-exported `IS_RESEARCH` leaks the chunk into the public output (E9). |
| Lint | 03's `no-restricted-imports` rule: no static import of those paths outside `src/research/` |
| Scan | `scripts/check-public-build.mjs build-public` fails on (merged lists of 03, 07 and mine): `navigator.serial`, `requestPort`, `showDirectoryPicker`, `createWritable`, `createSyncAccessHandle`, `getDirectory`, `MediaRecorder`, `frames.jsonl`, `imu.csv`, `events.jsonl`, `Record trial`, `syntheticSource`, `MAESTRO_RESEARCH_BUILD`. It also fails on third-party hosts (`jsdelivr`, `unpkg`, `googleapis`, `gstatic`, analytics). The file checks are in §5.4. Today's build fails it, which is correct: `useWristSensor` is still bundled. A stubbed build passes. |
| Runtime guard | In `src/index.js`: if the flavour is research and `location.hostname` is not `localhost`, `127.0.0.1` or `[::1]`, render a notice instead of the app (E12) |
| Deploy | Only `build-public/` is ever uploaded. Host build command: `npm run build:public && npm run check:public` (a failed scan means no deploy). |

`check-core.mjs` (S1+):
- Imports every `src/core` module in plain Node. This catches missing `.js` extensions, which webpack and Jest forgive.
- Rejects `window`, `document`, `navigator`, `performance.now(`, `Date.now(`, `new Date()`, `Math.random(` and React imports. Tested on good and bad modules.

---

## 5. Host config: prepared, not connected

### 5.1 Host choice

| | Cloudflare (Pages / Workers static assets) | Netlify | Vercel Hobby | GitHub Pages |
|---|---|---|---|---|
| Custom headers | `_headers` (≤ 100 rules, ≤ 2,000 chars/line) | `_headers` | `vercel.json` | **none** (meta CSP only) |
| Per-file limit | **25 MiB** (verified docs) | (verify) | 100 MB upload per CLI deploy | none stated; 1 GB site |
| Bandwidth | static requests free and unlimited | 300 credits; 20 credits/GB ≈ 15 GB/month (my arithmetic) | 100 GB/month, then paused up to 30 days | 100 GB soft |
| Fit | best | fallback, same files | non-commercial only | can't send CSP/Permissions-Policy headers |

One camera user costs about 25–30 MB on first start, so 1,000 users ≈ 30 GB. **Recommendation: Cloudflare.**
- Use Pages if its dashboard still offers Git → static. Otherwise use Workers static assets: Cloudflare steers new projects there, and it reads the same `_headers`.
- For Workers only, at D add `wrangler.jsonc`: `{"name":"maestro","compatibility_date":"<D date>","assets":{"directory":"./build-public","not_found_handling":"404-page"}}` **(verify field names then)**.

### 5.2 `public/_headers` (exact; lives in the repo, inert until a host reads it)
```
/*
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob:; img-src 'self' blob:; media-src 'self' blob:; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests
  Permissions-Policy: camera=(self), microphone=(), serial=(), usb=(), hid=(), geolocation=(), payment=(), display-capture=()
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin

/index.html
  Cache-Control: no-cache

/
  Cache-Control: no-cache

/static/*
  Cache-Control: public, max-age=31536000, immutable

/mediapipe/*
  Cache-Control: public, max-age=31536000, immutable
```
Plus `public/404.html`: a plain page with a link home, no inline script or style. Without it, Cloudflare serves `index.html` for missing files. A wrong model path would then return HTML with status 200 and fail as a confusing wasm compile error.

- **Cache-Control:** Cloudflare joins repeated headers with commas. So `Cache-Control` appears in exactly one rule per path, never in `/*`.
- **HSTS:**
  - no `includeSubDomains` or `preload` until the domain is final and has run on HTTPS for 3+ months (preload is very hard to undo);
  - `.dev`/`.app` domains are preloaded anyway.
- **`bluetooth`:** dropped from Permissions-Policy, because Chrome logs "Unrecognized feature".

### 5.3 Why each CSP source is there

| Source | Needed by | Evidence |
|---|---|---|
| `script-src 'self'` | Holistic and tasks-vision inject `<script src>` for their loaders | E4, E7 |
| `'wasm-unsafe-eval'` | `WebAssembly.instantiate(Streaming)`, SIMD probe | E5: without it, 0 frames |
| no `'unsafe-eval'` | Holistic, its loaders and tasks-vision contain no `eval`/`new Function` (grep: 0). `heic-to/csp`: 0. | E4 |
| `worker-src blob:` | heic-to decodes in a Worker made from a Blob | E6 |
| `media-src blob:`, `img-src blob:` | uploaded stems, podium photo | E6 |
| `connect-src 'self' blob:` | `.data`/`.tflite` fetches. `Podium.save()` does `fetch(blobURL)` (`Podium.jsx:90`, **not exercised; verify**). | E4 |
| `style-src 'self'` | CRA extracts CSS. React `style={}` uses CSSOM, which CSP allows. | 0 violations |

Minimum browsers for `'wasm-unsafe-eval'`: Chrome 97, Firefox 102, Safari 16. Older ones fail closed.

**COOP/COEP:** no `SharedArrayBuffer`, `Atomics` or pthread workers in `holistic*.js` or tasks-vision (grep). So skip COEP; it would only risk breaking the blob worker.

**Routing:** none needed. 07 uses hash routes.

### 5.4 Size and cache budget (CI fails beyond these)

| Item | Budget | Now |
|---|---|---|
| First load before "Start camera", JS + CSS gzip | ≤ 150 kB | 77.5 kB |
| MediaPipe on first "Start camera" | ≤ 31 MB | 30.1 MB raw; .wasm/.js compress if the host gzips them **(verify)** |
| Repeat visit | `index.html` revalidation only | — |

- Repeat visits: everything else is immutable under hashed or versioned paths. There is no service worker, so there's no stale-cache trap.
- The heic-to chunk (785 kB gzip) loads only when a HEIC file is chosen.
- `check-public-build.mjs` also fails on:
  - an inline `<script>`;
  - any `.map` file;
  - a file over 25 MiB;
  - a heavy/lite/Hands model or more than one MediaPipe version;
  - a `_headers` file over 100 rules or 2,000 chars per line, a CSP without `'wasm-unsafe-eval'`, `object-src 'none'` or `frame-ancestors 'none'`, a CSP with `unsafe-*` or `*`, or a Permissions-Policy that doesn't disable serial;
  - a missing `404.html`.

---

## 6. CI (`.github/workflows/ci.yml`): add in S0, grow it later

It deploys nothing, needs no secrets and has read-only permissions. YAML parsed OK. The hygiene step, run on today's repo, flags the 3 Hands files > 5 MB, and passes after S0.
```yaml
name: ci
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true
jobs:
  web:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
      - name: Repo hygiene (no video or session files, nothing over 5 MB)
        run: |
          if git ls-files | grep -Ei '\.(webm|mp4|mov|mkv)$|(^|/)(frames\.jsonl|imu\.csv|events\.jsonl)$' | grep -v '/fixtures/'; then
            echo "::error::Media or session files are tracked. Never commit participant data."; exit 1
          fi
          git ls-files -z | xargs -0 stat -c '%s %n' | awk '$1 > 5242880 { print "::error::too large: " $2; bad = 1 } END { exit bad }'
      - uses: actions/setup-node@v7
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm test                 # Actions sets CI=true, so Jest runs once
      - run: npm run check:core       # S1+
      - run: npm run build:research
      - run: npm run build:public
      - run: npm run check:public     # S2+, once the research gate exists
  analysis:                           # S5+, once analysis/pyproject.toml exists
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-python@v7
        with: { python-version: "3.13", cache: pip, cache-dependency-path: analysis/pyproject.toml }
      - run: python -m pip install -e "./analysis[test]"
      - run: python -m pytest -q analysis    # synthetic fixtures only
  study-freeze:                       # switched on in March, after tagging prereg-v1.0 (D37). Recording path only.
    if: github.event_name == 'pull_request' && !contains(github.event.pull_request.labels.*.name, 'study-change')
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0 }
      - run: |
          if git diff --name-only origin/${{ github.base_ref }}...HEAD | grep -E \
               '^(src/logger/|src/research/|src/core/schema/|src/core/runner\.js$|src/capture/(frameTime|cameraSource|frameLoop|poseRunner|recorder|liveCamera|hubReader|hubWorker)|src/hooks/useHub)'; then
            echo "::error::The recording path is frozen at prereg-v1.0. Add the 'study-change' label for an approved fix."; exit 1; fi
```
- *Reconciled (D37):* after `prereg-v1.0` the job freezes only the **recording path**: the logger, the research page and `protocol-v1.json`, the schema, `core/runner.js`, `useHub`, and the live parts of `src/capture/` (frame timing, camera, frame loop, pose runner, recorder, hub reader). Detectors, fusion, features, `tools/replay`, `src/capture/reprocess*` and `analysis/` stay open, because they are built in April and May. They are frozen later by `study-v1.0` and `features-v1.0` through `study/config/frozen.sha256`, which `run_test_set` checks ([part 06](06-statistics.md) §8.2), not by CI.
- **Building the study build from the tag** (on the study laptop, every time it is rebuilt):
```bash
git fetch --tags
git worktree add ../maestro-prereg prereg-v1.0
cd ../maestro-prereg && npm ci && npm run build:research
npm run serve:research
```
  The research guard ([part 03](03-logger-replay.md) §2.6) then checks that `gitDescribe` matches `^prereg-v1\.0(\.\d+)?$` and the tree is clean. A recording-path bug fix gets a `prereg-v1.0.N` tag and a deviation note, and the worktree is rebuilt from that tag.
- **Replay:** 03's `node --test tools/replay/*.test.mjs` joins `web` in S4.
- **Browser test:** a Playwright job (Chrome fake camera, assert 0 CSP violations and ≥ 30 frames) joins at D.
  - It is a port of `work-08-deploy/csp-smoke.mjs` (council experiment, not in the repo) plus `npx playwright install --with-deps chromium`.
  - Suggestion for 07: test the **real public build** with `--use-file-for-fake-video-capture=<clip>.y4m` instead of a separate `REACT_APP_E2E` build. The scanned and tested artefact is then the deployed one.
- **Action versions:** current majors are v7 (from git tags). Pinning to commit SHAs is optional.

---

## 7. Domain-day checklist (later, not now)

1. **Owner.** An adult (parent or Prof. Zhang) owns the registrar and host accounts: registrars need 18+ and a card. Turn on 2FA, store the recovery codes, enable auto-renew. Students get member access.
2. **Domain.**
   - A short name; `.org`, or `.app`/`.dev` (those are HSTS-preloaded TLDs).
   - Registrar with WHOIS privacy (Cloudflare Registrar sells at cost; also Porkbun or Namecheap).
3. **DNS.**
   - Cloudflare Pages needs the zone on Cloudflare for an **apex** domain: change the 2 NS records at the registrar. A subdomain only needs `CNAME www → <project>.pages.dev`, added after the domain is added in the dashboard (otherwise 522).
   - If CAA records exist, allow letsencrypt.org, pki.goog and ssl.com.
   - No email on the domain: add a null MX, `TXT v=spf1 -all` and `_dmarc TXT v=DMARC1; p=reject`.
   - Use a low TTL (300 s) during launch.
4. **Host settings.**
   - Build `npm run build:public && npm run check:public`, output `build-public`, production branch `main`.
   - Turn preview deployments off, or add `X-Robots-Tag: noindex` for `*.pages.dev`.
   - Never configure `build-research`.
5. **HTTPS.**
   - The host issues the certificate.
   - Check `curl -sI https://<domain>/` shows all §5.2 headers.
   - Mozilla Observatory ≥ A and SSL Labs ≥ A.
   - HSTS without preload.
6. **Privacy page** (`public/privacy.html`, static):
   - video is processed in the browser and never uploaded;
   - settings and scores are kept in `localStorage`/IndexedDB on this device, with how to delete them (07's "Delete my data" button);
   - no cookies, no analytics, no accounts;
   - the host keeps standard access logs (IP addresses).
   - Add no analytics at all in v1. Any telemetry would break 07's privacy line, change the CSP, and could make the site human-subjects research outside the IRB.
7. **Minors.** Nothing is collected, so the COPPA exposure is minimal, but have the school or Prof. Zhang review the privacy text **(not legal advice)**. The public app is not part of the study: never use it to recruit or test participants.
8. **Licences and credits page** (`public/credits.html`):
   - MediaPipe: Apache-2.0. The npm package has no LICENSE file, so include the licence text.
   - React: MIT. CRA already emits `main.js.LICENSE.txt`.
   - idb-keyval: Apache-2.0.
   - **heic-to: LGPL-3.0**, bundling libheif/libde265. If HEIC stays public, credit it, link its source, and keep it a separate chunk. Better: drop HEIC from the public flavour (07).
   - **`control.jpg` is an Icons8 icon** (EXIF: `Copyright Icons8`): credit "Icons by Icons8" or replace it. It's also 60 KB for a favicon.
   - **`logo192.png`/`logo512.png`/`favicon.ico` are the CRA React logo**: replace them (trademark).
   - `section-images/*.svg` have no metadata: confirm the students drew them.
   - Ship no audio. Users bring their own stems.
9. **`/.well-known/security.txt`** (CRA and Vite both copy `.well-known`, tested): `Contact: mailto:<project address owned by the adult>`, `Expires:` ≤ 1 year ahead, `Preferred-Languages: en`.
10. **Smoke test** on Chrome, Edge, Firefox and Safari (desktop):
    - load with 0 console CSP errors;
    - Start camera tracks within 10 s on a mid laptop;
    - a reload shows `/mediapipe/*` from disk cache;
    - `/mediapipe/holistic/0.0.0/x.js` returns 404;
    - the lesson finishes.
11. **Rollback.** Tag each release `public-vX.Y`. The host keeps old deployments: use "rollback" in the dashboard, or revert the commit. Write the steps in `docs/DEPLOY.md`.

---

## 8. Steps, timing and hours

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

| When | Step | Done when | h |
|---|---|---|---|
| S0, Jan wk 1 | 1.1–1.4 delete, deps, lockfile, pins, ignore rules | clean `npm ci && npm test && npm run build` | 2 |
| S0 | §2 copy script, loader, fonts, heic-to/csp (shared with 01's C0.1) | no CDN request; ≤ 31 MB MediaPipe; heavy/lite never requested | 2 |
| S0 | `build.mjs`, `serve-build.mjs`, `.env.*`, research guard, `_headers`, `404.html` | `serve:public` shows 0 CSP errors; E12 behaviour | 2 |
| S0 | CI `web` job (no `check:public` yet) | green on a PR | 1 |
| S1 | `check:core` in CI | fails on a planted `Math.random()` | 0.5 |
| S2 | research gate, lint rule, `check:public` in CI (with 03/07) | public scan OK; scan of `build-research` finds hits | 1.5 |
| Mar | tag `prereg-v1.0`; `study-freeze` job | an unlabelled PR touching `src/logger/` or `src/core/schema/` fails; one touching `src/core/beats/` passes | 0.5 |
| S5 | `analysis` job | pytest green in CI | 0.5 |
| D, late May–Jun | Vite + Vitest + Node 24 (§3) | §3 "Done when" | 7 |
| D | Playwright CSP/camera job | ≥ 30 frames, 0 violations in CI | 3 |
| D | privacy, credits, icons, `docs/DEPLOY.md`, budget check | §7 items 6–8 ready | 4 |
| Jul (after final report) | domain day with the adult owner | §7 all ticked | 3 |

S0 total for this part: **about 7 h**, including 2 h shared with 01. D is about 14 h and competes with the write-up, so **domain day moves to July**. Nothing in the study depends on it.

---

## (a) Interfaces this part needs from other parts
- **01 camera:**
  - the runner takes `MP_BASE` and uses `loadHolistic()`;
  - it stops after an init failure (E5);
  - exact pinning of any tasks-vision version and the model SHA-256 if plan B′ happens.
- **03 logger:**
  - owns `scripts/build-info.mjs`, the only source of `BUILD_INFO`, which `build.mjs` runs;
  - `src/research/marker.js` exports `MAESTRO_RESEARCH_BUILD`;
  - replay tests run with `node --test`;
  - fixtures live under `**/fixtures/**`.
- **07 app:**
  - every research `import()` uses the literal flavour check;
  - no analytics;
  - hash routes;
  - decides whether HEIC/Podium stays in the public flavour;
  - replaces the icons.
- **02/04/05 core:** `src/core/package.json {"type":"module"}`, `.js` extensions, no banned globals (enforced by `check:core`).
- **06 statistics:** `analysis/pyproject.toml` with a `[test]` extra; tests use synthetic data only.

## (b) Interfaces this part provides
- Scripts: `scripts/copy-mediapipe.mjs`, `build.mjs public|research`, `serve-build.mjs <dir> <port>` (127.0.0.1 only; research at `localhost:4100`), `check-public-build.mjs`, `check-core.mjs`.
- npm scripts as in §1.5.
- `public/_headers`, `public/404.html`.
- `.nvmrc`, `.npmrc`, `engines`, the `.gitignore`/`.gitattributes` rules.
- `.github/workflows/ci.yml` (jobs: `web`, `analysis`, `study-freeze`).
- Build outputs `build-public/` (deployable) and `build-research/` (never deployed).
- Model URL pattern `/mediapipe/holistic/<version>/<file>`, immutable cache.

## (c) Open questions and disagreements
1. **Flag name:** the brief says `REACT_APP_VARIANT`; 03 and 07 already use `REACT_APP_FLAVOUR`. I adopted **FLAVOUR**, so the contract should say so.
2. **PLAN §12 "optional later"** lists self-hosted model files and GitHub Actions. I moved both into **S0**: they are cheap, the self-hosting is tested, and the CI hygiene guard protects participant data from the first commit. Vite stays "later", at a fixed point: D.
3. **Script folder:** `scripts/` now holds Student A's Python calibration tools and the Node build tools. Split `scripts/README.md` into two sections. Or Student A moves the Python tools to `firmware/tools/`: Student A's call.
4. **E2E camera:** I'd rather test the real public build with a `.y4m` fake camera than a separate `REACT_APP_E2E` build (07).
5. **HEIC on the public site:** keep it (LGPL, HEVC, 785 kB chunk) or JPEG/PNG only? My recommendation is to drop it from public; 07 decides.
6. **(verify)** at D: Netlify's per-file limit; whether Cloudflare compresses `.wasm`; the `wrangler.jsonc` field names; `connect-src blob:` on `Podium.save()`.
