// SPDX-License-Identifier: GPL-3.0-only
// Web Audio owns the sounding instance. The UI sends control events, never PCM.
import createEngine from './mvance-live.mjs?v=__BUILD__';

class LiveSynth extends AudioWorkletProcessor {
  constructor({ processorOptions: { wasm } }) {
    super();
    this.muted = false;
    this.port.onmessage = ({ data }) => this.receive(data);
    createEngine({ wasmBinary: wasm, locateFile: (name) => name }).then((engine) => {
      this.engine = engine;
      this.pcm = engine._malloc(256 * 2 * 4);
      this.sysex = engine._malloc(1024);
      engine._wsim_step();
      this.port.postMessage({ ready: true });
    }).catch((error) => this.port.postMessage({ error: String(error) }));
  }

  receive([method, ...args]) {
    if (method === 'mute') {
      this.muted = args[0];
      return;
    }
    const engine = this.engine;
    if (method === 'sysex_in') {
      const bytes = args[0];
      if (bytes.length > 1024) return;
      engine.HEAPU8.set(bytes, this.sysex);
      engine._wsim_sysex_in(this.sysex, bytes.length);
    } else {
      engine['_wsim_' + method](...args);
    }
    // Preserve each key/button edge and the order of MIDI messages and edits.
    engine._wsim_step();
  }

  process(_inputs, outputs) {
    const [left, right] = outputs[0];
    if (!this.engine) return true;
    const engine = this.engine;
    for (let offset = 0; offset < left.length; offset += 256) {
      const count = Math.min(256, left.length - offset);
      engine._wsim_render(this.pcm, count);
      if (this.muted) continue;
      const samples = engine.HEAPF32;
      for (let frame = 0, pos = this.pcm >> 2; frame < count; frame++) {
        left[offset + frame] = samples[pos++];
        right[offset + frame] = samples[pos++];
      }
    }
    return true;
  }
}

registerProcessor('mvance-live', LiveSynth);
