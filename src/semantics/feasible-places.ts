/**
 * Does the point that Solve found stand for every part the design has?
 *
 * The search looks for one number of each feature and judges a relation where it is written: what is asked of a Lamp at the number of every
 * Lamp. A part that says more of itself, `part lamp : Lamp { assert constraint { load <= 5.0 } }`, has another number, and is asked for the same.
 * So every row of the worklist is asked here at its place, a requirement at each part that satisfies it, or, where none is said to, at each
 * of its type. It holds at the numbers of the point; or else those that share a number with it are asked together whether any numbers meet
 * them all. That is worked out for sums alone, by taking out one number after another; where it cannot be, and a strict row holds at the
 * point by the tolerance alone, nothing is told and the point stands for none: the search moved a number toward that row's bound (`x * x >
 * 25.0`), and beside a limit that is no sum (`x * x <= 25.0`) whether any numbers meet both is not known.
 */
import { isDefinition, type ElementId, type Model } from '@core/index';
import { isRead } from './account';
import { askedOfEach, placesOf } from './asked-of';
import { statingOf } from './at-default';
import { conforms } from './conformance';
import { isOfItsType, leastOfItsType, sortOf } from './contracts';
import { sharedDefinitions } from './defining-equation';
import { parseExpr, type ExprNode } from './expr';
import { redefinedClosure } from './inheritance';
import { obligationsOf, type Obligation } from './obligations';
import { satisfiedReading } from './path-values';

/** A sum of numbers, each so many times: at most 0, below it, or 0. */
interface Sum { k: number; by: ReadonlyMap<string, number> }
interface Limit extends Sum { is: '<=' | '<' | '==' }

/** So many limits are looked at together. */
const MOST = 1500;
const NEAR = 1e-6;

const plus = (a: Sum, b: Sum, times: number): Sum => {
  const by = new Map(a.by);
  for (const [x, n] of b.by) { const sum = (by.get(x) ?? 0) + times * n; if (Math.abs(sum) < 1e-12) by.delete(x); else by.set(x, sum); }
  return { k: a.k + times * b.k, by };
};
const NONE: Sum = { k: 0, by: new Map() };

/** `node` as a sum of the numbers `of` names, or nothing where it is none. */
function sumOf(node: ExprNode, of: (path: string) => Sum | undefined): Sum | undefined {
  if (node.kind === 'num') return { k: node.value, by: new Map() };
  if (node.kind === 'ref') return node.qualifier === undefined ? of(node.path.join('.')) : undefined;
  if (node.kind === 'unary') { const a = node.op === 'not' ? undefined : sumOf(node.operand, of); return a && (node.op === '-' ? plus(NONE, a, -1) : a); }
  if (node.kind !== 'binary') return undefined;
  const [a, b] = [sumOf(node.left, of), sumOf(node.right, of)];
  if (a === undefined || b === undefined) return undefined;
  switch (node.op) {
    case '+': return plus(a, b, 1);
    case '-': return plus(a, b, -1);
    case '*': return a.by.size === 0 ? plus(NONE, b, a.k) : b.by.size === 0 ? plus(NONE, a, b.k) : undefined;
    case '/': return b.by.size === 0 && b.k !== 0 ? plus(NONE, a, 1 / b.k) : undefined;
    default: return undefined;
  }
}

/** What a name of a relation is where it is read: its number there, and the text or the word it is given. */
interface At { number: (path: string) => number | undefined; word: (path: string) => string | boolean | undefined }
const wordOf = (node: ExprNode, at: At): string | boolean | undefined =>
  node.kind === 'str' || node.kind === 'bool' ? node.value : node.kind === 'ref' && node.qualifier === undefined ? at.word(node.path.join('.')) : undefined;

