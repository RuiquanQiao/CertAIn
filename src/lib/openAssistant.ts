import type { Section } from '@/components/desk/AssistantPage';

/** Opens the assistant's page from anywhere, on the conversation or another part of it. */
const EVENT = 'certain:assistant';
export const openAssistant = (section?: Section): void => void window.dispatchEvent(new CustomEvent(EVENT, { detail: section }));
export function onOpenAssistant(open: (section?: Section) => void): () => void {
  const on = (e: Event) => open((e as CustomEvent<Section | undefined>).detail ?? undefined);
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}
