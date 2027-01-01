/** Opens Settings on one of its pages, from anywhere. */
export type SettingsPage = 'features' | 'looks' | 'assistant' | 'rules' | 'ai' | 'time' | 'data';

const EVENT = 'certain:settings';
export const openSettings = (page: SettingsPage): void => {
  window.dispatchEvent(new CustomEvent<SettingsPage>(EVENT, { detail: page }));
};
export function onOpenSettings(open: (page: SettingsPage) => void): () => void {
  const handler = (e: Event) => open((e as CustomEvent<SettingsPage>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
