/** Public surface of the core model module. */
export * from './metamodel';
export * from './ids';
export { Model, FORMAT_VERSION } from './model';
export type { ChangeEvent, ChangeListener, CreateElementOptions, RemovalPlanner } from './model';
export { ModelFactory, buildSampleModel } from './factory';
export { duplicateSubtree } from './duplicate';
export { resolveTypeInScopeChain, findLibraryType } from './scope';
export { unquoteName, splitQualified, asSegment, qualifiedSegments, refSegments, globalName, globalStep, plainChain } from './names';
export { isStatementLabel, statementSubject } from './statement-name';
export { collectSubtrees, pasteSubtrees } from './paste';
export type { ClipboardPayload } from './paste';
export { drain, type Steps } from './steps';
