/** Opens the assistant's page, on the conversation, from anywhere. */
const EVENT = 'certain:assistant';
export const openAssistant = (): void => void window.dispatchEvent(new Event(EVENT));
export function onOpenAssistant(open: () => void): () => void {
  window.addEventListener(EVENT, open);
  return () => window.removeEventListener(EVENT, open);
}
