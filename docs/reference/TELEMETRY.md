# Usage and error reports (telemetry)

What Sabi reports about itself, how, and what it never reports. This page is the contract for the three programs: the web app, the server and the desktop app.

## Why

To know what works and what breaks on machines we cannot see: which system and version, where a class or a task fails, how long things take, and the full stack trace of every crash.

## Rules

1. **No content.** Never the words of a question, a class topic, a task, an answer, anything typed, a file name, a window title, a name or an email. Events carry names, counts, timings, choices from fixed lists (level, mode, field of study), the system, the version, and for the desktop app the display name of the app being used ("LibreOffice Calc").
2. **No pictures, no screen recording, no automatic capture of clicks.** Every event is sent on purpose from code and is listed below.
3. **Anonymous until the person says yes.** Sabi asks once ("Can Sabi learn from how you use it?"). Until there is an answer, a report carries an id that lasts for that visit only, nothing is kept on the device, and the analytics store makes no person for it. After a **yes** the device keeps one random id, the analytics store keeps a person for it (the system, the app, the version, the language, the country: nothing else), and the reports of someone who is signed in are joined to their account id. After a **no** nothing is sent. No cookies of our own are set for this. The server does not keep the sender's IP address; it keeps only the country when the host provides it.
4. **One switch.** The answer can be changed at any time: "Share usage and error reports" in Account (web) and in Computer → Settings (desktop). Off means nothing is sent from that device, and the id kept on it is removed. The server's own events (timings, failures) hold no person's data and are always recorded. A yes is thanked with a few more classes a day (see [Accounts and sync](../architecture/ACCOUNTS_AND_SYNC.md)); the question says so.

   Who a signed-in person is comes from their sign-in cookie, read by the Sabi server: a client cannot claim to be someone. By default only the account id is passed on. `SABI_TELEMETRY_IDENTITY=email` on the server adds the account's name and email to the person in the analytics store; say so in your privacy notice before you set it.
5. **One door.** Clients send only to the Sabi server (`POST /api/t`). The server checks every event against this page, drops what does not fit, and forwards to the analytics store. No client holds an analytics key, and no third-party script runs in the app.

## Transport

`POST /api/t`, JSON, at most 64 KB, same-origin from the web app (the desktop main process sends it without an Origin). Sent with `navigator.sendBeacon` or `fetch(..., { keepalive: true })`, in batches (every 10 s, at 20 events, and when the page is hidden). The answer is always `204`, also for dropped events: telemetry must never break or slow the app.

```jsonc
{
  "v": 1,
  "ctx": {
    "app": "web",              // "web" | "desktop" (the web app inside the desktop window) | "desktop-main" | "server"
    "version": "0.2.3",        // the release
    "build": "e006515",        // git commit of the build, 7 characters
    "id": "b7c0…",             // after a yes: the device's id (uuid), made once. Before: the same as "session"
    "session": "5f1a…",        // new for each start of the app
    "consent": "yes",          // web and desktop: only when the person said yes to reports; left out otherwise
    "os": "linux",             // linux | windows | mac | android | ios | other
    "osVersion": "PikaOS 4",   // desktop-main only (distribution and version, or Windows build)
    "arch": "x64",             // desktop-main only
    "browser": "Chrome 130",   // web and desktop
    "electron": "45.5.0",      // desktop and desktop-main
    "packaged": true,          // desktop-main: an installed app (true) or a checkout (false)
    "desktop": "GNOME",        // desktop-main, Linux: XDG_CURRENT_DESKTOP
    "sessionType": "wayland",  // desktop-main, Linux
    "screen": "1280x720",      // real pixels
    "scale": 0.8,              // desktop-main: Electron's scale factor (matters: see docs/architecture/DESKTOP_APP.md)
    "lang": "en-GB",
    "theme": "dark"
  },
  "events": [
    { "t": 1796500000000, "name": "class_started", "props": { "level": "normal", "field": "business" } },
    { "t": 1796500003000, "name": "$error", "props": { "page": "explore" },
      "error": { "type": "TypeError", "message": "x is undefined", "stack": "TypeError: x is undefined\n    at …", "handled": false, "source": "window" } }
  ]
}
```

Limits the server enforces: event `name` matches `^[a-z][a-z0-9_]{1,39}$` or is `$error`; at most 50 events per request; `props` at most 24 keys, keys `^[a-zA-Z][a-zA-Z0-9_]{0,31}$`, values boolean, number, or string up to 120 characters; `error.message` up to 500 characters, `error.stack` up to 12,000; every string in `ctx` up to 64 characters. Anything else is dropped (the rest of the batch is kept). Rate limit per sender.

