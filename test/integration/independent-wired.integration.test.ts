/** What every command says of things of which something is said from around them, over random models, against what the text says of them. */
import { it } from 'vitest';
import { compareWired } from '../support/compared/wired-answers';
import { holdTo } from '../support/compared/held-to';

it('no command says of a part what something said of it from elsewhere makes otherwise, and each of these is read of it or told as not read', async () => {
  await holdTo('said from around', 4, compareWired, { comparisons: 60, definite: 20 });
}, 600_000);
