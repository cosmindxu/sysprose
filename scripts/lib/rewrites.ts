/**
 * Rewrites of a SysML v2 text that keep what it means, each with the clause that says so, for any file: they work on the
 * tokens, and leave alone what they cannot rewrite safely. `scripts/lib/equivalent-forms.ts` asks both texts for the same
 * answers.
 *
 * What is rewritten and what a rewrite must not touch are both part of the claim: a rewrite that changes the meaning makes
 * a false alarm. So every exception below has its reason beside it.
 */

interface Token { at: number; end: number; text: string; kind: 'word' | 'name' | 'string' | 'number' | 'sign' }

const TOKEN = /\s+|\/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[A-Za-z_]\w*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|::>|:>>|:>|:=|::|===|!==|==|!=|<=|>=|->|\.\.|\*\*|[\s\S]/g;

function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  /** The first word of the statement a token is in: the text of a `doc` is its content, and ends it; other notes are none. */
  let first = '';
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0];
    if (/^\s/.test(t) || t.startsWith('//')) continue;
    if (t.startsWith('/*')) {
      if (!['doc', 'comment', 'rep', 'language', 'locale'].includes(first)) continue;
      out.push({ at: m.index, end: m.index + t.length, text: ';', kind: 'sign' });
      first = '';
      continue;
    }
    first = [';', '{', '}'].includes(t) ? '' : first || t;
    const kind = t.startsWith("'") ? 'name' : t.startsWith('"') ? 'string' : /^[A-Za-z_]/.test(t) ? 'word' : /^\d/.test(t) ? 'number' : 'sign';
    out.push({ at: m.index, end: m.index + t.length, text: t, kind });
  }
  return out;
}

/** One statement of a body: what comes before `{` or `;`, and the body, if it has one. */
export interface Statement {
  /** The words before the kind: `abstract`, `variation`, `in`. */
  prefix: string[];
  kind: string;
  def: boolean;
  name: string;
  /** What follows the name, up to the body. */
  head: string;
  /** The text between the braces; undefined where the statement ends with `;`. */
  body: string | undefined;
  /** The whole statement as written. */
  text: string;
  /** The word of the statement before, which `then` and `accept` lean on. */
  before: string;
}

const KINDS = new Set(['part', 'item', 'port', 'attribute', 'action', 'state', 'requirement', 'constraint', 'calc', 'connection', 'interface', 'allocation', 'package', 'occurrence', 'verification', 'analysis', 'case', 'enum', 'concern', 'viewpoint', 'view', 'metadata', 'flow']);
const PREFIX = new Set(['abstract', 'variation', 'variant', 'in', 'out', 'inout', 'ref', 'derived', 'readonly', 'constant', 'end', 'individual', 'private', 'public', 'protected', 'library', 'standard', 'exhibit', 'perform', 'assert', 'assume', 'require', 'satisfy', 'entry', 'do', 'exit', 'then', 'parallel', 'not', 'subject', 'actor', 'use', 'include', 'verify']);

