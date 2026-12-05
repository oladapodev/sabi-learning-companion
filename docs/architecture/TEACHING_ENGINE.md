# Teaching engine

How a question becomes a class.

## The flow

1. **Ask.** The person types a topic on Learn. The app opens the class screen (`src/app/Explore.tsx`).
2. **Plan.** `POST /api/explore/plan` returns a short outline: chapters and what each will cover. The person can change it, add a note ("use football examples"), or start. This step can be turned off in settings.
3. **Teach.** `POST /api/explore` streams the class as lines of JSON, one "beat" per line. The first beat arrives in about a second, so Sabi starts talking while the rest is still being written.
4. **Draw and speak.** For each beat the board adds what the beat brings, Sabi points at the part in focus, and the voice reads the words (`/api/tts`).
5. **Check.** Some beats carry a question for the learner. A wrong answer gets a targeted explanation, not a repeat.
6. **Save.** The class is recorded (`src/engine/recorder.ts`) into the library. Only classes with at least one explanation are kept.

A class costs one credit (see [Accounts and sync](ACCOUNTS_AND_SYNC.md)).

## A beat

```json
{
  "chapter": "What interest is",
  "layout": "split",
  "say": "Ada lends Musa 1,000 naira. Musa pays back 1,100. The extra 100 is interest.",
  "add": { "nodes": [ … ], "edges": [ … ] },
  "focus": "n3",
  "check": { "ask": "…", "options": ["…"], "answer": 1 },
  "field": "business"
}
```

- `say` is what Sabi speaks and what the caption line shows.
- `add` is what appears on the board in this beat. Nothing is ever overwritten: a chapter stays on the board.
- `focus` is the thing Sabi points at.

## What can be on the board

Node kinds (`src/board/ClassBlock.tsx`):

| Kind | What it is |
|---|---|
| `point` | a short written point |
| `person` | the example person of the class, drawn |
| `image` | a real picture (Wikimedia Commons) with its source |
| `draw` | a simple drawing from the library (`shared/drawings.mjs`, about 218 of them) |
| `diagram` | tiles and arrows in a shape: flow, chain, cycle, tree, hub, layers (`shared/diagram.mjs`) |
| `chart`, `pie`, `line` | charts from numbers |
| `sum` | a worked sum, step by step |
| `stat` | one big number |
| `table`, `list`, `code` | what the names say |
| `recap` | the end-of-chapter summary |

The layout of a class on the open board is worked out in `src/board/classLayout.ts`.

## What shapes a class

Sent with every request and enforced by the prompt in `server/explore.mjs`:

- **Level** (`src/lib/levels.ts`): very simple, normal, more detail.
- **Look** (`src/lib/styles.ts`): auto, pictures first, notes first.
- **Way of teaching**: auto, story, how-to, picture, compare, cause and effect, timeline, worked sum.
- **The learner** (`src/lib/profile.ts`): name, age band, school level, how they learn, fields they picked. From the first-time questions.
- **The plan** and the learner's note, if they changed it.

Rules the prompt holds the model to: talk in simple literal English; introduce one example person from a fixed pool and keep using them; picture first; use a real diagram when the idea has parts or steps; vary the kinds of blocks; keep notes short.

## Facts and pictures

`server/media.mjs` fetches a short summary of the topic from Wikipedia and candidate pictures from Wikimedia Commons, so a class can show a real picture with its source and the side panel can list sources. This runs in the background while Sabi starts teaching.

## Voices

`/api/tts` streams speech. ElevenLabs is the first choice, Azure AI Speech (Nigerian English voices) the fallback, YarnGPT an option for Nigerian languages. Audio is cached by text so a replay costs nothing. See [Configuration](../reference/CONFIGURATION.md).

## The guided lesson

The first version of Sabi was one guided lesson ("Record your sales") with a practice ledger and deterministic checks. It still exists (`src/engine/useSession.ts`, `src/lib/lesson.ts`) under Lessons.

## Tests

- `tests/*.test.ts`: the board layout, the class model, the router, levels, the library, the prompts' contracts.
- `e2e/explore-api.mjs`, `e2e/explore.mjs`, `e2e/class-library.mjs`: a whole class in a real browser against a stand-in model.
