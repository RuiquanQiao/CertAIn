import type {
  AIEstimator,
  BiasStats,
  EstimateContext,
  EstimateResult,
} from './types';

const ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';

export class DeepSeekEstimator implements AIEstimator {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  isAvailable(): boolean {
    return !!this.apiKey;
  }

  async estimate(ctx: EstimateContext): Promise<EstimateResult> {
    if (!this.apiKey) {
      throw new Error('AI 未配置：缺少 DEEPSEEK API key（请在 .env.local 设置 VITE_DEEPSEEK_API_KEY）');
    }

    const systemPrompt = [
      '你是一个个人生产力工具的时间估算助手。',
      '根据任务信息和用户最近的「估算 vs 实际」历史，预测这个任务需要多少分钟。',
      '关键要求：',
      '1. 注意用户的估算偏差（是否系统性低估/高估），并加以校准',
      '2. 任务描述模糊或无历史数据时，给出合理且偏保守的估计',
      '3. 用一两句中文说明判断依据，如果做了偏差校准要明确说出来',
      '4. 严格只输出一个 JSON 对象，不要任何额外文字或 markdown 代码块',
    ].join('\n');

    const userPrompt = buildUserPrompt(ctx);

    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          // Note: not all DeepSeek models accept response_format. We rely on
          // the system prompt being strict about JSON and the parser below
          // tolerating code fences.
          temperature: 0.3,
          max_tokens: 400,
        }),
      });
    } catch (e) {
      throw new Error(
        `调用 DeepSeek 失败（网络错误）：${e instanceof Error ? e.message : String(e)}`,
      );
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`DeepSeek ${res.status}: ${body.slice(0, 240) || res.statusText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      const truncated = JSON.stringify(data).slice(0, 240);
      throw new Error(`DeepSeek 返回为空: ${truncated}`);
    }

    let parsed: { estimateMinutes?: unknown; rationale?: unknown };
    try {
      parsed = JSON.parse(extractJsonObject(content));
    } catch {
      throw new Error(`AI 返回的不是合法 JSON: ${content.slice(0, 200)}…`);
    }

    const minutesRaw = Number(parsed.estimateMinutes);
    if (!Number.isFinite(minutesRaw) || minutesRaw <= 0) {
      throw new Error(`AI 估时无效: ${JSON.stringify(parsed.estimateMinutes)}`);
    }
    const minutes = Math.max(1, Math.round(minutesRaw));
    const rationale = String(parsed.rationale ?? '').trim() || '（无说明）';
    return { minutes, rationale };
  }
}

function buildUserPrompt(ctx: EstimateContext): string {
  const lines: string[] = [];
  lines.push(`任务标题: ${ctx.task.title}`);
  if (ctx.task.description) lines.push(`任务描述: ${ctx.task.description}`);
  if (ctx.task.currentEstimateMin !== undefined) {
    lines.push(`用户当前估时: ${ctx.task.currentEstimateMin} 分钟（仅供参考，可推翻）`);
  }
  lines.push('');

  // ——— Estimation skill panel ———
  lines.push('=== 用户估算能力档案 ===');
  if (ctx.bias.lifetime.sampleCount === 0) {
    lines.push('（无历史数据；按任务本身合理保守估）');
  } else {
    lines.push(`过往全部 ${ctx.bias.lifetime.sampleCount} 个任务：${describeBias(ctx.bias.lifetime)}`);
    if (ctx.bias.recent.sampleCount > 0 && ctx.bias.recent.sampleCount < ctx.bias.lifetime.sampleCount) {
      lines.push(`最近 ${ctx.bias.recent.sampleCount} 个任务：${describeBias(ctx.bias.recent)}`);
    }
    if (ctx.bias.trend) {
      lines.push(`⚖ 趋势：${ctx.bias.trend}`);
    }
  }
  lines.push('');

  // ——— Concrete recent tasks ———
  lines.push('=== 最近若干任务的估 vs 实 ===');
  if (ctx.history.length === 0) {
    lines.push('（无）');
  } else {
    for (let i = 0; i < ctx.history.length; i++) {
      const h = ctx.history[i]!;
      const diffPct = h.estimateMin > 0
        ? Math.round(((h.actualMin - h.estimateMin) / h.estimateMin) * 100)
        : 0;
      const sign = diffPct >= 0 ? '+' : '';
      lines.push(
        `${i + 1}. 「${h.title}」估 ${h.estimateMin}m / 实 ${h.actualMin}m (${sign}${diffPct}%)`,
      );
    }
  }
  lines.push('');
  lines.push(
    '请综合上述档案给出本任务的分钟估时。' +
      '如果"趋势"显示用户在进步，可更信任最近的数据；如果在退步，更多参考过往整体偏差。',
  );
  lines.push('返回严格 JSON: {"estimateMinutes": <正整数, 分钟>, "rationale": "<1-2 句中文，必须提到你如何使用偏差/趋势校准>"}');
  return lines.join('\n');
}

function describeBias(b: BiasStats): string {
  const sign = b.avgRatio >= 1 ? '+' : '';
  const direction =
    b.avgRatio > 1.05 ? '系统性低估' : b.avgRatio < 0.95 ? '系统性高估' : '基本无偏';
  const overrunMag = b.avgOverrunMagnitude > 0
    ? `（超时时平均超 ${Math.round(b.avgOverrunMagnitude * 100)}%）`
    : '';
  return `平均偏差 ${sign}${Math.round((b.avgRatio - 1) * 100)}%（${direction}）、延期率 ${Math.round(b.overrunRate * 100)}%${overrunMag}`;
}

function extractJsonObject(s: string): string {
  // 1) Strip markdown code fence if present
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const stripped = fenced ? fenced[1]!.trim() : s.trim();
  // 2) Find the outermost {...} so we ignore any prose around it
  const first = stripped.indexOf('{');
  const last = stripped.lastIndexOf('}');
  if (first === -1 || last === -1 || last < first) return stripped;
  return stripped.slice(first, last + 1);
}
