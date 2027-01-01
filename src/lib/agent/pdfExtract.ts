/**
 * PDF → plain-text extraction via pdfjs-dist.
 *
 * Lazy-loaded: this whole module (and its ~1.5 MB pdfjs payload + worker) only
 * downloads when the user actually attaches a PDF. The chat view's first load
 * stays slim.
 *
 * Notes
 * - The worker URL is supplied by Vite's `?url` import; it's bundled as a
 *   separate file in production and served straight in dev. We set
 *   `GlobalWorkerOptions.workerSrc` exactly once on first use.
 * - We concatenate the per-item `str` fields with single spaces. PDF text
 *   isn't a clean reading order — that's pdf.js's input — but it's enough
 *   for an LLM to summarise / search across.
 */

// eslint-disable-next-line @typescript-eslint/consistent-type-imports
type PdfjsModule = typeof import('pdfjs-dist');

let cached: PdfjsModule | null = null;

async function getPdfjs(): Promise<PdfjsModule> {
  if (cached) return cached;
  const mod = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.mjs?url')).default;
  mod.GlobalWorkerOptions.workerSrc = workerUrl;
  cached = mod;
  return mod;
}

/** Extract reading-order-ish plain text from a PDF file. Throws on encrypted
 *  / corrupt files; the caller is expected to fall back to a metadata-only
 *  attachment in that case. */
export async function readPdfText(file: File): Promise<string> {
  const lib = await getPdfjs();
  const buf = await file.arrayBuffer();
  const loading = lib.getDocument({ data: new Uint8Array(buf) });
  const pageTexts: string[] = [];
  try {
    const doc = await loading.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((it) => ('str' in it ? (it as { str: string }).str : ''))
        .join(' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
      pageTexts.push(`--- Page ${i} ---\n${pageText}`);
    }
  } finally {
    await loading.destroy();
  }
  return pageTexts.join('\n\n');
}
