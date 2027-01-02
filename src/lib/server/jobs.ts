import { m } from '#lib/paraglide/messages.js';
import { DomainError } from './errors.js';

const started = new Set<string>();
const running = new Set<Promise<void>>();
/** What should have started during a pause. */
const waiting = new Set<() => Promise<void>>();
let isPaused = false;

/**
 * Runs a task right away and then at an interval, for as long as the server is running. Starting it
 * again has no effect. A run that takes longer than the interval is not started a second time.
 */
export function startJob(
  name: string,
  intervalMs: number,
  task: () => void | Promise<unknown>,
): void {
  if (started.has(name)) return;
  started.add(name);

  let current: Promise<void> | null = null;
  const execute = async () => {
    await Promise.resolve(); // The job is among the running ones before it does anything
    try {
      await task();
    } catch (err) {
      console.error(`[matryo] ${name} failed:`, err);
    }
  };
  const run = async () => {
    if (current) return;
    if (isPaused) {
      waiting.add(run);
      return;
    }
    current = execute();
    running.add(current);
    await current;
    running.delete(current);
    current = null;
  };
  void run();
  setInterval(run, intervalMs).unref();
}

/** Long jobs look at this between two steps and stop early. The next run does the rest. */
export function shouldJobsStop(): boolean {
  return isPaused;
}

/** Runs something once, which `withoutJobs` waits for as it does for jobs. */
export async function runAsJob<T>(task: () => Promise<T>): Promise<T> {
  if (isPaused) throw new DomainError(409, m.a_backup_or_reset_is_already_running());
  const run = task();
  const done = run.then(
    () => {},
    () => {},
  );
  running.add(done);
  try {
    return await run;
  } finally {
    running.delete(done);
  }
}

/**
 * Waits for jobs that are running, and starts others only after the task. There can be only one such
 * task at a time.
 */
export async function withoutJobs<T>(task: () => Promise<T>): Promise<T> {
  // A proxy can end the request of a long task. Trying again must not start a second one, which
  // would delete what people have added after the first one.
  if (isPaused) throw new DomainError(409, m.a_backup_or_reset_is_already_running());
  isPaused = true;
  try {
    await Promise.all(running);
    return await task();
  } finally {
    isPaused = false;
    for (const run of waiting) void run();
    waiting.clear();
  }
}
