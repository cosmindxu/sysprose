/**
 * Every way to apply a requirement, with every place a name it reads can stand: what `v > 100.0` in it reads is the v of
 * the nearest namespace the clause is written in (KerML §8.2.3.5), whatever the requirement is applied to.
 */
export interface Applied {
  name: string;
  body: string;
  truth: 'T' | 'F';
  /** The readers that say they cannot tell. */
  open: readonly string[];
}

/** Where a v stands besides the package's. `nearer`: the clause is written inside it, so it is the one meant. */
const PLACES: Record<string, { around?: true; type?: true; redefined?: true; member?: true; parameter?: true; inside?: true; nearer?: true }> = {
  'the package alone': {},
  'a nested package': { around: true, nearer: true },
  'the type of the subject': { type: true },
  'the satisfying part, redefined': { type: true, redefined: true },
  'a member of the requirement': { member: true, nearer: true },
  'a parameter of the constraint': { parameter: true, nearer: true },
  'a part in the requirement': { inside: true },
};

/** How the requirement `r` is applied; `h` is the part, `w.h` its like in another. */
const APPLIED: Record<string, (r: (keyword: string, name: string) => string, h: string) => string> = {
  'on its own': (r, h) => `${r('requirement', 'r')} part h : H ${h}`,
  'satisfied by a part': (r, h) => `${r('requirement', 'r')} part h : H ${h} satisfy r by h;`,
  'satisfied by a path': (r, h) => `${r('requirement', 'r')} part def W { part h : H ${h} } part w : W; satisfy r by w.h;`,
  'satisfied in the part': (r, h) => `${r('requirement def', 'D')} part h : H { ${h === ';' ? '' : h.slice(1, -1)} satisfy requirement q : D; }`,
  'typed, its subject given': (r, h) => `${r('requirement def', 'D')} part h : H ${h} requirement q : D { subject :>> s = h; }`,
  'specialised and satisfied': (r, h) => `${r('requirement', 'r')} part h : H ${h} requirement q :> r; satisfy q by h;`,
  'redefined in a part': (r, h) => `part def K { ${r('requirement', 'r')} } part h : H ${h} part k : K { requirement :>> r; }`,
  'by two parts': (r, h) => `${r('requirement', 'r')} part h : H ${h} part g : H { attribute z : Real = 1.0; } satisfy r by h; satisfy r by g;`,
};

/** What the clause reads: v, or what is worked out from it, alone or under an assumption, with units or as a default. */
const FORMS = ['v', 'x = v', 'assumed', 'units', 'default', 'P::v', '$::P::v'] as const;

export function appliedRequirements(): Applied[] {
  const out: Applied[] = [];
  for (const [applied, apply] of Object.entries(APPLIED)) {
    for (const [place, at] of Object.entries(PLACES)) {
      for (const form of FORMS) {
        for (const [meant, other] of [[500, 3], [3, 500]] as const) {
          if (form === 'x = v' && at.parameter) continue; // x is beside the constraint, where its parameter is not
          const global = form.endsWith('::v');
          const outermost = global || !at.nearer;
          const [type, unit] = form === 'units' ? ['MassValue', ' [kg]'] : ['Real', ''];
          const v = (n: number, redefines = ''): string => `attribute ${redefines}v${redefines ? '' : ` : ${type}`} ${form === 'default' ? 'default ' : ''}= ${n}.0${unit};`;
          const near = v(outermost ? other : meant);
          const limit = `100.0${unit}`;
          const clause = `require constraint { ${at.parameter ? near.replace('attribute', 'in') : ''} ${form === 'x = v' ? 'x' : global ? form : 'v'} > ${limit} }`;
          const r = (keyword: string, name: string): string =>
            `${keyword} ${name} { subject s : H; ${at.member ? near : ''} ${at.inside ? `part e { ${near} }` : ''} ${form === 'x = v' ? 'attribute x : Real = v;' : ''} ${form === 'assumed' ? 'assume constraint { v > 0.0 }' : ''} ${clause} }`;
          const typed = `part def H { ${at.type ? (at.redefined ? `attribute v : ${type} default = 1.0${unit};` : near) : ''} }`;
          const used = apply(r, at.redefined ? `{ ${v(other, ':>> ')} }` : ';');
          // The solver reads no qualified name. A name one clause reads from the package and another has as its parameter is left open.
          const open = global ? ['solver'] : form === 'assumed' && at.parameter ? ['smt', 'literal', 'evidence', 'consistency'] : [];
          const body = `${v(outermost ? meant : other)} ${typed} ${at.around ? `package Q { ${near} ${used} }` : used}`;
          out.push({ name: `${applied}, ${place}, ${form}, ${meant}`, body, truth: meant > 100 ? 'T' : 'F', open });
        }
      }
    }
  }
  return out;
}
