/**
 * Requirements and what the text says satisfies, verifies and derives them, drawn from a seed.
 *
 * What is asked is what the tool says it answers: which links the text states, and not whether any of it holds. A requirement is
 * said to be satisfied by a part where a `satisfy` names it: written beside the two or in a part that holds both; in a part with no
 * `by`, and then the part it is written in, or the definition, is what satisfies it (SysML 7.21.4); of a usage of a definition or of
 * a special of one, which inherits it. A name may be an alias, a path to a part of a requirement, or a part that is another
 * name of one. `not satisfy` says the opposite (7.21.4), and is no link. A case verifies what its objective says `verify` of
 * (7.24.2), its own or that of its definition or of the case it specialises. A requirement is derived from another by a `#derivation` connection
 * (9.6), or by the words `derive requirement b from a;` and `verify a by v;`, which the tool reads beside the standard's.
 *
 * What only follows is kept apart ({@link Links.follows}), for no text states it of that requirement: one that is satisfied has each
 * requirement it is made of satisfied (7.21.1), and each it specialises.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** What a text says of one requirement in one relation. */
export interface Links {
  /** One entry for each statement: the names any of which is right for what satisfies, verifies or is derived from. */
  said: { by: string[]; how: string }[];
  /** Something said of another requirement makes it so of this one. */
  follows: boolean;
}
export type Relation = 'satisfied' | 'verified' | 'derived';
export interface CoverageModel { text: string; /** By the path of each requirement there is. */ of: Record<string, Record<Relation, Links>> }

