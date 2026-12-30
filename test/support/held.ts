import { read } from './four-readers';

/** The rows of the constraints named so whose answer contradicts the name, and those the check itself leaves undecided. */
export async function held(body: string): Promise<{ wrong: string[]; undecided: string[]; rows: number }> {
  const { rows, checked } = await read(body);
  // Of a part the check has no row for, it says what it says of the type.
  const checkOf = (row: string, said: string): string => (checked.has(row) ? said[0]! : (rows.get(row.replace(/ in .*$/, ''))?.[0] ?? '-'));
  const out = { wrong: [] as string[], undecided: [] as string[], rows: 0 };
  for (const [row, said] of rows) {
    const want = /_([TFU])(?: in .*)?$/.exec(row)?.[1] ?? / in .*_([TFU])$/.exec(row)?.[1];
    if (want === undefined) continue;
    out.rows++;
    if ([...said].some((t) => t !== '-' && t !== want)) out.wrong.push(`${row} ${said}`);
    else if (want !== 'U' && checkOf(row, said) === '-') out.undecided.push(row);
  }
  return out;
}
