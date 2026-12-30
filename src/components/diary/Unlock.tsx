import { useEffect, useRef, useState } from 'react';
import { sealAll, setMethod, setPassword, unlock, unlockBySystem, useDiary } from '@/lib/diary/diary';
import { PresenceError, type Method, type PresenceKind } from '@/lib/diary/presence';
import { useT } from '@/lib/i18n';
import { Modal } from '../ui/Modal';
import { Choice, PRIMARY, PasswordField, QUIET } from './parts';

export const methods = (t: ReturnType<typeof useT>, presence: PresenceKind | null): { value: Method; label: string; about?: string }[] => [
  ...(presence ? [{ value: 'system' as const, label: t(`diary.method.${presence}`), about: t(`diary.method.${presence}.about`) }] : []),
  { value: 'password', label: t('diary.method.password') },
  { value: 'auto', label: t('diary.method.auto'), about: t('diary.method.auto.about') },
];

/** The system's check when it was chosen, with the password always beside it. */
export function UnlockForm({ onDone }: { onDone?: () => void }) {
  const t = useT();
  const d = useDiary();
  const system = d.method === 'system' ? (d.presence ?? null) : null;
  const [typing, setTyping] = useState(!system);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Each time the diary's tab is returned to, not only the first: Enter opens it.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector<HTMLElement>(typing ? 'input' : 'button')?.focus(), [typing]);
  const attempt = async (how: () => Promise<string>) => {
    setBusy(true);
    setError('');
    const wrong = await how().catch((e: unknown) => {
      const called = e instanceof PresenceError && e.code === 'cancelled';
      if (!called) setTyping(true);
      return called ? 'diary.presence.cancelled' : 'diary.presence.failed';
    });
    setBusy(false);
    if (wrong) setError(wrong);
    else onDone?.();
  };
  return (
    <form
      ref={form}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pw) void attempt(async () => ((await unlock(pw)) ? '' : 'diary.password.wrong'));
      }}
    >
      {system && (
        <button type="button" disabled={busy} className={PRIMARY} onClick={() => void attempt(() => unlockBySystem(t('diary.presence.reason')).then(() => ''))}>
          {t(`diary.unlock.${system}`)}
        </button>
      )}
      {typing ? (
        <>
          <PasswordField label={t('diary.password')} value={pw} onChange={setPw} />
          <button type="submit" disabled={busy || !pw} className={system ? QUIET : PRIMARY}>
            {t('diary.unlock')}
          </button>
        </>
      ) : (
        <button type="button" className={QUIET} onClick={() => setTyping(true)}>
          {t('diary.unlock.password')}
        </button>
      )}
      {error && <p role="alert" className="text-label text-[var(--color-blocked)]">{t(error)}</p>}
    </form>
  );
}

export function UnlockDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <Modal open title={t('diary.unlock.title')} onClose={onClose} widthClass="w-[360px]">
      <div className="p-5" data-diary-unlock>
        <UnlockForm onDone={onDone} />
      </div>
    </Modal>
  );
}

/** The first time something is to be sealed. `onDone` says whether it is the
 *  whole diary, and whether the system's check still has to be set up. */
export function ProtectDialog({ whole, onDone, onClose }: { whole: boolean; onDone: (result: { all: boolean; note?: string }) => void; onClose: () => void }) {
  const t = useT();
  const d = useDiary();
  const [scope, setScope] = useState<'one' | 'all'>(whole ? 'all' : 'one');
  const [method, choose] = useState<Method>(d.presence ? 'system' : 'password');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (pw.length < 8) return setError('short');
    if (pw !== again) return setError('differ');
    setBusy(true);
    await setPassword(pw);
    if (scope === 'all') await sealAll(true);
    // Sealed either way: calling off the system's check only leaves the password.
    const set = method === 'password' || (await setMethod(method, t('diary.presence.reason')).then(() => true, () => false));
    onDone({ all: scope === 'all', ...(set ? {} : { note: t('diary.presence.notSet') }) });
  };
  return (
    <Modal open title={t('diary.protect.title')} onClose={onClose} widthClass="w-[460px]">
      <form
        className="flex flex-col gap-4 overflow-y-auto p-5"
        data-diary-protect
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="text-label text-[var(--color-fg-dim)]">{t('diary.protect.body')}</p>
        <div className="flex flex-col gap-2">
          <PasswordField label={t('diary.password')} value={pw} onChange={setPw} autoFocus />
          <PasswordField label={t('diary.password.again')} value={again} onChange={setAgain} />
        </div>
        <Choice label={t('diary.scope')} value={scope} onChange={setScope} options={(['one', 'all'] as const).map((v) => ({ value: v, label: t(`diary.scope.${v}`), about: t(`diary.scope.${v}.about`) }))} />
        <Choice label={t('diary.method')} value={method} onChange={choose} options={methods(t, d.presence)} />
        {error && <p role="alert" className="text-label text-[var(--color-blocked)]">{t(`diary.password.${error}`)}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={QUIET} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy || !pw} className={PRIMARY}>
            {t('diary.password.set')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
