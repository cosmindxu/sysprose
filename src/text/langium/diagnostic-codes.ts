/**
 * The diagnostic-code catalogue — the single source of truth behind
 * `docs/DIAGNOSTIC-CODES.md` and the Agent Diagnostics Contract.
 *
 * WHY THIS EXISTS. A human reading "Expecting keyword ';' but found `port`"
 * knows what to do. An AI agent repairing its own `.sysml` file needs the same
 * information in fields it can branch on: a STABLE code (messages get reworded,
 * codes do not), the token it should have written, the token it actually wrote,
 * and a one-line hint naming the fix. Chevrotain and Langium already compute
 * all of that and then throw most of it away in the string; this module keeps it.
 *
 * INVARIANT (enforced by `test/unit/diagnostic-codes.test.ts`): every code in
 * {@link DIAGNOSTIC_CODES} is documented in `docs/DIAGNOSTIC-CODES.md`, and every
 * code documented there exists here. Adding a new parser/mapper error site means
 * adding a catalogue entry — that is the point.
 */

import type { DiagnosticSource, Severity } from '@validation/types';

/** One catalogue entry. `hint` is a template; `{found}`/`{expected}` are filled in. */
export interface DiagnosticCode {
  /** Stable id, `<family>/<slug>`. Never renamed; deprecate instead. */
  code: string;
  /** Producing stage. */
  source: DiagnosticSource;
  /** Severity this code is normally emitted at. */
  severity: Severity;
  /** One line: when it fires. */
  when: string;
  /** One line an agent can act on. `{found}` / `{expected}` are substituted. */
  hint: string;
}

/**
 * WHY AN `accept at …` / `accept when …` ACCEPTER IS REFUSED. SysML v2 §7.17.8
 * names three trigger kinds: `after`, `at` and `when`. All three are read on a
 * transition; an action that waits for one is refused. Written once because the
 * catalogue entry's `when` clause and {@link acceptTriggerKindFence} must say
 * the same thing.
 */
const TRIGGER_KIND_REASON =
  'this tool reads the time trigger `at` and the change trigger `when` of SysML v2 §7.17.8 on a transition only: an action that waits for either is not run';

