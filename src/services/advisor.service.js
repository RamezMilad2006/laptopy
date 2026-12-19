import { logger } from '../utils/logger.js';
import { comparePrompt, robinSystemPrompt } from '../prompts/robin.prompts.js';
import { retrieveStock } from './stock-retrieval.js';
import { devicesInReply } from './reply-devices.js';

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
  constructor({ provider, local, storeName, currency }) {
    this.provider = provider;
    this.local = local;
    this.storeName = storeName;
    this.currency = currency;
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
      const { items: shortlist, reason } = retrieveStock({ laptops, customer });
      const system = robinSystemPrompt({ storeName: this.storeName, currency: this.currency, laptops: shortlist, catalogue: laptops, customer });
      logger.debug(`Robin prompt stock: ${shortlist.length}/${laptops.length} configurations (${reason}); ${system.length} chars`);
      let started = false;
      try {
        await this.provider.streamText({
          system,
          messages: history,
          signal,
          onDelta: (text) => {
            started = true;
            emit(text);
          },
        });
        return { mode: 'ai', devices: devicesInReply(answer, shortlist, laptops) };
      } catch (err) {
        if (signal?.aborted) return { mode: 'ai', truncated: true, devices: devicesInReply(answer, shortlist, laptops) };
        logger.warn('AI provider failed:', err?.message ?? err);
        if (started) return { mode: 'ai', truncated: true, devices: devicesInReply(answer, shortlist, laptops) };
      }
    }

    // The whole conversation is context (a budget or a use named in an earlier turn still counts), but the
    // newest question decides what is being asked now: joining the turns and matching against all of them made
    // a two-turn chat answer the first question again.
    const turns = history.filter((m) => m.role === 'user').map((m) => m.content);
    const text = this.local.reply(turns.join('\n'), laptops, { latest: turns.at(-1) ?? '' });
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
