// Example lessons for the landing page, one per field of study, in the flat-ink style:
// three flat tinted panels with a tone outline and a solid number badge, one lazy-drawn picture,
// three notes. Every board is one SVG in a 520 x 300 space. The strip on the left (x < 56) is
// where the pointer Sabi stands, so it never covers the board.
import { memo, type ReactNode } from 'react';
import type { FieldId } from '../../shared/fields.mjs';

export const W = 520, H = 300;
export const PANEL = { x: 60, w: 272, h: 84, ys: [12, 108, 204] };
/** Where the tip of Sabi's stick lands for step i: the panel's badge. */
export const badgeAt = (i: number): [number, number] => [PANEL.x, PANEL.ys[i] + 42];

export interface Part { title: string; value: string; note: string; say: string }
export interface Lesson { id: FieldId; ask: string; chapter: string; parts: [Part, Part, Part]; Pic: () => ReactNode }

/* ---------- lazy-drawn pictures. Local space 160 x 276. Few shapes, one line, flat fills. ---------- */
const Shirt = () => (<>
  <path className="ink f-field" d="M36 96 L58 82 Q72 92 86 82 L108 96 L118 124 L102 130 L100 204 H44 L42 130 L26 124 Z" />
  <path className="ink" d="M60 84 Q72 100 84 84" />
  <path className="ink" d="M112 112 Q120 114 122 126" />
  <g transform="rotate(12 124 152)"><rect className="ink f-paper" x="104" y="126" width="42" height="52" rx="8" /><circle className="ink" cx="125" cy="138" r="3.5" /><text className="pic-t" x="125" y="167">%</text></g>
</>);
const Plant = () => (<>
  <circle className="ink f-yellow" cx="42" cy="56" r="22" />
  <path className="ink" d="M84 212 Q78 166 86 112" />
  <path className="ink f-green" d="M83 168 Q48 160 40 130 Q76 126 83 168 Z" />
  <path className="ink f-green" d="M85 138 Q110 112 132 120 Q122 150 85 138 Z" />
  <path className="ink f-orange" d="M52 208 H118 L108 254 H62 Z" />
  <path className="ink f-blue" d="M134 192 Q146 208 134 214 Q122 208 134 192 Z" />
</>);
const Book = () => (<>
  <circle className="ink f-yellow" cx="114" cy="62" r="24" />
  <text className="pic-t" x="114" y="70">₦</text>
  <path className="ink f-paper" d="M18 116 Q50 102 80 118 Q110 102 142 116 V210 Q110 196 80 212 Q50 196 18 210 Z" />
  <path className="ink" d="M80 118 V212" />
  <path className="ink" d="M34 138 H64 M34 158 H60 M96 138 H126 M96 158 H120" />
</>);
const Envelope = () => (<>
  <path className="ink" d="M8 120 H24 M4 142 H20 M10 164 H24" />
  <rect className="ink f-paper" x="32" y="104" width="104" height="74" rx="10" />
  <path className="ink" d="M34 110 L84 148 L134 110" />
  <circle className="ink f-field" cx="134" cy="104" r="13" />
</>);
const Runner = () => (<>
  <circle className="ink f-skin" cx="94" cy="76" r="15" />
  <path className="ink f-field" d="M78 98 Q92 94 100 104 L92 150 Q80 152 72 146 Z" />
  <path className="ink" d="M92 108 L116 98 M78 110 L56 124" />
  <path className="ink" d="M84 150 L62 192 M86 150 L110 176 L118 204" />
  <path className="ink" d="M18 222 Q80 214 146 222" />
  <path className="ink" d="M24 108 H40 M18 130 H36" />
</>);
const Heart = () => (<>
  <rect className="ink f-blue" x="52" y="56" width="18" height="44" rx="9" />
  <rect className="ink f-red" x="90" y="48" width="18" height="52" rx="9" />
  <path className="ink f-red" d="M80 214 C40 184 22 152 26 120 C30 92 64 86 80 112 C96 86 130 92 134 120 C138 152 120 184 80 214 Z" />
  <path className="ink" d="M8 250 H52 L62 232 L74 266 L84 250 H152" />
</>);
const Flag = () => (<>
  <path className="ink f-green" d="M10 266 Q80 222 150 266 Z" />
  <path className="f-flag" d="M42 56 Q60 50 78 50 V118 Q60 120 42 124 Z" />
  <path className="f-flag" d="M106 52 Q122 54 138 60 V126 Q122 120 106 116 Z" />
  <path className="ink" d="M42 56 Q86 42 138 60 V126 Q92 110 42 124 Z" />
  <path className="ink" d="M42 250 V40" />
</>);
const Jar = () => (<>
  <ellipse className="ink f-yellow" cx="80" cy="44" rx="15" ry="7" />
  <rect className="ink f-orange" x="46" y="76" width="68" height="20" rx="7" />
  <path className="ink f-paper" d="M44 96 V226 Q44 246 64 246 H96 Q116 246 116 226 V96 Z" />
  <ellipse className="ink f-yellow" cx="80" cy="226" rx="22" ry="9" />
  <ellipse className="ink f-yellow" cx="80" cy="208" rx="22" ry="9" />
  <ellipse className="ink f-yellow" cx="80" cy="190" rx="22" ry="9" />
</>);

