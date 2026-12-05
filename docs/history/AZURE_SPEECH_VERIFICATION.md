# Azure Speech verification

Verified 30 November 2026 through the local Sabi API.

- Resource: `sabi-speech-oladapo-20261130`
- Resource group: `sabi-demo`
- Region: `southafricanorth`
- Pricing tier: Free F0
- Voice: `en-NG-EzinneNeural`
- Credentials stored only in ignored `.env`, file permissions 0600. No keys committed.
- `GET /api/status` returned Azure configured.
- `POST /api/tts` returned HTTP 200 with 62,352 bytes of valid mono MP3 at 24 kHz, 48 kbps.
- Full sample generation took approximately 3.90 seconds. This is not a sub-second streaming latency measurement.
- Successful synthesis verifies backend authentication and audio generation, not audible browser playback, microphone recognition, live AI dialogue, or desktop overlay behavior.

Restart the local API process after configuration so it loads `.env`. Never expose `.env` to the frontend or commit its contents.