## Errors

`name: "$error"` with:

| Field | Meaning |
|---|---|
| `type` | the error's class name (`TypeError`, `HttpError`, …). From the desktop app also: `PythonError` and `PowerShellError` (a traceback from a native helper), `NativeHelperError` (a helper died with one error line and no traceback), `RenderProcessGone`, `ChildProcessGone`, `UnhandledRejection` |
| `message` | the message, with anything that looks like a path under a home folder, an email or a long token replaced |
| `stack` | the raw stack as the runtime gave it (JavaScript `error.stack`, or a Python traceback from a native helper) |
| `handled` | `false` for a crash nobody caught, `true` for one the code caught and reported |
| `source` | where it was caught: `window`, `promise`, `react`, `main`, `main-promise`, `renderer-gone`, `child-gone`, `native:<helper>`, `server`, `server-promise`, `route` |
| `component` | optional: the React component stack, or the engine stage (`open`, `plan`, `act`, `judge`, `lesson`, `map`, `pick`, `preload`) |

The server turns the stack into frames. For the web app's minified code it uses the build's own source maps (kept on the server, never public), so a report shows the real file, line and function. Frames in `node_modules` are marked as not ours.

## Events

Names are fixed. Add a row here before adding an event in code; the server drops names it does not know.

### Web app (`app: web` and `desktop`)

