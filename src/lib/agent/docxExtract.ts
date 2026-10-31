/**
 * DOCX → plain-text extraction via mammoth.
 *
 * Lazy-loaded for the same reason as pdfExtract: the mammoth bundle (~200 KB)
 * only loads when the user attaches a .docx.
 *
 * mammoth's main entry uses Node's `fs` so it doesn't bundle cleanly with
 * Vite; we import the prebuilt browser UMD instead, which works as ESM under
 * Vite's interop.
 */

interface MammothBrowser {
  extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
}

let cached: MammothBrowser | null = null;

async function getMammoth(): Promise<MammothBrowser> {
  if (cached) return cached;
  const mod = await import('mammoth/mammoth.browser.js');
  cached = ((mod as { default?: MammothBrowser }).default ?? (mod as unknown as MammothBrowser));
  return cached;
}

/** Extract plain text from a .docx (Word) file. Throws on encrypted / corrupt
 *  files; the caller falls back to a metadata-only attachment in that case. */
export async function readDocxText(file: File): Promise<string> {
  const lib = await getMammoth();
  const buf = await file.arrayBuffer();
  const result = await lib.extractRawText({ arrayBuffer: buf });
  return result.value;
}
