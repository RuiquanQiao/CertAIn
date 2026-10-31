import { type ComponentPropsWithoutRef } from 'react';
import { openExternal } from '@/lib/openExternal';

/**
 * ReactMarkdown `a` renderer that opens links in the system browser. A plain
 * `<a target="_blank">` does nothing inside the Tauri webview, so intercept the
 * click and route through `openExternal` (which falls back to window.open in a
 * plain browser). Pass as `components={{ a: MarkdownLink }}` to any
 * ReactMarkdown that may contain links.
 */
export function MarkdownLink({ href, children, ...props }: ComponentPropsWithoutRef<'a'>) {
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="cursor-pointer text-[var(--color-accent)] underline underline-offset-2"
      onClick={(e) => {
        if (!href) return;
        e.preventDefault();
        e.stopPropagation();
        void openExternal(href);
      }}
    >
      {children}
    </a>
  );
}
