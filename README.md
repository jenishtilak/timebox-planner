# Timebox Planner

A mobile-first cascading planner with yearly, monthly, weekly, and daily views. Each day has a brain dump, three top priorities, and a 30-minute schedule. Year, month, and week pages hold goals that can link downward, and tapping a month or day opens the next view.

Habits, streaks, categories, repeating time boxes, a focus timer, morning and evening rituals, and simple stats sit alongside the planner. An optional NVIDIA Nemotron helper can suggest a day plan, break a goal into the next horizon, or offer one end-of-day or end-of-week improvement. Suggestions are previewed and never applied automatically.

Live app: https://jenishtilak.github.io/timebox-planner/

Data stays on the device in IndexedDB, with a localStorage copy. The app works offline and can be installed to an Android home screen. Optional Google sign-in syncs the planner across devices. The NVIDIA API key and proxy URL stay only on this device and are not included in JSON backups or cloud sync.

## Firebase sync

The web app uses the Firebase project `timebox-planner-jt`. The public web config is committed in `src/firebaseConfig.ts`. Google sign-in is optional. Signed-out use stays fully local.

In the Firebase console, Authentication → Settings → Authorized domains must include:

- `jenishtilak.github.io`
- `localhost` for local development

Firestore stores each signed-in planner under `users/{uid}/records`. The NVIDIA key and AI proxy URL are never written there. On first sign-in, data already on the device is merged with anything already in the cloud. Later edits are merged per item against the last synchronized version, and losing conflicting edits are kept in Trash.. Signing out keeps the local planner unless you choose **Clear this device**.

JSON export and import still work. Importing a backup while signed in uploads the imported planner.

## NVIDIA helper

The default model id is `nvidia/nemotron-3.5-lightning-30b-a3b`. You can change it in Settings.

Browsers cannot call `https://integrate.api.nvidia.com` directly because that API does not send CORS headers. The app therefore calls a Cloudflare Worker relay, `timebox-planner-ai`, at `https://timebox-planner-ai.christfocusmission.workers.dev` by default. The relay keeps the NVIDIA API key as a Worker secret (`NVIDIA_API_KEY`), adds the `Authorization` header itself, accepts only `POST /v1/chat/completions` from `https://jenishtilak.github.io` (plus localhost for development), answers the CORS preflight, and caps `max_tokens` at 2048. It also turns off Nemotron 3.x thinking, which otherwise uses up the token budget and returns an empty reply. If a request includes its own `Authorization` header, the relay uses it only when no server secret is set.

Settings shows "AI is ready" and lets you override the proxy URL or model. The optional NVIDIA key field is tucked under "Optional: use your own NVIDIA key"; the key `mock` returns a canned preview without calling NVIDIA. If the request fails, the planner keeps working and shows a short error.

```bash
cd proxy
npx wrangler deploy
npx wrangler secret put NVIDIA_API_KEY
```

## Local development

```bash
npm install
npm run dev
```

The dev server serves the app at `http://127.0.0.1:5173/timebox-planner/`, matching the GitHub Pages path.

```bash
npm run build
npm run preview
```

## Deploy

Pushes to `main` build the app and publish it to GitHub Pages through the workflow in `.github/workflows/pages.yml`. In the repository settings, Pages should use **GitHub Actions** as the source.
