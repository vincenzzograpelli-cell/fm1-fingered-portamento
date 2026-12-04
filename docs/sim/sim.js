// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Kris (bk40-home)
//
// M-vance online simulator, linked to an FM-1 when wanted.
//  - Emulator: the WASM engine (mv_websim.c) plays; the panel drives it; audio from the AudioWorklet.
//  - Link FM-1 (Kris 13 Nov, Part B 4a: a switch, in place of the automatic controller mode): the sim and the FM-1
//    hold the same sound both ways (bank/link.js over the firmware's link, mvance.c link_*). The sim is muted (you
//    hear the FM-1); its knobs and buttons still drive the sim, whose edits go to the FM-1 as they happen, and the
//    FM-1's own edits show here. The keys (and a MIDI keyboard) play the FM-1, OCT moves their octave, PRESETS sends
//    the FM-1 a Program Change (its new sound then comes here).
//    Linked, the sim also mirrors what the FM-1 plays (Kris 22 Nov: mirror.js): its tracks, its clock and START / STOP
//    (CLK OUT on), its keys' notes and the notes played here, so the muted sim's scope, keys and SEQ pages show it.
//  (Every page at once lives on the sound editor: editor.html; the banks on the library: ../library.html.)
import { Link, GAP_MS } from './bank/link.js?v=20261204071614';   // ?v: build.sh's stamp
import { soundCopy, temporarySoundMessages } from './bank/bank-model.js?v=20261204071614-restore-live';
import { Mirror } from './mirror.js?v=20261204071614';

import { liveOutput } from './live-output.js?v=20261204071614-startfix';
import { withFingeredPortamento, withPortamentoControl } from './portamento-patch.js?v=20261204071614-play-mode';
import { computerNotes } from './computer-keys.js?v=20261204071614';

const output = liveOutput('./', '?v=20261204071614');
let M, pull, fbPtr, pullBuf;
let apiKeys, apiBtn, apiEnc, apiMidi, apiSysex, sxBuf;   // the cwrapped engine entry points (mv_websim.h)
let owed = 0, lastT = 0;                 // audio pacing: frames owed since the last pump tick, and its timestamp
const PULL_FRAMES = 1024;                // the scratch buffer size (a cap on frames moved per pump tick)
const KEY0_MIDI = 53;                    // key 0 = F3 (mvance.c KEY0); 27 keys up to G5
const BLACK = [1, 3, 6, 8, 10];          // black-key pitch classes

// ---- the FM-1 and the link ----
let midiOut = null;                      // the FM-1's MIDI output (found by name), null when none
let controller = false;                  // Link FM-1 on: the keys play the FM-1, the sim is muted (the name kept from
                                         // the controller mode it replaced)
let link = null;                         // the sim's sound and the FM-1's, kept the same (bank/link.js)
let mirror = null;                       // linked: what the FM-1 plays, mirrored into the sim (mirror.js)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let webOct = 0, progSel = 0, noteMask = 0;
const held = new Int16Array(27).fill(-1);          // the MIDI note each key is sounding on the device (-1 = up)
// The same four encoder assignments as GLO → PLAY MODE (first page).
const PLAY_MODE_KNOBS = [
  { parameter: 71, label: 'Mono' },
  { parameter: 72, label: 'Legato' },
  { parameter: 69, label: 'Porta' },
  { parameter: 70, label: 'Porta time', continuous: true },
];
let portamentoTest = false;
let soundBeforePortamentoTest;
let preparingPortamentoTest = false;
const ENC_PRESETS = 6;                             // platform.c, the FM-1 layout
const indOf = {}, knobAng = {};                    // enc id -> its indicator element and cumulative angle (cosmetic)

