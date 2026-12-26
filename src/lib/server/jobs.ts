const started = new Set<string>();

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

  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await task();
    } catch (err) {
      console.error(`[matryo] ${name} failed:`, err);
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, intervalMs).unref();
}
