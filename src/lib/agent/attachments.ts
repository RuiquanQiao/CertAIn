/**
 * File-attachment plumbing for the agent chat.
 *
 * The Agent view lets the user attach files via the paperclip, drag-and-drop,
 * or paste. We split a picked file into one of three lanes:
 *
 *  1. **Image** → goes through the existing vision channel as a data URL.
 *  2. **Text-readable** (Markdown, source code, JSON, CSV, …) → we read the
 *     bytes as UTF-8 and stuff the contents into the user message so the
 *     model can actually read it.
 *  3. **Other binary** (PDF, Word, executables, …) → we keep just the
 *     metadata and tell the model the contents weren't extracted. Adding real
 *     PDF/DOCX text extraction is a separate, heavier step.
 *
 * Storage note: text contents live inside the (localStorage-backed) chat
 * transcript. We cap each file at TEXT_CAP_BYTES so a single huge log file
 * can't blow out the quota in one shot.
 */

import type { ChatAttachment, ChatMessage } from '@/lib/ai/provider';

/** Hard upper bound on inlined text per file (1 MB). Larger files are still
 *  attached as metadata, but their bytes aren't loaded into the transcript. */
export const TEXT_CAP_BYTES = 1024 * 1024;

/** Per-image data-URL cap (~3 MB after base64 inflation). Mirrors what most
 *  vision APIs accept happily and keeps a single screenshot from filling the
 *  localStorage quota. */
export const IMAGE_CAP_BYTES = 3 * 1024 * 1024;

/** Safety cap on the *file size* of a PDF/DOCX we'll try to extract from. A
 *  500 MB PDF could otherwise pin the worker for minutes. The text the
 *  extractor returns is still subject to TEXT_CAP_BYTES. */
const EXTRACTABLE_FILE_CAP_BYTES = 50 * 1024 * 1024;

/** Outcome of trying to read one picked file. Always carries the human-facing
 *  result so the UI can show a chip / thumbnail / warning consistently. */
export type ReadResult =
  | { kind: 'image'; dataUrl: string; name: string; size: number }
  | { kind: 'attachment'; attachment: ChatAttachment }
  | { kind: 'too-large'; name: string; size: number; cap: number }
  | { kind: 'error'; name: string; message: string };

const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'text', 'log',
  'json', 'json5', 'jsonc', 'csv', 'tsv',
  'yml', 'yaml', 'toml', 'ini', 'env',
  'xml', 'html', 'htm', 'svg', 'css', 'scss', 'sass', 'less',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'scala', 'swift', 'dart',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'm', 'mm',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd',
  'sql', 'graphql', 'gql', 'proto', 'tex', 'rst',
  'vue', 'svelte', 'astro', 'php', 'pl', 'lua', 'r', 'jl',
  'gitignore', 'gitattributes', 'editorconfig', 'lock',
]);

const TEXT_MIMES = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-yaml',
  'application/yaml',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-tex',
  'application/sql',
  'application/csv',
  'application/x-csv',
  'application/x-www-form-urlencoded',
  'image/svg+xml', // SVG is text — keep as code, not vision
]);

/** Is this file something we can usefully send to the model as text?
 *  Heuristic: text/* MIME, a known text-y application/* MIME, or a known
 *  source/data extension when the MIME is empty (common with clipboard files
 *  and many editor-saved files that the OS doesn't recognise). */
export function isTextReadable(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('text/')) return true;
  if (TEXT_MIMES.has(mime)) return true;
  const ext = extensionOf(file.name);
  if (ext && TEXT_EXTENSIONS.has(ext)) return true;
  return false;
}

/** Read a picked or dropped file and bucket it into the right lane. The caller
 *  doesn't have to branch on MIME — it just routes by `kind`. */
