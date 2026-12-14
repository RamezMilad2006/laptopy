const stamp = () => new Date().toISOString();
const debugOn = process.env.LOG_LEVEL === 'debug';

/** Minimal structured console logger (swap for pino/winston if you need more). */
export const logger = {
  /** Only prints with LOG_LEVEL=debug, for traces that would be noise in production logs. */
  debug: (...a) => {
    if (debugOn) console.log(stamp(), 'DEBUG', ...a);
  },
  info: (...a) => console.log(stamp(), 'INFO ', ...a),
  warn: (...a) => console.warn(stamp(), 'WARN ', ...a),
  error: (...a) => console.error(stamp(), 'ERROR', ...a),
};
