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
import type { TaskTypeOption } from '@/types/domain';

import { setLockingTypes } from '@/lib/lockedDates';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';

const STORAGE_KEY = 'certain.taskTypes.v1';

/** Seed options shipped on first launch — IDs match the legacy literal-union
 *  values so existing Task.type strings continue to resolve. The colours are
 *  the same as the retired `--color-type-*` CSS variables, just inlined. */
const DEFAULT_OPTIONS: TaskTypeOption[] = [
  { id: 'mission', label: 'Mission', color: '#ef4444' }, // red
  { id: 'grind',   label: 'Grind',   color: '#eab308' }, // yellow
  { id: 'forge',   label: 'Forge',   color: '#38bdf8' }, // sky
  { id: 'job',     label: 'Job',     color: '#f97316' }, // orange
];

/** Predefined colour swatches shown in the option editor — mirrors Notion's
 *  fixed palette so different users' tasks read similarly. The user can also
 *  type a custom hex if they want. */
export const TYPE_COLOR_SWATCHES = [
  '#ef4444', // red
  '#f97316', // orange
  '#f59e0b', // amber
  '#eab308', // yellow
  '#10b981', // green
  '#14b8a6', // teal
  '#38bdf8', // sky
  '#3b82f6', // blue
  '#8b5cf6', // purple
  '#ec4899', // pink
  '#6b7280', // gray
  '#92400e', // brown
] as const;

interface TaskTypesContextValue {
  options: TaskTypeOption[];
  /** Look up an option by id. Returns undefined if missing (e.g. user
   *  deleted it but some task still references it). */
  byId: (id: string | undefined) => TaskTypeOption | undefined;
  /** Append a new option with a fresh id; returns the new option. */
  addOption: (init?: Partial<Omit<TaskTypeOption, 'id'>>) => TaskTypeOption;
  /** Patch label / colour on an existing option. */
  updateOption: (id: string, patch: Partial<Omit<TaskTypeOption, 'id'>>) => void;
  /** Drop an option from the list. Tasks still pointing at the deleted id
   *  keep that string but resolve to undefined via byId(). */
  removeOption: (id: string) => void;
  /** Reset to the shipped defaults. */
  reset: () => void;
}

const TaskTypesContext = createContext<TaskTypesContextValue | null>(null);

/**
 * Shape-check one stored blob. Kept as a pure migrate function so the read /
 * failure handling lives in `loadPersisted` — which is what guarantees a throw
 * in here can never overwrite what is on disk (lib/persistedPrefs.ts).
 */
function migrateOptions(stored: unknown): TaskTypeOption[] {
  if (!Array.isArray(stored)) return DEFAULT_OPTIONS;
  // Tolerate missing fields by validating shape per item.
  const valid = stored.filter(
    (o): o is TaskTypeOption =>
      o && typeof o.id === 'string' && typeof o.label === 'string' && typeof o.color === 'string',
  );
  return valid.length > 0 ? valid : DEFAULT_OPTIONS;
}


export function TaskTypesProvider({ children }: { children: ReactNode }) {
  // `loadOk` is the interlock — a fallback from a FAILED read is never written
  // back over the stored bytes.
  const [{ value: initial, ok: initialOk }] = useState(() =>
    loadPersisted(STORAGE_KEY, DEFAULT_OPTIONS, migrateOptions),
  );
  const [options, setOptions] = useState<TaskTypeOption[]>(initial);
  const loadOk = useRef(initialOk);
  // Before anything below plans a date.
  setLockingTypes(options);

  useEffect(() => {
    persistPersisted(STORAGE_KEY, options, loadOk.current);
  }, [options]);

  const byId = useCallback(
    (id: string | undefined) => options.find((o) => o.id === id),
    [options],
  );

  const addOption = useCallback(
    (init?: Partial<Omit<TaskTypeOption, 'id'>>) => {
      const opt: TaskTypeOption = {
        id: nanoid(8),
        label: init?.label ?? '',
        color: init?.color ?? TYPE_COLOR_SWATCHES[0],
      };
      setOptions((prev) => [...prev, opt]);
      return opt;
    },
    [],
  );

  const updateOption = useCallback((id: string, patch: Partial<Omit<TaskTypeOption, 'id'>>) => {
    setOptions((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }, []);

  const removeOption = useCallback((id: string) => {
    setOptions((prev) => prev.filter((o) => o.id !== id));
  }, []);

  const reset = useCallback(() => setOptions(DEFAULT_OPTIONS), []);

  const value = useMemo(
    () => ({ options, byId, addOption, updateOption, removeOption, reset }),
    [options, byId, addOption, updateOption, removeOption, reset],
  );

  return <TaskTypesContext.Provider value={value}>{children}</TaskTypesContext.Provider>;
}

export function useTaskTypes(): TaskTypesContextValue {
  const ctx = useContext(TaskTypesContext);
  if (!ctx) throw new Error('useTaskTypes must be used within <TaskTypesProvider>');
  return ctx;
}
