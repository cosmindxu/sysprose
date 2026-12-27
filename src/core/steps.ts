/**
 * Work written once and run either way: a generator that yields where the
 * page may draw, run by the page a few steps at a time, and by everything else
 * (the command line, the API, a test) to its end with {@link drain}.
 *
 * A generator of this kind yields only between whole pieces of work, never
 * while a table it shares with other callers is half filled. It is of the model
 * as it was when it began: whoever runs it in steps drops it when the model's
 * `rev` has moved.
 */
export type Steps<T> = Generator<void, T>;

/** Run `steps` to its end in one piece. */
export function drain<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
