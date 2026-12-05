# Public demo verification

Verified 2 December 2026, approximately 02:01 UTC.

Public URL: https://sabi-learning-companion.vercel.app

- Unauthenticated homepage: HTTP 200.
- `/api/status`: HTTP 200, Groq/DeepSeek and ElevenLabs/Azure configured. No keys returned.
- Real `/api/explore` request for first-email lesson: Groq first beat 490 ms.
- Real `/api/explore` request for spreadsheet-cell lesson: first beat 396 ms, done event 1126 ms. Returns connected spoken sentences and validated board notes without wait events.
- Real hosted `/api/tts`: HTTP 200, 27,211 bytes, MP3 verified by file signature, first byte about 891 ms. This is network first byte, not a measured browser playback start.
- `npm run check`: 62 unit tests, full deterministic sales lesson/replay/video acceptance, TTS provider mocks, open-topic HTTP test and open-topic browser acceptance all passed.
- Open-topic UI accepts custom topics, automatically plays all explanation beats, supports explicit pause/resume, follow-up questions and retry. Board panning does not interrupt teaching.
- Final changes remove the practice answer guard from open-topic notes, retain semantic operation validation, and show the tutor cursor.

Hosting is Vercel Hobby. Secrets are production environment variables, excluded from deployment sources. Public-use guard is per-instance best effort and does not guarantee distributed spend limits. Hosted replay audio is temporary, not a durable cross-instance store. Desktop screen understanding and general software action recognition are not implemented.

Registration is NOT submitted. The hackathon's actual registration/submission URL and entrant details are still needed. Submission copy is in `SUBMISSION_DRAFT.md`.
