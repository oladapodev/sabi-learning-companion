/** Plain-English text for credits. Pure, so it is unit tested. 1 credit = 1 new class. */
import type { Credits } from '../lib/account';

export const classesWord = (n: number) => (n === 1 ? 'class' : 'classes');

/** 0..1 share of today's allowance that is left. */
export const fillOf = (c: Pick<Credits, 'balance' | 'dailyAllowance'>) => (c.dailyAllowance > 0 ? Math.max(0, Math.min(1, c.balance / c.dailyAllowance)) : 0);

/** 'full' | 'ok' | 'low' | 'empty': picks the colour and Sabi's face. */
export function levelOf(c: Pick<Credits, 'balance' | 'dailyAllowance'>): 'full' | 'ok' | 'low' | 'empty' {
  if (c.balance <= 0) return 'empty';
  if (c.balance >= c.dailyAllowance) return 'full';
  return fillOf(c) <= 0.4 ? 'low' : 'ok';
}

/** "4 classes left today" */
export const leftText = (c: Pick<Credits, 'balance'>) => (c.balance <= 0 ? 'No classes left today' : `${c.balance} ${classesWord(c.balance)} left today`);

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When the allowance comes back, in the learner's own time: "today at 01:00", "tomorrow at 01:00", "on 5 Dec at 01:00". */
export function resetText(resetsAt: number, now = Date.now(), locale?: string): string {
  const at = new Date(resetsAt), today = new Date(now);
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (sameDay(at, today)) return `today at ${time}`;
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  if (sameDay(at, tomorrow)) return `tomorrow at ${time}`;
  return `on ${at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} at ${time}`;
}

/** "in 3 hours", "in 25 minutes", "in less than a minute" */
export function untilText(resetsAt: number, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((resetsAt - now) / 60000));
  if (mins < 1) return 'in less than a minute';
  if (mins < 60) return `in ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  const h = Math.round(mins / 60);
  return `in about ${h} ${h === 1 ? 'hour' : 'hours'}`;
}
