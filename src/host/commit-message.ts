/**
 * 独立版「自动生成提交信息」：读取暂存区（staged）变更与近期提交主题，
 * 按用户配置的多模型优先级 fallback 链调用标准 OpenAI 兼容 /chat/completions 接口。
 */
import type { AiModelConfig, GitError } from '../core/types.ts'
import type { GitService } from './git-service.ts'

const DIFF_CAP_CHARS = 24000
const MESSAGE_CAP_CHARS = 2000
const TIMEOUT_MS = 60000
const REASON_CAP_CHARS = 160

export type GenerateCommitMessageResult =
  | { ok: true; message: string }
  | { ok: false; error: GitError }

export type GenerateEvent =
  | { type: 'attempt'; index: number; total: number; provider: string; model: string; reasoningEffort?: string }
  | { type: 'fallback'; index: number; total: number; provider: string; model: string; reason: string; detail?: string; nextProvider?: string; nextModel?: string }
  | { type: 'effort-retry'; index: number; provider: string; model: string; droppedEffort: string }
  | { type: 'result'; ok: boolean; message?: string; error?: GitError }

export type CommitLang = 'zh' | 'en'

export type GenerateEventListener = (event: GenerateEvent) => void | Promise<void>

const COMMON_RULES = [
  'Describe what the change actually does, not that files were edited. Never invent work that the diff does not show.',
  'Return ONLY the commit message as plain text: no quotes, no Markdown code fences, no explanation, no trailing commentary.',
  'Use a single line unless the change genuinely needs a body; if it does, separate the subject from the body with one blank line.',
]

export function buildCommitPrompts(
  lang: CommitLang,
  subjects: readonly string[],
  diff: string,
): { system: string; user: string } {
  if (lang === 'en') {
    const system = [
      'You write one git commit message for a staged change set.',
      'Write the commit subject description and any body strictly in concise English.',
      'Follow Conventional Commits prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and match only the prefix convention and granularity of the recent commit subjects you are given; always output in English even if recent commits are in another language.',
      ...COMMON_RULES,
    ].join('\n')
    const historyBlock = subjects.length > 0
      ? `Recent commit subjects in this repository (match prefix style and granularity; output strictly in English):\n${subjects.map((subject) => `- ${subject}`).join('\n')}`
      : 'This repository has no earlier commits to imitate.'
    return {
      system,
      user: [historyBlock, '', 'Staged changes (git diff --cached):', diff].join('\n'),
    }
  }

  const system = [
    'You write one git commit message for a staged change set.',
    'Write the commit subject description and any body strictly in Simplified Chinese (简体中文).',
    'Keep Conventional Commits type/scope prefixes (e.g. feat/fix/refactor/docs/chore/style/perf/test/build) and technical identifiers or file paths in English as standard: `<type>(<scope>): <简体中文描述>` or `<type>: <简体中文描述>`.',
    'Match only the prefix convention and granularity of the recent commit subjects you are given; DO NOT imitate their language if they are in English—always write the description in Simplified Chinese.',
    ...COMMON_RULES,
  ].join('\n')
  const historyBlock = subjects.length > 0
    ? `最近提交参考（仅参照类型前缀与粒度，禁止模仿英文，描述必须使用简体中文）：\n${subjects.map((subject) => `- ${subject}`).join('\n')}`
    : '当前仓库尚无历史提交记录。'
  return {
    system,
    user: [
      historyBlock,
      '',
      'Output language requirement: Simplified Chinese (简体中文), e.g. `feat(ui): 优化提交列表宽度拖拽`.',
      '',
      '已暂存变更（git diff --cached）：',
      diff,
    ].join('\n'),
  }
}

function cleanMessage(raw: string): string {
  let text = raw.trim()
  const fence = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text)
  if (fence !== null) text = fence[1]!.trim()
  text = text.replace(/^["'“”‘’`]+/u, '').replace(/["'“”‘’`]+$/u, '')
  return text.slice(0, MESSAGE_CAP_CHARS).trim()
}

export function isEffortRejection(message: string): boolean {
  return /reasoning effort|reasoning_effort|thinking level/i.test(message)
    && /not support|unsupported|invalid/i.test(message)
}

export function summarizeFailure(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (text === '') return 'unknown error'

  const walk = (input: string, depth: number): string => {
    if (depth > 6) return input
    let current = input.trim()
    const prefix = current.match(/^(?:https?:\/\/\S+\s*)?(?:[A-Za-z ]*?\b\d{3}\b[:：]\s*)/)
    if (prefix !== null && prefix[0].length < current.length) {
      current = current.slice(prefix[0].length).trim()
    }
    if (current.startsWith('{') || current.startsWith('[')) {
      try {
        const parsed = JSON.parse(current) as Record<string, unknown>
        const display = parsed['displayMsg'] as Record<string, unknown> | undefined
        const ext = parsed['extError'] as Record<string, unknown> | undefined
        const nested = parsed['error'] as Record<string, unknown> | undefined
        const candidate = display?.['en'] ?? display?.['zh']
          ?? parsed['msg'] ?? parsed['message']
          ?? nested?.['message'] ?? ext?.['message']
        if (typeof candidate === 'string' && candidate.trim() !== '') {
          return walk(candidate, depth + 1)
        }
        return current
      } catch {
        /* 文本继续处理 */
      }
    }
    const brace = current.indexOf('{')
    if (brace > 0) {
      return walk(current.slice(brace), depth + 1)
    }
    return current
  }

  const summary = walk(text, 0).replace(/\s+/g, ' ').trim()
  if (summary === '') return 'unknown error'
  return summary.length > REASON_CAP_CHARS ? `${summary.slice(0, REASON_CAP_CHARS)}…` : summary
}

/** 构造标准 OpenAI Chat Completions 端点。 */
export function resolveChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

async function callOpenAiCompat(
  candidate: AiModelConfig,
  effort: string | undefined,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<{ text: string; failure: string | null }> {
  const endpoint = resolveChatEndpoint(candidate.baseUrl)
  const timeoutSignal = AbortSignal.timeout(TIMEOUT_MS)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (candidate.apiKey.trim() !== '') {
    headers.authorization = `Bearer ${candidate.apiKey.trim()}`
  }

  const body: Record<string, unknown> = {
    model: candidate.model,
    temperature: 0.2,
    stream: false,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }
  if (effort !== undefined && effort !== '') {
    body.reasoning_effort = effort
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal,
    })
    const rawText = await res.text()
    if (!res.ok) {
      return { text: '', failure: `http ${res.status}: ${rawText || res.statusText}` }
    }
    const json = JSON.parse(rawText) as {
      choices?: Array<{ message?: { content?: unknown } }>
      error?: { message?: unknown }
    }
    if (json.error?.message) {
      return { text: '', failure: String(json.error.message) }
    }
    const content = json.choices?.[0]?.message?.content
    return { text: typeof content === 'string' ? content : '', failure: null }
  } catch (error) {
    return { text: '', failure: error instanceof Error ? error.message : String(error) }
  }
}

