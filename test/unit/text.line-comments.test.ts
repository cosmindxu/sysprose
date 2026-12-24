import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { serializeUserModelSignals } from '../../src/text/health';

/** The `//` comments of a file were hidden from the parser and gone from every save: 144 of them from the drone model. */
const save = async (text: string) => {
  const { model, report } = await loadModelText(text, { library: 'none' });
  return { text: serializeUserModelSignals(model!).text, said: report.diagnostics.filter((d) => d.code === 'mapper/comment-not-kept'), model: model! };
};

describe('`//` comments are kept beside the declarations they stand by', () => {
  it('above, behind, at the end of a body, in an empty one, and around the file', async () => {
    const text = `// header
package P {
    // above A
    part def A; // behind A
    //* a long
      note */
    part def B {
        // only a comment
    }
    part def C {
        attribute x; // x's
        // at the end of C
    }
    constraint def K {
        // why
        1 > 0
    }
}
// tail`;
    const once = await save(text);
    expect(once.said).toEqual([]);
    expect(once.text.trimEnd()).toBe(text);
  });

  it('go with their declaration when it is moved or removed', async () => {
    const { model } = await save('package P {\n// about A\npart def A;\n// about B\npart def B;\n}');
    model.remove(model.all().find((e) => e.declaredName === 'A')!.id);
    const text = serializeUserModelSignals(model).text;
    expect(text).toContain('// about B');
    expect(text).not.toContain('// about A');
  });

  it('one inside a statement goes on the line above it', async () => {
    const inside = await save('package P {\n  part def A;\n  part e // why\n    : A;\n  part f { // first\n    attribute a = // half\n      1;\n  }\n}');
    expect(inside.said).toEqual([]);
    expect(inside.text).toMatch(/\/\/ why\n\s*part e : A;/);
    expect(inside.text).toMatch(/\/\/ half\n\s*attribute a = 1;/);
    // One in a value kept as its own text is written with the value, once.
    const value = await save('package P {\n  attribute s [*] = ( //* ... */ );\n}');
    expect(value.text.match(/\/\/\* \.\.\. \*\//g)).toHaveLength(1);
    expect((await save(value.text)).text).toBe(value.text);
    const again = await save(inside.text);
    expect(again.text).toBe(inside.text);
  });

  it('one in a file with a syntax error is said not to be kept', async () => {
    expect((await save('package P {\n  // one\n  part /* x */ def A;\n}')).said).toHaveLength(1);
  });

  it('a note Save wrote for a statement it left out is not kept as a comment', async () => {
    expect((await save('package P {\n  // Not saved: a binding whose end no name reaches.\n  part def A;\n}')).text).not.toContain('Not saved');
  });

  it('the body of a flow is kept', async () => {
    const { text } = await save('package P { part def A { out item o; in item i; } part a : A; part b : A; flow f from a.o to b.i { doc /* carried */ } }');
    expect(text).toMatch(/flow f from a\.o to b\.i \{\s*doc \/\* carried \*\/\s*\}/);
  });
});
