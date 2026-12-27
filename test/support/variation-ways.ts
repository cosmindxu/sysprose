/**
 * A name through a variation, which has no one value: the ways to write one, each with what the text says, and the surfaces each
 * is asked of (test/integration/proof-readings-*).
 */
import { askAllEverywhere, askAllReports, askAlone, type Truth, type Way } from './one-reading';
import { inTexts } from './together';

/** The surfaces that answer, and otherwise than the text. */
export const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, t]) => t !== '-' && t !== truth).map(([s, t]) => `${s} ${t}`);
export const wrongApplied = (got: Record<string, Truth[]>, truth: readonly Truth[]): string[] =>
  Object.entries(got).flatMap(([s, all]) => all.filter((t) => t !== '-' && !truth.includes(t)).map((t) => `${s} ${t}`));

export const Q = 'part def Q { attribute q : Real default = 1.0; }';
export const VARIANTS = 'variant part va { attribute :>> q = 5.0; } variant part vb { attribute :>> q = 6.0; }';
export const PT = `variation part pt : Q { ${VARIANTS} }`;

export const ELSEWHERE = 'part xa : Q { attribute :>> q = 5.0; } part xb : Q { attribute :>> q = 6.0; }';
export const REFERS = 'variation part pt : Q { variant xa; variant xb; }';
export const NESTED = 'part def N { attribute q : Real default = 1.0; } part def M { part n : N; }';

/** A name through a variation, by the variation itself: `pt.q <= 2.0` is false in both variants, and true at what the type says of q. */
export const VARIATIONS: Way[] = [
  { name: 'a usage', beside: Q, holds: PT, relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'typed by a variation', beside: `${Q} variation part def V :> Q { ${VARIANTS} }`, holds: 'part pt : V;', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'an attribute', holds: 'variation attribute w : Real default = 1.0 { variant attribute wa : Real = 5.0; variant attribute wb : Real = 6.0; }', relation: 'w <= 2.0', truth: '-' },
  { name: 'an attribute with one value', holds: 'variation attribute w : Real = 1.0 { variant attribute wa : Real = 5.0; }', relation: 'w <= 2.0', truth: '-' },
  { name: 'a port', beside: 'port def Q { attribute q : Real default = 1.0; }', holds: 'variation port pt : Q { variant port va { attribute :>> q = 5.0; } }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'of the variants’ own types', beside: `${Q} part def Q2 :> Q { attribute :>> q = 9.0; }`, holds: 'variation part pt : Q { variant part va : Q2; variant part vb : Q2; }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'further in', beside: `part def N { attribute q : Real default = 1.0; } part def M { part n : N; }`, holds: 'variation part pt : M { variant part va { part :>> n { attribute :>> q = 5.0; } } }', relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'further in, past a step it has itself', beside: `part def N { attribute q : Real default = 1.0; attribute z : Real; } part def M { part n : N; }`, holds: 'variation part pt : M { part :>> n { attribute :>> z = 3.0; } variant part va { part :>> n { attribute :>> q = 5.0; } } }', relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'a value the variation has itself', beside: Q, holds: `variation part pt : Q { attribute :>> q default = 1.5; ${VARIANTS} }`, relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'derived from one', beside: 'part def Q { attribute k : Real default = 0.5; attribute q : Real = k * 2.0; }', holds: 'variation part pt : Q { variant part va { attribute :>> k = 5.0; } }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'bound in a variant', beside: 'part def Q { attribute q : Real default = 1.0; attribute k : Real; }', holds: 'variation part pt : Q { variant part va { attribute :>> k = 5.0; bind q = k; } }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'bound out of it', beside: Q, holds: `${PT} attribute t : Real; bind t = pt.q;`, relation: 't <= 2.0', truth: '-' },
  { name: 'a value over it', beside: Q, holds: `${PT} attribute t : Real = pt.q * 1.0;`, relation: 't <= 2.0', truth: '-' },
  { name: 'subset by another part', beside: Q, holds: `${PT} part p2 :> pt;`, relation: 'p2.q <= 2.0', truth: '-' },
  { name: 'a variation of a part that is one', beside: `${Q} part def B { ${PT} }`, holds: 'part b : B;', relation: 'b.pt.q <= 2.0', truth: '-' },
  { name: 'restated beside no variant', beside: `${Q} part def B { ${PT} }`, holds: 'part b : B { part :>> pt { attribute :>> q = 1.5; } }', relation: 'b.pt.q <= 2.0', truth: '-' },
  { name: 'restated by a path', beside: `part def Q { attribute q : Real; } part def B { ${PT} }`, holds: 'part b : B { attribute :>> pt.q = 1.5; }', relation: 'b.pt.q <= 2.0', truth: '-' },
];

