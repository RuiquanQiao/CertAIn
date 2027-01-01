import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import clsx from 'clsx';
import { Loader2, Mic, Square } from 'lucide-react';
import { checkEngine, fetchEngine, stopFetching, textOf, theEngine, tidied, useEngine } from '@/lib/voice';
import { speechErrorText, useSpeechRecognition } from './useSpeechRecognition';
import { useAppPrefs } from './useAppPrefs';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { Modal } from '@/components/ui/Modal';
import { tip } from '@/components/ui/tip';

/**
 * One way to speak into any field (docs/ai-runtime.md 1.5). In the desktop app
 * the sound is turned into text here and then tidied; in a browser the
 * browser's own recognition is used, as it comes.
 *
 * `onText(now, was)`: put `now` where `was` stands, `was` being what this same
 * recording put there before ('' the first time). Typing in between wins: the
 * caller leaves the field alone when `was` is no longer there.
 */
export interface Voice {
  supported: boolean;
  /** Recording. */
  listening: boolean;
  /** Recorded, and being turned into text. */
  working: boolean;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  /** For `VoiceLine` below. */
  status: { seconds: number; tidying: boolean; error: string | null; heard: string | null; restore: () => void; setup: boolean; closeSetup: () => void };
}
const desktop = isTauri();
/** Forgotten rather than wanted. */
const LONGEST_MS = 10 * 60_000;

export function useVoice({ onText, tidy = true }: { onText: (now: string, was: string) => void; /** false where nothing may be sent to a model. */ tidy?: boolean }): Voice {
  const { prefs } = useAppPrefs();
  const latest = useRef({ onText, tidy: tidy && prefs.voiceTidy });
  latest.current = { onText, tidy: tidy && prefs.voiceTidy };
  const engine = useEngine();
  const [phase, setPhase] = useState<'idle' | 'listening' | 'working' | 'tidying'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  /** What was heard, and what was made of it. */
  const [heard, setHeard] = useState<{ was: string; now: string } | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const turn = useRef<AbortController | null>(null);
  useEffect(() => void (desktop && theEngine().state === 'unknown' && checkEngine()), []);

  // The browser's own, which grows as it goes.
  const placed = useRef('');
  const web = useSpeechRecognition({
    lang: prefs.language === 'en' ? 'en-US' : 'zh-CN',
    onTranscript: (text) => {
      latest.current.onText(text, placed.current);
      placed.current = text;
    },
  });

  const record = useCallback(async () => {
    turn.current?.abort();
    const mine = (turn.current = new AbortController());
    setError(null);
    setHeard(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = (e as DOMException).name;
      return setError(name === 'NotAllowedError' ? 'not-allowed' : name === 'NotFoundError' ? 'audio-capture' : name || 'unknown');
    }
    const close = () => stream.getTracks().forEach((t) => t.stop());
    if (mine.signal.aborted) return close();
    const r = (rec.current = new MediaRecorder(stream));
    const pieces: Blob[] = [];
    const began = performance.now();
    setSeconds(0);
    setPhase('listening');
    const clock = window.setInterval(() => {
      const ms = performance.now() - began;
      setSeconds(Math.floor(ms / 1000));
      if (ms > LONGEST_MS && r.state === 'recording') r.stop();
    }, 250);
    r.ondataavailable = (e) => pieces.push(e.data);
    mine.signal.addEventListener('abort', () => r.state !== 'inactive' && r.stop());
    r.onstop = async () => {
      window.clearInterval(clock);
      close();
      if (mine.signal.aborted) return;
      setPhase('working');
      try {
        const was = await textOf(new Blob(pieces, { type: r.mimeType }));
        if (mine.signal.aborted) return;
        if (!was) return setError('no-speech');
        latest.current.onText(was, '');
        if (!latest.current.tidy) return;
        setPhase('tidying');
        const now = await tidied(was, mine.signal);
        if (mine.signal.aborted || now === was) return;
        latest.current.onText(now, was);
        setHeard({ was, now });
      } catch (e) {
        if (!mine.signal.aborted) setError(String(e instanceof Error ? e.message : e).slice(0, 200));
      } finally {
        if (!mine.signal.aborted) setPhase('idle');
      }
    };
    r.start();
  }, []);
  useEffect(() => () => turn.current?.abort(), []);

  const start = () => {
    if (!desktop) {
      placed.current = '';
      return web.start();
    }
    if (engine.state !== 'ready') return setSetup(true);
    void record();
  };
  const stop = () => (desktop ? rec.current?.state === 'recording' && rec.current.stop() : web.stop());
  const listening = desktop ? phase === 'listening' : web.listening;
  return {
    supported: desktop ? engine.state !== 'none' && engine.state !== 'unknown' : web.supported,
    listening,
    working: phase === 'working',
    start,
    stop,
    toggle: () => (listening ? stop() : phase !== 'working' && start()),
    status: {
      seconds, tidying: phase === 'tidying', error: desktop ? error : web.error, setup,
      heard: heard?.was ?? null,
      restore: () => {
        if (heard) latest.current.onText(heard.was, heard.now);
        setHeard(null);
      },
      closeSetup: () => setSetup(false),
    },
  };
}

