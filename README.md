# Timebox Planner

A mobile-first cascading planner with yearly, monthly, weekly, and daily views. Each day has a brain dump, three top priorities, and a 30-minute schedule. Year, month, and week pages hold goals that can link downward, and tapping a month or day opens the next view.

Live app: https://jenishtilak.github.io/timebox-planner/

Data stays on the device in IndexedDB, with a localStorage copy. The app works offline and can be installed to an Android home screen.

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
