# Sabi: four-hour build goal

## User request and mission

Build a working, attractive, testable Nigerian learning companion, not another generic chatbot. User wants a goal-driven Opus coding agent to work toward a four-hour prototype today, followed by time for hands-on tests and a short video. Four hours is a target budget, not a guarantee or a reason to sleep, spin, or claim unattended uptime. Finish sooner if acceptance passes. Persist through implementation, integration and tests, reporting genuine blockers.

Primary users include Nigerian adults with limited reading ability or digital confidence, not only programmers or students. Use familiar examples, naira amounts, Nigerian-accented voice and accessible spoken controls. Do not stereotype people. Initial lesson: help a trader record sales and expenses and understand revenue versus profit.

## Framework decision

Do NOT use Rust/Tauri for this deadline. User asked whether Flutter could avoid build overhead. Flutter is viable in principle, but flutter and dart were not on PATH during handoff; Linux development also needs platform build dependencies. Prefer React + TypeScript + Vite for a web/local prototype, plus a small server for protected API calls. Optionally package with Electron AFTER the working lesson and tests. Do not spend the first hour installing Flutter or migrating stacks. If user explicitly chooses Flutter later, honor that change and explain the setup cost.

Inspect tooling rather than assuming Node exists on PATH: npm was /home/dev/.local/bin/npm, node was not found in the parent shell. Resolve an existing Node runtime safely or install a user-local supported runtime if necessary. Do not modify unrelated repos or system configuration.

## First working outcome

A two-pane companion: roughly 35% explanation/illustrations, 65% editable ledger workspace. Build for the actual small Linux laptop, with responsive layouts and graceful fallbacks.

Prompt: "Teach me how to record my sales."
1. Explain five yams sold at ₦2,000 each, revenue ₦10,000.
2. Show quantity and unit price separately. Do NOT put ₦10,000 in a unit selling price cell.
3. Guide a learner through Item, Quantity, Unit cost, Unit selling price, Revenue, Total cost and Profit.
4. Example: 5 × ₦1,200 cost = ₦6,000, 5 × ₦2,000 revenue = ₦10,000, gross profit = ₦4,000 before other expenses. Label this correctly. An optional ₦500 transport expense makes the illustrative remainder ₦3,500. Explain what is and isn't included.
5. Learner enters a wrong value, receives a targeted visual explanation and can retry.
6. A new practice task checks independent understanding without revealing its answer first.
7. Export CSV that can be opened in spreadsheet software. If XLSX export is inexpensive and verified, add it. Do not claim CSV is an XLSX file.

Clearly label embedded workspace as a practice ledger, NOT Microsoft Excel or proof of controlling external applications. External Excel/LibreOffice integration is a later milestone unless the core is already complete and enough time remains.

## Voice and AI

Build a deterministic, useful learning flow immediately, then add real model calls behind a clear provider interface. A curated offline/demo flow must be labeled; never pretend recorded clips or canned outputs are live AI. Do not block UI work while awaiting keys.

User will provide required service keys. Use T3 request_secret with file delivery or an appropriate secure credential flow, not plaintext chat. Ask only for the provider actually chosen, not every service mentioned in the previous brainstorm. Never reuse credentials from unrelated projects or previous chat. No keys in frontend bundles, commits, logs, video or screenshots. Create .env.example with placeholders and ignored local .env.

Select one practical voice/reasoning stack after inspecting currently available primary documentation. Evaluate officially supported Nigerian speech options, including Azure en-NG voices if available. Do not assume edge-tts is a supported free production API or that every browser has Nigerian voices installed. A generic browser voice is a visible fallback, not a Nigerian-accent claim. Provide text controls and captions if microphone/provider is unavailable.

Prefer push-to-talk first, speech cancellation, and Repeat / Slower / Show me / Let me try controls. Implement interruption so both audio and stale animation stop. Measure actual end-of-utterance to first-audio delay. No unmeasured sub-second promises.

Model output must map to schema-validated safe lesson actions, not arbitrary code execution. Deterministic arithmetic, not LLM opinion, checks numbers. Preserve numeric answer handling for commas, ₦ and whitespace. Protect session data and do not capture screens/audio by default.

## Visual quality

The user explicitly dislikes janky landing pages. Build the teaching PRODUCT first, not a generic marketing page. Warm, editorial Nigerian-context design, readable large controls, clear hierarchy and deliberate typography. No wall of text or dashboard clutter.

Use predesigned SVG illustrations: yams, tomatoes, baskets, price tags, coins, receipts, arrows and simple charts. Real stroke-by-stroke drawing and handwriting-like reveals, then meaningful movement of quantities and money. Avoid a fake hand cursor over instantly appearing text. Synchronize instructional beats to narration/playback events where feasible, not assumed identical millisecond timing. Keep motion smooth, cancellable and reduced-motion aware. Avoid generating a fresh arbitrary SVG from the model every frame.

## Scope and milestones

Hour 0–1: working responsive shell, editable ledger, calculations, diagnostic lesson state machine, persistence/export and text controls. Run core tests.
Hour 1–2: real voice/provider adapter, secure configuration, microphone and audio errors, cancellation and transcript. Continue while key request waits.
Hour 2–3: polished illustration timelines and coherent narration/interaction. Practice and corrective feedback.
Hour 3–4: end-to-end acceptance, fix main flows, clean-install/start instructions, demo dataset and recording readiness.

Defer SAM, camera, local Llama, arbitrary desktop control, multi-language claims and heavyweight spreadsheet engines unless the core works. Pasted claims of 15 MB RAM, 30 FPS SAM on ordinary laptops, guaranteed recognition quality and >200 tokens/sec are unverified. Do not build around them as guarantees.

## Acceptance and real testing

- Fresh start works using documented commands; lint/typecheck/build/tests pass as applicable.
- Revenue and profit calculations are correct and covered by tests.
- Learner can start lesson, repeat/slower/stop, edit an expected cell, get feedback, and finish independent practice.
- Speech cancellation also cancels obsolete highlights/animations.
- Clear offline/demo/live status, no silent provider failures, secrets server-side only.
- Keyboard use, visible focus, contrast, captions and reduced-motion support.
- CSV export round-trips correct columns and values, with spreadsheet formula injection guarded for user-supplied text.
- UI is tested through real available interfaces where permitted. T3 preview rules apply. Do not call static screenshots end-to-end proof.
- Save observed checks and known limitations in VERIFICATION.md. No invented test results.

## Video and delivery

User wants a video or something they can test. Prioritize a working local demo. Prepare a 90-second script: problem/context → start lesson → animation → edit wrong number → corrective hint → independent practice → export. Record a real app walkthrough if recording tools allow, with no secrets; otherwise deliver clear recording instructions and honestly say the video is not yet recorded. Do not create a simulated promo that disguises missing functionality. If making/rendering an authored video, load the required video skills first.

Deliver runnable app, source commits, .env.example, README with exact commands, VERIFICATION.md, demo script, and video path if actually created. Do not deploy publicly or create paid resources without appropriate approval. If a free deployment is feasible and authorized in this thread, distinguish URL availability from tested functionality. No connection to the expired challenge submission is assumed.

## Collaboration

You are the new top-level Opus project thread. Own the implementation, not just another plan. Use a goal/todo with concrete acceptance checks. If spawning workers, keep coding workers on disjoint owned files and use Opus as user requested. No reviewer-only agents. Do not switch to non-Opus coding models without permission. Commit incrementally. Keep feedback concise and honest. Never edit /home/dev/Desktop/getbetter. or the separate botpaacall project.
