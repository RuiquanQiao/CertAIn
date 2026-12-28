/** Opens Settings at the AI section, from anywhere. */
const EVENT = 'certain:ai-settings';
let wanted = false;
export function openAiSettings(): void {
  wanted = true;
  window.dispatchEvent(new Event(EVENT));
}
/** Whether Settings was opened for the AI section; asked once per opening. */
export function aiSettingsWanted(): boolean {
  const w = wanted;
  setTimeout(() => (wanted = false));
  return w;
}
export function onOpenAiSettings(open: () => void): () => void {
  window.addEventListener(EVENT, open);
  return () => window.removeEventListener(EVENT, open);
}