/** The statements of `text`, cut at the top level only. */
export function statementsOf(text: string): Statement[] {
  const toks = tokensOf(text);
  const out: Statement[] = [];
  let i = 0;
  let before = '';
  while (i < toks.length) {
    const first = i;
    let depth = 0;
    let open = -1, close = -1;
    for (; i < toks.length; i++) {
      const t = toks[i]!.text;
      if (t === '(' || t === '[') depth++;
      else if (t === ')' || t === ']') depth--;
      else if (t === '{') { if (depth === 0) open = i; depth++; }
      else if (t === '}') {
        depth--;
        // `{ … } else { … }` and `= x->select { … };` go on
        if (depth === 0) { close = i; if (![';', 'else', '.', '->', ')', '+', '-', '*', '/', '<=', '>=', '<', '>', '==', 'and', 'or', 'until', 'then', 'by'].includes(toks[i + 1]?.text ?? '')) break; if (toks[i + 1]!.text === 'then') break; }
      } else if (t === ';' && depth === 0) break;
    }
    const last = Math.min(i, toks.length - 1);
    i = last + 1;
    const part = toks.slice(first, last + 1);
    let k = 0;
    const prefix: string[] = [];
    while (part[k]?.kind === 'word' && PREFIX.has(part[k]!.text)) prefix.push(part[k++]!.text);
    const kind = part[k]?.kind === 'word' && KINDS.has(part[k]!.text) ? part[k++]!.text : '';
    const def = kind !== '' && part[k]?.text === 'def' ? (k++, true) : false;
    const named = kind !== '' && (part[k]?.kind === 'word' || part[k]?.kind === 'name') && !['connect', 'from', 'of', 'redefines', 'subsets', 'accept', 'first', 'send', 'if', 'assign', 'by', 'references', 'defined', 'specializes', 'parallel', 'default'].includes(part[k]!.text);
    const name = named ? part[k++]!.text : '';
    const bodyAt = open >= 0 && close === last ? toks[open]! : undefined;
    const headFrom = k > 0 ? part[k - 1]!.end : part[0]!.at;
    out.push({
      prefix, kind, def, name, before,
      head: text.slice(headFrom, bodyAt?.at ?? toks[last]!.at).trim(),
      body: bodyAt === undefined ? undefined : text.slice(bodyAt.end, toks[last]!.at),
      text: text.slice(part[0]!.at, toks[last]!.end),
    });
    before = part[0]!.text;
  }
  return out;
}

const write = (s: Statement, body = s.body): string =>
  s.kind === '' ? (s.body === undefined || body === s.body ? s.text : s.text.slice(0, s.text.lastIndexOf(s.body)) + body + s.text.slice(s.text.lastIndexOf(s.body) + s.body.length))
    : `${[...s.prefix, s.kind, ...(s.def ? ['def'] : []), ...(s.name ? [s.name] : [])].join(' ')} ${s.head}${body === undefined ? ';' : ` { ${body} }`}`;

/** Every statement of the text put through `change`, the innermost first; `undefined` leaves it as it is. */
function everywhere(text: string, change: (s: Statement, owner: Statement | undefined) => string | undefined, owner?: Statement): string {
  return statementsOf(text).map((s) => {
    // `if`, `while` and the like may hold more than one body: they are kept whole
    const inner = s.body !== undefined && (s.kind !== '' || s.prefix.length > 0) && !/\belse\b/.test(s.text.slice(0, s.text.length - s.body.length)) ? { ...s, body: everywhere(s.body, change, s) } : s;
    return change(inner, owner) ?? write({ ...s }, inner.body);
  }).join('\n');
}