const p = (title: string, value: string, note: string, say: string): Part => ({ title, value, note, say });
export const LESSONS: Record<FieldId, Lesson> = {
  maths: { id: 'maths', ask: 'What is 30% of ₦5,000?', chapter: 'Percentages', Pic: Shirt, parts: [
    p('Percent means out of 100', '30% = 0.3', '30% is 30 out of 100. That is 0.3.', 'Percent means out of 100. So 30 percent is 30 divided by 100, which is 0.3.'),
    p('Multiply the price by 0.3', '₦1,500 off', '₦5,000 × 0.3 = ₦1,500 off.', 'Multiply the price by 0.3. ₦5,000 times 0.3 is ₦1,500. That is the discount.'),
    p('Take it off the price', 'You pay ₦3,500', '₦5,000 − ₦1,500 = ₦3,500.', 'Take the discount off the price. You pay ₦3,500.'),
  ] },
  science: { id: 'science', ask: 'What is photosynthesis?', chapter: 'How a plant makes food', Pic: Plant, parts: [
    p('Goes in', 'Light + water', 'Leaves catch sunlight. Roots bring water.', 'Leaves catch sunlight, and the roots bring up water from the soil.'),
    p('Taken from the air', 'Carbon dioxide', 'Leaves take in carbon dioxide from the air.', 'Tiny holes in the leaf take in carbon dioxide from the air.'),
    p('Comes out', 'Sugar + oxygen', 'The leaf makes sugar for food and gives out oxygen.', 'With light, the leaf turns them into sugar, its food. Oxygen goes out into the air.'),
  ] },
  business: { id: 'business', ask: 'How do I keep a sales book?', chapter: 'Money in, money out', Pic: Book, parts: [
    p('Add up every sale', '₦15,100', 'Write each sale the same day. Money in: ₦15,100.', 'Write every sale the day you make it, then add them up. Money in is ₦15,100.'),
    p('Add up what you spent', '₦10,800', 'Stock, transport, stall fee. Money out: ₦10,800.', 'Now add up what you spent on stock, transport and your stall. ₦10,800.'),
    p('Profit is in minus out', '₦4,300', 'Profit = ₦15,100 − ₦10,800 = ₦4,300.', 'Profit is money in minus money out. That is ₦4,300.'),
  ] },
  computer: { id: 'computer', ask: 'How does an email travel?', chapter: 'From you to them', Pic: Envelope, parts: [
    p('You press Send', 'Your outbox', 'You write it and press Send. It goes to your outbox.', 'You write the email and press Send. It goes to your outbox.'),
    p('Mail servers pass it on', 'Over the internet', 'Your mail server sends it over the internet.', 'Your mail server sends it over the internet to their mail server.'),
    p('It arrives', 'Their inbox', 'It lands in their inbox, usually in seconds.', 'Then it lands in their inbox. Most emails arrive in a few seconds.'),
  ] },
  language: { id: 'language', ask: 'What is a verb?', chapter: 'Doing words', Pic: Runner, parts: [
    p('A doing word', 'Ada runs.', 'A verb tells you what someone does: runs.', 'In "Ada runs", the word "runs" tells you what Ada does. It is the verb.'),
    p('More verbs', 'eat, sing, write', 'Eat, sing and write are verbs too.', 'Eat, sing and write are verbs too. They are all things you do.'),
    p('Verbs change with time', 'ran, will run', 'Yesterday she ran. Tomorrow she will run.', 'A verb changes to show time. Yesterday she ran. Tomorrow she will run.'),
  ] },
  health: { id: 'health', ask: 'How does the heart work?', chapter: 'One trip around the body', Pic: Heart, parts: [
    p('The right side pumps', 'To the lungs', 'The right side pumps blood to the lungs.', 'Blood comes back from the body into the right side. The right side pumps it to the lungs.'),
    p('In the lungs', 'Blood gets oxygen', 'In the lungs, the blood picks up oxygen.', 'In the lungs, the blood picks up oxygen.'),
    p('The left side pumps', 'To the whole body', 'The left side pumps it to the whole body.', 'It comes back to the left side, which pumps it out to the whole body.'),
  ] },
  history: { id: 'history', ask: 'How did Nigeria become independent?', chapter: '1914 to 1963', Pic: Flag, parts: [
    p('1914', 'One country', '1914: the British joined the North and South.', 'In 1914 the British joined the North and the South into one country, Nigeria.'),
    p('1 October 1960', 'Independence', '1 October 1960: Nigeria became independent.', 'On 1 October 1960 Nigeria became independent, and the green and white flag went up.'),
    p('1963', 'A republic', '1963: a republic, with Nnamdi Azikiwe as President.', 'In 1963 Nigeria became a republic. Nnamdi Azikiwe became the first President.'),
  ] },
  life: { id: 'life', ask: 'How do I save money?', chapter: 'Pay yourself first', Pic: Jar, parts: [
    p('Money in each month', '₦40,000', 'Write what you get each month: ₦40,000.', 'First, write down the money you get each month. Here it is ₦40,000.'),
    p('Save 10% first', '₦4,000', 'Save 10% the day it comes in: ₦4,000.', 'Save 10 percent on the day the money comes in. That is ₦4,000.'),
    p('After 12 months', '₦48,000', '₦4,000 a month is ₦48,000 in a year.', 'Keep going. ₦4,000 a month becomes ₦48,000 after 12 months.'),
  ] },
};

