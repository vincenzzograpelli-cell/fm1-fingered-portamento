# M-vance 3.2.1 — local fingered portamento modification

Based on M-vance 3.2.0 (0763417d35223238ffe951b8b0d8c444666d5782).
PORTAMENTO ON now requires overlapping engine note events. A detached note starts at its target pitch, even during release or an unfinished previous glide. LEGATO independently controls envelope retriggering. UNISON now returns to the most recently held key, like MONO, and all unison voices share the previous pitch when initiating a glide. The original glide time curve and patch bytes remain unchanged.

Host verification: mv_voice_test, 265 checks, zero failures. Physical FM-1 testing and target compilation not performed. The source archive lacks the fm1-kit submodule contents and the environment lacks the JieLi toolchain/SDK. Sustain pedal defers note-offs before the engine; with pedal held, sustained notes can qualify as overlap.

Build using the original project's toolchain, SDK and matching fm1-kit submodule, with `./build.sh --release 3.2.1 --board fm1`. This archive is source code, not a flashable firmware image.
