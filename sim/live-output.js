// SPDX-License-Identifier: GPL-3.0-only
export function liveOutput(base, stamp) {
  let context, node, starting, pending = [];
  let muted = false;
  function send(method, ...args) {
    const message = [method, ...args];
    if (node) node.port.postMessage(message);
    else pending.push(message);
  }
  return {
    send,
    set muted(value) {
      muted = value;
      node?.port.postMessage(['mute', value]);
    },
    get muted() { return muted; },
    get active() { return Boolean(node); },
    start() {
      if (node) return context.resume();
      if (starting) return starting;
      context = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
      starting = (async () => {
        await context.resume();
        const [response] = await Promise.all([
          fetch(base + 'mvance-live.wasm' + stamp),
          context.audioWorklet.addModule(base + 'live-audio.js' + stamp)
        ]);
        if (!response.ok) throw new Error('Audio engine could not be downloaded: ' + response.status);
        const wasm = await response.arrayBuffer();
        const output = new AudioWorkletNode(context, 'mvance-live', {
          outputChannelCount: [2], processorOptions: { wasm }
        });
        await new Promise((resolve, reject) => {
          output.port.onmessage = ({ data }) => {
            if (data.error) reject(new Error(data.error));
            if (data.ready) resolve();
          };
          output.addEventListener('processorerror', () => reject(new Error('Audio processor failed')), { once: true });
        });
        for (const message of pending) output.port.postMessage(message);
        pending = [];
        output.port.postMessage(['mute', muted]);
        output.connect(context.destination);
        node = output;
      })().catch(async (error) => {
        await context.close();
        context = null;
        starting = null;
        throw error;
      });
      return starting;
    }
  };
}
