// SPDX-License-Identifier: GPL-3.0-only
async function resumeAudio(context) {
  await context.resume();
  if (context.state !== 'running') throw new Error('Audio context is paused');
}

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
      if (node) return resumeAudio(context);
      if (starting) return starting;
      context = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
      starting = (async () => {
        await resumeAudio(context);
        const [response] = await Promise.all([
          fetch(base + 'mvance-live.wasm' + stamp),
          context.audioWorklet.addModule(base + 'live-audio.js' + stamp)
        ]);
        if (!response.ok) throw new Error('Audio engine could not be downloaded: ' + response.status);
        const wasm = await response.arrayBuffer();
        const output = new AudioWorkletNode(context, 'mvance-live', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { wasm }
        });
        try {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Audio processor did not start')), 5000);
            const finish = (error) => {
              clearTimeout(timer);
              output.port.onmessage = null;
              output.removeEventListener('processorerror', failed);
              if (error) reject(error);
              else resolve();
            };
            const failed = () => finish(new Error('Audio processor failed'));
            output.port.onmessage = ({ data }) => {
              if (data.error) finish(new Error(data.error));
              else if (data.ready) finish();
            };
            output.addEventListener('processorerror', failed);
            // Give the browser an active source before waiting for the processor.
            output.connect(context.destination);
          });
        } catch (error) {
          output.disconnect();
          throw error;
        }
        for (const message of pending) output.port.postMessage(message);
        pending = [];
        output.port.postMessage(['mute', muted]);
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
