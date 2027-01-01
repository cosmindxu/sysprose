/**
 * The `//` comments of a file, kept beside the declarations they stand by.
 *
 * `//` and `//* … *\/` are notes of the text (SysML v2 §8.2.2.2), not elements: the lexer hides them, and a save wrote
 * the model without them. They are kept in one attribute, `lineComments`, of the element whose text is next to them:
 *
 *  - `before`: on the lines above it; `after`: on its last line, behind it; `end`: in its body, behind the last member;
 *    `tail`: below it, where it is the last declaration of the file.
 *
 * So a comment moves, is copied and goes with its declaration. One inside a statement (`part a // why` then `: A;`) goes on
 * the lines above it; one that stands by no declaration is returned as not kept.
 */
import type { AstNode, LeafCstNode } from 'langium';
import { CstUtils } from 'langium';
import type { ElementId } from '@core/index';

export interface LineComments {
  before?: string[];
  after?: string;
  end?: string[];
  tail?: string[];
}

/** How a comment Save writes in the place of a statement it left out begins; it is written anew each time, never kept. */
export const NOT_SAVED_MARK = '// Not saved: ';

export interface Placed {
  readonly placed: ReadonlyMap<ElementId, LineComments>;
  /** The comments that stand inside a statement, in file order. */
  readonly notKept: readonly LeafCstNode[];
}

/** The member lists of a node with the span each fills: its body, its `else` body, or the members written on it. */
function memberLists(node: AstNode): { members: AstNode[]; from: number; to: number }[] {
  const out: { members: AstNode[]; from: number; to: number }[] = [];
  for (const key in node) {
    if (key.startsWith('$')) continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (key === 'members' && Array.isArray(value) && node.$cstNode !== undefined) {
      const open = node.$cstNode.text.indexOf('{');
      const first = (value[0] as AstNode | undefined)?.$cstNode;
      // The brace that opens the list is the last one before the first member; `require constraint { … }` lists its own.
      const at = first === undefined ? open : node.$cstNode.text.lastIndexOf('{', first.offset - node.$cstNode.offset);
      if (at >= 0) out.push({ members: value as AstNode[], from: node.$cstNode.offset + at + 1, to: node.$cstNode.end });
    } else if (['named', 'ctrlNamed', 'thenNamed', 'elseNamed'].includes(key)) {
      // `loop action a { … }`: the body is one action, a member of the loop.
      const cst = (value as AstNode | undefined)?.$cstNode;
      if (cst !== undefined) out.push({ members: [value as AstNode], from: cst.offset, to: cst.end });
    } else if ((key === 'body' || key === 'elseBody') && value !== null && typeof value === 'object' && '$type' in value) {
      const cst = (value as AstNode).$cstNode;
      if (cst !== undefined) out.push({ members: ((value as { members?: AstNode[] }).members ?? []) as AstNode[], from: cst.offset + 1, to: cst.end });
    }
  }
  return out;
}

/**
 * Place every `//` comment of the file under `root`. `elementOf` says which element a member's text became, `verbatim`
 * which elements are written back as their own source (their comments are in it), `own` which comments Save itself wrote,
 * `holds` whether a comment is in a text the element, or one in it, keeps as written.
 */
export function placeLineComments(
  root: AstNode,
  members: AstNode[],
  elementOf: (node: AstNode) => ElementId | undefined,
  verbatim: (id: ElementId) => boolean,
  own: (text: string) => boolean,
  holds: (id: ElementId, text: string) => boolean = () => false,
): Placed {
  const placed = new Map<ElementId, LineComments>();
  const cst = root.$cstNode;
  if (cst === undefined) return { placed, notKept: [] };
  const comments = [...CstUtils.streamCst(cst)].filter(
    (n): n is LeafCstNode => 'hidden' in n && n.hidden === true && 'tokenType' in n && /^(SL_COMMENT|ML_NOTE|ML_COMMENT)$/.test((n as LeafCstNode).tokenType.name),
  );
  if (comments.length === 0) return { placed, notKept: [] };
  const source = cst.root.fullText;
  const left = new Set(comments.filter((c) => !own(c.text)));
  const slot = (id: ElementId): LineComments => {
    const hit = placed.get(id) ?? {};
    placed.set(id, hit);
    return hit;
  };
  const between = (from: number, to: number): LeafCstNode[] => {
    let lo = 0; // the comments are in file order: the first at or past `from`
    for (let hi = comments.length; lo < hi; ) {
      const mid = (lo + hi) >> 1;
      if (comments[mid].offset < from) lo = mid + 1;
      else hi = mid;
    }
    const out: LeafCstNode[] = [];
    for (let i = lo; i < comments.length && comments[i].end <= to; i++) if (left.has(comments[i])) out.push(comments[i]);
    return out;
  };
  // A `/* … */` between two words of a statement, which is no element there, stands above it as a note, or it would become one.
  const text = (c: LeafCstNode): string => (c.tokenType.name === 'ML_COMMENT' ? `/${c.text}` : c.text.trimEnd());

  const walk = (list: AstNode[], from: number, to: number, owner: ElementId | undefined): void => {
    let cursor = from;
    let previous: ElementId | undefined;
    let carried: LeafCstNode[] = [];
    const take = (gap: LeafCstNode[]): void => {
      for (const c of gap) {
        // One inside the result of a body (`{ x <= //* limit */ 3.0 }`) is in the text of that.
        if (owner !== undefined && holds(owner, c.text.trimEnd())) {
          left.delete(c);
          continue;
        }
        // On the line the last member ends on, and the only one there: it is about that member.
        const behind = previous !== undefined && carried.length === 0 && slot(previous).after === undefined && !source.slice(cursor, c.offset).includes('\n');
        if (behind) {
          slot(previous!).after = text(c);
          left.delete(c);
        } else carried.push(c);
      }
    };
    for (const m of list) {
      const mc = m.$cstNode;
      if (mc === undefined) continue;
      take(between(cursor, mc.offset));
      const id = elementOf(m);
      if (id !== undefined) {
        if (carried.length > 0) slot(id).before = [...(slot(id).before ?? []), ...carried.map(text)];
        for (const c of carried) left.delete(c);
        carried = [];
        if (verbatim(id)) for (const c of between(mc.offset, mc.end)) left.delete(c);
        for (const inner of memberLists(m)) walk(inner.members, inner.from, inner.to, id);
        // What the bodies inside left: a comment between two words of this statement.
        for (const c of between(mc.offset, mc.end)) {
          // One in an expression kept as its own text (`= ( //* ... */ );`) is there already.
          if (!holds(id, c.text.trimEnd())) slot(id).before = [...(slot(id).before ?? []), text(c)];
          left.delete(c);
        }
        previous = id;
      }
      cursor = mc.end;
    }
    take(between(cursor, to));
    // Behind the last member: the body's own. At the top of a file there is no body, and the last root keeps them.
    const keeper = owner ?? previous;
    if (keeper !== undefined && carried.length > 0) {
      const key = owner === undefined ? 'tail' : 'end';
      slot(keeper)[key] = [...(slot(keeper)[key] ?? []), ...carried.map(text)];
      for (const c of carried) left.delete(c);
    }
  };
  walk(members, 0, source.length, undefined);
  for (const [id, v] of placed) if (Object.keys(v).length === 0) placed.delete(id);
  return { placed, notKept: comments.filter((c) => left.has(c)) };
}
