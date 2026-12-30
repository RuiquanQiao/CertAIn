import { JUDGED, type Judged, type Tags } from './facets';

/**
 * Sources ready to be watched (docs/ai-agent.md 2.14), so that nobody has to
 * know where news comes from first. The assistant picks from these for the
 * user's fields; the rest can be switched on by hand. Mostly first-hand:
 * those who release, build or measure the thing; the few that are not say so.
 *
 * `sources.live.test.ts` asks every one of them. An address that needs a
 * sign-in, or shows nothing without running scripts, has no place here.
 */
export interface Shelved {
  name: string;
  /** What it is like (facets.ts). */
  tags: Required<Tags>;
  url: string;
  /** The page a person would open, where `url` is a feed. */
  home?: string;
  why: { zh: string; en: string };
}
const SIDES = Object.keys(JUDGED) as Judged[];
/** `tags`: a value for each side, in the order of JUDGED. */
const s = (name: string, tags: string, url: string, zh: string, en: string, home?: string): Shelved => ({
  name, url, why: { zh, en }, ...(home ? { home } : {}), tags: Object.fromEntries(tags.split(' ').map((v, i) => [SIDES[i], v])) as Required<Tags>,
});

export const SHELF: Shelved[] = [
  s('OpenAI News', 'models official own news short fast en', 'https://openai.com/news/rss.xml', '模型与产品的正式发布', 'Releases of models and products', 'https://openai.com/news/'),
  s('Anthropic News', 'models official own news short fast en', 'https://www.anthropic.com/news', '模型与产品的正式发布', 'Releases of models and products'),
  s('Anthropic Engineering', 'agents official own article long lasting en', 'https://www.anthropic.com/engineering', '构建智能体的做法，由开发者撰写', 'How agents are built, by those who build them'),
  s('Google DeepMind', 'models official own news short fast en', 'https://deepmind.google/blog/rss.xml', '模型与研究的正式发布', 'Releases of models and research', 'https://deepmind.google/blog/'),
  s('Mistral AI', 'models official own news short fast en', 'https://mistral.ai/news', '开放权重模型的发布', 'Releases of open-weight models'),
  s('DeepSeek API', 'models official own release glance fast en', 'https://api-docs.deepseek.com/updates', '模型与接口的变更', 'Changes to models and the API'),
  s('Hugging Face', 'models official mixed article long fast en', 'https://huggingface.co/blog/feed.xml', '开源模型与工具', 'Open models and tools', 'https://huggingface.co/blog'),
  s('Simon Willison', 'agents maker independent article short fast en', 'https://simonwillison.net/atom/everything/', '亲自试用每个新模型和工具，并写明过程', 'Tries each new model and tool, and shows how', 'https://simonwillison.net/'),
  s('Latent Space', 'agents analyst mixed talk long fast en', 'https://www.latent.space/feed', '面向 AI 工程师的访谈与分析', 'Interviews and analysis for AI engineers', 'https://www.latent.space/'),
  s('Interconnects', 'models researcher independent article long lasting en', 'https://www.interconnects.ai/feed', '开放模型及其训练方法', 'Open models and how they are trained', 'https://www.interconnects.ai/'),
  s('Import AI', 'models analyst own article long fast en', 'https://importai.substack.com/feed', '每周挑选数篇论文并说明意义', 'A few papers a week, and why they matter', 'https://importai.substack.com/'),
  s('Ahead of AI', 'models researcher independent article long lasting en', 'https://magazine.sebastianraschka.com/feed', '图解模型原理', 'How models work, with diagrams', 'https://magazine.sebastianraschka.com/'),
  s("Lil'Log", 'models researcher independent article long lasting en', 'https://lilianweng.github.io/index.xml', '单一主题的长篇综述', 'Long surveys of one topic', 'https://lilianweng.github.io/'),
  s('Andrej Karpathy', 'models maker independent article long lasting en', 'https://karpathy.bearblog.dev/feed/', '对行业走向的个人判断，更新较少', 'Views on where the field is going; rare', 'https://karpathy.bearblog.dev/blog/'),
  s('Dwarkesh Podcast', 'business analyst independent talk long lasting en', 'https://www.dwarkesh.com/feed', '对研究者与创业者的长访谈', 'Long interviews with researchers and founders', 'https://www.dwarkesh.com/'),
  s('SemiAnalysis', 'compute analyst independent article long fast en', 'https://newsletter.semianalysis.com/feed', '芯片、数据中心与成本', 'Chips, data centres and costs', 'https://newsletter.semianalysis.com/'),
  s('Claude Code', 'agents official own release glance fast en', 'https://github.com/anthropics/claude-code/releases.atom', '每个版本的变更', 'What changed in each version', 'https://github.com/anthropics/claude-code/releases'),
  s('Codex', 'agents official own release glance fast en', 'https://github.com/openai/codex/releases.atom', '每个版本的变更', 'What changed in each version', 'https://github.com/openai/codex/releases'),
  s('Model Context Protocol', 'agents official own release short lasting en', 'https://github.com/modelcontextprotocol/modelcontextprotocol/releases.atom', '智能体工具协议的修订', 'Revisions of the protocol for agent tools', 'https://github.com/modelcontextprotocol/modelcontextprotocol/releases'),
  s('LangGraph', 'agents official own release glance fast en', 'https://github.com/langchain-ai/langgraph/releases.atom', '每个版本的变更', 'What changed in each version', 'https://github.com/langchain-ai/langgraph/releases'),
  s('vLLM', 'compute official own release glance fast en', 'https://github.com/vllm-project/vllm/releases.atom', '每个版本的变更', 'What changed in each version', 'https://github.com/vllm-project/vllm/releases'),
  s('METR', 'models researcher independent paper long lasting en', 'https://metr.org/feed.xml', '独立测量 AI 能完成多长的任务', 'Measures how long a task AI can finish', 'https://metr.org/'),
  s('Epoch AI', 'compute researcher independent paper short lasting en', 'https://epochai.substack.com/feed', '算力、成本与能力的数据', 'Data on compute, cost and capability', 'https://epoch.ai/'),
  s('Google Research', 'science official own paper short lasting en', 'https://research.google/blog/rss/', '研究成果', 'Research results', 'https://research.google/blog/'),
  s('Berkeley AI Research', 'models researcher own paper long lasting en', 'https://bair.berkeley.edu/blog/feed.xml', '实验室成员介绍自己的论文', 'Lab members on their own papers', 'https://bair.berkeley.edu/blog/'),
  s('Alignment Forum', 'models hub mixed thread long lasting en', 'https://www.alignmentforum.org/feed.xml', '安全研究者的讨论，常有不同意见', 'Discussion among safety researchers, often critical', 'https://www.alignmentforum.org/'),
  s('科学空间', 'science researcher independent article long lasting zh', 'https://kexue.fm/feed', '模型背后的数学推导', 'The mathematics behind models, in Chinese', 'https://kexue.fm/'),
  s('GitHub Changelog', 'software official own release glance fast en', 'https://github.blog/changelog/feed/', '平台的逐日变更', 'Dated changes to the platform', 'https://github.blog/changelog/'),
  s('Tauri', 'software official own release glance fast en', 'https://github.com/tauri-apps/tauri/releases.atom', '桌面应用框架的版本', 'Versions of the desktop app framework', 'https://github.com/tauri-apps/tauri/releases'),
  s('React', 'software official own release short lasting en', 'https://react.dev/rss.xml', '版本发布与弃用说明', 'Releases and deprecations', 'https://react.dev/blog'),
  s('web.dev', 'software official mixed article short lasting en', 'https://web.dev/static/blog/feed.xml', '浏览器的新能力', 'What browsers can newly do', 'https://web.dev/blog'),
  s('Hacker News', 'software hub mixed thread short fast en', 'https://hnrss.org/best', '开发者当日讨论最多的内容', 'What developers discuss most', 'https://news.ycombinator.com/best'),
  s('Quanta Magazine', 'science media independent article long lasting en', 'https://www.quantamagazine.org/feed/', '数学、物理与生物的新成果', 'New results in mathematics, physics and biology', 'https://www.quantamagazine.org/'),
  s('Nature', 'science media mixed paper long lasting en', 'https://www.nature.com/nature.rss', '期刊新刊论文与新闻', 'New papers and news from the journal', 'https://www.nature.com/nature/'),
  s('Terence Tao', 'science maker independent article long lasting en', 'https://terrytao.wordpress.com/feed/', '数学研究，以及 AI 在其中的作用', 'Mathematics, and what AI does in it', 'https://terrytao.wordpress.com/'),
];
/** The one behind a source that is followed. */
export const onShelf = (x: { url: string; feed?: string }): Shelved | undefined => SHELF.find((s) => s.url === x.feed || s.url === x.url || s.home === x.url);
