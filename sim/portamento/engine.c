/* SPDX-License-Identifier: GPL-3.0-only */
#include <emscripten.h>
#include <string.h>
#include "mv_voice.h"
#include "mv_factory.h"
#include "mv_params.h"

static mv_engine_t engine;
static float samples[128 * 2];

EMSCRIPTEN_KEEPALIVE void demo_init(void)
{
    mv_engine_init(&engine);
    /* Lead 01 from the public M-vance factory bank. */
    memcpy(engine.patch.b, MV_FACTORY[12], sizeof engine.patch.b);
    mv_param_set(&engine.patch, MV_P_MONO, 1);
    mv_param_set(&engine.patch, MV_P_LEGATO, 1);
    mv_param_set(&engine.patch, MV_P_PORTA_SW, 1);
    mv_param_set(&engine.patch, MV_P_PORTA_TIME, 35);
    mv_param_set(&engine.patch, MV_P_DLY_LEVEL, 0);
    mv_param_set(&engine.patch, MV_P_MFX_LEVEL, 0);
}

EMSCRIPTEN_KEEPALIVE void demo_note(int note, int velocity)
{
    mv_engine_note_direct(&engine, note, velocity, MV_TO_UP);
}

EMSCRIPTEN_KEEPALIVE const float *demo_render(int frames)
{
    int32_t pcm[128 * 2] = {0};
    mv_engine_render(&engine, pcm, frames);
    for (int i = 0; i < frames * 2; i++) samples[i] = pcm[i] / 32768.0f;
    return samples;
}
