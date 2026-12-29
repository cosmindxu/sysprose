/**
 * The formulas of the OMG example models a reader can answer from what their text says, judged by hand on 2026-12-26 and 2026-12-29.
 *
 * All 84 formulas that `verify` lists over the example files were read, 17 of them on the later day: `verify` had come to list what a
 * group of requirements, or one that is satisfied, holds within it. One is here when every feature it reads comes, through
 * the values and connections the text writes, to a number the text gives, in the place of the row or in a part the text says
 * satisfies the requirement. The other 77 read at least one feature with no value anywhere, most of them a mass or a fuel
 * economy that stands for a result to come. Two people may differ by one or two: each row says what the answer rests on.
 */
export interface Answerable {
  /** The file's name, and the clause as `verify` names it. */
  file: string;
  clause: string;
  /** The answer by hand, and what it is read from. */
  because: string;
}

const ANNEX_A = 'SysML v2 Spec Annex A SimpleVehicleModel.sysml';
const FASTENER = 'SimpleVehicleModel::Definitions::InterfaceDefinitions::WheelFastenerInterface::«ConstraintUsage» in SimpleVehicleModel::VehicleConfigurations::WheelHubAssemblies::wheelHubAssy3::wheelHubInterface::wheelFastenerInterface';
const MASS = '8-Requirements::Vehicle Requirements::MassLimitationRequirement::«ConstraintUsage» in 8-Requirements::Vehicle Requirements::';

export const ANSWERABLE: readonly Answerable[] = [
  { file: '15_03-Value Expression.sysml', clause: '15_03-Value Expression::Tire::hasLegalProfileDepth', because: 'true: the depth is 6.0 mm by default, and 3.5 mm is asked' },
  { file: '15_05-Unification of Expression and Constraint Definition.sysml', clause: '15_05-Unification of Expression and Constraint Definition::Vehicle_2::discBrakeConstraint', because: 'true: twice 95 mm is under 18 in and twice 45 mm; it takes `(a length) [mm]` for that length in mm' },
  { file: ANNEX_A, clause: `${FASTENER}1`, because: 'true: both threads are 14 mm' },
  { file: ANNEX_A, clause: `${FASTENER}2`, because: 'true: both threads are 14 mm' },
  { file: ANNEX_A, clause: `${FASTENER}3`, because: 'true: both threads are 14 mm' },
  { file: '8-Requirements.sysml', clause: `${MASS}vehicleMass1`, because: 'true of `vehicle1_c1`, which satisfies it: 2000 kg, and 2000 kg is the limit' },
  { file: '8-Requirements.sysml', clause: `${MASS}vehicleMass2`, because: 'true of `vehicle1_c2`, which satisfies it: 2500 kg, and 2500 kg is the limit' },
];
