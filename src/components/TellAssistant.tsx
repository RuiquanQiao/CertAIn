import clsx from 'clsx';
import { openAssistant } from '@/lib/openAssistant';
import { useT } from '@/lib/i18n';
import { Avatar, useAssistantName } from './chat/Avatar';
import { button } from './desk/parts';

/**
 * On a page with nothing on it yet: where what it shows comes from (docs/users.md
 * §3). The page itself says, above this, how to fill it by hand.
 */
export function TellAssistant({ className }: { className?: string }) {
  const t = useT();
  const name = useAssistantName();
  return (
    <div data-tell-assistant className={clsx('flex w-full max-w-md flex-col items-center gap-3 text-center', className)}>
      <Avatar size="3.5rem" />
      <p className="text-body leading-relaxed">{t('tell.body', { name })}</p>
      <button type="button" className={button} onClick={() => openAssistant()}>{t('tell.go', { name })}</button>
    </div>
  );
}
