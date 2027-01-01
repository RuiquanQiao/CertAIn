import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Blocks, Clock, Coffee, Database, Leaf, Monitor, Moon, Palette, Search, Sparkles, Sun, UserRound, type LucideIcon } from 'lucide-react';
import {
  FEATURE_GROUPS, featureInfo, featuresOf, modulePitch, switchFeatures, type FeatureKey,
} from '@/lib/modules';
import { searchNow } from '@/hooks/useStandingBy';
import { useWorldState } from '@/lib/standing';
import { aiProvider } from '@/lib/ai';
import { LOOKS, TYPEFACES, WORLD_WATCH_DAYS, type AppPrefs, type Typeface, type FontSize, type Language, type Look, type ThemeMode, type WeekStartDay } from '@/types/prefs';
import { resolveTheme, type AppPrefsPatch } from '@/hooks/useAppPrefs';
import type { SettingsPage } from '@/lib/openSettings';
import { VoiceSetup } from '@/hooks/useVoice';
import { ENGINE_MB, checkEngine, removeEngine, useEngine } from '@/lib/voice';
import { isTauri } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { BUILD, errorLog, reportProblem } from '@/lib/errors';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { exportPrefs, importPrefs } from '@/lib/prefsVault';
import { DEMO } from '@/demo/demo';
import { CAN_DRAW } from '@/lib/cursors';
import { AiSection } from './AiSection';
import { FEATURE_ICONS } from './featureIcons';
import { LibrarySection } from './library/LibrarySection';
import { useConfirm } from './ui/ConfirmProvider';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { Switch } from './ui/Switch';
import { digits } from './ui/digits';
import { ICON } from '@/lib/iconSize';

const PAGES: { key: SettingsPage; icon: LucideIcon }[] = [
  { key: 'features', icon: Blocks },
  { key: 'looks', icon: Palette },
  { key: 'assistant', icon: UserRound },
  { key: 'ai', icon: Sparkles },
  { key: 'time', icon: Clock },
  { key: 'data', icon: Database },
];
const button =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label transition-colors hover:bg-[var(--color-bg-hover)]';

export interface SettingsProps {
  prefs: AppPrefs;
  onChange: (patch: AppPrefsPatch) => void;
  onReset: () => void;
  /** Puts the text in the conversation's message box. */
  onAskAgent: (text: string) => void;
  /** Starts a conversation as if the app had just been installed. */
  onReplayOnboarding: () => void;
  taskCount: number;
}

