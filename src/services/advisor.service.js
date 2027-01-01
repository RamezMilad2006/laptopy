import { logger } from '../utils/logger.js';
import { comparePrompt, robinSystemPrompt } from '../prompts/robin.prompts.js';
import { retrieveStock } from './stock-retrieval.js';
import { devicesInReply } from './reply-devices.js';

/**
 * The route's function is capped at 60 s (see vercel.json). Every limit stays under it, so a slow or silent model
 * ends with the built-in advisor's answer instead of a stream the platform kills half way.
 * FIRST_TOKEN: a thinking model can sit quiet for a long time before its first word, and a model that says nothing
 * by then is not going to answer usefully.
 * OVERALL: the hard stop; an answer that is already arriving is closed as truncated.
 * FALLBACK_RESERVE: the room the rule-based answer needs before the cap. No model attempt may start inside it -
 * running the chain to 55 s and then printing the fallback is what got the whole answer killed at 60 s, and the
 * visitor saw an empty chat.
 */
export const AI_FIRST_TOKEN_MS = 15_000;
export const AI_FALLBACK_FIRST_TOKEN_MS = 12_000;
export const AI_OVERALL_MS = 55_000;
export const AI_FALLBACK_RESERVE_MS = 12_000;
/** A bounded retry: the whole chain plus one more try at the primary model, never more. */
export const AI_MAX_ATTEMPTS = 4;
export const AI_RETRY_BACKOFF_MS = 400;

/**
 * A free tier answers 503 ("model is experiencing high demand") and 429 (rate limited) on busy minutes. Waiting for
 * the same model is what made the chat sit for 45 s, so a busy model hands over to the next one in the chain
 * immediately (AI_MODEL, then AI_FALLBACK_MODELS). A 400 or 401 is not busy - it means stop and answer from the
 * built-in advisor rather than spend the visitor's time on the rest of the chain.
 */
export const AI_NEXT_MODEL_STATUSES = new Set([429, 503]);
export const AI_MIN_MODEL_BUDGET_MS = 8_000;