/** The button, the same everywhere but in size. */
export function MicButton({ voice, className, disabled, size = ICON.lg }: { voice: Voice; className: string; disabled?: boolean; size?: number }) {
  const t = useT();
  const label = t(voice.listening ? 'agent.voice.stop' : voice.working ? 'voice.working' : 'agent.voice.start');
  return (
    <button
      type="button" data-mic disabled={disabled || voice.working} aria-pressed={voice.listening} aria-label={label} {...tip(label)}
      // The caret stays in the field: what is said can be gone on with by hand.
      onMouseDown={(e) => e.preventDefault()}
      onClick={voice.toggle}
      className={clsx(className, voice.listening && 'bg-[var(--color-blocked)]/12 text-[var(--color-blocked)]')}
    >
      {voice.listening ? <Square size={size} fill="currentColor" /> : voice.working ? <Loader2 size={size} className="animate-spin" /> : <Mic size={size} />}
    </button>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** What is going on, in a line by the field; null = nothing to say. */
export function VoiceLine({ voice, className }: { voice: Voice; className?: string }) {
  const t = useT();
  const { seconds, tidying, error, heard, restore, setup, closeSetup } = voice.status;
  const line = voice.listening ? (desktop ? t('voice.listening', { s: clock(seconds) }) : null) : voice.working ? t('voice.working') : tidying ? t('voice.tidying') : error ? speechErrorText(error, t) : null;
  return (
    <>
      {(line || heard) && (
        <div role={error ? 'alert' : 'status'} data-voice-line className={clsx('tabular-nums [overflow-wrap:anywhere]', className, error && !voice.listening && !voice.working ? 'text-[var(--color-blocked-text)]' : 'text-[var(--color-fg-dim)]')}>
          {line ?? t('voice.tidied')}
          {!line && <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={restore} className="ml-2 text-[var(--color-accent)] hover:underline">{t('voice.restore')}</button>}
        </div>
      )}
      {setup && <VoiceSetup onClose={closeSetup} />}
    </>
  );
}

export const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);
/** What has to be fetched first, said before anything is. */
export function VoiceSetup({ onClose }: { onClose: () => void }) {
  const t = useT();
  const engine = useEngine();
  const [failed, setFailed] = useState<string | null>(null);
  const fetching = engine.state === 'fetching';
  const btn = 'h-9 rounded-lg px-4 text-body transition-colors disabled:opacity-40';
  const fetchIt = async () => {
    setFailed(null);
    try {
      await fetchEngine();
      onClose();
    } catch (e) {
      if (String(e) !== 'stopped') setFailed(t(String(e) === 'checksum' ? 'voice.setup.checksum' : 'voice.setup.failed'));
    }
  };
  return (
    <Modal open title={t('voice.setup')} onClose={onClose}>
      <div data-voice-setup className="space-y-3 p-5 text-body [overflow-wrap:anywhere]">
        <p>{t('voice.setup.what')}</p>
        <ul className="list-disc space-y-1 pl-5 text-label text-[var(--color-fg-dim)]">
          <li>{t('voice.setup.local')}</li>
          <li>{t('voice.setup.tidy')}</li>
          <li>{t('voice.setup.size', { m: megabytes(engine.bytes) })}</li>
        </ul>
        {engine.state === 'fetching' && (
          <div role="progressbar" aria-valuemin={0} aria-valuemax={engine.bytes} aria-valuenow={engine.got}>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-hover)]"><div className="h-full bg-[var(--color-accent)]" style={{ width: `${(engine.got / engine.bytes) * 100}%` }} /></div>
            <p className="mt-1.5 text-label tabular-nums text-[var(--color-fg-dim)]">{t(engine.got < engine.bytes ? 'voice.setup.progress' : 'voice.setup.unpacking', { a: megabytes(engine.got), b: megabytes(engine.bytes) })}</p>
          </div>
        )}
        {failed && <p role="alert" className="text-label text-[var(--color-blocked-text)]">{failed}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={clsx(btn, 'border border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]')} onClick={() => (fetching ? void stopFetching() : onClose())}>{t(fetching ? 'voice.setup.stop' : 'common.cancel')}</button>
          <button type="button" disabled={fetching} className={clsx(btn, 'bg-[var(--color-accent)] text-white hover:opacity-90')} onClick={() => void fetchIt()}>{t('voice.setup.fetch')}</button>
        </div>
      </div>
    </Modal>
  );
}
