import { logger } from '../utils/logger.js';
import { comparePrompt, robinSystemPrompt } from '../prompts/robin.prompts.js';
import { retrieveStock } from './stock-retrieval.js';
import { devicesInReply } from './reply-devices.js';

/**
 * The route's function is capped at 60 s (see vercel.json). Both limits stay under it, so a slow or silent model
 * ends with the built-in advisor's answer instead of a stream the platform kills half way.
 * FIRST_TOKEN: a thinking model can sit quiet for a long time before its first word - 45 s is still inside the cap,
 * and a model that says nothing by then is not going to answer usefully.
 * OVERALL: the hard stop; an answer that is already arriving is closed as truncated.
 */
export const AI_FIRST_TOKEN_MS = 45_000;
export const AI_OVERALL_MS = 55_000;

/**
 * A free tier answers 503 ("model is experiencing high demand") and 429 (rate limited) on busy minutes, and the
 * next attempt a moment later usually works. Two retries, a short backoff, and never a retry that cannot finish
 * inside the overall limit: the customer gets an AI answer when Google has capacity, the built-in advisor when it
 * does not. A 400 or 401 is not transient - a retry would only spend the visitor's time.
 */
export const AI_RETRY_STATUSES = new Set([429, 503]);
export const AI_MAX_RETRIES = 2;
export const AI_RETRY_DELAY_MS = 700;
export const AI_RETRY_MIN_BUDGET_MS = 15_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Robin, the AI laptop advisor.
 * Uses the AI provider when available and falls back to the rule-based
 * LocalAdvisor, so a customer always gets an answer.
 */
export class AdvisorService {
  /**
   * @param provider  object with streamText()/complete(), or null when AI is not configured
   * @param local     LocalAdvisor
   */
  constructor({
    provider, local, storeName, currency,
    firstTokenMs = AI_FIRST_TOKEN_MS, overallMs = AI_OVERALL_MS,
    retryDelayMs = AI_RETRY_DELAY_MS, retryMinBudgetMs = AI_RETRY_MIN_BUDGET_MS, maxRetries = AI_MAX_RETRIES,
  }) {
    this.provider = provider;
    this.local = local;
    this.storeName = storeName;
    this.currency = currency;
    this.firstTokenMs = firstTokenMs;
    this.overallMs = overallMs;
    this.retryDelayMs = retryDelayMs;
    this.retryMinBudgetMs = retryMinBudgetMs;
    this.maxRetries = maxRetries;
  }

  get aiEnabled() {
    return Boolean(this.provider);
  }

