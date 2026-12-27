/**
 * Values over the run of an action, drawn from a seed, with what each feature stands at in the end.
 *
 * Written from SysML 7.13.4 (KerML 7.4.11): `:=` gives a feature the value it starts with, worked out once; `=` and `default`
 * without `:=` hold all the time, so they follow what they are worked out from after each assignment (SysML 7.17.9).
 * Masses are kept in grams, 1 kg = 1000 g.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

export interface RunOfValues { text: string; /** The value of each probe at the end. */ want: Record<string, number> }

export function drawRunOfValues(seed: number): RunOfValues {
  const d = new Draw(seed);
  const int = (n: number): number => d.upTo(n);
  const a0 = int(5), plus = 1 + int(4), e0 = int(4), t0 = int(4), w0 = int(5), mass0 = 1 + int(3);
  // what is assigned: a, e, t, p.w, and the mass in grams; what is worked out from it: b, d, u, p.v and the limit
  const s = { a: a0, e: a0 + e0, t: t0, w: w0, mass: mass0 * 1000 };
  const b = (): number => s.a + plus;
  const twice = (): number => s.a * 2;
  const u = (): number => s.t + s.a;
  const v = (): number => s.w + 1;
  const limit = (): number => s.mass + 500;
  const steps: string[] = [];
  const n = 1 + int(5);
  for (let i = 0; i < n; i++) {
    const k = 1 + int(4);
    switch (int(11)) {
      case 0: steps.push(`assign a := a + ${k};`); s.a += k; break;
      case 1: steps.push(`assign a := ${k};`); s.a = k; break;
      case 2: steps.push(`assign t := t + ${k};`); s.t += k; break;
      case 3: steps.push(`assign p.w := p.w + ${k};`); s.w += k; break;
      case 4: steps.push(`assign e := b + ${k};`); s.e = b() + k; break;
      case 5: steps.push(`assign mass := mass + ${k * 100} [g];`); s.mass += k * 100; break;
      case 6: steps.push(`assign mass := ${k} [kg];`); s.mass = k * 1000; break;
      case 7: steps.push('assign t := u;'); s.t = u(); break;
      case 8: steps.push('assign a := d;'); s.a = twice(); break;
      case 9: steps.push('assign p.w := p.v + a;'); s.w = v() + s.a; break;
      case 10: steps.push('assign e := e + p.v;'); s.e = s.e + v(); break;
    }
  }
  const mark = d.of([s.mass + 400, s.mass + 500, s.mass + 600, 2500]);
  const probes = `assign o1 := b; then assign o2 := d; then assign o3 := e; then assign o4 := u; then assign o5 := p.v; then if lim > ${d.of([`${mark} [g]`, `${mark / 1000} [kg]`])} { assign o6 := 1; } else { assign o6 := 2; }`;
  const want = { o1: b(), o2: twice(), o3: s.e, o4: u(), o5: v(), o6: limit() > mark ? 1 : 2 };
  const outs = Object.keys(want).map((o) => `attribute ${o} : Integer := 0;`).join(' ');
  const text = `part h { attribute a : Integer := ${a0}; attribute b : Integer = a + ${plus}; attribute d : Integer default a * 2; attribute e : Integer := a + ${e0};
    attribute mass : MassValue := ${mass0} [kg]; attribute lim : MassValue = mass + 500 [g]; part p { attribute w : Integer := ${w0}; attribute v : Integer = w + 1; }
    action ac { attribute t : Integer := ${t0}; attribute u : Integer = t + a; ${outs}
      first start; then ${steps.join(' then ')} then ${probes} then done; } }`;
  return { text, want };
}
