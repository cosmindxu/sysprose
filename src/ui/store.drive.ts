/**
 * Google Drive (optional) — the store's half of the feature: the `drive` slice
 * of {@link AppState}, the actions that open and save a model's text in the
 * user's own Google Drive, and the selectors the UI reads off them.
 *
 * WHAT IS WRITTEN is the Text view's text — `withFinalNewline(textBuffer)`, the
 * canonical serialization of the USER roots. The merged standard library stays
 * out, as it does from Export ▾ → SysML (`exportModel(model, 'sysml')` writes
 * the same roots, without the final newline). Saving is explicit; the
 * browser's own project store is untouched and stays the local draft.
 *
 * A SIGN-IN NEEDS THE CLICK. A browser opens a popup only inside a user
 * gesture, so every action that may need a token calls `ensureSession` as its
 * first statement, before anything is awaited: when the hour-long token has
 * run out, the sign-in popup opens inside that very click. Only a 401 that
 * comes back later (a token revoked elsewhere, a skewed clock) has to sign in
 * after an await — and when the browser refuses that popup, the action is
 * parked in `drive.pending`, for the strip's "Sign in and continue": a fresh
 * click.
 *
 * NOTHING TOKEN-LIKE IS HERE. The token lives in the {@link DriveAuth}
 * implementation's closure, which hands it out per request; this module keeps
 * at most a note that Google refused the current one.
 *
 * This module imports only TYPES from `./store`: the store imports it, and the
 * store-side helpers it needs (opening a text, waiting for the library, the
 * recompute flush, the applied text) are handed in to
 * {@link createDriveActions} — so the two modules never wait on each other
 * while loading.
 */
import type { StoreApi } from 'zustand';
import { modelFileName } from './linked-model';
import {
  DRIVE_UPLOAD_MAX_BYTES,
  DriveAuthError,
  DriveBadResponseError,
  DriveError,
  DriveForbiddenError,
  DriveNetworkError,
  DriveNotFoundError,
  DriveRateLimitError,
  ProjectInTheWay,
  createGisPopupAuth,
  createGooglePicker,
  createRestDriveGateway,
  detectFormat,
  driveDeepLink,
  driveErrorMessage,
  type DriveAccount,
  type DriveAuth,
  type DriveConfig,
  type DriveFileMeta,
  type DriveFileRef,
  type DriveGateway,
  type DrivePicker,
  type DriveRevision,
  type DriveSession,
  type ModelFormat,
} from '@persistence/index';
import type { AppState, TypedTextNote } from './store';

/* ─────────────────────────────── The slice ──────────────────────────────── */

/** Where an attached Drive file came from. */
export type DriveOpenedFrom = 'link' | 'recent' | 'picker' | 'save-as' | 'paste';

/**
 * The Drive file this model is attached to: Drive's metadata, plus what the
 * app needs to tell an edit from a save.
 *
 * Two of Drive's fields double as the strip's state: `trashed` is also set
 * when a save found the file gone (deleted, or no longer shared: a 404), and
 * `canEdit` is cleared when a save found the user has view access only.
 */
export interface DriveFile extends DriveFileMeta {
  /**
   * The text last written to Drive — or, after an open, the Text view's text
   * once the library settled — with exactly one final newline. "Unsaved
   * changes" is the Text view's text differing from this. When the model
   * changed while the file was still opening, it is the text as fetched, so
   * the change reads unsaved.
   */
  savedText: string;
  /**
   * A save would rewrite the file in this app's layout: its text as fetched
   * was not that layout (hand-written, or another tool's) — or that could not
   * be told, because a syntax error kept the app from laying it out, or the
   * model changed before it had. The first save asks.
   */
  rewrites: boolean;
  /** The user said "Save anyway" to rewriting it in this app's layout. */
  rewriteAcknowledged: boolean;
  openedFrom: DriveOpenedFrom;
}

/**
 * An action the store can run again: after a sign-in it could not finish on
 * its own (`pending`), or on a notice's Retry. `arg` is the file id of an
 * open and the file name of a save-as.
 */
export type DrivePendingOp =
  | { op: 'save'; overwrite?: boolean }
  | { op: 'save-as'; arg: string; asCopy: boolean }
  | { op: 'open'; arg: string; ref: DriveFileRef; from: DriveOpenedFrom; reload?: boolean };

/** A message for the strip: an `error` (red, with the privacy link) or an `info` (`<name> closed`, a JSON open). */
export interface DriveNotice {
  kind: 'error' | 'info';
  message: string;
  /** Whether Retry may run {@link retry} again. */
  retryable: boolean;
  /** What Retry runs: present exactly when `retryable` is true. */
  retry?: DrivePendingOp;
}

/**
 * A question the strip is asking: the Save-as form (`asCopy` for a copy of
 * the attached file), whether to rewrite a hand-written file, or — before a
 * command replaces the model or lets go of the attached file — what to do
 * with unsaved Drive changes (`dirty`), with work no save holds before a
 * Drive open (`open`), or, with no Drive file attached (or one gone from
 * Drive), with work no save holds (`browser`: Save is the save in this
 * browser, and `refused` says the browser just refused it) — or, when Save met
 * another copy under the project's name in this browser, whether to replace it
 * (`save-over`: `stamp` is that copy's, `suggested` a free name). The `browser`
 * and `save-over` questions are asked on every deployment, Google Drive or not.
 */
export type DrivePrompt =
  | { kind: 'saveas'; suggested: string; asCopy: boolean }
  | { kind: 'rewrite' }
  | { kind: 'save-over'; name: string; why: SaveOverWhy; stamp: string; suggested: string }
  | { kind: 'guard'; label: string; variant: 'dirty' | 'open' | 'browser'; refused?: boolean };

/**
 * The Drive slice. Nothing token-like ever lives here; the store holds what
 * the UI shows, never a credential.
 *
 * What the strip shows follows from it: a `prompt` first; then a `conflict`;
 * a `busy` action; a `notice`; `pending` (the sign-in expired, "Sign in and
 * continue"); then, for the attached `file`, `trashed` (gone), `!canEdit`
 * (view access only), offline with unsaved changes, unsaved changes, saved.
 */
export interface DriveState {
  /**
   * `loading` while `./drive.json` is fetched at boot, `ready` once it named a
   * client, `absent` otherwise — and always under unit tests, where the boot
   * does not run.
   */
  configStatus: 'loading' | 'ready' | 'absent';
  config: DriveConfig | null;
  /** `navigator.onLine`, kept current by the boot's online/offline listeners. */
  online: boolean;
  /** Who is signed in — null when signed out; an unknown email and name read "Signed in to Google". */
  account: DriveAccount | null;
  /** When the current sign-in runs out (ms since the epoch), for the "expires soon" hint. */
  expiresAt: number | null;
  /** Google's sign-in script is loaded (the "Loading Google sign-in…" labels wait for it). */
  authReady: boolean;
  /** The Drive file the model is attached to, or null. */
  file: DriveFile | null;
  /** The Drive action in progress; another waits for it to end. */
  busy: 'signing-in' | 'opening' | 'saving' | 'listing' | 'signing-out' | null;
  /** While a file opens: its name, once known (the Recent list's, or Drive's answer) — "Opening <name>…". */
  opening: string | null;
  /** The files this app can see, newest first — null until listed. */
  recent: DriveFileMeta[] | null;
  /** The file changed in Drive since it was opened or saved here: what is there now. */
  conflict: { remote: DriveFileMeta } | null;
  prompt: DrivePrompt | null;
  /** An action waiting for a sign-in only a fresh click can open (the strip's "Sign in and continue"). */
  pending: DrivePendingOp | null;
  notice: DriveNotice | null;
  /**
   * The file a `?drive=` link names. Set SYNCHRONOUSLY at boot, before the
   * first render, so the App's loading gate holds while it is `pending` or
   * `opening`; `unsupported` once the deployment turned out to have no
   * configuration, which drops the gate to the sample; `denied` when Drive
   * answered 404 (not granted to this app yet — the Picker grants it);
   * `failed`, with `error`, on any other failure — Google's sign-in script
   * not loading included; back to `pending` when a sign-out cut the open
   * short. Cleared once the file is open, or the user skips it.
   */
  link: {
    ref: DriveFileRef;
    status: 'pending' | 'opening' | 'denied' | 'failed' | 'unsupported';
    error?: string;
  } | null;
}

/** The Drive slice before the boot has run — and what unit tests reset it to. */
export const initialDriveState: DriveState = {
  configStatus: 'absent',
  config: null,
  online: true,
  account: null,
  expiresAt: null,
  authReady: false,
  file: null,
  busy: null,
  opening: null,
  recent: null,
  conflict: null,
  prompt: null,
  pending: null,
  notice: null,
  link: null,
};

/** The Drive commands on {@link AppState}. Every one is a no-op on a deployment without Drive. */
export interface DriveActions {
  /**
   * Start loading Google's sign-in script (once) and set `authReady` when it
   * is usable. Called when the Drive panel opens, when the Save-as form opens
   * signed out (Ctrl/Cmd+Shift+S) and when a `?drive=` link is pending, so the
   * later sign-in click finds the script there and opens its popup inside it.
   */
  drivePrepare(): Promise<void>;
  /** Sign in with Google's account chooser, then read who it is and the Recent list. */
  driveSignIn(): Promise<void>;
  /**
   * Revoke the app's access at Google and forget the session, the Recent list
   * and the attached file. An expired sign-in is renewed first, inside the
   * click (revoking needs a token Google still accepts); when that renewal is
   * refused nothing is revoked, and a notice says so.
   */
  driveSignOut(): Promise<void>;
  /**
   * Save the model to the attached file (with no file attached, open the
   * Save-as form). The first save of a file not written in this app's layout
   * asks first. `alsoInBrowser` also saves the project in this browser,
   * whatever becomes of the Drive save: when the Drive save goes ahead, after
   * the typed text is applied, so both hold the same model; when it does not
   * (no file attached, offline, a question standing), at once, as Save does
   * without Drive.
   *
   * A save that applies typed text over a field's change says so in the strip
   * (`typedTextAppliedOverChanges`), after its own notice. `replacing`: the
   * caller is the guard's Save, which says it after the command it guards
   * has replaced the model, in its own words; it is told through
   * `replacing.over` that the text was applied over a change.
   */
  driveSave(opts?: { alsoInBrowser?: boolean; replacing?: { over: boolean } }): Promise<void>;
  /**
   * The offline row's Save: the project in this browser, and an error notice
   * when the browser refuses it. Text typed in the Text view is applied first,
   * so the save holds what is on screen — unless the text has a parse error,
   * whose recovery would not be; then the model is saved as it stands, and an
   * `info` notice says the typed text was kept back (as Save says it).
   */
  driveSaveLocal(): Promise<void>;
  /** Save in this browser once the typed text was seen to (`kept` is what came of it), and say what the copy lacks, or that there is none. */
  saveTypedInBrowser(kept: TypedTextNote | null): Promise<void>;
  /**
   * Without `name`, open the Save-as form; with it, write the model to a new
   * file of that name in the root of My Drive and attach it. `asCopy` marks a
   * copy of the attached file (the form suggests `<name> (copy).sysml`).
   */
  driveSaveAs(name?: string, opts?: { asCopy?: boolean }): Promise<void>;
  /** Open a Drive file in place of the model: Undo starts over from it. */
  driveOpen(ref: DriveFileRef, from: DriveOpenedFrom): Promise<void>;
  /** Google's Picker — to browse, or on `fileIds` alone (a link Drive denied) — then open the file chosen. */
  driveBrowse(fileIds?: string[]): Promise<void>;
  /** Re-read the Recent list. */
  driveRefreshRecent(): Promise<void>;
  /**
   * Let go of the attached file (the model stays). Every command that
   * replaces the model calls this, so a save can never write a different
   * model into the file.
   */
  driveDetach(): void;
  /** Answer a conflict: write over Drive's version, save a copy, or take Drive's version (one Undo step back). */
  driveResolveConflict(how: 'overwrite' | 'copy' | 'reload'): Promise<void>;
  /** Answer "rewrite this hand-written file?": save anyway, save a copy instead, or not now. */
  driveAcknowledgeRewrite(how: 'save' | 'copy' | 'cancel'): Promise<void>;
  /**
   * Run `run` — a command that replaces the model, or lets go of the
   * attached Drive file — unless that would lose something: unsaved Drive
   * changes (any variant); with no Drive file holding the model (none
   * attached, or one gone from Drive), work no save holds
   * ({@link browserDirty}), before a Drive open (`open`) or any other
   * command that replaces the model (`dirty`) — never before one that keeps
   * it (`detach`: Close Drive file, Sign out). Then the strip asks first, and
   * {@link driveRunPending} carries out the answer. On every deployment:
   * without Google Drive, the question about work no save holds is the one
   * there is. A `dirty` command given while a save in this browser is still
   * being stored waits for it, and asks if the browser refuses it.
   */
  driveGuard(label: string, variant: 'dirty' | 'open' | 'detach', run: () => void | Promise<void>): void;
  /**
   * Answer the guard: save first (to the attached Drive file, or — the
   * `browser` question — in this browser, text typed in the Text view applied
   * first), discard, keep editing, or open anyway.
   */
  driveRunPending(how: 'save' | 'discard' | 'keep' | 'open-anyway'): Promise<void>;
  /**
   * Answer "another copy is stored under this name": replace it, save under `name` instead, or save nothing. A command
   * that waited for the save (the guard's Save and continue) goes on once it is stored.
   */
  answerSaveOver(how: 'replace' | 'rename' | 'cancel', name?: string): Promise<void>;
  /** "Sign in and continue": sign in (this click opens the window) and run the pending action. */
  driveResume(): Promise<void>;
  /** Run the action a retryable notice names again. */
  driveRetry(): Promise<void>;
  /**
   * The link gate's "Try again": load Google's sign-in script again when that
   * is what failed (the gate then offers its sign-in once more), else open
   * the linked file again.
   */
  driveLinkRetry(): Promise<void>;
  /** Copy the attached file's deep link; rejects when there is none or the clipboard refused it. */
  driveCopyLink(): Promise<string>;
  /** Close what the strip shows: a notice, the Save-as form, the "no Drive here" note of a link. */
  driveDismiss(): void;
  /** Leave a `?drive=` link unopened: the gate drops to the sample model. */
  driveLinkSkip(): void;
}