/** The limits that `node` is, all of which have to hold, but for what holds by a text or a word that is given; nothing where it is something else. */
function limitsOf(node: ExprNode, of: (path: string) => Sum | undefined, at: At): Limit[] | undefined {
  if (saysOfWords(node, at) === true) return [];
  if (node.kind !== 'binary') return undefined;
  if (node.op === 'and') { const [a, b] = [limitsOf(node.left, of, at), limitsOf(node.right, of, at)]; return a && b && [...a, ...b]; }
  // One that cannot be leaves the other.
  if (node.op === 'or') { const [a, b] = [saysOfWords(node.left, at), saysOfWords(node.right, at)]; return a === false ? limitsOf(node.right, of, at) : b === false ? limitsOf(node.left, of, at) : undefined; }
  if (!['<', '<=', '>', '>=', '==', '='].includes(node.op)) return undefined;
  const [a, b] = [sumOf(node.left, of), sumOf(node.right, of)];
  if (a === undefined || b === undefined) return undefined;
  const isMore = node.op.startsWith('>');
  return [{ ...(isMore ? plus(b, a, -1) : plus(a, b, -1)), is: node.op === '<' || node.op === '>' ? '<' : node.op === '==' || node.op === '=' ? '==' : '<=' }];
}

/** Is `node`, of texts and words alone, so? Nothing where it is of anything else. */
function saysOfWords(node: ExprNode, at: At): boolean | undefined {
  if (node.kind === 'binary' && ['==', '=', '!='].includes(node.op)) {
    const [a, b] = [wordOf(node.left, at), wordOf(node.right, at)];
    return a === undefined || b === undefined ? undefined : (a === b) === (node.op !== '!=');
  }
  const word = wordOf(node, at);
  return typeof word === 'boolean' ? word : undefined;
}

/** Does `node` hold at the numbers `at`, but for what a search leaves of an equality? Nothing where that is not told. */
function holds(node: ExprNode, at: At): boolean | undefined {
  const word = saysOfWords(node, at);
  if (word !== undefined) return word;
  if (node.kind === 'unary' && node.op === 'not') { const a = holds(node.operand, at); return a === undefined ? undefined : !a; }
  if (node.kind !== 'binary') return undefined;
  if (['and', 'or', 'xor', 'implies'].includes(node.op)) {
    const [a, b] = [holds(node.left, at), holds(node.right, at)];
    if (node.op === 'and') return a === false || b === false ? false : a === undefined || b === undefined ? undefined : true;
    if (node.op === 'or') return a === true || b === true ? true : a === undefined || b === undefined ? undefined : false;
    return a === undefined || b === undefined ? undefined : node.op === 'xor' ? a !== b : !a || b;
  }
  const [a, b] = [numberOf(node.left, at), numberOf(node.right, at)];
  if (a === undefined || b === undefined) return undefined;
  const near = NEAR * Math.max(1, Math.abs(a), Math.abs(b));
  switch (node.op) {
    // So near to a limit it is not told: a search stops beside one, and 5 at most and more than 5 leave no number.
    case '<': case '>': { const by = node.op === '<' ? b - a : a - b; return by > near ? true : by < -near ? false : undefined; }
    case '<=': case '>=': { const by = node.op === '<=' ? b - a : a - b; return by >= 0 ? true : by < -near ? false : undefined; }
    case '==': case '=': return Math.abs(a - b) <= near;
    case '!=': return Math.abs(a - b) > near ? true : a === b ? false : undefined;
    default: return undefined;
  }
}
/** Do all the limits of `node` hold at `at` by more than the rounding of their own numbers, however small these are? */
function holdsAsWritten(node: ExprNode, at: At): boolean {
  if (saysOfWords(node, at) === true) return true;
  if (node.kind !== 'binary') return false;
  if (node.op === 'and') return holdsAsWritten(node.left, at) && holdsAsWritten(node.right, at);
  if (!['<', '<=', '>', '>='].includes(node.op)) return false;
  const [a, b] = [numberOf(node.left, at), numberOf(node.right, at)];
  return a !== undefined && b !== undefined && (node.op.startsWith('<') ? b - a : a - b) > 1e-13 * Math.max(Math.abs(a), Math.abs(b));
}
function numberOf(node: ExprNode, at: At): number | undefined {
  if (node.kind === 'num') return node.value;
  if (node.kind === 'ref') return node.qualifier === undefined ? at.number(node.path.join('.')) : undefined;
  if (node.kind === 'unary') { const a = numberOf(node.operand, at); return a === undefined || node.op === 'not' ? undefined : node.op === '-' ? -a : a; }
  if (node.kind === 'if') { const c = holds(node.cond, at); return c === undefined ? undefined : numberOf(c ? node.then : node.else, at); }
  if (node.kind !== 'binary') return undefined;
  const [a, b] = [numberOf(node.left, at), numberOf(node.right, at)];
  if (a === undefined || b === undefined) return undefined;
  const out = node.op === '+' ? a + b : node.op === '-' ? a - b : node.op === '*' ? a * b : node.op === '/' ? a / b : node.op === '%' ? a % b : node.op === '^' ? a ** b : NaN;
  return Number.isFinite(out) ? out : undefined;
}

