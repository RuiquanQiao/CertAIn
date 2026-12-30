import { useState } from 'react';
import { passwordFits, sealAll, setMethod, setPassword, useDiary } from '@/lib/diary/diary';
import type { Method } from '@/lib/diary/presence';
import { useT } from '@/lib/i18n';
import { Modal } from '../ui/Modal';
import { Choice, OUTLINE, PRIMARY, PasswordField, QUIET } from './parts';
import { methods } from './Unlock';

/** Opened once the diary is unlocked, so nothing here has to ask again, except
 *  for the old password before a new one. */
export function DiarySettings({ onProtect, onClose }: { onProtect: () => void; onClose: () => void }) {
  const t = useT();
  const d = useDiary();
  const [form, setForm] = useState(false);
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const during = async (what: () => Promise<void>) => {
    setBusy(true);
    setNote('');
    await what().catch(() => setNote('diary.presence.cancelled'));
    setBusy(false);
  };
  const save = async () => {
    if (pw.length < 8) return setNote('diary.password.short');
    if (pw !== again) return setNote('diary.password.differ');
    if (!(await passwordFits(old))) return setNote('diary.password.wrong');
    await setPassword(pw);
    setForm(false);
    setOld('');
    setPw('');
    setAgain('');
    setNote('diary.password.changed');
  };
  return (
    <Modal open title={t('diary.settings')} onClose={onClose} widthClass="w-[460px]">
      <div className="flex flex-col gap-4 overflow-y-auto p-5 text-body" data-diary-settings>
        <Choice<'one' | 'all'>
          label={t('diary.scope')}
          value={d.all ? 'all' : 'one'}
          disabled={busy}
          onChange={(v) => (d.hasLock ? void during(() => sealAll(v === 'all')) : onProtect())}
          options={(['one', 'all'] as const).map((v) => ({ value: v, label: t(`diary.scope.${v}`), about: t(`diary.scope.${v}.about`) }))}
        />
        {d.hasLock && (
          <Choice<Method> label={t('diary.method')} value={d.method} disabled={busy} onChange={(m) => void during(() => setMethod(m, t('diary.presence.reason')))} options={methods(t, d.presence)} />
        )}
        {d.hasLock && !form && (
          <button className={`${OUTLINE} self-start`} onClick={() => (setForm(true), setNote(''))}>
            {t('diary.password.change')}
          </button>
        )}
        {form && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <PasswordField label={t('diary.password.old')} value={old} onChange={setOld} autoFocus />
            <PasswordField label={t('diary.password.new')} value={pw} onChange={setPw} />
            <PasswordField label={t('diary.password.again')} value={again} onChange={setAgain} />
            <div className="flex justify-end gap-2">
              <button type="button" className={QUIET} onClick={() => setForm(false)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className={PRIMARY}>
                {t('common.save')}
              </button>
            </div>
          </form>
        )}
        {note && <p role="status" className="text-label">{t(note)}</p>}
        <p className="text-label text-[var(--color-fg-dim)]">{t('diary.settings.copies')}</p>
      </div>
    </Modal>
  );
}
