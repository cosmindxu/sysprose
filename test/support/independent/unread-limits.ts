/**
 * A level with a range, a limit on it by a function a checker may not read, `max(level, 1.0) <= 4.0`, and the way from the one to
 * the other: by its name, as a directed feature of a port or a part, through an end of an interface, or as what a parameter is given.
 * The limit may also be said of a whole, `core istype Low`, `core === other`, `core == other` or a function of the part whose body is
 * not in the text, and by a constraint that is asserted through its name. Beside them another level of the
 * same tank, which has its ends only if some tank meets the limit, and one of another part, which nothing of this concerns.
 *
 * Written from the standard alone. `max(x, 1.0) <= c` holds of x <= c where c is at least 1, so the level goes from `low` to the
 * lesser of `high` and c. An `out attribute` has a direction for what is connected to it, and is a feature like any other (SysML
 * 7.6.3); a parameter has the value a usage, a special definition or a binding gives it (KerML 7.4.7, 7.4.11).
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';

export interface UnreadLimit {
  text: string;
  /** The way the limit takes to the level. */
  route: string;
  /** Each level by its name, with its ends in every design, `NaN` where the text does not tell them. The first is the limited one. */
  ends: { of: string; min: number; max: number }[];
  /** Is the limit only a requirement? */
  required: boolean;
  /** Does some design meet the requirement `high`? `undefined` where the text does not tell. */
  together: boolean | undefined;
}

const UNTOLD = 'a function of the whole';
const real = (v: number): string => v.toFixed(1);

/** The model of `seed`. */
export function drawUnreadLimit(seed: number): UnreadLimit {
  const d = new Draw(seed);
  const half = (from: number, to: number): number => from + d.upTo(2 * (to - from) + 1) / 2;
  const [low, high, cap] = [half(0, 1), half(4, 9), half(1, 9)];
  const [low2, high2] = [half(0, 2), half(3, 9)];
  const floor = half(0, 9);
  const range = (name: string, a: number, b: number): string => `assert constraint { ${name} >= ${real(a)} and ${name} <= ${real(b)} }`;
  const said = (name: string): string => `NumericalFunctions::max(${name}, 1.0) <= ${real(cap)}`;
  const [level, spare] = ['attribute level : Real;', `attribute spare : Real; ${range('spare', low2, high2)}`];
  const def = `constraint def Limit { in m : Real; ${said('m')} }`;
  // another usage of the same constraint, that is asserted of nothing
  const idle = d.chance(0.4) ? 'constraint idle : Limit { in m = spare; }' : '';
  const own = range('level', low, high);
  const tank = (more: string): string => `part def Tank { ${level} ${spare} ${own} ${more} }`;
  const dir = d.of(['in', 'out', 'inout']);
  const port = range('p.level', low, high);
  // A tank with a core of its own kind, whose level is limited by what is said of the core.
  const cored = (types: string, more: string): string => `part def Core { ${level} } ${types} part def Tank { ${spare} part core : Core { attribute :>> level; } ${range('core.level', low, high)} ${more} }`;
  const other = `part other : Core { attribute :>> level; } ${range('other.level', low, Math.max(low, cap))}`;
  const routes: [string, string, string, boolean?][] = [
    ['its name', tank(`assert constraint { ${said('level')} }`), 'level'],
    ['a directed feature of a port', `port def Pt { ${dir} ${level} } part def Any { port p : Pt; ${port} assert constraint { ${said('p.level')} } } part def Tank :> Any { ${spare} port :>> p { ${dir} attribute :>> level; } }`, 'p::level'],
    ['a directed feature of a part', `part def Any { ${dir} ${level} assert constraint { ${said('level')} } } part def Tank :> Any { ${spare} ${dir} attribute :>> level; ${own} }`, 'level'],
    ['an end of an interface', `port def Pt { ${dir} ${level} } interface def J { end a : Pt; end b : Pt; assert constraint { ${said('a.level')} } } part def Tank { ${spare} port p : Pt { ${dir} attribute :>> level; } port q : Pt; ${port} interface j : J connect p to q; }`, 'p::level'],
    ['a parameter', `${def} ${tank(`${idle} assert constraint k : Limit { in m = level; }`)}`, 'level'],
    ['a parameter given by a binding', `${def} ${tank(`${idle} assert constraint k : Limit; bind k.m = level;`)}`, 'level'],
    ['a parameter given in a special definition', `${def} ${tank(`${idle} constraint def Own :> Limit { in :>> m = level; } assert constraint k : Own;`)}`, 'level'],
    ['a parameter of a requirement', `requirement def Limited { subject t : Tank; in attribute v : Real; require constraint { ${said('v')} } } ${tank('')} requirement limited : Limited { in attribute :>> v = t.level; }`, 'level', true],
    ['the type of the whole', cored(`part def Low :> Core { assert constraint { level <= ${real(cap)} } }`, 'assert constraint { core istype Low }'), 'core::level'],
    ['another whole that it is', cored('', `${other} assert constraint { core === other }`), 'core::level'],
    ['another whole that it equals', cored('', `${other} assert constraint { core == other }`), 'core::level'],
    [UNTOLD, cored('calc def Load { in c : Core; return : Real; }', `assert constraint { Load(core) <= ${real(cap)} }`), 'core::level'],
    ['the name of a constraint', tank(`constraint lower { level <= ${real(cap)} } constraint wide { level <= 100.0 } assert constraint { lower and wide }`), 'level'],
    ['a parameter of a calculation given by a binding', `calc def Twice { in m : Real; return r : Real = NumericalFunctions::max(m, 1.0); } ${tank(`calc t : Twice; bind t.m = level; assert constraint { t.r <= ${real(cap)} }`)}`, 'level'],
    ['the type of a value', tank(`attribute room : Natural = NumericalFunctions::max(${real(cap)} - level, ${real(cap)} - level);`), 'level'],
  ];
  const [route, body, at, required = false] = d.of(routes);
  const most = Math.min(high, cap);
  // Of a function nobody has written down nothing follows, and what is a natural number is a whole one: the ends are left untold.
  const untold = route === UNTOLD || route === 'the type of a value';
  return {
    text: `${body}\npart def Apart { attribute alone : Real; ${range('alone', low2, high2)} }\nrequirement high { subject t : Tank; require constraint { t.${at.replaceAll('::', '.')} >= ${real(floor)} } }`,
    route, required,
    ends: [untold ? { of: `Tank::${at}`, min: NaN, max: NaN } : { of: `Tank::${at}`, min: low, max: required ? high : most }, { of: 'Tank::spare', min: low2, max: high2 }, { of: 'Apart::alone', min: low2, max: high2 }],
    together: untold && floor <= high ? undefined : floor <= most,
  };
}
