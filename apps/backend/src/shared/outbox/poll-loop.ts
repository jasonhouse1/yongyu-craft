export function createPollLoop(run: (shouldStop: () => boolean) => Promise<void>, intervalMs = 3000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  let started = false;
  let stopped = false;

  function schedule() {
    if (!stopped) timer = setTimeout(tick, intervalMs);
  }

  function tick() {
    if (stopped || active) return;
    active = Promise.resolve()
      .then(() => { if (!stopped) return run(() => stopped); })
      .catch(() => console.error("POLL_FAILED"))
      .finally(() => {
        active = undefined;
        schedule();
      });
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      schedule();
    },
    stopScheduling() {
      stopped = true;
      clearTimeout(timer);
    },
    drain: () => active ?? Promise.resolve(),
  };
}
