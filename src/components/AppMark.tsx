/** The app's symbol at small sizes (design/logo/certain-symbol-small.svg). */
export function AppMark() {
  return (
    <svg viewBox="0 0 256 256" width="16" height="16" fill="currentColor" aria-hidden className="pointer-events-none mx-1.5 shrink-0 text-[#b07924]">
      <rect x="104" y="24" width="128" height="64" rx="16" />
      <rect x="24" y="104" width="64" height="48" rx="12" />
      <rect x="104" y="168" width="128" height="64" rx="16" />
      <path d="M104 44 V68 H92 C74 68 68 76 68 92 V104 H44 V92 C44 60 60 44 92 44 Z" />
      <path d="M104 212 V188 H92 C74 188 68 180 68 164 V152 H44 V164 C44 196 60 212 92 212 Z" />
    </svg>
  );
}