/** Are there numbers for which all of `limits` hold? Nothing where there are too many to tell. */
export function canAllHold(limits: readonly Limit[]): boolean | undefined {
  let left = [...limits];
  for (;;) {
    const open: Limit[] = [];
    for (const l of left) {
      if (l.by.size > 0) { open.push(l); continue; }
      const near = 1e-9 * Math.max(1, ...limits.map((x) => Math.abs(x.k)));
      if (l.is === '==' ? Math.abs(l.k) > near : l.is === '<' ? l.k > -near : l.k > near) return false;
    }
    if (open.length === 0) return true;
    if (open.length > MOST) return undefined;
    // An equality first, by its largest number: what it gives is put in for that.
    const same = open.find((l) => l.is === '==');
    if (same !== undefined) {
      const [x, n] = [...same.by].reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
      left = open.filter((l) => l !== same).map((l) => { const m = l.by.get(x); return m === undefined ? l : { ...plus(l, same, -m / n), is: l.is }; });
      continue;
    }
    // Then the number that leaves the fewest: each limit from below beside each from above.
    const sides = new Map<string, [number, number]>();
    for (const l of open) for (const [x, n] of l.by) { const s = sides.get(x) ?? [0, 0]; s[n > 0 ? 0 : 1]++; sides.set(x, s); }
    const x = [...sides].reduce((a, b) => (b[1][0] * b[1][1] < a[1][0] * a[1][1] ? b : a))[0];
    const [above, below] = [open.filter((l) => (l.by.get(x) ?? 0) > 0), open.filter((l) => (l.by.get(x) ?? 0) < 0)];
    left = open.filter((l) => !l.by.has(x));
    for (const a of above) for (const b of below) left.push({ ...plus(plus(NONE, a, 1 / a.by.get(x)!), b, -1 / b.by.get(x)!), is: a.is === '<' || b.is === '<' ? '<' : '<=' });
  }
}

/** Are there numbers for which all of `limits` hold, those in `whole` whole ones? `true` only where such are found, by the limits each of these has alone. */
function canAllHoldWhole(limits: readonly Limit[], whole: ReadonlySet<string>): boolean | undefined {
  let held = [...limits];
  const can = canAllHold(held);
  if (can !== true) return can;
  for (const x of whole) {
    const ends = held.filter((l) => l.by.size === 1 && l.by.has(x)).map((l) => -l.k / l.by.get(x)!);
    const tried = new Set([0, 1, ...ends.flatMap((n) => [Math.floor(n), Math.ceil(n), Math.floor(n) - 1, Math.ceil(n) + 1])]);
    const at = [...tried].map((n): Limit => ({ is: '==', k: -n, by: new Map([[x, 1]]) })).find((l) => canAllHold([...held, l]) === true);
    if (at === undefined) return undefined;
    held = [...held, at];
  }
  return true;
}

