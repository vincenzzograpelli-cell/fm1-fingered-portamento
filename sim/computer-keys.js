// SPDX-License-Identifier: GPL-3.0-only
const NOTES = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG',
  'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period',
  'Semicolon', 'Slash'];

export function computerNotes(play) {
  const held = new Set();
  addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
        event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    const note = NOTES.indexOf(event.code);
    if (note < 0) return;
    event.preventDefault();
    held.add(note);
    play(note, true);
  });
  addEventListener('keyup', (event) => {
    const note = NOTES.indexOf(event.code);
    if (held.delete(note)) play(note, false);
  });
  addEventListener('blur', () => {
    for (const note of held) play(note, false);
    held.clear();
  });
}