export async function readPickedFile(file: File): Promise<ReadResult> {
  const name = file.name || 'untitled';
  try {
    if ((file.type || '').startsWith('image/')) {
      if (file.size > IMAGE_CAP_BYTES) {
        return { kind: 'too-large', name, size: file.size, cap: IMAGE_CAP_BYTES };
      }
      const dataUrl = await readAsDataURL(file);
      return { kind: 'image', dataUrl, name, size: file.size };
    }
    const att: ChatAttachment = { name, mime: file.type || '', size: file.size };
    const ext = extensionOf(name);
    // PDFs and Word docs need real extraction, not a raw UTF-8 read. Both
    // extractors are lazy-imported so their bundles only ship when the user
    // actually attaches one. On extraction failure (encrypted / corrupt
    // file) we silently drop to a metadata-only attachment, matching the
    // unreadable-binary lane — the file is still visible in the transcript.
    if (file.type === 'application/pdf' || ext === 'pdf') {
      if (file.size <= EXTRACTABLE_FILE_CAP_BYTES) {
        try {
          const { readPdfText } = await import('./pdfExtract');
          att.text = capText(await readPdfText(file));
        } catch {
          /* fall through to metadata-only attachment */
        }
      }
      return { kind: 'attachment', attachment: att };
    }
    if (
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      ext === 'docx'
    ) {
      if (file.size <= EXTRACTABLE_FILE_CAP_BYTES) {
        try {
          const { readDocxText } = await import('./docxExtract');
          att.text = capText(await readDocxText(file));
        } catch {
          /* fall through to metadata-only attachment */
        }
      }
      return { kind: 'attachment', attachment: att };
    }
    if (isTextReadable(file)) {
      if (file.size > TEXT_CAP_BYTES) {
        return { kind: 'too-large', name, size: file.size, cap: TEXT_CAP_BYTES };
      }
      att.text = await file.text();
    }
    return { kind: 'attachment', attachment: att };
  } catch (e) {
    return { kind: 'error', name, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Trim extracted text down to the per-attachment cap, appending a clear note
 *  if we had to truncate so the model knows it isn't reading the whole doc. */
function capText(text: string): string {
  if (text.length <= TEXT_CAP_BYTES) return text;
  return (
    text.slice(0, TEXT_CAP_BYTES) +
    `\n\n[... extracted text truncated at ${TEXT_CAP_BYTES.toLocaleString()} chars]`
  );
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => (typeof r.result === 'string' ? resolve(r.result) : reject(new Error('not a string')));
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsDataURL(file);
  });
}

function extensionOf(filename: string): string | null {
  const m = filename.match(/\.([a-z0-9]+)$/i);
  return m && m[1] ? m[1].toLowerCase() : null;
}

/** Markdown-ish hint we drop into a fenced code block so the model gets syntax
 *  context (and renders nicely on the screen too). Empty string when we don't
 *  recognise the extension — a bare fence still works. */
function fenceLangOf(name: string, mime: string): string {
  const ext = extensionOf(name);
  if (ext) {
    // Map a few extensions to the matching markdown info string.
    const aliases: Record<string, string> = {
      jsx: 'jsx', tsx: 'tsx', mjs: 'js', cjs: 'js',
      md: 'markdown', markdown: 'markdown',
      yml: 'yaml',
      sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
      ps1: 'powershell',
      kt: 'kotlin', rs: 'rust', py: 'python', rb: 'ruby', go: 'go',
      cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp',
    };
    if (aliases[ext]) return aliases[ext]!;
    return ext;
  }
  if (mime === 'application/json') return 'json';
  if (mime === 'application/xml' || mime === 'image/svg+xml') return 'xml';
  return '';
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Stringified attachments to prepend to a user message's text content when
 *  sending to the model. Readable files come through verbatim inside a code
 *  fence; binary files get an explicit "contents not extracted" note so the
 *  model doesn't pretend to read them. */
export function formatAttachmentsForPrompt(attachments: ChatAttachment[]): string {
  if (attachments.length === 0) return '';
  const blocks = attachments.map((a) => {
    const header = `[Attached file: ${a.name} · ${a.mime || 'unknown'} · ${formatSize(a.size)}]`;
    if (a.text !== undefined) {
      const lang = fenceLangOf(a.name, a.mime);
      return `${header}\n\`\`\`${lang}\n${a.text}\n\`\`\``;
    }
    return `${header}\n(binary contents — not text-extracted in this version)`;
  });
  return blocks.join('\n\n');
}

/** UI-facing size pretty-print, exposed for the composer chips. */
export const prettyBytes = formatSize;

/** All a model reads of a message besides its pictures. */
export function textForModel(m: ChatMessage): string {
  return [m.situation && `<此刻的情况>\n${m.situation}\n</此刻的情况>`, m.attachments?.length ? formatAttachmentsForPrompt(m.attachments) : '', m.content]
    .filter(Boolean)
    .join('\n\n');
}
