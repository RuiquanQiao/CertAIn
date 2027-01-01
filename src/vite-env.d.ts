/// <reference types="vite/client" />

/** Filled in by vite.config.ts. */
declare const __BUILD__: string;

// mammoth ships types only for its Node entry; we use the prebuilt browser
// bundle in the agent's docx extractor (see src/lib/agent/docxExtract.ts) and
// only touch a single function, so a narrow ambient declaration is enough.
declare module 'mammoth/mammoth.browser.js' {
  export function extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
  const _default: { extractRawText: typeof extractRawText };
  export default _default;
}
