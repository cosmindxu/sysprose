/**
 * Random actions whose steps pass values on by flows, bindings and parameters, and whose steps are redefined by statements of the same
 * and of another kind, with every value each attribute can end with in any order the text allows (SysML v2 §7.16, §7.17). It takes
 * nothing from the product: the text is written and worked out here. A step that is two kinds of step at once is taken to do what
 * either says, or both. In some, steps written in a part of a part are performed, or features of parts are assigned by a path, and
 * those features are read under each name they have: a path, a longer one, an alias, a binding, a parameter. In some, steps hold
 * steps that pass values on, at more than one level and under the same names.
 *
 * NEVER import from `src/` here: what this file says a value can be is held against the product.
 */
export interface FlowModel {
  text: string;
  ends: Record<string, Set<number>>;
  init: Record<string, number>;
  mixed: boolean;
  /** Too many orders to go through: `ends` is not all of them. */
  capped: boolean;
  /**
   * Every statement of it is one that a run performs, no two that touch one value are in no order, and nothing is cut: a run has no
   * reason not to tell every value. `whole`: and none to say that it is not complete.
   */
  settled: boolean;
  whole: boolean;
}

const rng = (s: number) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type At = { w?: string; e?: [string | null, number]; term?: boolean; pre: number[] };
interface Alt {
  atoms: Array<Omit<At, 'pre'> & { pre: number[] }>;
}
interface N {
  name: string;
  base?: string;
  own?: string;
  text: string;
  alts: Alt[];
  flows: string[];
  mixed?: boolean;
  needs?: string;
}
/** The model of `seed`, with every value each attribute can end with. `mixed`: a step in it is two kinds of step at once. */
export function flowModel(seed: number): FlowModel {
  const r = rng(seed * 31 + 7);
  const pick = <T>(x: T[]): T => x[Math.floor(r() * x.length)]!;
  const V = ['x', 'y', 'z'];
  const redef = r() < 0.5;
  const n = 3 + Math.floor(r() * 3);
  const nodes: N[] = [];
  const prods: string[] = [];
  const as = (): { t: string; at: Omit<At, 'pre'> } => {
    const w = pick(V);
    const c = 1 + Math.floor(r() * 5);
    const v = r() < 0.65 ? pick(V) : null;
    return { t: `assign ${w} := ${v ? `${v} + ` : ''}${c};`, at: { w, e: [v, c] } };
  };
  const seqOf = (n: number): { t: string; al: Alt } => {
    let t = '';
    const atoms: At[] = [];
    for (let i = 0; i < n; i++) {
      const s = as();
      const then = i > 0 && r() < 0.7;
      t += `${then ? 'then ' : ''}${s.t} `;
      atoms.push({ ...s.at, pre: then ? [i - 1] : [] });
    }
    return { t, al: { atoms } };
  };
  let mixedSeen = false;
  // A choice of its own, so that the other models stay as they are.
  const q = rng(seed * 17 + 3);
  const one = <T>(x: T[]): T => x[Math.floor(q() * x.length)]!;
  const far = q() < 0.5;
  const typed = q() < 0.4;
  /** What x, y and z are where the steps of `lib` are written, and the names each feature of a part has in h. */
  const THERE: Record<string, string> = { x: 'a.x', y: 'a.lib.y', z: 'z' };
  const NAMES: Record<string, string[]> = { 'a.x': ['a.x', 'h.a.x', 'la.x', 'w'], 'a.lib.y': ['a.lib.y', 'h.a.lib.y', 'la.lib.y'], 'b.x': ['b.x', 'h.b.x'] };
  const libSteps: string[] = [];
  const q3 = rng(seed * 13 + 5);
  const some = <T>(x: T[]): T => x[Math.floor(q3() * x.length)]!;
  const deep = q3() < 0.6;
  const defs: string[] = [];
  let refused = false;
  for (let i = 0; i < n; i++) {
    const nm = `n${i}`;
    if (deep && q3() < 0.4) {
      const [c, d] = [1 + Math.floor(q3() * 5), 1 + Math.floor(q3() * 5)];
      const v = q3() < 0.6 ? some(V) : null;
      const from = v === null ? `${c}` : `${v} + ${c}`;
      const w = some(V);
      const how = q3();
      const o = `${nm}.a.o`;
      if (how < 0.15) {
        // A call of an action with a step in it.
        defs.push(`action def F${i} { in k : Integer; out o : Integer := 0; action a { out q : Integer := 0; assign q := k + ${d}; } then assign o := a.q; }`);
        nodes.push({ name: nm, text: `action ${nm} : F${i} { in k = ${from}; }`, alts: [{ atoms: [{ w: o, e: [v, c + d], pre: [] }, { w: `${nm}.o`, e: [o, 0], pre: [0] }] }], flows: [] });
        prods.push(nm);
        continue;
      }
      const a = q3() < 0.7 ? `action a { out o : Integer := 0; assign o := ${from}; }` : `action a { attribute t : Integer := 0; out o : Integer := 0; assign t := ${from}; then assign o := t; }`;
      const out = how < 0.4;
      const to = out ? 'o' : w;
      const b = some([`then assign ${to} := a.o + ${d};`, `then action b { in i : Integer = a.o; assign ${to} := i + ${d}; }`, `then action b { in i : Integer; assign ${to} := i + ${d}; } flow a.o to b.i;`, `then action b { in i : Integer; assign ${to} := i + ${d}; } bind a.o = b.i;`]);
      const body = `${a} ${b}`;
      const atoms = [{ w: o, e: [v, c] as [string | null, number], pre: [] }, { w: out ? `${nm}.o` : w, e: [o, d] as [string | null, number], pre: [0] }];
      if (!out && q3() < 0.2) {
        defs.push(`action lib${i} { ${body} }`);
        nodes.push({ name: nm, text: `action ${nm} { perform lib${i}; }`, alts: [{ atoms }], flows: [] });
      } else nodes.push({ name: nm, text: `action ${nm} { ${out ? 'out o : Integer := 0; ' : ''}${!out && q3() < 0.3 ? `action k { ${body} }` : body} }`, alts: [{ atoms }], flows: [] });
      if (out) prods.push(nm);
      continue;
    }
    if (far && q() < 0.45) {
      const c = 1 + Math.floor(q() * 5);
      const how = q();
      if (how < 0.45) {
        const w = one(V);
        const v = q() < 0.5 ? one(V) : null;
        const said = `assign ${w} := ${v ? `${v} + ` : ''}${c};`;
        const step = `s${i}`;
        refused = true;
        libSteps.push(q() < 0.5 ? `action ${step} ${said}` : `action ${step} { ${said} }`);
        const by = one([`perform action ${nm} :> a.lib.${step};`, `action ${nm} { perform a.lib.${step}; }`, `action ${nm} if 1 == 1 { perform a.lib.${step}; }`, `action ${nm} { perform h.a.lib.${step}; }`]);
        nodes.push({ name: nm, text: by, alts: [{ atoms: [{ w: THERE[w]!, e: [v ? THERE[v]! : null, c], pre: [] }] }], flows: [] });
      } else if (how < 0.55) {
        const w = one(['a.x', 'a.lib.y', 'b.x']);
        refused = true;
        nodes.push({ name: nm, text: `action ${nm} { assign ${w} := ${c}; }`, alts: [{ atoms: [{ w, e: [null, c], pre: [] }] }], flows: [] });
      } else if (how < 0.65) nodes.push({ name: nm, text: `action ${nm} assign xa := ${c};`, alts: [{ atoms: [{ w: 'x', e: [null, c], pre: [] }] }], flows: [] });
      else {
        const v = one(['a.x', 'a.x', 'a.lib.y', 'b.x']);
        const by = one(NAMES[v]!);
        const w = one(V);
        const form = one([`action ${nm} assign ${w} := ${by} + ${c};`, `action ${nm} { in i : Integer = ${by}; assign ${w} := i + ${c}; }`, `action ${nm} { in i : Integer; bind i = ${by}; assign ${w} := i + ${c}; }`]);
        nodes.push({ name: nm, text: form, alts: [{ atoms: [{ w, e: [v, c], pre: [] }] }], flows: [] });
      }
      continue;
    }
    const t = r();
    if (t < 0.28) {
      // producer
      const k = 1 + Math.floor(r() * 2);
      let tx = 'out o : Integer := 0; ';
      const atoms: At[] = [];
      for (let j = 0; j < k; j++) {
        const v = r() < 0.5 ? pick(V) : null;
        const c = 1 + Math.floor(r() * 5);
        const then = j > 0 && r() < 0.5;
        tx += `${then ? 'then ' : ''}assign o := ${v ? `${v} + ` : ''}${c}; `;
        atoms.push({ w: `${nm}.o`, e: [v, c], pre: then ? [j - 1] : [] });
      }
      nodes.push({ name: nm, text: `action ${nm} { ${tx}}`, alts: [{ atoms }], flows: [] });
      prods.push(nm);
    } else if (t < 0.62 && prods.length) {
      // consumer or one that passes on
      const p = pick(prods);
      const c = 1 + Math.floor(r() * 3);
      const how = r();
      const inn = how < 0.5 ? 'in i : Integer;' : how < 0.6 ? 'in i : Integer := 50;' : how < 0.8 ? `in i : Integer = ${p}.o;` : 'in i : Integer;';
      const fl = how < 0.6 ? [`flow ${p}.o to ${nm}.i;`] : how < 0.8 ? [] : [`bind ${p}.o = ${nm}.i;`];
      if (r() < 0.4) {
        nodes.push({
          name: nm,
          text: `action ${nm} { ${inn} out o : Integer := 0; assign o := i + ${c}; }`,
          alts: [{ atoms: [{ w: `${nm}.o`, e: [`${p}.o`, c], pre: [] }] }],
          flows: fl,
        });
        prods.push(nm);
      } else {
        const w = pick(V);
        nodes.push({ name: nm, text: `action ${nm} { ${inn} assign ${w} := i + ${c}; }`, alts: [{ atoms: [{ w, e: [`${p}.o`, c], pre: [] }] }], flows: fl });
      }
      nodes.at(-1)!.needs = p;
    } else if (t < 0.7 && prods.length) {
      const p = pick(prods);
      const w = pick(V);
      nodes.push({ name: nm, text: `action ${nm} assign ${w} := ${p}.o;`, alts: [{ atoms: [{ w, e: [`${p}.o`, 0], pre: [] }] }], flows: [] });
      nodes.at(-1)!.needs = p;
    } else if (redef && t < 0.9) {
      const kinds = ['plain', 'assign', 'steps', 'term'] as const;
      const b = pick([...kinds]);
      const o = pick(['assign', 'steps', 'if'] as const);
      const B = b === 'assign' ? as() : undefined;
      const Bs = b === 'steps' ? seqOf(1 + Math.floor(r() * 2)) : undefined;
      const base = b === 'plain' ? `action ${nm};` : b === 'term' ? `action ${nm} terminate;` : b === 'assign' ? `action ${nm} ${B!.t}` : `action ${nm} { ${Bs!.t}}`;
      const O = o === 'assign' ? as() : undefined;
      const Os = o !== 'assign' ? seqOf(1 + Math.floor(r() * 2)) : undefined;
      const own = o === 'assign' ? `action :>> ${nm} ${O!.t}` : o === 'steps' ? `action :>> ${nm} { ${Os!.t}}` : `action :>> ${nm} if 1 == 1 { ${Os!.t}}`;
      const oA: At[] = O ? [{ ...O.at, pre: [] }] : (Os!.al.atoms as At[]);
      const bA: At[] = b === 'term' ? [{ term: true, pre: [] }] : B ? [{ ...B.at, pre: [] }] : Bs ? (Bs.al.atoms as At[]) : [];
      const bothA: At[] = [...oA, ...bA.map((x) => ({ ...x, pre: x.pre.map((q) => q + oA.length) }))];
      const mixed = !(b === 'plain' || b === o);
      // steps over steps: it has both; one of its kind: what it says replaces
      const alts: Alt[] = !mixed ? (b === 'steps' ? [{ atoms: bothA }] : [{ atoms: oA }]) : [{ atoms: oA }, { atoms: bothA }, { atoms: bA }];
      mixedSeen ||= mixed;
      nodes.push({ name: nm, base, own, text: base, alts, flows: [], mixed });
    } else if (t < 0.95) {
      const s = as();
      nodes.push({ name: nm, text: `action ${nm} ${s.t}`, alts: [{ atoms: [{ ...s.at, pre: [] }] }], flows: [] });
    } else nodes.push({ name: nm, text: `action ${nm} terminate;`, alts: [{ atoms: [{ term: true, pre: [] }] }], flows: [] });
  }
  const edges: Array<[number, number]> = [];
  for (let i = 1; i < n; i++) {
    const need = nodes[i]!.needs;
    if (need && r() < 0.9) edges.push([Number(need.slice(1)), i]);
    if (r() < 0.75) edges.push([i - 1, i]);
    else if (r() < 0.4 && i > 1) edges.push([Math.floor(r() * (i - 1)), i]);
  }
  const E = [...new Set(edges.map((e) => e.join()))].map((e) => e.split(',').map(Number) as [number, number]);
  const init: Record<string, number> = { x: 1, y: 2, z: 0, ...(far ? { 'a.x': 10, 'a.lib.y': 20, 'b.x': typed ? 10 : 30 } : {}) };
  const order = E.map(([p, q]) => `first n${p} then n${q};`).join(' ');
  const fl = nodes.flatMap((q) => q.flows).join(' ');
  const held = `attribute x : Integer := 10; part lib { attribute y : Integer := 20; ${libSteps.join(' ')} }`;
  const parts = !far ? '' : ` ${typed ? `part def A { ${held} } part a : A; part b : A;` : `part a { ${held} } part b { attribute x : Integer := 30; }`} alias la for a; alias xa for x; attribute w : Integer; bind w = a.x;`;
  const attrs = `attribute x : Integer := 1; attribute y : Integer := 2; attribute z : Integer := 0;${parts}${defs.length === 0 ? '' : ` ${defs.join(' ')}`}`;
  const text = redef
    ? `part h { ${attrs} action def D0 { ${nodes.map((q) => q.text).join(' ')} ${order} ${fl} } action ac : D0 { ${nodes.map((q) => q.own ?? '').join(' ')} } }`
    : `part h { ${attrs} action ac { ${nodes.map((q) => q.text).join(' ')} ${order} ${fl} } }`;
  // reference
  const res: Record<string, Set<number>> = { x: new Set(), y: new Set(), z: new Set() };
  let states = 0;
  let settled = !refused && !mixedSeen;
  let whole = settled;
  const combos = nodes.reduce<Alt[][]>((acc, q) => acc.flatMap((x) => q.alts.map((al) => [...x, al])), [[]]);
  for (const combo of combos) {
    const atoms: At[] = [];
    const span = combo.map((al) => {
      const at = atoms.length;
      for (const x of al.atoms) atoms.push({ ...x, pre: x.pre.map((q) => q + at) });
      return [at, atoms.length] as const;
    });
    // a node with no atoms still orders: use closure over nodes
    const before = nodes.map(() => new Set<number>());
    for (let i = 0; i < n; i++)
      for (const [p, q] of E)
        if (q === i) {
          before[i]!.add(p);
          for (const y of before[p]!) before[i]!.add(y);
        }
    span.forEach(([f, t], i) => {
      for (let k = f; k < t; k++) for (const p of before[i]!) for (let m = span[p]![0]; m < span[p]![1]; m++) atoms[k]!.pre.push(m);
    });
    const past: Array<Set<number>> = [];
    const pastOf = (k: number): Set<number> => (past[k] ??= new Set(atoms[k]!.pre.flatMap((p) => [p, ...pastOf(p)])));
    atoms.forEach((x, k) =>
      atoms.forEach((y, m) => {
        if (k === m || pastOf(k).has(m) || (pastOf(m).has(k) && x.term !== true)) return;
        if (x.term) settled = whole = false;
        else if (y.term !== true && (x.w === y.w || x.e![0] === y.w)) settled = whole = false;
      }),
    );
    whole &&= !atoms.some((x) => x.term);
    const seen = new Set<string>();
    const stack: Array<[number, Record<string, number>]> = [[0, { ...init }]];
    while (stack.length && states < 60000) {
      const [done, v] = stack.pop()!;
      const key = done + JSON.stringify(v);
      if (seen.has(key)) continue;
      seen.add(key);
      states++;
      if (done === (1 << atoms.length) - 1) {
        for (const k of V) res[k]!.add(v[k]!);
        continue;
      }
      atoms.forEach((x, k) => {
        if (done & (1 << k) || x.pre.some((q) => !(done & (1 << q)))) return;
        if (x.term) {
          for (const kk of V) res[kk]!.add(v[kk]!);
          return;
        }
        stack.push([done | (1 << k), { ...v, [x.w!]: (x.e![0] === null ? 0 : (v[x.e![0]!] ?? 0)) + x.e![1] }]);
      });
    }
  }
  return { text, ends: res, init, mixed: mixedSeen, capped: states >= 60000, settled, whole };
}
