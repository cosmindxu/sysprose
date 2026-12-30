/** What every command says of linked parts, over random models, against what the text says of them. */
import { it } from 'vitest';
import { compareLinkedParts } from '../support/compared/linked-answers';
import { holdTo } from '../support/compared/held-to';

it('no command says of linked parts what is not so', async () => {
  await holdTo('linked parts', 4, compareLinkedParts, { comparisons: 60, definite: 30 });
}, 600_000);
