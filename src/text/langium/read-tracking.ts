/**
 * Parsed-but-unread detection — the structural guarantee behind "no silent drop".
 *
 * Before the mapper runs, every property the parser set on every AST node (outside expressions, which the mapper
 * reads as their source text) is wrapped in a getter that records the read. After the mapper runs, a property never
 * read is a piece of the author's text that no element, check or Save carries: each such statement draws one
 * `mapper/parsed-detail-unread` warning naming what was dropped. Object identity is kept (the getter is installed on
 * the node itself), so nothing the mapper does with the node changes.
 */
import type { AstNode } from 'langium';
import { GrammarUtils } from 'langium';
import { isExpression } from './generated/ast';

export interface UnreadDetail {
  /** The statement the dropped property sits in (nearest node owned by a `members` list). */
  statement: AstNode;
  /** `Type.property` keys, in source order. */
  props: Array<{ node: AstNode; prop: string; text: string }>;
}

export interface ReadTracker {
  unread(): UnreadDetail[];
}

/** Set and carrying something: an empty `{ }` body says nothing a reader could lose. */
const nonEmpty = (v: unknown): boolean => {
  if (v === undefined || v === false || v === '' || (Array.isArray(v) && v.length === 0)) return false;
  const o = v as { $type?: unknown; members?: unknown };
  if (o !== null && typeof o === 'object' && o.$type === 'Body' && Array.isArray(o.members) && o.members.length === 0) return false;
  return true;
};

export function trackReads(root: AstNode): ReadTracker {
  const set: Array<{ node: AstNode; prop: string }> = [];
  const read = new WeakMap<AstNode, Set<string>>();
  const seen = new Set<unknown>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    const node = n as AstNode & Record<string, unknown>;
    if (typeof node.$type !== 'string' || isExpression(node)) return;
    for (const k of Object.keys(node)) {
      if (k.startsWith('$')) continue;
      const v = node[k];
      visit(v);
      if (!nonEmpty(v)) continue;
      set.push({ node, prop: k });
      let val = v;
      Object.defineProperty(node, k, {
        configurable: true,
        enumerable: true,
        get() {
          let r = read.get(node);
          if (r === undefined) read.set(node, (r = new Set()));
          r.add(k);
          return val;
        },
        set(x) {
          val = x;
        },
      });
    }
  };
  visit(root);
  return {
    unread() {
      const byStmt = new Map<AstNode, UnreadDetail>();
      for (const { node, prop } of set) {
        if (read.get(node)?.has(prop)) continue;
        let stmt: AstNode = node;
        while (stmt.$container !== undefined && !Array.isArray((stmt.$container as unknown as Record<string, unknown>).members)) stmt = stmt.$container;
        const cst = node.$cstNode ? GrammarUtils.findNodesForProperty(node.$cstNode, prop) : [];
        const text = cst.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
        const d = byStmt.get(stmt) ?? { statement: stmt, props: [] };
        d.props.push({ node, prop, text });
        byStmt.set(stmt, d);
      }
      return [...byStmt.values()];
    },
  };
}
