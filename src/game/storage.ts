import { Engine } from './engine';
import { LEVELS } from './levels';
export type Save = { best: number[]; sound: boolean; vibration: boolean };
export function loadSave(): Save {
  const fallback: Save = { best: Array(LEVELS.length).fill(0), sound: true, vibration: true };
  try {
    const value = JSON.parse(localStorage.getItem('breakgrid-v1') || 'null');
    if (!value || typeof value !== 'object') return fallback;
    return { best: Array.from({ length: LEVELS.length }, (_, i) => Number.isFinite(value.best?.[i]) ? Math.max(0, value.best[i]) : 0), sound: typeof value.sound === 'boolean' ? value.sound : true, vibration: typeof value.vibration === 'boolean' ? value.vibration : true };
  } catch { return fallback; }
}
export function persist(save: Save) { try { localStorage.setItem('breakgrid-v1', JSON.stringify(save)); } catch { /* Play remains available when storage is restricted. */ } }
export function recordBest(save: Save, level: number, score: number): Save { return { ...save, best: save.best.map((best, i) => i === level ? Math.max(best, score) : best) }; }

// Keep the legacy best-score record independent of optional per-map checkpoints.
const ACTIVE_MAP = 'breakgrid-active-map';
const runKey = (level: number) => 'breakgrid-run-v1:' + LEVELS[level].id;

export function loadRound(level?: number): Engine {
  let index = level ?? 0;
  try {
    if (level === undefined) {
      const active = localStorage.getItem(ACTIVE_MAP);
      index = Math.max(0, LEVELS.findIndex(map => map.id === active));
    }
    const saved = localStorage.getItem(runKey(index));
    if (saved) {
      const game = Engine.restore(index, JSON.parse(saved));
      if (game) return game;
    }
  } catch { /* Start fresh when the browser restricts storage or the record is damaged. */ }
  return new Engine(index);
}

export function saveRound(game: Engine): boolean {
  try {
    const checkpoint = game.checkpoint();
    const key = runKey(game.level);
    if (checkpoint) localStorage.setItem(key, JSON.stringify(checkpoint));
    else localStorage.removeItem(key);
    localStorage.setItem(ACTIVE_MAP, LEVELS[game.level].id);
    return true;
  } catch { return false; }
}

export function hasRound(level: number): boolean {
  try { return Boolean(localStorage.getItem(runKey(level))); }
  catch { return false; }
}
