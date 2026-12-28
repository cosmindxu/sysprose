/**
 * Models in which two places of the text say something of one feature, with what each question comes to by hand.
 *
 * A reference with a value is the feature it names (`ref part r : W = w;`), so what is said of r is said of w: by a binding
 * (`bind r.x = g;`), or by a value that r states itself, in its body or by its type. An element of two types has a feature of
 * both, with what each says of it (KerML 7.3.2.3). A `default` is the value only where nothing else gives one (KerML 7.4.11), so of
 * a stated value and a default the stated one is the value; of two that differ and are of one kind neither is, and no answer is right.
 * What is said in one part of a type is said of that part alone.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** A number the text gives, and whether as a `default`. */
interface Given { n: number; soft: boolean }
export interface OneFeature {
  text: string;
  form: string;
  /** Each constraint, by its name in the package: whether it holds, `undefined` where the text gives the feature no one value. */
  asked: { name: string; holds: boolean | undefined; text: string }[];
}

const real = (n: number): string => n.toFixed(1);
const says = (g: Given): string => `${g.soft ? 'default ' : ''}= ${real(g.n)}`;

/** The value of a feature by all that is said of it. */
function together(all: readonly (Given | undefined)[]): number | undefined {
  const said = all.filter((g) => g !== undefined);
  const firm = said.filter((g) => !g.soft);
  const of = new Set((firm.length > 0 ? firm : said).map((g) => g.n));
  return of.size === 1 ? [...of][0] : undefined;
}

const KINDS = ['part', 'port', 'item', 'attribute'] as const;

export function drawOneFeature(seed: number): OneFeature {
  const d = new Draw(seed * 7919 + 13);
  return d.chance(0.6) ? overReference(d) : ofTwoTypes(d);
}

const number = (d: Draw): number => 1 + d.upTo(3);
const given = (d: Draw, soft = 0.5): Given => ({ n: number(d), soft: d.chance(soft) });

class Questions {
  readonly asked: OneFeature['asked'] = [];
  readonly text: string[] = [];
  constructor(private readonly d: Draw) {}
  ask(path: string, value: number | undefined): void {
    const [n, op] = [number(this.d), this.d.of(['==', '<=', '>='])];
    const name = `c${this.asked.length}`;
    const text = `constraint ${name} { ${path} ${op} ${real(n)} }`;
    this.text.push(text);
    this.asked.push({ name, text, holds: value === undefined ? undefined : op === '==' ? value === n : op === '<=' ? value <= n : value >= n });
  }
}

