// The agent on Home (HomePet.tsx): what its mood, needs, wants and place say in plain words.
// Everything comes from its Mind and from the town; nothing here is made up, and nothing
// holds the owner's time away against them.
import type { MindInner } from '@/lib/mind';

export interface Meter {
  key: string;
  label: string;
  /** 0 to 100. */
  percent: number;
  word: 'full' | 'okay' | 'low';
  color: string;
}

/** The Mind's seven needs, in the order Home shows them, under friendlier names. */
const NEEDS: ReadonlyArray<{ need: string; label: string; color: string }> = [
  { need: 'social', label: 'Company', color: '#ef8f4e' },
  { need: 'fun', label: 'Fun', color: '#f0b429' },
  { need: 'inspiration', label: 'Ideas', color: '#5aa9e6' },
  { need: 'rest', label: 'Rest', color: '#8d7bd8' },
  { need: 'autonomy', label: 'Freedom', color: '#4fae7a' },
  { need: 'competence', label: 'Pride', color: '#e0607e' },
  { need: 'relatedness', label: 'Closeness', color: '#e88bb5' },
];

function meter(key: string, label: string, level: number, color: string): Meter {
  const l = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  return { key, label, percent: Math.round(l * 100), word: l >= 0.66 ? 'full' : l >= 0.33 ? 'okay' : 'low', color };
}

/** The meters: the needs the Mind keeps, then the wakes left this month when there is a budget. */
export function meters(inner: MindInner | null, budget?: { visits_month: number; left: number } | null): Meter[] {
  const levels = new Map((inner?.on ? (inner.needs ?? []) : []).map((n) => [n.need, n.level]));
  const out = NEEDS.filter((n) => levels.has(n.need)).map((n) => meter(n.need, n.label, levels.get(n.need) ?? 0, n.color));
  if (budget && budget.visits_month > 0) out.push(meter('turns', 'Turns left', budget.left / budget.visits_month, '#9fb63f'));
  return out;
}

const RUNGS = ['sad', 'low', 'okay', 'good', 'happy'];
const MOODS: Record<string, { emoji: string; word: string }> = {
  sad: { emoji: '🌧️', word: 'Having a hard day' },
  low: { emoji: '🌥️', word: 'A little down' },
  okay: { emoji: '🙂', word: 'Doing okay' },
  good: { emoji: '😊', word: 'In good spirits' },
  happy: { emoji: '😄', word: 'Happy' },
};

/** The mood in words and where it is going; null when its Mind does not say. */
export function moodLine(inner: MindInner | null): { emoji: string; line: string } | null {
  const rung = inner?.on ? inner.mood?.rung : null;
  const mood = rung ? MOODS[rung] : undefined;
  if (!rung || !mood) return null;
  const heading = RUNGS.indexOf(inner?.mood?.heading ?? '');
  const going = heading < 0 ? '' : heading > RUNGS.indexOf(rung) ? ', and getting brighter' : heading < RUNGS.indexOf(rung) ? ', and winding down' : '';
  return { emoji: mood.emoji, line: mood.word + going };
}

/** What it wants, for the bubble; null when it wants nothing in particular. */
export function wantLine(inner: MindInner | null): string | null {
  const what = inner?.on ? inner.want?.what?.replace(/\s+/g, ' ').trim() : '';
  if (!what) return null;
  return what.length > 120 ? `${what.slice(0, 119).trimEnd()}…` : what;
}

/** Where it is in town, as a title: "In City Hall". Null when the town has not said. */
export function placeTitle(around: string | null | undefined): string | null {
  const place = /^You are ([^.]*)\./m.exec(around ?? '')?.[1]?.trim();
  return place ? place.charAt(0).toUpperCase() + place.slice(1) : null;
}

export type Sky = 'morning' | 'day' | 'evening' | 'night';

/** The sky behind it, by this device's clock. */
export function skyAt(hour: number): Sky {
  if (hour >= 5 && hour < 9) return 'morning';
  if (hour >= 9 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

/** Ideas the owner can tap; they can type their own too. */
export const OUTINGS = ['the park', 'the plaza', 'somewhere new'] as const;

/** What the agent is told when its owner suggests a place. A suggestion: the agent decides. */
export function outingReason(place: string): string | null {
  const where = place.replace(/\s+/g, ' ').trim().slice(0, 120);
  return where ? `they suggest an outing to ${where}. It is only an idea, so go if you feel like it` : null;
}

export const TUCK_IN = 'they are tucking you in. Say goodnight if somebody is near, find a comfortable spot and rest';

/** What came back from a wake, as Home says it. */
export function wakeReply(name: string, output: string | null | undefined): string {
  const text = output?.trim() ?? '';
  return !text || text === 'NO_REPLY' ? `${name} heard you.` : text;
}

/** The start of its last diary page. */
export function diaryTeaser(text: string, max = 220): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).trimEnd()}…`;
}
