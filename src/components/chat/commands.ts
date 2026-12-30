import {
  CalendarCheck, Compass, Eye, FilePen, Globe2, MessagesSquare, Moon, Scale, SearchCheck, Sprout, Stethoscope, Sun, SunMedium, Sunrise, type LucideIcon,
} from 'lucide-react';

/** The ready-made requests: `ask` is sent as it is, `fill` starts a message
 *  for the user to finish, `global` switches the next message to a
 *  re-estimate of everything. */
export interface ChatCommand {
  id: string;
  icon: LucideIcon;
  label: string;
  /** What it does, shown beside it. */
  hint: string;
  /** What the assistant is there for beyond the daily round. */
  talk?: boolean;
  ask?: string;
  fill?: string;
  global?: boolean;
}
const make = (id: string, icon: LucideIcon, label: string, more: Partial<ChatCommand>): ChatCommand => ({
  id, icon, label, hint: `chat.cmd.${id}`, ...more,
});
const talk = (id: string, icon: LucideIcon, how: 'ask' | 'fill'): ChatCommand => make(id, icon, `chat.talk.${id}`, { talk: true, [how]: `chat.say.${id}` });
export const CHAT_COMMANDS: ChatCommand[] = [
  talk('pour', MessagesSquare, 'fill'),
  talk('weigh', Scale, 'fill'),
  talk('find', SearchCheck, 'fill'),
  talk('draft', FilePen, 'fill'),
  talk('gap', Compass, 'ask'),
  talk('watch', Eye, 'fill'),
  make('morning', Sunrise, 'agent.chips.morning', { ask: 'agent.ask.morning' }),
  make('evening', CalendarCheck, 'agent.chips.evening', { ask: 'agent.ask.evening' }),
  make('habit', Sprout, 'agent.chips.habit', { ask: 'agent.ask.habit' }),
  make('audit', Stethoscope, 'agent.chips.audit', { ask: 'agent.ask.audit' }),
  make('global', Globe2, 'agent.reflect.globalChip', { global: true }),
  make('reviewMorning', Sun, 'chat.cmd.reviewMorning.name', { fill: 'agent.reflect.morning' }),
  make('reviewAfternoon', SunMedium, 'chat.cmd.reviewAfternoon.name', { fill: 'agent.reflect.afternoon' }),
  make('reviewEvening', Moon, 'chat.cmd.reviewEvening.name', { fill: 'agent.reflect.evening' }),
];
/** In a conversation nothing has been said in yet. */
export const INVITED = CHAT_COMMANDS.slice(0, 8);

const TALK = CHAT_COMMANDS.filter((c) => c.talk);
/** Three to have in sight above the box: what this time of day calls for, then
 *  others by turns, so that each comes round within a few days. The same all
 *  day: something to rely on, not a carousel. */
export function offered(now: number): ChatCommand[] {
  const d = new Date(now);
  const hour = d.getHours();
  const day = Math.floor((now - d.getTimezoneOffset() * 60_000) / 86_400_000);
  const first = CHAT_COMMANDS.find((c) => c.id === (hour >= 5 && hour < 12 ? 'morning' : hour >= 18 || hour < 5 ? 'evening' : 'pour'))!;
  const rest = TALK.filter((c) => c !== first);
  const at = (day * 2) % rest.length;
  return [first, rest[at]!, rest[(at + 1) % rest.length]!];
}