const CODES = [
  /* ── lexer ── */
  {
    code: 'lexer/illegal-char',
    source: 'lexer',
    severity: 'error',
    when: 'A character that cannot start any token appears in the source.',
    hint: 'Remove the stray character {found}. SysML identifiers are letters, digits and underscore; quote a name containing anything else as \'like this\'. A unit with a non-ASCII symbol must be quoted the same way: `[\'m²\']`, `[\'W⋅h\']`, `[\'°C\']`.',
  },
  {
    code: 'lexer/unterminated-string',
    source: 'lexer',
    severity: 'error',
    when: 'A double-quoted string literal is not closed before end of line/file.',
    hint: 'Close the string with a matching double quote.',
  },
  {
    code: 'lexer/unterminated-comment',
    source: 'lexer',
    severity: 'error',
    when: 'A block comment opened with /* is not closed before end of file.',
    hint: 'Close the block comment with */.',
  },

  /* ── parser ── */
  {
    code: 'parse/mismatched-token',
    source: 'parser',
    severity: 'error',
    when: 'The parser required one specific token and found another. The single most common agent mistake: a missing semicolon or brace.',
    hint: 'Expected {expected} here, found {found}. Insert the expected token before {found}.',
  },
  {
    code: 'parse/no-viable-alt',
    source: 'parser',
    severity: 'error',
    when: 'No grammar alternative matches at this point — usually a misspelled or misordered keyword.',
    hint: 'No SysML declaration starts with {found} here. Check the keyword spelling and order, e.g. `part def Name {` not `def part Name {`.',
  },
  {
    code: 'parse/early-exit',
    source: 'parser',
    severity: 'error',
    when: 'A repetition that requires at least one occurrence found none.',
    hint: 'A required element is missing before {found}.',
  },
  {
    code: 'parse/not-all-input-parsed',
    source: 'parser',
    severity: 'error',
    when: 'The file parsed to completion but text remains — typically one closing brace too many.',
    hint: 'Unexpected {found} after the end of the model. Remove it, or check for an unbalanced closing brace.',
  },
  {
    code: 'parse/error',
    source: 'parser',
    severity: 'error',
    when: 'A parser error of a class this catalogue does not model specifically.',
    hint: 'Syntax error at {found}. Compare the surrounding declaration with examples/vehicle.sysml.',
  },
  {
    code: 'parse/unknown-keyword',
    source: 'parser',
    severity: 'error',
    when: 'A word that no declaration starts with leads a member, so the parser stops on the token after it.',
    hint: 'Unknown declaration keyword {found}; the declaration is kept as an unparsed element and re-emitted verbatim, so saving the file preserves this error instead of hiding it. Use a supported keyword such as part, attribute, port, action, state, requirement or connection.',
  },

  {
    code: 'parse/keyword-order',
    source: 'parser',
    severity: 'error',
    when: 'Declaration keywords appear in the wrong order, e.g. `def part X;`.',
    hint: 'Keywords are in the wrong order. A definition is written `<kind> def Name`, e.g. `part def Vehicle {`, not `def part Vehicle`.',
  },
  {
    code: 'parse/bare-transition-arrow',
    source: 'parser',
    severity: 'error',
    when: 'A bare `A -> B` transition shorthand was used. It is rejected deliberately: it cannot be told apart from a `->` function-operation expression.',
    hint: 'Write the transition with its keyword: `transition A -> B;` (a bare `A -> B` is ambiguous with an expression and is not accepted).',
  },

  /* ── mapper: declarations the grammar accepts but the metamodel does not ── */
  {
    code: 'mapper/notation-not-read',
    source: 'mapper',
    severity: 'error',
    when: 'The text uses a SysML v2 notation this tool does not read: a source alone (`first start;`) that no `then` follows, every instance of a type as a value (`= all x`), an `until` with no `loop` or `while` straight before it, a loop with no body or on something that is no action (`part p loop { … }`), or, where the parser stopped inside one, a notation such as `filter`, `expose`, `individual def`, an `else`, or an `event` given by a path. The message names the clause and the form to write instead; a parse error at the same place is this notation too.',
    hint: 'Write {found} in the form the message gives. No check has read it.',
  },
  {
    code: 'mapper/unsupported-keyword',
    source: 'mapper',
    severity: 'error',
    when: 'A declaration keyword the grammar accepts has no metaclass in this tool — a KerML or SysML declaration family (namespace, class, feature, step, connector, allocation, `succession flow`, …).',
    hint: 'This declaration keyword {found} is not modelled; the declaration and its body are preserved verbatim and re-emitted unchanged on save. Rewrite it with a supported keyword such as part, attribute, item, port, action or state.',
  },

  {
    code: 'mapper/cross-subsetting-non-end',
    source: 'mapper',
    severity: 'warning',
    when: 'A cross subsetting (`crosses` or `=>`) is written on a feature that is not an end feature (SysML v2 §7.13.2).',
    hint: 'Only end features of a connection have a cross feature; move it onto the end, or remove it.',
  },
  {
    code: 'mapper/kept-as-written',
    source: 'mapper',
    severity: 'info',
    when: 'A statement is legal SysML v2, and no check of this tool uses it: what a view exposes (`expose vehicle::**;`, §7.26), a filter condition (`filter @Safety;` or in the brackets of an import, §7.5.4), an allocation with no ends or with more than two (§7.15), or the kind that a user-defined keyword gives a definition with no reserved word (`#situation def Failure;`, §7.27.4). It is written back unchanged on save. The message says what follows from leaving it out: a filter, say, hides no member here.',
    hint: 'Nothing has to change. No verdict rests on {found}: read the results as if the statement were not there.',
  },

  {
    code: 'mapper/keyword-as-name',
    source: 'mapper',
    severity: 'warning',
    when: 'A word that is a keyword of this tool or of KerML stands where a name is to be (`attribute class;`).',
    hint: "Write the word in quotes: `'{found}'`. It is the same name, and every SysML v2 tool reads it.",
  },
  {
    code: 'mapper/no-semicolon',
    source: 'mapper',
    severity: 'warning',
    when: 'A declaration or a statement ends without the `;` that SysML v2 asks for. It is read as if the `;` were there, so what follows on the line is a declaration of its own: `attribute load : MassValue = 2 t;` is a load of 2 and a feature called `t`, and `= 1_000;` is 1.',
    hint: 'Write a `;` where the declaration ends. A unit is written in brackets after its number: `2 [t]`.',
  },
  {
    code: 'mapper/satisfy-declares',
    source: 'mapper',
    severity: 'warning',
    when: 'A `satisfy requirement r …` with no type is likely meant as a reference: `requirement` makes the statement declare a new requirement r (SysML v2 §7.21.4), and it states nothing, or one of that name stands around it, or beside it. Beside it no second one can be declared, so there the statement is read as `satisfy r;`, and the message says so.',
    hint: 'Write `satisfy {found};` to satisfy a requirement declared elsewhere, or give the new requirement a type or a body, and a name of its own.',
  },
  {
    code: 'mapper/transition-arrow',
    source: 'mapper',
    severity: 'info',
    when: 'A transition is written `transition a -> b;`, a notation of this tool that the SysML v2 grammar (§8.2.2.18.3) does not have. It is read as `transition first a then b;`, which is what Save writes. Reported once a file.',
    hint: 'Write `transition first a then b;`, with any `accept`, `if` and `do` between the two.',
  },
  {
    code: 'mapper/notation-beyond-grammar',
    source: 'mapper',
    severity: 'info',
    when: 'A statement the SysML v2 grammar does not have is read: `done finished;` or `initial begin;` (a node declared where the notation names `done` or `start` in a succession), or an `entry`, `do` or `exit` that ends in neither `;` nor a body (`entry state off;`, read as `entry; state off;`). Reported once a file for each form.',
    hint: 'Write the standard form: `then done;`, `first start;`, `entry;`.',
  },
  {
    code: 'mapper/usage-path-spelling',
    source: 'mapper',
    severity: 'info',
    when: 'An end of an allocation, connection, binding or flow names a feature through a usage with `::` (`allocate fn::supply to s::t;`). It is read as the feature chain `fn.supply`, which is what SysML v2 §7.6.6 writes. Reported once a file.',
    hint: 'Write `.` after a usage: `fn.supply`. `::` stays for packages and definitions.',
  },
  {
    code: 'mapper/then-itself',
    source: 'mapper',
    severity: 'warning',
    when: 'A bare `then x;` in an action is written straight after the declaration of `x`, with no other action between them: its source is the nearest action before it (SysML v2 §7.17.4), which is `x` itself.',
    hint: 'Name the step that comes first: `first a then b;`.',
  },
  {
    code: 'mapper/then-source',
    source: 'mapper',
    severity: 'info',
    when: 'A bare `then x;` in an action follows a succession that ends somewhere other than the action written last before it (`first a then b; action y; then x;`, or `first z then f; then a; then b;` over a `fork f;`). It leads from the nearest action written before it (SysML v2 §7.17.4). Versions of this tool before 2026-12-23 read it from the end of that succession, so the order such a file gives has changed: said at each place.',
    hint: 'Write the source: `first a then b;` in place of `then b;`, which every tool, and every version of this one, reads the same way.',
  },
  {
    code: 'mapper/comment-not-kept',
    source: 'mapper',
    severity: 'info',
    when: 'A `//` comment stands by no declaration that can hold it, or the file has a syntax error. Save writes back a `//` comment that stands on a line of its own between declarations, behind one, or at the end of a body, and puts one inside a statement (`part a // why` with `: A;` on the next line) on the line above it. Reported once a file, with the number of them.',
    hint: 'Move the comment to the line above the declaration to keep it on a save.',
  },
  {
    code: 'mapper/end-detail-unread',
    source: 'mapper',
    severity: 'warning',
    when: 'A succession, binding or flow carries an end multiplicity (`succession [1] first [1] a then [1] b`, `binding [1] bind [0..*] a = [0..*] b`, `flow from [1] a.o to [1] b.i`), a flow end carries a `:>` specialization, or a succession is written `all`. The statement is mapped without the detail; no check reads it and Save does not write it back.',
    hint: 'Drop the detail, or keep it knowing no verdict takes it into account and a save removes it.',
  },
  {
    code: 'mapper/parsed-detail-unread',
    source: 'mapper',
    severity: 'warning',
    when: 'A statement parsed cleanly, but part of what it says was carried by no element: the loader tracks every property the parser sets and reports, once per statement, each one the mapping never read. No check takes the part into account and Save does not write it back. A statement already refused with an error is not reported again.',
    hint: 'Remove the part, or write the statement in a form the tool reads; the message quotes the dropped text.',
  },
  {
    code: 'import/save-roundtrip-loss',
    source: 'import',
    severity: 'warning',
    when: '`npm run check` saved the model, loaded the saved text, and an element or attribute did not come back the same (spelling-only differences are ignored). Some parsed text was read and then not kept. Only asked of a file with no error and no `…-unread` finding.',
    hint: 'Report it: it is a loader or Save defect. Until then, do not rely on a verdict about the element named.',
  },
  {
    code: 'mapper/dotted-declaration-name',
    source: 'mapper',
    severity: 'error',
    when: 'A declaration other than an interface writes a feature chain where its name goes (`part a.b;`, `connection a.p to b.q;`). Only an interface may omit `connect` and start with its first end (SysML v2 §8.2.2.14 InterfaceUsageDeclaration); a connection needs `connect` (§8.2.2.13).',
    hint: 'The declaration {found} is not modelled; it is preserved verbatim and re-emitted unchanged on save. Write `connect` before the ends (`connection connect a.p to b.q;`), or give the declaration a plain name.',
  },
  {
    code: 'mapper/pre-name-multiplicity',
    source: 'mapper',
    severity: 'error',
    when: 'A usage writes its multiplicity between the kind keyword and its name (`part [1] x`). SysML v2 §8.2.2.6.2 UsageDeclaration puts the name first and the multiplicity after it (`part x [1]`); the parser accepts the other order but no reader takes the count, so it would be dropped silently.',
    hint: 'The multiplicity {found} stands before the name and is not read. Write it after the name (`part x {found}`); the load stays degraded and the checks abstain until you do.',
  },
  {
    code: 'mapper/carrier-about-unread',
    source: 'mapper',
    severity: 'error',
    when: 'A carrier a reader takes from the element it is written in (PropertyPattern, Evidence, FaultHypothesis, VerificationMethod or RequirementMetadata, qualified or not, or an `about` annotation whose `kind` names a verification method) is written with `about` (`@T about X`, `metadata T about X` or the named `metadata N : T about X` and `@N : T about X`, each with or without a visibility word). No reader looks at `about`, so the property would be dropped or read on the wrong element, and a case with a method declared beside it would be judged as declaring none.',
    hint: 'The carrier {found} is read on the element it is written in, and `about` is not read. Write it as `@Type { … }` inside the element it is about; the load stays degraded and the checks abstain until you do.',
  },

  {
    code: 'mapper/accept-delay-unread',
    source: 'mapper',
    severity: 'error',
    when: 'A transition accepter is written with an expression after a payload name other than the relative time trigger `accept after <expression>` (SysML v2 §7.17.8, applied to a transition by §7.18.3), or with a type or a `via` beside `after`: `accept TurnOn 5[min]`, `accept after via p 5[s]`. The payload/duration form selects neither an event nor the relative time trigger, so the expression would be dropped; the transition is refused whole.',
    hint: 'Write the accepter as an event (`accept <Payload>`, `accept <Payload> via <port>`) or, if a dwell is what you mean, as `accept after <duration>` — a different trigger kind; the load stays degraded and the checks abstain until you do.',
  },

  {
    code: 'mapper/accept-trigger-kind-unread',
    source: 'mapper',
    severity: 'error',
    when: `An accept action waits for a time or for a change, \`accept at <instant>;\` or \`accept when <condition>;\` in the body of an action: ${TRIGGER_KIND_REASON}. The accept is not mapped. On a transition both are read (\`transition first a accept when n > 5 then b;\`, §7.18.3).`,
    hint: 'The accepter {found} is not read in an action. Write the wait as a state, and the time or the condition as the trigger of the transition out of it. The load stays degraded and the checks abstain until you do.',
  },

  {
    code: 'mapper/negated-assert-unread',
    source: 'mapper',
    severity: 'warning',
    when: 'A clause is written `assert not …`, `require not …` or `assume not …`, the negation of a clause, and it has no body that is one expression for this tool to negate: it names a constraint without a body (`assert not constraint c;`), specialises one (`assert not constraint c :> K { … }`), is a requirement (`assert not requirement r { … }`), its body holds members and no expression (`assert not constraint c { attribute y = 2.0; }`), or its body holds a member other than a comment, a `doc` or an attribute with a `=` value or none (a nested constraint, requirement, part or calc, a `default` or `:=` value: `assert not constraint c { attribute y default = 2.0; load > y }`). A negated clause with a body that is one expression (`assert not constraint c { load > 10.0 }`), beside comment, `doc` or such attribute members (`assert not constraint c { attribute y = 2.0; load > y }`), is read as the plain clause over `not (load > 10.0)` (`not (load > y)`, the members as written) and files no finding. No check, engine or solver reads the negation of a clause of the shapes above: read as the plain clause it would say the opposite (the constraint checked as a fact, its body asserted as an axiom), and dropped from a proof it restricts it would let a refutation stand that the negation rules out. A negated satisfaction, `assert not satisfy R by s0;`, is refused whole the same way: read apart, its `satisfy` would be judged as a plain satisfaction of R by s0, so no satisfaction is mapped from it and no surface judges R for s0.',
    hint: 'The negated clause {found} is not read: nothing checks it or asserts it, so the checks give no verdict over the model until it is gone; it is kept as written and re-emitted unchanged on save. State the negation in the body instead, `assert constraint c { not (…) }`, which this tool reads; for a negated `satisfy R by s`, state what must fail as `assert not constraint { … }` over the values of s.',
  },

  {
    code: 'mapper/state-form-unread',
    source: 'mapper',
    severity: 'error',
    when: 'A state body holds a SysML v2 §7.18 form that parses but that neither the walk nor the interpreter runs, so it is refused rather than read as a different statement: a target-transition shorthand with no state before it to leave, no `then X;`, or a part not read (`accept TurnOn then on;` first in the body, `accept E : T then on;`; with a state before it, `state off; accept TurnOn via commPort then on;` and `state off; if c then on;` are read as transitions out of that state, OnOff5/6), an action other than an assignment or a `send new T()` written in place of an entry, do or exit body (`do send X to Y;`; `entry assign x := 1;` and `entry send new T() via p;` are read, as the long form `entry action { … }`), a change trigger with a guard beside it or through a port (`accept when c if g`, `accept when c via p`), or a guarded `if c then X;` outside an entry succession. (`exhibit A::B :> C;` is read, as a nameless exhibit state usage whose exhibited state A::B is its reference subsetting, with the written `:> C`; `state off; accept E [g] then on;` is read with the guard g, as the long form `transition t first off accept E [g] then on;` reads it; a bracket that is a number, `*` or a range stays a multiplicity and is refused.) A send (`do send new T() via p` as a transition’s effect, or in an entry, do or exit action) is read and kept, and the interface checks follow it; the walk of a single machine does not model its event, and TODO.md records it. The statement (with the `then X;` that completes a shorthand) is not mapped; nothing is guessed from it. (`entry; if c then off;` is read, as a guarded succession from the entry action, and the machine is refused by the walk and the interpreter over the guard.)',
    hint: 'The statement is not read. Write a target transition after the state it leaves (`state off; accept TurnOn then on;`) or in the long form, `transition first off accept TurnOn then on;`, an action in an entry/do/exit body (`entry assign x := 1;` or `entry action a { assign x := 1; }`); the load stays degraded and the checks abstain until you do.',
  },

  {
    code: 'mapper/state-ref-unresolved',
    source: 'mapper',
    severity: 'warning',
    when: 'A state behaviour is written `entry X;`, `do X;` or `exit X;` with no `action` keyword, no typing and no body, and no action named X is visible from the state. SysML v2 §7.18.2 reads that form as a reference to an existing action; with none to refer to, it is read as declaring a new action named X (the reading used before references were read), and this says so.',
    hint: 'Declare the action the state refers to, or write `entry action X;` to declare it here and silence this.',
  },

  {
    code: 'parse/dangling-then',
    source: 'mapper',
    severity: 'error',
    when: 'A bare `then X;` appears in an action with no action or `first x;` written above it (SysML v2 §7.17.4), or elsewhere with no preceding succession in the same scope to chain from, and not straight after an entry action (`entry; then off;` is the succession from the entry action to the initial state, SysML v2 §7.18.2, and is not reported).',
    hint: 'A bare `then X;` leads from the action written before it. Write both ends: `first A then B;`.',
  },

  {
    code: 'parse/parallel-not-on-state',
    source: 'mapper',
    severity: 'error',
    when: 'The bare word `parallel` stands before a `{ … }` body on a statement that is not a state: `exhibit action ea parallel { … }`, `exhibit use case u parallel { … }`, `perform action p parallel { … }`, `include use case u parallel { … }`, `action a parallel { … }`, `part p parallel { … }`. SysML v2 §7.18.2 gives `parallel` only to state definitions and state usages (`isParallel ?= \'parallel\'` in the state body), so there it is no keyword; read as a name it would be a separate keyword-less usage `parallel` that swallows the body. An identifier named `parallel` after a keyword (`attribute parallel : Real;`, `part parallel;`, `state parallel;`, `exhibit state parallel { … }`) is not reported.',
    hint: 'Remove {found} here: it is valid only on `state` / `state def` / `exhibit state`. To name an element parallel, give it a keyword (`part parallel { … }`) or quote the name (`\'parallel\'`).',
  },

  {
    code: 'parse/conflicting-direction',
    source: 'mapper',
    severity: 'warning',
    when: 'One feature declares two different directions, e.g. `in port out x`.',
    hint: 'A feature has one direction. Remove {found} or the other one; the first direction written was kept.',
  },

  /* ── mapper: unresolved references (non-fatal; the textual name is kept) ── */
  {
    code: 'ref/unresolved-type',
    source: 'mapper',
    severity: 'warning',
    when: 'A type reference after `:` names nothing in scope or in the standard library.',
    hint: 'Define the referenced type, import the package that declares it, or correct the spelling.',
  },
  {
    code: 'ref/unresolved-connection-end',
    source: 'mapper',
    severity: 'warning',
    when: 'A connect/connection endpoint names a feature that does not resolve.',
    hint: 'Check the endpoint path: each dotted segment must name a feature of the preceding one, visible from the connection owner.',
  },
  {
    code: 'ref/unresolved-transition-end',
    source: 'mapper',
    severity: 'warning',
    when: 'A transition source or target names no state in scope.',
    hint: 'Declare the state before referencing it, or correct the name.',
  },
  {
    code: 'ref/unresolved-specialization',
    source: 'mapper',
    severity: 'warning',
    when: 'A specialization/subsetting/redefinition target does not resolve.',
    hint: 'Check the specialized name is declared and visible from here.',
  },
  {
    code: 'ref/unresolved-reference',
    source: 'mapper',
    severity: 'warning',
    when: 'A reference in a relationship statement (bind, disjoint, reference…) does not resolve.',
    hint: 'Check the referenced name is declared and visible from here.',
  },
  {
    code: 'ref/unresolved-dependency-end',
    source: 'mapper',
    severity: 'warning',
    when: 'A dependency client or supplier does not resolve.',
    hint: 'Declare the client/supplier element, or correct the name.',
  },
  {
    code: 'ref/unresolved-allocation-end',
    source: 'mapper',
    severity: 'warning',
    when: 'An allocation source or target does not resolve.',
    hint: 'Declare the allocated element, or correct the name.',
  },
  {
    code: 'ref/unresolved-requirement',
    source: 'mapper',
    severity: 'warning',
    when: 'A satisfy/verify statement names a requirement or satisfier that does not resolve.',
    hint: 'Declare the requirement and the satisfying element before the satisfy statement, or correct the names.',
  },
  {
    code: 'ref/unresolved-flow-end',
    source: 'mapper',
    severity: 'warning',
    when: 'A flow source or target does not resolve.',
    hint: 'Check the flow endpoint names a visible feature.',
  },
  {
    code: 'ref/unresolved-alias-target',
    source: 'mapper',
    severity: 'warning',
    when: 'An alias names a target that does not resolve.',
    hint: 'Declare the alias target, or correct the name.',
  },
  {
    code: 'ref/unresolved-import',
    source: 'mapper',
    severity: 'warning',
    when: 'An import names a package that is not loaded.',
    hint: 'Check the imported package name; only the bundled standard library and packages declared in this file are visible.',
  },
  {
    code: 'mapper/import-visibility',
    source: 'mapper',
    severity: 'warning',
    when: 'A reference names an element that is in scope only through an import which is not `public` (a bare `import` is private, and `protected` is private for import purposes), so the namespace the reference is written in never received it: an import that is not public withholds its members from importers instead of re-exporting them (KerML §8.3.2.4.2 `Import::visibility`, SysML v2 §7.5.3). The reference is left unbound.',
    hint: 'Import the package that declares {found} directly, write the full path from the package that declares it, or make the intermediate import a `public import`. A bare `import` is private.',
  },

  /* ── import / file recognition ── */
  {
    code: 'import/not-text',
    source: 'import',
    severity: 'error',
    when: 'Content offered as SysML text is actually JSON (it starts with `{`).',
    hint: 'This looks like JSON, not SysML textual notation. Import it as model JSON, or supply a .sysml source file.',
  },
  {
    code: 'import/malformed-json',
    source: 'import',
    severity: 'error',
    when: 'A file offered as model JSON does not parse as JSON.',
    hint: 'Fix the JSON syntax, or supply the model as .sysml text instead.',
  },
  {
    code: 'import/wrong-extension',
    source: 'import',
    severity: 'warning',
    when: 'The source was given a file name whose extension is neither .sysml, .kerml nor .txt; the content was parsed as SysML text anyway. Text read from a pipe or a buffer carries a display name instead and is exempt.',
    hint: 'Rename the file to .sysml so every tool recognises it.',
  },
  {
    code: 'import/bom-stripped',
    source: 'import',
    severity: 'info',
    when: 'A UTF-8 byte-order mark was removed before parsing.',
    hint: 'Write .sysml files as UTF-8 without a BOM.',
  },
  {
    code: 'import/crlf-normalized',
    source: 'import',
    severity: 'info',
    when: 'Windows line endings were normalised to LF before parsing; reported positions are in the normalised text.',
    hint: 'No action needed. Use LF line endings to keep reported positions identical to your file.',
  },
  {
    code: 'import/internal-error',
    source: 'import',
    severity: 'error',
    when: 'The checker itself failed. Reported as an error rather than a clean result so a failure is never mistaken for a valid model.',
    hint: 'This is a tool defect, not a model error. Please report it with the input that triggered it.',
  },

  /* ── validation rules (docs: src/validation/rules.ts) ── */
  {
    code: 'validation/unresolved-import',
    source: 'validation',
    severity: 'warning',
    when: 'An import names something that is not loaded — a namespace for `import P::*;`, a member for `import P::x;` — so it brings nothing into scope.',
    hint: 'Check the imported name. Only the bundled standard library and packages declared in this file are visible (and only a public member can be imported).',
  },
  {
    code: 'validation/split-declaration',
    source: 'validation',
    severity: 'warning',
    when: 'A declaration parsed to nothing but a keyword — no name, type, value, body or specialization — which happens when a misplaced word splits one declaration into two.',
    hint: 'Check the declaration for a stray or repeated keyword. A port is written `in port name : Type;` (direction first, then the keyword).',
  },
  {
    code: 'validation/unknown-unit',
    source: 'validation',
    severity: 'warning',
    when: 'A value, a constraint body, a transition guard or an expression value carries a `[unit]` the engine does not know, so no dimensional check or unit conversion can be applied to it; a constraint using it answers unknown.',
    hint: 'Use a registered unit symbol (SI units and their prefixes, the information units bit, B and o — these three also take the binary prefixes Ki..Yi — plus Sh, Hart, nat, Bd, Wh, Ah, min, h, °C, ft, lb, …), qualified or not (`[kg]`, `[SI::kg]`). The information units take the MAGNIFYING prefixes only (`[kB]`, `[Mbit]`), so `[dB]` is not one of them: the decibel is a logarithmic ratio, not a unit this engine can convert. Compound units are written as an expression — `[m/s]`, `[kg*m/s^2]`, `[Mbit/s]`, `[J/(kg*K)]`, `[1/s]` for a reciprocal — each atom taking its own qualifier (`[m/SI::s]`), or with the library spellings `⋅` and superscripts, which must be quoted because the grammar reads only ASCII names: `[\'W⋅h\']`, `[\'m²\']`. A library name resolves quoted and qualified (`[SI::\'watt hour\']`, `[SI::\'metre per second\']`); the worded forms per/squared/cubed are understood, longer ones are not — write the symbol. A symbol that is also a keyword is quoted (`[\'in\']` for the inch, in a value position, as Save writes it; a bare `[in]` inside a bracket is read as the inch too). A value with an unknown unit is treated as a bare number in arithmetic, which is usually wrong; a constraint that reads one cannot be judged.',
  },
  {
    code: 'validation/derived-dimension-mismatch',
    source: 'validation',
    severity: 'warning',
    when: 'An expression-valued feature derives to a physical dimension that disagrees with its declared type — a `Real` computed from dimensioned quantities (usually a hand-rolled conversion such as `… / power * 60.0`), or an ISQ kind whose derivation has another dimension. The feature is excluded from unit-aware constraint evaluation, so a constraint reading it answers unknown.',
    hint: 'Two repairs. (1) Type the feature by the ISQ kind its derivation has and drop the hand conversion — `enduranceMin : Real = capacity / power * 60.0` becomes `endurance : ISQ::DurationValue = capacity / power`, and the comparison converts: `endurance >= 45.0 [min]`. (2) When the value really is a pure ratio, give the inlined constant its unit so the dimensions cancel: `mtow / 25.0` becomes `mtow / 25.0 [kg]`.',
  },
  {
    code: 'validation/connection-compatibility',
    source: 'validation',
    severity: 'warning',
    when: 'A connection joins two `out` (or two `in`) ports; or ports with directed features that do not conform (SysML v2 §7.12.1: each directed feature needs a feature of a conforming definition with the conjugate direction on the other port); or, where neither port has a directed feature, two ports whose port definitions share no ancestor. The comparison also covers undirected features of every usage kind a port may own (attributes, items, parts, references, occurrences, connections, flows, actions, calculations, states, constraints, requirements, cases, views; not metadata or behaviour steps) (a same-named feature of a conforming definition must exist on the other port) and nested ports (the same-named nested port must exist, compared recursively with the conjugation of each port along the path composed; a nested port with nothing in it is not required). A connection or interface of three or more ends is judged pair by pair (each pair of ends that both resolve to ports, once); a same-direction pair (out/out, in/in) is not a finding there, since fan-out and fan-in are legal, and a pair with an unresolved end is not judged. A port passed on to a part inside the thing it belongs to (`port p : In; part a : A; connect p to a.p;`) keeps its directions, so there the two are compared the same way round: only a feature that turns about, or that the other port lacks, is a finding.',
    hint: 'Wire an `out` port to an `in` port (or use `inout`), and give both ends the same port definition — or a conjugated one (`~PortDef`) on the receiving side.',
  },
  {
    code: 'validation/interface-end-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'A connection or interface typed by a definition relates a feature that does not conform to the end it redefines: another definition, or a port conjugated differently from the end (KerML §7.4.6, SysML v2 §7.12.3). Ends pair by the end name written in the connection, else by position.',
    hint: 'Connect the ports the interface definition names, the right way round: `interface i : I connect a.p to b.q;` with `a.p : P` for `end x : P` and `b.q : ~P` for `end y : ~P` — or name the ends, `connect x ::> a.p to y ::> b.q`.',
  },
  {
    code: 'validation/flow-end-compatibility',
    source: 'validation',
    severity: 'warning',
    when: 'A flow carries a payload that does not conform to the feature it flows from or to, or takes its payload from an `in` feature of a port or delivers it to an `out` one (directions read through conjugation; SysML v2 §7.12.1, §7.16).',
    hint: 'Flow between features of the payload\'s definition, from an `out` feature to an `in` feature: `flow of Msg from a.p.msg to b.q.msg;` with `out item msg : Msg` in `P` and `b.q : ~P`.',
  },
  {
    code: 'validation/exchange-allocation',
    source: 'validation',
    severity: 'warning',
    when: 'A flow is allocated to a connection or interface whose ends are not on the components its functions are allocated to, whose ports do not carry its item out of the sender and into the receiver, or it is allocated to more than one connection that do not form a simple path between the components of its two functions (a gap, a branch, a cycle, or ends that are not those components; Arcadia §20.5, §19.12); or a connection is allocated to a connection between nodes its components are not deployed on (Arcadia §19.10–19.11, §20.4, §21.9; the allocation itself is legal SysML v2, §7.15). An info where the item is in a port that stands in a conjugated one: the standard can be read as turning its direction or not (SysML v2 §7.12.1, §7.12.3).',
    hint: 'Allocate each flow to the one link between the components its two functions are allocated to, in the same direction: `allocate command to ground; allocate execute to drone; connection cmdLink connect ground.cmdOut to drone.cmdIn; allocate cmdFlow to cmdLink;` with the flow\'s item an `out` feature of `cmdOut`\'s port def and `in` under `~`. A flow between components that no single connection joins may be allocated to each connection of a path (`allocate f to ab; allocate f to bc;`), end to end. Allocate a link to a physical connection only between the nodes its components are allocated to.',
  },
  {
    code: 'validation/exchange-unallocated',
    source: 'validation',
    severity: 'warning',
    when: 'In a scope that already allocates flows to connections, a flow between functions hosted on two different components is allocated to no connection (Arcadia §20.4: a functional exchange between functions on two components is implemented by one and only one exchange between them).',
    hint: 'Allocate the flow to the connection between the two components: `allocate cmdFlow to cmdLink;`, or add the connection `connection cmdLink connect ground.cmdOut to drone.cmdIn;` first.',
  },
  {
    code: 'validation/function-port-allocation',
    source: 'validation',
    severity: 'warning',
    when: 'A function parameter is allocated to a port that is not on a component hosting the function, or whose directed features do not carry the parameter\'s item in its direction (Arcadia §20.3, §21.9; SysML v2 §7.12.1). An info where that direction is not decided, as for `exchange-allocation`.',
    hint: 'Allocate the parameter to a port of the component that performs the function, carrying the same item the same way: `allocate execute.cmd to drone.cmdIn;` with `in item cmd : Cmd` on the port definition.',
  },
  {
    code: 'validation/port-typing',
    source: 'validation',
    severity: 'warning',
    when: 'A port usage is typed by a definition that is not a port definition (SysML v2 §7.12.2: a port usage is defined only by port definitions).',
    hint: 'Declare a port definition whose directed features carry the item, and type the port by it: `port def TaskingPort { in item tasking : TaskingOrder; }` then `port taskingIn : TaskingPort;` (and `~TaskingPort` on the sending side).',
  },
  {
    code: 'validation/definition-usage-prefix',
    source: 'validation',
    severity: 'warning',
    when: 'A definition is written with a direction, a usage-only modifier (`ref`, `derived`, `readonly`, `end`, `ordered`, …) or a multiplicity (`ref part def X;`, `part def X [2];`). SysML v2 §8.2.2.6.1 admits only `abstract` or `variation` before a definition and no multiplicity after its name; the parser accepts the rest and no reader takes it.',
    hint: 'Drop the word or multiplicity from the definition and put it on the usages (`ref part x : X [2];`).',
  },
  {
    code: 'validation/enumeration-members',
    source: 'validation',
    severity: 'warning',
    when: 'An enumeration definition owns a feature that is not an enumerated value (`attribute a : Real;`), an enumerated value written with a direction or property keyword (`derived q;`, `in s;`), or one typed by another definition (`enum x : C;`). SysML v2 §7.8.2: every owned member is an enumeration usage, with no keywords and no definition but its enumeration definition.',
    hint: 'Write each value as `enum v;` (or `v;`) with no keyword and no type; move other features to an attribute definition the enumeration specialises.',
  },
  {
    code: 'validation/specialization-target-kind',
    source: 'validation',
    severity: 'warning',
    when: 'A definition specialises a usage (`part def D :> w1;`) or a usage subsets a definition (`part w :> W;`). SysML v2 §7.6.2: a definition specialises definitions; §7.6.3: a usage subsets usages.',
    hint: 'Type the usage by the definition (`part w : W;`), or name the definition the specialisation means.',
  },
  {
    code: 'validation/inherited-name-conflict',
    source: 'validation',
    severity: 'warning',
    when: 'A definition or usage inherits two features of one name from unrelated generals, or owns a feature named as an inherited one it does not redefine. SysML v2 §7.6.2: "All inherited features must have names that are distinct from each other and any owned features of the specializing definition" (usages alike, §7.6.3). A behaviour\'s or constraint\'s parameter redefines the inherited one of its position and is not read as new.',
    hint: 'Redefine the inherited features (`attribute :>> A::x, B::x;`, `attribute :>> x;`), or rename one.',
  },
  {
    code: 'validation/assignment-to-constant',
    source: 'validation',
    severity: 'warning',
    when: 'An assignment (`assign x := 1;`, `entry assign x := 5;`, a transition\'s `do assign x := 2`) targets a feature declared `constant` or `readonly`. SysML v2 §8.3.17.5 validateAssignmentActionUsage: the target must be able to vary over time, and a constant feature has the same value on every snapshot.',
    hint: 'Drop `constant`/`readonly` from the feature if it is meant to change, or stop assigning it.',
  },
  {
    code: 'validation/modifier-not-read',
    source: 'validation',
    severity: 'info',
    when: 'A usage is written with a modifier the tool keeps and saves but no check or analysis reads: `portion`, `derived`, `var`, `event`, `member`, or `all` (sufficient, also on a definition). Or a usage has a definition written `abstract`, and a check reads one of its values at the default given there, which a special may replace. Said so that no verdict is read as having taken it into account.',
    hint: 'Nothing to fix if the keyword is meant; the checks judge the model as if it were absent.',
  },
  {
    code: 'validation/setting-not-read',
    source: 'validation',
    severity: 'info',
    when: 'A setting the tool keeps and saves but no check or analysis reads: the `to` target of a `send` or `perform` action or a `send … to` usage, an import filter (`import P::*[@M];`, names resolved as if unfiltered), a `first` prefix, or a `then` prefix with no action member before it to follow. Said so that no verdict is read as having taken it into account.',
    hint: 'Nothing to fix if the setting is meant; the checks judge the model as if it were absent.',
  },
  {
    code: 'validation/constraint-value-not-read',
    source: 'validation',
    severity: 'info',
    when: 'A constraint has its condition written as a value: `constraint c = m < 4;`. The text is kept and saved. A check, a proof and a report read the expression in the body of a constraint, so this one is judged by none.',
    hint: 'Write the condition in the body: `constraint c { m < 4 }`.',
  },
  {
    code: 'validation/name-looks-alike',
    source: 'validation',
    severity: 'warning',
    when: 'A name can be taken for another: it holds characters that show nothing or turn the direction of the text (U+202E and its like, zero-width spaces; the joiners of scripts that write them are left alone), or a word of it mixes Latin letters with Cyrillic or Greek ones of the same shape, or two names of the model look the same and are not. Legal: a quoted name may hold any letter. The Greek letters of formulas (Δ, μ, Ω, ρ, ν, …) are not taken for Latin ones.',
    hint: 'Type the name again with letters of one script, and in every place that uses it. The message gives the code of each character.',
  },
  {
    code: 'validation/library-name-not-imported',
    source: 'validation',
    severity: 'info',
    when: 'A bare library name (`attribute m : Real;`, `item x :> Item;`) is used where nothing the scope declares, inherits or imports has it, and the bundled library index answered it. KerML §8.2.3.5.4 gives the name no meaning there, so another tool may refuse the file. One finding per root, listing each name and the element taken.',
    hint: 'Import the library package (`private import ScalarValues::*;`), or write the qualified name (`ScalarValues::Real`).',
  },
  {
    code: 'validation/value-type-not-found',
    source: 'validation',
    severity: 'info',
    when: 'An attribute is typed by a name nothing loaded has (`attribute r : Gone;`). The type may live in a package the tool was not given, so the name is kept as text and the file loads, but no check reads the attribute\'s type. A part, port or item typed so is an error instead.',
    hint: 'Correct the name, import or declare the type, or load the package that has it.',
  },
  {
    code: 'validation/trigger-not-declared',
    source: 'validation',
    severity: 'info',
    when: 'An accept written with a single name (`accept Go then b;`), or a send (`send new Go();`), names nothing loaded. SysML v2 §7.17.8 reads the name as the type of what is accepted; the walks take it as an event of that name.',
    hint: 'Declare what is accepted (`item def Go;`), or correct the name.',
  },
  {
    code: 'validation/value-name-unresolved',
    source: 'validation',
    severity: 'warning',
    when: 'A feature value reads a name nothing in scope or in the library has (`attribute e : Real = nosuch + 1;`), so the value is not determined. Every form of expression is read, its function calls and lists included; a unit in brackets is left to the unit checks. Nothing is said where a supertype or an import is unresolved.',
    hint: 'Correct the name, or declare or import the feature the value reads.',
  },
  {
    code: 'validation/feature-not-accessible',
    source: 'validation',
    severity: 'info',
    when: 'A connector end or a subsetting names a feature of a definition where nothing is one (`connect V::a to b;`, `part c :> V::a;`). It is read as one feature every V shares; SysML names it through a usage (`v.a`) (KerML validateConnectorTypeFeaturing, validateSubsettingFeaturingTypes).',
    hint: 'Name the feature through the usage that has it: `connect v.a to b;`.',
  },
  {
    code: 'validation/send-payload-is-type',
    source: 'validation',
    severity: 'info',
    when: 'A send names a definition (`send Go via p;`). SysML v2 §7.17.7 takes an expression that gives the value sent; it is read as sending some Go.',
    hint: 'Send a value: `send new Go() via p;`, or a feature typed by the definition.',
  },
  {
    code: 'validation/import-visibility',
    source: 'validation',
    severity: 'info',
    when: 'An import is written with no `private`, `protected` or `public`. SysML v2 §7.5.3 and the grammar require the word; the import is read as `private`, the default of the abstract syntax.',
    hint: 'Write `private import P::*;`, or `public import P::*;` to re-export what it imports.',
  },
  {
    code: 'validation/nonunique-over-unique',
    source: 'validation',
    severity: 'warning',
    when: 'A feature written `nonunique` subsets or redefines a feature that is unique, the default (KerML validateSubsettingUniquenessConformance): its values are among the other\'s, which admit no repetition.',
    hint: 'Drop `nonunique`, or declare the feature it subsets or redefines `nonunique` too.',
  },
  {
    code: 'validation/message-non-occurrence',
    source: 'validation',
    severity: 'warning',
    when: 'A message goes from or to an attribute or enumeration usage (`message of V from a.x to b.y`, `x` an attribute). A message\'s ends are events, and an event occurrence usage references an occurrence (SysML v2 §7.16.3, validateEventOccurrenceUsageReference).',
    hint: 'Send the message from and to occurrences (parts, items, ports, actions or their events), and carry the value as the payload: `message of V from a to b;`.',
  },
  {
    code: 'validation/connection-definition-ends',
    source: 'validation',
    severity: 'warning',
    when: 'A non-abstract connection or interface definition has fewer than two end features, counting the ends it inherits (SysML v2 §7.13.2: "Unless it is abstract, a connection definition or usage must have at least two end features"); or a connection or interface usage connects more than two ends but is defined by a binary definition (KerML validateConnectorBinarySpecialization, SysML v2 §8.4.9).',
    hint: 'Declare two ends (`connection def Link { end a : A; end b : B; }`), or write the definition `abstract`; for three or more ends, give the usage a definition with that many ends.',
  },
  {
    code: 'validation/flow-definition-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'A flow definition has more than two end features, or a non-abstract one does not have exactly two (SysML v2 §7.16.2, validateFlowDefinitionFlowEnds, counting inherited ends); or a flow usage typed by a binary flow definition relates, at its source or target, an occurrence that does not specialise the definition end of that position; or the payload the definition constrains (`ref item :>> payload : T;`) and what the usage carries (its `of T`, the features it flows from and to) are on disjoint lines.',
    hint: 'Give the flow definition exactly two ends (or make it `abstract`), connect occurrences of the end types in order (`flow f : FuelFlow from tank.fuelOut to engine.fuelIn;` for `end tank : FuelTank; end eng : Engine;`), and carry the payload the definition names.',
  },
  {
    code: 'validation/flow-definition-unread',
    source: 'validation',
    severity: 'info',
    when: 'A flow usage typed by a binary flow definition relates a feature that is not reached through a feature of the flow\'s own scope (an inherited or out-of-scope chain), so its conformance to the definition end is not judged — said, not passed (SysML v2 §7.16.2).',
    hint: 'Write the flow end through a feature of the flow\'s owner (`from t.out to p.in` with `t` and `p` declared beside the flow), or accept that the end conformance is not checked.',
  },
  {
    code: 'validation/connector-typing-kind',
    source: 'validation',
    severity: 'warning',
    when: 'A connection usage is typed by a definition that is not a connection definition, an interface usage by one that is not an interface definition, or a flow usage by one that is not a flow definition (SysML v2 §7.13.2, §7.14.2, §7.16.2: "must only be defined by ...").',
    hint: 'Type the usage by a definition of its own kind: `interface def Link { end a : PortA; end b : ~PortA; }` then `interface i : Link connect ...;` (`connection def` for a connection, `flow def` for a flow).',
  },
  {
    code: 'validation/interface-end-not-port',
    source: 'validation',
    severity: 'warning',
    when: 'An end of an interface definition is typed by something that is not a port definition, or an interface usage joins a feature that is not a port (SysML v2 §7.14.2: all the end features of an interface definition or usage must be port usages).',
    hint: 'Give the interface ports to join: type the end by a port definition (`end a : DataPort;`) and connect port usages (`interface i : I connect a.p to b.q;`), or use a `connection` between parts.',
  },
  {
    code: 'validation/succession-non-occurrence',
    source: 'validation',
    severity: 'warning',
    when: 'A succession (`first x then y`) relates an attribute, which is not an occurrence (SysML v2 §7.13.5: a succession relates occurrences in time).',
    hint: 'Order occurrences: name the actions, states or parts the steps are (`first start then step1;`), not an attribute.',
  },
  {
    code: 'validation/usage-typing-kind',
    source: 'validation',
    severity: 'warning',
    when: 'An attribute, item, part, action, state, exhibit state, calculation, constraint, requirement, case or view usage is defined by a definition of a kind it may not be defined by (SysML v2 Part 1 §7.9.2, §7.10.2, §7.11.1, §7.17.2, §7.18, §7.19–§7.23).',
    hint: 'Type the usage by a definition of its own kind (a part by a part or item definition, an attribute by an attribute definition or data type, an action by an action definition, a state by a state definition, a calculation by a calculation definition, a constraint by a constraint definition, a requirement by a requirement definition, a case by a case definition, a view by a view definition), or change the usage keyword to match the definition.',
  },
  {
    code: 'validation/unique-value-repeated',
    source: 'validation',
    severity: 'warning',
    when: 'A literal value list repeats a value on a feature that is not `nonunique` (SysML v2 Part 1 §7.6.3: no two values of a unique feature may be the same).',
    hint: 'Remove the repeated value, or declare the feature `nonunique` if the repeat is intended.',
  },
  {
    code: 'validation/duplicate-name',
    source: 'validation',
    severity: 'error',
    when: 'Two sibling elements in the same namespace declare the same name.',
    hint: 'Rename one of them, or move it to a different owner. Sibling names must be unique.',
  },
  {
    code: 'validation/blank-name',
    source: 'validation',
    severity: 'error',
    when: 'A named element has an empty or whitespace-only name.',
    hint: 'Give the element a name, or remove the empty quotes to leave it anonymous.',
  },
  {
    code: 'validation/unwritable-note-body',
    source: 'validation',
    severity: 'error',
    when: 'A doc/comment/rep body, or a requirement statement, contains the two characters that end a note — which the notation gives no way to escape.',
    hint: 'Remove them from the text. Written into a note they would close it early, and everything after them would be read back as declarations instead of prose.',
  },
  {
    code: 'validation/dangling-endpoint',
    source: 'validation',
    severity: 'error',
    when: 'A relationship points at an element id that is not in the model.',
    hint: 'A referenced element is missing; declare it, or remove the relationship.',
  },
  {
    code: 'validation/unresolved-type-ref',
    source: 'validation',
    severity: 'error',
    when: 'A type reference does not resolve to any declared or library type.',
    hint: 'Declare the type, import the package that provides it, or correct the spelling.',
  },
  {
    code: 'validation/port-direction',
    source: 'validation',
    severity: 'error',
    when: 'A port has a direction that is not in/out/inout (an error), is typed by a port definition and by its conjugate, so its features go both ways (a warning, SysML v2 §7.12.3), or declares no direction on itself or any feature, nested ports and conjugation included (an info: legal per SysML v2 §7.12.1, but a connection over it has no direction to compare).',
    hint: 'Declare the direction on the port or on its features, e.g. `port def FuelPort { out item fuel : Fuel; }`, when its connections should be checked for direction.',
  },
  {
    code: 'validation/malformed-multiplicity',
    source: 'validation',
    severity: 'error',
    when: 'A multiplicity is not `n`, `n..m`, `n..*` or `*`.',
    hint: 'Write the multiplicity as `[1]`, `[0..1]`, `[1..*]` or `[*]`.',
  },
  {
    code: 'validation/connector-endpoints',
    source: 'validation',
    severity: 'error',
    when: 'A connection or connector has fewer than two endpoints.',
    hint: 'Give the connection both ends, e.g. `connect a.p to b.q;`.',
  },
  {
    code: 'validation/transition-in-parallel-state',
    source: 'validation',
    severity: 'error',
    when: 'A transition joins two concurrent substates of a parallel state — a state definition or usage marked `parallel` (SysML v2 §7.18.2). The regions of a parallel state are performed concurrently, and §7.18.2 allows no transition between the concurrent states nested in one.',
    hint: 'Keep each transition inside one region (a substate of the parallel state and its own substates), or write the states as exclusive substates by removing `parallel` from the state definition or usage.',
  },
  {
    code: 'validation/variation-variant-outside',
    source: 'validation',
    severity: 'error',
    when: 'A usage declared `variant` is not inside a variation (SysML v2 §7.6.7: "Variant usages may only be declared within a variation").',
    hint: 'Move the variant into a `variation` definition or usage, or drop the `variant` keyword to make it an ordinary usage.',
  },
  {
    code: 'validation/variation-member-not-variant',
    source: 'validation',
    severity: 'error',
    when: 'A usage or definition owned by a variation is not a variant (SysML v2 §8.4.2.3: all the ownedMembers of a variation must be variant usages). Comments, documentation, imports and metadata are not counted.',
    hint: 'Write the member as a variant (`variant part x;`), or move it out of the variation.',
  },
  {
    code: 'validation/variation-specializes-variation',
    source: 'validation',
    severity: 'error',
    when: 'A variation definition or usage specializes (`:>`) another variation (SysML v2 §8.4.2.3: "it is not valid for a variation to specialize another variation"). Typing a variation usage by a variation definition is allowed.',
    hint: 'Specialize a non-variation definition instead, or list all the variants in a single variation.',
  },
  {
    code: 'validation/variation-variant-kind',
    source: 'validation',
    severity: 'error',
    when: 'A variant usage has a kind (part, action, ...) inconsistent with its owning variation (SysML v2 §7.6.7). A variant naming a separately declared usage carries no kind and is not checked.',
    hint: 'Use the same kind keyword as the variation, e.g. `variant part` inside a `variation part def`.',
  },
  {
    code: 'validation/variation-abstract-keyword',
    source: 'validation',
    severity: 'warning',
    when: 'A definition or usage is written with both `abstract` and `variation` (SysML v2 §7.6.7: a variation is always abstract, so the keyword is not used on it).',
    hint: 'Drop `abstract`; `variation` already makes it abstract.',
  },
  {
    code: 'validation/variation-enum-keyword',
    source: 'validation',
    severity: 'warning',
    when: 'An enumeration definition is written with `abstract` or `variation`, or an enumerated value with `variant` (SysML v2 §7.8.2: an enumeration definition is always a variation and its values are its variants); or an enumeration usage is written `variation` (SysML v2 §7.6.1: variation applies to any kind of definition or usage except enumeration).',
    hint: 'Remove the keyword; write `enum def Color { enum red; enum green; }`.',
  },
  {
    code: 'validation/variation-variant-not-specializing',
    source: 'validation',
    severity: 'warning',
    when: "A variant's declared type does not specialize anything its variation is declared against (SysML v2 §8.4.2.3: a variant specializes its variation). Skipped when a type is unresolved or a variant names a separate usage.",
    hint: "Type the variant by the variation's type or one of its specializations.",
  },
  {
    code: 'validation/variation-usage-typed-by-variation',
    source: 'validation',
    severity: 'warning',
    when: 'A variation usage is typed by a variation definition (`variation part e : EngineChoices`), or subsets, reference-subsets or redefines a variation definition or a variation usage (`variation part e :> base`, `variation part :>> base`); a `variant x;` reference form is not read. SysML v2 §8.4.2.3 forbids a variation usage to specialize a variation definition; Annex A.12 writes the form but contradicts the normative text, and Sysprose follows the text.',
    hint: 'Type the usage by a non-variation definition and list the variants in the usage, or make it a plain usage typed by the variation definition.',
  },
  {
    code: 'validation/one-subject',
    source: 'validation',
    severity: 'warning',
    when: 'A requirement or a case declares more than one subject. SysML v2 allows one (§8.3.21.8).',
    hint: 'Keep one `subject`. Something else a requirement is about may be a feature of the subject, an `actor` or a `stakeholder`.',
  },
  {
    code: 'validation/satisfy-no-requirement',
    source: 'validation',
    severity: 'warning',
    when: 'A `satisfy` statement names something that is not a requirement.',
    hint: 'Name a requirement: `satisfy <requirement> by <part>;`. The requirement stands first.',
  },
  {
    code: 'validation/requirement-subject',
    source: 'validation',
    severity: 'warning',
    when: 'A requirement has no subject: none declared, none inherited from its definition, none in the requirement it is a part of (a subrequirement has the subject of the one that contains it, SysML v2 §7.21.2), and no `satisfy`/`verify` naming one (`satisfy r;` in a part names the part, §7.21.4). Legal: the standard then leaves the subject open. One finding names all of them, at the first.',
    hint: 'Add a `subject` to the requirement, or a `satisfy … by …` statement naming what satisfies it.',
  },
  {
    code: 'validation/redefinition-target-missing',
    source: 'validation',
    severity: 'error',
    when: 'A redefinition, subsetting or reference-subsetting target is missing or unresolved.',
    hint: 'Declare the redefined/subsetted feature, or correct the name after `:>>` / `:>`.',
  },
  {
    code: 'validation/containment-cycle',
    source: 'validation',
    severity: 'error',
    when: 'An element owns itself, directly or through a cycle.',
    hint: 'Break the ownership cycle: an element cannot contain one of its own ancestors.',
  },
  {
    code: 'validation/specialization-cycle',
    source: 'validation',
    severity: 'error',
    when: 'Specialization relationships form a cycle.',
    hint: 'Break the specialization cycle: a type cannot specialize itself, directly or indirectly.',
  },
  {
    code: 'validation/orphan-relationship',
    source: 'validation',
    severity: 'warning',
    when: 'A relationship element is not owned by any element.',
    hint: 'Nest the relationship inside the element it belongs to.',
  },
  {
    code: 'validation/feature-typing-non-type',
    source: 'validation',
    severity: 'error',
    when: 'A feature is typed by something that is not a type.',
    hint: 'Type the feature with a definition (`part def`, `attribute def`, `port def`…), not with a usage.',
  },
  {
    code: 'validation/connector-end-not-feature',
    source: 'validation',
    severity: 'error',
    when: 'A connector endpoint does not resolve to a feature.',
    hint: 'Connect features (parts, ports, attributes), not definitions.',
  },
  {
    code: 'validation/number-not-kept',
    source: 'validation',
    severity: 'info',
    when: 'A number is too large or too small for this tool to calculate with (`1e400`).',
    hint: 'Nothing is wrong with the file. Use another unit or scale if the checks are to work with the number.',
  },
  {
    code: 'validation/value-type-mismatch',
    source: 'validation',
    severity: 'warning',
    when: 'A literal value is inconsistent with the declared type.',
    hint: 'Make the literal match the declared type, e.g. a number for `Real`, `true`/`false` for `Boolean`.',
  },
  {
    code: 'validation/satisfy-subject-type',
    source: 'validation',
    severity: 'warning',
    when: 'A `satisfy r by x;` names an x that is not declared as what the subject of `r` is typed by, nor as a specialization of it. What `r` asks of x is then left undecided.',
    hint: 'Name a part of the type the requirement is about, or give the subject of the requirement the type of the part.',
  },
  {
    code: 'validation/redefinition-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'A redefining feature’s type does not conform to the redefined feature’s type.',
    hint: 'Type the redefining feature with the redefined type or a specialization of it.',
  },
  {
    code: 'validation/multiplicity-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'A multiplicity whose lower bound is above its upper bound (`part q [3..1]`), a subsetting feature whose upper bound is above the subsetted feature\u2019s (`part x : D [5] :> fleet` over `fleet [4]`), or a redefinition that widens the redefined feature\u2019s bounds (`:>> r [0..5]` over `r [1..2]`). Only bounds written as number literals (or `*`) are read.',
    hint: 'Write the lower bound at or below the upper; keep a subsetting feature\u2019s upper bound within its superset\u2019s; make a redefinition\u2019s range lie inside the redefined feature\u2019s.',
  },
  {
    code: 'validation/binding-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'The two ends of a `bind a = b` are typed by types that neither specialises the other (`x : Real` bound to `y : String`), or declare multiplicities with no cardinality in common (`[1]` against `[2..3]`).',
    hint: 'Bind features of compatible types (the same type or one specialising the other), or fix the type or multiplicity of one end.',
  },
  {
    code: 'validation/connector-end-multiplicity',
    source: 'validation',
    severity: 'warning',
    when: 'A connection end written with a cross multiplicity above the part it connects (`connect [5] wheels to hub` over `wheels : Wheel [4]`) or above the definition end it redefines, or a definition end allowing at most n against a part with more than n instances connected to one instance. Read: `connect [m] a to [n] b`, `connect ([m] a, [n] b)` and two `end [m] part x references a` bodies, with number-literal bounds. An end of a usage body written with a multiplicity after its name other than 1..1 (an end feature must be 1..1, §7.13.2). A chain end (`a.p`) is read against the feature the chain reaches when no part on the way has several instances. An end of a connection or interface definition written with a multiplicity after its name other than 1..1 (§7.13.2); a chain through a many-instance part is counted as the product of the multiplicities.',
    hint: 'Write an end multiplicity within the connected part’s and the definition end’s, or widen the part or the definition end.',
  },
  {
    code: 'validation/cross-subsetting-crossed-feature',
    source: 'validation',
    severity: 'warning',
    when: 'A cross subsetting (`crosses` or `=>`) on an end of a binary connection or interface, written as a two-segment chain, whose first segment is the end itself or a member that is not an end instead of the other end (SysML v2 §8.4.9.1, validateCrossSubsettingCrossedFeature). A target not written as a chain, an unresolved name and a connection with other than two ends are not judged.',
    hint: 'Write the target as the other end followed by the cross feature (`end hub : Hub crosses device.connectingHub;`).',
  },
  {
    code: 'validation/subset-type-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'A feature that declares a type (or redefines a feature that does) and subsets another feature whose type it does not specialise (`part b : B subsets a` over `part a : A`, neither of A and B specialising the other): its values are not values of the subsetted feature (§7.6.1).',
    hint: 'Type the subsetting feature with the subsetted feature\u2019s type or a specialization of it, or subset a feature of its own type.',
  },
  {
    code: 'validation/disjoint-sum-exceeds',
    source: 'validation',
    severity: 'warning',
    when: 'Features that subset one feature and are declared `disjoint` from each other whose lower bounds add up above the superset\u2019s upper bound (`wheels [4]` with `front [3]` and `rear [3]`, `disjoint front from rear`). Variants of one variation point are alternatives and are never summed together; a sum that needs a variant selected is decided against the family constraints (the V4 configuration enumeration): no valid configuration selects the variants, nothing is said; every valid configuration does, a warning "in every valid configuration"; some do, an info "exceeds only in: ..." naming them. A cut enumeration or an undecided family keeps the info naming the variants (\u00a78.4.2.3), never a warning.',
    hint: 'Lower a lower bound, raise the superset\u2019s upper bound, or drop the disjoint declaration.',
  },
  {
    code: 'validation/enum-value-not-member',
    source: 'validation',
    severity: 'warning',
    when: 'A feature typed by an enumeration definition is bound to `Color::blue` where `Color` has no `blue`, to a literal of another enumeration definition, or to a number, Boolean or string where the enumeration definition specialises no attribute definition (§7.8.2).',
    hint: 'Bind the feature to one of the enumeration definition\u2019s literals, or add the literal to the definition.',
  },
  {
    code: 'validation/value-multiplicity-mismatch',
    source: 'validation',
    severity: 'warning',
    when: 'A feature whose effective multiplicity cannot hold the values its value list provides: more than its upper bound (`attribute c : Real [1] = (1.0, 2.0)`, `attribute a : Real [0..2] = (1.0, 2.0, 3.0)`), or fewer than its lower bound when the feature is bound with `=` (`attribute a : Real [2] = 3.0`). The multiplicity compared is the feature\u2019s own, else the one it inherits through `:>>` redefinitions (§7.6.3). The count is a parenthesised list\u2019s item count (`()` states none), one for a literal or arithmetic over literals and single values, the `=`/`:=` value list a name or feature chain provides (else its exact effective multiplicity; for a name of a defaulted feature the multiplicity is read first, and the default only where none is stated), and the exact result multiplicity of a calculation call. A `default` list is counted like any other, and a count that cannot be decided \u2014 including a chain through a feature that has several values \u2014 gives no finding. Only the upper bound is read for a default or an initial value (§7.13.4).',
    hint: 'Make the multiplicity and the number of values written agree.',
  },
  {
    code: 'validation/specialization-kind-incompatible',
    source: 'validation',
    severity: 'warning',
    when: 'A definition specialises a definition of another line of the metaclass hierarchy (`item def C :> attribute def V`, `part def B :> port def Q`), or an enumeration definition specialises another enumeration definition (§7.7.2, §7.8.2); a usage that subsets or redefines a usage of another kind (`attribute x :> part p`) (§7.6.3).',
    hint: 'Specialise a definition of the same kind, or of a kind your definition is a kind of (an item def may specialise an occurrence def; a part def, an item def).',
  },
  {
    code: 'validation/unresolved-value-chain',
    source: 'validation',
    severity: 'warning',
    when: 'A value that is exactly a feature chain (`attribute bad : Real = e.nosuch`) whose head resolves to a usage with a resolved type that has no feature of the next name (§7.6.6).',
    hint: 'Name a feature the type of the previous name has, or add it to that type.',
  },
  {
    code: 'validation/redefinition-own-sibling',
    source: 'validation',
    severity: 'warning',
    when: 'A redefinition names a feature that the redefining feature’s own owner declares (`attribute mass default = 1.2; attribute :>> mass = 0.8;` in one `part def`). KerML lets a feature redefine only a feature its owner inherits, so it is not a legal redefinition. The finding is read from the shape alone, no value, and the model states the feature twice: every row read through it is could not be evaluated until it is fixed (the verify engines report `verification/not-evaluable`, reason `unread-binding`, and the check an info `validation/constraint-violation`, each in a sentence that names the redefinition), and where both sides are plain values (`=`) the conflict is reported too. It is a warning, like `redefinition-conformance`.',
    hint: 'Give the value on the feature where it is declared (`attribute mass = 0.8;`), or redefine it in a specialisation or a usage typed by the owner (`part b : Battery { attribute :>> mass = 0.8; }`).',
  },
  {
    code: 'validation/redefinition-not-inherited',
    source: 'validation',
    severity: 'warning',
    when: 'A redefinition names a feature that the redefining feature’s owner neither declares nor inherits: the name resolves around the owner (`part sys { attribute bw = 10; variation part mode { variant part lo { attribute :>> bw = 4; } } }`), not through a type it specialises. KerML lets a feature redefine only a feature its owner inherits, so the text writes a change the model does not make; `links --budget` gives no verdict over a value read through it. It is a warning, like `redefinition-own-sibling`.',
    hint: 'Redefine the feature in a specialisation or a usage typed by its owner, or make the variant one of the owner (`variation part net : Net { variant part lo : Net { attribute :>> bw = 4; } }`).',
  },
  {
    code: 'validation/state-action-duplicate',
    source: 'validation',
    severity: 'warning',
    when: 'A state definition or usage declares two entry actions, two do actions or two exit actions (SysML v2 §7.18.2: "at most one of each"). The finding is anchored on the second action.',
    hint: 'Keep one entry, one do and one exit action per state; put the second action in a behaviour the one action performs.',
  },
  {
    code: 'validation/accept-payload-unresolved',
    source: 'validation',
    severity: 'warning',
    when: 'A transition `accept` is typed with a payload type that resolves to no element in scope (`accept g : Ghost then b;`), or names a `via` port that does not resolve (`accept Go via noPort then a;`). The walk reads such a trigger as a bare event label, so a misspelt type or port goes unseen (SysML v2 §7.17.8, read into a transition by §7.18.3). A bare `accept name` is legal (it declares the payload name) and is never reported.',
    hint: 'Declare the payload type (`item def Go;`) or the port, or correct the name.',
  },
  {
    code: 'validation/guard-not-boolean',
    source: 'validation',
    severity: 'warning',
    when: 'A transition guard is not a Boolean expression (`if 3`), or names a feature that no element of the model declares (`if nosuch > 1`) (SysML v2 §7.18.3: a transition usage can also have a Boolean-valued guard expression). The state-machine walk treats the guard as undetermined and withholds the dead and unreachable claims that would rest on it (`verification/guard-undetermined`).',
    hint: 'Write a Boolean expression over features that exist (`if n > 1`).',
  },
  {
    code: 'validation/individual-conformance',
    source: 'validation',
    severity: 'warning',
    when: 'An individual declaration violates SysML v2 §8.4.5.1, or a unique occurrence usage has a written lower multiplicity above one while typed by an individual definition.',
    hint: 'Use `individual` only on an occurrence, type it by one individual definition, and keep a unique usage multiplicity at most one. Unresolved specialization chains are left unread.',
  },
  {
    code: 'validation/referential-features',
    source: 'validation',
    severity: 'warning',
    when: 'An occurrence, item, part, connection, interface, action or state usage not written `ref`, `end` or directed is owned by an attribute definition or usage (SysML v2 §8.3.7: all features of an attribute must be non-composite) or by a port definition or usage (§7.12.2: every feature of a port other than a nested port must be referential).',
    hint: 'Write the feature `ref` (`ref part engine : Engine;`), give a port feature a direction (`out item fuel : Fuel;`), or move a part out of the attribute into the part that owns it.',
  },
  {
    code: 'validation/timeslice-snapshot-placement',
    source: 'validation',
    severity: 'warning',
    when: 'A `timeslice` or `snapshot` usage is combined with the other keyword, written on a definition, or placed outside an occurrence owner (§7.9.3).',
    hint: 'Write a time-slice or snapshot usage inside an occurrence usage or occurrence definition; the bare `timeslice` and `snapshot` forms are read as reference usages.',
  },
  {
    code: 'validation/constraint-violation',
    source: 'validation',
    severity: 'warning',
    when: 'A constraint or requirement expression is violated, or cannot be evaluated. A selection constraint over variant references (`engine == engine::e4`) that `sysprose variability` reads is not reported as unevaluated: the message names that analysis\u2019s verdict per configuration (a warning when one is VIOLATED, info otherwise). A violated `assert` that is an equation naming a `default`\u2019s feature alone on one side (its other side reading neither it nor another default) says so in its message: no assertion changes a default, which stands as a value written with `=` does, and the value it meant to give is written as the analysis itself (`:>> mass = …` in a usage or specialisation that inherits the feature; `= …` in place of the `default` where the feature is declared, for one the assert\u2019s own element, or a namespace around it, declares; for a dotted name, the redefinitions down the path from the deepest feature the element declares itself: `part :>> p { attribute :>> x = …; }` in an instance of Q, `attribute :>> mass = …;` in Pack\u2019s own `part b`), or on a feature declared without one that the asserted equation then defines. An inequality, or an equation that only reads a default on its other side, is a requirement checked against the default, and says nothing more. Asserted equations that give one feature declared without a value two different values, read exactly (`L == 50.0` beside `L == 60.0`, or beside `L == a * 2.0` with `a = 30.0`; `f == true` beside `f == false`: in one element, in an element and a type it specialises, one written around the instance, or one in an element nested in the one that declares the feature) are one warning at the element where they meet, naming each, whichever is written first; so are two this tool cannot compare exactly (a number with a unit beside one without, a side such as `2.0 ^ 3`, or one over a name it does not read exactly, such as one a binding joins or one read around the element) whose sides the check reads apart at the model\u2019s values (`L == 50.0` beside `L == 60.0 [kg]`; `L == a * 2.0` over `bind a = K`, `K = 30.0`, beside `L == 50.0`), the sentence giving each reading. Two it cannot compare and reads alike, or cannot read, are info. Every relation over that feature, or a value tied to it, the equations\u2019 own included, is then info: it cannot be evaluated. A value written with `=` (or as a `default`) is read whatever its asserts: an assert over it alone is still checked, and reported violated.',
    hint: 'Check the constraint expression and the values it reads; an unevaluable constraint usually references a feature with no value, or compares two different physical dimensions — read the message, which names the actual fault.',
  },
  {
    // Its own code, not a `constraint-violation` warning: an estimate that
    // misses a target is a result to record, and a gate keyed on
    // `constraint-violation` must not start failing on it.
    code: 'validation/target-by-specialisation',
    source: 'validation',
    severity: 'warning',
    when: 'A target written over a measure that has no value where it is stated (`Common::m >= 0.9`) is read through a feature that subsets or redefines the measure in another context (`LA::m :> Common::m`): one finding per context, at that feature (where a violated context\u2019s feature is a line a definition states for every usage it types, P2\u2019s `:>> load = 5.0` read in q2\u2019s `part :>> p : P2`, at the context\u2019s own element instead) — a warning when its value misses the target, info when it meets it or cannot be read (a name the context reaches through a reference is named for the context\u2019s instance: `pb::r2.load = 50 misses P::c`); past twenty contexts of one relation, one finding per verdict and cause, at the first context\'s feature, counting the rest. A context into whose reading a binding carries a value from another member (q\u2019s `:>> L = 50.0` through Q\u2019s `bind p.load = L`, read by Q\u2019s `p.m2 >= 0.0`), or that renames the bound end a relation reads (q2\u2019s `attribute ld :>> load` over Q\u2019s `bind load = L`), is `validation/constraint-by-instance`\'s instead.',
    hint: 'A miss is a fact about the estimate, not a fault in the model: change the design if the target must be met, not the number to meet it. An info that could not be read names why — a context with two features that specialise the measure, a body that names a measure the context does not specialise, or a specialiser with no value and no asserted equation (the same equation `require`d, or as a plain `constraint`, is a check of a value given elsewhere, not a definition).',
  },
  {
    // The 27th rule (R2-S2), and its own code: a binding overrides a
    // definition's default in its context, so a per-instance violation is a
    // fact about the instance the finding points at, never a contradiction the
    // `constraint-violation` warning would gate on.
    code: 'validation/constraint-by-instance',
    source: 'validation',
    severity: 'warning',
    when: 'A relation whose reading a binding makes differ between instances — a definition\u2019s constraint read in a usage several instances share (P\u2019s `load <= 10.0` in `Q::p`, read for Q\u2019s own p and for q\u2019s p), one written in such a usage, or one read in a context whose value reaches it through a binding — read once per instance: one finding per relation and usage of two or more instances counting the instances it holds in, is violated in, could not be read in (with the cause of each kind, at most three, and the first instance of each) and did not read past a cap (with the cap; a group of more instances than the tool reads is one info finding counting them all unread) (a warning when any is violated; past twenty usages of one relation, one finding for the relation, counting every instance and naming the first five usages, with at most five violated instances after it, and past twenty contexts a binding carries a value into, one finding per verdict and cause), and one warning per violated instance, at most five, at the value that makes that instance differ, however few there are (instances whose violation the one value they read from one line they share breaks, as a definition\u2019s usage states it, are one warning at that line, listing the others; one that line does not mend keeps its own) (a relation a usage owns, read in its one other instance, is that warning alone — or, where that instance could not be read, one info finding saying why). The roll-up is anchored at the relation; an instance\u2019s or a context\u2019s finding at the line that makes it differ: the member of its own stating the value a binding carries into it (q1\u2019s `attribute :>> L = 50.0`; where two values reach the instance, the one that breaks the relation, else the first a binding carried), or renaming the bound end the relation reads (q2\u2019s `attribute ld :>> load`, whose row could not be read), or the redefinition stating the value that breaks the relation where no binding carries it (q2\u2019s `attribute :>> extra = 20.0` in `part :>> p { … }`), or the one member of its own stating a number a derived value that breaks it reads (one a binding carries, or one whose own definition reads values bindings carry: P’s `m2 = 10.0 - load`), where no other number it reads is a redefinition outside the instance\u2019s own elements (q2\u2019s `attribute :>> K = 25.0` under `L = 2.0 * K`), else the element the instance is read in (q2\u2019s `part :>> p { … }`), else its innermost own usage (`part q1 : Q`) or definition (`part def Q2 :> Q`, for Q2\u2019s own p), else the context itself — never the usage the instances share.',
    hint: 'Change the value the binding carries into the named instance (the line the finding points at), or the relation — not the definition\u2019s default, which a binding overrides in its context. Counts are in `instances`; an instance finding names its `instance` and `relation`. One that could not be read says why: no bound feature has a value, defaults differ, the model states two values for it (a binding joins two, or enclosing asserted equations give two), an enclosing assert constrains it, more instances than the tool reads, the instance redefines the relation itself, or renames the bound end the relation reads (`ld :>> load`), a reference the relation is read through stands for another feature there, the tool cannot tell which element stands for the instance (one its path inherits twice, as from two types, neither redefining the other) or what it reads runs past the names the tool compares, the relation is read through a part a binding joins to another, the value a binding carries into it is of another dimension than the feature it fills, or the reading failed inside the tool (the sentence names the error). An instance whose own element states something the relation reads (a redefinition, a specialised type, a binding or a reference of its own on its path) is read in that element.',
  },
  {
    code: 'validation/dimensional-consistency',
    source: 'validation',
    severity: 'warning',
    when: 'A value’s unit has a different physical dimension than its quantity kind.',
    hint: 'Use a unit of the declared quantity kind, e.g. a mass unit for a mass attribute.',
  },
  {
    // The one VALIDATION rule the verification lane adds, and it is here rather
    // than under `verification/*` because `npm run check` is what raises it: a
    // reader who never runs `verify` still has to be told that the verdict in
    // their file was reached over a different model. The lane's own prefix is
    // for what the ENGINES say; this is what the checker says about the file.
    code: 'validation/stale-evidence',
    source: 'validation',
    severity: 'warning',
    when: 'An attached evidence record no longer stands on this model. For a record that says what its proof stood on \u2014 what `--engine smt` writes \u2014 the comparison is SCOPED to that: the clause\u2019s own relation, the axiom rows its read-closure reaches, the axiom set the consistency check ran over, and its own premises. An edit that moves none of them is not reported here at all, and the sentence names every part that did move. For a record with no scope \u2014 `--engine literal`, or one written before the field existed \u2014 the comparison is a digest over the whole user model, so the edit may be anywhere; either way the message names the requirement\u2019s own slice, which is what has to be re-read.',
    hint: 'Re-run `npm run sysprose -- verify <file> --record evidence.json` and `evidence-attach`, or take the stale record off with `evidence-detach`. A stale record is never counted as discharged, and the verdict facet beside it stands on nothing until it is re-recorded. `npm run check -- <file> --json` publishes, per record, which part of the proof\u2019s scope moved.',
  },

  {
    code: 'validation/requirement-reworded',
    source: 'validation',
    severity: 'warning',
    when: 'The words of a requirement changed after the evidence attached to it was recorded, and its clause is as it was. Watched are the `doc`s of the requirement (its first `comment` where it has none), the `doc`s inside its clauses, and the same of each requirement it specialises or is typed by. Not watched are a comment beside a `doc`, and the words of a usage whose clause is its definition\u2019s: the evidence is attached to the definition (a usage that a `satisfy` names and that is read for its satisfier has evidence of its own, and is watched). It says nothing against the evidence, which is about the clause: a change that touches what was shown is `validation/stale-evidence`. White space alone is no change. A record that does not carry the digest of the words, as every record written before the field existed, is not reported, and neither is one about a clause that has changed too, which is stale.',
    hint: 'Read the clause against the new words. If it still says the same, run `npm run sysprose -- verify <file> --record evidence.json` and `evidence-attach`, which records the clause beside the new words; if not, correct the clause first.',
  },

  /* ── formal verification (docs: docs/04-formal-verification-plan.md) ── */
  // The whole lane files under ONE source and ONE prefix. These are INFO
  // because none of them is a defect in the model: they are the tool saying
  // what it will and will not undertake, and a reader who is never told infers
  // silence as agreement.
  {
    code: 'verification/unsupported-expression',
    source: 'verification',
    severity: 'info',
    when: 'A relation is outside the fragment the verification lane encodes — a name that resolves to nothing, a body that does not parse, a dimension clash, arithmetic on an offset scale, a collection-valued feature, a remainder, a variable exponent, a non-numeric operand or a feature typed `Natural`, `Positive` or `UnlimitedNatural` (the lane derives no floor from a type, and a bound or a witness below it would be published as a bound of the model). `refine` also files a CONNECTOR here when it declines to read one as a value equality: a bare `connection` states that two features are joined and nothing about their values, and an `allocate` or an interface is not a `connect` at all, so neither enters the connection assertion γ. `consistency` also lists here, as an info row, a relation it refused for a reason `verify` files as `verification/not-evaluable` — `unread-binding` or `unread-definition`, a limit of this tool, not one outside the fragment — with that reason in the sentence; the requirement set it reaches is still inconclusive, and no flag forgives it.',
    hint: 'The relation is listed with the gate that refused it and nothing is claimed about it. Check the names it reads, then rewrite it inside quantifier-free arithmetic over single-valued scalar features, or expect it in the `obligations --missing` histogram. For a connector the refusal is a modelling one rather than a fragment one: `bind` the attributes if they are one quantity, or add the item flow that carries the value — `--connections-as-equalities` opts into reading a bare `connect` as an equality, and reads only `connect`.',
  },
  {
    code: 'verification/contract-no-guarantee',
    source: 'verification',
    severity: 'info',
    when: 'A requirement states assumptions, guarantees nothing and inherits no guarantee either, so its contract has nothing to show. A requirement that inherits a `require` clause from a general type is not reported here: the clause applies to it and `contracts` lists it on its row.',
    hint: 'Add a `require constraint { … }` stating what the requirement guarantees, or read the assumptions as context rather than as an obligation.',
  },
  {
    code: 'verification/nonstandard-clause-location',
    source: 'verification',
    severity: 'info',
    when: 'An `assume` or `require` clause is written in a body the standard\'s `ActionBodyItem` does not admit — an action definition, for instance. Sysprose parses it; the specification does not offer it there.',
    hint: 'The standard writes a behaviour precondition as `assert constraint precondition { … }`, as a `guard` on the incoming transition, or as a requirement whose `subject` is the behaviour; `contracts` reads all three.',
  },
  // `verification/foreign-keyword` is emitted by `contracts --keywords` and by
  // `obligations --from-keywords` (one row per obligation a keyword actually
  // filed); `verification/keyword-names-nothing` and `verification/keyword-ambiguous`
  // are emitted by `contracts --keywords` ALONE, because a worklist reports the
  // vocabulary it acted on and a keyword naming nothing, or two things, acts on
  // nothing. None comes from anywhere else — `npm run check` does not judge a keyword, so reading
  // somebody else's vocabulary cannot change what the checker says about their
  // file.
  {
    code: 'verification/foreign-keyword',
    source: 'verification',
    severity: 'info',
    when: 'A prefix keyword is a third-party spelling this tool recognises — `#Exception`, `#exception`, `#precondition`, `#postcondition` — read through the foreign-alias table rather than named by SysML v2 or shipped by Sysprose.',
    hint: 'The line names the spelling and what it was read as. It is neither standard vocabulary nor a Sysprose keyword, and it files nothing unless `obligations --from-keywords` asked it to; write `assume constraint` / `require constraint` and no keyword is needed at all.',
  },
  {
    code: 'verification/keyword-names-nothing',
    source: 'verification',
    severity: 'info',
    when: 'A `#keyword` resolves to no `metadata def` in scope — a misspelling, or a vocabulary the file never declares or imports.',
    hint: 'Declare or import the `metadata def` the keyword names — `import SysproseVerification::*;` for the one this tool ships — or correct the spelling. The keyword is kept in the file either way.',
  },

  {
    code: 'verification/keyword-ambiguous',
    source: 'verification',
    severity: 'info',
    when: 'A bare `#keyword` is answered by two imports of one scope with different `metadata def`s (`VendorHints` and `SysproseVerification` both declare `<exceptional>`, both imported), so which it names would depend on the order of the imports; also beside `verification/foreign-keyword` when the keyword is a third-party spelling (`#precondition`) two imports declare, which the alias table still reads by its spelling. Emitted by `contracts --keywords` alone.',
    hint: 'Write the keyword qualified (`#SysproseVerification::exceptional`) or import only one of the packages. The keyword is read as no tag meanwhile, whichever import comes first.',
  },

  // The `verify` codes. The exit contract is written over them rather than over
  // prose: `verify` exits 2 on every UNDECIDED one, and `--allow-inconclusive`
  // lowers exactly two — `verification/unsupported-construct` and
  // `verification/timeout`. It never lowers `tool-absent`, never lowers either
  // vacuity code, never lowers `design-admitted`, and never outranks a
  // refutation, which is exit 1.
  //
  // SEVERITY SPLITS THEM IN TWO, and the split is the reading rule. The
  // undecided codes are INFO: none of them is a defect in the model, and none
  // of them is a verdict — they are the tool saying what it did not decide,
  // which is the one thing a silence could never say. The ERRORS are the codes
  // that say something about the MODEL — `verification/refuted`, the violation
  // this lane exists to find, at their head — plus the two a flag asks for:
  // `verification/vacuous-property`, which exists only because
  // `--strict-vacuity` asked for a vacuity to be loud, and
  // `verification/cover-required`, which exists only because `--cover-required`
  // asked for a decided absence to spend the 1. `src/api/verification.ts`
  // keeps the same set and a test compares the two, so the split here is the
  // split a consumer sees. A consumer filtering on severity would otherwise read the loudest
  // verdict in a run at the same level as "this construct is outside the
  // fragment".
  {
    code: 'verification/vacuous-pass',
    source: 'verification',
    severity: 'info',
    when: 'A requirement is discharged by an antecedent that does not hold — its `assume` clause is false at the model’s values, or its premises are unsatisfiable. The standard reads `allTrue(assumptions) implies allTrue(constraints)`, which makes such a requirement true; this tool reports it as undecided instead. That is a declared deviation, recorded in docs/CONFORMANCE.md.',
    hint: 'Fix the assumption so it holds, or drop it: a requirement that only holds when something false is true says nothing about the design. The row exits 2 with and without `--allow-inconclusive`.',
  },
  {
    code: 'verification/not-evaluable',
    source: 'verification',
    severity: 'info',
    when: 'A relation this lane encodes could not be decided at the model’s own values — a feature it reads carries no value, a derived quantity cannot be compared as a bare number, or the expression did not evaluate to a boolean. Also a LIMIT OF THIS TOOL. A `verify` or `obligations` row with the reason `unread-binding` reads a value this tool does not read through: one a binding or a value equating two parts, ports, items or structured attributes may carry (`bind pp = top.a` where both say something of their own), one a reference redefined over another’s `=` value names, a satisfaction, or a requirement usage’s subject value, a definition writes through a reference (one with a value, or one an instance redefines) or an equated part, or that an instance of the definition reads otherwise (W’s `satisfy R by p1` beside w’s `part :>> p1 { attribute :>> load = 50.0; }`, whether R reads the satisfier through its subject or through a feature of its own such as `attribute m = s.load`; a relation read through such a subject too), a reference a usage nested in a definition values with a feature of that definition an instance reads otherwise (W’s sub’s `ref part r : T0 = p1`, and a value, a binding or an asserted equation that reads through it), a reference redefinition that states no value of the valued reference it redefines (w’s `ref part :>> r;` over W’s `ref part r : T0 = x`, read as a fresh instance of its type), or the copy a binding’s end written in an instance makes of one (w’s `bind m = pp.load` over W’s `ref part pp : T0 = top.a`), a usage a definition or an instance writes that subsets a feature an instance reads otherwise (W’s `part p2 :> p1;` beside w’s `part :>> p1 { … }`: every w’s p2 is one of w’s p1s, read through W’s own p1; w’s own `part p3 :> p1;` too), with a relation of its type read in it (T1’s `tc` read in W’s `part p2 : T1 :> p1;`, and one nested in T1, such as a `part sub`’s, in every T1), a satisfaction or a subject’s value that reads through it (a package’s `satisfy R by w.p2` too), a value, a binding or an asserted equation (`x == p2.load`) that reads through it, a name read through a reference subsetting (W’s `ref part p2 ::> p1;`, then `w.p2.load`: this tool does not read a `::>` as a feature of what it subsets, on every surface), or an asserted equation a definition writes over a path that a binding written in an instance of it joins to defaults that differ (Q’s `p.x == 50.0` over `part q1 : Q { bind p.x = K; bind p.x = J; }`, `K default = 9.0` and `J default = 8.0`): no value of the instance is read, the assert holds in that instance too, and this tool does not read it there, so the model may contradict itself unreported. A `bounds` measure such a binding or equation may carry, or one read through such a subject, reference, reference redefinition or subsetting usage, is the same code, in a sentence that names it (a bounds row carries no reason). A name a scope the page withholds leaves unread (a binding whose end is a copy standing on one of several features the types give the name), and a feature that writes a value (`=` or `default`) joined by a `bind` to a feature of such a scope (`attribute k = 5.0; bind k = w.p.a;` where the page leaves `w.p` unread), is the same reason, and the row closes in its own sentence: a limit of this tool, not forgiven. The model gives such a relation a value; this tool does not decide it. The reason `unread-definition` is a limit of this tool too, and its row closes in that sentence: a value this tool does not read where the model states it: a per-instance reading it cannot enumerate (an instance that inherits two features under one name), a value whose definition is written in another context, a body whose names its own parameters shadow (its sentence says the body is over a parameter of its own, which may state no value), a parameterised calculation, an axiom over a shared or unread symbol or over a `default` a binding makes give way and gives no value (two defaults that differ: no assertion gives it one), or over a feature with no value that bindings join to such defaults through a package\u2019s binding on a definition\u2019s feature (`bind p2.load = L` beside an asserted `L == 5.0`, under `bind P::load = M`, or an asserted `p2.load == 5.0` on the slot itself), an instance nested deeper than a run reads, a binding stated twice or above its context, more instance rows than a run reads, or an assert typed by a constraint definition that writes no body of its own (`assert constraint e : Eq { in a = L; }`: the definition\u2019s body over the parameters\u2019 values), which the check and the numeric surface read where the parameters agree by name and position, so this reason is left on the literal and SMT obligation, and beside which a relation of the proof lane is not read, since it may contradict a value the model writes. A plain `constraint nl : Eq { in a = L; }` typed so is read as a check by the check and the numeric surface, and files the same obligation on the proof lane: it holds back no other row. A row whose per-instance reading failed inside the tool says that the tool failed, not that the relation is at fault. Neither is forgiven.',
    hint: 'Give the features it reads values, or compare against a unit literal of the right dimension. For `unread-binding` the relation is well-formed: the row names the binding, value or asserted equation; a binding or value is read through once one of its two ends says nothing of its own and is bound once, or the relation can read the partner directly. A `satisfy`, or a subject value, a definition writes is read once the instance that reads its satisfier otherwise writes it itself (`satisfy R by p1` in w, which reads w\u2019s own p1); a reference a nested usage values with a feature around it, once each instance values it itself (`ref part :>> r = p1` in w\u2019s sub); a reference redefinition, once it states the value (`ref part :>> r = x`); a binding’s end through a valued reference, once the binding is written where the reference is (in W); a relation read through a usage that subsets a feature an instance reads otherwise, once it reads that feature itself (`p1.load` for `p2.load`). A row for a withheld scope names its own remedy (an edit that removes the competing override, or saving and opening the file again). A sentence that says the listing failed inside the tool is a defect of the tool, not of the model. `--allow-inconclusive` deliberately does NOT forgive this: an obligation nobody could evaluate is not an obligation that holds.',
  },
  {
    code: 'verification/unsupported-construct',
    source: 'verification',
    severity: 'info',
    when: 'An obligation is outside the fragment this lane encodes at all — a gate refused the relation, or the requirement states no `require` or `assume` clause (prose, or only an `assert`, which is a fact of the model the check judges and the SMT engine asserts, and which the row names), so there is nothing to decide.',
    hint: 'Run `npm run sysprose -- obligations <file> --missing` for the histogram of what was refused and why, then rewrite the relation inside quantifier-free arithmetic over single-valued scalar features. This is one of the two codes `--allow-inconclusive` may lower to exit 0.',
  },
  {
    code: 'verification/tool-absent',
    source: 'verification',
    severity: 'info',
    when: 'The engine that was asked for could not run: `--engine smt`, or `--engine auto` with no solver backend to resolve to. Every obligation in the run is reported under this code.',
    hint: 'Install the solver, or ask for `--engine literal`, which evaluates at the model’s own values and says `holds-at-values` — a point evaluation, never a proof. `--allow-inconclusive` never lowers this: a missing solver must never be a green build.',
  },
  {
    code: 'verification/design-admitted',
    source: 'verification',
    severity: 'info',
    when: 'An obligation was refuted only after `--free` released a feature value the model states. A `=` value is a binding, so the counterexample is a design the model admits, not a violation of it.',
    hint: 'Read it as "the requirement fails if this feature is allowed to move", not as "the requirement fails". Re-run without `--free` for the verdict at the model’s values. It exits 2, never 1, and `--allow-inconclusive` does not lower it.',
  },
  {
    // Documented HERE, in the commit that names it, rather than in the commit
    // that first emits it. `--allow-inconclusive`'s scope is stated over CODES
    // and this is one of the two it lowers, so `verify --help`,
    // docs/CLI-REFERENCE.md and docs/USER-GUIDE.md all print the string today
    // and told the reader to look it up in a catalogue that did not have it.
    // A code the tool names to a person is a code the catalogue must explain,
    // whether or not an engine can reach it yet; the guard in
    // test/unit/diagnostic-codes.test.ts now enforces exactly that.
    code: 'verification/timeout',
    source: 'verification',
    severity: 'info',
    when: 'A solver was asked and did not answer inside the time it was given — it returned `unknown` after the timeout rather than sat or unsat. It is the SMT engine’s undecided code and the second of the two `--allow-inconclusive` may lower.',
    hint: 'Raise the budget with `--timeout MS`, narrow the obligation, or read the row as undecided — a solver that ran out of time has said nothing about whether the requirement holds. It exits 2 by default, and the row was not retried with a weaker encoding.',
  },
  // The five codes the SMT engine brought with it. Four of them name a way a
  // proof can be VOID rather than absent, which is the failure mode a
  // verification lane has to be loudest about: a run that says nothing is
  // obviously useless, and a run that proves everything from a contradiction
  // looks exactly like a run that worked.
  {
    code: 'verification/refuted',
    source: 'verification',
    severity: 'error',
    when: 'A requirement does not hold with every feature at the value the model binds it to. Both engines file it: the literal one evaluates the relation and reads it as false, and the SMT one finds `A ∧ P ∧ ¬G` satisfiable and confirms the witness in process. `check-behaviour` files the same code for a behavioural property a bad-prefix search REFUTED: a run of the configuration graph that breaks the pattern, printed step by step — and for a `recovery` assertion some reachable configuration cannot discharge: `not recoverable`, naming the SET of configurations from which the named state is unreachable over a relation that is the machine’s own, with no run printed because a set is not a run. It is the one code on a DECIDED row, and the run exits 1.',
    hint: 'Read the row’s `detail` for the two magnitudes the comparison was made on, and the witness for the assignment that breaks the requirement in the units the file stores — or, in the behaviour lane, the witness trace: a run this semantics admits, with the atoms that hold at each observation. A bound can hide a violation and can never invent one, so a refutation stands whether or not the walk finished. Fix the design or the requirement and re-run. `--allow-inconclusive` does not forgive a violation, and exit 1 outranks every undecided row in the same run.',
  },
  {
    code: 'verification/vacuous',
    source: 'verification',
    severity: 'info',
    when: 'The SMT engine found the premises unsatisfiable under the axioms — `A ∧ P` is unsat — so the obligation was discharged by an antecedent that no assignment satisfies. `verification/vacuous-pass` is the literal engine’s weaker sibling: an assumption false AT THE MODEL’S VALUES, rather than one nothing at all can satisfy.',
    hint: 'Read the unsat core printed on the row for the facts that collide, then fix the assumption or drop it: an obligation discharged for free says nothing about the design. It is inconclusive and exits 2, no flag launders it, and `--strict-vacuity` raises it to `verification/vacuous-property` without changing the exit code.',
  },
  {
    code: 'verification/vacuous-property',
    source: 'verification',
    severity: 'error',
    when: '`--strict-vacuity` was given and an obligation was vacuous. It is the same row as `verification/vacuous` or `verification/vacuous-pass`, raised from an info line to an error so a vacuity cannot be scrolled past. `check-behaviour` raises it from a third row, which carries no code of its own: a property whose scope no run of an exhaustively walked machine opens, or a `precedence` whose P never occurs.',
    hint: 'The flag changes the code and the severity and NOTHING else: the claim stays `vacuous`, the row stays undecided, and the run exits 2 exactly as it does without the flag. Fix the antecedent so the obligation — or the behavioural property — stands on something that can hold.',
  },
  {
    code: 'verification/inconsistent-axioms',
    source: 'verification',
    severity: 'info',
    when: 'The once-per-run consistency check found the axiom set itself unsatisfiable — `check(A)` is unsat. Every obligation in the run is reported under this code, because a negation is unsat under a contradictory context whatever it says, and a proof from a contradiction is void: one contradiction among the facts the SMT engine encodes, even in a package no obligation reads, makes every SMT row of the file this code; one through a relation a gate refuses (`%`) leaves `check(A)` sat, and is reported only on the rows whose proof context holds that relation. The literal engine files it on an obligation that reads a value an `assert` the model holds false at its values contradicts, a `bind` `check` reports violated (its two ends hold values that differ), or two asserted equations `check` reports giving one feature two values — a value the assert, the binding or the equations read, or one the model’s values, bindings and assertions tie to one they read (an instance’s own value of a feature, read or not by another relation, with the binding that carries it there), its assumptions’ values included — naming that assert, binding or both equations, where the obligation would otherwise hold or fail there: the point it would be judged at is one the model contradicts, so neither its pass nor its failure is unconditional. An assert or a binding the check reports violated anywhere counts as violated in every instance the worklist reads it in, unless the check reads an assert true there; one that reads no feature, or one the check reports violated in an instance the worklist files no row of it for, reaches every obligation of the file. An obligation over values the contradiction does not reach is judged at them as before, and one whose assumption is false at them is still `verification/vacuous-pass`.',
    hint: 'Read the unsat core named on the row (SMT), or the assert, the binding or the two asserted equations the row names (literal): they are the model’s own facts that collide, and `check` reports them violated. Nothing over them was decided until they are reconciled — fix the value or the assert, or write the analysis as the value (`attribute :>> mass = …;`). `--allow-inconclusive` never lowers this — proving everything is not the same as proving anything.',
  },
  {
    // The one code `consistency` writes back, and the one code in this lane
    // that is about a requirement SET rather than about one obligation.
    code: 'verification/inconsistent-requirements',
    source: 'verification',
    severity: 'error',
    when: 'No design point satisfies all the requirements on one subject at once: `consistency` asserted each of them under a tracking literal — as `assume ⇒ require`, the reading the shipped library states — and the solver answered unsat. The row names the conflicting subset the unsat core produced, by requirement and by the qualified name of each relation in it.',
    hint: 'Removing or weakening any one member of the named subset is where a fix starts; `--minimize` reduces the subset by deletion until every member is needed, and only a loop that ran to completion may call it minimal. By default the question is asked with every feature value the file STATES released — a value expression that reads no other feature — so this is a conflict between the requirements themselves and not between a requirement and a value; `--with-values` re-pins them and asks the weaker question, and every line names the mode it was computed in. Requirements guarded by `assume` clauses that cannot both hold are NOT reported here: each requirement is read as an implication, so mode- and phase-conditional requirements never contradict each other. It is a decided finding about the model and the run exits 1; no flag forgives one.',
  },

  // The four codes `refine` writes back. They are about an ARCHITECTURE rather
  // than about one obligation or one requirement set, and they split the way
  // the rest of this lane splits: the two that say the model is wrong are
  // errors and exit 1, the two that say the tool decided nothing are info lines
  // and exit 2.
  {
    code: 'verification/refinement-failed',
    source: 'verification',
    severity: 'error',
    when: 'A refinement obligation was refuted: the component contracts, together with the equalities the model states, admit an implementation that breaks the system contract (obligation (3)) or that fails a component’s own assumption (obligation (4)). The row carries a witness, re-read through this tool’s own evaluator before it was printed.',
    hint: 'Read the witness: it is an implementation every component contract admits and the system contract forbids. The obligations are Cimatti’s Theorem 1 in NORMAL FORM (`nf(C) = ¬A ∨ G`), so a component whose assumption is false contributes nothing to the entailment — which is exactly why mutual support (A₁ = G₂, A₂ = G₁) cannot buy a verdict here. Strengthen a sibling’s guarantee, weaken the system guarantee, or state the connection that makes the two quantities one. It is a decided finding about the model and the run exits 1; no flag forgives one. Nothing in this verdict is about ordering or time.',
  },
  {
    code: 'verification/unconnected-assumption',
    source: 'verification',
    severity: 'error',
    when: 'A component assumption was not discharged, and NOTHING in the decomposition reaches the quantity it is about: no `bind` edge, no item flow, and no sibling contract mentions it. The structural half of a refuted obligation (4), separated from `verification/refinement-failed` because the fix is different — an assumption a sibling DOES constrain, just not strongly enough, is a design shortfall and is filed under that other code, since no `bind` can repair it.',
    hint: 'A bare `connection` is not a value equality — it joins two features and says nothing about their values — so an assumption over a feature only a `connect` reaches is discharged by nothing. Bind the attributes if they are one quantity (`bind a.v = b.v;`), or state the item flow that carries the value. `--connections-as-equalities` opts into the OCRA reading in which a bare `connect` IS an equality, and the fact is then printed on every verdict line. It exits 1 like any other refuted obligation.',
  },
  {
    code: 'verification/refinement-undecided',
    source: 'verification',
    severity: 'info',
    when: 'A decomposition was not decided: a gate refused a clause of the system contract (dropping a conjunct of `nf(C)` would weaken the very goal being proved), a component’s `assume` clause was refused, the system contract states no guarantee this lane encodes, or no sub-contract states one.',
    hint: 'Nothing is claimed about this decomposition — never read it as "refines". Run `npm run sysprose -- contracts <file>` to see what each contract states and `obligations <file> --missing` for what this lane cannot reach. `--allow-inconclusive` does NOT lower it: the flag is scoped to `verification/timeout` and `verification/unsupported-construct`, and this is neither.',
  },
  {
    code: 'verification/contract-set-vacuous',
    source: 'verification',
    severity: 'info',
    when: 'Step (0) of the refinement check found the antecedent unsatisfiable: the sub-contracts, the connection assertion and the system assumption cannot hold together. Every refinement obligation over them is entailed by a contradiction, so none of them is claimed.',
    hint: 'Read the unsat core named on the row for the statements that collide — two contracts whose guarantees exclude each other are the usual cause: of two siblings over one bind class, or of parts further down. Without this step the tool would print "obligation (3) proved" over an architecture whose components cannot coexist. It is inconclusive, exits 2, and no flag lowers it; `--strict-vacuity` is a `verify` flag and does not change this code.',
  },
  {
    // The code a DERIVATION failure files, kept apart from
    // `verification/refinement-failed` because the two send a reader to
    // different files: a composition failure is about parts that do not add up,
    // and this is about a requirement somebody wrote down from another one.
    code: 'verification/derivation-not-refinement',
    source: 'verification',
    severity: 'error',
    when: 'A `derive` or `refine` chain the file states is not a refinement: the derived requirement assumes MORE than the one it was derived from (so it applies where the parent’s guarantee is not in force), or the derived requirements together do not entail what the parent promised. Both obligations are read with the orientation the mapper stores — `derive requirement D from R` puts R on the source end and `refine requirement X by Y` puts X on the target end, uniform with `satisfy` — and the row carries a witness this tool re-read before printing.',
    hint: 'Read the witness: it satisfies every requirement written down from this one and breaks the one they were written from, or it satisfies the parent’s assumption and not the child’s. The two obligations are `A_R ⊨ ⋀ A_D` and `A_R ∧ ⋀ nf(C_D) ⊨ G_R`, in normal form (`nf(C) = ¬A ∨ G`), so mutual support cannot buy the verdict. Weaken the child’s assumption, strengthen its guarantee, add the sibling requirement that closes the gap, or correct the direction of the edge. It is a decided finding about the model and the run exits 1; no flag forgives one. Nothing in this verdict is about ordering or time.',
  },
  {
    // The one code `fault-tree` writes back that is its own. The other three it
    // can file are the refinement lane's — a vacuous contract set is the same
    // fact whichever command met it, and so is a clause a gate refused — and a
    // second spelling of any of them would let the two commands explain one
    // model in two vocabularies.
    code: 'verification/single-point-of-failure',
    source: 'verification',
    severity: 'error',
    when: 'A cut-set enumeration found a sub-contract whose failure ALONE breaks the top requirement: with that one guarantee withdrawn, the remaining sub-contracts and the connections admit an implementation the top requirement forbids. The row carries the counterexample, re-read through this tool’s own evaluator before it was printed. It is independent of whether the decomposition REFINES — an architecture whose obligation (3) is proved can have several single points of failure, and saying so is what this command is for.',
    hint: 'Read the witness: it is the design the remaining contracts admit once this one stops delivering. A fix is redundancy — a second sub-contract guaranteeing the same quantity, which makes the set order 2 — a stronger sibling guarantee, or a weaker top requirement. It is a decided finding about the model and the run exits 1; there is no `--allow-inconclusive` on this command to forgive one. Cut sets of order 2 and above are NOT filed under this code: needing two failures at once is what redundancy looks like from the failure side. Nothing in this verdict is about ordering, time, rates or probabilities, and none of it is a behavioural safety analysis.',
  },
  {
    // The one code `bounds` writes back, and the reason it is not one of the
    // two `--allow-inconclusive` lowers: forgiving it would put a bound nobody
    // established into a green build through the flag rather than through a
    // verdict line.
    code: 'verification/optimality-not-established',
    source: 'verification',
    severity: 'info',
    when: 'z3 returned a bound for a measure and this tool will not call it the optimum: the script it optimised over is nonlinear in its bytes — a product or a quotient of two features — and νZ is complete for LINEAR real arithmetic only. The value is a bound the optimiser reached, not one it established as the tightest. On a nonlinear script z3 may also return no finite bound at all (`oo`, value null): the row then has no number to read and says so. It is also the code of a bound withheld over a script that declares both an Integer and a Real feature: z3 answered such scripts with a bound a feasible point lies beyond, so an answer is kept only when two plain checks confirm an optimum or it is established over an integer branch (every Integer feature fixed at a feasible point’s value, νZ over the pure-Real rest, one plain check that nothing feasible lies beyond it and one that a design takes it); an optimum over features of one sort is kept on the same two checks, for z3’s optimiser has open faults there too; a row neither establishes is `inconclusive` with no number and says why: 16 branches tried, a check that did not answer, or an Integer measure with no bound.',
    hint: 'Read the row as the bound it is. Pinning the feature that makes the objective nonlinear (a divisor, or the second operand of a product) puts the question back inside the fragment νZ decides, and `npm run sysprose -- obligations <file>` shows which relation carries it. It exits 2 and no flag lowers it: presenting a non-optimal bound as the optimum is the one sentence this command may never write. The heuristic `optimize` in `src/semantics/solver.ts` searches for a point and proves nothing, so it is not a second opinion about optimality either. On an Integer-and-Real script the row carries no number and nothing is nonlinear, so there is no feature to pin: bounding the Integer features (a range on each) gives the branches fewer values to try, or ask for a model whose features are all Real or all Integer.',
  },
  {
    code: 'verification/free-variable-unbounded',
    source: 'verification',
    severity: 'info',
    when: 'A feature released by `--free` is not confined on both sides by the axioms and premises the obligation stands on, so the solver may place a witness outside the physical domain. Reported instead of a refutation, never beside one.',
    hint: 'Add a two-sided premise — `assume constraint { x >= lo and x <= hi }` — before freeing the feature. This tool derives no domain axiom from a quantity kind: it does not know that a power or a mass is non-negative, so a witness at a negative power is arithmetically confirmable and physically meaningless. It exits 2 and no flag lowers it.',
  },

  // The two codes `evidence-status` raises about what is IN the file, as
  // opposed to what an engine decided. They split the way the rest of this
  // block splits: the one that says the tool knows nothing is an info line, and
  // the one that says the file claims more than it can support is an error.
  {
    code: 'verification/claimed-without-evidence',
    source: 'verification',
    severity: 'info',
    when: 'A requirement carries a `verdict` facet and no evidence record this tool can read \u2014 either none was ever attached, or the carriers present could not be parsed back.',
    hint: 'This is not a defect: a `verdict` facet is ordinary requirements management, and a verdict reached by inspection is recorded there with no tool involved. The row says only that THIS tool has nothing standing behind it. Run `verify --record` then `evidence-attach` if you want one.',
  },
  {
    code: 'verification/verdict-overstates-evidence',
    source: 'verification',
    severity: 'error',
    when: 'A requirement states `verdict = "pass"` over an evidence record whose claim is not `proved` \u2014 `holds-at-values`, `holds-within-bound`, `vacuous`, `inconclusive` or anything else the engines can reach.',
    hint: '`pass` is written for one claim only, and a point evaluation is not a proof. Run `evidence-attach --from` again with the same records: it rewrites the facet from the claim even when every record is already present, which puts the file back where this tool would have left it. `evidence-detach` is the other repair, and takes the record off with the facet. `evidence-attach` cannot produce this state \u2014 every verdict it writes is derived from the claim, and a record file that says otherwise is refused \u2014 so a file in it was written by hand or by something that did not go through this tool.',
  },

  {
    code: 'verification/tautology',
    source: 'verification',
    severity: 'warning',
    when: 'A clause is true of every model (`d.mass <= d.mass`), shown under z3 with no axiom of the model asserted. The row is `proved` and its own `code` is null; the run counts it apart from `discharged` and is exit 2, because nothing about this design was shown. `--engine literal` reads the clause at one point and does not find these.',
    hint: 'State a bound the design has to meet: compare the feature with a value or with another feature, and not with itself. `--allow-inconclusive` does not lower this one.',
  },
  {
    code: 'verification/tagged-statement-not-judged',
    source: 'verification',
    severity: 'warning',
    when: '`verify` left out a statement tagged `#prose` or `#prompt` that has a clause, or that a `satisfy` link names. The tag says the statement binds nothing, so its clause raised no obligation and no engine read it. The run lists every tagged statement it left out; one of text alone is listed and is not a warning.',
    hint: 'Remove the tag if the statement is a requirement: its clauses are then judged. If it is an explanation, remove the clause and the `satisfy` link. The warning changes no exit code, so a run that is exit 0 beside it says nothing about the statement.',
  },

  // The three the VERIFICATION CASE layer raises. They are about the case
  // rather than about one obligation, and the first of them is the honesty rule
  // this whole lane's §2 exit table names: a verdict is never claimed for a
  // method the tool did not perform. All three are info, and for the split
  // stated above: none of them is a defect in the model. Two say what this tool
  // did NOT do, and the third says two artefacts in the file disagree — which a
  // reader resolves by re-running or re-attaching, not by repairing a fault.
  {
    code: 'verification/method-not-performed',
    source: 'verification',
    severity: 'info',
    when: 'A verification case declares a `@VerificationCases::VerificationMethod { kind = …; }` whose list contains no `analyze` — `test`, `demo`, `inspect`, or a spelling that names no `VerificationMethodKind` at all. This tool performs analysis only, so the case is not judged.',
    hint: 'Read it as "not judged", never as "does not hold": an unjudged case is not a refutation, and the run exits 2 rather than 1. `--allow-inconclusive` does NOT lower it — the flag is scoped to `verification/timeout` and `verification/unsupported-construct`, and an unperformed method is neither, so there is no flag that forgives one. A case that says `kind = (analyze, test)` IS judged, on the analyze part, and reports the rest as not performed.',
  },
  {
    code: 'verification/no-property',
    source: 'verification',
    severity: 'info',
    when: 'A verification case has nothing to check: it names no requirement at all, or its `verify` statement points at something that is not a requirement — including an `objective { verify X; }` whose `X` names a part, an action or nothing, which never becomes a verification relationship at all and is read off containment instead. Prose splits two ways here. An UNTAGGED requirement that carries prose and no constraint body does NOT land here: it still raises an obligation row of its own (`verification/unsupported-construct`) and the case is judged inconclusive on that row, because there was a property to look for and looking for it is what failed. A requirement tagged `#prose` (or `#prompt`) contributes no row at all — the tag says it is deliberately informal — so a case that verifies nothing else DOES land here.',
    hint: 'Point the case at a requirement with a formal clause — `verify R by <case>;` at member level, or `objective { verify R; }` inside the case. Both forms are read. A case with no property is inconclusive and exits 2: a case that checked nothing has not passed.',
  },
  {
    code: 'verification/verdict-changed',
    source: 'verification',
    severity: 'info',
    when: 'A requirement carries a `verdict` facet saying something other than what this run computed for the verification case that verifies it — for example `pass` in the file over a run that refuted the requirement, or `inconclusive` in the file over one that proved it.',
    hint: 'This is a disagreement rather than a defect: a `verdict` facet is ordinary requirements management and may record a verdict reached by inspection with no tool involved. Nothing is rewritten by reporting it. `verify --record` then `evidence-attach` puts the facet back in step with the claim, and `evidence-detach` takes both off; a `pass` over a run that did not prove it is named as overstating on the row.',
  },

  // The five `property-check`'s gates raise (plan §3.3). They are about a clause
  // an agent PROPOSED, never about anything in the file, so none of them can be
  // a defect in a model and all five are info lines. They are the first
  // `verification/*` codes most agents meet, because drafting comes before
  // proving, and each names the gate that refused rather than the fact that
  // something was refused.
  {
    code: 'verification/temporal-field-unencodable',
    source: 'verification',
    severity: 'info',
    when: 'A drafted clause writes a FRETish field this lane cannot read: a `scope` other than `global`, a `condition` at all, or a `timing` other than `always`. All three describe WHEN a response is owed, and no in-process engine in phases 0–3 walks an execution or discharges a liveness claim, so the clause is refused at gate 0 rather than accepted with the temporal part quietly ignored.',
    hint: 'Restate the clause as an invariant over the values the design admits and leave the three temporal fields unwritten — `property-draft` emits them as commented guidance for exactly that reason — fold a condition into the requirement as an `assume constraint`, or export the property to an engine that decides temporal logic (`export`, §3.11). "Accepted with the temporal field ignored" is not offered: nothing downstream could decide the clause that reached it.',
  },
  {
    code: 'verification/unresolved-name-in-property',
    source: 'verification',
    severity: 'info',
    when: 'A name in a drafted clause is not one the subject’s scope offers. A bare feature name is the commonest case: a property clause names its features THROUGH the subject (`uav.endurance`, never `endurance`), because a bare name in a requirement that states two subjects names whichever the walk reached first and a reader cannot see which.',
    hint: 'Run `npm run sysprose -- property-draft <file> --element REF` for the data dictionary of every legal name with its type, unit and value, and write the dotted form. The row carries the nearest names it could find in `expected`.',
  },
  {
    code: 'verification/dimension-clash-in-property',
    source: 'verification',
    severity: 'info',
    when: 'Two operands of a drafted clause must share a physical dimension and do not — `uav.endurance >= 45.0 [kg]` compares a duration with a mass. It is the same gate the numeric surface applies, asked before the clause reaches a file rather than after.',
    hint: 'Compare quantities of one dimension: read the feature’s `dimension` and `unit` in the `property-draft` dictionary and give the literal a unit of that dimension. A feature that is DERIVED and dimensioned cannot be compared as a bare number at all — it needs a unit literal on the other side.',
  },
  {
    code: 'verification/trivial-property',
    source: 'verification',
    severity: 'info',
    when: 'A drafted clause is valid on its own (`uav.mtow <= uav.mtow` — every assignment makes it true) or unsatisfiable on its own (no assignment does), checked under z3 with NO axioms asserted. Either way it says nothing about the design: proving the first is free, and the second can never be discharged.',
    hint: 'State a bound the design has to meet, or check the relation’s direction. Note the gate’s scope: it is SYNTACTIC non-triviality, so a clause the model’s own feature values already satisfy passes it — `uav.mtow <= 25.0 [kg]` is accepted over a model that pins `mtow = 18.5 [kg]`. `verify`’s tautology check and the vacuity report decide that, and the limit is in the §6 register.',
  },
  {
    code: 'verification/nontriviality-unchecked',
    source: 'verification',
    severity: 'info',
    when: 'Gate 4 did not run: no z3 backend loaded (the package is optional, or `SYSPROSE_NO_Z3` is set), or a check came back `unknown` inside its budget. The clause passed the first four gates and is `accepted-with-gap`.',
    hint: 'Install the optional solver package — the absence sentence on the row names it and prints the install command — and re-run to close the gap. It is deliberately not reported as an accepted clause: an unchecked gate that printed "accepted" would be a missing tool producing a green answer, which is the failure this lane is written against.',
  },

  // The nine the BEHAVIOUR engine raises (plan §3.8). None is an error, and the
  // split is the reading rule the block above states: seven are findings about
  // a MACHINE — a state nothing reaches, a transition nothing fires, a state
  // nothing leaves, a set of configurations nothing leaves, a cycle the chase
  // never rests on, a choice the notation does not resolve, a guard nothing in
  // the model decides — and they are warnings; two say what the engine did NOT
  // do, and are info. An error in this lane is reserved for a refuted
  // obligation, and `reach` refutes nothing. The engine is pure TypeScript: no
  // solver is behind any of them.
  {
    code: 'verification/unreachable-state',
    source: 'verification',
    severity: 'warning',
    when: 'An EXHAUSTIVE walk of a machine’s configuration graph never entered a state. It is claimed only when four things hold at once: the walk finished inside its bounds, every trigger the machine names was offered, no unsupported construct was met, and every guard the walk consulted decided something. The interpreter’s completion-chase budget (64 steps) is not a bound here but part of what the walk follows: where a chase spends it with a completion transition still due, the interpreter takes the next event right there, and so does the walk — so a state only a chase longer than the budget would enter is one no run enters, under the `maxCompletion` printed beside the claim. On any bound hit, and over any guard the walk could not evaluate, the row is suppressed entirely rather than qualified.',
    hint: 'Either a transition into the state is missing, or the guard on the one that is there can never hold. Read the bounds printed beside the claim: it is true under those and under no others, and `reach --max-configs N` widens them.',
  },
  {
    code: 'verification/dead-transition',
    source: 'verification',
    severity: 'warning',
    when: 'An EXHAUSTIVE walk never found a transition ENABLED in any reachable configuration — its source is unreachable, or its guard never holds where it is. Suppressed under the same four conditions as `verification/unreachable-state`. A completion transition still due where the chase budget stops a chase is enabled there, and is not reported, though no run fires it. Only transitions the walk could offer are counted at all: one leaving a node no configuration’s stack can hold is outside the census, not dead — the `initial` node’s edge, which the interpreter READS to decide where the machine opens, and an edge leaving the machine root, which the walk never stands on because it opens at the root’s initial substate.',
    hint: 'Note the reading before acting on it: dead means never enabled, so a transition that an inner state’s priority always beats is enabled and is NOT reported here. Fix the guard, or the path into its source.',
  },
  {
    code: 'verification/deadlock',
    source: 'verification',
    severity: 'warning',
    when: 'A reachable configuration has no enabled outgoing transition — no completion transition, and none for any trigger the machine names — and its active leaf is neither marked final nor a `done` node. A configuration where the chase budget stops a chase is not one: a completion transition is still due there. Reachable means reached by a run of this semantics: a configuration only entered by firing a transition an inner state’s priority always beats is not explored, so nothing is reported there. It is an absence claim about one configuration’s outgoing edges, so it is WITHHELD wherever a guard the walk could not evaluate (`verification/guard-undetermined`) is an edge out of the configuration the row is about — read over its whole active stack, since an edge leaving a composite state is an edge out of every configuration inside it. That guard is an edge out nothing decided. A guard left undecided ELSEWHERE in the machine does not withhold it: the row is a claim about one configuration, and a question asked in another region is not an answer about this one. The report prints a `withheld` line in place of each row that went, so a short list is never read as a clean one. A bound does not withhold it: a bound stops the walk enqueueing successors and takes nothing away from a configuration it already dequeued and offered every input at.',
    hint: 'Give the state a way out, or end the machine there properly — `done finished;` in the notation, or `kind = "final"` through the API. It is a reading of ONE machine under the printed alphabet: it says the machine cannot progress from there, never that the system deadlocks, and this tool never writes "deadlock-free".',
  },
  {
    code: 'verification/unrecoverable-mode',
    source: 'verification',
    severity: 'warning',
    when: 'A set of reachable configurations no run leaves — a bottom strongly-connected component of the walk’s successor relation — that is not where the machine is meant to stop. Three kinds of bottom component are exempted and never reported here: one made only of final states and `done` nodes (an ending); a single configuration with no successor at all, which is already `verification/deadlock` (one fact, one row); and the component holding the opening configuration, which is the machine’s own reachable core rather than somewhere it can be trapped FROM. The row names the states of every configuration in the set — the union of their active stacks, never the leaf alone — and the shortest path from the opening into it. It is published ONLY where the walk is exact: it finished inside every bound, met no construct this engine refuses, offers no `after(n)` dwell, names no trigger, consulted no guard it could not evaluate, and did not follow the interpreter through a chase its budget stops with a completion transition still due — a walk that does holds a resting point the budget makes where the machine states an edge. (A machine that names no trigger keeps the relation it states even where the budget stops its chase, and a set nothing leaves in that relation is a set no run leaves, so its rows stand.) Each of those is a way the retained relation can differ from the machine’s — a missing edge invents a set nothing leaves, and an edge the environment may never supply invents an escape from one — so under any of them the whole list is emptied, never shortened, and the report says which clause refused it. A machine with a nondeterministic choice carries the simulator sentence beside the row: the walk explores both branches, the simulator takes the first declared one.',
    hint: 'Give one state in the set a transition to a state outside it, or end the machine there with `done` if stopping is the intent. This is a reading of ONE machine over a walk whose relation is the one the model states: it says no run of this machine leaves the set, and nothing about the system it models or about what an environment could do. A `--json` payload carries `trapCensus` beside the rows — how many components the walk had, how many nothing leaves, and how many were exempted as endings, deadlocks or the core — and, where no trap was found, a sentence that names what was exempted rather than a bare all-clear.',
  },
  {
    code: 'verification/completion-livelock',
    source: 'verification',
    severity: 'warning',
    when: 'A reachable cycle the interpreter’s completion chase goes round without coming to rest: a set of configurations the walk reached where a trigger-less transition is due at every one, and where the one the interpreter fires — the first enabled at the innermost level, by declaration order, the transition `runStateMachine`’s chase takes — leads to the next of them and round. A run that gets there goes round until its 64-step chase budget is spent, stops with a trigger-less transition still due, and moves on only on an event — on a machine that names no trigger, the run ends there; under run-to-completion the machine never rests there. It is decided over CONFIGURATIONS and over the interpreter’s chase, not over states and not over every branch: a guard that holds somewhere on the way round, or an effect that walks the store out of the loop, is a chase that leaves, and nothing is reported; a cycle that some OTHER enabled trigger-less transition could leave is still reported when declaration order keeps the chase on it, and the row names each state where that is so — the `verification/nondeterministic-choice` row beside it says the simulator never takes the other transition. Each configuration has one chase step, so two cycles never share a configuration; cycles that go round the same transitions and differ only in the store or history they carry are ONE row, which says how many it stands for — so a cycle of states is reported once, by `reach` and, on the machine it checks, by `check-behaviour`, where it moves no claim and no exit code (published rows only: a withheld one is a `withheld` line of `reach` and, on `check-behaviour`, `verification/completion-livelock-withheld`). The row names the machine, the states of the cycle’s configurations in the order the chase goes round them (the union of their active stacks), and the shortest way in from the opening: a run the simulator makes — each step the transition `simulate` takes, and the budget left to go round when it gets there — wherever the walk holds one; otherwise the walk’s own, which may take a branch of a choice the simulator never takes, and the row then says the way in is not one `simulate` makes and names the state where it parts from the simulator. Neither a bound nor a named trigger withholds it: every step it stands on is one the walk took from a configuration it dequeued, and a cycle through a configuration whose step a bound refused is not found at all. It is WITHHELD — a `withheld` line in its place, naming the clause — where a guard the walk could not evaluate is a trigger-less transition out of one of the cycle’s configurations (whether the chase fires it and leaves was never decided), or where the step the chase takes is an `after(n)` dwell, which the walk takes without waiting it out.',
    hint: 'Give the machine somewhere to rest: put a trigger on a transition of the cycle, so the run waits there for that event, or a guard that is false where it should wait — a configuration with no trigger-less transition enabled is where a chase stops. Where the row names a state with another trigger-less transition enabled, that choice is what decides whether the chase leaves; give the two transitions guards that cannot both hold. This is a reading of ONE machine under the printed bounds: it says the interpreter’s chase does not settle there and the budget is what stops it, never that the system the machine models loops.',
  },
  {
    code: 'verification/completion-livelock-withheld',
    source: 'verification',
    severity: 'info',
    when: 'A cycle the interpreter’s completion chase may go round was found and is NOT reported as a `verification/completion-livelock`, because a step it stands on may not be the interpreter’s: a guard the walk could not evaluate is a trigger-less transition out of one of the cycle’s configurations, so whether the chase fires it and leaves was never decided (`store`), or the step the chase takes is an `after(n)` dwell, which the walk takes without waiting it out (`time`). `reach` prints it as a `withheld` line in place of the livelock row; `check-behaviour` files it on the machine it checks, once per cycle of states, after the published livelocks. It names the states of the cycle and the clause, and claims nothing about the machine: it moves no property verdict, no count and no exit code.',
    hint: 'The cycle is neither called a livelock nor cleared. For `store`, make the guard on the trigger-less way out one the walk can evaluate (`reach` names it under `verification/guard-undetermined` and says why, most often an attribute with no declared value) so the walk can say whether the chase leaves; for `time`, the dwell is the step the interpreter may wait at, and the walk does not wait it out. This is a reading of ONE machine under the printed bounds, never a statement about the system it models.',
  },
  {
    code: 'verification/nondeterministic-choice',
    source: 'verification',
    severity: 'warning',
    when: 'Two or more transitions leaving the SAME state are enabled at once on one event, in a configuration a run of this semantics reaches, so which of them fires is decided by declaration order. The row names the one the simulator takes and the ones it never takes. Transitions enabled at different levels of the active stack are NOT reported: innermost-first is the profile’s stated priority rule, not an ambiguity. Nor is a row reported at a level a guard the walk could not evaluate sits strictly inside: that guard may have been the transition the priority rule would have picked, and the choice above it would then be one the withholding invented rather than one the walk found.',
    hint: 'Declaration order is not a semantics. Give the transitions guards that cannot both hold, or different triggers; until then one of them is unreachable in simulation while the model admits both. A row on a trigger-less machine prints no trigger label, because there is none.',
  },
  {
    code: 'verification/guard-undetermined',
    source: 'verification',
    severity: 'warning',
    when: 'The walk consulted a transition’s guard and could not evaluate it — a name it reads has no value anywhere in scope or in the store (`transition idle if mode == 3 then hazard;` over `attribute mode : Integer;`), or the expression yielded no value for a reason that is not a missing name at all — a type error inside it, such as `not mode` over an Integer `mode`, a comparison between two different kinds of value, or arithmetic that is not finite — or it reads a value that is not known at that point: one that something beside the machine changes while it runs (another machine of the part, an action it performs, a part around or in it, a flow), named with who changes it, or one the do action of a state may not have given yet when an event comes (SysML v2 §7.18.2). Raised once per transition, naming the guard text and the names that were missing, if any. What was reached by a run in which the value is what the machine itself gives stays reached. It is NOT a guard that is false: the step relation does not fire an undetermined guard because it has to pick something, and that reading is right for a run and wrong for a report.',
    hint: 'Read which of the two it is off the row: if it names missing names, give those features a value the walk can read (`attribute mode : Integer = 3;`) or drive the machine from a state whose effect assigns them; if it names none, every name resolves and the guard itself is the defect — most often that it is not a predicate; if it says who changes the value, the model leaves the order open, and an event or a state both take part in would settle it. Until then the machine’s unreachable and dead lists are WITHHELD — they are absence claims, and nothing here established the absence — and the report says `undetermined under {…}` rather than `exhaustive`. A no-way-out row goes with them only where this guard is an edge out of the configuration that row is about; a configuration nothing undecided leaves keeps its row, and each row that does go is replaced by a `withheld` line naming why. `check-behaviour` is gated on the same condition and reports the property inconclusive rather than `pass` or `vacuous`. A hidden-choice row still stands where the withheld guard is at or outside the level the choice was read at — two transitions enabled at once is an existential claim, and removing a candidate beside them can only shrink it — but not where the withheld guard is strictly inside it, because that moves which level the choice is read at.',
  },
  {
    code: 'verification/bound-exhausted',
    source: 'verification',
    severity: 'info',
    when: 'A bound stopped the walk: the configuration bound (`--max-configs`) or the depth bound, which counts the events a run takes from the opening and not its completion steps (the chase budget bounds those after every event). The walk is partial. The 64-step completion-chase budget the interpreter runs under is not one of them — the walk follows it as the interpreter does, taking the next event where a chase spends it — and is named here only where a `check-behaviour` search that does not carry the chase position meets a run it would have to chase past the budget that something could follow, and refuses that run rather than report on it: over a walk that did not finish, or on a machine whose trigger-less transitions include a dwell (`attrs.after`, set only through the API), which a clock advance fires where the chase stopped. On a machine that names no trigger and steps on no dwell, nothing follows a chase the budget stops, so the search ends that run there, as the interpreter does, and a monitor counting round a cycle of completion transitions is decided. `check-behaviour` files it for a property whose search found no bad prefix over a graph it did not finish — for one whose scope no explored run opened, because “the antecedent is never met” is a claim of absence a partial walk has not established either — and for a `recovery` over a walk that did not finish, where neither “reachable from every configuration” nor its complement is a claim a partial relation supports: a frontier configuration looks like one nothing leaves.',
    hint: 'The unreachable and dead lists are emptied rather than shortened, and the report says so: a partial walk cannot say what it never reached. In the behaviour lane the property is inconclusive rather than `pass` or `vacuous`, for the same reason. Only the configuration bound is a flag: raise `--max-configs`, or read the run as what it is. After the depth bound, or a chase past the budget, no re-run with a higher `N` decides the row, and the row says so instead of advising one. This is not a defect in the model.',
  },
  {
    code: 'verification/behaviour-unsupported-construct',
    source: 'verification',
    severity: 'info',
    when: 'A machine uses a construct this engine does not explore: parallel regions (a state definition or usage marked `parallel`, SysML v2 §7.18.2 — the keyword is parsed and lowered to `attrs.isParallel`, but the walk does not interleave the concurrent regions it marks; the API’s `attrs.parallel` marks one too), a history state (`attrs.history` or a history pseudostate, which `sysml.langium` has no keyword for and is reachable only through the API) — a step edge missing an endpoint, a step edge that crosses the machine’s boundary (`machine-boundary`: written in the machine and leading into a `state def` written inside it — to one of its states or to the definition itself — or out to another machine’s state, or written elsewhere and leading into or out of one of the machine’s states, a transition a specialisation or a typed usage adds over the states it inherits among them; each machine steps only by its own transitions, so the step has no meaning this engine defines, both machines it joins are refused, and the simulator does not take the step either: a run that comes to one stops at its source), a step edge into the machine’s own root or into a node written under an element that is not a state, such as an action (`step-outside-states`: a step exits to the least common ancestor of its source and its target and enters the states that hold the target, and such a target sits in no chain of the machine’s states; the simulator does not take such a step either, and a run that comes to one stops at its source), or an edge under the machine that sequences behaviour and that the step relation does not hold (`edge-not-walked`): a spelling it does not read, or an edge carrying a payload it models nothing of. That last one is not an enumerated construct but whatever the edge census could not account for, so a kind nobody listed refuses the machine instead of quietly shrinking its absence lists. The machine is not walked and is never reported as exhaustively explored. `check-behaviour` also files it for a LIVENESS property left undecided: `existence` and `response` are violated only by an infinite run that never delivers what it promised, which no bad-prefix search finds, so a lasso search over the product of the configuration graph and a scope monitor decides them — and it is refused where that decision cannot stand: over a walk that is not whole; at a state the interpreter’s chase budget cut where a continuation can still violate the property (a completion step is due there and the interpreter does not take it, while the specification’s run goes on past it, so the two run sets can part); on a `before`/`between` run that stays open owing forever, which the lasso does not read and the pass sentence would falsely claim no run makes; or on a row the budget would make vacuous, because a vacuity is a claim about the whole machine and the run may open the scope past the cut. And it files it for a `recovery` claim over a machine whose relation this walk cannot make exact — a named trigger the walk offers wherever it can decide that the interpreter takes its next event, with no carrier for whether an environment would supply it, or an `after(n)` dwell it takes without advancing a clock unless its reading is a literal positive integer, it is not a completion transition, and no other dwell can be enabled at the same configuration — because “reachable from every configuration” would then be a claim about escapes this walk invented, in either direction. And it files it for a property carried by a `state def` written inside a machine that owns no transition: that definition is no machine of its own, and the machine it is written in stops at it, so no walk stands on its states — the property is reported on the outer machine as checked by nothing rather than dropped from the run. And it files it for every property about a `state def` that owns no transition, is written inside no machine and carries a property, when `--element` names that definition itself, or an element that holds it and no machine (in the app, when it is the element selected for the Behaviour properties check, or such an element is): it is no machine and sits in none, so no machine reports what it carries — each carrier on it or inside it, and a `--pattern` given against it, is reported on it as checked by nothing, nothing is walked, and each row names the machines written inside it, which are checked when named themselves. It is filed too for a machine that was walked where two regions of a parallel state touch one value in an order the walk does not follow (SysML v2 §7.18.1 puts no region before another): the row names the regions and the value, what was reached is reached, and nothing is called unreachable, dead or never.',
    hint: 'Nothing under such a machine is a claim of absence: no state is reported unreachable and no transition dead, and no liveness property is reported to hold. The row names the element and says why the relation does not hold it: give a step edge both of its endpoints, keep each transition inside the machine whose states it joins (or write a nested definition as a composite state, `state Inner { … }`, to make its states part of the outer machine; for a step a specialisation or a typed usage adds over inherited states, write the machine you mean out whole in one definition), make a step’s target one of the machine’s states or a node written directly in one, put a property carried by a definition that owns no transition, nested or written inside no machine, on the machine or the state it is about (or give that definition the transitions that make it a machine), take the payload off an edge that is meant to pass control rather than an item, model the behaviour with nested states and named triggers, write the safety half of what you meant (`absence`, `universality`, `bounded-existence`, `precedence`), or export the machine to an engine that decides it (§3.11). No flag lowers this row: `--allow-inconclusive` is scoped to `verification/timeout` and `verification/unsupported-construct`, and this is neither.',
  },

  // M2: the undecided `check-behaviour` rows that are neither a bound nor an
  // unsupported construct, each with its own code and its own advice.
  {
    code: 'verification/trigger-not-offered',
    source: 'verification',
    severity: 'info',
    when: 'A `check-behaviour` search found no bad prefix (or no witness, for a `cover`) over a walk that no bound stopped, but the walk never offered a trigger the machine names at any configuration, so a run that takes it was not searched. It is the one clause of the exactness gate that is left when no bound was hit — the alphabet the walk offered is shorter than the alphabet the machine names. The walk offers the whole alphabet wherever it can decide that the interpreter takes its next event, so this row is a defect of the walk and not of the model, and a model that reaches it has no flag that decides it.',
    hint: 'No bound was hit, so `--max-configs` re-runs the same walk and the row comes back the same: do not raise it. The row names the triggers the walk never offered. The property is inconclusive and exits 2, never `pass`, `vacuous` or `not covered`; `--allow-inconclusive` does not lower it. Report the model: a trigger the walk cannot offer is a gap in this engine.',
  },
  {
    code: 'verification/recovery-budget-withheld',
    source: 'verification',
    severity: 'info',
    when: 'A `recovery` property was withheld because the interpreter’s 64-step completion-chase budget decides the row, by either of two routes: the walk had to follow the budget instead of the edge the machine states (on a machine that names no trigger, the relation follows the chase past where the run ends), which withholds every `recovery` of the machine whatever `p` is; or a run comes to rest where the budget stops it, away from the named state, and gets back to nothing from there while the transitions the machine states lead on. Either way the run’s resting point and the relation’s answer part, and neither “reachable from every configuration” nor its complement is a claim made. It is raised by `check-behaviour` for `recovery` only, after the walk finished: no bound was hit and no construct is outside the fragment.',
    hint: 'No flag decides it, and `--max-configs` is not advice for it: the budget is the interpreter’s own. Shorten the trigger-less chain to at most 64 steps, or remove the completion cycle, so that every run comes to rest inside the budget. Adding a named trigger does not decide the row: it moves it to `verification/behaviour-unsupported-construct` (the walk then cannot say whether an environment supplies the trigger), which is also undecided. The property is inconclusive and exits 2; `--allow-inconclusive` does not lower it.',
  },

  // The two `check-behaviour` adds on top of them. Both are about the PROPERTY
  // somebody wrote rather than about the machine, which is why neither is a
  // warning: a property this tool cannot read is not a defect in the model, and
  // reading it as one would file the reader's typo against their design. Both
  // make the property inconclusive and exit 2 — never absent, and never false.
  {
    code: 'verification/malformed-property',
    source: 'verification',
    severity: 'info',
    // The eight names are a HAND COPY of `PATTERNS` (`src/semantics/mc/patterns.ts`),
    // for the reason `PATTERN_NAMES` in `scripts/lib/sysprose-spec.ts` is one:
    // this module imports nothing from the semantics layer and is read by three
    // doc guards. `test/unit/semantics.mc.patterns.test.ts` asserts the copy
    // names every catalogue pattern and nothing outside it.
    when: 'A behavioural property could not be read as one: a `pattern` outside the catalogue (`absence`, `universality`, `bounded-existence`, `precedence`, `cover`, `recovery`, `existence`, `response`), a `scope` outside its five, a field the pattern needs and did not get, a `bounded-existence` with no `n`, a `--pattern` that is not `key=value`, an expression atom that parses and is not a predicate, so it yielded a number (or nothing) where the walk needed a boolean — or a `p` whose atom kind this pattern cannot observe (`recovery` reads `state` and `node` only: a `trigger` or `fires` atom holds on a step and not at a configuration, and an expression reads a store this walk does not retain, so neither yields a target set to reverse from), or a `recovery` over any scope but `globally`, which this pattern gives no meaning to.',
    hint: 'Write the property as `pattern=absence, scope=globally, p=state failsafe` — or `pattern=cover, scope=globally, p=state failsafe` to ask whether some run reaches the situation rather than whether none does — which is exactly the field set the `@SysproseVerification::PropertyPattern` carrier uses. A property nobody could read is never dropped from the run: it is inconclusive and exits 2, because a typo that silently removed a claim would look like a clean sweep.',
  },
  {
    code: 'verification/unknown-atom',
    source: 'verification',
    severity: 'info',
    when: 'A name in a property names nothing the machine has: `state X` for a state it does not declare, `trigger t` for a trigger no transition names, `fires T` for a transition with no such declared name, `node N` for no such node — or an expression reading a feature that is in no scope the walk offered. A name matching several elements lands here too, rather than resolving to whichever the walk reached first.',
    hint: 'The row lists what the machine DOES offer, so a misspelling is one line from being fixed; on an ambiguous name, write the qualified one. This is never read as "the atom is false": `absence of state failsafe` would then PASS the moment `failsafe` were misspelt, which is the loudest way this lane could print a green verdict that means nothing.',
  },

  // The two `cover` adds. `cover` is the one pattern whose negative answer is a
  // behaviour the design does not admit rather than a requirement it violates,
  // which is why the first is INFO and exits 2 — and why the second exists at
  // all: an error a reader has to ask for, added beside the first and never in
  // its place.
  {
    code: 'verification/not-covered',
    source: 'verification',
    severity: 'info',
    when: 'A `cover` property — "can this design reach the situation I name?" — found no witness over a graph the walk saw whole: no explored run enters a configuration where its `p` atom holds inside an open scope segment. It is a DECIDED absence, published under the same five conditions a `pass` is (a bound hit or an undecided guard makes the row `inconclusive` instead, and the row says the not-covered claim is not made), and it is a missing behaviour rather than a violated requirement: the run exits 2, never 1, unless `--cover-required` is given.',
    hint: 'Read the sentence as an answer, not a limit: the design as written admits no run into that situation within the printed bounds. If that situation is one the design must reach, add the transition or the trigger that gets there — or pass `--cover-required`, which makes the row exit 1 and adds `verification/cover-required` beside this line without changing the claim word. A witness that IS found prints as `covered` with the run step by step; the positive answer carries no code.',
  },
  {
    code: 'verification/specialisation-not-preserved',
    source: 'verification',
    severity: 'error',
    when: '`check-behaviour --conformance` found that a specialising `state def X :> Y` does not preserve a run of its general: over the events `Y` names, some run of `Y` (the witness trace) has no run of `X` that offers the same event labels and stands in the same active states, read off both exhaustive walks by the subset construction (SysML v2 Part 1 §7.6, Specialization). Stores and actions are not compared, and the row is never a claim that `X` refines `Y`; where either walk is cut, undecided, timed, parallel or refused the row is `inconclusive` instead, naming why.',
    hint: 'Read the witness: it is a run of the general machine, step by step, that the specialising one cannot follow. Either the specialisation redefines or shadows a step of the general (a retargeted or replaced transition, an added completion that moves the run on), or it removes what the general offers; restore the step, or accept that `X` is not usable wherever a `Y` is expected.',
  },
  {
    code: 'verification/cover-required',
    source: 'verification',
    severity: 'error',
    when: '`--cover-required` was given and a `cover` property came back `not covered`. The flag spends the exit code’s 1 on a decided absence — a behaviour the author says this design MUST admit and it does not — and this error is ADDED beside the `verification/not-covered` info line, never in its place, so a flagged run and a plain run print the same claim word and the same info finding and differ only by this error and the exit code. The flag never re-grades a row that is `inconclusive` under `verification/guard-undetermined`: on every such cover the run says `--cover-required not applied`, counts how many of the cover’s unreached states sit behind a guard over an attribute with no declared value (on which the walk took no edge), and stays at exit 2, because an answer about an unbound model parameter is not an answer about a design that violates something.',
    hint: 'The claim is still `not-covered`, not `fail`: nothing was refuted, and `verification/refuted` is never printed for a missing behaviour. Add the run the cover asks for, give the guarded attribute a value the walk can read if the row was withheld instead, or drop the flag and take exit 2 as the answer it is.',
  },
  // The guard on the two rows that stand on a run. `check-behaviour` replays
  // every `fail` and `covered` witness through the interpreter before it
  // publishes it; this is what a row that does not replay becomes.
  {
    code: 'verification/witness-not-replayed',
    source: 'verification',
    severity: 'info',
    when: 'A `check-behaviour` search found a run that breaks a property (`fail`) or reaches the situation a `cover` names (`covered`), and the interpreter, driven with that run’s events, does not take it: at some step it fires another transition, or none, or enters another state, or stands in the same state under another stack of states. Every witness is replayed through `runStateMachine` before the row stands on it — with the declaration-order tie-break resolved the witness’s way, the one choice the semantic profile leaves open, and with run-to-completion, the 64-step chase budget, the priority rule and the events all the interpreter’s own. A run the interpreter does not take refutes nothing and witnesses nothing, so the row is inconclusive and exits 2, and the witness is not printed.',
    hint: 'Nothing is claimed about the property, and nothing here is a defect in the model: the search and the interpreter disagree about one run, which is a defect in this engine. The row names the step where the two parted and what the interpreter does there instead; the Simulation tab takes the first declared transition at a tie, so it cannot follow a witness that took another branch of one. Report the model. No flag lowers this row.',
  },
  // `sysprose variability` (src/semantics/variability.ts, VARIABILITY_CODES).
  {
    code: 'verification/variability-invalid-selection',
    source: 'verification',
    severity: 'error',
    when: 'A configuration (a usage that subsets or is typed by a superset owner) selects wrongly: a name that is no variant of the point, a variant of another point, a point selected twice, or a selection of a point that is inactive because the variant that holds it is not selected (P3).',
    hint: 'Select exactly one variant of each active point, written `part :>> p = p::v;` or `part :>> p :> p::v;`.',
  },
  {
    code: 'verification/variability-constraint-violated',
    source: 'verification',
    severity: 'error',
    when: 'A complete configuration violates a selection constraint (an `assert constraint` of the owner over `p == p::v` atoms). The row names the constraint and the selection.',
    hint: 'Change the selection, or the constraint if the family rule is what is wrong.',
  },
  {
    code: 'verification/variability-partial-configuration',
    source: 'verification',
    severity: 'warning',
    when: 'A configuration leaves an active non-optional point unselected. The row says whether it completes under the selection constraints and which variants are FORCED, or which constraint blocks every completion.',
    hint: 'Select the missing points; the forced variants are the only ones that can complete it.',
  },
  {
    code: 'verification/variability-selection-not-read',
    source: 'verification',
    severity: 'info',
    when: 'A spelling in a configuration that is not read as a selection (typing, `default`/`:=`, an unqualified name, a subsetting of a non-variant, `bind`). The configuration gets no verdict while one is present.',
    hint: 'Write the selection as `part :>> p = p::v;`.',
  },
  {
    code: 'verification/variability-constraint-not-read',
    source: 'verification',
    severity: 'info',
    when: 'An `assert constraint` of a superset owner outside the supported atoms/operators (`p == p::v`; and, or, xor, implies, not ( ), parentheses), a plain `constraint` usage directly in the owner\'s body (only an `assert` clause is read), or a clause written outside the owner\'s own body — in a configuration body, a variant body, on an enclosing element or in a sibling element of it, in another nested element of the owner, in another package, or as a `require`/`assume` clause. It is treated as absent: the count becomes an upper bound and a HOLDS is qualified; a clause in a configuration body withholds that configuration\'s verdict instead, naming the configuration.',
    hint: 'Write it directly in the superset owner\'s body over `p == p::v` atoms with explicit parentheses. This is a profile limit, not a model defect: the position is legal SysML; this profile reads one variant per point.',
  },
  {
    code: 'verification/variability-flow-not-read',
    source: 'verification',
    severity: 'info',
    when: 'A flow of a variability owner has an end that does not resolve and does not start at a member of the owner, so it cannot be re-read in each configuration.',
    hint: 'Write the end through a member of the owner (`flow of F from eng.p.f to ...`).',
  },
  {
    code: 'verification/variability-owner-not-read',
    source: 'verification',
    severity: 'info',
    when: 'A superset owner the tool does not read as a variability model (a point with several variation sources, a variant with no name, duplicate variant names, or a point whose effective multiplicity admits none or several variants: its own written multiplicity, else the intersection of the declared ranges the features it subsets or redefines declare, and exactly one when nothing is declared anywhere). No analysis or verdict is given.',
    hint: 'Make the variation point one of the supported shapes. This is a profile limit, not a model defect: the multiplicity is legal SysML and this profile reads one variant per point.',
  },
  {
    code: 'verification/variability-no-variants',
    source: 'verification',
    severity: 'warning',
    when: 'A variation point with no variants (own or from its variation definition): no selection can configure it. It is left out of the formula and the analyses range over the other points.',
    hint: 'Add its variants.',
  },
  {
    code: 'verification/variability-void',
    source: 'verification',
    severity: 'warning',
    when: 'No configuration satisfies the variation structure and the selection constraints (AO10).',
    hint: 'Relax a selection constraint.',
  },
  {
    code: 'verification/variability-dead-variant',
    source: 'verification',
    severity: 'warning',
    when: 'A variant that no valid configuration selects (AO14), given the constraints read.',
    hint: 'Remove the variant or the constraint that excludes it.',
  },
  {
    code: 'verification/variability-redundant-constraint',
    source: 'verification',
    severity: 'info',
    when: 'A selection constraint of a variability family whose removal leaves the set of valid configurations unchanged (a duplicate, a tautology, or one the structure and the other constraints already imply). Said only for a complete enumeration of a non-void family whose constraints are all read; of two equivalent constraints the later is named.',
    hint: 'Delete the constraint, or keep it as documentation; nothing about the valid configurations depends on it.',
  },
  {
    code: 'verification/variability-false-optional',
    source: 'verification',
    severity: 'warning',
    when: 'An optional point `[0..1]` that is selected in every valid configuration where it is active (AO15).',
    hint: 'Make the point mandatory, or relax the constraint that forces it.',
  },
  {
    code: 'verification/variability-not-established',
    source: 'verification',
    severity: 'warning',
    when: 'The family analyses were not run: the structural enumeration exceeds the cap (1,000,000). Nothing is claimed.',
    hint: 'Split the family.',
  },
  {
    code: 'verification/variability-family',
    source: 'verification',
    severity: 'info',
    when: 'The number of valid configurations of a superset owner (AO12), exact unless constraints were not read (then an upper bound), with core and dead variants.',
    hint: 'This is a fact about the model, not a finding.',
  },
  {
    code: 'verification/variability-connection-broken',
    source: 'verification',
    severity: 'error',
    when: 'A connector of a superset owner is ill-typed (SysML v2 §7.12.1 port conformance, or no shared port definition) once the chosen variants of a valid configuration, or of a configuration usage, redefine the ports it joins. A connector already ill-typed in the superset is `connection-compatibility`\'s finding and is not repeated. A flow of the owner whose end is written through a variation point, or a flow written inside a variant, breaks the same way (FLOW BROKEN: its payload no longer conforms to the end the chosen variant gives, the variant lacks the end, or a conjugated port flips the direction of the end; SysML v2 §7.16, §7.12.3).',
    hint: 'Make the variant keep the port type (or a conforming one), or choose a different variant for that configuration.',
  },
  {
    code: 'verification/variability-configuration-violates',
    source: 'verification',
    severity: 'error',
    when: 'A constraint of a superset owner (not a selection constraint), or a requirement satisfied by a part on a path through a variation point, evaluates to false in a configuration, read with the selected variant\'s attribute values (`eng.mass` is the `mass` the chosen variant states). The message names the configuration, the constraint or requirement and the values read. A warning instead of an error when constraints that are not read might exclude that configuration. A value that cannot be read makes the configuration, and the family verdict, undecided; it is never a pass.',
    hint: 'Change the variant\'s value or the constraint, or exclude the configuration with a selection constraint.',
  },
  {
    code: 'verification/variability-behaviour',
    source: 'verification',
    severity: 'info',
    when: 'A variability owner has state machines. One line per machine: a machine no variant adds or redefines is walked once and reported for every configuration; a machine a variant brings (inside it or through its type) is walked once and reported for the configurations that select it; a variant whose machine redefines a state or transition of the machine the point has (at any depth), or several variants of different points that redefine the same machine, are read per configuration on a copy with the redefinitions overlaid (two selected variants replacing the same member differently are reported as a conflict for that configuration, nothing claimed); a variant that adds states or transitions outside a machine of its own, redefines part of one in a way not read, or subsets a machine owner is read on the superset only, and the line says so. A variant state\'s own machine that specialises a machine the point has also leaves the point\'s machine on the superset, with the reason naming the variant\'s own machine. A machine root that is itself a variant belongs to that variant: a variant state\'s own machine is reported only for the configurations that select it. Where a state variation\'s per-configuration walk cannot be built (another variant of the owner is unread or the walk budget is exceeded), its variants keep the superset-only line with the reason `the variant is itself a state of a variation state`, so nothing per-configuration is claimed. A variant that owns a whole machine redefining one the point has is read per configuration (the redefinition where it is selected, the original in the others), and so is a machine with a variation state whose variants are states (walked once per distinct choice, the other variants removed from a copy); a finding in any configuration is a warning that names the configuration. A variation state no machine holds (no element at or above it directly owns a transition) gets no reachability claim: a line says no state machine holds it, and its variants\' own states and transitions are not reported as outside a machine, because there is none to add to. A walk that is not exhaustive (a bound, an undecided guard, a construct it refuses) is inconclusive: no state is claimed reachable or unreachable.',
    hint: 'Nothing to fix by itself. Where it says "analysed on the superset only", the selection is not applied to a state machine: model the alternative behaviours as separate machines (one per variant) to have each walked per configuration. Where it says no state machine holds the variation state, no machine contains the point: put the variation state in a machine (or leave state behaviour out of it), and nothing about its reachability is claimed.',
  },
  {
    code: 'verification/variability-behaviour-dead',
    source: 'verification',
    severity: 'warning',
    when: 'A state machine a variant brings has a state that is never entered or a transition that is never enabled in an exhaustive walk (`reach`\'s). The message names the variant, how many configurations have the machine, and says the finding holds in every configuration that has it; in the others the machine does not exist.',
    hint: 'Add the missing transition or remove the state, as for `reach`; the finding is limited to the configurations that select the variant.',
  },

  /* ── round-trip oracle ── */
  {
    code: 'roundtrip/unparseable-serialization',
    source: 'import',
    severity: 'error',
    when: 'Text produced by this tool\'s own serializer does not parse back. A silent-misparse guard.',
    hint: 'Tool defect: the serializer emitted notation the grammar rejects. See docs/AGENT-AUTHORING-CAMPAIGN.md "Open defects".',
  },

  /* ── the app's own check rows (`src/ui/checks.ts`) ──
   *
   * These are findings about a CHECK, not about a line of a file: the size of a
   * model, a check that cannot run here, a result narrowed to the selection.
   * There is no span of source text for them, so they are the one family whose
   * catalogue entries document an ABSENCE of `range` — the range rule is
   * narrowed for this source alone (see docs/AGENT-AUTHORING-CAMPAIGN.md §2).
   * They are here because automation reads them off the same Checks surface as
   * every other finding, and branches on their codes the same way; the closed
   * set is `CHECK_META_CODES` (`src/ui/checks.ts`), pinned to this family by
   * test/unit/diagnostic-codes.test.ts.
   */
  {
    code: 'checks/command-note',
    source: 'checks',
    severity: 'info',
    when: 'A solver check that cannot run in the page left a file or element name out of its copyable command, because the name has characters a terminal could read as commands, so the row says what the stand-in stands for.',
    hint: 'Save the file under the plain name the command uses, or replace `<qualified name>` with the element it names — the note names which.',
  },
  {
    code: 'checks/degraded',
    source: 'checks',
    severity: 'warning',
    when: 'A reach or check-behaviour run was judged over a model that does not count as loading cleanly: a text a file of it can hold (what Save writes, or what Export ▾ SysML writes) has syntax errors, or validation finds errors on the user\u2019s elements of the live model or of the model a text parses to, or the model cannot be written as text — so the same command exits 1 (reach) or 2 (check-behaviour) in a terminal. It is also raised, with its own message and no terminal exit code, when a text parses cleanly but to a model other than the one on screen (written back from its parse it reads otherwise: a field written back as typed closed its owner, added a declaration or turned the rest of its line into a comment), so a terminal given that file checks the other model; when validation of the model failed with an internal error; and when whether the text loads could not be checked (the background worker could not \u2014 it failed, stopped, could not load the standard library or said nothing for a minute \u2014 or the page has no worker and no standard library has loaded there). A text into which the serializer wrote, as typed, a value the grammar cannot read where it stands is not parsed: the row says how many such values it found.',
    hint: 'Fix the syntax or validation errors the row counts, or open Export ▾ SysML and save the text it writes. A text that parses to another model holds a field written back as typed (a value, a type) that reaches past its own declaration: fix that field. When the load could not be checked, run the check again, or the command in a terminal; after a standard-library load failure, reload the page first. Nothing is judged over half a model.',
  },
  {
    code: 'checks/internal-error',
    source: 'checks',
    severity: 'error',
    when: 'A palette check threw instead of returning a verdict, so the failure is reported rather than read as a pass.',
    hint: 'This is a tool defect, not a verdict on the model. Report it with the model that triggered it.',
  },
  {
    code: 'checks/not-here',
    source: 'checks',
    severity: 'info',
    when: 'A solver-backed check (verify, consistency, bounds, refine, fault-tree) cannot run in the page, because it is not cross-origin-isolated (the hosted site; the local dev and preview servers are) or because z3 did not start there, so the row is the terminal command to run instead of a verdict.',
    hint: 'Copy the command and run it in a terminal, or open the app on a cross-origin-isolated page where z3 can load.',
  },
  {
    code: 'checks/not-walked',
    source: 'checks',
    severity: 'info',
    when: 'A state belongs to no state machine the reach walk covered, listed so it is not mistaken for a walked, reachable state.',
    hint: 'Move the state into the machine that should contain it, or select that machine and re-run the walk. Nothing is claimed about a state the walk did not cover.',
  },
  {
    code: 'checks/pick-machine',
    source: 'checks',
    severity: 'info',
    when: 'A check-behaviour run could not tell which state machine the selection names — the selection is not a machine, or it holds several — so the machines a person can pick are listed. A `state def` that owns no transition, sits in no machine and carries a property is listed beside them, and counts as one of what a selection holds: it is no machine, but selected, its properties are reported as not checked, and nothing else reports them. A selection inside such a definition lists it (where such definitions nest, the outermost that carries a property), unless it is inside a machine written in it, which it then lists, since that machine reports what the definitions inside it carry; a selection inside one that carries nothing lists the machines written inside it; and the run of the definition itself lists the machines written inside it, which their own selection checks. With nothing selected, the rows list what carries a property, machines and such definitions alike, and every machine only when nothing in the file carries one.',
    hint: 'Select one of the machines the row names (or a state inside it) and re-run, or name it with `--element <qualified name>` in a terminal. A row that names a definition that is no machine reports its properties as not checked: put each carrier on the machine or the state it is about, or give the definition the transitions that make it a machine.',
  },
  {
    code: 'checks/scoped',
    source: 'checks',
    severity: 'info',
    when: 'A contracts or obligations run narrowed to the selected element and what it contains, as `--element` narrows it in a terminal.',
    hint: 'Nothing to repair: the row records the scope the result covers. Clear the selection to cover the whole model.',
  },
  {
    code: 'checks/whole-model',
    source: 'checks',
    severity: 'info',
    when: 'A contracts or obligations run covers the whole model because there is nothing to narrow to — no selection, a bundled library element, or an element that can hold no contract or obligation — and the message says which.',
    hint: 'Select a package or definition to narrow the report, or read the figure as the whole model\'s; the message names the reason it could not narrow.',
  },
] as const satisfies readonly DiagnosticCode[];

