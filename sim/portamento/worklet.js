// SPDX-License-Identifier: GPL-3.0-only
import original from './original.mjs';
import fingered from './fingered.mjs';

// Detached C–G, then the same interval with C still held when G starts.
const phrase = [
  [0, 60, 100], [330, 60, 0], [510, 67, 100], [980, 67, 0],
  [1370, 60, 100], [1880, 67, 100], [1980, 60, 0], [2350, 67, 0],
];

class PortamentoDemo extends AudioWorkletProcessor {
  constructor({ processorOptions: { binaries } }) {
    super();
    this.mode = 1;
    this.events = [];
    this.phraseNotes = new Set();
    Promise.all([original, fingered].map((create, i) =>
      create({ wasmBinary: binaries[i], locateFile: (name) => name })
    )).then((engines) => {
      this.engines = engines;
      for (const engine of engines) engine._demo_init();
      this.port.onmessage = ({ data: [command, value, velocity] }) => {
        if (command === 'mode') {
          this.mode = value;
          return;
        }
        this.stopPhrase();
        if (command === 'note') this.note(value, velocity);
        if (command === 'phrase') {
          this.events = phrase.map(([ms, note, velocity]) =>
            [currentFrame + Math.round(ms * sampleRate / 1000), note, velocity]
          );
        }
      };
      this.port.postMessage({ ready: true });
    }).catch((error) => this.port.postMessage({ error: String(error) }));
  }

  note(note, velocity) {
    for (const engine of this.engines) engine._demo_note(note, velocity);
  }

  stopPhrase() {
    this.events = [];
    for (const note of this.phraseNotes) this.note(note, 0);
    this.phraseNotes.clear();
  }

  process(_inputs, outputs) {
    if (!this.engines) return true;
    const [left, right] = outputs[0];
    const audible = this.engines[this.mode];
    for (let offset = 0; offset < left.length;) {
      const frame = currentFrame + offset;
      while (this.events.length && this.events[0][0] <= frame) {
        const [, note, velocity] = this.events.shift();
        if (velocity) this.phraseNotes.add(note);
        else this.phraseNotes.delete(note);
        this.note(note, velocity);
      }
      const untilEvent = this.events.length ? this.events[0][0] - frame : Infinity;
      const count = Math.min(128, left.length - offset, untilEvent);
      let pointer;
      for (const engine of this.engines) {
        const pcm = engine._demo_render(count);
        if (engine === audible) pointer = pcm;
      }
      const samples = audible.HEAPF32;
      for (let i = 0, pos = pointer >> 2; i < count; i++) {
        left[offset + i] = samples[pos++];
        right[offset + i] = samples[pos++];
      }
      offset += count;
    }
    return true;
  }
}

registerProcessor('portamento-demo', PortamentoDemo);
