# Sabi: hackathon submission draft

**Status:** Draft only. Registration/submission destination, eligibility rules, deadline, entrant details and required consent still need to be provided and checked. This document is not a submitted application.

## Project name
Sabi

## One-line pitch
A patient visual AI tutor that explains on a shared canvas and helps first-time computer users build confidence through guided practice.

## Problem
Many learning tools assume people already know computer terminology and how to navigate software. New users need plain-language explanations, visual examples and help that respects their pace.

## What we built
Sabi combines a drawable canvas, streamed AI explanations, spoken narration and an interactive practice lesson. In **Explain mode**, a learner chooses a topic and Sabi teaches in short connected spoken-and-drawn sections without asking them to click Continue after every sentence. Learners can pause, ask questions, or request a different explanation. In **Practice mode**, the sales-book lesson checks the learner's answers before advancing. A separate experimental desktop helper can guide a prepared LibreOffice workflow.

The web app includes a drawing board, captions, clear AI/voice states, saved local replays and browser video export. Voice and language availability are labelled honestly. Arithmetic checks in the sales-book practice use deterministic application code.

## What judges should test
1. On the home page, enter **How do I send my first email?** or **Explain spreadsheet cells and formulas**.
2. Start the explanation. Watch Sabi add short ideas to the board while narration progresses automatically.
3. Pause/resume and ask a follow-up such as **Explain that more simply**.
4. Try a different educational topic, such as **How does photosynthesis work?**
5. Open **Record your sales** for checked practice. Enter an incorrect price to see targeted feedback.
6. Open a saved replay or export a short session as a video.

## Implementation
React + TypeScript + Vite, Node.js streaming API, semantic validated drawing operations, SVG/roughjs/perfect-freehand board, Groq with DeepSeek fallback, ElevenLabs English narration with Azure Nigerian-English fallback, IndexedDB session history, browser WebAudio/MediaRecorder export, Electron desktop-helper prototype.

## Honest limitations
- General-topic lessons are AI-generated explanations, not an accredited curriculum. AI can make mistakes, especially on advanced or high-stakes topics.
- Online voice and AI response time depend on provider/network conditions. No guaranteed sub-second latency.
- This web deployment does **not** inspect or control the user's desktop, automatically recognise Excel actions, or install a desktop agent.
- Real-time microphone recognition depends on browser/platform support and user permission.
- Current default ElevenLabs voices speak American English. Azure fallback is Nigerian English. Other languages are not presented as verified.
- Replay history is device-local. Hosted speech cache is temporary, so replay/export audio may not survive a server cold start. Download important replays promptly.
- Public demo provider usage is limited. Rate limits are per-instance best effort, not a distributed billing guarantee.

## To complete registration
Obtain the hackathon link, confirm submission deadline/timezone and eligibility, provide entrant/team details, confirm required public links and licences, attach the actual demo video, review any declarations, and then submit through the official form. Do not invent team information, achievements or completed features.
