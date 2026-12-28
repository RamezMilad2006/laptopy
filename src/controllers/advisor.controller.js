import { notFound } from '../utils/http-error.js';
import { logger } from '../utils/logger.js';
import { chatSchema, compareSchema } from '../validators/advisor.schema.js';

const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

/**
 * While the model thinks it sends nothing, and a silent response reads as a dead request (a slow model once came
 * back as an empty body after 30 s). An SSE comment keeps the connection alive and is ignored by the client's parser.
 */
const KEEPALIVE_MS = 10_000;

export function createAdvisorController({ advisor, laptops }) {
  return {
    /**
     * Chat with Robin, streamed as Server-Sent Events:
     *   event: delta  data: {"text": "..."}      (many)
     *   event: done   data: {"mode": "ai"|"local"}
     *   event: error  data: {"message": "..."}
     */
    async chat(req, res) {
      const { messages } = chatSchema.parse(req.body);
      // Temporary diagnostic: ?debug=1 adds the provider's own error to the done event. A visitor who does not pass
      // the flag sees exactly what they saw before.
      const debug = req.query?.debug === '1';

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      // The headers and the first bytes must be on the wire now: buffered until the first token, the answer looks
      // like an empty 200 for as long as the model takes.
      res.flushHeaders();
      res.write(': open\n\n');
      const keepAlive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': keep-alive\n\n');
      }, KEEPALIVE_MS);
      keepAlive.unref?.();

      const abort = new AbortController();
      res.on('close', () => {
        clearInterval(keepAlive);
        abort.abort();
      });

      try {
        const result = await advisor.streamChat({
          messages,
          laptops: await laptops.listPublic(),
          signal: abort.signal,
          debug,
          onDelta: (text) => sse(res, 'delta', { text }),
        });
        sse(res, 'done', result);
      } catch (err) {
        logger.error('Chat failed:', err);
        sse(res, 'error', { message: 'Robin could not answer right now. Please try again.' });
      } finally {
        clearInterval(keepAlive);
        res.end();
      }
    },

    /** Comparison verdict for 2-4 laptops. */
    async compare(req, res) {
      const { ids, lang } = compareSchema.parse(req.body);
      const selected = await Promise.all(ids.map((id) => laptops.getPublic(id)));
      if (selected.some((l) => !l)) throw notFound('One of the laptops was not found.');
      res.json(await advisor.compare({ laptops: selected, lang }));
    },
  };
}
