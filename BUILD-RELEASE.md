# Build for M-VAVE FM-1

On x86-64 Linux or WSL, use Python 3 with Pillow and the JieLi pi32v2 toolchain.
The release used JieLi Linux toolchains 20260730.1, from
https://pkgman.jieliapp.com/s/linux-toolchain. See tools/get_toolchain.sh.

From the extracted source directory, with JIELI_TOOLCHAIN pointing to the
extracted toolchain directory that contains pi32v2/ and common/, run:

    python3 -m pip install Pillow
    AC79_SDK="$PWD/jieli-sdk" sh build.sh --release 3.2.1-hub --board fm1

The output is build/jt80x0-3.2.1-hub.fwsc. To run the host tests: sh tests/run_unit.sh.

fm1-kit revision 4726257abe51c5e8444de277f5d2284a5813c623 is included under
third_party/fm1-kit. The three unmodified packaging inputs from JieLi AC79 SDK
tag AC79NN_SDK_V1.2.1_2023-12-13 (commit d179b4484759423312073f5fbb232501aa491047)
are included under jieli-sdk with the Apache-2.0 license. Upstream SDK:
https://gitee.com/Jieli-Tech/fw-AC79_AIoT_SDK

For project attribution and license details, see LICENSE and LICENSING.md.

This modification was packaged on 2026-12-01. See FINGERED-PORTAMENTO.md
for the engine changes. The upstream base is commit
0763417d35223238ffe951b8b0d8c444666d5782. The built 3.2.1 firmware was
subsequently tested on one physical FM-1.

The 2026-12-01 Hub test build uses FM-1_8473212. The engine is unchanged from the physically tested 3.2.1 build. Verified on one physical M-VAVE FM-1: installation from unmodified
M-vance 3.2.0, correct fingered portamento, and rollback to M-vance 3.2.0.
Installation from factory V15 remains unverified.

Test setup: M-VAVE FM-1 with m-bootloader 2.4-395e6cc and flash chip
0x856014. Bootloader and flash chip identified using M-Flasher 0.12.1.
Installation and rollback were performed over USB MIDI with fm1_install.py.
