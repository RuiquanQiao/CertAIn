import { useState } from 'react';
import { rememberHere, setPassword, passwordFits, useDiary } from '@/lib/diary/diary';
import { setInboxDir, useInbox } from '@/lib/diary/inbox';
import { hasFolders } from '@/lib/library/native';
import { useT } from '@/lib/i18n';
import { FolderPicker } from '../library/FolderPicker';
import { Modal } from '../ui/Modal';
import { Switch } from '../ui/Switch';
import { OUTLINE, PRIMARY, PasswordField, QUIET } from './parts';

export function DiarySettings({ onClose }: { onClose: () => void }) {
  const t = useT();
  const d = useDiary();
  const inbox = useInbox();
  const dir = inbox.slice(1);
  const [picking, setPicking] = useState(false);
  const [form, setForm] = useState(false);
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [note, setNote] = useState('');
  const save = async () => {
    if (pw.length < 8) return setNote('short');
    if (pw !== again) return setNote('differ');
    if (d.protected && !(await passwordFits(old))) return setNote('wrong');
    await setPassword(pw, d.remembered);
    setForm(false);
    setOld('');
    setPw('');
    setAgain('');
    setNote('changed');
  };
  if (picking)
    return (
      <FolderPicker
        mode="place"
        title={t('diary.inbox.pick')}
        start={dir}
        onClose={() => setPicking(false)}
        onPick={(p) => {
          setInboxDir(p);
          setPicking(false);
        }}
      />
    );
  return (
    <Modal open title={t('diary.settings')} onClose={onClose} widthClass="w-[520px]">
      <div className="flex flex-col gap-3 overflow-y-auto p-5 text-body" data-diary-settings>
        <p>{t(d.protected ? 'diary.settings.protected' : 'diary.settings.plain')}</p>
        {d.protected && (
          <div className="flex items-center justify-between gap-3">
            <span>{t('diary.remember')}</span>
            <Switch on={d.remembered} onChange={(on) => void rememberHere(on)} label={t('diary.remember')} />
          </div>
        )}
        {form ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {d.protected && <PasswordField label={t('diary.password.old')} value={old} onChange={setOld} autoFocus />}
            <PasswordField label={t('diary.password.new')} value={pw} onChange={setPw} autoFocus={!d.protected} />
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
        ) : (
          <button className={`${OUTLINE} self-start`} onClick={() => (setForm(true), setNote(''))}>
            {t(d.protected ? 'diary.password.change' : 'diary.password.set')}
          </button>
        )}
        {note && <p role="status" className="text-label text-[var(--color-fg-dim)]">{t(`diary.password.${note}`)}</p>}

        <h3 className="mt-3 border-t border-[var(--color-border)] pt-4 font-medium">{t('diary.inbox')}</h3>
        {hasFolders() ? (
          <>
            <p className="text-[var(--color-fg-dim)]">{t('diary.inbox.how')}</p>
            <p className="text-[var(--color-fg-dim)]">{t('diary.inbox.iphone')}</p>
            {dir && <p className="rounded-md bg-[var(--color-bg)] px-3 py-2 text-label [overflow-wrap:anywhere]">{dir}</p>}
            {inbox.startsWith('!') && <p role="alert" className="text-label text-[var(--color-blocked)]">{t('diary.inbox.failed')}</p>}
            <div className="flex gap-2">
              <button className={dir ? OUTLINE : PRIMARY} onClick={() => setPicking(true)}>
                {t(dir ? 'diary.inbox.change' : 'diary.inbox.pick')}
              </button>
              {dir && (
                <button className={QUIET} onClick={() => setInboxDir('')}>
                  {t('diary.inbox.off')}
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="text-[var(--color-fg-dim)]">{t('diary.inbox.desktop')}</p>
        )}
      </div>
    </Modal>
  );
}
