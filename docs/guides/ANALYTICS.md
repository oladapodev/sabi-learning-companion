# Analytics and error tracking

How to switch on Sabi's usage and error reports, and how to read them. What is reported, and what never is, is in [the telemetry reference](../reference/TELEMETRY.md).

## How it is built

```
web app ─┐
         ├─ POST /api/t ─► Sabi server ─► checks every event ─► PostHog   (when POSTHOG_KEY is set)
desktop ─┘                     │                              └► data/telemetry.jsonl  (when it is not)
                               └─ its own events and errors
```

- The apps never talk to an analytics service. They send to the Sabi server, which drops anything that is not in the list, removes anything that looks like a path, an email or a key, and forwards the rest. No analytics key is in any app, no third-party script runs, and ad blockers do not stop it.
- Every event carries the app (`web`, `desktop`, `desktop-main`, `server`), the version, the build, the system and its version. So every chart and every error can be split by system and version.
- Errors carry the full stack. For the web app's minified code the server uses the build's own source maps (kept on the server, never public) so a frame shows the real file, line and function.

## Switch it on

### Without any account: the local report

On your own machine nothing needs setting up. Events are written to `data/telemetry.jsonl`.

```bash
npm run telemetry                 # events by name, by system and version, task results, errors grouped with their frames
npm run telemetry -- --since 24h
npm run telemetry -- --json
```

### With PostHog (for the website and for people's installed apps)

1. Make a project at [posthog.com](https://posthog.com) (the free plan is enough to start). Choose the US or EU cloud.
2. Copy the **project API key** (it starts with `phc_`).
3. Set it on the server:
   - on Vercel: `vercel env add POSTHOG_KEY production` (and `POSTHOG_HOST` = `https://eu.i.posthog.com` if you chose EU), then deploy again;
   - on your own machine: add `POSTHOG_KEY=…` to `.env` and restart the server.
4. Open the site, start a class, and look at **Activity** in PostHog: `page_view`, `class_started` and the others arrive within a few seconds.

To switch everything off on a server: `SABI_TELEMETRY=off`.

## What to look at

### Is it working for people? (make these as PostHog insights)

| Question | Insight |
|---|---|
| Do visitors start a class? | Funnel: `page_view` (page = welcome) → `class_started` → `class_first_beat` → `class_ended` (reason = finished) |
| Do they download? | Funnel: `page_view` (welcome) → `landing_cta` → `download_clicked`, broken down by `os` |
| Does the installed app start? | Funnel: `app_start` → `app_ready` → `perm_result` (status = ok) → `task_started`, broken down by `os_version` |
| Do tasks finish? | Trend of `task_ended` broken down by `result`, filtered by `mode`; then by `reason` for the failures |
| Do lessons work? | `lesson_ended`: average of `reached / of`, share with `rings = true`, broken down by `app` |
| Which apps do people want help with? | `task_ended` and `lesson_started` broken down by `app` |
| How fast is it? | `class_first_beat.ms`, `explore_class.firstMs`, `helper_step.ms`, `task_ended.plannerMs`: median and 95th percentile, broken down by `provider` |
| Who turns reports off? | Count of `telemetry_off` |
| How many say yes? | `telemetry_on` against `telemetry_off` |
| Is talking with Sabi used, and does it work? | `live_started`, `live_ended` by `reason` and `model`, median `first_voice_ms` |

### What is breaking?

- **Error tracking** in PostHog lists every `$error` grouped by type and top frame. Filter by `app`, `app_version`, `os`, `os_version`.
- `step_failed` broken down by `reason` and `app`: the most common reason a step on someone's computer fails.
- `server_unreachable`, `native_helper_exit`, `provider_error`, `http_error`: each is a kind of outage. Put them on one dashboard.
- `class_error` by `stage` and `status`.

A good first dashboard, top to bottom: people per day by `app`; the three funnels; task results; errors per day by `app_version`; the speed numbers.

### One version against another

Every release changes `app_version` and `build`. After a release, compare the error count and the task success rate of the new version with the one before it. A version that is worse shows within hours.

## Privacy

- No content, ever: not the question, the topic, the task, what is typed, a file name, a window title, a name or an email. See the rules at the top of [the reference](../reference/TELEMETRY.md).
- An anonymous id per device, no cookies, no person profiles, no IP address kept.
- Sabi asks once. Until the answer, reports are anonymous and nothing is kept on the device. After a yes there is a person in PostHog (system, app, version, language, country), and a signed-in person is their account id on every device. After a no, nothing is sent.
- One switch to change the answer: Account → Reports on the web, Computer → Settings → Reports in the desktop app.
- To see names and emails in PostHog, set `SABI_TELEMETRY_IDENTITY=email` on the server. Without it a person is an account id; look the id up in the account database when you need to know who it is.
- Adding an event means adding its row to the reference first. The server drops names and props it does not know, so a mistake in app code cannot leak content.

## Adding an event

1. Add the row to the table in `docs/reference/TELEMETRY.md`.
2. Add the name and its props to the server's list (`server/telemetry.mjs`) and, for a desktop event, the desktop list (`desktop/lib/telemetry.cjs`).
3. Call `track('name', { … })` (web: `src/lib/telemetry.ts`; desktop: `telemetry.track`; server: `track` from `server/telemetry.mjs`).
4. Never pass text a person wrote. Pass a count, a time, or a choice from a fixed list.
