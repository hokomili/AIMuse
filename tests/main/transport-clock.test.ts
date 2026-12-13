import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

describe('tempo-aware transport clock', () => {
  const controllers: AudioEngineController[] = [];
  afterEach(async () => { await Promise.all(controllers.splice(0).map(controller => controller.stop())); vi.restoreAllMocks(); });
  async function fixture(ramp: boolean) {
    const project = createProject('song');
    const first = project.tempoEvents[project.tempoOrder[0]]; first.bpm = ramp ? 120 : 400; first.curve = ramp ? 'linear' : 'step';
    if (ramp) {
      const end = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const };
      project.tempoEvents[end.id] = end; project.tempoOrder.push(end.id);
    }
    const controller = new AudioEngineController(); controllers.push(controller);
    await controller.synchronizeProject(project);
    return { controller, clock: controller as unknown as { updateClock(): void } };
  }
  it('keeps exact elapsed samples at maximum tempo and across seeks', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { controller, clock } = await fixture(false);
    await controller.transport('play'); now.mockReturnValue(1000); clock.updateClock();
    expect(controller.snapshot()).toMatchObject({ tick: 6400, sample: 48000 });
    await controller.transport('seek', { tick: 960 });
    now.mockReturnValue(1000 + 1 / 48); clock.updateClock();
    expect(controller.snapshot()).toMatchObject({ tick: 960, sample: 7201 });
  });
  it('inverts a linear ramp from wall-clock time', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { controller, clock } = await fixture(true);
    await controller.transport('play'); now.mockReturnValue(Math.log(1.5) * 1000); clock.updateClock();
    expect(controller.snapshot()).toMatchObject({ tick: 960, sample: Math.round(Math.log(1.5) * 48000) });
  });
  it('retains overshoot across multiple ramped loop boundaries and subsequent ticks', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { controller, clock } = await fixture(true);
    await controller.transport('loop', { loopEnabled: true, loopStartTick: 480, loopEndTick: 1440 });
    await controller.transport('play');
    const start = Math.round(Math.log(1.25) * 48000); const end = Math.round(Math.log(1.75) * 48000);
    const elapsed = end + (end - start) * 2 + 2400;
    now.mockReturnValue(elapsed / 48); clock.updateClock();
    expect(controller.snapshot().sample).toBe(start + 2400);
    now.mockReturnValue((elapsed + 480) / 48); clock.updateClock();
    expect(controller.snapshot().sample).toBe(start + 2880);
    await controller.transport('pause'); expect(controller.snapshot()).toMatchObject({ status: 'paused', sample: start + 2880 });
  });

  it('keeps a valid loop when only its start moves beyond the previous end', async () => {
    const { controller } = await fixture(false);
    await controller.transport('loop', { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 });
    const state = await controller.transport('loop', { loopStartTick: 300 });
    expect(state).toMatchObject({ loopEnabled: true, loopStartTick: 300, loopEndTick: 301 });
  });

  it.each([Number.NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid tick %s without changing transport', async tick => {
    const { controller } = await fixture(false); const before = controller.snapshot();
    await expect(controller.transport('seek', { tick })).rejects.toThrow('safe integers');
    await expect(controller.transport('loop', { loopStartTick: tick })).rejects.toThrow('safe integers');
    expect(controller.snapshot()).toEqual(before);
  });

  it('rejects loop overflow and malformed enable state, and keeps saved bounds on other actions', async () => {
    const { controller } = await fixture(false);
    await controller.transport('loop', { loopStartTick: 100, loopEndTick: 200, loopEnabled: true });
    const before = controller.snapshot();
    await expect(controller.transport('loop', { loopStartTick: Number.MAX_SAFE_INTEGER })).rejects.toThrow('supported tick range');
    await expect(controller.transport('loop', { loopEnabled: 'yes' as unknown as boolean })).rejects.toThrow('boolean');
    expect(controller.snapshot()).toEqual(before);
    expect(await controller.transport('seek', { tick: 150, loopStartTick: 500 })).toMatchObject({ tick: 150, loopStartTick: 100, loopEndTick: 200 });
  });
});
