/**
 * Langium service wiring for the experimental SysML v2 textual parser.
 *
 * Authored originally for this project (standard Langium dependency-injection
 * boilerplate). Langium is MIT-licensed. The grammar it drives
 * (`sysml.langium`) is a clean-room transcription-free implementation of the
 * OMG SysML v2 / KerML textual notation — see docs/LICENSES.md.
 *
 * We build only the *core* (non-LSP) services with an empty file system, which
 * is all that is needed to tokenize + parse a source string into an AST. The
 * {@link parseDocument} helper is the entry point consumed by the AST->Model
 * mapper: it returns the parsed AST root together with the raw lexer/parser
 * errors so callers can gate on a fully error-free parse.
 */

import {
  EmptyFileSystem,
  inject,
  type LangiumCoreServices,
  type LangiumSharedCoreServices,
  type Module,
  type PartialLangiumCoreServices,
  createDefaultCoreModule,
  createDefaultSharedCoreModule,
  DefaultLexer,
  type LexerResult,
  type TokenizeOptions,
} from 'langium';
import { SysMLGeneratedModule, SysMLGeneratedSharedModule } from './generated/module.js';
import type { Namespace } from './generated/ast.js';

/**
 * The generated lexer, plus one rule: a bare `in` inside a `[ … ]` bracket is a
 * NAME, not the direction keyword. `[in]` is how a model spells the inch (the
 * keyword `in` is reserved, so the strict spelling is `['in']`, which the
 * serializer writes), and read as the keyword it ended the expression at `[`,
 * made the rest a parse error and let Save write the text with the rest gone.
 * The bracket counts only when no `{` lies between it and the word: a body
 * inside a bracket still reads `in port;` as a member. Every other token and
 * every `in` outside a bracket is untouched.
 */
class SysmlLexer extends DefaultLexer {
  override tokenize(text: string, options?: TokenizeOptions): LexerResult {
    const result = super.tokenize(text, options);
    const d = this.definition;
    this.hideMidDeclarationComments(result);
    const [id, kwIn, lb, rb, lc, rc, lp, rp, semi] = ['ID', 'in', '[', ']', '{', '}', '(', ')', ';'].map((n) => d[n]);
    if (!id || !kwIn || !lb || !rb || !lc || !rc || !lp || !rp || !semi) return result;
    const open: unknown[] = [];
    for (const t of result.tokens) {
      const type = t.tokenType;
      if (type === lb || type === lc || type === lp) open.push(type);
      // A `;` cannot occur inside a bracket expression outside a `{ }`: a bracket left open (a missing `]`) ends here.
      else if (type === semi) {
        while (open.length > 0 && open[open.length - 1] !== lc) open.pop();
      }
      else if (type === rb || type === rc || type === rp) {
        const at = open.lastIndexOf(type === rb ? lb : type === rc ? lc : lp);
        if (at >= 0) open.length = at;
      } else if (type === kwIn) {
        let i = open.length - 1;
        while (i >= 0 && open[i] === lp) i--;
        if (i >= 0 && open[i] === lb) {
          t.tokenType = id;
          t.tokenTypeIdx = id.tokenTypeIdx as number;
        }
      }
    }
    return result;
  }

  /**
   * A `/* … *\/` comment in the MIDDLE of a statement (`state def M /* c *\/ { … }`, `x <= /* limit *\/ 3.0`) is not a
   * free-standing element, which is all the standard has it be: left in the stream it ended the statement where it stands,
   * and the rest was read as something else or not at all (`= 2.0 /* two *\/ + 1.0` was 2). Such a comment is moved to
   * the hidden channel, where the notes are. Untouched: a comment that starts its statement (a free-standing element), and
   * the body of `doc` / `comment` / `locale` / `rep` / `language`, whose `/* … *\/` is their text.
   */
  private hideMidDeclarationComments(result: LexerResult): void {
    const d = this.definition;
    const [ml, lc, rc, semi] = ['ML_COMMENT', '{', '}', ';'].map((n) => d[n]);
    if (!ml || !lc || !rc || !semi) return;
    const tokens = result.tokens;
    const drop = new Set<number>();
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i].tokenType !== ml) continue;
      let start = i;
      while (start > 0) {
        const t = tokens[start - 1].tokenType;
        if (t === lc || t === rc || t === semi || (t === ml && !drop.has(start - 1))) break;
        start--;
      }
      if (start === i) continue; // starts its statement: a free-standing comment
      let own = false;
      for (let k = start; k < i; k++) {
        if (OWN_TEXT_KEYWORDS.has(tokens[k].image)) own = true;
      }
      if (!own) drop.add(i);
    }
    if (drop.size === 0) return;
    const kept: typeof tokens = [];
    tokens.forEach((t, i) => {
      if (drop.has(i)) result.hidden.push(t);
      else kept.push(t);
    });
    result.tokens = kept;
    // In file order, in which the parser takes them up.
    result.hidden.sort((a, b) => a.startOffset - b.startOffset);
  }
}

