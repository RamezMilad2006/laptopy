import { logger } from '../utils/logger.js';

/**
 * Thinking models (Gemini 3/4 and friends) spend output tokens on reasoning before they write a word,
 * and the catalogue system prompt is large. At the old 700-token default the reply came back empty with
 * finish_reason "length" - the chat looked like it worked and said nothing.
 */
const DEFAULT_MAX_TOKENS = 4096;

/**
 * Any provider that speaks the OpenAI chat-completions API, which most free tiers now offer
 * (Google AI Studio, Groq, OpenRouter, Mistral, Cerebras, Cloudflare's OpenAI-compatible endpoint).
 *
 * Config: AI_BASE_URL (e.g. https://generativelanguage.googleapis.com/v1beta/openai), AI_API_KEY,
 * AI_MODEL (required - the model id is provider specific and is never guessed here).
 *
 * Errors are the caller's business: AdvisorService catches them and answers with the rule-based advisor,
 * so a 429 from a free tier degrades the answer instead of breaking the chat.
 */
export class OpenAiCompatProvider {
  #baseUrl;
  #apiKey;
  #model;
  #fetch;
  #reasoningEffort;
  #fallbacks;

  constructor({ baseUrl, apiKey, model, fallbacks = [], reasoningEffort = null, fetchImpl = fetch }) {
    this.#baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.#apiKey = apiKey;
    this.#model = model;
    this.#reasoningEffort = reasoningEffort;
    this.#fetch = fetchImpl;
    this.#fallbacks = fallbacks;
  }

  get model() {
    return this.#model;
  }

  /** The models to try, in order: AI_MODEL first, then the fallbacks. A busy model hands over to the next one. */
  get models() {
    return [this.#model, ...this.#fallbacks.filter((m) => m && m !== this.#model)];
  }

  #body({ system, messages, maxTokens, stream, model }) {
    const all = system ? [{ role: 'system', content: system }, ...messages] : messages;
    return JSON.stringify({
      model: model ?? this.#model,
      messages: all,
      max_tokens: maxTokens,
      temperature: 0.3,
      stream: Boolean(stream),
      ...(this.#reasoningEffort ? { reasoning_effort: this.#reasoningEffort } : {}),
    });
  }

  async #call(payload, signal) {
    const res = await this.#fetch(`${this.#baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.#apiKey}` },
      body: payload,
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`AI provider ${res.status}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res;
  }

  /** Streaming answer: yields text chunks as the provider sends them. */
  async *stream({ system, messages, maxTokens = DEFAULT_MAX_TOKENS }) {
    const res = await this.#call(this.#body({ system, messages, maxTokens, stream: true }));
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch { /* keep-alive or partial line */ }
      }
    }
  }

  /**
   * Streaming answer in the shape the advisor uses: onDelta(text) for every chunk.
   * The advisor calls streamText, so this must exist or every reply silently falls back to the
   * rule-based advisor while the provider looks healthy.
   */
  async streamText({ system, messages, maxTokens = DEFAULT_MAX_TOKENS, signal, onDelta, model }) {
    const res = await this.#call(this.#body({ system, messages, maxTokens, stream: true, model }), signal);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let produced = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) { produced += delta.length; onDelta(delta); }
        } catch { /* keep-alive or partial line */ }
      }
    }
    if (!produced) throw new Error('AI provider streamed no text (thinking budget used up?)');
  }

  /** Non-streaming answer, where the caller needs the whole text. */
  async complete({ system, messages, maxTokens = DEFAULT_MAX_TOKENS, signal, model }) {
    const res = await this.#call(this.#body({ system, messages, maxTokens, stream: false, model }), signal);
    const json = await res.json();
    return json.choices?.[0]?.message?.content ?? '';
  }
}

/** Builds the provider from config, or null when no free-tier key is configured. */
export function createOpenAiCompatProvider(config, fetchImpl = fetch) {
  if (!config.aiApiKey || !config.aiBaseUrl) return null;
  if (!config.aiModel) {
    logger.warn('AI_API_KEY is set but AI_MODEL is not - staying on the built-in advisor (the model id is provider specific).');
    return null;
  }
  // Gemini 3/4 cannot turn thinking off; "low" keeps a shop answer inside a free-tier budget.
  const reasoningEffort = config.aiReasoningEffort ?? (/^gemini/i.test(config.aiModel) ? 'low' : null);
  logger.info(`Robin AI: ${config.aiModel} via ${config.aiBaseUrl}${reasoningEffort ? ` (reasoning ${reasoningEffort})` : ''}`);
  return new OpenAiCompatProvider({
    baseUrl: config.aiBaseUrl, apiKey: config.aiApiKey, model: config.aiModel,
    fallbacks: config.aiFallbackModels ?? [], reasoningEffort, fetchImpl,
  });
}
