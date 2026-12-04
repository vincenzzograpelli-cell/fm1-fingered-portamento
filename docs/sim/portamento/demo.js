// SPDX-License-Identifier: GPL-3.0-only
import { computerNotes } from '../computer-keys.js';

const start = document.querySelector('#start');
const phrase = document.querySelector('#phrase');
const status = document.querySelector('#status');
const modes = ['#original', '#fingered'].map((selector) => document.querySelector(selector));
const held = new Map();
let mode = 1;
let node;

function note(source, pitch, down) {
  if (!node) return;
  if (down) {
    const alreadyHeld = [...held.values()].includes(pitch);
    held.set(source, pitch);
    if (!alreadyHeld) node.port.postMessage(['note', pitch, 100]);
  } else if (held.delete(source) && ![...held.values()].includes(pitch)) {
    node.port.postMessage(['note', pitch, 0]);
  }
}

computerNotes((index, down) => note('key-' + index, 60 + index, down));
const pads = [['#low', 60], ['#high', 67]].map(([selector, pitch]) => {
  const button = document.querySelector(selector);
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    note(event.pointerId, pitch, true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, (event) => note(event.pointerId, pitch, false));
  }
  for (const type of ['keydown', 'keyup']) {
    button.addEventListener(type, (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) note(selector, pitch, type === 'keydown');
    });
  }
  button.addEventListener('blur', () => note(selector, pitch, false));
  return button;
});

modes.forEach((button, index) => {
  button.addEventListener('click', () => {
    mode = index;
    modes.forEach((option, i) => option.setAttribute('aria-pressed', String(i === mode)));
    node?.port.postMessage(['mode', mode]);
  });
});

addEventListener('blur', () => {
  for (const [source, pitch] of held) note(source, pitch, false);
});

phrase.addEventListener('click', () => {
  for (const [source, pitch] of held) note(source, pitch, false);
  node.port.postMessage(['phrase']);
});

start.addEventListener('click', async () => {
  start.disabled = true;
  status.textContent = 'Loading audio engines…';
  let context;
  try {
    context = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
    const resume = context.resume();
    const [,, ...binaries] = await Promise.all([
      resume,
      context.audioWorklet.addModule('./worklet.js'),
      ...['original', 'fingered'].map(async (name) => {
        const response = await fetch('./' + name + '.wasm');
        if (!response.ok) throw new Error(name + ' engine HTTP ' + response.status);
        return response.arrayBuffer();
      }),
    ]);
    const worklet = new AudioWorkletNode(context, 'portamento-demo', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { binaries },
    });
    worklet.connect(context.destination);
    await new Promise((resolve, reject) => {
      worklet.port.onmessage = ({ data }) => {
        if (data.ready) resolve();
        else if (data.error) reject(new Error(data.error));
      };
      worklet.onprocessorerror = () => reject(new Error('Audio processor failed'));
    });
    node = worklet;
    node.port.postMessage(['mode', mode]);
    start.hidden = true;
    for (const button of [phrase, ...pads]) button.disabled = false;
    status.textContent = 'Audio ready.';
  } catch (error) {
    if (context) await context.close();
    start.disabled = false;
    status.textContent = 'Audio unavailable. ' + error.message;
  }
});
