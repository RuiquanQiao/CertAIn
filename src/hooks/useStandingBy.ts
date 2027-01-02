import { useEffect, useRef } from 'react';
import type { AppPrefs } from '@/types/prefs';
import type { TaskTypeOption } from '@/types/domain';
import { store } from '@/db';
import { DEMO } from '@/demo/demo';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { aiProvider, currentAi, lightAi } from '@/lib/ai';
import { sortSources } from '@/lib/agent/sources';
import { chatsReady, passOn, theMessages, theRun, wake } from '@/lib/agent/chats';
import { nextPassed, passedOn } from '@/lib/agent/inbox';
import { SURVEY, loadLinked, markSurveyed, toSurvey } from '@/lib/agent/linked';
import { settleWork } from '@/lib/agent/work';
import { loadLearned, review, tellApart, toReview, toTellApart } from '@/lib/agent/learn';
import { AFTER_CHANGES, lookOver, lookedOver, worthALook } from '@/lib/agent/noticed';
import { MEND, gaps, mended, toMend } from '@/lib/agent/structure';
import { watchLineage } from '@/lib/agent/lineage';
import { languageOf, loadStanding, outlookOf, watchAgenda, watchBlueprint, watchDates, watchLate, watchNotebook, watchOverruns, watchSources, watchWorld, worldDue, type StandingInput } from '@/lib/standing';
import { indexTalk } from '@/lib/agent/topics';
import { learnFrom } from '@/lib/agent/craft';
import { hereToday, watchPresence } from '@/lib/presence';
import { commitDaily } from '@/lib/library/git';

const TICK_MS = 60_000;
/** Searching waits until the app has settled after its start. */
const WORLD_AFTER_MS = 3 * 60_000;
const SOURCES_AFTER_MS = 60_000;
/** After a failure: doubled each time, up to a day. */
const RETRY_MS = 60 * 60_000;
const COMMIT_MS = 30 * 60_000;

interface Input {
  prefs: AppPrefs;
  memory: string;
  loading: boolean;
  typeOptions: TaskTypeOption[];
  t: StandingInput['t'];
  onChange: () => Promise<void>;
}
let latest: Input | null = null;
const read = async (): Promise<StandingInput> => {
  const [tasks, relations, blocks] = await Promise.all([store.listTasks(), store.listRelations(), store.listTimeBlocks()]);
  const { prefs, memory, typeOptions, t } = latest!;
  return { tasks, index: buildTaskTreeIndex(tasks, relations), blocks, prefs, memory, typeOptions, t, now: Date.now() };
};
/** From the settings page: look now. Returns false when there is no goal. */
export async function searchNow(): Promise<boolean> {
  const o = await read();
  if (!worldDue(o, true).length) return false;
  await watchWorld(o, currentAi(), true);
  await briefNow();
  return true;
}

/** From the blueprint: ask every source now, and write today's brief anew. */
export async function briefNow(): Promise<void> {
  if (aiProvider.isAvailable()) await watchSources(await read(), lightAi(), currentAi(), true);
}