/** Every catalogue entry, in documentation order. */
export const DIAGNOSTIC_CODES: readonly DiagnosticCode[] = CODES;

/** Union of every valid code string. */
export type KnownDiagnosticCode = (typeof CODES)[number]['code'];

const BY_CODE = new Map<string, DiagnosticCode>(CODES.map((c) => [c.code, c]));

/** Look up a catalogue entry. */
export function diagnosticCode(code: string): DiagnosticCode | undefined {
  return BY_CODE.get(code);
}

/** Is `code` in the catalogue? */
export function isKnownCode(code: string): boolean {
  return BY_CODE.has(code);
}

/**
 * The sentence the mapper emits for an accepter whose trigger kind this tool
 * does not read (`accept at …`, `accept when …`). The kind-specific reason is
 * the const the catalogue entry's `when` clause uses too, so the runtime
 * diagnostic and `docs/DIAGNOSTIC-CODES.md` cannot come to say different
 * things; the hint is the entry's, with `{found}` the kind.
 */
export function acceptTriggerKindFence(kind: 'at' | 'when'): string {
  return `The accepter \`accept ${kind} …\` is refused: ${TRIGGER_KIND_REASON}. The accept is not mapped.`;
}

/**
 * Codes of a legal statement that is not read and that every verdict over the model would have to take into account: a
 * negated assertion says what must not hold, so a run without it could call a model consistent that it contradicts. The load
 * is no error of the author's, and no check gives a verdict over it all the same.
 */
