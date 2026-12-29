/**
 * SaveState — whether the model on screen is kept, and where, at the end of the line above the canvas.
 *
 * Without it the only sign was the question asked before New, Open and closing the tab.
 */
import { useAppStore } from '../store';
import { saveState, type SaveState as Kept } from '../store.drive';

const WORDS: Record<Kept, { text: string; title: string }> = {
  unsaved: { text: 'Unsaved changes', title: 'These changes are in this tab alone. Save keeps them in this browser.' },
  none: { text: 'Not saved', title: 'This browser holds no copy of this model. Save keeps one here.' },
  versions: { text: 'In Versions only', title: 'Only a commit in the Versions tab holds this model, and it goes when the tab is closed.' },
  browser: { text: 'Saved in this browser', title: 'This browser holds the model as it stands. No other device has it.' },
  drive: { text: 'Saved in Google Drive', title: 'The file in Google Drive holds the model as it stands.' },
};

export function SaveState(): JSX.Element {
  const state = useAppStore((s) => saveState(s));
  return (
    <span className="save-state" data-testid="save-state" data-state={state} role="status" title={WORDS[state].title}>
      {WORDS[state].text}
    </span>
  );
}
