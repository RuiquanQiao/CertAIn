import { memo, useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { Check, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { MarkdownLink } from '@/components/MarkdownLink';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { normaliseDisplayMath } from '@/lib/markdownMath';
import { ICON } from '@/lib/iconSize';

/** Copy, and say so on the button for a moment. */
export function CopyButton({ text, className, size = 14 }: { text: string | (() => string); className?: string; size?: number }) {
  const t = useT();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      className={className}
      {...tip(t(done ? 'chat.copied' : 'chat.copy'))}
      onClick={() => void navigator.clipboard.writeText(typeof text === 'string' ? text : text()).then(() => setDone(true))}
    >
      {done ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}

function CodeBlock({ children, node: _node, ...rest }: ComponentPropsWithoutRef<'pre'> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement | null>(null);
  const cls = (children as { props?: { className?: string } } | undefined)?.props?.className ?? '';
  const lang = /language-([\w+#-]+)/.exec(cls)?.[1];
  return (
    <div className="chat-code">
      <div className="chat-code-bar">
        <span>{lang ?? ''}</span>
        <CopyButton text={() => ref.current?.textContent?.replace(/\n$/, '') ?? ''} className="chat-code-copy" size={ICON.md} />
      </div>
      <pre ref={ref} {...rest}>{children}</pre>
    </div>
  );
}
const Table = ({ node: _node, ...rest }: ComponentPropsWithoutRef<'table'> & { node?: unknown }) => (
  <div className="chat-table"><table {...rest} /></div>
);
const PLUGINS = { remark: [remarkGfm, remarkMath], rehype: [rehypeKatex] };
const PARTS = { a: MarkdownLink, pre: CodeBlock, table: Table };

/** An answer. Parsing Markdown and formulas is the dearest thing on the page,
 *  so a text that has not changed is never parsed again. */
export const ChatMarkdown = memo(function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className="markdown-body chat-prose">
      <ReactMarkdown remarkPlugins={PLUGINS.remark} rehypePlugins={PLUGINS.rehype} components={PARTS}>
        {normaliseDisplayMath(content)}
      </ReactMarkdown>
    </div>
  );
});
