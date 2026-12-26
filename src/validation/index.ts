/**
 * Public surface of the validation module.
 *
 * Other modules import the model checker from here, e.g.:
 *   import { validate, RULES, type Diagnostic } from '@validation/index';
 */

export type { Diagnostic, Severity, ValidationRule } from './types';
export { SEVERITY_ORDER } from './types';
export { concernOf, concernsOf, CONCERNS, type Concern } from './concerns';
export { RULES, RULES_BY_ID, RULE_IDS, unevaluatedConstraintFinding } from './rules';
export { validate, validateSteps, isValid, type ValidateOptions } from './validate';
