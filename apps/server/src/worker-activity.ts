/**
 * One process's periodic and boot work. Close admission synchronously before waiting,
 * including callbacks that entered just before stop. This is not a cluster-wide lock.
 */
export function workerActivity() {
  let closed = false;
  let running = 0;
  let interrupted = false;
  let resolve!: () => void;
  const finished = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    stopped: () => closed,
    stop() {
      closed = true;
      if (!running) resolve();
    },
    async run(work: () => Promise<unknown>) {
      if (closed) return;
      running++;
      try {
        await work();
      } catch (error) {
        if (closed) interrupted = true;
        throw error;
      } finally {
        running--;
        if (closed && !running) resolve();
      }
    },
    async drain(idle: () => Promise<void>, until: Promise<unknown>) {
      if (!closed) throw new Error("Stop workers before draining");
      // A deadline is not proof of idleness. Keep leases if the callback or a
      // handler is still running. There is no delayed release after this race.
      const settled = Promise.all([finished, idle()]).then(() => true);
      if (!(await Promise.race([settled, until.then(() => false)]))) {
        throw new Error("Worker drain deadline reached");
      }
      if (interrupted) throw new Error("Worker callback failed during drain");
    },
  };
}
