/**
 * `name-looks-alike`: a name that reads as another one. A warning, and no question of the language: any letter may stand in a
 * quoted name (KerML §8.2.2.3), and two names are one only when their characters are.
 *
 * Three ways, one reading ({@link skeleton}: the name as an eye takes it in):
 *  - characters with no shape of their own: those that turn the direction of the text, and those of no width. `'a<U+202E>b'`
 *    shows other than it is stored. The two joiners are letters of Arabic, Indic and other scripts, and hold an emoji
 *    together: there they are meant;
 *  - a word that mixes Latin letters with Cyrillic or Greek ones of the same shape (`Pump` with a Cyrillic `р`);
 *  - two names of the model that look the same and are not.
 *
 * Only letters whose shape IS a Latin one's count. The Greek of formulas is no look-alike: `Δt`, `μF`, `Ω`, `η`, and `ρ` and `ν`
 * too, which stand beside `p` and `v` in many a model and are told apart.
 */
import type { ElementRecord, Model } from '@core/index';
import type { Diagnostic, ValidationRule } from './types';
import { isUserElement, qualifiedLabel } from './rules-structure';

/** Characters that turn the direction of the text or show nothing. */
const UNSEEN = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
/** The zero-width joiners, and what they are written between on purpose. */
const JOINERS = /[\u200c\u200d]/g;
const JOINED =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Extended_Pictographic}]/u;

const pairs = (letters: string, latin: string): Array<[string, string]> => [...letters].map((c, i) => [c, [...latin][i]!]);
/** Letters of another script with the shape of a Latin one. */
const SAME_SHAPE: ReadonlyMap<string, string> = new Map([
  // Cyrillic
  ...pairs('АВЕКМНОРСТУХІЈЅҮԌԚԜ', 'ABEKMHOPCTYXIJSYGQW'),
  ...pairs('аеорсухіјѕһԁԛԝӏ', 'aeopcyxijshdqwl'),
  // Greek
  ...pairs('ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο', 'ABEZHIKMNOPTYXo'),
]);

/** The letters of `name` that are not what they look like, and the characters of it that show nothing. */
function oddities(name: string): { unseen: string[]; shaped: string[] } {
  const joinersMeant = JOINED.test(name);
  const unseen = (name.match(UNSEEN) ?? []).filter((c) => !(joinersMeant && c.match(JOINERS)));
  const shaped = (name.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [])
    .filter((word) => /\p{Script=Latin}/u.test(word))
    .flatMap((word) => [...word].filter((c) => SAME_SHAPE.has(c)));
  return { unseen: [...new Set(unseen)], shaped: [...new Set(shaped)] };
}

/** The name as an eye takes it in: what shows nothing left out, each letter as the Latin one of its shape, full-width letters as plain ones. */
function skeleton(name: string): string {
  const seen = name.replace(UNSEEN, '').normalize('NFC');
  return [...seen].map((c) => SAME_SHAPE.get(c) ?? (c >= '\uff01' && c <= '\uff5e' ? c.normalize('NFKC') : c)).join('');
}

const codePoint = (c: string): string => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
/** The name with what shows nothing written out: the message must not be turned round by it. */
const spelledOut = (name: string): string => name.replace(UNSEEN, (c) => `<${codePoint(c)}>`);

export const nameLooksAlike: ValidationRule = {
  id: 'name-looks-alike',
  description: 'A name has characters that show nothing, or letters of another script that look Latin, or looks the same as another name of the model.',
  severity: 'warning',
  run(model: Model) {
    const out: Diagnostic[] = [];
    const say = (el: ElementRecord, message: string): void => {
      out.push({ id: `name-looks-alike#${out.length}`, ruleId: 'name-looks-alike', severity: 'warning', message, elementId: el.id });
    };
    /** For each look, the names that have it, each with the first element of that name. */
    const looks = new Map<string, Map<string, ElementRecord>>();
    for (const el of model.userAll()) {
      if (!isUserElement(el)) continue;
      for (const name of new Set([el.declaredName, el.declaredShortName])) {
        if (typeof name !== 'string' || name === '') continue;
        const look = skeleton(name);
        const names = looks.get(look) ?? new Map<string, ElementRecord>();
        if (!looks.has(look)) looks.set(look, names);
        if (!names.has(name)) names.set(name, el);
        // Letters of plain ASCII alone, most names: nothing odd in them.
        if (look === name) continue;
        const { unseen, shaped } = oddities(name);
        if (unseen.length > 0) {
          say(el, `The name "${spelledOut(name)}" holds ${unseen.length === 1 ? 'a character that shows' : 'characters that show'} nothing or turn the text round: ${unseen.map(codePoint).join(', ')}. The name can look like another one.`);
        }
        if (shaped.length > 0) {
          say(el, `The name "${spelledOut(name)}" mixes Latin letters with others of the same shape: ${shaped.map((c) => `${codePoint(c)} looks like ${SAME_SHAPE.get(c)}`).join(', ')}. Typed with Latin letters alone, it is another name.`);
        }
      }
    }
    for (const names of looks.values()) {
      if (names.size < 2) continue;
      const [[first, one], ...others] = [...names];
      for (const [name, el] of others) {
        const differ = [...new Set([...name, ...first!])].filter((c) => !(name.includes(c) && first!.includes(c)) && c > '\u007f').map(codePoint);
        say(el, `The names "${spelledOut(name)}" and "${spelledOut(first!)}" (${qualifiedLabel(model, one!)}) look the same and are two names${differ.length > 0 ? `: ${differ.join(', ')} in one of them` : ''}.`);
      }
    }
    return out;
  },
};