async function boot() {
  // the Emscripten factory (build.sh: MODULARIZE, EXPORT_NAME=MVance); the .wasm fetched with the build stamp too,
  // so it always matches mvance.js
  M = await MVance({ locateFile: (path) => path + '?v=20261204071614' });
  pull    = M.cwrap('wsim_pull', 'number', ['number', 'number']);
  { const call = M.cwrap('wsim_keys', null, ['number']); apiKeys = (...args) => { call(...args); output.send('keys', ...args); }; }
  { const call = M.cwrap('wsim_btn',  null, ['number', 'number']); apiBtn = (...args) => { call(...args); output.send('btn', ...args); }; }
  { const call = M.cwrap('wsim_enc',  null, ['number', 'number']); apiEnc = (...args) => { call(...args); output.send('enc', ...args); }; }
  { const call = M.cwrap('wsim_midi', null, ['number', 'number', 'number']); apiMidi = (...args) => { call(...args); output.send('midi', ...args); }; }
  apiSysex = M.cwrap('wsim_sysex_in', null, ['number', 'number']);
  sxBuf   = M._malloc(1024);                    // a SysEx into the sim (the longest: a whole patch, 260 B)
  fbPtr   = M.ccall('wsim_fb', 'number', [], []);
  pullBuf = M._malloc(PULL_FRAMES * 2 * 4);     // a float32 stereo scratch buffer in the WASM heap

  M.onMidiOut = (_st, _d1, _d2) => {};
  // the sim's SysEx (its link reports): later, off the app's stack (it is mid-pass when it sends)
  M.onSysEx = (bytes) => { const m = new Uint8Array(bytes); queueMicrotask(() => link.fromSim(m)); };
  link = new Link({ simSend: sysexIn, onChange: (reason, device) => {
    if (preparingPortamentoTest && reason === 'adopt' && device === 'sim') {
      preparingPortamentoTest = false;
      setPortamentoTest(true);
    }
    setMode();
  } });
  link.linkSim();                               // (the sim always reports to the page; the FM-1 only when linked)
  // the mirror reads the FM-1's tracks itself (this page has no Sequences panel): one message at a time, the sound's
  // pushes held meanwhile (the FM-1 holds one received message at a time)
  mirror = new Mirror({
    simSysex: sysexIn,
    simMidi: (st, d1, d2) => apiMidi(st, d1, d2),
    readFm1: async (msgs) => {
      link.hold = true;
      try { for (const m of msgs) { await sleep(GAP_MS); if (midiOut) midiOut.send(m); } await sleep(GAP_MS); }
      finally { link.hold = false; }
    },
    onState: () => setMode(),
  });
  setInterval(() => link.tick(), GAP_MS);
  setInterval(pump, 8);                         // the sim's clock runs with the frames pulled: always (muted: dropped)
  wireInput();
  requestAnimationFrame(draw);
  document.getElementById('start').onclick = startAudio;   // audio needs a user gesture
  document.getElementById('try-portamento').onclick = togglePortamentoTest;
  document.getElementById('link').onchange = (e) => setLink(e.target.checked);
  setMode();
}

function sysexIn(m) {                            // a whole F0..F7 message into the sim (wsim_sysex_in)
  if (m.length > 1024) return;
  M.HEAPU8.set(m, sxBuf);
  apiSysex(sxBuf, m.length);
  output.send('sysex_in', new Uint8Array(m));
}

async function togglePortamentoTest() {
  if (portamentoTest) {
    setPortamentoTest(false);
    return;
  }
  preparingPortamentoTest = true;
  setMode();
  // Resume from the click, then read the current edit buffer once audio is ready.
  const ready = await startAudio();
  if (!preparingPortamentoTest) return;
  if (ready) link.linkSim();
  else preparingPortamentoTest = false;
  setMode();
}

async function startAudio() {
  const button = document.getElementById('start');
  try {
    await output.start();
    button.textContent = '▶ Audio on';
    button.title = '';
    return true;
  } catch (error) {
    button.textContent = 'Retry audio';
    button.title = error.message;
    console.error(error);
    return false;
  }
}