export function drawCoverage(seed: number): CoverageModel {
  const d = new Draw(seed * 6151 + 5);
  const of: CoverageModel['of'] = {};
  const out: string[] = [];
  const nothing = (): Links => ({ said: [], follows: false });
  const above = new Map<string, string[]>();
  const add = (path: string, general: string[] = []): string => { of[path] = { satisfied: nothing(), verified: nothing(), derived: nothing() }; above.set(path, general); return path; };

  /* The requirements: how each is written, and the names it goes by. */
  interface Name { text: string; path: string }
  add('R');
  const names: Name[] = [];
  const plain: string[] = [];
  const reqs: string[] = ['requirement def R { subject s : V; require constraint { s.m <= 2.0 } }'];
  for (let i = 2 + d.upTo(3); i > 0; i--) {
    const name = `r${i}`;
    const how = d.of(['directly', 'by its type', 'by its type', 'inherited', 'in a requirement', 'in a definition'] as const);
    if (how === 'directly') { add(name); reqs.push(`requirement ${name} { subject s : V; require constraint { s.m <= ${d.of([2, 3])}.0 } }`); names.push({ text: name, path: name }); plain.push(name); }
    else if (how === 'by its type') { add(name, ['R']); reqs.push(`requirement ${name} : R;`); names.push({ text: name, path: name }); plain.push(name); }
    else if (how === 'inherited') { const g = plain.length > 0 ? d.of(plain) : 'R'; add(name, [g]); reqs.push(g === 'R' ? `requirement ${name} : R;` : `requirement ${name} :> ${g};`); names.push({ text: name, path: name }); plain.push(name); }
    else {
      const [holder, inner] = how === 'in a requirement' ? [name, `${name}::a`] : [`D${i}`, `D${i}::a`];
      add(holder); add(inner, ['R']); add(inner.replace(/a$/, 'b'), ['R']);
      reqs.push(`requirement ${how === 'in a requirement' ? '' : 'def '}${holder} { subject s : V; requirement a : R; requirement b : R; }`);
      if (how === 'in a definition') { add(name, [holder]); reqs.push(`requirement ${name} : ${holder};`); }
      names.push({ text: name, path: name }, { text: `${name}.a`, path: inner });
    }
  }
  const parts = (path: string): string[] => Object.keys(of).filter((x) => x.startsWith(`${path}::`) || (above.get(path) ?? []).some((g) => x.startsWith(`${g}::`)));
  const everyAbove = (path: string): string[] => (above.get(path) ?? []).flatMap((g) => [g, ...everyAbove(g)]);
  const follows = (path: string, r: Relation): void => { for (const x of [...parts(path), ...everyAbove(path)]) of[x]![r].follows = true; };
  const say = (path: string, r: Relation, by: string[], how: string): void => { of[path]![r].said.push({ by, how }); if (r !== 'derived') follows(path, r); };
  /** A requirement, by its name or by an alias. */
  const pick = (from = names): Name => {
    const x = d.of(from);
    if (x.text.includes('.') || !d.chance(0.12)) return x;
    const alias = `A${reqs.length}`;
    reqs.push(`alias ${alias} for ${x.text};`);
    return { text: alias, path: x.path };
  };

  /* The parts, and what each satisfies. */
  /** `says`: whom its own statement names, another name of it too. */
  const usages: { text: string; by: string[]; says?: string[] }[] = [];
  /** In one model of six a part says itself what it satisfies, in one of the four ways. */
  const says = d.chance(0.17) ? 1 + d.upTo(3) : 0;
  out.push('part def V { attribute m : Real = 1.0; }');
  for (let i = 1 + d.upTo(3); i > 0; i--) {
    const name = `p${i}`;
    let own: string[] | undefined;
    const how = i !== says ? 'typed' : d.of(['in itself', 'in its type', 'in a general type', 'in a part it subsets'] as const);
    if (how === 'typed') out.push(`part ${name} : V;`);
    else {
      const x = pick();
      const where = how === 'in itself' ? name : how === 'in its type' ? `W${i}` : how === 'in a general type' ? `W${i}` : `q${i}`;
      const inside = `{ satisfy ${x.text}; }`;
      const by = [where, name];
      own = by;
      if (how === 'in itself') out.push(`part ${name} : V ${inside}`);
      else if (how === 'in its type') out.push(`part def ${where} :> V ${inside} part ${name} : ${where};`);
      else if (how === 'in a general type') { out.push(`part def ${where} :> V ${inside} part def X${i} :> ${where}; part ${name} : X${i};`); by.push(`X${i}`); }
      else out.push(`part ${where} : V ${inside} part ${name} :> ${where};`);
      say(x.path, 'satisfied', by, `with no \`by\`, ${how}`);
    }
    usages.push({ text: name, by: [name], ...(own ? { says: own } : {}) });
  }
  if (d.chance(0.4)) { const p = d.of(usages); out.push(`ref part z : V ${d.of(['=', ':>', '::>'])} ${p.text};`); p.says?.push('z'); usages.push({ text: 'z', by: ['z', ...p.by] }); }
  if (d.chance(0.4)) {
    // A part of a system: its statement is written in the definition, and a usage and a special of that have it too.
    const x = pick();
    const inside = d.chance(0.6);
    out.push(`part def Sys { part a : V; ${inside ? `satisfy ${x.text} by a;` : ''} } part def Sys2 :> Sys; part y : ${d.of(['Sys', 'Sys2'])};`);
    if (inside) say(x.path, 'satisfied', ['Sys::a'], 'in the type of the system');
    usages.push({ text: d.of(['Sys::a', 'y.a']), by: ['Sys::a', 'y::a'] });
  }
  for (let i = d.upTo(4); i > 0; i--) {
    const [x, p] = [pick(), d.of(usages)];
    const how = d.of(['names', 'names', 'names', 'names', 'declares', 'negated', 'subsets'] as const);
    if (how === 'negated') out.push(`not satisfy ${x.text} by ${p.text};`);
    else if (how === 'names') { out.push(`satisfy ${x.text} by ${p.text};`); say(x.path, 'satisfied', p.by, 'names both'); }
    else {
      const n = `n${i}`;
      const general = how === 'declares' ? 'R' : x.path;
      add(n, [general]);
      out.push(`satisfy requirement ${n} ${how === 'declares' ? ': R' : `:> ${x.text}`} by ${p.text};`);
      say(n, 'satisfied', p.by, 'declares it');
    }
  }

  /* What verifies them. */
  const top = names.filter((x) => !x.text.includes('.'));
  if (d.chance(0.5)) {
    const x = pick();
    const how = d.chance(0.8) ? 'by' : d.of(['in its objective', 'in the objective of its type', 'in the objective of what it specialises'] as const);
    const objective = (word: string, name: string, tail = ''): string => `verification ${word}${name}${tail} { subject s : V; objective { verify ${x.text}; } }`;
    if (how === 'by') { out.push(`verification v { subject s : V; } verify ${x.text} by v;`); say(x.path, 'verified', ['v'], how); }
    else if (how === 'in its objective') { out.push(objective('', 'v')); say(x.path, 'verified', ['v'], how); }
    else if (how === 'in the objective of its type') { out.push(`${objective('def ', 'VD')} verification v : VD;`); say(x.path, 'verified', ['VD', 'v'], how); }
    else { out.push(`${objective('', 'v0')} verification v :> v0;`); say(x.path, 'verified', ['v0', 'v'], how); }
  }

  /* What they are derived from. */
  if (top.length > 1 && d.chance(0.5)) {
    const a = pick(top);
    const b = d.of(top.filter((x) => x.path !== a.path));
    const how = d.chance(0.8) ? 'derive' : d.of(['#derivation', '#derivation, named'] as const);
    out.push(how === 'derive' ? `derive requirement ${b.text} from ${a.text};` : `#derivation connection ${how === '#derivation' ? '' : 'dc '}{ end #original ::> ${a.text}; end #derive ::> ${b.text}; }`);
    say(b.path, 'derived', [a.path], how);
  }
  // The declarations in another order say the same.
  const shuffled = [...reqs, ...out].map((x) => ({ x, at: d.next() })).sort((a, b) => a.at - b.at).map((e) => e.x);
  return { text: ['private import RequirementDerivation::*;', ...shuffled].join('\n'), of };
}
