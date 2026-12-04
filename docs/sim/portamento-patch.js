// SPDX-License-Identifier: GPL-3.0-only
import { soundCopy } from './bank/bank-model.js';

export function withFingeredPortamento(current) {
  const sound = soundCopy(current);
  const settings = [1, 40, 1, 1]; // Portamento on, time 40, Mono on, Legato on
  sound.up.set(settings, 69);
  if (sound.pf[0] !== 0) sound.lo.set(settings, 69); // DUAL or SPLIT
  return sound;
}

export function withPortamentoControl(current, parameter, value) {
  const sound = soundCopy(current);
  sound.up[parameter] = value;
  if (sound.pf[0] !== 0) sound.lo[parameter] = value; // DUAL or SPLIT
  return sound;
}