/** Settings: one page at a time, chosen on the left (docs/ui-chrome.md U11). */
export function SettingsModal({ page, onPage, onClose, ...props }: SettingsProps & {
  /** `null` = closed. */
  page: SettingsPage | null;
  onPage: (p: SettingsPage) => void;
  onClose: () => void;
}) {
  const t = useT();
  const pages = PAGES.filter((p) => !DEMO || p.key !== 'ai');
  const body = useRef<HTMLDivElement | null>(null);
  // Braces matter: scrollTo now returns a promise, which React would take for a
  // clean-up function.
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [page]);
  return (
    <Modal open={page !== null} title={t('settings.title')} onClose={onClose} widthClass="w-[880px]" heightClass="h-[680px]">
      <div data-settings className="@container h-full">
        <div className="flex h-full flex-col @2xl:flex-row">
          <div className="flex shrink-0 flex-col border-b border-[var(--color-border)] bg-[var(--color-bg)] @2xl:w-max @2xl:min-w-44 @2xl:border-b-0 @2xl:border-r">
            <nav className="flex flex-wrap gap-0.5 p-2 @2xl:flex-col">
              {pages.map(({ key, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  data-settings-page={key}
                  aria-current={page === key ? 'page' : undefined}
                  onClick={() => onPage(key)}
                  className={clsx(
                    'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-body transition-colors',
                    page === key ? 'bg-[var(--color-bg-hover)] font-medium' : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                  )}
                >
                  <Icon size={ICON.lg} className="shrink-0" />
                  <span className="whitespace-nowrap">{t(`settings.page.${key}`)}</span>
                </button>
              ))}
            </nav>
            <div className="mt-auto hidden px-4 pb-3 text-caption text-[var(--color-fg-dim)] @2xl:block">
              CertAIn {t('sidebar.version', { v: BUILD, n: props.taskCount })}
            </div>
          </div>
          <div ref={body} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 pb-8 pt-5">
            {page === 'features' && <Features {...props} />}
            {page === 'looks' && <Looks {...props} />}
            {page === 'assistant' && <Assistant {...props} />}
            {page === 'ai' && <AiSection />}
            {page === 'time' && <Time {...props} />}
            {page === 'data' && <Data {...props} />}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ── Features ───────────────────────────────────────────────────────────────

function Features({ prefs, onChange, onAskAgent, onReplayOnboarding }: SettingsProps) {
  const t = useT();
  const [q, setQ] = useState('');
  const on = featuresOf(prefs);
  const name = (k: FeatureKey) => t(featureInfo(k).labelKey);
  const pitch = (k: FeatureKey) => modulePitch(featureInfo(k), prefs.language);
  const words = q.trim().toLowerCase();
  const groups = FEATURE_GROUPS.map((g) => ({
    ...g,
    keys: g.keys.filter((k) => !words || `${name(k)} ${pitch(k)}`.toLowerCase().includes(words)),
  })).filter((g) => g.keys.length);
  /** What stops working with this one. */
  const goesWith = (k: FeatureKey) => [...on].filter((o) => featureInfo(o).needs === k).map(name);
  return (
    <div>
      <p className="text-body text-[var(--color-fg-dim)]">{t('features.intro')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex h-8 min-w-48 flex-1 items-center gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 focus-within:border-[var(--color-accent)]">
          <Search size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('features.search')}
            aria-label={t('features.search')}
            className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-[var(--color-fg-dim)]"
          />
        </label>
        {!DEMO && (
          <button type="button" className={clsx(button, 'h-8 py-0')} onClick={() => onAskAgent(t('features.askText'))}>
            {t('features.ask')}
          </button>
        )}
      </div>

      {groups.map((g) => (
        <section key={g.labelKey} className="mt-6">
          <h3 className="mb-1 text-label font-medium text-[var(--color-fg-dim)]">{t(g.labelKey)}</h3>
          <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {g.keys.map((k) => {
              const Icon = FEATURE_ICONS[k];
              const active = on.has(k);
              const needs = featureInfo(k).needs;
              const with_ = active ? goesWith(k) : [];
              return (
                <button
                  key={k}
                  type="button"
                  role="switch"
                  aria-checked={active}
                  aria-label={name(k)}
                  data-feature={k}
                  onClick={() => onChange(active ? switchFeatures(prefs, [], [k]) : switchFeatures(prefs, [k]))}
                  className="flex w-full items-center gap-3 px-1 py-2.5 text-left transition-colors hover:bg-[var(--color-bg-hover)]/60"
                >
                  <Icon size={ICON.xl} className={clsx('shrink-0', active ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)]')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-medium">{name(k)}</span>
                    <span className="mt-0.5 block text-label text-[var(--color-fg-dim)]">
                      {pitch(k)}
                      {needs && !on.has(needs) && ` ${t('features.needs', { t: name(needs) })}`}
                      {with_.length > 0 && ` ${t('features.goesWith', { t: with_.join(t('features.and')) })}`}
                    </span>
                  </span>
                  <span className="look-switch" />
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {!groups.length && <p className="mt-8 text-center text-body text-[var(--color-fg-dim)]">{t('features.none')}</p>}

      {!DEMO && !words && (
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 basis-64 text-label text-[var(--color-fg-dim)]">{t('features.replayHint')}</p>
          <button type="button" className={button} onClick={onReplayOnboarding}>{t('features.replay')}</button>
        </div>
      )}
    </div>
  );
}

// ── Appearance ─────────────────────────────────────────────────────────────

const THEMES: { value: ThemeMode; icon: LucideIcon }[] = [
  { value: 'system', icon: Monitor },
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'sepia', icon: Coffee },
  { value: 'mint', icon: Leaf },
];

function Looks({ prefs, onChange }: SettingsProps) {
  const t = useT();
  const theme = resolveTheme(prefs.theme);
  return (
    <div className="space-y-6">
      <Row label={t('settings.look')} hint={t('settings.look.hint')} stacked>
        <div role="radiogroup" aria-label={t('settings.look')} className="grid grid-cols-2 gap-3 @2xl:grid-cols-3">
          {LOOKS.map((look) => (
            <button
              key={look}
              type="button"
              role="radio"
              aria-checked={prefs.look === look}
              data-look-choice={look}
              onClick={() => onChange({ look, typeface: 'look' })}
              className="group flex min-w-0 flex-col text-left"
            >
              <Sample look={look} theme={theme} on={prefs.look === look} />
              <span className="mt-1.5 block text-body font-medium">{t(`settings.look.${look}`)}</span>
              <span className="block text-caption text-[var(--color-fg-dim)]">{t(`settings.look.${look}.note`)}</span>
            </button>
          ))}
        </div>
      </Row>
      <Row label={t('settings.theme')} stacked>
        <Segments<ThemeMode>
          value={prefs.theme}
          onChange={(v) => onChange({ theme: v })}
          options={THEMES.map(({ value, icon: Icon }) => ({ value, label: t(`settings.theme.${value}`), icon: <Icon size={ICON.md} /> }))}
        />
      </Row>
      <Row label={t('settings.font')}>
        <Segments<Typeface>
          value={prefs.typeface}
          onChange={(v) => onChange({ typeface: v })}
          options={TYPEFACES.map((f) => ({ value: f, label: t(`settings.font.${f}`), font: f === 'look' ? 'sans' : f }))}
        />
      </Row>
      <Row label={t('settings.fontSize')}>
        <Segments<FontSize>
          value={prefs.fontSize}
          onChange={(v) => onChange({ fontSize: v })}
          options={(['sm', 'md', 'lg'] as const).map((s) => ({ value: s, label: t(`settings.fontSize.${s}`) }))}
        />
      </Row>
      {CAN_DRAW() && (
        <Row label={t('settings.cursors')}>
          <Segments<AppPrefs['cursors']>
            value={prefs.cursors}
            onChange={(v) => onChange({ cursors: v })}
            options={(['app', 'system'] as const).map((c) => ({ value: c, label: t(`settings.cursors.${c}`) }))}
          />
        </Row>
      )}
      <Row label={t('settings.chatPlace')}>
        <Segments<AppPrefs['chat']['place']>
          value={prefs.chat.place}
          onChange={(v) => onChange({ chat: { place: v, open: true } })}
          options={(['page', 'left', 'right', 'float'] as const).map((p) => ({ value: p, label: t(`chat.place.${p}`) }))}
        />
      </Row>
      <Row label={t('settings.language')}>
        <Segments<Language>
          value={prefs.language}
          onChange={(v) => onChange({ language: v })}
          options={(['zh', 'en'] as const).map((l) => ({ value: l, label: t(`settings.language.${l}`) }))}
        />
      </Row>
    </div>
  );
}

/** A miniature of the app wearing one look, in the light or dark now in use. */
function Sample({ look, theme, on }: { look: Look; theme: string; on: boolean }) {
  const t = useT();
  return (
    <span
      data-look={look}
      data-theme={theme}
      aria-hidden
      className="block h-28 overflow-hidden rounded-lg border bg-[var(--color-bg)] text-micro text-[var(--color-fg)]"
      style={{
        fontFamily: 'var(--app-font-sans)',
        borderColor: on ? 'var(--color-accent)' : 'var(--color-border)',
        boxShadow: on ? '0 0 0 1px var(--color-accent)' : undefined,
      }}
    >
      <span className="ws-bar flex h-6 items-center gap-1 px-1.5">
        {(['today', 'table', 'graph'] as const).map((k, i) => (
          <span key={k} className="ws-tab relative" data-on={i === 0 || undefined} style={{ height: 15, padding: '0 5px', fontSize: 'var(--text-micro)' }}>
            {t(featureInfo(k).labelKey)}
          </span>
        ))}
      </span>
      <span className="flex h-full">
        <span className="chat-column flex w-[38%] flex-col gap-1.5 border-r border-[var(--color-border)] p-2">
          <span className="ml-auto h-3 w-4/5 rounded-md bg-[var(--color-bg-hover)]" />
          <span className="h-1 w-full rounded-full bg-[var(--color-fg-dim)]/35" />
          <span className="h-1 w-3/4 rounded-full bg-[var(--color-fg-dim)]/35" />
          <span className="mt-1 h-3.5 w-3.5 self-end rounded-md bg-[var(--color-accent-fill)]" />
        </span>
        <span className="min-w-0 flex-1 p-2">
          <span className="look-title block truncate text-label">{t('settings.look.sample')}</span>
          {[1, 0].map((done) => (
            <span key={done} className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-1.5 py-1">
              <span className={clsx('h-2.5 w-2.5 shrink-0 rounded-[min(var(--radius-sm),3px)] border', done ? 'border-[var(--color-done)] bg-[var(--color-done)]' : 'border-[var(--color-fg-dim)]/60')} />
              <span className="h-1 flex-1 rounded-full bg-[var(--color-fg-dim)]/35" />
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

// ── Date and time ──────────────────────────────────────────────────────────

function Time({ prefs, onChange }: SettingsProps) {
  const t = useT();
  const sundayFirst = t('datepicker.weekdays').split(',');
  return (
    <div className="space-y-5">
      <Row label={t('settings.weekStart')}>
        <Select<WeekStartDay>
          fit
          value={prefs.weekStartsOn}
          onChange={(v) => onChange({ weekStartsOn: v })}
          // "一" alone reads as a dash; the option says 周一 / Mon.
          options={([0, 1, 2, 3, 4, 5, 6] as WeekStartDay[]).map((d) => ({ value: d, label: t('settings.weekStart.day', { d: sundayFirst[d] ?? String(d) }) }))}
        />
      </Row>
      {/* When Today turns over (lib/today.ts) */}
      <Row label={t('settings.dayStart')} hint={t('settings.dayStart.hint')}>
        <Select<number>
          fit
          value={prefs.dayStartHour}
          onChange={(v) => onChange({ dayStartHour: v })}
          options={Array.from({ length: 13 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }))}
        />
      </Row>
    </div>
  );
}

// ── The assistant ──────────────────────────────────────────────────────────

/** What it may do by itself, and how it listens and looks about. */
function Assistant({ prefs, onChange }: SettingsProps) {
  const t = useT();
  return (
    <div className="space-y-5">
      <Row label={t('approval')} hint={t('settings.approval.hint')}>
        <Select<'ask' | 'auto'> fit value={prefs.approval} onChange={(approval) => onChange({ approval })} options={(['ask', 'auto'] as const).map((v) => ({ value: v, label: t(`approval.${v}`) }))} />
      </Row>
      <Row label={t('settings.autoFill')} hint={t('settings.autoFill.hint')}>
        <Switch on={prefs.autoFill} onChange={(v) => onChange({ autoFill: v })} label={t('settings.autoFill')} />
      </Row>
      {!DEMO && <VoiceRows tidy={prefs.voiceTidy} onTidy={(voiceTidy) => onChange({ voiceTidy })} />}
      {!DEMO && <WorldWatch days={prefs.worldWatch} onChange={(worldWatch) => onChange({ worldWatch })} />}
      {/* When the assistant offers to move a goal's deadline (C4 / C5). */}
      {([['deviationDays', 60], ['paceDays', 90]] as const).map(([key, max]) => (
        <Row key={key} label={t(`settings.daily.${key}`)} hint={t(`settings.daily.${key}.hint`)}>
          <input
            type="number"
            min={1}
            max={max}
            aria-label={t(`settings.daily.${key}`)}
            defaultValue={prefs.daily[key]}
            key={`${key}:${prefs.daily[key]}`}
            onBlur={(e) => {
              const n = Math.round(Number(e.target.value));
              if (!Number.isFinite(n)) return;
              const v = Math.min(max, Math.max(1, n));
              if (v !== prefs.daily[key]) onChange({ daily: { [key]: v } });
              e.target.value = String(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
            }}
            className="num-field rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] py-1.5 text-body outline-none focus:border-[var(--color-accent)]"
            style={digits(max)}
          />
        </Row>
      ))}
    </div>
  );
}

// ── Data ───────────────────────────────────────────────────────────────────

function Data({ onReset }: SettingsProps) {
  const t = useT();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [note, setNote] = useState<string | null>(null);

  /** Built from a Blob URL so nothing leaves the machine. */
  const doExport = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportPrefs(), null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `certain-settings-${localDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const n = importPrefs(await file.text());
      setNote(t('settings.importOk', { n }));
      // Every store reads its value once at mount, so a live patch would leave
      // the UI disagreeing with what is on disk. Reload instead.
      setTimeout(() => window.location.reload(), 600);
    } catch {
      setNote(t('settings.importFail'));
    }
  };
  const doReset = async () => {
    if (await confirm({ title: t('settings.reset'), message: t('settings.reset.body'), confirmLabel: t('settings.reset') })) onReset();
  };

  return (
    <div className="space-y-7">
      {!DEMO && (
        <Row label={t('library.title')} stacked>
          <LibrarySection />
        </Row>
      )}
      <Row label={t('settings.backup')} hint={t('settings.backupHint')}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={doExport}>{t('settings.export')}</button>
          <button type="button" className={button} onClick={() => fileRef.current?.click()}>{t('settings.import')}</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void doImport(e.target.files?.[0])}
          />
          {note && <span role="status" className="text-label text-[var(--color-fg-dim)]">{note}</span>}
        </div>
      </Row>
      <Row label={t('settings.errors')} hint={t('settings.errors.hint')}>
        <div className="flex flex-wrap items-center gap-2" data-errors>
          {isTauri() && <button type="button" className={button} onClick={() => void errorLog().then(revealItemInDir).catch(() => {})}>{t('settings.errors.open')}</button>}
          <button type="button" className={button} onClick={() => reportProblem(t)}>{t('error.report')}</button>
        </div>
      </Row>
      <Row label={t('settings.reset')} hint={t('settings.reset.body')}>
        <button type="button" className={button} aria-label={t('settings.reset')} onClick={() => void doReset()}>{t('settings.reset.do')}</button>
      </Row>
    </div>
  );
}

// ── Parts ──────────────────────────────────────────────────────────────────

/** A setting: its name and what it means, and the control beside or below. */
/** The recogniser on this computer, and what is done with its text. */
function VoiceRows({ tidy, onTidy }: { tidy: boolean; onTidy: (on: boolean) => void }) {
  const t = useT();
  const engine = useEngine();
  const [setup, setSetup] = useState(false);
  useEffect(() => void checkEngine(), []);
  return (
    <>
      {engine.state !== 'none' && engine.state !== 'unknown' && (
        <Row label={t('settings.voice')} hint={t('settings.voice.hint')}>
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5" data-voice-engine>
            <span className="text-caption text-[var(--color-fg-dim)]">{engine.state === 'ready' ? t('settings.voice.ready', { m: ENGINE_MB }) : t('settings.voice.absent')}</span>
            <button type="button" className={button} onClick={() => (engine.state === 'ready' ? void removeEngine().catch(() => {}) : setSetup(true))}>
              {t(engine.state === 'ready' ? 'settings.voice.remove' : 'voice.setup.fetch')}
            </button>
          </div>
        </Row>
      )}
      <Row label={t('settings.voiceTidy')} hint={t('settings.voiceTidy.hint')}>
        <Switch on={tidy} onChange={onTidy} label={t('settings.voiceTidy')} />
      </Row>
      {setup && <VoiceSetup onClose={() => setSetup(false)} />}
    </>
  );
}

/** How often the assistant looks at the world outside, and doing it now. */
function WorldWatch({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const t = useT();
  const { lastAt, failedAt, searching } = useWorldState();
  const [note, setNote] = useState<string | null>(null);
  const state = searching
    ? t('settings.world.running')
    : note ?? (failedAt ? t('settings.world.failed') : lastAt ? t('settings.world.last', { d: localDateString(lastAt) }) : null);
  return (
    <Row label={t('settings.world')} hint={t('settings.world.hint')}>
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-stretch gap-2">
          {aiProvider.isAvailable() && (
            <button
              type="button"
              data-world-now
              disabled={searching}
              className={clsx(button, 'disabled:cursor-not-allowed disabled:opacity-40')}
              onClick={() => {
                setNote(null);
                searchNow().then((any) => !any && setNote(t('settings.world.noGoal')), () => {});
              }}
            >
              {t('settings.world.now')}
            </button>
          )}
          <Select<number> fit value={days} onChange={onChange} options={WORLD_WATCH_DAYS.map((d) => ({ value: d, label: t(`settings.world.${d}`) }))} />
        </div>
        {state && <span role="status" className="text-caption text-[var(--color-fg-dim)]">{state}</span>}
      </div>
    </Row>
  );
}

function Row({ label, hint, stacked, children }: { label: string; hint?: string; stacked?: boolean; children: React.ReactNode }) {
  return (
    <div data-setting={stacked ? 'below' : 'beside'} className={clsx(!stacked && 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2')}>
      <div className={clsx('min-w-0', stacked ? 'mb-2.5' : 'flex-1 basis-48')}>
        <div className="text-body font-medium">{label}</div>
        {hint && <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Segments<T extends string>({ value, onChange, options }: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode; font?: Exclude<Typeface, 'look'> }[];
}) {
  return (
    <div role="radiogroup" className="flex w-fit flex-wrap gap-0.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          style={o.font ? { fontFamily: `var(--app-font-${o.font})` } : undefined}
          className={clsx(
            'flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-label transition-colors',
            value === o.value
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
              : 'border-transparent text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