/** Runs lib/standing.ts while the app is open. */
export function useStandingBy(o: Input): void {
  latest = o;
  const { loading } = o;
  const on = o.prefs.autoFill;
  const busy = useRef(false);
  useEffect(() => {
    if (loading || DEMO) return;
    void settleWork().catch(() => {});
    let stop = false;
    let notBefore = Date.now() + WORLD_AFTER_MS;
    let wait = RETRY_MS;
    let sourcesFrom = Date.now() + SOURCES_AFTER_MS;
    let datesFrom = 0;
    let learnAfter = 0;
    let surveyFrom = 0;
    let craftFrom = 0;
    let mendFrom = 0;
    let indexFrom = 0;
    let drawFrom = Date.now() + SOURCES_AFTER_MS;
    let drawing = false;
    let agendaFrom = 0;
    let commitAt = Date.now() + TICK_MS;
    const tick = async () => {
      if (busy.current || stop) return;
      busy.current = true;
      try {
        // On days nobody comes nothing is judged, written or said (docs/ai-agent.md 5.4).
        const here = hereToday(Date.now(), latest!.prefs.dayStartHour);
        const ai = here && aiProvider.isAvailable() ? currentAi() : null;
        if (on && here) {
          if (await watchOverruns(await read(), ai)) await latest!.onChange();
          // Failing here (offline, over quota) must not keep the rest from running.
          if (Date.now() >= datesFrom && (await watchDates(await read(), ai).catch((e: unknown) => {
            datesFrom = Date.now() + RETRY_MS;
            console.warn('[dates]', e);
          }))) await latest!.onChange();
          await watchLate(await read(), !!ai);
        }
        if (here) {
          await watchBlueprint(await read());
          await watchNotebook(await read(), ai);
        }
        // What the user has changed by hand (4.9): on record once finished, and
        // gone over when they have left off.
        {
          const i = await read();
          await lookOver(i.tasks, i.index, i.now);
          if (ai && on && worthALook(i.now) && chatsReady() && !theRun()) {
            await lookedOver(i.now);
            await wake(AFTER_CHANGES, 'noticed');
          }
        }
        // What another tool has passed on (docs/ai-agent.md 6.2).
        if (ai && chatsReady() && !theRun()) {
          const p = await nextPassed().catch(() => null);
          if (p && (await passOn(p))) await passedOn(p.name);
        }
        // A folder it has just been let into is looked through once (4.5).
        if (ai && Date.now() >= surveyFrom && chatsReady() && !theRun()) {
          await loadLinked();
          const x = toSurvey();
          if (x) {
            if (await wake(SURVEY(x), `folder:${x.id}`)) await markSurveyed(x.id);
            else surveyFrom = Date.now() + RETRY_MS;
          }
        }
        // Whether the plan holds together: what leads nowhere, what no day can hold (2.6).
        if (ai && on && Date.now() >= mendFrom && chatsReady() && !theRun()) {
          const i = await read();
          const found = await toMend(gaps(i.tasks, i.index, outlookOf(i)), theMessages(), i.now);
          if (found.length) {
            if (await wake(MEND(found), 'structure')) await mended(found, i.now);
            else mendFrom = Date.now() + RETRY_MS;
          }
        }
        // What the user has said about themselves since the last look (2.21).
        if (ai && Date.now() >= learnAfter && chatsReady() && !theRun()) {
          await loadLearned();
          if (toTellApart()) await tellApart(ai).catch((e: unknown) => {
            learnAfter = Date.now() + RETRY_MS;
            console.warn('[learn]', e);
          });
          const said = toReview(theMessages(), Date.now());
          if (said.length) await review(ai, said, await store.listTasks()).catch((e: unknown) => {
            learnAfter = Date.now() + RETRY_MS;
            console.warn('[learn]', e);
          });
        }
        // The contents of the conversation (6.2).
        if (ai && Date.now() >= indexFrom && chatsReady() && !theRun()) {
          await indexTalk(ai, theMessages(), Date.now()).catch((e: unknown) => {
            indexFrom = Date.now() + RETRY_MS;
            console.warn('[contents]', e);
          });
        }
        // How they want it done, from what they took and what they left (4.8).
        if (ai && Date.now() >= craftFrom && chatsReady() && !theRun()) {
          await learnFrom(ai, theMessages(), await store.listTasks(), Date.now()).catch((e: unknown) => {
            craftFrom = Date.now() + RETRY_MS;
            console.warn('[craft]', e);
          });
        }
        if (ai && Date.now() >= agendaFrom) await watchAgenda(await read(), ai).catch((e: unknown) => {
          agendaFrom = Date.now() + RETRY_MS;
          console.warn('[agenda]', e);
        });
        // How a field came to be what it is: minutes of reading, not waited for (5.6).
        if (ai && !drawing && Date.now() >= drawFrom && latest!.prefs.worldWatch > 0) {
          drawing = true;
          void watchLineage(ai, languageOf(latest!), Date.now()).catch((e: unknown) => {
            drawFrom = Date.now() + RETRY_MS;
            console.warn('[lineage]', e);
          }).finally(() => (drawing = false));
        }
        // Reading the sources takes a while when many are due: not waited for.
        if (Date.now() >= sourcesFrom) void read().then((i) => watchSources(i, ai && lightAi(), ai)).then(() => (ai ? sortSources(lightAi()) : undefined)).catch((e: unknown) => {
          sourcesFrom = Date.now() + RETRY_MS;
          console.warn('[sources]', e);
        });
        if (Date.now() >= commitAt) {
          commitAt = Date.now() + COMMIT_MS;
          await commitDaily();
        }
        if (ai && Date.now() >= notBefore && worldDue(await read()).length) {
          // Not again at once if it fails: offline, no key, over quota.
          notBefore = Date.now() + wait;
          wait = Math.min(wait * 2, 24 * RETRY_MS);
          // Not waited for: a search takes minutes, and a task may run over meanwhile.
          void read().then((i) => watchWorld(i, ai)).then(() => (wait = RETRY_MS)).catch((e: unknown) => console.warn('[world]', e));
        }
      } catch (e) {
        console.warn('[standing by]', e);
      } finally {
        busy.current = false;
      }
    };
    const leave = watchPresence(() => void tick());
    void loadStanding().then(tick);
    const id = window.setInterval(() => void tick(), TICK_MS);
    return () => {
      stop = true;
      leave();
      window.clearInterval(id);
    };
  }, [loading, on]);
}