const HOLDS_BACK: ReadonlySet<string> = new Set(['mapper/negated-assert-unread']);

/** Does this finding of a load leave no verdict over the model: an error, or a statement that would change one and is not read? */
export function holdsBackVerdicts(d: { severity: string; code?: string }): boolean {
  return d.severity === 'error' || (d.code !== undefined && HOLDS_BACK.has(d.code));
}

/** Is this finding about a statement that is legal, not read, and that a verdict would have to take into account? */
export function notReadByAnyVerdict(d: { code?: string }): boolean {
  return d.code !== undefined && HOLDS_BACK.has(d.code);
}

/**
 * Render a code's hint, substituting `{found}` and `{expected}`.
 * Unfilled placeholders are dropped rather than shown to the reader.
 */
export function renderHint(
  code: string,
  subs: { found?: string; expected?: readonly string[] } = {},
): string | undefined {
  const entry = BY_CODE.get(code);
  if (!entry) return undefined;
  const found = subs.found ? `\`${subs.found}\`` : '';
  const expected =
    subs.expected && subs.expected.length > 0
      ? subs.expected.map((e) => `\`${e}\``).join(' or ')
      : '';
  return entry.hint
    .replace(/\{found\}/g, found)
    .replace(/\{expected\}/g, expected)
    .replace(/\s{2,}/g, ' ')
    // Only tidy a space before punctuation that ENDS a clause — never inside a
    // token like ".sysml", which an earlier version of this rule mangled.
    .replace(/\s+([.,])(?=\s|$)/g, '$1')
    .trim();
}

