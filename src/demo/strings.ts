/**
 * Strings that read differently in the website demo (src/demo/). The desktop
 * app tells a developer which env variable to set; a website visitor needs to
 * know the assistant lives in the desktop app instead.
 */
export const DEMO_STRINGS: Record<string, { zh: string; en: string }> = {
  'agent.notConfigured': {
    zh: '在线演示不包含 AI 助手。请安装桌面版，并配置您自己的 AI 服务商 API 密钥后使用。',
    en: 'The online demo does not include the AI assistant. Install the desktop app and add your own AI provider API key to use it.',
  },
  'agent.placeholderDisabled': {
    zh: 'AI 助手仅在桌面版中提供',
    en: 'The AI assistant is available in the desktop app',
  },
  'detail.ai.titleUnavailable': {
    zh: 'AI 功能仅在桌面版中提供',
    en: 'AI features are available in the desktop app',
  },
};
