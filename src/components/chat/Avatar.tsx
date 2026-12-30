import { useAppPrefs } from '@/hooks/useAppPrefs';
import { assistantName } from '@/lib/assistant';
import type { AssistantLook, Face } from '@/types/prefs';

/**
 * The assistant's face. Drawn flat, in the app's own amber and a few colours
 * that hold on light and dark alike, with the features left small: at 28 pixels
 * hair and collar are what tell one from another.
 */
const SKIN = '#f2c9a5';
const SHADE = '#e2ad84';
const INK = '#3a2a24';

interface Drawn {
  back: string;
  hair: string;
  coat: string;
  shirt: string;
  /** Behind the head, and in front of it. */
  behind: React.ReactNode;
  front: React.ReactNode;
}
const FACE: Record<Face, Drawn> = {
  bun: {
    back: '#f3dfb8', hair: '#3b2a26', coat: '#b07924', shirt: '#fffaf0',
    behind: <><circle cx="32" cy="9.5" r="6.5" /><path d="M17 30c-1-13 6-19 15-19s16 6 15 19c-.3 4-1.5 7-3 9H20c-1.5-2-2.7-5-3-9Z" /></>,
    front: <path d="M19.5 29c0-10 5-15.5 12.5-15.5S44.5 19 44.5 29c-1.5-4.5-4-7.5-7-9-4.5 3.5-10.5 5.5-15.5 5.5-1.2 1-2 2-2.5 3.5Z" />,
  },
  bob: {
    back: '#d5e3e1', hair: '#6b3f2a', coat: '#2f6f73', shirt: '#f7fbfa',
    behind: <path d="M15.5 41c-2-19 4-29.5 16.5-29.5S50.5 22 48.5 41c-.3 2.5-2.5 3.5-5 3.5h-23c-2.5 0-4.7-1-5-3.5Z" />,
    front: <path d="M19.5 30C18.8 18.5 24 14 32 14s13.2 4.5 12.5 16c-.8-3-1.8-5-3-6.5H22.5c-1.2 1.5-2.2 3.5-3 6.5Z" />,
  },
  short: {
    back: '#d9dff0', hair: '#26262e', coat: '#3f4f86', shirt: '#f8f9fd',
    behind: <path d="M18 29c-1.5-12 5-18 14-18s15.5 6 14 18l-2 4H20Z" />,
    front: <path d="M19 28.5C17.5 17 23.5 11.5 33 11.5c8 0 13.5 5 12.3 17-1-3.5-2.3-6-4.3-7.5-6 .8-11-.2-14.5-2.5-1.5 3.5-4.5 5-7.5 10Z" />,
  },
  glasses: {
    back: '#ecd9d2', hair: '#8a8580', coat: '#7a3f3a', shirt: '#fff8f5',
    behind: <path d="M18 30c-1.5-12 4.5-18.5 14-18.5S47.5 18 46 30l-2 4H20Z" />,
    front: <><path d="M19 29.5C18 17.5 23.5 12 32 12s14 5.5 13 17.5c-1-4-2.5-7-5-8.5-4 1.5-9.5 1.5-14 0-3.5 1.5-6 4.5-7 8.5Z" /><g fill="none" stroke={INK} strokeWidth="1.5"><circle cx="26.3" cy="31.5" r="4" /><circle cx="37.7" cy="31.5" r="4" /><path d="M30.3 31c1-.8 2.4-.8 3.4 0" /></g></>,
  },
};

/** Listening: brows up, a wider smile. Thinking: eyes aside, the mouth at rest. */
export type Mood = 'calm' | 'listening' | 'thinking';
export function DrawnFace({ face, mood = 'calm' }: { face: Face; mood?: Mood }) {
  const f = FACE[face];
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="block h-full w-full">
      <rect width="64" height="64" fill={f.back} />
      <g fill={f.hair}>{f.behind}</g>
      <path d="M27 40h10v9.5a5 5 0 0 1-10 0Z" fill={SHADE} />
      <path d="M9 64c.8-10 7.5-15.5 18-17l5 6 5-6c10.5 1.5 17.2 7 18 17Z" fill={f.coat} />
      <path d="M27 46.5 32 53l5-6.5 2.8 1.5L32 59.5 24.2 48Z" fill={f.shirt} />
      <path d="M20 29c0-8.5 4.8-13 12-13s12 4.5 12 13c0 8.3-5 15-12 15s-12-6.7-12-15Z" fill={SKIN} />
      <g fill={f.hair}>{f.front}</g>
      <g fill={INK}>{[26.5, 37.5].map((x) => <ellipse key={x} cx={mood === 'thinking' ? x + 1.3 : x} cy={mood === 'thinking' ? 30.4 : 31.5} rx="1.4" ry={mood === 'listening' ? 2.1 : 1.8} />)}</g>
      <path d={mood === 'listening' ? 'M27.6 37.2c2.3 2.9 6.5 2.9 8.8 0' : mood === 'thinking' ? 'M30 38.8c1.3.4 2.9.4 4.2-.2' : 'M28.5 37.8c1.9 1.9 5.1 1.9 7 0'} fill="none" stroke={INK} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function FaceOf({ look, size, mood }: { look: AssistantLook; size: string; mood?: Mood }) {
  return (
    <span data-avatar className="block shrink-0 overflow-hidden rounded-full" style={{ width: size, height: size }}>
      {look.face.startsWith('data:') ? <img src={look.face} alt="" className="h-full w-full object-cover" /> : <DrawnFace face={look.face as Face} mood={mood} />}
    </span>
  );
}

/** The assistant as the user has set it. */
export function Avatar({ size }: { size: string }) {
  const { prefs } = useAppPrefs();
  return <FaceOf look={prefs.assistant} size={size} />;
}
export const useAssistantName = () => assistantName(useAppPrefs().prefs);