/** By what the variants change or do not, by a variant, and by variants that are parts declared elsewhere, that rename what they redefine, or that hold a variation. */
export const VARIANTS_THEMSELVES: Way[] = [
  // What no variant changes is one value in every configuration, and a variant named by itself has its own.
  { name: 'a value no variant changes', beside: Q, holds: 'variation part pt : Q { variant part va; variant part vb; }', relation: 'pt.q <= 2.0', truth: 'T' },
  { name: 'a value one variant repeats', beside: Q, holds: 'variation part pt : Q { variant part va { attribute :>> q = 1.0; } variant part vb; }', relation: 'pt.q <= 2.0', truth: 'T' },
  { name: 'beside one the variants change', beside: 'part def Q { attribute q : Real default = 1.0; attribute z : Real = 3.0; }', holds: PT, relation: 'pt.z <= 2.0', truth: 'F' },
  { name: 'a variant', beside: Q, holds: PT, relation: 'pt.va.q <= 2.0', truth: 'F' },
  { name: 'a variant that leaves the default', beside: Q, holds: 'variation part pt : Q { variant part va { attribute :>> q = 5.0; } variant part vb; }', relation: 'pt.vb.q <= 2.0', truth: 'T' },
  // Variants that name parts declared elsewhere, a redefinition with a name of its own, and a variation in a variant.
  { name: 'of parts elsewhere', beside: `${Q} ${ELSEWHERE}`, holds: REFERS, relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'of parts elsewhere that agree', beside: `${Q} part xa : Q; part xb : Q { attribute :>> q = 1.0; }`, holds: REFERS, relation: 'pt.q <= 2.0', truth: 'T' },
  { name: 'of parts elsewhere, by their types', beside: `${Q} part def QA :> Q { attribute :>> q = 5.0; } part xa : QA; part xb : Q;`, holds: REFERS, relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'of parts elsewhere, further in', beside: `part def N { attribute q : Real default = 1.0; } part def Q { part n : N; } part xa : Q { part :>> n { attribute :>> q = 5.0; } } part xb : Q;`, holds: REFERS, relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'bound in a part elsewhere', beside: `${Q} part xa : Q { attribute z : Real = 5.0; bind q = z; } part xb : Q;`, holds: REFERS, relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'redefined under another name', beside: Q, holds: 'variation part pt : Q { variant part va { attribute qa :>> q = 5.0; } variant part vb; }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'redefined under another name by the variant’s type', beside: `${Q} part def QA :> Q { attribute qa :>> q = 5.0; }`, holds: 'variation part pt : Q { variant part va : QA; variant part vb; }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'further in, under other names', beside: 'part def N { attribute q : Real default = 1.0; } part def M { part n : N; }', holds: 'variation part pt : M { variant part va { part na :>> n { attribute qa :>> q = 5.0; } } variant part vb; }', relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'a variation in a variant', beside: NESTED, holds: `variation part pt : M { variant part va { variation part :>> n { variant part n1 { attribute :>> q = 5.0; } variant part n2; } } variant part vb; }`, relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'a variation in a variant, by its type', beside: `${NESTED} variation part def V :> N { variant part n1 { attribute :>> q = 5.0; } variant part n2; }`, holds: 'variation part pt : M { variant part va { part :>> n : V; } variant part vb; }', relation: 'pt.n.q <= 2.0', truth: '-' },
  { name: 'a variation of the value in a variant', beside: Q, holds: 'variation part pt : Q { variant part va { variation attribute :>> q { variant attribute q1 = 5.0; variant attribute q2 = 6.0; } } variant part vb; }', relation: 'pt.q <= 2.0', truth: '-' },
  { name: 'beside what a variation in a variant changes', beside: NESTED.replace('N {', 'N { attribute z : Real default = 1.0;'), holds: `variation part pt : M { variant part va { variation part :>> n { variant part n1 { attribute :>> q = 5.0; } variant part n2; } } variant part vb; }`, relation: 'pt.n.z <= 2.0', truth: 'T' },
];

/** Every surface on each of `ways`. */
export const answering = (ways: readonly Way[]): ((way: Way) => Promise<Record<string, Truth>>) => {
  const shared = inTexts(ways, async (some) => {
    const [everywhere, reports] = [await askAllEverywhere(some), await askAllReports(some)];
    return some.map((_, i) => ({ ...everywhere[i]!, ...reports[i]! }));
  }, 6);
  return async (way) => ({ ...(await shared(way)), ...(await askAlone(way)) });
};
