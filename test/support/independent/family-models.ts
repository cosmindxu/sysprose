/**
 * Families of parts with a limit on what is chosen in them, and requirements of them written in every place, drawn from a seed.
 *
 * What is true of a configuration is worked out here from the numbers alone: a variant has one mass, a total is the sum of the masses
 * chosen and a base, and a configuration is broken where a limit asserted of it, or a requirement a `satisfy` says it meets, is false of
 * its numbers (SysML v2 7.6.7, 7.20, 7.21). A `satisfy` says so of the part it names, wherever it is written. All
 * numbers are quarters, so no sum is rounded.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

interface Point { name: string; variants: { name: string; mass: number }[] }
interface Limit { on: string; max: number }

export interface FamilyModel {
  text: string;
  /** Each configuration, and which of the limits and requirements said of it are false. */
  configurations: { name: string; broken: string[] }[];
}

const quarter = (d: Draw, from: number, to: number): number => from + d.upTo((to - from) * 4 + 1) / 4;
const real = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

export function familyModel(seed: number): FamilyModel {
  const d = new Draw(seed);
  const lines: string[] = [
    'part def Comp { attribute mass : Real; }',
    'requirement def Light { subject c : Comp; attribute most : Real; require constraint { c.mass <= most } }',
  ];
  const configurations: FamilyModel['configurations'] = [];
  const families = 1 + d.upTo(2);
  const oneName = d.chance(0.5);
  for (let f = 0; f < families; f += 1) {
    const F = `F${f}`;
    const points: Point[] = Array.from({ length: 1 + d.upTo(2) }, (_, p) => ({
      name: oneName ? `eng${p}` : `eng${f}${p}`,
      variants: ['lo', 'hi'].map((v) => ({ name: `${v}${p}`, mass: quarter(d, 1, 9) })),
    }));
    const base = quarter(d, 0, 4);
    const total = d.chance(0.6);
    const limits: (Limit & { name: string })[] = [];
    const body: string[] = points.map((p) => `variation part ${p.name} : Comp { ${p.variants.map((v) => `variant part ${v.name} { attribute :>> mass = ${real(v.mass)}; }`).join(' ')} }`);
    const sum = [...points.map((p) => `${p.name}.mass`), 'base'].join(' + ');
    body.push(`attribute base : Real = ${real(base)};`);
    if (total) body.push(`attribute total : Real = ${sum};`);
    const count = d.upTo(3);
    for (let k = 0; k < count; k += 1) {
      const whole = d.chance(0.5);
      const on = whole ? 'total' : d.of(points).name;
      const max = quarter(d, whole ? 5 : 3, whole ? 20 : 10);
      limits.push({ on, max, name: `k${k}` });
      body.push(`assert constraint k${k} { ${whole ? (total ? 'total' : sum) : `${on}.mass`} <= ${real(max)} }`);
    }
    lines.push(`part def ${F} { ${body.join(' ')} }`);
    lines.push(`requirement def All${f} { subject s : ${F}; require constraint { ${total ? 's.total' : sum.split(' + ').map((x) => `s.${x}`).join(' + ')} <= ${real(quarter(d, 5, 20))} } }`);
    const allMax = Number(/<= ([\d.]+) } }$/.exec(lines.at(-1)!)![1]);
    const configs = 1 + d.upTo(3);
    for (let c = 0; c < configs; c += 1) {
      const name = `c${f}${c}`;
      const chosen = points.map((p) => d.of(p.variants));
      const massOf = (on: string): number => (on === 'total' ? base + chosen.reduce((a, v) => a + v.mass, 0) : chosen[points.findIndex((p) => p.name === on)]!.mass);
      const broken = limits.filter((l) => massOf(l.on) > l.max).map((l) => l.name);
      const inside: string[] = points.map((p, i) => `part :>> ${p.name} = ${p.name}::${chosen[i]!.name};`);
      const beside: string[] = [];
      const said = d.upTo(3);
      for (let k = 0; k < said; k += 1) {
        const r = `r${f}${c}${k}`;
        const p = d.of(points).name;
        const max = quarter(d, 3, 10);
        const way = d.upTo(6);
        const light = `Light { attribute :>> most = ${real(max)}; }`;
        const small = `requirement ${r} { subject c : Comp; require constraint { c.mass <= ${real(max)} } }`;
        if (way === 0) { beside.push(`${small} satisfy ${r} by ${name}.${p};`); if (massOf(p) > max) broken.push(r); }
        else if (way === 1) { beside.push(small); inside.push(`satisfy ${r} by ${p};`); if (massOf(p) > max) broken.push(r); }
        else if (way === 2) { beside.push(`requirement ${r} : ${light} satisfy ${r} by ${name}.${p};`); if (massOf(p) > max) broken.push(r); }
        else if (way === 3) { beside.push(`satisfy requirement ${r} : All${f} by ${name};`); if (massOf('total') > allMax) broken.push(r); }
        else if (way === 4) { beside.push(`part other${r} { ${small} satisfy ${r} by ${name}.${p}; }`); if (massOf(p) > max) broken.push(r); }
        else { beside.push(`requirement ${r} { subject s : ${F}; require constraint { s.${p}.mass <= ${real(max)} } } satisfy ${r} by ${name};`); if (massOf(p) > max) broken.push(r); }
      }
      const written = [`part ${name} : ${F} { ${inside.join(' ')} }`, ...beside];
      lines.push(...(d.chance(0.5) ? written : written.reverse()));
      configurations.push({ name, broken });
    }
  }
  return { text: lines.join('\n'), configurations };
}