/* ──────────────────────────── Text and names ─────────────────────────────── */

/** Where the run of newlines that ends `text` starts (`text.length` when there is none). */
function trailingNewlinesAt(text: string): number {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 10) end--;
  return end;
}

/** `text` ending in exactly one newline: the form saved to Drive and compared against it. */
export function withFinalNewline(text: string): string {
  const end = trailingNewlinesAt(text);
  return end === text.length - 1 ? text : `${text.slice(0, end)}\n`;
}

/**
 * Whether `text`, given exactly one final newline, is `saved` (which has
 * one) — without building that text: the dirty selector runs on every store
 * update, over a buffer that may be megabytes long.
 */
function equalsWithFinalNewline(text: string, saved: string): boolean {
  const end = trailingNewlinesAt(text);
  if (saved.length !== end + 1 || saved.charCodeAt(end) !== 10) return false;
  return saved.startsWith(end === text.length ? text : text.slice(0, end));
}

/**
 * Text as an editor saving it would leave it: LF line endings, no trailing
 * blanks, one final newline. A fetched file whose normalized text is not the
 * app's own layout was written by hand or by another tool.
 */
export function normalizeDriveText(text: string): string {
  return withFinalNewline(text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, ''));
}

/** The size of `text` in UTF-8, as an upload carries it. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** The longest name a Drive file is given here. */
const DRIVE_NAME_MAX = 200;
const SYSML = '.sysml';

/**
 * A Drive file name from what the user typed: path separators and control
 * characters dropped, `.sysml` appended when missing, at most 200 characters
 * (cut between characters, never inside one). An empty name is `model.sysml`.
 */
export function driveFileName(input: string): string {
  let base = input.replace(/[/\\\u0000-\u001f\u007f]/g, '').trim();
  if (base.toLowerCase().endsWith(SYSML)) base = base.slice(0, -SYSML.length);
  if (base.trim() === '') base = 'model';
  const room = DRIVE_NAME_MAX - SYSML.length;
  if (base.length > room) {
    // Whole characters only: a pair of surrogates is kept or dropped together.
    let cut = 0;
    for (const ch of base) {
      if (cut + ch.length > room) break;
      cut += ch.length;
    }
    base = base.slice(0, cut);
  }
  return `${base}${SYSML}`;
}

/** `<name> (copy).sysml` for the copy of a file named `name`. */
function copyName(name: string): string {
  const base = name.toLowerCase().endsWith(SYSML) ? name.slice(0, -SYSML.length) : name;
  return driveFileName(`${base} (copy)`);
}

/**
 * `file` with Drive's fresh metadata IN PLACE of the old: a field the fresh
 * answer leaves out is gone, never the old value — a stale content hash would
 * make the next save's check see a change nobody made. The one exception is
 * the resource key, which Drive reports only for some files: one the file was
 * opened with (a pasted share link's) is kept.
 */
function withMeta(file: DriveFile, meta: DriveFileMeta): DriveFile {
  const { savedText, rewrites, rewriteAcknowledged, openedFrom } = file;
  const resourceKey = meta.resourceKey ?? file.resourceKey;
  return {
    ...meta,
    ...(resourceKey !== undefined ? { resourceKey } : {}),
    savedText,
    rewrites,
    rewriteAcknowledged,
    openedFrom,
  };
}

/**
 * Whether a file whose text was `fetched` is written in another layout than
 * this app's `canonical` one. Both sides are normalized: the app's own text
 * keeps trailing blanks inside a `doc` or comment body, which an editor
 * would not.
 */
function laidOutElsewhere(fetched: string, canonical: string): boolean {
  return normalizeDriveText(fetched) !== normalizeDriveText(canonical);
}

/** The reference requests about `file` carry: its id, and its resource key when it has one. */
function refOf(file: DriveFileMeta): DriveFileRef {
  return file.resourceKey !== undefined ? { id: file.id, resourceKey: file.resourceKey } : { id: file.id };
}

/* ─────────────────────────────── Selectors ───────────────────────────────── */

/**
 * The model has changes the attached Drive file does not hold. Derived, never
 * stored: the Text view's text against the text last saved, so undoing back
 * to the saved state reads as saved again. Not `textDirty` — a file opened
 * with a syntax error keeps its text as typed and reads `textDirty`, yet
 * equals what Drive holds — and not `rev`, which moves when the library
 * settles after every open. A model the serializer refuses cannot be what
 * Drive holds.
 */
export function driveDirty(s: Pick<AppState, 'drive' | 'textBuffer' | 'serializeError'>): boolean {
  const file = s.drive.file;
  return file !== null && (s.serializeError !== null || !equalsWithFinalNewline(s.textBuffer, file.savedText));
}

/**
 * The boxes moved by hand, as a string two states of them can be compared by:
 * the diagrams in a fixed order, a diagram with no box moved left out. What
 * Save, Open and New mark beside `savedText` (`savedPins`).
 */
export function pinsMark(pins: AppState['diagramPins']): string {
  const kept = Object.keys(pins)
    .filter((key) => Object.keys(pins[key]!).length > 0)
    .sort()
    .map((key) => [
      key,
      Object.keys(pins[key]!)
        .sort()
        .map((id) => [id, pins[key]![id]!.x, pins[key]![id]!.y]),
    ]);
  return JSON.stringify(kept);
}

/**
 * The Text view's text — typed and not applied yet, or not — differs from the
 * text the model had when it was last saved, in this browser, to Google Drive
 * or as a Versions commit, or opened (`savedText`). The text alone: what the
 * library merge carries `savedText` across by (`refreshAfterLibraryLoad`).
 * A model the serializer refuses, or one last saved while it could not be
 * written as text, cannot be compared, and reads unsaved.
 */
export function browserTextDirty(s: Pick<AppState, 'savedText' | 'textBuffer' | 'serializeError'>): boolean {
  return s.serializeError !== null || s.savedText === null || !equalsWithFinalNewline(s.textBuffer, s.savedText);
}

/**
 * The model has work nothing holds: its text differs from the text it had when
 * last saved or opened ({@link browserTextDirty}), or the boxes moved by hand
 * differ from the ones Save, Open or New marked (`savedPins`). What New, Open ▾,
 * Import, a branch switch or merge, a room join and a Drive open ask about when
 * no Drive file holds the model. Derived as {@link driveDirty} is, and for the
 * same reasons: asking is the side that loses nothing.
 */
export function browserDirty(
  s: Pick<AppState, 'savedText' | 'textBuffer' | 'serializeError' | 'diagramPins' | 'savedPins'>,
): boolean {
  return browserTextDirty(s) || pinsMark(s.diagramPins) !== s.savedPins;
}

/**
 * Where the model as it stands is kept, for the word beside Save: `unsaved` when it has work nothing holds, `none` for one
 * nothing holds and nothing was changed in (the sample, New, a link's), `versions` for one only a Versions commit holds,
 * which goes with the tab.
 */
export type SaveState = 'unsaved' | 'none' | 'versions' | 'browser' | 'drive';

export function saveState(
  s: Pick<AppState, 'savedText' | 'textBuffer' | 'serializeError' | 'diagramPins' | 'savedPins' | 'savedInVersions' | 'savedIn'>,
): SaveState {
  if (browserDirty(s)) return 'unsaved';
  return s.savedInVersions ? 'versions' : (s.savedIn ?? 'none');
}

/**
 * The link that reopens the attached file in this app — this page with
 * `?drive=<id>`, and `&resourcekey=<key>` when the file has one — or null
 * when no file is attached.
 */
export function driveLink(s: Pick<AppState, 'drive'>, pageHref?: string): string | null {
  const file = s.drive.file;
  if (file === null) return null;
  const href = pageHref ?? (typeof window !== 'undefined' ? window.location.href : undefined);
  return href === undefined ? null : driveDeepLink(refOf(file), href);
}

/**
 * The file name the Check panel's terminal commands name: the attached Drive
 * file's, else the loaded `?model=` link's (its URL's file name, as the banner
 * names it: the project name comes from the model's first root, which is an
 * unnamed header comment in a file that starts with one) while the project
 * still has the name it had when the link loaded (New, Open and Import
 * rename it), else the project's.
 */
export function checkFileName(s: {
  drive: { file: { name: string } | null };
  projectName: string;
  linkedModel?: { url: string; status: string; projectName?: string } | null;
}): string {
  if (s.drive.file !== null) return s.drive.file.name;
  if (s.linkedModel?.status === 'loaded' && s.linkedModel.projectName === s.projectName) return modelFileName(s.linkedModel.url);
  return `${s.projectName || 'model'}.sysml`;
}

/** The attached file as `window.sysprose.drive.file()` shows it: Drive's metadata and where it came from. */
export function driveFileView(file: DriveFile | null): (DriveFileMeta & { openedFrom: DriveOpenedFrom; rewrites: boolean }) | null {
  if (file === null) return null;
  const { savedText: _saved, rewriteAcknowledged: _ack, ...view } = file;
  return view;
}

/**
 * Closing or reloading the tab would lose work: the attached Drive file has
 * unsaved changes ({@link driveDirty}), or the model has work nothing holds in
 * this browser ({@link browserDirty}) — typed or applied text, or boxes moved
 * by hand — or only a Versions commit does ({@link AppState.savedInVersions}):
 * the commit and the repository go with the tab. Unlike the commands that
 * replace a model, which let an attached file decide alone, the tab asks for
 * the boxes of a Drive-attached model too: no Drive file holds them, and the
 * browser keeps them only with Save.
 *
 * Connected to a collaboration room with a peer in it, the room's copy counts as
 * saved (decided 2026-11-02): the peer's tab holds the model the room shares, so
 * the text a peer's edit left unsaved is not asked about. The relay keeps nothing
 * once the last peer leaves and the app does not reopen a room, so with no peer
 * here the model is held by nothing and the tab asks as ever. Still asked: text
 * typed in the Text view and not applied (the room does not hold it), boxes moved
 * by hand (it does not hold them) and a Versions repository (it goes with the tab).
 */
export function leaveUnsaved(
  s: Pick<
    AppState,
    'drive' | 'textBuffer' | 'serializeError' | 'savedText' | 'diagramPins' | 'savedPins' | 'savedInVersions' | 'collab' | 'textDirty'
  >,
): boolean {
  if (s.collab.connected && s.collab.peers.length > 0 && !s.textDirty) return pinsMark(s.diagramPins) !== s.savedPins || s.savedInVersions;
  return driveDirty(s) || browserDirty(s) || s.savedInVersions;
}

/**
 * The page's `beforeunload` handler: asks before leaving exactly while
 * {@link leaveUnsaved} or `editWaiting` (work the store does not show yet).
 * Returns whether it asked.
 */
