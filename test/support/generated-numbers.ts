/** Exact fractions, and the few units the drawn models use: arithmetic of its own for the reference of ./generated-models. */

export interface Frac { n: bigint; d: bigint }

export function frac(n: bigint, d = 1n): Frac {
  let [a, b] = [n < 0n ? -n : n, d < 0n ? -d : d];
  while (b !== 0n) [a, b] = [b, a % b];
  const by = d < 0n ? -a : a;
  return by === 0n ? { n, d } : { n: n / by, d: d / by };
}
export const add = (a: Frac, b: Frac): Frac => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const neg = (a: Frac): Frac => ({ n: -a.n, d: a.d });
export const sub = (a: Frac, b: Frac): Frac => add(a, neg(b));
export const mul = (a: Frac, b: Frac): Frac => frac(a.n * b.n, a.d * b.d);
export const div = (a: Frac, b: Frac): Frac => frac(a.n * b.d, a.d * b.n);
/** The remainder of two numbers that are not negative. */
export const rem = (a: Frac, b: Frac): Frac => frac((a.n * b.d) % (b.n * a.d), a.d * b.d);
export const cmp = (a: Frac, b: Frac): number => {
  const d = a.n * b.d - b.n * a.d;
  return d < 0n ? -1 : d > 0n ? 1 : 0;
};
/** A decimal as the text writes it. */
export function num(text: string): Frac {
  const [plain, power = '0'] = text.split('e');
  const [whole, part = ''] = plain!.split('.');
  const shift = Number(power) - part.length;
  return shift < 0 ? frac(BigInt(whole! + part), 10n ** BigInt(-shift)) : frac(BigInt(whole! + part) * 10n ** BigInt(shift));
}

/** Exponents of mass, length, time and temperature. */
export type Dim = readonly number[];
export interface Unit { dim: Dim; factor: Frac; offset: Frac }

const unit = (dim: Dim, n: bigint, d = 1n, offset = '0'): Unit => ({ dim, factor: frac(n, d), offset: num(offset) });
const [MASS, LENGTH, TIME, HEAT, POWER, ENERGY, SPEED] = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [1, 2, -3, 0], [1, 2, -2, 0], [0, 1, -1, 0]];
export const UNITS: Record<string, Unit> = {
  kg: unit(MASS!, 1n), g: unit(MASS!, 1n, 1000n),
  m: unit(LENGTH!, 1n), km: unit(LENGTH!, 1000n),
  s: unit(TIME!, 1n), min: unit(TIME!, 60n), h: unit(TIME!, 3600n),
  K: unit(HEAT!, 1n), '°C': unit(HEAT!, 1n, 1n, '273.15'),
  W: unit(POWER!, 1n), kW: unit(POWER!, 1000n),
  J: unit(ENERGY!, 1n), 'kW*h': unit(ENERGY!, 3600000n),
  'm/s': unit(SPEED!, 1n), 'km/h': unit(SPEED!, 5n, 18n),
};

export type Kind = 'Real' | 'Integer' | 'Boolean' | 'Mass' | 'Length' | 'Duration' | 'Heat' | 'Power' | 'Energy' | 'Speed';
/** What a feature is declared as, and the coherent unit of its numbers; none for a plain number. */
export const KINDS: Record<Kind, { type: string; dim: Dim; unit?: string; units: string[] }> = {
  Real: { type: 'Real', dim: [0, 0, 0, 0], units: [] },
  Integer: { type: 'Integer', dim: [0, 0, 0, 0], units: [] },
  Boolean: { type: 'Boolean', dim: [0, 0, 0, 0], units: [] },
  Mass: { type: 'MassValue', dim: MASS!, unit: 'kg', units: ['g', 'kg'] },
  Length: { type: 'LengthValue', dim: LENGTH!, unit: 'm', units: ['km', 'm'] },
  Duration: { type: 'DurationValue', dim: TIME!, unit: 's', units: ['min', 'h', 's'] },
  Heat: { type: 'ThermodynamicTemperatureValue', dim: HEAT!, unit: 'K', units: ['°C', 'K'] },
  Power: { type: 'PowerValue', dim: POWER!, unit: 'W', units: ['kW', 'W'] },
  Energy: { type: 'EnergyValue', dim: ENERGY!, unit: 'J', units: ['kW*h', 'J'] },
  Speed: { type: 'SpeedValue', dim: SPEED!, unit: 'm/s', units: ['km/h', 'm/s'] },
};