/** Keywords whose statement carries a `/* … *\/` body as its own text. */
const OWN_TEXT_KEYWORDS = new Set(['doc', 'comment', 'locale', 'rep', 'language']);

/**
 * Custom, language-specific service overrides: the lexer above. The generated
 * defaults cover parsing, which is all the textual migration needs.
 */
export type SysmlAddedServices = object;

/** The full service type available for the `sysml` language. */
export type SysmlServices = LangiumCoreServices & SysmlAddedServices;

/** Language-specific module (custom overrides layered on the generated ones). */
export const SysmlModule: Module<
  SysmlServices,
  PartialLangiumCoreServices & SysmlAddedServices
> = {
  parser: {
    Lexer: (services) => new SysmlLexer(services),
  },
};

/**
 * Create the shared + language services for SysML using an empty (in-memory)
 * file system. Returns the language services used to obtain the parser.
 */
export function createSysmlServices(context = EmptyFileSystem): {
  shared: LangiumSharedCoreServices;
  Sysml: SysmlServices;
} {
  const shared = inject(
    createDefaultSharedCoreModule(context),
    SysMLGeneratedSharedModule,
  );
  const Sysml = inject(
    createDefaultCoreModule({ shared }),
    SysMLGeneratedModule,
    SysmlModule,
  );
  shared.ServiceRegistry.register(Sysml);
  return { shared, Sysml };
}

/** Result of {@link parseDocument}: the AST root plus raw parse diagnostics. */
export interface SysmlParseResult {
  /** The parsed root namespace (may be partial if `parserErrors` is non-empty). */
  ast: Namespace;
  lexerErrors: ReturnType<SysmlServices['parser']['LangiumParser']['parse']>['lexerErrors'];
  parserErrors: ReturnType<SysmlServices['parser']['LangiumParser']['parse']>['parserErrors'];
}

/** Cached services (creating them is comparatively expensive). */
let cachedServices: ReturnType<typeof createSysmlServices> | undefined;

/** Whether the parser itself has been built (see {@link warmParser}). */
let parserBuilt = false;

/**
 * Build the parser now, so the first {@link parseDocument} does not pay for it.
 * The services come back at once; the parser is built the first time something
 * asks for it, and building it runs Chevrotain's lookahead analysis — about
 * 1.3 s in a browser and 99% of what a first parse costs (the next ones take
 * milliseconds). A page that calls this at idle moves that wait off the click
 * on "Apply text → model" (`src/ui/parser-warmup.ts`).
 */
export function warmParser(): void {
  cachedServices ??= createSysmlServices();
  void cachedServices.Sysml.parser.LangiumParser;
  parserBuilt = true;
}

/** Whether the parser is built: a parse now costs milliseconds, not the construction. */
export function parserIsWarm(): boolean {
  return parserBuilt;
}

/**
 * Tokenize + parse `text` into a SysML AST. Pure syntactic parse: no linking,
 * scoping or validation is performed here (name resolution against the model
 * happens in the AST->Model mapper). `lexerErrors`/`parserErrors` are the
 * Chevrotain diagnostics the acceptance gate checks for a clean parse.
 */
export function parseDocument(text: string): SysmlParseResult {
  cachedServices ??= createSysmlServices();
  const parser = cachedServices.Sysml.parser.LangiumParser;
  parserBuilt = true;
  let result: ReturnType<typeof parser.parse<Namespace>>;
  try {
    result = parser.parse<Namespace>(text);
  } catch (error) {
    // Left half-way it would read nothing of a later text, and say so of a good one: "0 elements, no errors". The next text gets a new one.
    cachedServices = undefined;
    parserBuilt = false;
    throw error;
  }
  return {
    ast: result.value,
    lexerErrors: result.lexerErrors,
    parserErrors: result.parserErrors,
  };
}

/**
 * The offsets at which the parser's own lexer starts a token it hands the
 * parser (whitespace and `//` notes are not handed over) when it reads `text`:
 * the places it reads as code. An offset inside a string, a quoted name or a
 * `/* … *\/` comment is not one, whichever field of the text opened it.
 */
export function tokenStarts(text: string): Set<number> {
  cachedServices ??= createSysmlServices();
  const { tokens } = cachedServices.Sysml.parser.Lexer.tokenize(text);
  return new Set(tokens.map((t) => t.startOffset));
}