export function leaveBeforeUnload(s: Parameters<typeof leaveUnsaved>[0], e: Event, editWaiting = false): boolean {
  if (!editWaiting && !leaveUnsaved(s)) return false;
  e.preventDefault();
  // Older browsers read the prompt from `returnValue`; any value asks.
  (e as BeforeUnloadEvent).returnValue = '';
  return true;
}

/* ──────────────────────────────── Messages ───────────────────────────────── */

/** "this file" when a message has no name to give. */
const named = (name: string | undefined): string => name ?? 'this file';

/** `hh:mm` of an ISO time, in the user's own clock; the text itself when it is not a time. */
export function driveTime(iso: string): string {
  const time = new Date(iso);
  return Number.isNaN(time.getTime())
    ? iso
    : time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Why Save asks before it stores over a copy: another project's, this one's from another tab, or this one's from before a room. */
export type SaveOverWhy = 'other' | 'changed' | 'room';

/** Where the model is that a room's took the place of, for one that was saved as it stood. */
function stillKept(name: string, kept: SaveState): string {
  if (kept === 'browser') return ` Yours is still in this browser as you saved it: leave the room, then Open ▾ → ${name}.`;
  if (kept === 'drive') return ' Yours is still in Google Drive as you saved it.';
  return kept === 'versions' ? ' Yours is still in the Versions tab, until this tab closes.' : '';
}

/**
 * Every sentence the Drive feature says to the user, in one place. None of
 * them is built from a server's answer: a name is the file's own, a status is
 * a number.
 */
export const DRIVE_MESSAGES = {
  signInCancelled:
    'Sign-in was cancelled or blocked. If Google showed an "Access blocked" page, your organisation\'s administrator has to allow this app — Privacy & data explains how and names the app\'s client ID.',
  accessDenied: 'You did not grant Sysprose access to Google Drive. Nothing was saved.',
  popupBlocked: 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.',
  scriptFailed:
    "Could not load Google's sign-in script. Check your network or a blocking extension, then reopen Drive ▾.",
  scriptFailedOnLink:
    "Could not load Google's sign-in script. Check your network or a blocking extension, then try again.",
  offline:
    'You appear to be offline. Your edits stay in this tab; Save keeps them in this browser, and Save to Drive will work when you are back online.',
  signInAgain: 'Google Drive no longer accepts this sign-in. Sign in again to continue — your model is unchanged.',
  readOnly: (name?: string) =>
    `Google Drive did not let Sysprose change ${named(name)} — you may have view-only access. Save to Drive as… keeps your own copy.`,
  refused: (status: number) => `Google Drive refused this (HTTP ${status}). Nothing was changed.`,
  driveFull: 'Your Google Drive is full, so nothing was saved. Make room in Drive, then save again.',
  openRefused: 'Google Drive did not let Sysprose open this file. Nothing was changed.',
  rateLimited: 'Google Drive is busy (rate limit). Try again in a minute.',
  notFoundOnOpen:
    'Google Drive did not let Sysprose open this file. If it was shared with you, choose it once with Browse Drive… or paste its Drive link; after that the link works. If you own it, it may have been deleted.',
  goneOnOpen: (name?: string) =>
    `${named(name)} is no longer in Drive (deleted or unshared). Your model is still here.`,
  gone: (name?: string) =>
    `${named(name)} is no longer in Drive (deleted or unshared). Your model is still here — Save to Drive as… writes a new file.`,
  badAnswer: (status: number) =>
    `Google Drive did not answer properly${status > 0 ? ` (HTTP ${status})` : ''}. Nothing was changed; try again.`,
  notText: 'That file is not a text file.',
  tooLargeToOpen: (name?: string) => `${named(name)} is larger than Sysprose opens (20 MB). Nothing was changed.`,
  downloadTimeout: 'Google Drive did not answer within 30 s. Try again.',
  uploadTimeout:
    'Google Drive did not confirm the save within 60 s. Save again — if Drive did receive it, you will be asked which version to keep.',
  saveUncertain:
    'Google Drive did not confirm the save. Save again — if Drive did receive it, you will be asked which version to keep.',
  createTimeout:
    'Google Drive did not confirm the save within 60 s. Look in Recent before saving again — Drive may have received it.',
  createUncertain:
    'Google Drive did not confirm that it created the file. Look in Recent before saving again — Drive may have received it.',
  cannotSerialize:
    'The model cannot be written as text yet — the Problems panel names the element. Nothing was saved to Drive.',
  tooLarge:
    'This model is larger than 5 MB as text; Google Drive accepts at most 5 MB in one upload from Sysprose. Export the text and upload it in Drive yourself.',
  unknownFormat: (name?: string) =>
    `${named(name)} is not a .sysml or model JSON file Sysprose can open. Nothing was changed.`,
  pickerFailed: "Google's file picker did not open. Paste the file's Drive link instead.",
  openedJson: (name: string) =>
    `Opened ${name} from Drive as JSON. Save to Drive as… writes it as a .sysml file.`,
  openStopped: (name: string) =>
    `${name} was not opened: the model changed while it downloaded. Your model is as you left it.`,
  openNotAttached: (name: string) =>
    `${name} opened, but the model changed before it was ready, so it is not attached to Drive. Save to Drive as… writes this model to a new file.`,
  closed: (name: string) => `${name} closed. Save to Drive as… writes a new file.`,
  inRoom:
    "Leave the collaboration room to open or save a file in Google Drive: in a room, the room's peers change this model too.",
  browserSaveFailed:
    'The copy in this browser was not saved: the browser refused to store the project (its storage may be full, or blocked for this site).',
  browserNotSaved: 'Not saved: the browser refused to store the project (its storage may be full, or blocked for this site).',
  browserRefused: 'The browser refused to store the project (its storage may be full, or blocked for this site).',
  typedTextKeptBack: (line: number) =>
    `Saved in this browser without the text typed in the Text view: it has a syntax error at line ${line}. Fix it, then save again.`,
  typedTextInRoom:
    "Saved in this browser without the text typed in the Text view: in a collaboration room, Save does not replace the room's model with it. Apply text → model does, for everyone in the room; then save again.",
  typedTextNotExported: (line: number) =>
    `Exported without the text typed in the Text view: it has a syntax error at line ${line}. Fix it, then export again.`,
  readingNotSaved: (line: number) =>
    `Not saved in this browser: the model is only what could be read of a text with a syntax error at line ${line}. Undo, or apply a text without one, then save again. A copy saved before is as it was.`,
  readingExported: (line: number) =>
    `Exported, but the model is only what could be read of a text with a syntax error at line ${line}. Undo, or apply a text without one, then export again.`,
  readingInDrive: (line: number) =>
    `Saved to Google Drive, but the model is only what could be read of a text with a syntax error at line ${line}. Undo, or apply a text without one, then save again.`,
  saveOver: (name: string, why: SaveOverWhy) =>
    why === 'room'
      ? `Not saved: this browser holds another version of ${name}, saved outside the room. Saving over it would lose what only that version has.`
      : why === 'changed'
      ? `Not saved: ${name} was saved from another tab or window since this page opened or saved it. Saving over it would lose that version.`
      : `Not saved: this browser already holds another project named ${name}. Saving over it would lose that project.`,
  roomModelOpened: (room: string, name: string, kept: SaveState) =>
    `The room ${room} had a model already, and it is open now. The one you had open was not put into the room.${stillKept(name, kept)}`,
  roomVersionOpened: (room: string, name: string, kept: SaveState) =>
    `The room ${room} holds another version of ${name}, and it is open now. What only yours has is not in the room.${stillKept(name, kept)}`,
  roomHasMore: (room: string, name: string, more: number) =>
    `The room ${room} has ${more === 1 ? 'an element' : `${more} elements`} your ${name} did not have, and all of yours. An element you deleted outside the room is back.`,
  roomNotJoined: (room: string) => `The room ${room} could not be joined. Your model was not shared.`,
  roomLeft: (room: string) =>
    `A change in the room ${room} could not be taken in, so this page left the room. Your model is as it was here, and what you change now stays on this page.`,
  roomUndone: (command: 'Undo' | 'Redo') =>
    `${command} put the whole model back as it was at that step, for everyone in the room: what the others changed since is taken back too. ${command === 'Undo' ? 'Redo' : 'Undo'} brings it back.`,
  typingUndone: 'Undo took the text you had typed out of the Text view. Redo brings it back.',
  savedOverAnother: (name: string, by: string | undefined, when: string) =>
    `Saved, but another save of ${name} reached Drive just before yours (${by ? `${by}, ` : ''}${when}), and yours replaced it. Drive keeps that version for about 30 days, under Manage versions.`,
  saveOrderUnknown: (name: string) =>
    `Saved, but Sysprose could not check whether another save reached Drive at the same moment and was replaced. Manage versions of ${name} in Drive lists them.`,
  typedTextOverChanges:
    'Saved in this browser with the text typed in the Text view applied over changes made in the app since you began typing: where the two differ, the text won. Undo brings those changes back.',
  typedTextAppliedOverChanges:
    'The text typed in the Text view was applied over changes made in the app since you began typing: where the two differ, the text won. Undo brings those changes back.',
  typedTextSavedOverChangesThenReplaced: (label: string) =>
    `Saved with the text typed in the Text view applied over changes made in the app since you began typing: where the two differ, the text won. It takes two Undos to bring those changes back: ${label}, then the applied text.`,
  typedTextExportedOverChanges:
    'Exported with the text typed in the Text view applied over changes made in the app since you began typing: where the two differ, the text won. Undo brings those changes back.',
  typedTextNotExportedInRoom:
    "Exported without the text typed in the Text view: in a collaboration room, Export does not replace the room's model with it. Apply text → model does, for everyone in the room; then export again.",
  notIntoLibrary: (what: 'new' | number) =>
    `The standard library is not part of your model's text, so ${
      what === 'new' ? 'the new element is' : what === 1 ? 'the element is' : `the ${what} elements are`
    } at the top level of your model instead.`,
  libraryStays: (count: number) =>
    `The standard library stays where it is, so ${
      count === 1 ? 'the library element was' : `the ${count} library elements were`
    } not moved into your model.`,
  notTypedInLibrary:
    "The standard library is not part of your model's text, so a type set on one of its elements would not be in it: the Type was not changed.",
  otherAccount: (now: string, before: string) =>
    `Google's sign-in window came back signed in as ${now}, not ${before}, so nothing was done: the Drive file is closed and the Recent list cleared. To go on as ${before}, sign out under Drive ▾ and sign in again.`,
  linkUnsupported: 'This link names a Google Drive file, but this deployment has no Google Drive support.',
  linkOffline: 'You are offline; this link needs Google Drive.',
  revokeUnconfirmed:
    'Signed out here, but Google did not confirm the revocation. You can remove Sysprose under Google Account › Security › Third-party access.',
  nothingRevoked:
    'Signed out here. Nothing was revoked: your Google sign-in had already expired. Remove Sysprose under Google Account › Security › Third-party access.',
  nothingRevokedRefused:
    'Signed out here. Nothing was revoked: Google no longer accepted your sign-in. Remove Sysprose under Google Account › Security › Third-party access.',
  revokedOther: (now: string, before: string) =>
    `Signed out here. Google's sign-in window came back signed in as ${now}, so the access revoked was that account's, not ${before}'s. Remove Sysprose from ${before} under Google Account › Security › Third-party access.`,
} as const;

/** The conflict row's sentence: who changed `name` in Drive, and when. */
export function driveConflictMessage(name: string, remote: DriveFileMeta): string {
  const when = driveTime(remote.modifiedTime);
  return `${name} changed in Drive since you opened it (${remote.lastModifiedBy ? `${remote.lastModifiedBy}, ${when}` : when}).`;
}

/** What a failing action was doing — which wording of a failure applies. */
export type DriveMessageOp = 'sign-in' | 'sign-out' | 'open' | 'save' | 'save-as' | 'list' | 'browse';

/** An action declined before any request, with the sentence that says why. */
class DriveRefusal extends Error {
  override name = 'DriveRefusal';
}

/**
 * Google refused the token mid-action, and the silent sign-in that would
 * renew it did not happen — its popup, opened after an await, was blocked or
 * closed. Only a fresh click can sign in now.
 */
class DriveSignInNeeded extends Error {
  override name = 'DriveSignInNeeded';
  constructor(readonly authError: unknown) {
    super('Google sign-in needed');
  }
}

/** The script loader's and the Picker loader's codes for Google code that did not load. */
const SCRIPT_REASONS = new Set(['script-refused', 'no-document', 'script-failed', 'script-timeout']);

/**
 * A Save as that failed after its request left, with no answer that says
 * whether Drive created the file: the connection dropped or timed out, the
 * server failed, or its answer did not parse (Drive certainly created that
 * one). Saving again could make a second file — which is also why the
 * gateway never repeats a create.
 */
function createMayHaveLanded(err: unknown): boolean {
  return err instanceof DriveNetworkError || writeMayHaveLanded(err);
}

/**
 * A write Drive answered without saying what became of it: an answer that
 * did not parse (it came with a 2xx: the write landed), or a server failure
 * (it may have come after the write).
 */
function writeMayHaveLanded(err: unknown): boolean {
  if (err instanceof DriveBadResponseError) return err.reason === 'not-json' || err.reason === 'bad-shape';
  return err instanceof DriveError && !(err instanceof DriveAuthError) && err.status >= 500;
}

/**
 * The sentence for a failed Drive action: every failure the Drive feature
 * reports, and its wording. `op` picks between wordings of the same failure
 * (a 404 on open is "not granted yet", on save "no longer there"); `name` is
 * the file's.
 */
export function driveMessage(err: unknown, ctx: { op?: DriveMessageOp; name?: string } = {}): string {
  const { op, name } = ctx;
  if (err instanceof DriveRefusal) return err.message;
  if (err instanceof DriveSignInNeeded) return DRIVE_MESSAGES.signInAgain;
  if (op === 'save-as' && createMayHaveLanded(err)) {
    return err instanceof DriveNetworkError && err.reason === 'timeout'
      ? DRIVE_MESSAGES.createTimeout
      : DRIVE_MESSAGES.createUncertain;
  }
  if (err instanceof DriveAuthError) {
    if (err.status === 401 || err.reason === 'no-token') return DRIVE_MESSAGES.signInAgain;
    if (err.reason === 'access_denied') return DRIVE_MESSAGES.accessDenied;
    if (err.reason === 'popup_failed_to_open') return DRIVE_MESSAGES.popupBlocked;
    // `popup_closed`, and whatever else GIS may report: the user's window
    // closed without a token — which is also all GIS says when Google showed
    // its "Access blocked" page inside it.
    return DRIVE_MESSAGES.signInCancelled;
  }
  if (err instanceof DriveRateLimitError) return DRIVE_MESSAGES.rateLimited;
  if (err instanceof DriveForbiddenError) {
    if (op === 'open' || op === 'browse') return DRIVE_MESSAGES.openRefused;
    // Only Drive's own reason says view access: a full Drive, a quota or a
    // policy is refused with a 403 too, and "keep your own copy" would send
    // the user to what was just refused.
    if (op === 'save' && err.reason === 'insufficientFilePermissions') return DRIVE_MESSAGES.readOnly(name);
    if (err.reason === 'storageQuotaExceeded') return DRIVE_MESSAGES.driveFull;
    return DRIVE_MESSAGES.refused(err.status);
  }
  if (err instanceof DriveNotFoundError) {
    return op === 'open' || op === 'browse' ? DRIVE_MESSAGES.notFoundOnOpen : DRIVE_MESSAGES.gone(name);
  }
  if (err instanceof DriveNetworkError) {
    if (err.reason !== 'timeout') return DRIVE_MESSAGES.offline;
    if (op === 'save') return DRIVE_MESSAGES.uploadTimeout;
    return DRIVE_MESSAGES.downloadTimeout;
  }
  if (err instanceof DriveBadResponseError) {
    if (err.reason === 'not-text') return DRIVE_MESSAGES.notText;
    if (err.reason === 'too-large-download') return DRIVE_MESSAGES.tooLargeToOpen(name);
    return DRIVE_MESSAGES.badAnswer(err.status);
  }
  if (err instanceof DriveError) {
    if (err.reason !== undefined && SCRIPT_REASONS.has(err.reason)) return DRIVE_MESSAGES.scriptFailed;
    if (err.reason === 'too-large') return DRIVE_MESSAGES.tooLarge;
    if (err.reason === 'picker-failed' || err.reason === 'bad-ref') return DRIVE_MESSAGES.pickerFailed;
    return DRIVE_MESSAGES.badAnswer(err.status);
  }
  return DRIVE_MESSAGES.badAnswer(0);
}

/** A failure worth trying again as it was: the network, a busy or failing server, an answer that did not parse. */
function retryable(err: unknown): boolean {
  if (err instanceof DriveRateLimitError || err instanceof DriveNetworkError) return true;
  if (err instanceof DriveBadResponseError) return err.reason === 'not-json' || err.reason === 'bad-shape';
  return err instanceof DriveError && !(err instanceof DriveAuthError) && err.status >= 500;
}

/** A failure that means Google no longer takes the token: a 401, or no token to send. */
function tokenRefused(err: unknown): boolean {
  return err instanceof DriveAuthError && (err.status === 401 || err.reason === 'no-token');
}

/** How an action a sign-out cut short ends — the same code the sign-in reports, and reported as nothing. */
function signedOutError(): DriveAuthError {
  return new DriveAuthError(driveErrorMessage(0, 'signed-out'), 0, 'signed-out');
}

/* ─────────────────────────────── Services ────────────────────────────────── */

/** The Google side, behind its three boundaries. */
export interface DriveServices {
  auth: DriveAuth;
  gateway: DriveGateway;
  /** Absent on a deployment whose configuration has no Picker key. */
  picker: DrivePicker | null;
}

/**
 * The real Google side for `config`: GIS's popup sign-in, the REST gateway
 * (asking that sign-in for a token per request) and — when the configuration
 * carries a Picker key and project number — the Picker. Creating them fetches
 * nothing; Google's scripts load at `auth.ready()` and at the first pick.
 * `given` replaces any of the three.
 */
export function createDriveServices(config: DriveConfig, given: Partial<DriveServices> = {}): DriveServices {
  const auth = given.auth ?? createGisPopupAuth(config.clientId);
  const gateway = given.gateway ?? createRestDriveGateway({ token: () => auth.token() });
  const picker =
    given.picker !== undefined
      ? given.picker
      : config.apiKey !== undefined && config.appId !== undefined && typeof window !== 'undefined'
        ? createGooglePicker({ apiKey: config.apiKey, appId: config.appId, origin: window.location.origin })
        : null;
  return { auth, gateway, picker };
}

let serviceOverrides: Partial<DriveServices> = {};
let madeServices: { config: DriveConfig; services: DriveServices } | null = null;

/**
 * Replace the Google side — the test seam. The services are made afresh for
 * the next action, with these in place of the real ones; null goes back to
 * the real ones.
 */
export function setDriveServices(services: Partial<DriveServices> | null): void {
  serviceOverrides = services ? { ...services } : {};
  madeServices = null;
}

/** The services for `config`, made once (and again when the configuration or the overrides change). */
function servicesFor(config: DriveConfig): DriveServices {
  if (madeServices === null || madeServices.config !== config) {
    madeServices = { config, services: createDriveServices(config, serviceOverrides) };
  }
  return madeServices.services;
}

/* ──────────────────────────────── Actions ────────────────────────────────── */

/** How many files the Recent list shows. */
export const DRIVE_RECENT_LIMIT = 20;

/** The store-side helpers the actions stand on, handed in by `store.ts`. */
export interface DriveInternals {
  /** Replace the model with a file's text and resolve once the library has settled. */
  openText(text: string, fmt: ModelFormat, opts?: { sameProject?: boolean }): Promise<void>;
  /** Resolve once the boot-time library load has settled. */
  whenLibraryReady(): Promise<void>;
  /** Resolve once no library load is running. */
  whenLibrarySettled(): Promise<void>;
  /** Fire a pending recompute now (and nothing when none is pending). */
  flushRecompute(): void;
  /** A recompute a local model edit forced is pending: it will replace the text buffer, typed or not. */
  forcedRecomputePending(): boolean;
  /** The text the live model was last applied from, or null. */
  lastAppliedText(): string | null;
  /** Text typed in the Text view and not applied yet has a parse error: applying it would make the parser's recovery the model. */
  typedTextFaulted(): boolean;
  /**
   * Before a save in this browser: apply text typed in the Text view, unless
   * it has a parse error, or a collaboration room is connected and the save
   * is not `replacing` — then why it was kept back; `'over-changes'` when it
   * was applied over a field's change made since the typing began; else null.
   */
  applyTypedTextToSave(opts?: { replacing?: boolean }): TypedTextNote | null;
  /** The model is what could be read of a text with a syntax error, at that line: this browser stores no such model. */
  readingFault(): { readLine: number } | null;
  /** After a save to Google Drive: say so when the file holds such a reading, and not the text it was read from. */
  sayReadingInDrive(): void;
  /** Text typed in the Text view and not applied stands over a field's change: applying it drops the change. */
  typedOverChanges(): boolean;
  /** Say in the strip that typed text was applied over a field's change; `replaced` names the command that replaced the model after. */
  sayTypedTextOverChanges(replaced?: string): void;
  /** After a save in this browser alone: say in the strip what it kept back, or take down an earlier such note. */
  sayWhatTheBrowserKept(kept: TypedTextNote | null): void;
  /** The model's text as it stands, for `savedText` — null when it cannot be written as text. */
  savedTextNow(): string | null;
  /**
   * A save in this browser still being stored: resolves with whether the
   * browser kept it, once `savedText` says so — or null when none is.
   */
  browserSaving(): Promise<boolean> | null;
  /** How many edits the SDK on `window.sysml` has made to the model on screen: it moves on each one. */
  sdkEdits(): number;
}

/** What a failing action was about: the wording, and where the failure lands. */
interface Attempt {
  op: DriveMessageOp;
  name?: string;
  /** What Retry, or "Sign in and continue", runs again. */
  again?: DrivePendingOp;
  /** A `?drive=` link's open: its failures land on the link (the gate), not in a notice. */
  link?: boolean;
}

/** One action's gateway calls, each renewing a refused token once (see `caller`). */
type Call = <T>(request: () => Promise<T>) => Promise<T>;

/**
 * The Drive actions over the store's `set`/`get`, spread into `useAppStore`.
 */
export function createDriveActions(
  set: StoreApi<AppState>['setState'],
  get: StoreApi<AppState>['getState'],
  internals: DriveInternals,
): DriveActions {
  /** Merge `fields` into the drive slice. */
  const patch = (fields: Partial<DriveState>): void => set((s) => ({ drive: { ...s.drive, ...fields } }));

  // Moves whenever the model stops being the attached file's — a command
  // replaced it (every detach, attached file or not), another file was
  // attached, or the user signed out. An action that awaited compares it
  // before writing to, or attaching, a file: the model it read may be gone.
  let attachment = 0;
  // Moves at every sign-out. An action begun before one does not renew a
  // token (its popup would sign the user back in) or show what it read.
  let signOutCount = 0;
  // The sign-in whose current token Google refused (a 401): that token is
  // not used again, and the next action signs in afresh. A note about the
  // token, never the token.
  let refusedBy: DriveAuth | null = null;
  // What the last save said of another save it replaced, or may have: a command that follows it at once leaves that standing.
  let raceNote: string | null = null;
  const standingRaceNote = (): DriveNotice | null => {
    const notice = get().drive.notice;
    return raceNote !== null && notice?.message.includes(raceNote) === true ? notice : null;
  };
  // What a standing guard prompt runs once the user goes on.
  let guarded: { prompt: Extract<DrivePrompt, { kind: 'guard' }>; run: () => void | Promise<void> } | null = null;

  // The command that waits for the answer to a `save-over` question.
  let afterSaveOver: { prompt: DrivePrompt; run: () => void | Promise<void> } | null = null;

  const configured = (): boolean => get().drive.configStatus === 'ready' && get().drive.config !== null;
  const services = (): DriveServices => servicesFor(get().drive.config as DriveConfig);
  const hasSession = (auth: DriveAuth): boolean => refusedBy !== auth && auth.token() !== null;

  /** Sign in without the account chooser (a brief window), as the account already signed in. */
  const signInAgain = (auth: DriveAuth): Promise<DriveSession> => {
    const email = get().drive.account?.email;
    return auth.signIn(email ? { prompt: '', hint: email } : { prompt: '' });
  };

  const signedIn = (auth: DriveAuth, session: DriveSession): void => {
    if (refusedBy === auth) refusedBy = null;
    patch({ expiresAt: session.expiresAt, authReady: true });
  };

  /** Who is signed in, from Drive's `about` — or an unknown account when Drive will not say. */
  const loadAccount = async (svc: DriveServices): Promise<void> => {
    const epoch = signOutCount;
    let account: DriveAccount;
    try {
      account = await svc.gateway.about();
    } catch (err) {
      console.warn('Google Drive: could not read the signed-in account', errorText(err));
      account = { email: null, name: null };
    }
    // Signed out meanwhile: nobody is signed in to name.
    if (signOutCount === epoch) patch({ account });
  };

  /**
   * Whose the current token is, when Drive says so and it is not `shown`'s
   * (case aside); else null — the same account, or Drive would not say.
   */
  const otherAccount = async (svc: DriveServices, shown: string | null): Promise<DriveAccount | null> => {
    if (shown === null) return null;
    let now: DriveAccount;
    try {
      now = await svc.gateway.about();
    } catch (err) {
      console.warn('Google Drive: could not read the account of the renewed sign-in', errorText(err));
      return null;
    }
    return now.email !== null && now.email.toLowerCase() !== shown.toLowerCase() ? now : null;
  };

  /**
   * After a renewal, before the action that asked for it goes on: the brief
   * window's `login_hint` is only a hint, and when the account shown here is
   * no longer signed in to Google, the user can pick another in it. Another
   * account's token is a new session — the attached file and the Recent list
   * were the other account's — so the slice says whose it is now, and the
   * action stops, saying why. An action begun before a sign-out (`begun`)
   * stops without a word.
   */
  const sameAccount = async (svc: DriveServices, begun: number): Promise<void> => {
    const shown = get().drive.account?.email ?? null;
    const now = await otherAccount(svc, shown);
    if (signOutCount !== begun) throw signedOutError();
    if (now === null || shown === null) return;
    attachment++;
    guarded = null;
    patch({ account: now, recent: null, file: null, conflict: null, prompt: null, pending: null });
    throw new DriveRefusal(DRIVE_MESSAGES.otherAccount(now.email ?? '', shown));
  };

  /**
   * Make sure a token is there for the action calling this — its FIRST
   * statement, before anything is awaited, so that when a sign-in is needed
   * its popup opens inside the click's own user activation. Null when the
   * session is live and shown; otherwise the sign-in, which the action
   * awaits. Signed out, that is the first sign-in, with Google's account
   * chooser; a renewal is checked for being the same account.
   */
  const ensureSession = (svc: DriveServices): Promise<void> | null => {
    if (hasSession(svc.auth)) {
      // A token while nobody is shown signed in: Google's window answered
      // after it had reported closing (`createGisPopupAuth` keeps that late
      // token). The session is real, so it is shown — whose it is, and Sign
      // out with it — before anything is done with it.
      return get().drive.account === null ? loadAccount(svc) : null;
    }
    const first = get().drive.account === null;
    const begun = signOutCount;
    const signingIn = first ? svc.auth.signIn({ prompt: 'select_account' }) : signInAgain(svc.auth);
    return signingIn.then(async (session) => {
      signedIn(svc.auth, session);
      if (first) await loadAccount(svc);
      else await sameAccount(svc, begun);
    });
  };

  /**
   * One action's gateway calls, for an action begun at sign-out count
   * `begun`. A call Google answers 401 renews the token once — a silent
   * sign-in, necessarily after an await — and is made again; when that
   * sign-in does not happen, the action is to be resumed by a click
   * ({@link DriveSignInNeeded}). A second refusal is a failure.
   */
  const caller = (svc: DriveServices, begun: number): Call => {
    let renewed = false;
    return async <T>(request: () => Promise<T>): Promise<T> => {
      try {
        return await request();
      } catch (err) {
        if (!tokenRefused(err)) throw err;
        // No token because the user signed out since: not one to renew.
        if (signOutCount !== begun) throw signedOutError();
        refusedBy = svc.auth;
        if (renewed) throw err;
        renewed = true;
        let session: DriveSession;
        try {
          session = await signInAgain(svc.auth);
        } catch (authErr) {
          // Ended by a sign-out meanwhile: nothing to resume.
          if (authErr instanceof DriveAuthError && authErr.reason === 'signed-out') throw authErr;
          throw new DriveSignInNeeded(authErr);
        }
        signedIn(svc.auth, session);
        await sameAccount(svc, begun);
        try {
          return await request();
        } catch (again) {
          if (tokenRefused(again)) refusedBy = svc.auth;
          throw again;
        }
      }
    };
  };

  /** A `?drive=` link whose open was cut short by a sign-out waits for a sign-in again (the gate offers one). */
  const linkWaits = (): void => {
    const link = get().drive.link;
    if (link !== null && link.status === 'opening') patch({ link: { ref: link.ref, status: 'pending' } });
  };

  /**
   * Put a failure where the user sees it: the link's gate, `pending`, or a
   * notice — for an action begun at sign-out count `begun`.
   */
  const fail = (err: unknown, what: Attempt, begun: number): void => {
    // A sign-in, or an action, ended by a sign-out: nothing went wrong. Nor
    // is anything said of one that failed after the user signed out since it
    // began — the session it would land in may be somebody else's by now,
    // and a failure may name the file.
    if (signOutCount !== begun || (err instanceof DriveAuthError && err.reason === 'signed-out')) {
      if (what.link) linkWaits();
      return;
    }
    if (err instanceof DriveSignInNeeded && what.again !== undefined && !what.link) {
      patch({ pending: what.again });
      return;
    }
    const message = driveMessage(err, what);
    console.warn(`Google Drive: ${what.op} did not complete —`, errorText(err));
    if (what.link) {
      const link = get().drive.link;
      if (link !== null) patch({ link: { ref: link.ref, status: 'failed', error: message } });
      return;
    }
    // A new file Drive may have created already is not created again on a
    // click: it could make a second one.
    const uncertainCreate = what.op === 'save-as' && createMayHaveLanded(err);
    const retry = what.again !== undefined && retryable(err) && !uncertainCreate ? what.again : undefined;
    patch({
      notice: { kind: 'error', message, retryable: retry !== undefined, ...(retry !== undefined ? { retry } : {}) },
    });
  };

  /**
   * Run a Drive action that needs a session: `ensureSession` first — before
   * any await, see there — then `body`, with the action marked `busy`; a
   * failure lands where {@link fail} puts it. `start` is merged into the
   * slice as the action begins. `body` gets the sign-out count the action
   * began at: what it learns after a sign-out is not the slice's to keep.
   * Never rejects.
   */
  const attempt = (
    busy: NonNullable<DriveState['busy']>,
    what: Attempt,
    body: (svc: DriveServices, call: Call, begun: number) => Promise<void>,
    start: Partial<DriveState> = {},
  ): Promise<void> => {
    const svc = services();
    // Taken now, at the click: a sign-out from here on ends the action.
    const begun = signOutCount;
    const session = ensureSession(svc);
    const call = caller(svc, begun);
    // A parked action stays parked — "Sign in and continue" still runs it —
    // unless this is the same action run again.
    const parked = get().drive.pending;
    const supersedes = parked !== null && what.again !== undefined && what.again.op === parked.op;
    patch({ busy, notice: busy === 'opening' ? standingRaceNote() : null, ...(supersedes ? { pending: null } : {}), ...start });
    return (async () => {
      try {
        if (session) await session;
        await body(svc, call, begun);
      } catch (err) {
        fail(err, what, begun);
      } finally {
        // After a sign-out, `busy` is the sign-out's, or a later action's.
        if (signOutCount === begun) patch({ busy: null, opening: null });
      }
    })();
  };

  const refuseOffline = (): void =>
    patch({ notice: { kind: 'error', message: DRIVE_MESSAGES.offline, retryable: false } });

  /**
   * Connected to a collaboration room: its peers change the model, so no Drive
   * file is opened or attached meanwhile — joining (and every reconnection)
   * lets go of the attached one, see `connectCollab` — or Save to Drive would
   * write whatever a peer put in the model into the student's own file.
   */
  const inRoom = (): boolean => get().collab.connected;
  const refuseInRoom = (): void =>
    patch({ notice: { kind: 'info', message: DRIVE_MESSAGES.inRoom, retryable: false }, prompt: null });

  /** The name of the file `id`, when the Recent list or the attached file knows it — for "Opening <name>…". */
  const knownName = (id: string): string | null => {
    const d = get().drive;
    return d.recent?.find((f) => f.id === id)?.name ?? (d.file?.id === id ? d.file.name : null);
  };

  /**
   * The Save-as form, prefilled from the project name — or, for a copy, from
   * the attached file's. Signed out (Ctrl/Cmd+Shift+S with the panel never
   * opened), Google's sign-in script starts loading now: the form's Save
   * signs in, and its popup must open inside that click.
   */
  const openSaveAs = (asCopy: boolean): void => {
    const s = get();
    const file = s.drive.file;
    const suggested = asCopy && file ? copyName(file.name) : driveFileName(s.projectName || 'model');
    patch({ prompt: { kind: 'saveas', suggested, asCopy }, notice: null });
    if (s.drive.account === null && !s.drive.authReady) void get().drivePrepare();
  };

  /**
   * Save the project in this browser too (Save / Ctrl+S with a Drive file
   * attached, the offline row's Save). Resolves with whether the browser kept
   * it — see {@link browserSaveFailed} for when it did not. A model that is only
   * what could be read of a text with a syntax error is not stored over the copy
   * there, and the browser refused nothing: the caller says so. `asked`: another
   * copy is stored under that name, nothing was stored, and the strip asks.
   */
  const browserSave = async (name?: string, over?: string): Promise<boolean | 'asked'> => {
    if (internals.readingFault() !== null) return true;
    try {
      await get().saveProject(name, over === undefined ? {} : { over });
      return true;
    } catch (err) {
      if (err instanceof ProjectInTheWay) return 'asked';
      console.warn('Saving in this browser did not complete', errorText(err));
      return false;
    }
  };

  /**
   * Say that the browser refused its copy (full, or its storage blocked): the
   * copy Save promises beside the Drive one is not there. Beside a failure
   * the strip already shows, in the same row.
   */
  const browserSaveFailed = (): void => {
    const notice = get().drive.notice;
    // Without Google Drive here the strip has no error row (that one names its privacy page).
    if (!configured()) patch({ notice: { kind: 'info', message: DRIVE_MESSAGES.browserNotSaved, retryable: false } });
    else
      patch({
        notice:
          notice?.kind === 'error'
            ? { ...notice, message: `${notice.message} ${DRIVE_MESSAGES.browserSaveFailed}` }
            : { kind: 'error', message: DRIVE_MESSAGES.browserSaveFailed, retryable: false },
      });
  };

  /** {@link browserSave}, saying so when the browser refused it. */
  const saveInBrowser = async (): Promise<void> => {
    const kept = await browserSave();
    if (kept === false) browserSaveFailed();
    else if (internals.readingFault() !== null) internals.sayWhatTheBrowserKept(internals.readingFault());
  };

  /**
   * Keep the Recent list current with a file just written by an action begun
   * at sign-out count `begun` — not after a sign-out: the list is somebody
   * else's then, or nobody's.
   */
  const remember = (meta: DriveFileMeta, begun: number): void => {
    const recent = get().drive.recent;
    if (recent !== null && signOutCount === begun) patch({ recent: [meta, ...recent.filter((f) => f.id !== meta.id)] });
  };

  /**
   * The text to upload, steps 1–4 of a save: what the user typed is made the
   * model first (unless that very text was applied already — a faulted file
   * reads `textDirty` without anyone typing, and every apply is an undo
   * step); an edit's pending recompute is fired, never a fresh one (that
   * would erase a faulted file's parse rows); a model the serializer refuses,
   * or one larger than an upload carries, is not sent at all.
   *
   * One recompute goes FIRST: one a local model edit forced. It replaces the
   * text buffer whatever was typed there — that is what an edit does to text
   * nobody applied — so applying that buffer before it would put the older
   * text back over the edit, and the edit would be neither in the model nor
   * in the upload. Typing after the edit takes the force off, and the typed
   * text wins, as it does without Drive.
   */
  const payloadNow = async (applied: { over: boolean }): Promise<string> => {
    if (internals.forcedRecomputePending()) internals.flushRecompute();
    const s = get();
    if (s.textDirty && s.textBuffer !== internals.lastAppliedText()) {
      // Applied over a field's change kept back from it: the save says so (`saveAttached`).
      if (internals.typedOverChanges()) applied.over = true;
      s.applyText();
    }
    // An apply merges the library again, and the refresh after it lays the
    // text out as this app writes it: that is the text to upload. The apply
    // is this one, or one made just before the save — Save and Ctrl/Cmd+S
    // apply the text first (`runSave`), so the browser save holds it too.
    await internals.whenLibrarySettled();
    internals.flushRecompute();
    const { serializeError, textBuffer } = get();
    if (serializeError !== null) throw new DriveRefusal(DRIVE_MESSAGES.cannotSerialize);
    const payload = withFinalNewline(textBuffer);
    if (utf8Length(payload) > DRIVE_UPLOAD_MAX_BYTES) throw new DriveRefusal(DRIVE_MESSAGES.tooLarge);
    return payload;
  };

  /** Update the attached file — still attachment `gen` — with `fields`. */
  const markFile = (gen: number, fields: Partial<DriveFile>): void => {
    const file = get().drive.file;
    if (file !== null && attachment === gen) patch({ file: { ...file, ...fields } });
  };

  /**
   * Whether Drive's copy changed since this app last read or wrote it — by
   * CONTENT. The content hash first: it moves with the content and with
   * nothing else. Then the head revision, then the modified time. Never
   * `version`, which a rename or a share moves too.
   */
  const contentMoved = (known: DriveFileMeta, remote: DriveFileMeta): boolean => {
    if (known.md5Checksum !== undefined && remote.md5Checksum !== undefined) {
      return known.md5Checksum !== remote.md5Checksum;
    }
    if (known.headRevisionId !== undefined && remote.headRevisionId !== undefined) {
      return known.headRevisionId !== remote.headRevisionId;
    }
    return known.modifiedTime !== remote.modifiedTime;
  };

  /**
   * After an upload: say so when another save reached Drive between the look at the file and the upload, for Drive has
   * no write that asks first. Drive's `version` moves with every change, so one step up means there was none. Otherwise
   * the file's history tells: a content after the one this save meant to replace (`base`) and before this one (`ours`),
   * and like neither of them. Where it cannot be told, that is said.
   */
  const sayWhatWasReplaced = async (
    svc: DriveServices,
    call: Call,
    gen: number,
    base: DriveFileMeta,
    ours: DriveFileMeta,
  ): Promise<void> => {
    if (Number(ours.version) === Number(base.version) + 1) return;
    let revisions: DriveRevision[] | null = null;
    try {
      revisions = await call(() => svc.gateway.revisions(refOf(ours)));
    } catch (err) {
      console.warn('Google Drive: could not read the versions of the file', errorText(err));
    }
    if (attachment !== gen) return;
    const say = (message: string): void => {
      raceNote = message;
      patch({ notice: { kind: 'info', message, retryable: false } });
    };
    const before = revisions?.find((rev) => rev.id === base.headRevisionId);
    const mine = revisions?.find((rev) => rev.id === ours.headRevisionId);
    if (!revisions || !before || !mine) return say(DRIVE_MESSAGES.saveOrderUnknown(ours.name));
    const at = (rev: DriveRevision): number => Date.parse(rev.modifiedTime);
    const lost = revisions.filter(
      (rev) =>
        rev !== before &&
        rev !== mine &&
        at(rev) >= at(before) &&
        at(rev) <= at(mine) &&
        // The same text again (this upload, sent twice after a server failure) is no loss.
        (rev.md5Checksum === undefined || (rev.md5Checksum !== ours.md5Checksum && rev.md5Checksum !== base.md5Checksum)),
    );
    const last = lost.sort((a, b) => at(a) - at(b)).pop();
    if (last) say(DRIVE_MESSAGES.savedOverAnother(ours.name, last.by, driveTime(last.modifiedTime)));
  };

  /**
   * Step 5 of a save: write `payload` over the attached file — after checking
   * Drive's copy is still the one this app knows, unless the user chose to
   * overwrite. A file gone, or no longer editable, is marked so; one changed
   * in Drive becomes a conflict, and nothing is written.
   */
  const writeAttached = async (
    svc: DriveServices,
    call: Call,
    gen: number,
    payload: string,
    check: boolean,
    begun: number,
  ): Promise<void> => {
    const known = get().drive.file;
    if (known === null || attachment !== gen) return; // the model is no longer the file's
    const ref = refOf(known);
    // The version this save means to replace: the one the check finds, or the one the user chose to overwrite.
    let replaces: DriveFileMeta = get().drive.conflict?.remote ?? known;
    try {
      if (check) {
        const remote = await call(() => svc.gateway.get(ref));
        if (attachment !== gen) return;
        if (remote.trashed) return markFile(gen, { trashed: true });
        if (!remote.canEdit) return markFile(gen, { canEdit: false });
        if (contentMoved(known, remote)) {
          patch({ conflict: { remote } });
          return;
        }
        replaces = remote;
      }
      let meta: DriveFileMeta;
      try {
        meta = await call(() => svc.gateway.update(ref, payload));
      } catch (err) {
        // Drive answered the upload without saying what became of it: an
        // answer that did not parse came with a 2xx (the text is there), a
        // server failure may have come after the write. Not "nothing was
        // changed", and no Retry as if it were: the next save's content check
        // asks which version to keep if Drive did take it.
        if (!writeMayHaveLanded(err)) throw err;
        console.warn('Google Drive: the save may have landed —', errorText(err));
        throw new DriveRefusal(DRIVE_MESSAGES.saveUncertain);
      }
      remember(meta, begun);
      // Replaced while the upload was in flight: the file now holds the model
      // it was attached to, and the new model stays unattached.
      const file = get().drive.file;
      if (file === null || attachment !== gen) return;
      // Drive holds this text now: nothing a command would replace is lost.
      set((s) => ({
        savedText: payload,
        savedInVersions: false,
        savedIn: 'drive',
        drive: { ...s.drive, file: { ...withMeta(file, meta), savedText: payload, rewrites: false }, conflict: null },
      }));
      await sayWhatWasReplaced(svc, call, gen, replaces, meta);
    } catch (err) {
      if (err instanceof DriveNotFoundError) return markFile(gen, { trashed: true });
      if (err instanceof DriveForbiddenError && err.reason === 'insufficientFilePermissions') {
        return markFile(gen, { canEdit: false });
      }
      throw err;
    }
  };

  /**
   * Save the attached file: checked against Drive's copy, or — `overwrite` —
   * not. `inBrowser` saves the project in this browser too: the model the
   * upload is made from — or, when typed text with a parse error is about to
   * be applied for the upload, the model as it stood before: the parser's
   * recovery of that text is not what is on screen, and would overwrite the
   * last good copy in this browser.
   */
  const saveAttached = (opts: {
    overwrite: boolean;
    inBrowser: boolean;
    replacing?: { over: boolean };
  }): Promise<void> => {
    const file = get().drive.file;
    if (file === null) return opts.inBrowser ? saveInBrowser() : Promise.resolve();
    const gen = attachment;
    let savedInBrowser = !opts.inBrowser;
    let browserRefused = false;
    let keptBack = false;
    const applied = { over: false };
    const inBrowser = async (): Promise<void> => {
      savedInBrowser = true;
      keptBack = internals.readingFault() !== null;
      if ((await browserSave()) === false) browserRefused = true;
    };
    const saving = attempt(
      'saving',
      { op: 'save', name: file.name, again: opts.overwrite ? { op: 'save', overwrite: true } : { op: 'save' } },
      async (svc, call, begun) => {
        if (!savedInBrowser && !internals.forcedRecomputePending() && internals.typedTextFaulted()) await inBrowser();
        const payload = await payloadNow(applied);
        if (!savedInBrowser) await inBrowser();
        await writeAttached(svc, call, gen, payload, !opts.overwrite, begun);
      },
    );
    // Whatever became of the Drive save — no session, a refusal — the browser
    // save the user asked for still happens; and a browser that refused it
    // is said so once the Drive save has said its own.
    const done = savedInBrowser ? saving : saving.then(() => (savedInBrowser ? undefined : inBrowser()));
    return done.then(() => {
      if (browserRefused) browserSaveFailed();
      // Neither place holds the model, or Drive holds what was read of a text and not the text.
      if (keptBack && driveDirty(get())) internals.sayWhatTheBrowserKept(internals.readingFault());
      else if (get().drive.file !== null && !driveDirty(get())) internals.sayReadingInDrive();
      // The text went over a field's change whatever became of the upload: said after the save's own notice.
      if (!applied.over) return;
      if (opts.replacing) opts.replacing.over = true;
      else internals.sayTypedTextOverChanges();
    });
  };

  /** Reload the attached file from Drive over the model: one Undo step back to it. */
  const reloadAttached = (): Promise<void> => {
    const file = get().drive.file;
    if (file === null) return Promise.resolve();
    const ref = refOf(file);
    const gen = attachment;
    return attempt(
      'opening',
      { op: 'open', name: file.name, again: { op: 'open', arg: ref.id, ref, from: file.openedFrom, reload: true } },
      async (svc, call) => {
        const meta = await call(() => svc.gateway.get(ref));
        if (meta.trashed) {
          markFile(gen, { trashed: true });
          patch({ conflict: null });
          return;
        }
        const text = await call(() => svc.gateway.download(ref));
        if (attachment !== gen) return;
        if (detectFormat(meta.name, text) !== 'sysml') throw new DriveRefusal(DRIVE_MESSAGES.unknownFormat(meta.name));
        // No pushUndo here: applying the text pushes its one step itself, and
        // a second would snapshot the same model twice. An edit made while
        // the file downloaded is in that step too.
        await internals.openText(text, 'sysml', { sameProject: true });
        const current = get().drive.file;
        if (current === null || attachment !== gen) return;
        const opened = asOpened(text);
        set((s) => ({
          savedText: opened.savedText,
          savedPins: pinsMark(s.diagramPins),
          savedIn: 'drive',
          drive: { ...s.drive, file: { ...withMeta(current, meta), ...opened }, conflict: null },
        }));
      },
      { opening: file.name },
    );
  };

  /**
   * What an attached file knows of the text it was just opened (or reloaded)
   * from, once the library settled over it. Saved is the Text view's text —
   * the app's layout of what Drive holds — unless the model changed since the
   * text was applied (an edit, an Undo while the library merged): then it is
   * the text as fetched, so the change reads unsaved, and whether a save
   * rewrites the file cannot be told. Nor can it when a syntax error kept the
   * text as fetched: the app never laid it out. Text typed in the Text view
   * while the library merged is not Drive's either — the refresh keeps it,
   * "not yet applied" — so saved is then the model's own text, and the typed
   * text reads unsaved.
   */
  const asOpened = (text: string): Pick<DriveFile, 'savedText' | 'rewrites'> => {
    const asFetched = { savedText: withFinalNewline(text), rewrites: true };
    if (internals.lastAppliedText() !== text) return asFetched;
    const s = get();
    if (s.textDirty && s.textBuffer !== text) {
      // Typed since the apply. Over a syntax error the model is the parser's
      // recovery, which Drive does not hold either.
      if (s.diagnostics.some((d) => d.ruleId === 'parse' && d.severity === 'error')) return asFetched;
      const savedText = internals.savedTextNow() ?? withFinalNewline(text);
      return { savedText, rewrites: laidOutElsewhere(text, savedText) };
    }
    const savedText = withFinalNewline(s.textBuffer);
    return { savedText, rewrites: s.textDirty || laidOutElsewhere(text, savedText) };
  };

  /**
   * What stays parked when the model stops being the attached file's: an
   * open of a file, which replaces the model anyway — not a save, an
   * overwrite or a reload, which were about the file let go.
   */
  const parkedAcrossSwitch = (pending: DrivePendingOp | null): DrivePendingOp | null =>
    pending?.op === 'open' && !pending.reload ? pending : null;

  /** Put the guard's question to the user: the strip asks it, and `run` waits for the answer. */
  const ask = (prompt: Extract<DrivePrompt, { kind: 'guard' }>, run: () => void | Promise<void>): void => {
    guarded = { prompt, run };
    patch({ prompt, notice: null });
  };

  /**
   * Run `run` — a command that replaces the model, or lets go of the
   * attached file — unless that would lose something; then the strip asks
   * first (see `driveGuard`). Resolves with `run` when it ran at once, or
   * once a save it waited for was stored. `refused`: the browser has just
   * refused that save, and the question says so.
   *
   * An attached Drive file decides alone: what it holds is not lost, whatever
   * this browser holds — unless it is gone from Drive. Without one, or with
   * one gone (whose unsaved changes no Save to Drive can keep), the question
   * is whether anything holds the model at all; a command that keeps the
   * model (`detach`) has nothing to ask then.
   */
  const guard = (
    label: string,
    variant: 'dirty' | 'open' | 'detach',
    run: () => void | Promise<void>,
    refused = false,
  ): Promise<void> => {
    // An edit whose recompute is still waiting has not reached the text, and
    // the text is what is compared: it counts.
    internals.flushRecompute();
    const s = get();
    const file = s.drive.file;
    // Saved as of its click, but the browser may still refuse it.
    const saving = internals.browserSaving();
    let prompt: Extract<DrivePrompt, { kind: 'guard' }> | null = null;
    const gone = file?.trashed === true;
    if (driveDirty(s) && !gone) prompt = { kind: 'guard', label, variant: 'dirty' };
    else if ((file !== null && !gone) || variant === 'detach') prompt = null;
    else if (variant === 'open') {
      // A Drive open runs inside the click, where its sign-in may open a
      // window: a save still being stored is asked about, not waited for.
      if (saving !== null || browserDirty(s)) prompt = { kind: 'guard', label, variant: 'open' };
    } else if (saving !== null) {
      // Decided once the browser has kept the save, or refused it.
      return saving.then((kept) => {
        const prompt = get().drive.prompt;
        // Another copy has the project's name: that question first, then this command's.
        if (prompt?.kind === 'save-over') afterSaveOver = { prompt, run: () => guard(label, variant, run) };
        else return guard(label, variant, run, !kept);
      });
    } else if (browserDirty(s)) {
      prompt = { kind: 'guard', label, variant: 'browser', ...(refused ? { refused } : {}) };
    }
    if (prompt === null) return Promise.resolve(run());
    ask(prompt, run);
    return Promise.resolve();
  };

  /**
   * The `browser` question's Save: the project in this browser, text typed in
   * the Text view applied first, so the save holds what is on screen.
   * Resolves with whether the browser kept it. Typed text with a syntax error
   * is not saved — the parser's recovery of it is not what is on screen, and
   * the strip's Save is disabled then. Applied in a collaboration room too,
   * where Save keeps it back: the command replaces the room's model right
   * after. A note that an earlier save kept typed text back goes: this copy
   * holds it. A text applied over a field's change (`'over-changes'`) is
   * told to the caller through `replacing.over`: it says so once the command
   * has replaced the model, in words that do not promise one Undo
   * (`typedTextSavedOverChangesThenReplaced`: it takes two).
   */
  const saveBeforeReplacing = async (replacing: { over: boolean }): Promise<boolean | 'asked'> => {
    const note = internals.applyTypedTextToSave({ replacing: true });
    if (note !== null && note !== 'over-changes') return false;
    if (note === 'over-changes') replacing.over = true;
    const kept = await browserSave();
    if (kept === true) internals.sayWhatTheBrowserKept(null);
    return kept;
  };

  /**
   * Run a parked action again. Each one starts with its own `ensureSession`,
   * inside the caller's click. An open goes through the guard again: the
   * model may have been edited since it was parked.
   */
  const runAgain = (op: DrivePendingOp): Promise<void> => {
    switch (op.op) {
      case 'save':
        return op.overwrite ? get().driveResolveConflict('overwrite') : get().driveSave();
      case 'save-as':
        return get().driveSaveAs(op.arg, { asCopy: op.asCopy });
      case 'open':
        return op.reload
          ? get().driveResolveConflict('reload')
          : guard('Open from Drive', 'open', () => get().driveOpen(op.ref, op.from));
    }
  };

  return {
    drivePrepare() {
      if (!configured()) return Promise.resolve();
      let ready: Promise<void>;
      try {
        ready = services().auth.ready();
      } catch (err) {
        ready = Promise.reject(err);
      }
      return ready.then(
        () => {
          if (!get().drive.authReady) patch({ authReady: true });
          // Loaded this time, after an earlier load failed: the notice of that
          // failure — whose advice was to try again — no longer holds.
          if (get().drive.notice?.message === DRIVE_MESSAGES.scriptFailed) patch({ notice: null });
        },
        (err: unknown) => {
          console.warn("Google Drive: Google's sign-in script did not load", errorText(err));
          const link = get().drive.link;
          // A `?drive=` link's gate is the one place a sign-in is offered
          // then, and it shows no notice: the failure goes on the link, whose
          // "Try again" loads the script again (`driveLinkRetry`).
          if (link?.status === 'pending') {
            patch({
              authReady: false,
              link: { ref: link.ref, status: 'failed', error: DRIVE_MESSAGES.scriptFailedOnLink },
            });
            return;
          }
          patch({
            authReady: false,
            notice: { kind: 'error', message: driveMessage(err, { op: 'sign-in' }), retryable: false },
          });
        },
      );
    },

    driveSignIn() {
      const d = get().drive;
      if (!configured() || d.busy !== null) return Promise.resolve();
      if (!d.online) {
        refuseOffline();
        return Promise.resolve();
      }
      const svc = services();
      // FIRST, inside the click: the account chooser's popup.
      const signingIn = svc.auth.signIn({ prompt: 'select_account' });
      const epoch = signOutCount;
      patch({ busy: 'signing-in', notice: null });
      return (async () => {
        try {
          signedIn(svc.auth, await signingIn);
          await loadAccount(svc);
          try {
            const recent = await svc.gateway.list(DRIVE_RECENT_LIMIT);
            if (signOutCount === epoch) patch({ recent });
          } catch (err) {
            console.warn('Google Drive: could not list recent files', errorText(err));
          }
        } catch (err) {
          fail(err, { op: 'sign-in' }, epoch);
        } finally {
          // After a sign-out, `busy` is the sign-out's, or a later action's.
          if (signOutCount === epoch) patch({ busy: null });
        }
      })();
    },

    driveSignOut() {
      const d = get().drive;
      // A second click while the first is revoking: one sign-out is enough
      // (and a second would open a sign-in window to revoke nothing).
      if (!configured() || d.busy === 'signing-out') return Promise.resolve();
      const svc = services();
      const live = hasSession(svc.auth);
      // Google answered the current token with a 401: it takes it no more.
      const refused = refusedBy === svc.auth;
      // FIRST, inside the click: revoking needs a token Google still accepts,
      // and after the hour there is none — so sign in again (a brief window)
      // before anything else, while the click still allows a window.
      const renewing = !live && d.account !== null ? signInAgain(svc.auth) : null;
      const shown = d.account?.email ?? null;
      // From here on, nothing begun before writes to or attaches a file,
      // renews a token, or shows what it read: the user signed out.
      signOutCount++;
      attachment++;
      guarded = null;
      patch({ busy: 'signing-out', notice: null });
      return (async () => {
        let notice: DriveNotice | null = null;
        // The account the renewal's window came back as, when not the one
        // signed in here: its token is the one revoked (the only one held),
        // and the account shown here keeps its access — which the user is told.
        let other: DriveAccount | null = null;
        try {
          if (renewing !== null) {
            try {
              signedIn(svc.auth, await renewing);
              other = await otherAccount(svc, shown);
            } catch (err) {
              // No token Google would take, so nothing is revoked. Signed out
              // all the same: the sign-in forgets the token it holds (one
              // Google refused is still held while its hour lasts), ends any
              // sign-in still waiting, and drops a late answer to one.
              console.warn('Google Drive: sign-out could not renew the sign-in to revoke it', errorText(err));
              const outcome = await svc.auth.signOut();
              if (!outcome.revoked) {
                const message = refused ? DRIVE_MESSAGES.nothingRevokedRefused : DRIVE_MESSAGES.nothingRevoked;
                notice = { kind: 'error', message, retryable: false };
              }
              return;
            }
          } else if (!live) {
            // Never signed in here: nothing to revoke, and nothing to say.
            await svc.auth.signOut();
            return;
          }
          const outcome = await svc.auth.signOut();
          if (other !== null && shown !== null) {
            notice = { kind: 'error', message: DRIVE_MESSAGES.revokedOther(other.email ?? '', shown), retryable: false };
          } else if (!outcome.revoked) {
            const message = outcome.hadToken ? DRIVE_MESSAGES.revokeUnconfirmed : DRIVE_MESSAGES.nothingRevoked;
            notice = { kind: 'error', message, retryable: false };
          }
        } finally {
          patch({
            account: null,
            expiresAt: null,
            recent: null,
            file: null,
            conflict: null,
            prompt: null,
            pending: null,
            busy: null,
            opening: null,
            notice,
          });
        }
      })();
    },

    driveSave(opts = {}) {
      const inBrowser = opts.alsoInBrowser === true;
      const asked = (): Promise<void> => (inBrowser ? saveInBrowser() : Promise.resolve());
      const d = get().drive;
      if (!configured() || d.busy !== null) return asked();
      if (d.file === null) {
        openSaveAs(false);
        return asked();
      }
      if (!d.online) {
        refuseOffline();
        return asked();
      }
      // The first save of a file this app did not write asks before rewriting
      // it in this app's layout (and dropping a `//` comment inside a statement).
      if (d.file.rewrites && !d.file.rewriteAcknowledged) {
        patch({ prompt: { kind: 'rewrite' }, notice: null });
        return asked();
      }
      return saveAttached({ overwrite: false, inBrowser, ...(opts.replacing ? { replacing: opts.replacing } : {}) });
    },

    async driveSaveLocal() {
      // Typed text is the model only once applied — unless it has a parse
      // error: the parser's recovery of it is not what is on screen, and the
      // model is kept as it stands (the editor still reads "not yet applied"),
      // as Save and Ctrl/Cmd+S keep it; the strip then says so.
      await get().saveTypedInBrowser(internals.applyTypedTextToSave());
    },

    async saveTypedInBrowser(kept) {
      const saved = await browserSave();
      if (saved === false) browserSaveFailed();
      // Nothing stored yet: only that the typed text went over a change is true already.
      else if (saved === true || kept === 'over-changes') internals.sayWhatTheBrowserKept(saved === true ? kept : null);
    },

    driveSaveAs(name, opts = {}) {
      const asCopy = opts.asCopy === true;
      const d = get().drive;
      if (!configured()) return Promise.resolve();
      if (inRoom()) {
        refuseInRoom();
        return Promise.resolve();
      }
      if (name === undefined) {
        openSaveAs(asCopy);
        return Promise.resolve();
      }
      if (d.busy !== null) return Promise.resolve();
      if (!d.online) {
        refuseOffline();
        return Promise.resolve();
      }
      const target = driveFileName(name);
      const gen = attachment;
      const applied = { over: false };
      return attempt(
        'saving',
        { op: 'save-as', name: target, again: { op: 'save-as', arg: target, asCopy } },
        async (svc, call, begun) => {
          const payload = await payloadNow(applied);
          if (attachment !== gen) return; // the model was replaced meanwhile
          const meta = await call(() => svc.gateway.create(target, payload));
          remember(meta, begun);
          if (attachment !== gen) return;
          attachment++;
          set((s) => ({
            linkedModel: null,
            savedText: payload,
            savedInVersions: false,
            savedIn: 'drive',
            drive: {
              ...s.drive,
              file: { ...meta, savedText: payload, rewrites: false, rewriteAcknowledged: false, openedFrom: 'save-as' },
              conflict: null,
              prompt: null,
              pending: parkedAcrossSwitch(s.drive.pending),
            },
          }));
        },
        { prompt: null },
      ).then(() => {
        if (get().drive.file !== null && !driveDirty(get())) internals.sayReadingInDrive();
        if (applied.over) internals.sayTypedTextOverChanges();
      });
    },

    driveOpen(ref, from) {
      const d = get().drive;
      if (!configured() || d.busy !== null) return Promise.resolve();
      const link = from === 'link';
      if (!d.online) {
        if (link) patch({ link: { ref, status: 'failed', error: DRIVE_MESSAGES.linkOffline } });
        else refuseOffline();
        return Promise.resolve();
      }
      if (inRoom()) {
        if (link) patch({ link: { ref, status: 'failed', error: DRIVE_MESSAGES.inRoom } });
        else refuseInRoom();
        return Promise.resolve();
      }
      // The model the open replaces, as it stood when the user asked for it.
      // A download takes a while, and the model stays editable meanwhile: a
      // command that replaces it moves `attachment` (New, Open, Import, a
      // room, a sign-out), an edit or an Undo replaces the undo stack, an
      // edit through the SDK (which pushes no Undo step) moves its count, and
      // typing changes the text not yet applied. Any of them since, and the
      // open no longer replaces what the user agreed to replace.
      const gen = attachment;
      const asked = { undo: get().undoStack, text: get().textBuffer, sdk: internals.sdkEdits() };
      const changedSinceAsked = (): boolean => {
        const s = get();
        return (
          attachment !== gen ||
          s.undoStack !== asked.undo ||
          internals.sdkEdits() !== asked.sdk ||
          (s.textDirty && s.textBuffer !== asked.text)
        );
      };
      /** Leave the model as it is: the gate or a notice says why — nothing at all after a sign-out, which said its own. */
      const giveUp = (message: string): void => {
        if (get().drive.account === null) {
          if (link) linkWaits();
          return;
        }
        if (link) patch({ link: { ref, status: 'failed', error: message } });
        else patch({ notice: { kind: 'info', message, retryable: false } });
      };
      return attempt(
        'opening',
        { op: 'open', link, again: { op: 'open', arg: ref.id, ref, from } },
        async (svc, call) => {
          await internals.whenLibraryReady();
          let meta: DriveFileMeta;
          try {
            meta = await call(() => svc.gateway.get(ref));
          } catch (err) {
            // Not granted to this app yet (or gone): the gate offers the Picker.
            if (link && err instanceof DriveNotFoundError) {
              patch({ link: { ref, status: 'denied' } });
              return;
            }
            throw err;
          }
          if (meta.trashed) throw new DriveRefusal(DRIVE_MESSAGES.goneOnOpen(meta.name));
          patch({ opening: meta.name });
          const text = await call(() => svc.gateway.download(ref));
          const fmt = detectFormat(meta.name, text);
          if (fmt !== 'sysml' && fmt !== 'model-json') {
            throw new DriveRefusal(DRIVE_MESSAGES.unknownFormat(meta.name));
          }
          // Replacing the model now would lose what changed while the file
          // downloaded — and clearing Undo, the way back to it.
          if (changedSinceAsked()) return giveUp(DRIVE_MESSAGES.openStopped(meta.name));
          let applying: Promise<void>;
          try {
            applying = internals.openText(text, fmt);
          } catch (err) {
            applying = Promise.reject(err);
          }
          // The open's own replacement, made synchronously by that call: the
          // JSON import's detach, and the undo step back to the model it
          // replaced. Whatever moves either after this was someone else.
          const applied = { gen: attachment, undo: get().undoStack };
          const replaced = applied.undo[applied.undo.length - 1];
          try {
            await applying;
          } catch (err) {
            // An import refuses before it touches the model.
            console.warn('Google Drive: the file did not open', errorText(err));
            throw new DriveRefusal(DRIVE_MESSAGES.unknownFormat(meta.name));
          }
          // A command replaced the opened model while the library settled
          // over it (New, Import, a room, a sign-out): the file holds neither
          // that model nor this one, and the command's Undo stays as it is.
          if (attachment !== applied.gen) return giveUp(DRIVE_MESSAGES.openNotAttached(meta.name));
          // The opened file is where this session starts: Undo must not step
          // back into the model it replaced. An edit made while the library
          // settled is kept, with its undo step.
          const untouched =
            get().undoStack === applied.undo && (fmt !== 'sysml' || internals.lastAppliedText() === text);
          if (untouched) set({ undoStack: [], redoStack: [], linkedModel: null });
          else {
            const at = replaced === undefined ? -1 : get().undoStack.lastIndexOf(replaced);
            if (at >= 0) set((s) => ({ undoStack: s.undoStack.slice(at + 1), linkedModel: null }));
            // Undone back past the open (or pushed out of Undo): the model no
            // longer descends from the file, and Undo stays as it is.
            else if (fmt === 'sysml') return giveUp(DRIVE_MESSAGES.openNotAttached(meta.name));
          }
          if (fmt === 'model-json') {
            // Opened, not attached: saving JSON back would be another format.
            // Still, the model is the file Drive holds — unless it was edited
            // while the library settled over it.
            if (untouched) set((s) => ({ savedText: internals.savedTextNow(), savedPins: pinsMark(s.diagramPins), savedIn: 'drive' }));
            patch({
              notice: { kind: 'info', message: DRIVE_MESSAGES.openedJson(meta.name), retryable: false },
              ...(link ? { link: null } : {}),
            });
            return;
          }
          const resourceKey = meta.resourceKey ?? ref.resourceKey;
          const opened = asOpened(text);
          attachment++;
          guarded = null;
          set((s) => ({
            savedText: opened.savedText,
            savedPins: pinsMark(s.diagramPins),
            savedIn: 'drive',
            drive: {
              ...s.drive,
              file: {
                ...meta,
                ...(resourceKey !== undefined ? { resourceKey } : {}),
                ...opened,
                rewriteAcknowledged: false,
                openedFrom: from,
              },
              conflict: null,
              prompt: null,
              pending: parkedAcrossSwitch(s.drive.pending),
              ...(link ? { link: null } : {}),
            },
          }));
        },
        { opening: knownName(ref.id), ...(link ? { link: { ref, status: 'opening' } } : {}) },
      );
    },

    driveBrowse(fileIds) {
      const d = get().drive;
      if (!configured() || d.busy !== null) return Promise.resolve();
      if (!d.online) {
        refuseOffline();
        return Promise.resolve();
      }
      const forLink = fileIds !== undefined && get().drive.link !== null;
      if (inRoom()) {
        const link = get().drive.link;
        if (forLink && link !== null) patch({ link: { ref: link.ref, status: 'failed', error: DRIVE_MESSAGES.inRoom } });
        else refuseInRoom();
        return Promise.resolve();
      }
      const svc = services();
      const picker = svc.picker;
      if (picker === null) return Promise.resolve();
      const begun = signOutCount;
      const session = ensureSession(svc);
      patch({ notice: null });
      return (async () => {
        try {
          if (session) await session;
          const token = svc.auth.token();
          if (token === null) throw new DriveAuthError(driveErrorMessage(0, 'no-token'), 0, 'no-token');
          const picked = await picker.pick({ token, ...(fileIds !== undefined ? { fileIds } : {}) });
          if (picked === null) return;
          const link = get().drive.link;
          // The file a denied link names, now granted: opened as that link
          // (its resource key with it).
          if (fileIds !== undefined && link !== null && link.ref.id === picked.id) {
            await get().driveOpen(link.ref, 'link');
            return;
          }
          await get().driveOpen({ id: picked.id }, 'picker');
        } catch (err) {
          fail(err, { op: 'browse', link: forLink }, begun);
        }
      })();
    },

    driveRefreshRecent() {
      const d = get().drive;
      if (!configured() || d.busy !== null || d.account === null) return Promise.resolve();
      if (!d.online) {
        refuseOffline();
        return Promise.resolve();
      }
      const epoch = signOutCount;
      return attempt('listing', { op: 'list' }, async (svc, call) => {
        const recent = await call(() => svc.gateway.list(DRIVE_RECENT_LIMIT));
        // Signed out meanwhile: the list is not this user's to show.
        if (signOutCount === epoch) patch({ recent });
      });
    },

    driveDetach() {
      attachment++;
      const d = get().drive;
      if (d.file === null) return;
      guarded = null;
      patch({
        file: null,
        conflict: null,
        // What was about the file goes with it; an open of another stays.
        pending: parkedAcrossSwitch(d.pending),
        prompt: d.prompt?.kind === 'saveas' && !d.prompt.asCopy ? d.prompt : null,
        notice: {
          kind: 'info',
          message: [standingRaceNote()?.message, DRIVE_MESSAGES.closed(d.file.name)].filter(Boolean).join(' '),
          retryable: false,
        },
      });
    },

    driveResolveConflict(how) {
      const d = get().drive;
      if (!configured() || d.file === null) return Promise.resolve();
      // A form only: its Save is the click that may need a session.
      if (how === 'copy') {
        openSaveAs(true);
        return Promise.resolve();
      }
      if (d.busy !== null) return Promise.resolve();
      if (!d.online) {
        refuseOffline();
        return Promise.resolve();
      }
      return how === 'overwrite' ? saveAttached({ overwrite: true, inBrowser: false }) : reloadAttached();
    },

    driveAcknowledgeRewrite(how) {
      const file = get().drive.file;
      if (how === 'copy') {
        openSaveAs(true);
        return Promise.resolve();
      }
      patch({ prompt: null });
      if (how === 'cancel' || file === null) return Promise.resolve();
      patch({ file: { ...file, rewriteAcknowledged: true } });
      return get().driveSave();
    },

    driveGuard(label, variant, run) {
      void guard(label, variant, run);
    },

    async driveRunPending(how) {
      const standing = guarded;
      const replacing = { over: false };
      const prompt = get().drive.prompt;
      guarded = null;
      if (prompt?.kind === 'guard') patch({ prompt: null });
      if (standing === null || standing.prompt !== prompt || how === 'keep') return;
      if (how === 'save' && standing.prompt.variant === 'browser') {
        // Not saved — the browser refused it, or the typed text cannot be
        // saved: the command waits, and the question stands again, saying
        // why when the browser refused.
        const faulted = internals.typedTextFaulted() || internals.readingFault() !== null;
        const saved = await saveBeforeReplacing(replacing);
        if (saved === 'asked') {
          // Another copy has the name: the strip asks about it, and the command goes on once this one is stored.
          const over = get().drive.prompt;
          if (over?.kind === 'save-over') afterSaveOver = { prompt: over, run: standing.run };
          if (replacing.over) internals.sayTypedTextOverChanges();
          return;
        }
        if (!saved) {
          if (get().drive.prompt === null) ask({ ...standing.prompt, refused: !faulted }, standing.run);
          // The command waits and the text is in the model: the plain note.
          if (replacing.over) internals.sayTypedTextOverChanges();
          return;
        }
      } else if (how === 'save') {
        const parkedBefore = get().drive.pending;
        // Called at once, so its sign-in (if any) opens inside this click.
        await get().driveSave({ replacing });
        const after = get();
        const d = after.drive;
        // Not saved — a conflict, a question, the save parked for a sign-in,
        // a failure: the command waits, and the model stays.
        const parked = d.pending !== null && d.pending !== parkedBefore;
        if (driveDirty(after) || d.conflict !== null || d.prompt !== null || parked || d.notice?.kind === 'error') {
          if (replacing.over) internals.sayTypedTextOverChanges();
          return;
        }
      }
      await standing.run();
      // The command has replaced the model: the text was saved over a field's change, and Undo is two steps away.
      // Joining a room pushes no undo step of its own: one Undo takes the apply back, as the plain note says.
      if (replacing.over) internals.sayTypedTextOverChanges(standing.prompt.label === 'Join room' ? undefined : standing.prompt.label);
    },

    async answerSaveOver(how, name) {
      const prompt = get().drive.prompt;
      if (prompt?.kind !== 'save-over') return;
      const then = afterSaveOver?.prompt === prompt ? afterSaveOver.run : null;
      afterSaveOver = null;
      patch({ prompt: null });
      if (how === 'cancel') return;
      // Text typed since the question is saved as Save saves it.
      const kept = internals.applyTypedTextToSave();
      if (kept !== null && kept !== 'over-changes' && then !== null) {
        internals.sayWhatTheBrowserKept(kept);
        return; // the command would lose what the save leaves out
      }
      const target = name?.trim();
      const saved = how === 'replace' ? await browserSave(prompt.name, prompt.stamp) : await browserSave(target === '' ? undefined : target);
      if (saved === 'asked') {
        const again = get().drive.prompt;
        if (then !== null && again?.kind === 'save-over') afterSaveOver = { prompt: again, run: then };
        return;
      }
      if (saved === false) return browserSaveFailed();
      internals.sayWhatTheBrowserKept(kept);
      if (then !== null) await then();
    },

    driveResume() {
      const pending = get().drive.pending;
      if (pending === null) return Promise.resolve();
      patch({ pending: null });
      return runAgain(pending);
    },

    driveRetry() {
      const notice = get().drive.notice;
      if (notice?.retry === undefined) return Promise.resolve();
      patch({ notice: null });
      return runAgain(notice.retry);
    },

    driveLinkRetry() {
      const link = get().drive.link;
      if (!configured() || link === null || (link.status !== 'failed' && link.status !== 'denied')) {
        return Promise.resolve();
      }
      if (!get().drive.authReady) {
        // Google's sign-in script is what failed: the gate offers its sign-in
        // again once the script is there.
        patch({ link: { ref: link.ref, status: 'pending' } });
        return get().drivePrepare();
      }
      return get().driveOpen(link.ref, 'link');
    },

    async driveCopyLink() {
      const link = driveLink(get());
      if (link === null) throw new Error('no Google Drive file is open');
      await navigator.clipboard.writeText(link);
      return link;
    },

    driveDismiss() {
      const d = get().drive;
      patch({
        notice: null,
        ...(d.prompt?.kind === 'saveas' ? { prompt: null } : {}),
        ...(d.link?.status === 'unsupported' ? { link: null } : {}),
      });
    },

    driveLinkSkip() {
      patch({ link: null });
    },
  };
}

/** What a log line may say of an error: a DriveError's message is its status and code, nothing more. */
function errorText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