// Pull only as much audio as real time has advanced (never back up). Always: the sim's clock runs with the frames it
// renders (its screen, timers and link); before Start audio, or linked (you hear the FM-1), they are dropped.
function pump() {
  const now = performance.now();
  if (lastT === 0) lastT = now;
  owed += (now - lastT) * 44100 / 1000;        // (the engine's fixed rate: mv_websim.c FS)
  lastT = now;
  if (owed > PULL_FRAMES) owed = PULL_FRAMES;
  const want = Math.floor(owed);
  if (want <= 0) return;
  const n = pull(pullBuf, want);
  owed -= n;
}

function draw() {
  const c = document.getElementById('screen').getContext('2d');
  const img = c.createImageData(240, 240);
  const px = M.HEAPU16.subarray(fbPtr >> 1, (fbPtr >> 1) + 240 * 240);
  for (let i = 0; i < 240 * 240; i++) {
    const v = px[i];                            // RGB565
    img.data[i * 4]     = ((v >> 11) & 31) * 255 / 31;
    img.data[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63;
    img.data[i * 4 + 2] = (v & 31) * 255 / 31;
    img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  requestAnimationFrame(draw);
}

function setPortamentoTest(active) {
  if (active === portamentoTest) return;
  portamentoTest = active;
  if (active) {
    soundBeforePortamentoTest = soundCopy(link.cur);
    const testSound = withFingeredPortamento(soundBeforePortamentoTest);
    link.load(testSound);
    // The independently started worklet needs the complete current sound,
    // including bytes that the simulator's edit buffer did not change.
    for (const message of temporarySoundMessages(testSound)) output.send('sysex_in', message);
  } else {
    // Send the saved bytes to both engines, even if the cached UI sound
    // already matches them. The worklet can have rendered independent edits.
    for (const message of temporarySoundMessages(soundBeforePortamentoTest)) sysexIn(message);
    soundBeforePortamentoTest = undefined;
    link.linkSim();
  }
  const button = document.getElementById('try-portamento');
  button.textContent = active ? 'End portamento test' : 'Try Fingered Portamento';
  document.getElementById('portamento-status').textContent = active
    ? 'Turn the four knobs to adjust Play Mode. Hold one key while pressing another to hear the glide.'
    : '';
  updatePlayModeKnobs();
}

function updatePlayModeKnobs() {
  PLAY_MODE_KNOBS.forEach(({ parameter, label, continuous }, index) => {
    const wrap = document.getElementById('play-mode-knob-' + (index + 1));
    wrap.querySelector('.klabel').textContent = portamentoTest ? label : 'Knob ' + (index + 1);
    const value = wrap.querySelector('output');
    value.hidden = !portamentoTest;
    if (portamentoTest) {
      const current = link.cur.up[parameter];
      value.textContent = continuous ? current : (current ? 'ON' : 'OFF');
    }
    wrap.classList.toggle('porta-time-active', portamentoTest && Boolean(continuous));
  });
}

// ---- mode / the FM-1 ----
function setMode() {
  const el = document.getElementById('mode');
  if (!el) return;
  const oct = `oct ${webOct >= 0 ? '+' : ''}${webOct}`;
  el.textContent = !controller ? (midiOut ? 'Emulator  ·  FM-1 found' : 'Emulator')
    : link && link.linked ? `● Linked to FM-1  ·  prog ${progSel + 1}  ·  ${oct}`
      + (mirror && mirror.clock ? '  ·  following its sequencer' : '  ·  CLK OUT off on the FM-1 (GLO, MIDI): PLAY not followed')
    : 'Linking to FM-1…';
  el.className = controller && link && link.linked ? 'mode on' : 'mode';
  const demo = document.getElementById('try-portamento');
  demo.disabled = controller || preparingPortamentoTest || !link?.sim.has;
  if (portamentoTest) updatePlayModeKnobs();
  demo.title = controller ? 'Unlink FM-1 to try this patch in the simulator.' : '';
  document.getElementById('link').disabled = !midiOut;
  document.getElementById('link').checked = controller;
  document.getElementById('linkBox').className = midiOut ? 'link' : 'link off';
}

// the FM-1 found (its output by name) or gone: the switch is offered; gone while linked: unlinked
function setFm1(out) {
  midiOut = out || null;
  if (!midiOut && controller) setLink(false);
  setMode();
}

// Link FM-1 on / off: on, the FM-1's sound comes into the sim (link.js adopts it), the sim is muted, the keys play the
// FM-1; off, the sim plays its own (the FM-1 keeps what it has)
function setLink(on) {
  if (on && !midiOut) on = false;
  if (on === controller) { setMode(); return; }
  for (let k = 0; k < 27; k++) noteSet(k, false);                  // no note left hanging: off where it plays now
  noteMask = 0; apiKeys(0);
  if (on) preparingPortamentoTest = false;
  if (on && portamentoTest) setPortamentoTest(false);
  controller = on;
  output.muted = on;
  if (on) { link.linkFm1((m) => midiOut.send(m)); mirror.start(); }
  else { link.unlinkFm1(); mirror.stop(); held.fill(-1); }
  setMode();
}

// ---- a note on a key (bit 0 = F3): linked, to the FM-1 (in webOct's octave); else to the WASM engine ----
function noteSet(k, on) {
  if (k < 0 || k > 26) return;
  if (controller && midiOut) {
    if (on) {
      const n = KEY0_MIDI + k + 12 * webOct;
      if (n >= 0 && n < 128) { held[k] = n; midiOut.send([0x90, n, 100]); mirror.note(0x90, n, 100); }
    } else if (held[k] >= 0) {
      midiOut.send([0x80, held[k], 0]); mirror.note(0x80, held[k], 0);   // (the sim too, muted: its keys light)
      held[k] = -1;                                                 // off the exact note sent (octave may have moved)
    }
    return;
  }
  noteMask = on ? (noteMask | (1 << k)) : (noteMask & ~(1 << k));
  apiKeys(noteMask);
}

// ---- an encoder detent: to the sim (linked: its edits go on to the FM-1); linked, PRESETS changes the FM-1's
// program (a Program Change: the FM-1 then reports its new sound, and the sim follows) ----
function turn(id, dir) {
  if (id === ENC_PRESETS) preparingPortamentoTest = false;
  if (id === ENC_PRESETS && portamentoTest) setPortamentoTest(false);
  const control = portamentoTest && PLAY_MODE_KNOBS[id - 2];
  if (control) {
    const { parameter, continuous } = control;
    const value = continuous ? Math.max(0, Math.min(127, link.cur.up[parameter] + dir)) : Number(dir > 0);
    link.load(withPortamentoControl(link.cur, parameter, value));
  } else if (controller && midiOut && id === ENC_PRESETS) {
    progSel = (progSel + dir + 64) % 64;
    midiOut.send([0xC0, progSel]); setMode();
  } else {
    apiEnc(id, dir);
  }
  const el = indOf[id];                                             // cosmetic: spin the indicator either way
  if (el) { knobAng[id] = (knobAng[id] || 0) + dir * 20; el.style.transform = `rotate(${knobAng[id]}deg)`; }
}

// ---- a panel button ----
// linked: OCT moves the octave the keys play the FM-1 in; the other buttons drive the sim (its pages: what the
// knobs edit, on the FM-1 too)
function pressBtn(id, down) {
  if (controller && (id === 0 || id === 1)) {
    if (down) {
      if (id === 0) webOct = Math.max(-3, webOct - 1);
      else webOct = Math.min(3, webOct + 1);
      setMode();
    }
    return;
  }
  apiBtn(id, down);
}

// ---- the on-screen 27-note keyboard (F3..G5); white keys flow, black keys straddle the gaps ----
function buildKeyboard() {
  const host = document.getElementById('keys');
  host.innerHTML = '';
  const WW = 36, BW = 22, blacks = [];
  let x = 0;
  for (let k = 0; k < 27; k++) {
    const isBlack = BLACK.includes((KEY0_MIDI + k) % 12);
    const el = document.createElement('div');
    el.className = 'key ' + (isBlack ? 'black' : 'white');
    el.style.left = (isBlack ? x - BW / 2 : x) + 'px';
    if (!isBlack) x += WW; else blacks.push(el);
    const dn = (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); noteSet(k, true); el.classList.add('on'); };
    const up = () => { noteSet(k, false); el.classList.remove('on'); };
    el.addEventListener('pointerdown', dn);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    host.appendChild(el);
  }
  blacks.forEach((b) => host.appendChild(b));
  host.style.width = x + 'px';
}

// ---- a rotary encoder: drag (up = clockwise), scroll; routes through turn() ----
function wireKnob(el) {
  const id = +el.dataset.enc;
  indOf[id] = el.querySelector('.ind');
  let dragging = false, acc = 0;
  el.addEventListener('wheel', (e) => { if (e.deltaY !== 0) turn(id, e.deltaY < 0 ? 1 : -1); e.preventDefault(); }, { passive: false });
  el.addEventListener('pointerdown', (e) => { dragging = true; acc = 0; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    acc += e.movementY;
    while (acc <= -6) { turn(id, 1); acc += 6; }
    while (acc >= 6)  { turn(id, -1); acc -= 6; }
  });
  const end = () => { dragging = false; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

function wireInput() {
  // computer keyboard notes
  computerNotes(noteSet);

  // knob + octave shortcuts
  addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowUp':    turn(0, 1);  e.preventDefault(); break;    // SELECT +
      case 'ArrowDown':  turn(0, -1); e.preventDefault(); break;
      case 'ArrowRight': turn(1, 1);  e.preventDefault(); break;    // ALGORITHM +
      case 'ArrowLeft':  turn(1, -1); e.preventDefault(); break;
      case '[': pressBtn(0, true); pressBtn(0, false); break;        // OCT -
      case ']': pressBtn(1, true); pressBtn(1, false); break;        // OCT +
    }
  });

  buildKeyboard();
  document.querySelectorAll('.knob[data-enc]').forEach((el) => wireKnob(el));
  document.querySelectorAll('button[data-btn]').forEach((el) => {
    const id = +el.dataset.btn;
    el.addEventListener('pointerdown', () => { pressBtn(id, 1); el.classList.add('on'); });
    el.addEventListener('pointerup',   () => { pressBtn(id, 0); el.classList.remove('on'); });
    el.addEventListener('pointerleave', () => { pressBtn(id, 0); el.classList.remove('on'); });
  });

  // WebMIDI (with SysEx, for the link): find the FM-1 by name (Link FM-1 is offered); re-scan on hot-plug.
  //   from the FM-1     its link's DT1s to what plays -> link.js; its Program Changes -> the prog shown; linked, its
  //                    tracks' reports and reads, clock, START / STOP and notes -> mirror.js
  //   another input    (a keyboard) plays the sim, or, linked, the FM-1
  if (navigator.requestMIDIAccess) {
    const FM1_NAME = /felucca|fm-?1|m-?vance|jt-?80x0|m-?vave|dinghy/i;
    navigator.requestMIDIAccess({ sysex: true }).then((access) => {
      const scan = () => {
        for (const inp of access.inputs.values()) {
          const fromFm1 = FM1_NAME.test(inp.name || '');
          inp.onmidimessage = (m) => {
            const d = m.data;
            if (fromFm1) {
              if (controller && mirror.fromFm1(new Uint8Array(d))) return;
              if (d[0] === 0xf0) link.fromFm1(new Uint8Array(d));
              else if ((d[0] & 0xf0) === 0xc0) { progSel = d[1]; setMode(); }
              return;
            }
            if (d.length !== 3) return;
            if (controller && midiOut) {                            // linked: a keyboard plays the FM-1 (the sim too,
              midiOut.send(d);                                      // muted: its keys light)
              if ((d[0] & 0xe0) === 0x80) mirror.note(d[0], d[1], d[2]);
            }
            else apiMidi(d[0], d[1], d[2]);
          };
        }
        let out = null;
        for (const o of access.outputs.values()) if (FM1_NAME.test(o.name || '')) out = o;
        setFm1(out);
      };
      scan();
      access.onstatechange = scan;
    }).catch(() => {});
  }
}

boot();