const parsed = (text: string): ExprNode | undefined => { try { return parseExpr(text); } catch { return undefined; } };

/** Does all that is stated and asked of each part of `model` hold for some numbers, those of the point `values` where they do? */
export function holdsAtPlaces(model: Model, values: ReadonlyMap<ElementId, number>, isOf: (id: ElementId) => boolean, isExact = false): boolean {
  const reading = askedOfEach(satisfiedReading(model));
  const rows = obligationsOf(reading).filter((r) => (r.role === 'axiom' || r.role === 'obligation') && r.expression !== '' && r.source !== 'none' && isOf(r.instance?.baseId ?? r.element.id.replace(/[#@].*$/, '')));
  // What a type says has one row, of any one, where its parts read the same: it is asked of each part of it, too. A value is, where that part has it.
  const defs = sharedDefinitions(reading);
  const ofTypes = rows.filter((r) => r.instance === undefined && (r.source === 'constraint' || r.role === 'axiom')).flatMap((r) => { const type = reading.get(reading.get(r.element.id)?.ownerId ?? ''); return type === undefined || !isDefinition(type.eClass) ? [] : [{ r, type }]; });
  const isPlain = ofTypes.some(({ r }) => r.source === 'constraint');
  for (const { top, path, part } of isPlain ? placesOf(reading) : []) for (const { r, type } of ofTypes) {
    if (!conforms(reading, part.id, type.id)) continue;
    const its = r.vars.map((v) => defs.denote(top.id).get(path === '' ? v.path : `${path}.${v.path}`));
    if (its.some((d) => d === undefined)) { if (r.source === 'constraint') return false; continue; }
    if (r.source === 'feature-value' && !r.vars.some((v, k) => v.featureId === r.element.id && statingOf(reading, its[k]!.feature.id)?.id === r.element.id)) continue;
    rows.push({ ...r, vars: r.vars.map((v, k) => ({ ...v, featureId: its[k]!.feature.id, symbol: defs.symbolOf(its[k]!) })), instance: { baseId: r.element.id, contextId: part.id } });
  }
  const symbolOf = (v: Obligation['vars'][number]): string => v.symbol ?? v.qualifiedName;
  const start = (v: Obligation['vars'][number]): number | undefined => {
    const own = values.get(`${v.featureId}@${symbolOf(v)}`) ?? values.get(v.featureId);
    if (own !== undefined || !reading.has(v.featureId)) return own;
    return redefinedClosure(reading, reading.require(v.featureId)).map((g) => values.get(g.id)).find((n) => n !== undefined);
  };
  const scaleOf = (r: Obligation, v: Obligation['vars'][number]): { factor: number; offset: number } => (r.scaled ? { factor: v.siFactor, offset: v.siOffset } : { factor: 1, offset: 0 });
  const varOf = (r: Obligation, path: string): Obligation['vars'][number] | undefined => r.vars.find((y) => y.path === path);
  const atOf = (r: Obligation): At => ({
    number: (path) => { const v = varOf(r, path); const n = v && start(v); return v === undefined || n === undefined ? undefined : n * scaleOf(r, v).factor + scaleOf(r, v).offset; },
    // A text that is given with `=`: nothing that is one of these gives another.
    word: (path) => {
      const v = varOf(r, path);
      const f = v && reading.has(v.featureId) ? statingOf(reading, v.featureId) : undefined;
      if (f === undefined || f.attrs.defaultValue === true) return undefined;
      return typeof f.attrs.value === 'boolean' ? f.attrs.value : /^\s*(?:true|false)\s*$/.test(String(f.attrs.value)) ? /true/.test(String(f.attrs.value)) : /^\s*"([^"\\]*)"\s*$/.exec(String(f.attrs.value))?.[1];
    },
  });
  // One over a text is read here, and by no engine.
  const nodes = new Map(rows.map((r) => [r, r.node ?? (r.encodable !== true && r.encodable.reason === 'non-numeric-operand' ? parsed(r.expression) : undefined)]));
  const isKnown = (r: Obligation): boolean => nodes.get(r) !== undefined && (isRead(r) || (r.encodable !== true && r.encodable.reason === 'non-numeric-operand'));
  const bySymbol = new Map<string, Obligation[]>();
  for (const r of rows) for (const s of new Set(r.vars.map(symbolOf))) bySymbol.set(s, [...(bySymbol.get(s) ?? []), r]);
  const seen = new Set<Obligation>();
  // The search judges what is written of one number by itself, and takes `> 5` for met beside 5.
  const isStrict = (r: Obligation): boolean => /[<>](?!=)|!=/.test(r.expression);
  // What another name of a thing says of it, and is only named ({@link ./said-beside}), may rule the point out.
  if (rows.some((r) => reading.get(r.instance?.baseId ?? r.element.id)?.attrs.onlyNamed === true)) return false;
  for (const r of rows) {
    if (seen.has(r) || (r.instance === undefined && !isStrict(r))) continue;
    const together = new Set([r]);
    for (const x of together) if (isKnown(x)) for (const v of x.vars) for (const y of bySymbol.get(symbolOf(v)) ?? []) together.add(y);
    for (const x of together) seen.add(x);
    const all = [...together];
    if (all.some((x) => !isKnown(x))) { if (all.some((x) => x.instance !== undefined && !isKnown(x))) return false; continue; }
    const wholes = all.flatMap((x) => x.vars).filter((v) => sortOf(reading, v.featureId) === 'Int' || leastOfItsType(reading, v.featureId) > -Infinity);
    const isOfType = (v: Obligation['vars'][number]): boolean => { const n = start(v); return n !== undefined && isOfItsType(reading, v.featureId, n); };
    const atPoint = all.map((x) => holds(nodes.get(x)!, atOf(x)));
    if (wholes.every(isOfType) && (atPoint.every((h) => h === true) || (isExact && all.every((x) => holdsAsWritten(nodes.get(x)!, atOf(x)))))) continue;
    const limits = all.map((x) => limitsOf(nodes.get(x)!, (path) => { const v = varOf(x, path); return v === undefined ? undefined : { k: scaleOf(x, v).offset, by: new Map([[symbolOf(v), scaleOf(x, v).factor]]) }; }, atOf(x)));
    const least = wholes.flatMap((v): Limit[] => { const n = leastOfItsType(reading, v.featureId); return n > -Infinity ? [{ is: '<=', k: n, by: new Map([[symbolOf(v), -1]]) }] : []; });
    const can = limits.some((l) => l === undefined) ? undefined : canAllHoldWhole([...limits.flatMap((l) => l!), ...least], new Set(wholes.filter((v) => sortOf(reading, v.featureId) === 'Int').map(symbolOf)));
    // Not told whether the limits can all hold — too many, or one that is no sum of the numbers (`x * x <= 25.0` beside `x > 5.0`, where no
    // point meets both) — while a STRICT row holds at the point by less than the band: the point stands for none. The search moved a number
    // toward that row's bound and stopped within the tolerance of it, as `x > 5.0` at 4.9999999998 and `x * x > 25.0` at −5.00000000017
    // beside `x * x <= 25.0` are, and whether the numbers just inside it exist is not known: decided feasible there, before, by a row that
    // could not be read. A limit that is not strict is met within the band, as the solve reads it, where every strict one holds by more
    // than the band, so such a point is not held back here.
    if (can === false || (can === undefined && (all.some((x) => x.instance !== undefined) || atPoint.some((h, k) => h !== true && isStrict(all[k]!))))) return false;
  }
  return true;
}
