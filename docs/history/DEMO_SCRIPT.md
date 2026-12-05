# 90-second demo script

| Time | On screen | Say |
|---|---|---|
| 0:00–0:10 | App open, empty sales book | "Many traders keep sales in their head. Sabi teaches you to write them down, by voice and pictures." |
| 0:10–0:25 | Press **Start lesson**; welcome stall draws; then 5 yams count up | Let the narration/captions play. |
| 0:25–0:35 | Price-tag scene; type Yam, 5, ₦1,200 | "Quantity and price of ONE yam go in separate boxes." |
| 0:35–0:50 | Type **10,000** in Unit selling price → hint scene crosses it out | "A common mistake. Sabi shows why, and lets me try again." Retype 2,000. |
| 0:50–1:05 | Coins move into a pile; enter 10,000, 6,000, 4,000; transport bar | "Revenue, cost, gross profit, and what transport takes away." |
| 1:05–1:20 | Practice: tomatoes, answers are not shown; enter 40,000 / 28,000 / 12,000 | "Now on my own." |
| 1:20–1:30 | Finish, totals appear, **Save as CSV** | "And I can open my book in a spreadsheet." |

A real automated walkthrough recording (captions mode, no audio, no secrets) is produced by `npm run demo` → `demo/sabi-walkthrough.webm`. For a voiced version, configure Azure in `.env`, choose it in Voice settings, and screen-record (e.g. OBS or `ffmpeg -f x11grab`) while following this script.
