/**
 * A part of two types that each have a port of one name: what another name says of it is read through a copy, which is made once. Made a
 * second time it ended the whole command.
 */
import { expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { verifyModel } from '../../src/api/verification';

const MODEL = `package One { private import ScalarValues::*;
  port def Socket { attribute voltage : Real default = 52.0; } part def Lamp { port in1 : Socket; }
  part def Boat { attribute g : Real default = 6.0; part lamp : Lamp; part two : Lamp { port :>> in1 { attribute :>> voltage default = 26.0; } } ref port r0 : Socket = two.in1; part given : Lamp = lamp; attribute h : Real; bind h = r0.voltage; }
  part b1 : Boat; part b2 : Boat { attribute :>> g = 17.0; attribute a2 : Real = b1.r0.voltage; constraint k2 { b1.r0.voltage == 26 } attribute a3 : Real = b1.h; } }
package Two { private import ScalarValues::*;
  port def Socket { attribute voltage : Real default = 48.0; } part def Lamp { port in1 : Socket { attribute :>> voltage default = 8.0; } }
  part def L0 :> Lamp { port :>> in1 { attribute :>> voltage = 17.0; } } part def L1 :> Lamp { port :>> in1 { } }
  part def Boat { attribute g : Real default = 7.0; part lamp : L0, L1; part two : Lamp { } ref port r0 : Socket = lamp.in1 ?? two.in1; ref part r1 : Lamp = two as Lamp; }
  part b1 : Boat; part b2 : Boat { bind r0 = two.in1; constraint q0 { lamp.in1.voltage >= 36.0 } constraint q1 { two.in1.voltage <= 17.0 } } }`;

it('gives an answer for each requirement of both packages', async () => {
  const { model, report } = await loadModelText(MODEL);
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(JSON.stringify(report.diagnostics)).not.toContain('failure of this tool');
  const result = JSON.stringify(await verifyModel(model!));
  expect(result).not.toContain('failure of this tool');
  for (const name of ['One::b2::k2', 'Two::b2::q0', 'Two::b2::q1']) expect(result).toContain(name);
}, 60_000);
