#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd "$(dirname "$0")/../.."
out=docs/sim/portamento
mkdir -p "$out"
cp sim/portamento/index.html sim/portamento/demo.js sim/portamento/worklet.js "$out"/
build_engine() {
    output=$1
    shift
    emcc -O2 -DDINGHY_WEBSIM "$@" --no-entry \
        -Ifirmware/hal -Ifirmware/src -Ifirmware/gen \
        sim/portamento/engine.c firmware/src/mv_dsp.c \
        -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker \
        -sEXPORTED_RUNTIME_METHODS=HEAPF32 -o "$out/$output.mjs"
}
build_engine original -DMV_PORTAMENTO_DEMO_ORIGINAL
build_engine fingered
