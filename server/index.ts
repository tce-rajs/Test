import { createApp } from './app.js';
import { getConfig } from './config.js';

const cfg = getConfig();
const app = createApp();

app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`TaskSnap API listening on http://localhost:${cfg.port}`);
});
