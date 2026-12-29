export interface NoteEditor {
  /** The note as Markdown, now. */
  read(): string;
  focus(): void;
  destroy(): Promise<void>;
}
export function openNote(opts: {
  root: HTMLElement;
  markdown: string;
  placeholder: string;
  language: 'zh' | 'en';
  /** Shortly after the last change. */
  onChange: () => void;
}): Promise<NoteEditor>;
