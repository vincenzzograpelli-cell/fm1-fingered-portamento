// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Kris (bk40-home)
//
// The local WASM instance drives the editor tiles and SysEx UI.
import { liveOutput } from './live-output.js?v=__BUILD__';

const PULL_FRAMES = 1024;                 // the pull buffer (frames): at most this much a pump
const PUMP_MS = 8;                        // how often the app is fed real time
const FS = 44100;                         // the engine's fixed rate (mv_websim.c FS)

export async function startEngine({ base = './', stamp = '', screen = null } = {}) {
  if (typeof MVance !== 'function') throw new Error('the simulator (mvance.js) is not built: run sh sim/build.sh');
  const M = await MVance({ locateFile: (p) => base + p + stamp });
  const output = liveOutput(base, stamp);
  const api = {
    pull: M.cwrap('wsim_pull', 'number', ['number', 'number']),
    keys: M.cwrap('wsim_keys', null, ['number']),
    btn: M.cwrap('wsim_btn', null, ['number', 'number']),
    enc: M.cwrap('wsim_enc', null, ['number', 'number']),
    midi: M.cwrap('wsim_midi', null, ['number', 'number', 'number']),
    sysex: M.cwrap('wsim_sysex_in', null, ['number', 'number']),
  };
  const fbPtr = M.ccall('wsim_fb', 'number', [], []);
  const pullBuf = M._malloc(PULL_FRAMES * 2 * 4);   // float32 stereo
  const sxBuf = M._malloc(1024);                     // a SysEx in (the longest: a whole patch, 260 B)
  let owed = 0, lastT = 0;
  // Page tiles call cwrap directly for navigation and knobs.
  const cwrap = M.cwrap.bind(M);
  M.cwrap = (name, ...signature) => {
    const call = cwrap(name, ...signature);
    if (name !== 'wsim_goto' && name !== 'wsim_enc') return call;
    return (...args) => {
      const result = call(...args);
      if (name !== 'wsim_goto' || result >= 0) output.send(name.slice(5), ...args);
      return result;
    };
  };

  const eng = {
    M,
    set muted(value) { output.muted = value; },
    get muted() { return output.muted; },
    onSysEx: () => {},
    sysexIn(m) {
      if (m.length > 1024) return;
      M.HEAPU8.set(m, sxBuf);
      api.sysex(sxBuf, m.length);
      output.send('sysex_in', new Uint8Array(m));
    },
    keys(mask) { api.keys(mask); output.send('keys', mask); },
    btn(id, down) { api.btn(id, down); output.send('btn', id, down); },
    enc(id, d) { api.enc(id, d); output.send('enc', id, d); },
    midi(st, d1, d2) { api.midi(st, d1, d2); output.send('midi', st, d1, d2); },
    startAudio: () => output.start(),
    get audioOn() { return output.active; },
  };

  // the app's messages out: later, off the app's stack (it is mid-pass when it sends)
  M.onSysEx = (bytes) => { const m = new Uint8Array(bytes); queueMicrotask(() => eng.onSysEx(m)); };
  M.onMidiOut = () => {};

  setInterval(() => {                     // real time's worth of frames: heard, or dropped (the clock runs on)
    const now = performance.now();
    if (lastT === 0) lastT = now;
    owed = Math.min(PULL_FRAMES, owed + (now - lastT) * FS / 1000);
    lastT = now;
    const want = Math.floor(owed);
    if (want <= 0) return;
    const n = api.pull(pullBuf, want);
    owed -= n;
  }, PUMP_MS);

  if (screen) {                           // the screen, as sim.js draws it (RGB565 -> RGBA)
    const c = screen.getContext('2d'), img = c.createImageData(240, 240);
    const draw = () => {
      const px = M.HEAPU16.subarray(fbPtr >> 1, (fbPtr >> 1) + 240 * 240);
      const d = img.data;
      for (let i = 0, o = 0; i < px.length; i++, o += 4) {
        const v = px[i];
        d[o] = ((v >> 11) & 31) * 255 / 31; d[o + 1] = ((v >> 5) & 63) * 255 / 63; d[o + 2] = (v & 31) * 255 / 31; d[o + 3] = 255;
      }
      c.putImageData(img, 0, 0);
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }
  return eng;
}
