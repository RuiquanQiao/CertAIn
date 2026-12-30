import { translate } from '@/lib/i18n';
import type { AppPrefs } from '@/types/prefs';

/** What the assistant is called: the user's name for it, or its own. */
export const assistantName = (p: Pick<AppPrefs, 'assistant' | 'language'>): string => p.assistant.name || translate('assistant.name', p.language);