| Event | Props | When |
|---|---|---|
| `page_view` | `page` (route name: `welcome`, `learn`, `explore`, `classes`, `lessons`, `account`, `computer`, …) | a page is shown |
| `landing_cta` | `cta` (`download`, `open_browser`, `see_downloads`, `get_app`, `new_pill`), `os` | a main button on the landing page |
| `download_clicked` | `file` (`appImage`, `deb`, `windows`), `from` (`hero`, `downloads`) | a download link |
| `landing_tab` | `tab` (`class`, `teach`, `learn`) | a product tab on the landing page |
| `film_played` | `seconds` | the landing film was watched (sent once, when it leaves the screen) |
| `onboarding_step` | `step` (0–6), `skipped` | a first-time question answered or skipped |
| `onboarding_done` | `skippedAll` | the first-time questions end |
| `class_plan_shown` | `ms` | the plan of a class arrived |
| `class_started` | `level`, `look`, `way`, `planned`, `changedPlan` | a class starts |
| `class_first_beat` | `ms`, `provider` | the first words of a class arrive |
| `class_ended` | `beats`, `seconds`, `checks`, `correct`, `questions`, `field` (the field of study Sabi put it in), `reason` (`finished`, `left`, `error`) | a class ends or is left |
| `class_error` | `stage` (`plan`, `stream`, `voice`), `status` | a class could not start or broke |
| `class_question` | `kind` (`typed`, `quick`) | the learner asks something inside a class |
| `check_answered` | `correct`, `skipped` | a question from Sabi is answered or skipped |
| `class_reopened` | `kind` (`notes`, `replay`) | a saved class is opened |
| `credits_out` | `guest` | no classes left today |
| `live_started` | `model`, `mic` (the microphone was allowed), `topic` (a topic was typed; never the topic) | a talk with Sabi starts (the live voice experiment) |
| `live_ended` | `reason` (`user`, `time`, `closed`, `error`), `model`, `seconds`, `turns`, `boards` (board calls that drew something), `interrupted`, `first_voice_ms`, `mic` | a talk ends |
| `live_refused` | `status` | a talk could not start (402: no classes left) |
| `signup`, `login`, `logout` | `method` (`password`, `browser_link`, `password_reset`) for `login` | account actions (never the email) |
| `setting_changed` | `key` (the setting's name only) | a setting is changed |
| `computer_task_sent` | `mode`, `from` (`page`, `bar`) | a task is sent to the desktop engine |
| `bar_toggled` | `open` | the small bar is closed into Sabi or opened |
| `telemetry_off` | – | the person turned reports off (the last event from that device). Inside the desktop app the switch in Account and the one in Computer → Settings are the same switch |
| `telemetry_on` | – | the person said yes to reports (the question, or the switch) |
| `account_linked` | – | a signed-in person who said yes: join this device's reports to the account. Sent once per visit. The server drops it when nobody is signed in |

### Desktop app, main process (`app: desktop-main`)

| Event | Props | When |
|---|---|---|
| `app_start` | `startAs` (`app`, `bar`), `firstRun`, `serverKind` (`website`, `local`, `other`) | the app starts |
| `app_ready` | `ms` | the first window shows the app |
| `server_unreachable` | `why` (`no_answer`, `status`, `not_sabi`), `tries` | the fallback page was shown |
| `perm_result` | `kind` (`see`, `control`, `point`), `status` (`ok`, `refused`, `unavailable`, `timeout`), `ms` | the system's permission was asked |
| `task_started` | `mode`, `lesson` | a task or lesson starts |
| `task_ended` | `mode`, `result` (`done`, `stopped`, `error`), `steps`, `failedSteps`, `ms`, `app`, `pictures` (pictures of the app taken), `plannerMs` (average), `realInput` (the real mouse or keyboard was used), `reason` (a fixed code when it failed) | a task ends |
| `step_failed` | `kind`, `reason` (a fixed code, see below), `app` | a step fails |
| `open_app` | `ok`, `ms`, `how` (`window`, `process`, `already_open`), `kind` (`gtk`, `qt`, `electron`, `firefox`, `flatpak`, `other`) | an app is opened |
| `fit_app` | `ok`, `how` (`already`, `button`, `super_up`, `none`), `ms` | Sabi made an app fill the screen |
| `screen_map` | `reason` (`blind_band`, `empty_list`, `asked`), `ms`, `words`, `boxes`, `ocrMs`, `visionMs` | a picture of an app was read |
| `lesson_started` | `app`, `parts`, `practice`, `mapUsed`, `rings` (whether rings can be drawn) | a lesson's plan is ready |
| `lesson_ended` | `result`, `reached`, `of`, `picks`, `questions`, `seen` (practice steps Sabi saw by itself), `ms` | a lesson ends |
| `native_helper_exit` | `helper` (`reader`, `control`), `code`, `signal`, `upMs` | a native helper stopped by itself |
| `setting_changed` | `key` | a helper setting changes |

Errors from the main process, a renderer that died, and tracebacks from the native helpers are sent as `$error`. A crash that stops the app is kept on disk and sent at the next start, with the version and session of the start that crashed.

**Reason codes** (`REASONS` in `desktop/lib/telemetry.cjs`; the engine decides the code where the failure happens and never sends the sentence shown to the person):

- a step: `no_place`, `no_change`, `not_allowed`, `not_found`, `timeout`, `refused_by_rule`, `no_keyboard`, `no_cursor`, `no_box`, `action_failed`, `not_supported`, `launch_failed`, `no_window`, `never_list`
- a task: `max_steps`, `no_permission`, `needs_person`, `planner_error`, `server_unreachable`, `out_of_credits`, `lesson_no_app`, `lesson_plan_failed`, `other`, `unexpected`

`app` is the display name of the app Sabi is using, from its desktop entry. Both the desktop app and the server refuse anything that does not look like one (more than five words, or a file name), so a task's words or a document's name can never arrive as an app.

### Server (`app: server`)

| Event | Props | When |
|---|---|---|
| `server_start` | `node`, `host` (`vercel`, `local`), `providers` (count), `accounts` | the server starts |
| `explore_plan` | `ok`, `ms`, `provider` | a class plan was made |
| `explore_class` | `ok`, `firstMs`, `ms`, `provider`, `fallback`, `beats` | a class was streamed |
| `tts` | `ok`, `provider`, `fallback`, `firstMs`, `chars` | speech was made |
| `helper_step`, `helper_lesson`, `helper_locate` | `ok`, `ms`, `provider`, `kind` (lesson only), `steps` (step only) | the desktop planner answered |
| `provider_error` | `provider`, `status`, `route` | an AI or voice provider failed (before the fallback) |
| `http_error` | `route` (the route pattern, never the full URL), `status` | the server answered 5xx |
| `rate_limited` | `route` | a limit was hit |

## Where it goes

- **PostHog** when `POSTHOG_KEY` is set on the server (`POSTHOG_HOST`, default `https://us.i.posthog.com`). Events go to `/batch/` without a person profile; errors go as `$exception` events so they show under Error tracking with their frames.
- **A local file** (`data/telemetry.jsonl`, or `SABI_TELEMETRY_FILE`) when no key is set and the server is not on a host with a read-only disk. `npm run telemetry` prints a report from it: events by name, by system and version, and errors grouped with their top frames.
- `SABI_TELEMETRY=off` on the server turns the whole thing off: `/api/t` answers 204 and records nothing.

See [the analytics guide](../guides/ANALYTICS.md) for setting it up and reading it.