/* ───────────────────── Chevrotain / Langium classification ───────────────── */

/** Keywords that introduce a definition; seeing one out of place is diagnostic. */
const DEF_KEYWORDS = new Set(['def']);

/**
 * Refine a parser error using the tokens AROUND it.
 *
 * Chevrotain reports where parsing STOPPED, which for the two commonest agent
 * mistakes is one token past the actual error: `blok def Vehicle;` is reported
 * as "expecting '}' but found 'def'", and the obvious repair suggested by that
 * message — insert a brace — makes the file worse. The previous token is what
 * the agent got wrong, so this looks at it.
 *
 * Returns a refined `{code, found, hintFound}` or `undefined` to keep the
 * default classification.
 */
export function refineParserError(
  defaultCode: string,
  found: string | undefined,
  previous: string | undefined,
  sourceLine?: string,
  /**
   * Chevrotain token-type names for the two tokens (`'ID'` for an identifier,
   * the keyword itself for a keyword). Taken from the lexer rather than guessed
   * from the spelling, so the grammar stays the single source of truth about
   * what is a keyword.
   */
  kinds?: { found?: string; previous?: string },
): { code: string; found: string } | undefined {
  // `off -> on;` — the bare transition shorthand. The parser stops at the `;`,
  // several tokens past the `->`, so the token pair alone cannot see it; the
  // line can. Checked first because it is the most specific signal.
  if (sourceLine !== undefined && sourceLine.includes('->') && !/\btransition\b/.test(sourceLine)) {
    return { code: 'parse/bare-transition-arrow', found: '->' };
  }
  if (found === undefined) return undefined;
  // `blok def Vehicle;` — an unknown word immediately before `def`. The unknown
  // word is the mistake, not the `def` the parser tripped on.
  if (DEF_KEYWORDS.has(found) && previous !== undefined && /^[A-Za-z_]\w*$/.test(previous)) {
    return { code: 'parse/unknown-keyword', found: previous };
  }
  // `def part Vehicle;` — `def` where a declaration should start, with no
  // identifier before it: the keywords are the right ones in the wrong order.
  if (DEF_KEYWORDS.has(found)) {
    return { code: 'parse/keyword-order', found };
  }
  // `blok q : T;` — an unknown word leading a declaration with no `def` after
  // it to give the game away. Both tokens must be IDENTIFIERS (a grammar
  // keyword is never the mistake here), and the unknown word must be the first
  // WHOLE word written on the line the parser stopped on. That line test is
  // what separates this from a missing semicolon (`part a` / `part b;`: the
  // line starts with `part`, not with `a`) and from the tail of a qualified
  // name (`A::B c;`: the line starts with `A::B`, not with `B`).
  //
  // "Whole word" is load-bearing, not pedantry: a raw prefix test also matched
  // `Mass::M m;` — where the tail segment `M` happens to spell the start of
  // `Mass` — and reported the author's own type name as a misspelled keyword.
  // The qualified-name case only ever looked safe because the examples were
  // alphabetically lucky.
  if (kinds?.found === 'ID' && kinds?.previous === 'ID' && previous !== undefined) {
    const line = sourceLine?.trimStart();
    const rest = line?.startsWith(previous) === true ? line.slice(previous.length) : undefined;
    if (rest !== undefined && !/^[\w:]/.test(rest)) {
      return { code: 'parse/unknown-keyword', found: previous };
    }
  }
  return defaultCode === 'parse/error' ? undefined : undefined;
}

