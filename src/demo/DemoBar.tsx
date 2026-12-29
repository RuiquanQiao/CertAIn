import { RotateCcw } from 'lucide-react';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { resetDemo } from './demo';
import { ICON } from '@/lib/iconSize';

const TEXT = {
  en: {
    note: 'Live demo: the real CertAIn running in your browser, with made-up data. Your changes are saved on this device only. The AI assistant is available in the desktop app with your own API key.',
    reset: 'Reset demo',
    resetTitle: 'Reset the demo?',
    resetMessage: 'Every change you made in this demo will be discarded and the sample data restored.',
    get: 'Get CertAIn',
  },
  zh: {
    note: '在线演示：在浏览器中运行的真实 CertAIn，数据均为虚构，所做修改仅保存在本设备上。AI 助手需在桌面版中配置 API 密钥后使用。',
    reset: '重置演示',
    resetTitle: '重置演示？',
    resetMessage: '您在演示中所做的全部修改将被清除，并恢复示例数据。',
    get: '获取 CertAIn',
  },
};

/** The strip above the app in the website demo build (src/demo/demo.ts). */
export function DemoBar() {
  const { prefs } = useAppPrefs();
  const confirm = useConfirm();
  const s = TEXT[prefs.language === 'zh' ? 'zh' : 'en'];
  const site = prefs.language === 'zh' ? '../zh/' : '../';

  const onReset = async () => {
    if (await confirm({ title: s.resetTitle, message: s.resetMessage, confirmLabel: s.reset, danger: true })) resetDemo();
  };

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-1.5 text-label text-[var(--color-fg-dim)]">
      <span className="min-w-0 flex-1 leading-snug">{s.note}</span>
      <button
        type="button"
        onClick={onReset}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-0.5 text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
      >
        <RotateCcw size={ICON.sm} />
        {s.reset}
      </button>
      <a
        href={site}
        target="_top"
        className="shrink-0 rounded-md bg-[#b07924] px-2 py-0.5 font-medium text-white hover:bg-[#8a5d16]"
      >
        {s.get}
      </a>
    </div>
  );
}
