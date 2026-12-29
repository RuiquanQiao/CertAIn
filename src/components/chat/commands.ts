import { CalendarCheck, Globe2, Sprout, Moon, Stethoscope, Sun, SunMedium, Sunrise, type LucideIcon } from 'lucide-react';

/** The ready-made requests: `ask` is sent as it is, `fill` starts a message
 *  for the user to finish, `global` switches the next message to a
 *  re-estimate of everything. */
export interface ChatCommand {
  id: string;
  icon: LucideIcon;
  label: string;
  /** What it does, shown beside it. */
  hint: string;
  ask?: string;
  fill?: string;
  global?: boolean;
}
const make = (id: string, icon: LucideIcon, label: string, more: Partial<ChatCommand>): ChatCommand => ({
  id, icon, label, hint: `chat.cmd.${id}`, ...more,
});
export const CHAT_COMMANDS: ChatCommand[] = [
  make('morning', Sunrise, 'agent.chips.morning', { ask: 'agent.ask.morning' }),
  make('evening', CalendarCheck, 'agent.chips.evening', { ask: 'agent.ask.evening' }),
  make('habit', Sprout, 'agent.chips.habit', { ask: 'agent.ask.habit' }),
  make('audit', Stethoscope, 'agent.chips.audit', { ask: 'agent.ask.audit' }),
  make('global', Globe2, 'agent.reflect.globalChip', { global: true }),
  make('reviewMorning', Sun, 'chat.cmd.reviewMorning.name', { fill: 'agent.reflect.morning' }),
  make('reviewAfternoon', SunMedium, 'chat.cmd.reviewAfternoon.name', { fill: 'agent.reflect.afternoon' }),
  make('reviewEvening', Moon, 'chat.cmd.reviewEvening.name', { fill: 'agent.reflect.evening' }),
];