function overReference(d: Draw): OneFeature {
  const kind = d.of(['part', 'port', 'item'] as const);
  const base = { n: number(d), soft: true };
  const own = d.chance(0.4) ? given(d, 0.3) : undefined;
  const g = given(d, 0.4);
  const told = given(d, 0.3);
  const isDeep = d.chance(0.25);
  const x = isDeep ? 'i.x' : 'x';
  const inside = (v: Given): string => (isDeep ? `{ ${kind} :>> i { attribute :>> x ${says(v)}; } }` : `{ attribute :>> x ${says(v)}; }`);
  const lines = isDeep
    ? [`${kind} def I { attribute x : Real ${says(base)}; }`, `${kind} def W { ${kind} i : I; }`]
    : [`${kind} def W { attribute x : Real ${says(base)}; }`];
  const w = own === undefined ? `${kind} w : W;` : `${kind} w : W ${inside(own)}`;
  const bind = (r: string, by: string): string => (d.chance(0.5) ? `bind ${r}.${x} = ${by};` : `bind ${by} = ${r}.${x};`);
  const q = new Questions(d);
  const here = [own ?? base];
  // Of one part of the type alone, of the type, of a part inside a part, or in the reference itself.
  const form = d.of(['a binding in one part', 'a binding by a path', 'a binding in the type', 'a value in the reference', 'a value by the type of the reference', 'the reference in the special']);
  const s = `attribute g : Real ${says(g)};`;
  const both = (one: number | undefined, other: number | undefined): void => {
    for (const [name, value] of [['s1', one], ['s2', other]] as const) for (const f of ['w', 'r']) if (d.chance(0.8)) q.ask(`${name}.${f}.${x}`, value);
  };
  const alone = together(here);
  if (form === 'a binding in one part') {
    lines.push(`part def S { ${s} ${w} ref ${kind} r : W = w; }`, `part s1 : S { ${bind('r', 'g')} }`, 'part s2 : S;');
    both(together([...here, g]), alone);
  } else if (form === 'a binding by a path') {
    lines.push(`part def S { ${s} ${w} ref ${kind} r : W = w; }`, 'part s1 : S;', 'part s2 : S;', bind('s1.r', 's1.g'));
    both(together([...here, g]), alone);
  } else if (form === 'a binding in the type') {
    // The one part gives g another number, where g is a default.
    const anew = g.soft && d.chance(0.6) ? given(d, 0) : undefined;
    lines.push(`part def S { ${s} ${w} ref ${kind} r : W = w; ${bind('r', 'g')} }`, anew === undefined ? 'part s1 : S;' : `part s1 : S { attribute :>> g ${says(anew)}; }`, 'part s2 : S;');
    both(together([...here, anew ?? g]), together([...here, g]));
  } else if (form === 'a value in the reference') {
    lines.push(`part def S { ${w} ref ${kind} r : W = w ${inside(told)} }`, 'part s1 : S;', `part def T { ${w} ref ${kind} r : W = w; }`, 'part s2 : T;');
    both(together([...here, told]), alone);
  } else if (form === 'a value by the type of the reference') {
    lines.push(`${kind} def W5 :> W ${inside(told)}`, `part def S { ${w} ref ${kind} r : W5 = w; }`, 'part s1 : S;', `part def T { ${w} ref ${kind} r : W = w; }`, 'part s2 : T;');
    both(together([...here, told]), alone);
  } else {
    const isSaid = d.chance(0.5);
    lines.push(`part def S { ${s} ${w} ref ${kind} r : W${isSaid ? ` ${inside(told)}` : ';'} ${isSaid ? '' : bind('r', 'g')} }`, `part s1 : S { ref ${kind} :>> r = w; }`, 'part s2 : S;');
    const value = together([...here, isSaid ? told : g]);
    for (const f of ['w', 'r']) q.ask(`s1.${f}.${x}`, value);
    q.ask(`s2.w.${x}`, alone);
  }
  return { text: [...lines, ...q.text].join('\n'), form, asked: q.asked };
}

function ofTwoTypes(d: Draw): OneFeature {
  const kind = d.of(KINDS);
  const base = { n: number(d), soft: true };
  const [one, two] = [given(d, 0.4), given(d, 0.4)];
  const isOther = d.chance(0.25);
  const isRenamed = kind !== 'attribute' && d.chance(0.2);
  const q = new Questions(d);
  // The one they both have by a definition of theirs, or in the body.
  const redefines = (v: Given, name: string, k: number): string[] =>
    isRenamed ? [`${kind} def V${k} :> V { attribute :>> ${name} ${says(v)}; }`, `part def A${k} :> A { ${kind} :>> v : V${k}; }`] : [`part def A${k} :> A { ${kind} :>> v { attribute :>> ${name} ${says(v)}; } }`];
  const own = one.soft && two.soft && !isOther && d.chance(0.3) ? given(d, 0) : undefined;
  const types = d.of(['A1, A2', 'A2, A1']);
  const lines = [
    `${kind} def V { attribute x : Real ${says(base)}; attribute z : Real ${says(base)}; }`,
    `part def A { ${kind} v : V; }`,
    ...redefines(one, 'x', 1),
    ...redefines(two, isOther ? 'z' : 'x', 2),
  ];
  const body = own === undefined ? ';' : ` { ${kind} :>> v { attribute :>> x ${says(own)}; } }`;
  const isInType = d.chance(0.3);
  lines.push(...(isInType ? [`part def Y :> ${types}${body}`, 'part y : Y;'] : [`part y : ${types}${body}`]), 'part y1 : A1;');
  // A value of theirs takes the place of what V has.
  q.ask('y.v.x', own?.n ?? together(isOther ? [one] : [one, two]));
  q.ask('y.v.z', isOther ? two.n : base.n);
  q.ask('y1.v.x', one.n);
  if (d.chance(0.5)) q.ask('y.v.x', own?.n ?? together(isOther ? [one] : [one, two]));
  return { text: [...lines, ...q.text].join('\n'), form: `two types, ${/^[ai]/.test(kind) ? 'an' : 'a'} ${kind}`, asked: q.asked };
}
