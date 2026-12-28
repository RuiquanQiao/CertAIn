import { tip } from '@/components/ui/tip';
import { useRef, useState } from 'react';
import clsx from 'clsx';
import { Check, Coffee, Languages, Leaf, Monitor, Moon, Sun } from 'lucide-react';
import { ALWAYS_ON, MODULES, modulePitch, normaliseViews } from '@/lib/modules';
import type {
  AppPrefs,
  FontFamily,
  FontSize,
  Language,
  WeekStartDay,
} from '@/types/prefs';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { DEMO } from '@/demo/demo';
import { AiSection } from './AiSection';
import { LibrarySection } from './library/LibrarySection';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { exportPrefs, importPrefs } from '@/lib/prefsVault';

export function SettingsModal({
  open,
  prefs,
  onChange,
  onReset,
  onClose,
  onAskAgent,
  onReplayOnboarding,
}: {
  open: boolean;
  prefs: AppPrefs;
  onChange: (patch: Partial<AppPrefs>) => void;
  onReset: () => void;
  onClose: () => void;
  /** Hand a message to the assistant (opens it with the text ready to send). */
  onAskAgent?: (text: string) => void;
  /** Go through the first-run setup again (the current sidebar is kept and
   *  can be put back from the welcome card). */
  onReplayOnboarding?: () => void;
}) {
  const t = useT();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [note, setNote] = useState<string | null>(null);

  /** Hand the user a file. Built from a Blob URL so nothing leaves the machine. */
  const doExport = () => {
    const blob = new Blob([JSON.stringify(exportPrefs(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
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

  return (
    <Modal open={open} title={t('settings.title')} onClose={onClose}>
      <div className="px-5 py-4 space-y-5">
        {!DEMO && (
          <Section label={t('library.title')}>
            <LibrarySection />
          </Section>
        )}

        {!DEMO && (
          <Section label={t('ai.title')}>
            <AiSection />
          </Section>
        )}

        {/* Language */}
        <Section label={t('settings.language')}>
          <SegmentRow<Language>
            value={prefs.language}
            onChange={(v) => onChange({ language: v })}
            options={[
              { value: 'zh', label: t('settings.language.zh'), icon: <Languages size={12} /> },
              { value: 'en', label: t('settings.language.en'), icon: <Languages size={12} /> },
            ]}
          />
        </Section>

        {/* Theme */}
        <Section label={t('settings.theme')}>
          <div className="grid grid-cols-5 gap-1.5">
            <ThemeChoice
              active={prefs.theme === 'light'}
              onClick={() => onChange({ theme: 'light' })}
              icon={<Sun size={14} />}
              label={t('settings.theme.light')}
            />
            <ThemeChoice
              active={prefs.theme === 'dark'}
              onClick={() => onChange({ theme: 'dark' })}
              icon={<Moon size={14} />}
              label={t('settings.theme.dark')}
            />
            <ThemeChoice
              active={prefs.theme === 'sepia'}
              onClick={() => onChange({ theme: 'sepia' })}
              icon={<Coffee size={14} />}
              label={t('settings.theme.sepia')}
            />
            <ThemeChoice
              active={prefs.theme === 'mint'}
              onClick={() => onChange({ theme: 'mint' })}
              icon={<Leaf size={14} />}
              label={t('settings.theme.mint')}
            />
            <ThemeChoice
              active={prefs.theme === 'system'}
              onClick={() => onChange({ theme: 'system' })}
              icon={<Monitor size={14} />}
              label={t('settings.theme.system')}
            />
          </div>
        </Section>

        {/* Font family */}
        <Section label={t('settings.font')}>
          <SegmentRow<FontFamily>
            value={prefs.font}
            onChange={(v) => onChange({ font: v })}
            options={[
              { value: 'sans', label: t('settings.font.sans'), sample: 'Aa 中', font: 'sans' },
              { value: 'serif', label: t('settings.font.serif'), sample: 'Aa 中', font: 'serif' },
              { value: 'mono', label: t('settings.font.mono'), sample: 'Aa 中', font: 'mono' },
            ]}
          />
        </Section>

        {/* Font size */}
        <Section label={t('settings.fontSize')}>
          <SegmentRow<FontSize>
            value={prefs.fontSize}
            onChange={(v) => onChange({ fontSize: v })}
            options={[
              { value: 'sm', label: t('settings.fontSize.sm') },
              { value: 'md', label: t('settings.fontSize.md') },
              { value: 'lg', label: t('settings.fontSize.lg') },
            ]}
          />
        </Section>

        {/* Week start day */}
        <Section label={t('settings.weekStart')}>
          <WeekStartPicker
            value={prefs.weekStartsOn}
            onChange={(v) => onChange({ weekStartsOn: v })}
          />
        </Section>

        {/* When Today turns over (lib/today.ts) */}
        <Section label={t('settings.dayStart')}>
          <Select<number>
            value={prefs.dayStartHour}
            onChange={(v) => onChange({ dayStartHour: v })}
            options={Array.from({ length: 13 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }))}
          />
        </Section>

        {/* Modules (docs/ai-agent.md C0): which views this user has. Off only
         *  hides a view — its data stays. The assistant is always on. */}
        <Section label={t('settings.modules')}>
          <div className="grid grid-cols-2 gap-1.5">
            {MODULES.map((m) => {
              const on = prefs.modules.views.includes(m.key);
              const locked = ALWAYS_ON.has(m.key);
              return (
                <button
                  key={m.key}
                  disabled={locked}
                  onClick={() =>
                    onChange({
                      modules: {
                        views: normaliseViews(
                          on ? prefs.modules.views.filter((v) => v !== m.key) : [...prefs.modules.views, m.key],
                        ),
                      },
                    })
                  }
                  {...tip(modulePitch(m, prefs.language))}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-label transition-colors disabled:opacity-60',
                    on
                      ? 'border-[var(--color-accent)]/50 bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
                      : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                  )}
                >
                  <span
                    className={clsx(
                      'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
                      on ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-white' : 'border-[var(--color-border)]',
                    )}
                  >
                    {on && <Check size={10} strokeWidth={3} />}
                  </span>
                  {t(m.labelKey)}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-caption leading-snug text-[var(--color-fg-dim)]">{t('settings.modules.hint')}</p>
          {onAskAgent && (
            <button
              onClick={() => onAskAgent(t('settings.modules.askText'))}
              className="mt-1.5 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              {t('settings.modules.ask')}
            </button>
          )}
          {onReplayOnboarding && (
            <button
              onClick={onReplayOnboarding}
              {...tip(t('settings.modules.replayHint'))}
              className="ml-1.5 mt-1.5 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              {t('settings.modules.replay')}
            </button>
          )}
        </Section>

        {/* The League-of-Legends layer: match clock, KDA, ranked climb.
         *  Hiding never deletes — the data stays and comes back on "on". */}
        <Section label={t('settings.gamification')}>
          <SegmentRow<'on' | 'off'>
            value={prefs.gamification ? 'on' : 'off'}
            onChange={(v) => onChange({ gamification: v === 'on' })}
            options={[
              { value: 'on', label: t('settings.gamification.on') },
              { value: 'off', label: t('settings.gamification.off') },
            ]}
          />
          <p className="mt-1.5 text-caption leading-snug text-[var(--color-fg-dim)]">
            {t('settings.gamification.hint')}
          </p>
        </Section>

        {/* When the assistant calls a goal "falling behind" (C4 / C5). */}
        <Section label={t('settings.daily.title')}>
          {(
            [
              ['deviationDays', 1, 60],
              ['paceDays', 1, 90],
            ] as const
          ).map(([key, min, max]) => (
            <div key={key} className="mt-1.5 flex items-center gap-2 text-label text-[var(--color-fg-dim)]">
              <span className="flex-1">{t(`settings.daily.${key}`)}</span>
              <input
                type="number"
                min={min}
                max={max}
                defaultValue={prefs.daily[key]}
                key={`${key}:${prefs.daily[key]}`}
                onBlur={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (!Number.isFinite(n)) return;
                  const v = Math.min(max, Math.max(min, n));
                  if (v !== prefs.daily[key]) onChange({ daily: { ...prefs.daily, [key]: v } });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
                }}
                className="w-16 rounded border border-[var(--color-border)] bg-transparent px-1.5 py-0.5 text-right tabular-nums text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
              />
            </div>
          ))}
        </Section>

        {/* Backup: export / import every stored preference */}
        <Section label={t('settings.backup')}>
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <button
                onClick={doExport}
                className="flex-1 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              >
                {t('settings.export')}
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                className="flex-1 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              >
                {t('settings.import')}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => void doImport(e.target.files?.[0])}
              />
            </div>
            {note && <div className="text-micro text-[var(--color-fg-dim)]">{note}</div>}
            <div className="text-micro leading-snug text-[var(--color-fg-dim)]/80">
              {t('settings.backupHint')}
            </div>
          </div>
        </Section>

        {/* Footer actions */}
        <div className="pt-2 flex justify-end">
          <button
            onClick={onReset}
            className="text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] px-2 py-1 rounded hover:bg-[var(--color-bg-hover)]"
          >
            {t('settings.reset')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Picks which weekday is "day 1". Affects the date picker grid + every
 *  week-anchored view (Calendar, Time Blocks, Timeline, Graph).
 *
 *  Uses the app's own <Select>, not a native one: a native `<select>`'s open
 *  list is drawn by Windows itself, so it arrived as grey system chrome in the
 *  middle of a themed settings modal no matter how the closed box was styled. */
function WeekStartPicker({
  value,
  onChange,
}: {
  value: WeekStartDay;
  onChange: (v: WeekStartDay) => void;
}) {
  const t = useT();
  const sundayFirst = t('datepicker.weekdays').split(',');
  const days: WeekStartDay[] = [0, 1, 2, 3, 4, 5, 6];
  return (
    <Select<WeekStartDay>
      value={value}
      onChange={onChange}
      // "一" alone reads as a dash; the option says 周一 / Mon.
      options={days.map((d) => ({ value: d, label: t('settings.weekStart.day', { d: sundayFirst[d] ?? String(d) }) }))}
    />
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)] mb-2">
        {label}
      </div>
      {children}
    </div>
  );
}

function ThemeChoice({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      {...tip(label)}
      className={clsx(
        'inline-flex flex-col items-center justify-center gap-1 rounded-md border px-1 py-2 text-caption transition-all min-w-0',
        active
          ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
          : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:border-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
      )}
    >
      {icon}
      <span className="truncate w-full text-center">{label}</span>
    </button>
  );
}

interface SegOption<T extends string> {
  value: T;
  label: string;
  sample?: string;
  /** If set, the sample text renders in the named app font stack so each
   *  preview shows itself in *its own* font, independent of the current
   *  active body font. */
  font?: 'sans' | 'serif' | 'mono';
  icon?: React.ReactNode;
}

function SegmentRow<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: SegOption<T>[];
}) {
  return (
    <div className="flex gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'flex-1 rounded-md border px-3 py-2 text-label transition-all flex flex-col items-center gap-1',
            value === o.value
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
              : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:border-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
          )}
        >
          <span className="inline-flex items-center gap-1">
            {o.icon}
            {o.label}
          </span>
          {o.sample && (
            <span
              className="text-heading text-[var(--color-fg)]"
              style={o.font ? { fontFamily: `var(--app-font-${o.font})` } : undefined}
            >
              {o.sample}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
