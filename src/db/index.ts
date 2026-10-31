import { dexieStore } from './dexie-store';
import type { TaskStore } from './store';

export const store: TaskStore = dexieStore;
export type { TaskStore };
