import { config } from './config.js';
import { getDb } from './db/schema.js';
import { createApp } from './app.js';

getDb();
const app = createApp();
app.listen(config.port, () => {
  console.log(`[tracedocs-api] listening on http://localhost:${config.port}`);
});
