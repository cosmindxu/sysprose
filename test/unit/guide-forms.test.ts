/**
 * The user guide's sections on formulas and rules written once, on lists, and on the ends of an interface: each example gives the
 * lines quoted under it, and each row of their tables is what the tool says of a model.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadModelText } from '../../src/text/load';

const GUIDE = readFileSync(resolve(process.cwd(), 'docs/USER-GUIDE.md'), 'utf8');
const TITLES = [
  'A formula with a name: calling a calculation',
  'A rule with a name: constraints with parameters',
  'A formula over several parts: `sum` and lists',
  'A value through a connection: the ends of an interface',
];
const sectionOf = (title: string): string => GUIDE.split(`\n### ${title}\n`)[1]!.split('\n### ')[0]!;
const plain = (text: string): string => text.replace(/`/g, '');

/** The first column of the tables, and a part body the tool says it of. */
const SAID_OF: Readonly<Record<string, string>> = {
  '`w` is a LengthValue and `2 [kg]` is a quantity of another kind': 'constraint c { Area(2 [kg], 1 [m]) > 5 [m**2] }',
  'it puts a plain number beside a quantity': 'constraint c { Longer(1 [m]) > 5 [m] }',
  '`h` has no value': 'constraint c { Area(2 [m]) > 5 [m**2] }',
  'its body does not read `z`': 'constraint c { Same(1 [m], 2 [m]) > 5 [m] }',
  'it has steps of its own': 'constraint c { Stepped(1 [m]) > 5 [m] }',
  'it calls itself': 'constraint c { Again(1 [m]) > 5 [m] }',
  '`wheel.hub` has no value': 'constraint c : Fits { in inner = wheel.hub; in outer = wheel.rim; }',
  '`fits.outer` has no value': 'constraint fits : Fits { in inner = wheel.rim; }',
  '`outer` is a LengthValue and `2` is a plain number': 'constraint c : Fits { in inner = wheel.rim; in outer = 2; }',
  "parameter `outer` is its 1st, and KerML binds it to Fits's 1st parameter `inner`": 'constraint c : Fits { in outer = wheel.rim; in inner = disc.diameter; }',
  '`mass` is given by itself': 'constraint c : Heavy { in mass = mass; }',
  'it has two bodies, and both hold': 'constraint c : Fits { in inner = disc.diameter; in outer = wheel.rim; inner > outer }',
  '`wheels` has no fixed count, such as `[4]`': 'part wheels : Wheel[*]; constraint c { sum(wheels.mass) <= 100 [kg] }',
  'there may be no `spare`': 'part spare : Wheel[0..1]; constraint c { sum((wheel.mass, spare.mass)) <= 100 [kg] }',
  '`left` is one of `wheels` and says something of its own, so they need not be alike': 'part wheels : Wheel[2]; part left :> wheels { attribute :>> mass = 12 [kg]; } constraint c { sum(wheels.mass) <= 100 [kg] }',
  '`seats.mass` has no value': 'part seats : Seat[2]; constraint c { sum(seats.mass) <= 100 [kg] }',
  'the name is not imported here': 'part wheels : Wheel[2]; constraint c { wheels->forAll { in w : Wheel; w.mass <= 100 [kg] } }',
};
const DEFINITIONS = `private import ScalarValues::*; private import ISQ::*; private import SI::*; private import NumericalFunctions::sum;
  calc def Area { in w : LengthValue; in h : LengthValue; return a : AreaValue = w * h; }
  calc def Longer { in x : LengthValue; return a : LengthValue = x + 1; }
  calc def Same { in x : LengthValue; in z : LengthValue; return a : LengthValue = x; }
  calc def Stepped { in x : LengthValue; attribute y : LengthValue = 2 * x; return a : LengthValue = y; }
  calc def Again { in x : LengthValue; return a : LengthValue = Again(x); }
  constraint def Fits { in inner : LengthValue; in outer : LengthValue; inner < outer }
  constraint def Heavy { in mass : MassValue; mass <= 100 [kg] }
  part def Disc { attribute diameter : LengthValue = 320 [mm]; }
  part def Wheel { attribute rim : LengthValue = 400 [mm]; attribute hub : LengthValue; attribute mass : MassValue default = 10 [kg]; }
  part def Seat { attribute mass : MassValue; }
  part def Car { part disc : Disc; part wheel : Wheel; attribute mass : MassValue = 90 [kg]; }`;

describe('the guide on the forms a relation can be written in', () => {
  it.each(TITLES)('%s: the example gives the lines quoted under it', async (title) => {
    const section = sectionOf(title);
    const example = /```sysml\n([\s\S]*?)```/.exec(section)![1]!;
    const quoted = /\n```\n([\s\S]*?)```/.exec(section.replace(/```sysml\n[\s\S]*?```/, ''))![1]!.trim().split('\n');
    const said = (await loadModelText(example)).report.diagnostics.map((d) => d.message);
    expect(quoted.filter((line) => !said.some((s) => s.includes(line)))).toEqual([]);
  });

  it('each row of their tables is what the tool says of a model', async () => {
    const rows = TITLES.flatMap((t) => [...sectionOf(t).matchAll(/^\| (.+?) \| .+ \|$/gm)].map((m) => m[1]!)).filter((c) => c !== 'The message says');
    expect(rows.filter((r) => SAID_OF[r] === undefined)).toEqual([]);
    const wrong: string[] = [];
    const parts = rows.map((r, i) => `part car${i} : Car { ${SAID_OF[r]} }`);
    const { report, model } = await loadModelText(`package G { ${DEFINITIONS}\n${parts.join('\n')} }`);
    for (const [i, row] of rows.entries()) {
      const said = report.diagnostics.filter((d) => d.elementId !== undefined && model!.qualifiedName(d.elementId).startsWith(`G::car${i}::`)).map((d) => d.message);
      if (!said.some((s) => plain(s).includes(plain(row)))) wrong.push(`${row} | ${said.join(' / ')}`);
    }
    expect(wrong).toEqual([]);
  });
});
