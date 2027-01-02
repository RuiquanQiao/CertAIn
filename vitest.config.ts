import { mergeConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import viteConfig from './vite.config';
import { besideOtherWork } from './scripts/besideOtherWork';

/** On GitHub a run has the machine to itself; on a developer's it shares it. */
const local = besideOtherWork();
export default defineConfig((env) => mergeConfig(viteConfig(env), { test: local ? { maxWorkers: 4 } : {} }));