const TYPES = ['part', 'item', 'port', 'action', 'state', 'attribute', 'occurrence', 'requirement'];
/** An annotation belongs to the element it stands in and to none that inherits from it; what is private is not inherited. */
const keepsToItself = (body: string): boolean => statementsOf(body).some((s) => /^[@#]|^metadata\b|^private\b|^protected\b|^import\b|^public import\b/.test(s.text));

/** `part def A :> B { … }` → `abstract part def A_gen :> B { … } part def A :> A_gen;` */
export function inheritEverything(text: string): string {
  return everywhere(text, (s) => {
    if (!s.def || !TYPES.includes(s.kind) || s.name === '' || s.name.startsWith("'") || !s.body?.trim() || s.prefix.some((p) => p !== 'abstract')) return undefined;
    // `<R1>` is a name of the element itself; a `parallel` state has it on both
    if (/^</.test(s.head) || keepsToItself(s.body)) return undefined;
    const parallel = /\bparallel$/.test(s.head) ? ' parallel' : '';
    return `${s.prefix.join(' ')} ${s.kind} def ${s.name}_gen ${s.head} { ${s.body} } ${s.prefix.join(' ')} ${s.kind} def ${s.name} :> ${s.name}_gen${parallel}${parallel ? ' { }' : ';'}`;
  });
}

/** `part p : T { … }` → `part def p_typ :> T { … } part p : p_typ;` */
export function typeEverything(text: string): string {
  return everywhere(text, (s, owner) => {
    if (s.def || !['part', 'item', 'port', 'action', 'state'].includes(s.kind) || s.prefix.length > 0 || s.name === '' || s.name.startsWith("'") || !s.body?.trim()) return undefined;
    const typed = /^(?::\s*([\w:]+)\s*)?(\[[^\]]*\]\s*)?(parallel)?$/.exec(s.head);
    // inside a variation every usage is a variant; `then` leads from the usage before it, and a definition between them is no usage
    if (typed === null || keepsToItself(s.body) || owner?.prefix.includes('variation')) return undefined;
    const [, type, many = '', parallel = ''] = typed;
    return `${s.kind} def ${s.name}_typ${type ? ` :> ${type}` : ''} ${parallel} { ${s.body} } ${s.kind} ${s.name} : ${s.name}_typ ${many};`;
  });
}

/** `part p : T;` → `part p : T { attribute :>> a; … }` for what T, and what T specialises, declares by a name. */
export function redeclareEverything(text: string): string {
  const defs = new Map<string, Statement | null>();
  const gather = (t: string): void => {
    for (const s of statementsOf(t)) {
      if (s.def && s.name) defs.set(s.name, defs.has(s.name) ? null : s);
      if (s.body !== undefined && s.kind !== '') gather(s.body);
    }
  };
  gather(text);
  const features = (type: string, seen = new Set<string>()): Map<string, string> => {
    const out = new Map<string, string>();
    const d = defs.get(type);
    if (!d || seen.has(type) || d.prefix.includes('variation')) return out;
    seen.add(type);
    for (const m of d.head.matchAll(/:>\s*([\w:]+)/g)) for (const [n, k] of features(m[1]!.split('::').pop()!, seen)) out.set(n, k);
    for (const s of statementsOf(d.body ?? '')) if (!s.def && s.name && ['part', 'item', 'port', 'attribute', 'action', 'state'].includes(s.kind) && s.prefix.length === 0) out.set(s.name, s.kind);
    return out;
  };
  return everywhere(text, (s, owner) => {
    const typed = /^:\s*([\w:]+)$/.exec(s.head);
    if (s.def || typed === null || s.prefix.length > 0 || !['part', 'item'].includes(s.kind) || s.name === '' || (s.body !== undefined && s.body.trim() !== '') || owner?.prefix.includes('variation')) return undefined;
    const has = features(typed[1]!.split('::').pop()!);
    return has.size === 0 ? undefined : `${s.kind} ${s.name} : ${typed[1]} { ${[...has].map(([n, k]) => `${k} :>> ${n};`).join(' ')} }`;
  });
}

/** `attribute a : T = b.c;` → `attribute a : T; bind a = b.c;` where the value is another feature. */
export function bindEverything(text: string): string {
  return everywhere(text, (s, owner) => {
    const value = /^(:\s*[\w:]+\s*)=\s*([A-Za-z_]\w*(?:\.\w+)*)$/.exec(s.head);
    if (s.def || s.kind !== 'attribute' || s.prefix.length > 0 || s.name === '' || s.body !== undefined || value === null || ['true', 'false', 'null'].includes(value[2]!)) return undefined;
    if (owner === undefined || !['part', 'item'].includes(owner.kind)) return undefined;
    return `attribute ${s.name} ${value[1]}; bind ${s.name} = ${value[2]};`;
  });
}

/** `assert constraint { e }` → `assert not constraint { not (e) }` */
export function assertTheContrary(text: string): string {
  return text.replace(/\bassert constraint(\s+\w+)?\s*\{([^{};]*)\}/g, (_all, name: string | undefined, e: string) => `assert not constraint${name ?? ''} { not (${e.trim()}) }`);
}

/** `satisfy R by p;` → `satisfy R;` in the body of `p`, where `p` is declared beside it, once. */
export function satisfyInside(text: string): string {
  const inBody = (body: string): string => {
    let all = statementsOf(body);
    for (const s of all) {
      const said = /^satisfy\s+([\w:]+)\s+by\s+(\w+)\s*;$/.exec(s.text);
      if (!said) continue;
      const at = all.filter((x) => x.name === said[2] && ['part', 'item'].includes(x.kind) && x.prefix.length === 0);
      if (at.length !== 1) continue;
      const p = at[0]!;
      // a name the part has of its own would be the one read there
      if (new RegExp(`\\b${said[1]!.split('::')[0]}\\b`).test(p.body ?? '')) continue;
      const changed = { ...p, body: `${p.body ?? ''} satisfy ${said[1]};` };
      all = all.filter((x) => x !== s).map((x) => (x === p ? { ...changed, text: write(changed) } : x));
    }
    return all.map((s) => (s.kind === 'package' && s.body !== undefined ? write(s, inBody(s.body)) : s.text)).join('\n');
  };
  return inBody(text);
}

/** `assign x := e;` → `if true { assign x := e; }`, where nothing before or after leans on the statement. */
export function wrapInIfTrue(text: string): string {
  return everywhere(text, (s, owner) => (owner?.kind === 'action' && /^(then\s+)?assign\b/.test(s.text) ? s.text.replace(/^(then\s+)?(assign[\s\S]*)$/, (_a, then: string | undefined, a: string) => `${then ?? ''}if true { ${a} }`) : undefined));
}

/** The signs in words: `:` `:>` `:>>` in a declaration. */
export function wordsForSigns(text: string): string {
  const word: Record<string, string> = { ':>': 'subsets', ':>>': 'redefines', ':': 'defined by' };
  let out = '', from = 0, inDef = false;
  const toks = tokensOf(text);
  toks.forEach((t, i) => {
    if (['{', '}', ';'].includes(t.text)) inDef = false;
    if (t.text === 'def') inDef = true;
    // `accept x : T` and `flow of x : T` have the sign alone in some places, so only `kind name :` is taken
    const declares = t.text !== ':' || (KINDS.has(toks[i - 2]?.text ?? '') && toks[i - 1]!.kind !== 'sign');
    if (t.kind !== 'sign' || word[t.text] === undefined || !declares || toks[i - 1]?.text === 'accept') return;
    out += `${text.slice(from, t.at)} ${t.text === ':>' && inDef ? 'specializes' : word[t.text]} `;
    from = t.end;
  });
  return out + text.slice(from);
}

export interface Rewrite { name: string; clause: string; of: (text: string) => string }
export const REWRITES: readonly Rewrite[] = [
  { name: 'all inherited', clause: 'KerML 7.3.2.3, SysML 7.6.2: a definition has every feature of the one it specialises', of: inheritEverything },
  { name: 'by a definition of its own', clause: 'SysML 7.6.3: a usage has every feature of its definition', of: typeEverything },
  { name: 'by a definition that inherits it all', clause: 'the two above, one after the other', of: (text) => inheritEverything(typeEverything(text)) },
  { name: 'inherited features redeclared', clause: 'KerML 7.3.4.5: a redefining feature has the values of the one it redefines', of: redeclareEverything },
  { name: 'values bound', clause: 'SysML 7.13.4: `=` is a binding nested in the feature', of: bindEverything },
  { name: 'the contrary asserted not', clause: 'SysML 7.20.3: `assert not constraint` asserts that it is false', of: assertTheContrary },
  { name: 'satisfied inside the part', clause: 'SysML 7.21.4: with no `by`, what contains the statement satisfies', of: satisfyInside },
  { name: 'steps in an if that is true', clause: 'SysML 7.17.11: where the condition is true the then-clause is performed', of: wrapInIfTrue },
  { name: 'words for signs', clause: 'SysML 7.6.3: the words and the signs declare the same', of: wordsForSigns },
];
