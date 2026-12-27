/**
 * The readers and generators of test/support/independent share nothing with the tool: they are what the tool is held to, and
 * one that called the tool would agree with its faults. Each file there may import only from beside itself.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const folder = resolve(process.cwd(), 'test/support/independent');
const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]?[jt]sx?$/.test(f));
/** Every module a text names, with `import`, `export … from`, `import()` or `require()`. */
const modulesOf = (text: string): string[] => ts.preProcessFile(text, true, true).importedFiles.map((f) => f.fileName);
const outside = (text: string): string[] => modulesOf(text).filter((m) => !/^\.\/[\w-]+$/.test(m));

describe('the independent readers', () => {
  it('are there', () => expect(files.length).toBeGreaterThanOrEqual(9));

  it.each(files)('%s imports nothing from the tool', (file) => {
    const text = readFileSync(resolve(folder, file), 'utf8');
    expect(outside(text)).toEqual([]);
    expect(text, 'the header says so').toMatch(/^\/\*\*[\s\S]*?(NEVER import|Nothing in this folder may import)[\s*]+from[\s*]+`src\//m);
    expect(text, 'no path of one machine').not.toMatch(/\/(home|tmp|Users|media)\//);
  });

  it('the check sees each way to import the tool', () => {
    for (const line of ["import { x } from '../../../src/semantics/solver';", "export * from '@semantics/index';", "await import('../../../src/core')", "import '@core/index';", "const a = require('../compared/compared');"]) expect(outside(line), line).toHaveLength(1);
    expect(outside("import { Draw } from './draw';")).toEqual([]);
  });
});
