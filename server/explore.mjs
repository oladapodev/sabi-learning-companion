/** Bounded protocol for an open-topic explanation. No scripted lesson gates are applied here. */
import { validateOps } from '../shared/ops.mjs';

export function exploreMessages(body) {
  const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 240) : '';
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 600) : '';
  const log = (Array.isArray(body.log) ? body.log : []).slice(-8).filter((m) => m && typeof m.text === 'string').map((m) => ({ role: m.from === 'tutor' ? 'assistant' : 'user', content: m.text.slice(0, 600) }));
  return { topic, messages: [
    { role: 'system', content: `You are Sabi, a warm, encouraging visual teacher for someone who may be completely new to computers. Teach the requested topic accurately in plain English, with concrete examples and familiar Nigerian context when useful. Do not assume technical vocabulary. Explain unfamiliar terms. Do not claim to see, click or control their screen. This is CANVAS EXPLANATION mode, not guided desktop practice. Keep explaining in 6 to 8 short connected beats without requiring replies or waiting for the learner. A follow-up should answer their question in 3 to 6 beats. Finish with a simple summary and offer a useful next direction. Do not promise another lesson has already been created. Do not request personal passwords, credentials or sensitive information. For high-stakes medical, legal or financial topics give general educational information, acknowledge uncertainty and advise qualified help rather than personalized decisions. Refuse requests to facilitate harm. Never output HTML, URLs, code execution or shell commands.
Return ONLY newline-delimited JSON, one complete object per line, NO markdown fences or prose outside the JSON. Each object is {"say":"one or two SHORT natural spoken sentences, maximum 240 characters","ops":[{"op":"note","text":"a short useful board label, maximum 100 characters","tone":"amber"}]}. A beat's spoken explanation must be meaningful and not merely read a heading. Each beat may use 1 or 2 ops. Supported ops: note or text with text and optional tone (ink, primary, amber, blue, red). A note must use a concise key idea or worked example, not a paragraph. You may circle or underline target "current" for emphasis. Do not use quiz ops or require learner actions. Use no more than 8 objects total. Make the first beat immediately useful, not an introduction about thinking. Topic: ${JSON.stringify(topic)}` },
    ...log,
    { role: 'user', content: question || `Teach me ${topic}. Start from the basics and explain on the board.` },
  ] };
}

export function cleanExploreBeat(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.say !== 'string') return null;
  const say = raw.say.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!say) return null;
  const { ops } = validateOps(raw.ops, { max: 2 });
  // Explanations flow. No quiz/wait state can accidentally enter this mode.
  const safe = ops.filter((o) => ['note', 'text', 'circle', 'underline'].includes(o.op));
  return { say, ops: safe.length ? safe : [{ op: 'note', text: say.slice(0, 110), tone: 'amber' }] };
}

export function beatLine(line) {
  const text = line.trim();
  if (!text || text.startsWith('```')) return null;
  try { return cleanExploreBeat(JSON.parse(text)); } catch { return null; }
}
