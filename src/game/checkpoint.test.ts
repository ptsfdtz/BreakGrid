import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine } from './engine';
import { HEIGHT, LEVELS } from './levels';
import { hasRound, loadRound, loadSave, persist, saveRound } from './storage';

function started(level = 0) {
  const game = new Engine(level, () => 1);
  game.launch();
  return game;
}

describe('round checkpoints', () => {
  it('round-trips every map and resumes paused without sharing the live state', () => {
    LEVELS.forEach((_, level) => {
      const game = started(level);
      game.move(133);
      game.step(1 / 120);
      game.activateSkill('split');
      game.activateSkill('volley');
      game.drops.push({ x: 120, y: 436, kind: 'split' });
      const bricks = [...game.bricks.values()];
      game.hitBrick(bricks.find(b => b.maxHp === 1)!);
      game.hitBrick(bricks.find(b => b.maxHp === 10)!);
      const data = game.checkpoint()!;
      const restored = Engine.restore(level, JSON.parse(JSON.stringify(data)))!;
      expect(restored.snapshot()).toEqual({ ...game.snapshot(), status: 'paused' });
      restored.step(1 / 120);
      expect(restored.checkpoint()).toEqual(data);
      restored.resume();
      expect(restored.activateSkill('split')).toBe(false);
      expect(restored.activateSkill('volley')).toBe(false);
      restored.step(1 / 120);
      game.step(1 / 120);
      expect(restored.checkpoint()).toEqual(game.checkpoint());
    });
  });

  it('resumes a lost life ready for another launch, but drops completed and unused games', () => {
    expect(new Engine(0).checkpoint()).toBeNull();
    const game = started();
    game.balls[0].y = HEIGHT + 15;
    game.step(1 / 120);
    const restored = Engine.restore(0, game.checkpoint())!;
    expect(restored.status).toBe('ready');
    expect(restored.lives).toBe(2);
    restored.launch();
    expect(restored.balls).toHaveLength(1);
    for (const status of ['lost', 'won'] as const) {
      restored.status = status;
      expect(restored.checkpoint()).toBeNull();
    }
  });

  it('rejects mismatched maps, damaged data and non-playable rounds', () => {
    const data = started().checkpoint()!;
    const ball = data.balls[0];
    expect(Engine.restore(-1, data)).toBeNull();
    expect(Engine.restore(1, data)).toBeNull();
    for (const change of [
      { map: 'older-layout' }, { lives: 0 }, { score: Infinity },
      { elapsed: -1 }, { combo: 0.25 }, { paddle: -5 }, { skillReadyAt: {} },
      { hp: [] }, { hp: data.hp.map(() => 0) }, { hp: [11, ...data.hp.slice(1)] },
      { balls: [] }, { balls: [null] }, { balls: [{ ...ball, vx: { toString: null } }] },
      { balls: [{ ...ball, y: NaN }] }, { balls: [{ ...ball, vx: 0, vy: 0 }] },
      { drops: [{ x: 3, y: 4, kind: 'invalid' }] },
    ]) expect(Engine.restore(0, { ...data, ...change })).toBeNull();
  });
});

describe('storage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('retains independent games and legacy best scores when changing levels and restarting', () => {
    const entries = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
    const settings = { ...loadSave(), vibration: false };
    settings.best[0] = 430;
    persist(settings);
    const first = started();
    first.activateSkill('split');
    expect(saveRound(first)).toBe(true);
    expect(saveRound(started(1))).toBe(true);
    expect(loadRound().level).toBe(1);
    expect(loadRound(0).balls).toHaveLength(3);
    expect(hasRound(0)).toBe(true);
    saveRound(new Engine(0));
    expect(hasRound(0)).toBe(false);
    expect(loadRound().status).toBe('ready');
    expect(loadRound(1).status).toBe('paused');
    entries.set('breakgrid-run-v1:' + LEVELS[1].id, '{broken');
    expect(loadRound(1).status).toBe('ready');
    expect(loadSave()).toEqual(settings);
  });

  it('keeps play available when storage is denied', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('denied'); } });
    expect(loadRound(2).level).toBe(2);
    expect(loadRound().status).toBe('ready');
    expect(saveRound(started())).toBe(false);
    expect(hasRound(1)).toBe(false);
  });
});
