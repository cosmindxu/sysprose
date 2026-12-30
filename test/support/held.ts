import { read } from './four-readers';

/** The rows of the constraints named so whose answer contradicts the name, and those the check itself leaves undecided. */
export async function held(body: string): Promise<{ wrong: string[]; undecided: string[]; rows: number }> {
  const { rows } = await read(body);
  const out = { wrong: [] as string[], undecided: [] as string[], rows: 0 };
  for (const [row, said] of rows) {
    const want = /_([TFU])(?: in .*)?$/.exec(row)?.[1] ?? / in .*_([TFU])$/.exec(row)?.[1];
    if (want === undefined) continue;
    out.rows++;
    if ([...said].some((t) => t !== '-' && t !== want)) out.wrong.push(`${row} ${said}`);
    else if (want !== 'U' && said[0] === '-') out.undecided.push(row);
  }
  return out;
}
