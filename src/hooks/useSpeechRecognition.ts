import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Thin wrapper over the browser's Web Speech API (`SpeechRecognition`) for
 * voice input. Free + real-time, no extra API key. Feature-detected: in
 * environments without it (some WebView2 builds) `supported` is false and the
 * caller simply hides the mic button.
 *
 * `onTranscript` receives the full running transcript (interim + final) on each
 * update, so the composer can show it live; the caller decides what to keep.
 *
 * `error` is the last failure's code (`'network'`, `'not-allowed'`,
 * `'no-speech'`, …), cleared on the next `start()`. Callers must show it: the
 * constructor can exist and still fail on every start (WebView2 exposes
 * `webkitSpeechRecognition` but has no recognition service behind it), and
 * without a message the mic button just blinks and looks dead.
 */

interface RecAlternative {
  transcript: string;
}
interface RecResult {
  0: RecAlternative;
  isFinal: boolean;
}
interface RecResultList {
  length: number;
  [index: number]: RecResult;
}
interface RecEvent {
  results: RecResultList;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => SpeechRecognitionLike;

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useSpeechRecognition({
  lang = 'zh-CN',
  onTranscript,
}: {
  lang?: string;
  onTranscript: (text: string) => void;
}): {
  supported: boolean;
  listening: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
} {
  const Ctor = getCtor();
  const supported = !!Ctor;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  // Keep the latest callback without re-creating start().
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const stop = useCallback(() => {
    recRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0].transcript;
      onTranscriptRef.current(text);
    };
    rec.onerror = (e) => {
      // `aborted` is our own stop()/unmount, not a failure.
      if (e.error !== 'aborted') setError(e.error || 'unknown');
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setError(null);
    setListening(true);
    try {
      rec.start();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'unknown');
      setListening(false);
    }
  }, [Ctor, lang]);

  // Abort any in-flight recognition on unmount.
  useEffect(() => () => recRef.current?.abort(), []);

  return { supported, listening, error, start, stop };
}

const KNOWN_ERRORS = new Set(['network', 'not-allowed', 'audio-capture', 'no-speech']);

/** The user-facing sentence for `useSpeechRecognition().error`. */
export function speechErrorText(
  code: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  // `service-not-allowed` is the same story as `not-allowed` for the user.
  const key = code === 'service-not-allowed' ? 'not-allowed' : code;
  return KNOWN_ERRORS.has(key) ? t(`speech.error.${key}`) : t('speech.error.other', { code });
}
