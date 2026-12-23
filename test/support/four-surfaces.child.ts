/** One of the processes of `surfacesOfAll` (`./four-surfaces`): reads the models it is dealt, and tells what they came to. */
import { tellSurfaces } from './four-surfaces';

const rows: Awaited<ReturnType<typeof tellSurfaces>>['rows'] = [];
const send = (m: unknown): Promise<void> => new Promise((done) => { process.send!(m, () => done()); });

process.on('message', (deal: (readonly [string, string])[]) => {
  void (async () => {
    try {
      if (deal.length > 0) {
        rows.push(...(await tellSurfaces(deal)).rows);
        await send({ ready: true });
        return;
      }
      // The notes and counts are kept over every deal; no model is read again.
      await send({ told: { ...(await tellSurfaces([])), rows } });
      process.exit(0);
    } catch (e) {
      await send({ failed: e instanceof Error ? (e.stack ?? e.message) : String(e) });
      process.exit(1);
    }
  })();
});
void send({ ready: true });
