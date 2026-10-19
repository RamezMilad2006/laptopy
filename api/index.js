// Vercel entry point: every request that is not a static file in /public is handled by the Express app (see vercel.json).
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';

const { app } = await createApp({ config: loadConfig() });
export default app;
