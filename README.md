# Timebox Planner

A mobile-first cascading planner with yearly, monthly, weekly, and daily views. Each day has a brain dump, three top priorities, and a 30-minute schedule. Year, month, and week pages hold goals that can link downward, and tapping a month or day opens the next view.

Habits, streaks, categories, repeating time boxes, a focus timer, morning and evening rituals, and simple stats sit alongside the planner. An optional NVIDIA Nemotron helper can suggest a day plan, break a goal into the next horizon, or offer one end-of-day or end-of-week improvement. Suggestions are previewed and never applied automatically.

Live app: https://jenishtilak.github.io/timebox-planner/

Data stays on the device in IndexedDB, with a localStorage copy. The app works offline and can be installed to an Android home screen. The NVIDIA API key is stored only on this device and is not included in JSON backups.

## NVIDIA helper

The default model id is `nvidia/nemotron-3.5-lightning-30b-a3b`. You can change it in Settings.

Browsers cannot call `https://integrate.api.nvidia.com` directly because that API does not send CORS headers. Deploy the optional worker in `proxy/` and paste its URL into Settings as the AI proxy URL. Without a key, or if the request fails, the planner keeps working and shows a short error.

```bash
cd proxy
npx wrangler deploy
```

The worker forwards `POST /v1/chat/completions` to NVIDIA, adds CORS headers, and does not store the key.

For local testing, the key `mock` returns a canned preview without calling NVIDIA.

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