  /**
   * Streams Robin's answer through onDelta(text).
   * `debug` adds the provider's own error to the result, for the `?debug=1` query flag on the chat route: without
   * it a failed provider call only shows up as the built-in advisor's answer, and the reason stays in the server log.
   * @returns {{mode: 'ai'|'local', truncated?: boolean, providerError?: object, model?: string|null}}
   */
  async streamChat({ messages, laptops, signal, onDelta, debug = false }) {
    const history = trimToConversation(messages);
    // the answer is kept whole so the cards can be matched from it; the customer still receives it streamed
    let answer = '';
    const emit = (text) => {
      answer += text;
      onDelta(text);
    };
    // Only ever filled for the debug flag: the customer never sees why the AI was skipped.
    const detail = debug ? { model: this.provider?.model ?? null } : null;
    const withDetail = (result) => (detail && detail.providerError ? { ...result, ...detail } : result);
    if (this.provider) {
      const customer = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
      // only the configurations this question needs go into the prompt, not all 918
      const { items: shortlist, reason } = retrieveStock({ laptops, customer });
      const truncated = () => withDetail({ mode: 'ai', truncated: true, devices: devicesInReply(answer, shortlist) });
      const system = robinSystemPrompt({ storeName: this.storeName, currency: this.currency, laptops: shortlist, catalogue: laptops, customer });
      logger.debug(`Robin prompt stock: ${shortlist.length}/${laptops.length} configurations (${reason}); ${system.length} chars`);
      let started = false;
      // Set once we stop waiting for the provider: a late chunk must never be appended to an answer already sent.
      let abandoned = false;
      const startedAt = Date.now();
      const remaining = () => this.overallMs - (Date.now() - startedAt);
      // The hard stop for the whole conversation, retries included: the route's function has 60 s.
      const overall = new AbortController();
      const overallTimer = setTimeout(() => overall.abort(new Error(`still writing after ${this.overallMs} ms`)), this.overallMs);

      /** One attempt: its own first-token limit, its own stop, and the overall stop on top of both. */
      const attempt = async (budget) => {
        const stop = new AbortController();
        const signals = [stop.signal, overall.signal, signal].filter(Boolean);
        const providerSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);
        const stopped = new Promise((_, reject) => {
          for (const s of signals) s.addEventListener('abort', () => reject(s.reason ?? new Error('AI provider stopped')), { once: true });
        });
        stopped.catch(() => { /* the provider may finish first; the race handles whichever wins */ });
        const firstTokenMs = Math.min(this.firstTokenMs, Math.max(budget, 1));
        const firstToken = setTimeout(() => stop.abort(new Error(`no text in ${firstTokenMs} ms`)), firstTokenMs);
        const call = this.provider.streamText({
          system,
          messages: history,
          signal: providerSignal,
          onDelta: (text) => {
            if (abandoned) return;
            if (!started) {
              started = true;
              clearTimeout(firstToken);
            }
            emit(text);
          },
        });
        call.catch(() => { /* a stop below may win the race first */ });
        try {
          await Promise.race([call, stopped]);
        } finally {
          clearTimeout(firstToken);
          if (!stop.signal.aborted) stop.abort(); // releases this attempt's connection
        }
      };

      try {
        for (let tries = 1; ; tries += 1) {
          try {
            await attempt(remaining());
            return withDetail({ mode: 'ai', devices: devicesInReply(answer, shortlist, laptops) });
          } catch (err) {
            if (detail) detail.providerError = { message: err?.message ?? String(err), status: err?.status ?? null, name: err?.name ?? null };
            // the customer closed the chat: nothing left to answer
            if (signal?.aborted) return truncated();
            logger.warn('AI provider failed:', err?.message ?? err);
            if (started) return truncated();
            const retryable = AI_RETRY_STATUSES.has(err?.status);
            const left = remaining();
            if (!retryable || tries > this.maxRetries || left < this.retryMinBudgetMs) break;
            const wait = Math.min(this.retryDelayMs * tries, Math.max(left - this.retryMinBudgetMs, 0));
            logger.warn(`AI provider ${err.status}: retry ${tries}/${this.maxRetries} in ${wait} ms (${Math.round(left)} ms left)`);
            await sleep(wait);
            if (signal?.aborted) return truncated();
          }
        }
      } finally {
        abandoned = true;
        clearTimeout(overallTimer);
        if (!overall.signal.aborted) overall.abort(); // releases the provider connection
      }
    }

    // The whole conversation is context (a budget or a use named in an earlier turn still counts), but the
    // newest question decides what is being asked now: joining the turns and matching against all of them made
    // a two-turn chat answer the first question again.
    const turns = history.filter((m) => m.role === 'user').map((m) => m.content);
    const text = this.local.reply(turns.join('\n'), laptops, { latest: turns.at(-1) ?? '' });
    onDelta(text);
    return withDetail({ mode: 'local', devices: devicesInReply(text, laptops) });
  }

  /** @returns {{text: string, mode: 'ai'|'local'}} */
  async compare({ laptops, lang }) {
    if (this.provider) {
      try {
        const text = await this.provider.complete({
          messages: [{ role: 'user', content: comparePrompt({ laptops, currency: this.currency, lang }) }],
        });
        if (text.trim()) return { text, mode: 'ai' };
      } catch (err) {
        logger.warn('AI comparison failed:', err?.message ?? err);
      }
    }
    return { text: this.local.compareSummary(laptops, { lang }), mode: 'local' };
  }
}

/** The API needs a conversation that starts and ends with a customer turn. */
export function trimToConversation(messages) {
  const list = [...messages];
  while (list.length && list[0].role !== 'user') list.shift();
  while (list.length && list[list.length - 1].role !== 'user') list.pop();
  return list;
}