/** A backoff that ends early when the visitor closes the chat. */
const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const done = () => { clearTimeout(timer); signal?.removeEventListener?.('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener?.('abort', done, { once: true });
});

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
    fallbackFirstTokenMs = AI_FALLBACK_FIRST_TOKEN_MS, minModelBudgetMs = AI_MIN_MODEL_BUDGET_MS,
    fallbackReserveMs = AI_FALLBACK_RESERVE_MS, maxAttempts = AI_MAX_ATTEMPTS,
  }) {
    this.provider = provider;
    this.local = local;
    this.storeName = storeName;
    this.currency = currency;
    this.firstTokenMs = firstTokenMs;
    this.overallMs = overallMs;
    this.fallbackFirstTokenMs = fallbackFirstTokenMs;
    this.minModelBudgetMs = minModelBudgetMs;
    this.fallbackReserveMs = fallbackReserveMs;
    this.maxAttempts = maxAttempts;
  }

  get aiEnabled() {
    return Boolean(this.provider);
  }

  /**
   * Streams Robin's answer through onDelta(text).
   * @returns {{mode: 'ai'|'local', truncated?: boolean}}
   */
  async streamChat({ messages, laptops, signal, onDelta }) {
    const history = trimToConversation(messages);
    // the answer is kept whole so the cards can be matched from it; the customer still receives it streamed
    let answer = '';
    const emit = (text) => {
      answer += text;
      onDelta(text);
    };
    if (this.provider) {
      const customer = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
      // only the configurations this question needs go into the prompt, not all 918
      const { items: shortlist, reason, use: askedUse } = retrieveStock({ laptops, customer });
      const truncated = () => ({ mode: 'ai', truncated: true, devices: devicesInReply(answer, shortlist) });
      const system = robinSystemPrompt({ storeName: this.storeName, currency: this.currency, laptops: shortlist, catalogue: laptops, customer, use: askedUse });
      logger.debug(`Robin prompt stock: ${shortlist.length}/${laptops.length} configurations (${reason}); ${system.length} chars`);
      let started = false;
      // Set once we stop waiting for the provider: a late chunk must never be appended to an answer already sent.
      let abandoned = false;
      const startedAt = Date.now();
      const remaining = () => this.overallMs - (Date.now() - startedAt);
      const models = this.provider.models ?? [this.provider.model ?? null];
      // The hard stop for the whole chain: the route's function has 60 s.
      const overall = new AbortController();
      const overallTimer = setTimeout(() => overall.abort(new Error(`still writing after ${this.overallMs} ms`)), this.overallMs);

      /** One attempt on one model: its own first-token limit, its own stop, and the overall stop on top of both. */
      const attempt = async (model, limitMs) => {
        const stop = new AbortController();
        const signals = [stop.signal, overall.signal, signal].filter(Boolean);
        const providerSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);
        const stopped = new Promise((_, reject) => {
          for (const s of signals) s.addEventListener('abort', () => reject(s.reason ?? new Error('AI provider stopped')), { once: true });
        });
        stopped.catch(() => { /* the provider may finish first; the race handles whichever wins */ });
        // the attempt may not eat the room the fallback needs: a first token arriving at 54 s is no use
        const firstTokenMs = Math.min(limitMs, Math.max(remaining() - this.fallbackReserveMs, 1));
        const firstToken = setTimeout(() => stop.abort(new Error(`no text in ${firstTokenMs} ms`)), firstTokenMs);
        const call = this.provider.streamText({
          model,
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

      // Is there room for one more attempt and still time to print the rule-based answer inside the route's cap?
      const roomForAnother = () => remaining() - this.fallbackReserveMs >= this.minModelBudgetMs;

      try {
        // The chain the visitor pays for: the primary model, the fallbacks, then one bounded retry of the primary.
        // A busy model (429/503) hands over at once; a model that never writes a word is a failure like any other,
        // so an empty bubble can no longer be mistaken for an answer and the rule-based one always has the last word.
        const queue = models.map((model, i) => ({ model, limit: i === 0 ? this.firstTokenMs : this.fallbackFirstTokenMs }));
        let attempts = 0;
        let retriedPrimary = false;
        while (queue.length && attempts < this.maxAttempts) {
          const { model, limit } = queue.shift();
          if (attempts > 0 && !roomForAnother()) break;
          attempts += 1;
          let failure = null;
          try {
            await attempt(model, limit);
            if (answer.trim()) return { mode: 'ai', devices: devicesInReply(answer, shortlist, laptops) };
            failure = Object.assign(new Error(`AI model ${model} wrote nothing`), { status: 503 });
            logger.warn(failure.message);
          } catch (err) {
            // the customer closed the chat: nothing left to answer
            if (signal?.aborted) return truncated();
            failure = err;
            logger.warn(`AI model ${model} failed:`, err?.message ?? err);
            // an answer that is already arriving is kept exactly as it is, marked truncated
            if (answer.trim()) return truncated();
          }
          // a busy or a silent model hands over to the next one; a hard error (bad key, bad request) stops the chain
          const retryable = !failure?.status || AI_NEXT_MODEL_STATUSES.has(failure.status);
          if (!retryable) break;
          if (!queue.length && !retriedPrimary && roomForAnother()) {
            retriedPrimary = true;
            await sleep(AI_RETRY_BACKOFF_MS, signal);
            logger.warn(`Every model came back busy; retrying ${models[0]} once with ${Math.round(remaining())} ms left`);
            queue.push({ model: models[0], limit: Math.min(this.fallbackFirstTokenMs, this.firstTokenMs) });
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
    let text;
    try {
      text = this.local.reply(turns.join('\n'), laptops, { latest: turns.at(-1) ?? '' });
    } catch (err) {
      // the fallback is the promise the chat makes: if even it breaks, the visitor still gets words back
      logger.error('The rule-based advisor failed:', err);
      text = /[\u0600-\u06FF]/.test(turns.at(-1) ?? '')
        ? 'معلش، حصلت مشكلة عندي دلوقتي. جرّب تاني بعد لحظة، أو كلمنا على واتساب من الزرار تحت.'
        : 'Sorry, something went wrong on my side. Try again in a moment, or message us on WhatsApp with the button below.';
    }
    onDelta(text);
    return { mode: 'local', devices: devicesInReply(text, laptops) };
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
