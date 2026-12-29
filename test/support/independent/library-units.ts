/**
 * What the library itself says each of its units is, worked out from its own definitions (`= J/(kg*K)`, or a conversion of a
 * reference unit) down to the base units. Nothing here is shared with the tool's own table of units.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

interface Raw {
  pkg: string;
  name: string;
  short?: string;
  /** The text after the type: `J/(kg*K)`, or the conversion of a reference unit. */
  formula?: string;
  reference?: string;
  by?: string;
}

/** Where the library's own text is, as the test of the corpus has it. */
export const LIBRARY_UNITS = resolve(process.env.SYSML_CORPUS_ROOT ?? resolve(homedir(), '.stdlib-src/sysml.library'), 'Domain Libraries/Quantities and Units');

/** Powers of the seven base units, in the order m kg s A K mol cd, and how many coherent units one of it is. */
export interface Said {
  powers: number[];
  factor: number;
}

export interface LibraryUnit {
  pkg: string;
  /** The long name, and the short one where there is one. */
  name: string;
  short?: string;
  said: Said;
}

const BASE = ['m', 'kg', 's', 'A', 'K', 'mol', 'cd'];
const ONE: Said = { powers: BASE.map(() => 0), factor: 1 };
const PREFIX: Record<string, number> = {
  yocto: 1e-24, zepto: 1e-21, atto: 1e-18, femto: 1e-15, pico: 1e-12, nano: 1e-9, micro: 1e-6, milli: 1e-3, centi: 1e-2, deci: 1e-1,
  deca: 1e1, hecto: 1e2, kilo: 1e3, mega: 1e6, giga: 1e9, tera: 1e12, peta: 1e15, exa: 1e18, zetta: 1e21, yotta: 1e24,
  kibi: 2 ** 10, mebi: 2 ** 20, gibi: 2 ** 30, tebi: 2 ** 40, pebi: 2 ** 50, exbi: 2 ** 60, zebi: 2 ** 70, yobi: 2 ** 80,
};

const times = (a: Said, b: Said, sign: 1 | -1): Said => ({ powers: a.powers.map((p, i) => p + sign * b.powers[i]!), factor: a.factor * b.factor ** sign });

/** Each `attribute <short> 'long' : AUnit …` of a library file. */
function unitsOf(pkg: string): Raw[] {
  const out: Raw[] = [];
  for (const line of readFileSync(resolve(LIBRARY_UNITS, `${pkg}.sysml`), 'utf8').split('\n')) {
    const m = /^\s*attribute\s+(?:<('[^']*'|[^>]+)>\s*)?('[^']*'|[^\s:]+)?\s*:\s*(.*)$/u.exec(line);
    if (m === null || (m[1] ?? m[2]) === undefined) continue;
    const plain = (n: string): string => n.replace(/^'|'$/g, '');
    const rest = m[3]!;
    out.push({
      pkg,
      name: plain(m[2] ?? m[1]!),
      ...(m[1] === undefined ? {} : { short: plain(m[1]) }),
      formula: /^[\w\s,]+=\s*([^;{]+)[;{]/.exec(rest)?.[1]?.trim(),
      reference: /referenceUnit\s*=\s*([^;]+);/.exec(rest)?.[1]?.trim(),
      by: /(?:conversionFactor|prefix)\s*=\s*([^;]+);/.exec(rest)?.[1]?.trim(),
    });
  }
  return out;
}

/** Every unit of SI and of the US customary units that its definition leads to base units. */
export function libraryUnits(): LibraryUnit[] {
  const members = ['SI', 'USCustomaryUnits'].flatMap(unitsOf);
  const named = new Map<string, Raw>();
  for (const e of members) for (const n of [e.short, e.name]) if (n !== undefined && !named.has(n)) named.set(n, e);

  const known = new Map<Raw, Said | undefined>();
  function unit(e: Raw): Said | undefined {
    if (known.has(e)) return known.get(e);
    known.set(e, undefined);
    const base = BASE.indexOf(e.short ?? '');
    let said: Said | undefined;
    if (base >= 0) said = { powers: BASE.map((_, i) => (i === base ? 1 : 0)), factor: 1 };
    else if (e.short === 'g') said = { powers: BASE.map((n) => (n === 'kg' ? 1 : 0)), factor: 1e-3 };
    else if (e.formula !== undefined) said = formula(e.formula);
    else if (e.reference !== undefined && e.by !== undefined) {
      const from = formula(e.reference);
      const by = PREFIX[e.by] ?? Number(e.by);
      if (from !== undefined && Number.isFinite(by)) said = { powers: from.powers, factor: from.factor * by };
    }
    known.set(e, said);
    return said;
  }
  /** `a*b/(c*d)^2`, from left to right. */
  function formula(source: string): Said | undefined {
    const words = source.match(/'[^']*'|[\p{L}_°µμΩ][\p{L}\p{N}_°]*|-?\d+(?:\.\d+)?|\*\*|[*/^()]/gu) ?? [];
    let at = 0;
    const product = (): Said | undefined => {
      let left = power();
      while (left !== undefined && (words[at] === '*' || words[at] === '/')) {
        const sign = words[at++] === '*' ? 1 : -1;
        const right = power();
        left = right === undefined ? undefined : times(left, right, sign);
      }
      return left;
    };
    const power = (): Said | undefined => {
      const w = words[at++];
      let of: Said | undefined;
      if (w === '(') {
        of = product();
        if (words[at++] !== ')') return undefined;
      } else if (w === 'one' || w === '1') of = ONE;
      else {
        const e = named.get((w ?? '').replace(/^'|'$/g, ''));
        of = e === undefined ? undefined : unit(e);
      }
      if (of === undefined || (words[at] !== '^' && words[at] !== '**')) return of;
      at++;
      const n = Number(words[at++]);
      return Number.isInteger(n) ? { powers: of.powers.map((p) => p * n), factor: of.factor ** n } : undefined;
    };
    const said = product();
    return at === words.length ? said : undefined;
  }
  return members.flatMap((e) => {
    const said = unit(e);
    return said === undefined ? [] : [{ pkg: e.pkg, name: e.name, ...(e.short === undefined ? {} : { short: e.short }), said }];
  });
}
