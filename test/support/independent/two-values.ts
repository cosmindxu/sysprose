/**
 * Small models that may state two values for one feature, and what their text says of the questions beside.
 *
 * A usage that subsets another has some of its values (SysML 7.6.1), so a value the one states and a value an instance gives the
 * other are of one feature there. Where they differ the model contradicts itself, and so it does where an asserted relation
 * does not hold at the values. No question that reads such a feature, alone or through an asserted equation, has an answer;
 * one that reads nothing of it has the answer its own values give.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';

export interface TwoValuesQuestion {
  /** The row it is, as the report names it. */
  row: string;
  /** What the values say; `-` where a value is not given. */
  truth: 'T' | 'F' | '-';
  /** Does it read something the model contradicts itself about? */
  contradicted: boolean;
}

export interface TwoValuesCase { text: string; asked: TwoValuesQuestion[] }

const real = (n: number): string => n.toFixed(1);
const atMost = (a: number | undefined, k: number): 'T' | 'F' | '-' => (a === undefined ? '-' : a <= k ? 'T' : 'F');
const when = (yes: boolean, text: string): string => (yes ? text : '');

/** Parts for an even seed, the interfaces between two parts for an odd one. */
export const twoValues = (seed: number): TwoValuesCase => (seed % 2 === 0 ? inParts(new Draw(seed)) : betweenPorts(new Draw(seed)));

/** `p2` is one of `p1`; `w` and `v` are both a `W`, and `w` may give its `p1` another value. */
function inParts(d: Draw): TwoValuesCase {
  const maybe = (p: number, upTo = 9): number | undefined => (d.chance(p) ? 1 + d.upTo(upTo) : undefined);
  const [byDefault, own, inW] = [maybe(0.6), maybe(0.6), maybe(0.75)];
  const [x, y, k, slack] = [1 + d.upTo(9), 1 + d.upTo(9), 1 + d.upTo(9), maybe(0.35)];
  const tied = d.of(['1.0', 'w.x', 'v.x'] as const);
  // A `default` gives way to a value stated for the feature: `p2` has its own value, else the one of `p1`.
  const breaks = (a: number | undefined): boolean => slack !== undefined && a !== undefined && x > a + slack;
  const p2 = { v: own ?? byDefault, w: own ?? inW ?? byDefault };
  const v = breaks(p2.v);
  const w = (own !== undefined && inW !== undefined && own !== inW) || breaks(own) || breaks(inW) || breaks(p2.w);
  const text = `package P { private import ScalarValues::*;
  part def T { attribute a : Real${when(byDefault !== undefined, ` default = ${real(byDefault ?? 0)}`)}; attribute b : Real = 2.0 * a; }
  part def W { attribute x : Real = ${real(x)}; part p1 : T; part p2 :> p1 { ${when(own !== undefined, `attribute :>> a = ${real(own ?? 0)};`)} }
    ${when(slack !== undefined, `assert constraint far { x <= p2.a + ${real(slack ?? 0)} }`)} constraint inDef { x <= ${real(k)} } }
  part w : W { ${when(inW !== undefined, `part :>> p1 { attribute :>> a = ${real(inW ?? 0)}; }`)} constraint inW { x <= ${real(k)} } }
  part v : W;
  part other { attribute y : Real = ${real(y)}; attribute more : Real = y + 1.0; constraint inOther { more <= ${real(k)} } }
  attribute z : Real; assert constraint tie { z == other.y + ${tied} }
  ${['w.x', 'w.p1.a', 'w.p2.a', 'w.p2.b', 'v.x', 'v.p1.a', 'v.p2.a', 'other.y', 'z'].map((n) => `constraint of_${n.replaceAll('.', '_')} { ${n} <= ${real(k)} }`).join(' ')}
}`;
  const of = (name: string, value: number | undefined, contradicted: boolean): TwoValuesQuestion => ({ row: `P::${name}`, truth: atMost(value, k), contradicted });
  return {
    text,
    asked: [
      of('W::inDef', x, v || w), of('w::inW', x, w), of('of_w_x', x, w), of('of_w_p1_a', inW ?? byDefault, w), of('of_w_p2_a', p2.w, w),
      of('of_w_p2_b', p2.w === undefined ? undefined : 2 * p2.w, w), of('of_v_x', x, v), of('of_v_p1_a', byDefault, v), of('of_v_p2_a', p2.v, v),
      of('other::inOther', y + 1, false), of('of_other_y', y, false), of('of_z', y + (tied === '1.0' ? 1 : x), tied === 'w.x' ? w : tied === 'v.x' && v),
    ],
  };
}

/** `f1` is one of the interfaces `f` of `h`, joins one port to one port, and may say of itself what `f` says otherwise. */
function betweenPorts(d: Draw): TwoValuesCase {
  const maybe = (p: number): number | undefined => (d.chance(p) ? 1 + d.upTo(4) : undefined);
  const [left, right, k, y] = [1 + d.upTo(4), 1 + d.upTo(4), 1 + d.upTo(4), 1 + d.upTo(4)];
  const [ofAll, ofOne, ownPort] = [maybe(0.4), maybe(0.7), maybe(0.25)];
  const capped = d.chance(0.4);
  const portTwice = ownPort !== undefined && ownPort !== left;
  const twice = ofAll !== undefined && ofOne !== undefined && ofAll !== ofOne;
  const over = capped && [ofAll, ofOne].some((t) => t !== undefined && [left, ownPort ?? left].some((p) => p > t));
  const text = `package P { private import ScalarValues::*;
  port def N { attribute d : Real; } port def C { port p : N [2]; }
  interface def F { end e1 : N; end e2 : N; attribute t : Real; ${when(capped, 'assert constraint cap { e1.d <= t }')} constraint same { e1.d == e2.d } }
  interface def H { end n : C; end s : C; interface f : F [2] connect e1 ::> n.p to e2 ::> s.p; }
  part assy {
    part a1 { port c : C { port :>> p { attribute :>> d = ${real(left)}; } port q1 [1] :> p { ${when(ownPort !== undefined, `attribute :>> d = ${real(ownPort ?? 0)};`)} } } }
    part a2 { port c : C { port :>> p { attribute :>> d = ${real(right)}; } port q1 [1] :> p; } }
    interface h : H connect n ::> a1.c to s ::> a2.c {
      ${when(ofAll !== undefined, `interface :>> f { attribute :>> t = ${real(ofAll ?? 0)}; }`)}
      interface f1 :> f connect e1 ::> n.q1 to e2 ::> s.q1 { ${when(ofOne !== undefined, `attribute :>> t = ${real(ofOne ?? 0)};`)} constraint low { t <= ${real(k)} } } } }
  part other { attribute y : Real = ${real(y)}; constraint inOther { y <= ${real(k)} } }
}`;
  return {
    text,
    asked: [
      { row: 'P::F::same in P::assy::h::f1', truth: (ownPort ?? left) === right ? 'T' : 'F', contradicted: portTwice || (capped && (twice || over)) },
      { row: 'P::assy::h::f1::low', truth: atMost(ofOne ?? ofAll, k), contradicted: twice || over || (capped && portTwice) },
      { row: 'P::other::inOther', truth: atMost(y, k), contradicted: false },
    ],
  };
}
