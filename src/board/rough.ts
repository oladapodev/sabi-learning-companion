/** Seeded rough.js shapes → plain SVG path data (cached), so re-renders never jitter. */
import rough from 'roughjs';
import type { BoardObject, Tone } from './types';

export const TONE: Record<Tone, string> = {
  ink: 'var(--ink)', primary: 'var(--primary)', red: 'var(--red)', amber: 'var(--amber)', blue: 'var(--blue)', brown: 'var(--brown)', muted: 'var(--muted)',
};
export const TONE_FILL: Partial<Record<Tone, string>> = {
  amber: 'var(--amber-fill)', primary: 'var(--primary-tint)', red: 'var(--red-tint)', brown: 'var(--brown-fill)', blue: 'color-mix(in srgb, var(--blue) 10%, var(--surface))',
};

export interface RPath { d: string; stroke: string; width: number; fill?: string; kind: 'stroke' | 'fill' }

const gen = rough.generator();
const cache = new Map<string, RPath[]>();

function toPaths(drawable: ReturnType<typeof gen.rectangle>): RPath[] {
  return gen.toPaths(drawable).map((p) => ({
    d: p.d,
    stroke: p.stroke === 'none' ? 'none' : p.stroke,
    width: p.strokeWidth,
    fill: p.fill && p.fill !== 'none' ? p.fill : undefined,
    kind: p.fill && p.fill !== 'none' && (p.stroke === 'none' || !p.stroke) ? 'fill' : 'stroke',
  }));
}

/** Rough paths for an object's outline. Text, tables and quizzes add their own content on top. */
export function roughPaths(o: BoardObject): RPath[] {
  const key = `${o.id}|${o.kind}|${Math.round(o.x)}|${Math.round(o.y)}|${Math.round(o.w)}|${Math.round(o.h)}|${o.tone}|${o.fill}|${o.points?.length ?? 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const tone = o.tone ?? 'ink';
  const stroke = TONE[tone];
  const base = { seed: o.seed, stroke, strokeWidth: 2, roughness: 1.1, bowing: 1.2, preserveVertices: false };
  let out: RPath[] = [];
  switch (o.kind) {
    case 'note': case 'tag':
      out = toPaths(gen.rectangle(o.x, o.y, o.w, o.h, { ...base, roughness: 0.9, fill: TONE_FILL[tone] ?? 'var(--amber-fill)', fillStyle: 'solid', strokeWidth: 1.8 }));
      break;
    case 'box':
      out = toPaths(gen.rectangle(o.x, o.y, o.w, o.h, { ...base, fill: o.fill ? TONE_FILL[tone] : undefined, fillStyle: 'solid' }));
      break;
    case 'ellipse':
      out = toPaths(gen.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w, o.h, { ...base, fill: o.fill ? TONE_FILL[tone] : undefined, fillStyle: o.fill ? 'hachure' : undefined, hachureGap: 7, fillWeight: 1.2 }));
      break;
    case 'circle':
      out = toPaths(gen.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w + 8, o.h + 8, { ...base, strokeWidth: 2.6, roughness: 1.4, bowing: 2 }));
      break;
    case 'underline':
      out = toPaths(gen.linearPath([[o.x, o.y + 4], [o.x + o.w * 0.5, o.y + 7], [o.x + o.w, o.y + 3]], { ...base, strokeWidth: 3, roughness: 1.6 }));
      break;
    case 'arrow': {
      const [[x1, y1], [x2, y2]] = o.points ?? [[o.x, o.y], [o.x + o.w, o.y + o.h]];
      const ang = Math.atan2(y2 - y1, x2 - x1), L = 16, spread = 0.45;
      out = [
        ...toPaths(gen.line(x1, y1, x2, y2, { ...base, strokeWidth: 2.4, roughness: 1.2, bowing: 2.5 })),
        ...toPaths(gen.linearPath([[x2 - L * Math.cos(ang - spread), y2 - L * Math.sin(ang - spread)], [x2, y2], [x2 - L * Math.cos(ang + spread), y2 - L * Math.sin(ang + spread)]], { ...base, strokeWidth: 2.4, roughness: 0.8 })),
      ];
      break;
    }
    case 'check':
      out = toPaths(gen.linearPath([[o.x + 4, o.y + o.h * 0.55], [o.x + o.w * 0.4, o.y + o.h - 4], [o.x + o.w - 2, o.y + 4]], { ...base, strokeWidth: 4, roughness: 0.9 }));
      break;
    case 'cross':
      out = [...toPaths(gen.line(o.x + 4, o.y + 4, o.x + o.w - 4, o.y + o.h - 4, { ...base, strokeWidth: 3.6 })), ...toPaths(gen.line(o.x + o.w - 4, o.y + 4, o.x + 4, o.y + o.h - 4, { ...base, strokeWidth: 3.6 }))];
      break;
    case 'badge':
      out = toPaths(gen.circle(o.x + o.w / 2, o.y + o.h / 2, o.w, { ...base, fill: TONE[tone], fillStyle: 'solid', roughness: 0.6 }));
      break;
    case 'quiz': case 'table':
      out = toPaths(gen.rectangle(o.x, o.y, o.w, o.h, { ...base, roughness: 0.7, strokeWidth: 1.8, fill: 'var(--surface)', fillStyle: 'solid' }));
      break;
    default:
      out = [];
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}
