import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  useRef,
} from 'react';
import { nanoid } from 'nanoid';
import type { TaskStatusOption } from '@/types/domain';
import { STATUS_DOING, STATUS_DONE, STATUS_ONHOLD, STATUS_TODO } from '@/types/domain';
import { TYPE_COLOR_SWATCHES } from './useTaskTypes';

import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';
import { DICT, translate } from '@/lib/i18n';
import { useAppPrefs } from './useAppPrefs';

const STORAGE_KEY = 'certain.taskStatuses.v1';

/** Seed options shipped on first launch — ids match the legacy status values
 *  so existing Task.status strings keep resolving, and the behaviour-carrying
 *  ids (see STATUS_* in domain.ts) stay wired. Colours mirror the retired
 *  `--color-{todo,doing,onhold,done,dropped}` CSS variables. */
const DEFAULT_OPTIONS: TaskStatusOption[] = [
  { id: STATUS_TODO,   label: 'To do',   color: '#6b7280' }, // gray
  { id: STATUS_DOING,  label: 'Doing',   color: '#3b82f6' }, // blue
  { id: STATUS_ONHOLD, label: 'On hold', color: '#f59e0b' }, // amber
  { id: STATUS_DONE,   label: 'Done',    color: '#10b981' }, // green
  { id: 'dropped',     label: 'Dropped', color: '#ef4444' }, // red
];

/** Status shares the Type editor's swatch palette — same Notion colours. */
export const STATUS_COLOR_SWATCHES = TYPE_COLOR_SWATCHES;

interface TaskStatusesContextValue {
  options: TaskStatusOption[];
  /** Look up an option by id. Undefined if missing (deleted but still
   *  referenced by a task). */
  byId: (id: string | undefined) => TaskStatusOption | undefined;
  /** 0-based position of an id in the list (drives sort order); a huge number
   *  for unknown ids so stranded statuses sink to the bottom. */
  orderOf: (id: string | undefined) => number;
  addOption: (init?: Partial<Omit<TaskStatusOption, 'id'>>) => TaskStatusOption;
  updateOption: (id: string, patch: Partial<Omit<TaskStatusOption, 'id'>>) => void;
  removeOption: (id: string) => void;
  reset: () => void;
}

const TaskStatusesContext = createContext<TaskStatusesContextValue | null>(null);

/**
 * Shape-check one stored blob. Kept as a pure migrate function so the read /
 * failure handling lives in `loadPersisted` — which is what guarantees a throw
 * in here can never overwrite what is on disk (lib/persistedPrefs.ts).
 */
function migrateOptions(stored: unknown): TaskStatusOption[] {
  if (!Array.isArray(stored)) return DEFAULT_OPTIONS;
  // Tolerate missing fields by validating shape per item.
  const valid = stored.filter(
    (o): o is TaskStatusOption =>
      o && typeof o.id === 'string' && typeof o.label === 'string' && typeof o.color === 'string',
  );
  return valid.length > 0 ? valid : DEFAULT_OPTIONS;
}


/** A status still called what it was shipped as is shown in the language of the
 *  interface; one the user has renamed keeps their name. */
export const statusInLanguage = (o: TaskStatusOption, t: (key: string) => string): TaskStatusOption =>
  DICT[`status.${o.id}`]?.en === o.label ? { ...o, label: t(`status.${o.id}`) } : o;

export function TaskStatusesProvider({ children }: { children: ReactNode }) {
  // `loadOk` is the interlock — a fallback from a FAILED read is never written
  // back over the stored bytes.
  const [{ value: initial, ok: initialOk }] = useState(() =>
    loadPersisted(STORAGE_KEY, DEFAULT_OPTIONS, migrateOptions),
  );
  const [stored, setOptions] = useState<TaskStatusOption[]>(initial);
  const { language } = useAppPrefs().prefs;
  const options = useMemo(() => stored.map((o) => statusInLanguage(o, (k) => translate(k, language))), [stored, language]);
  const loadOk = useRef(initialOk);

  useEffect(() => {
    persistPersisted(STORAGE_KEY, stored, loadOk.current);
  }, [stored]);

  const byId = useCallback(
    (id: string | undefined) => options.find((o) => o.id === id),
    [options],
  );

  const orderOf = useCallback(
    (id: string | undefined) => {
      const i = options.findIndex((o) => o.id === id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    },
    [options],
  );

  const addOption = useCallback((init?: Partial<Omit<TaskStatusOption, 'id'>>) => {
    const opt: TaskStatusOption = {
      id: nanoid(8),
      label: init?.label ?? '',
      color: init?.color ?? STATUS_COLOR_SWATCHES[0],
    };
    setOptions((prev) => [...prev, opt]);
    return opt;
  }, []);

  const updateOption = useCallback((id: string, patch: Partial<Omit<TaskStatusOption, 'id'>>) => {
    setOptions((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }, []);

  const removeOption = useCallback((id: string) => {
    setOptions((prev) => prev.filter((o) => o.id !== id));
  }, []);

  const reset = useCallback(() => setOptions(DEFAULT_OPTIONS), []);

  const value = useMemo(
    () => ({ options, byId, orderOf, addOption, updateOption, removeOption, reset }),
    [options, byId, orderOf, addOption, updateOption, removeOption, reset],
  );

  return <TaskStatusesContext.Provider value={value}>{children}</TaskStatusesContext.Provider>;
}

export function useTaskStatuses(): TaskStatusesContextValue {
  const ctx = useContext(TaskStatusesContext);
  if (!ctx) throw new Error('useTaskStatuses must be used within <TaskStatusesProvider>');
  return ctx;
}