/** The board for one lesson. Panels carry data-step so the player can switch them on. */
export const Board = memo(function Board({ lesson }: { lesson: Lesson }) {
  const { Pic } = lesson;
  return (
    <svg className="lv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Board: ${lesson.parts.map((x) => `${x.title}, ${x.value}`).join('. ')}.`}>
      {lesson.parts.map((part, i) => {
        const y = PANEL.ys[i];
        return (
          <g key={i} className="lv-panel" data-step={i + 1}>
            <rect className="lv-wash" x={PANEL.x} y={y} width={PANEL.w} height={PANEL.h} rx={14} />
            <rect className="lv-line" x={PANEL.x} y={y} width={PANEL.w} height={PANEL.h} rx={14} pathLength={1} />
            <text className="lv-t" x={PANEL.x + 28} y={y + 32}>{part.title}</text>
            <text className="lv-v" x={PANEL.x + 28} y={y + 66}>{part.value}</text>
            <g className="lv-badge" transform={`translate(${PANEL.x} ${y + 42})`}><circle r={15} /><text y={6}>{i + 1}</text></g>
          </g>
        );
      })}
      <g className="lv-pic">
        <rect className="lv-picbg" x={348} y={12} width={160} height={276} rx={14} />
        <g transform="translate(348 12)">{<Pic />}</g>
      </g>
    </svg>
  );
});
