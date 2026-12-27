/**
 * Numbers drawn from a seed: the same seed gives the same sequence on every machine.
 *
 * Reads nothing and follows no clause: it is the dice the generators beside it throw. Nothing in this folder may import from
 * `src/`, least of all from `src/semantics`: what is held to the tool must not be worked out by the tool
 * (`test/unit/independent-imports.test.ts` checks it).
 */

export class Draw {
  constructor(private state: number) {}
  /** mulberry32: a number from 0 up to 1, 1 left out. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  upTo(n: number): number { return Math.floor(this.next() * n); }
  chance(p: number): boolean { return this.next() < p; }
  of<T>(xs: readonly T[]): T { return xs[this.upTo(xs.length)]!; }
}
