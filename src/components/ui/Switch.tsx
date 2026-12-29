import { tip } from './tip';

/** On or off. The one control for it: never two buttons saying "On" and "Off"
 *  (docs/ui-chrome.md U18). The label beside it says what is switched. */
export function Switch({ on, onChange, label, tipText }: { on: boolean; onChange: (on: boolean) => void; label: string; tipText?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      {...tip(tipText)}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="-mx-1 flex h-7 shrink-0 items-center rounded-md px-1"
    >
      <span className="look-switch" />
    </button>
  );
}