/**
 * Map a Chevrotain recognition-exception class to a catalogue code.
 * `name` values come from chevrotain's exception constructors.
 */
export function codeForParserError(name: string | undefined): string {
  switch (name) {
    case 'MismatchedTokenException':
      return 'parse/mismatched-token';
    case 'NoViableAltException':
      return 'parse/no-viable-alt';
    case 'EarlyExitException':
      return 'parse/early-exit';
    case 'NotAllInputParsedException':
      return 'parse/not-all-input-parsed';
    default:
      return 'parse/error';
  }
}

/**
 * Recover the expected-token list from a Langium/Chevrotain error message.
 *
 * Langium's `LangiumParserErrorMessageProvider` formats mismatches as
 * ``Expecting keyword ';' but found `port`.`` / ``Expecting token of type 'ID' …``
 * / ``Expecting end of file but found `}`.`` — the structured `expected` token
 * type is not on the exception, so this is the only place it survives. Returns
 * `[]` when the message does not follow the pattern (never throws).
 */
export function expectedFromMessage(message: string): string[] {
  const kw = /Expecting keyword '([^']+)'/.exec(message);
  if (kw) return [kw[1]];
  const label = /Expecting `([^`]+)`/.exec(message);
  if (label) return [label[1]];
  const tokenType = /Expecting token of type '([^']+)'/.exec(message);
  if (tokenType) return [tokenType[1]];
  if (/Expecting end of file/.test(message)) return ['<end of file>'];
  // `NoViableAltException` lists alternatives as: expecting one of these possible Token sequences:
  const alts = [...message.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim()).filter(Boolean);
  return alts.length > 0 ? [...new Set(alts)] : [];
}

/** The token text a parser error points at, if the message carries one. */
export function foundFromMessage(message: string): string | undefined {
  const m = /but found `([^`]*)`/.exec(message);
  return m ? m[1] : undefined;
}