export async function testAiModel(candidate: AiModelConfig): Promise<{ ok: boolean; message: string }> {
  const res = await callOpenAiCompat(candidate, candidate.reasoningEffort, 'Reply concisely.', 'Reply with OK only.')
  if (res.failure !== null) return { ok: false, message: summarizeFailure(res.failure) }
  return { ok: true, message: cleanMessage(res.text) || 'OK' }
}

export async function generateCommitMessage(
  models: AiModelConfig[],
  service: GitService,
  root: string,
  onEvent?: GenerateEventListener,
  signal?: AbortSignal,
  lang: CommitLang = 'zh',
): Promise<GenerateCommitMessageResult> {
  const emit = async (event: GenerateEvent): Promise<void> => {
    if (onEvent === undefined) return
    try {
      await onEvent(event)
    } catch {
      /* ignore */
    }
  }

  if (models.length === 0) {
    const error = { code: 'no-model', message: '尚未配置 AI 模型，请先点击顶部「AI 模型」完成配置。' }
    await emit({ type: 'result', ok: false, error })
    return { ok: false, error }
  }

  const staged = await service.stagedContext(root)
  if (!staged.ok) {
    await emit({ type: 'result', ok: false, error: staged.error })
    return { ok: false, error: staged.error }
  }
  if (staged.diff.trim() === '') {
    const error = { code: 'empty-stage', message: 'nothing is staged' }
    await emit({ type: 'result', ok: false, error })
    return { ok: false, error }
  }

  const diff = staged.diff.length > DIFF_CAP_CHARS
    ? `${staged.diff.slice(0, DIFF_CAP_CHARS)}\n... (diff truncated)`
    : staged.diff
  const { system, user: input } = buildCommitPrompts(lang, staged.subjects, diff)

  const attempts: string[] = []
  for (let i = 0; i < models.length; i += 1) {
    if (signal?.aborted) break
    const candidate = models[i]!
    const next = i + 1 < models.length ? models[i + 1]! : undefined
    const providerLabel = candidate.name || new URL(resolveChatEndpoint(candidate.baseUrl)).host

    await emit({
      type: 'attempt',
      index: i + 1,
      total: models.length,
      provider: providerLabel,
      model: candidate.model,
      ...(candidate.reasoningEffort ? { reasoningEffort: candidate.reasoningEffort } : {}),
    })

    let { text, failure } = await callOpenAiCompat(candidate, candidate.reasoningEffort, system, input, signal)

    if (failure !== null && candidate.reasoningEffort && isEffortRejection(failure)) {
      await emit({
        type: 'effort-retry',
        index: i + 1,
        provider: providerLabel,
        model: candidate.model,
        droppedEffort: candidate.reasoningEffort,
      })
      const retry = await callOpenAiCompat(candidate, undefined, system, input, signal)
      if (retry.failure === null) {
        text = retry.text
        failure = null
      } else {
        failure = retry.failure
      }
    }

    if (failure !== null) {
      const reason = summarizeFailure(failure)
      attempts.push(`${providerLabel}/${candidate.model}: ${reason}`)
      await emit({
        type: 'fallback',
        index: i + 1,
        total: models.length,
        provider: providerLabel,
        model: candidate.model,
        reason,
        detail: failure,
        ...(next ? { nextProvider: next.name || next.baseUrl, nextModel: next.model } : {}),
      })
      continue
    }

    const message = cleanMessage(text)
    if (message !== '') {
      await emit({ type: 'result', ok: true, message })
      return { ok: true, message }
    }

    const reason = 'the model returned an empty message'
    attempts.push(`${providerLabel}/${candidate.model}: ${reason}`)
    await emit({
      type: 'fallback',
      index: i + 1,
      total: models.length,
      provider: providerLabel,
      model: candidate.model,
      reason,
      ...(next ? { nextProvider: next.name || next.baseUrl, nextModel: next.model } : {}),
    })
  }

  const error: GitError = {
    code: 'generate-failed',
    message: attempts.length === 0
      ? 'all fallback models failed'
      : `所有托底模型均失败（共 ${attempts.length} 个，详见上方逐条记录）`,
  }
  await emit({ type: 'result', ok: false, error })
  return { ok: false, error }
}
