// Entry point of the website demo build (vite.config.ts swaps it in for
// /src/main.tsx when `--mode demo`). The demo data must be in place before ANY
// app module loads, because several of them read localStorage at import time;
// so prepare first, then import the app.
import { prepareDemo } from './demo';
import { DEMO_STRINGS } from './strings';

await prepareDemo();
const { DICT } = await import('@/lib/i18n');
Object.assign(DICT, DEMO_STRINGS);
await import('../main');
