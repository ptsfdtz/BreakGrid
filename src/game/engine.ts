import { CELL, COLS, GRID_X, GRID_Y, HEIGHT, LEVELS, makeLevel, ROWS, WIDTH, type Brick } from './levels';

export type Status = 'ready' | 'playing' | 'paused' | 'won' | 'lost';
export type Skill = 'split' | 'volley';
export type Ball = { x: number; y: number; vx: number; vy: number; trail: { x: number; y: number }[] };
export type Drop = { x: number; y: number; kind: Skill };
export type Particle = { x: number; y: number; vx: number; vy: number; life: number; color: string };
export type Snapshot = { status: Status; lives: number; score: number; balls: number; remaining: number; total: number; split: number; volley: number; combo: number; progress: number; wonTime: number };
export type GameEvent = 'hit' | 'break' | 'catch' | 'skill' | 'life' | 'win';
const SPEED = 295;
export const SKILL_COOLDOWN = 0.5;
export const PADDLE_Y = HEIGHT - 44;
export const PADDLE_WIDTH = 86;
const RADIUS = 3.4;

export class Engine {
  bricks = new Map<number, Brick>();
  balls: Ball[] = [];
  drops: Drop[] = [];
  particles: Particle[] = [];
  status: Status = 'ready';
  lives = 3;
  score = 0;
  split = 0;
  volley = 0;
  paddle = WIDTH / 2;
  target = WIDTH / 2;
  total = 0;
  greenTotal = 0;
  greenRemaining = 0;
  combo = 0;
  comboTimer = 0;
  elapsed = 0;
  shake = 0;
  wonTime = 0;
  private skillReadyAt: Record<Skill, number> = { split: 0, volley: 0 };
  onEvent?: (event: GameEvent) => void;
  constructor(public level: number, private random: () => number = Math.random) {
    makeLevel(level).forEach(b => this.bricks.set(b.id, b));
    this.total = this.bricks.size;
    this.greenTotal = [...this.bricks.values()].filter(b => b.maxHp === 1).length;
    this.greenRemaining = this.greenTotal;
  }
  // Store only gameplay state. Particle effects and ball trails start fresh on resume.
  checkpoint() {
    if (this.status === 'won' || this.status === 'lost' || (this.status === 'ready' && this.lives === 3)) return null;
    const hp = Array<number>(COLS * ROWS).fill(0);
    for (const brick of this.bricks.values()) hp[brick.id] = brick.hp;
    return {
      map: JSON.stringify(LEVELS[this.level]),
      hp, lives: this.lives, score: this.score, elapsed: this.elapsed,
      paddle: this.paddle, target: this.target, split: this.split, volley: this.volley,
      combo: this.combo, comboTimer: Math.max(0, this.comboTimer),
      skillReadyAt: { ...this.skillReadyAt },
      balls: this.balls.map(({ x, y, vx, vy }) => ({ x, y, vx, vy })),
      drops: this.drops.map(drop => ({ ...drop })),
    };
  }

  static restore(level: number, data: unknown): Engine | null {
    const state = data as ReturnType<Engine['checkpoint']>;
    if (!Number.isInteger(level) || !LEVELS[level] || !state || state.map !== JSON.stringify(LEVELS[level])) return null;
    const valid = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
    const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
    const validPaddle = (x: number) => valid(x, 12 + PADDLE_WIDTH / 2, WIDTH - 12 - PADDLE_WIDTH / 2);
    if (!count(state.lives) || !valid(state.lives, 1, 3) || !count(state.score) ||
        !count(state.split) || !count(state.volley) || !count(state.combo) ||
        !valid(state.comboTimer, 0, 1.8) || !valid(state.elapsed, 0, Number.MAX_SAFE_INTEGER) ||
        !validPaddle(state.paddle) || !validPaddle(state.target) ||
        !state.skillReadyAt || !valid(state.skillReadyAt.split, 0, state.elapsed + SKILL_COOLDOWN) ||
        !valid(state.skillReadyAt.volley, 0, state.elapsed + SKILL_COOLDOWN)) return null;
    if (!Array.isArray(state.balls) || !Array.isArray(state.drops) ||
        (!state.balls.length && (state.lives === 3 || state.drops.length)) ||
        !state.balls.every(b => b && valid(b.x, 0, WIDTH) && valid(b.y, 0, HEIGHT + 12)
          && Number.isFinite(b.vx) && Number.isFinite(b.vy)
          && valid(Math.hypot(b.vx, b.vy), SPEED - 0.01, SPEED + 0.01)) ||
        !state.drops.every(d => d && valid(d.x, 0, WIDTH) && valid(d.y, 0, HEIGHT + 20)
          && (d.kind === 'split' || d.kind === 'volley'))) return null;

    if (!Array.isArray(state.hp) || state.hp.length !== COLS * ROWS) return null;
    const game = new Engine(level);
    if (state.score > game.total * 100 || state.combo > game.total) return null;
    for (let id = 0; id < state.hp.length; id++) {
      const hp = state.hp[id];
      const brick = game.bricks.get(id);
      if (!count(hp) || hp > (brick?.maxHp ?? 0)) return null;
      if (!brick) continue;
      if (hp === 0) {
        game.bricks.delete(id);
        if (brick.maxHp === 1) game.greenRemaining--;
      } else brick.hp = hp;
    }
    if (!game.greenRemaining) return null;

    game.lives = state.lives;
    game.score = state.score;
    game.elapsed = state.elapsed;
    game.paddle = state.paddle;
    game.target = state.target;
    game.split = state.split;
    game.volley = state.volley;
    game.combo = state.combo;
    game.comboTimer = state.comboTimer;
    game.skillReadyAt = { ...state.skillReadyAt };
    game.balls = state.balls.map(({ x, y, vx, vy }) => ({ x, y, vx, vy, trail: [] }));
    game.drops = state.drops.map(({ x, y, kind }) => ({ x, y, kind }));
    game.status = game.balls.length ? 'paused' : 'ready';
    return game;
  }

  snapshot(): Snapshot {
    return { status: this.status, lives: this.lives, score: this.score, balls: this.balls.length, remaining: this.greenRemaining, total: this.greenTotal, split: this.split, volley: this.volley, combo: this.combo, progress: this.greenTotal ? 1 - this.greenRemaining / this.greenTotal : 0, wonTime: this.wonTime };
  }
  move(x: number) { this.target = Math.max(12 + PADDLE_WIDTH / 2, Math.min(WIDTH - 12 - PADDLE_WIDTH / 2, x)); }
  newBall(x: number, y: number, angle: number): Ball {
    return { x, y, vx: Math.sin(angle) * SPEED, vy: -Math.cos(angle) * SPEED, trail: [] };
  }
  launch() {
    if (this.status !== 'ready') return;
    this.balls.push(this.newBall(this.paddle, PADDLE_Y - 10, 0.19));
    this.status = 'playing';
  }
  pause() { if (this.status === 'playing') this.status = 'paused'; }
  resume() { if (this.status === 'paused') this.status = 'playing'; }
  activateSkill(kind: Skill) {
    if (this.status !== 'playing' || this.elapsed < this.skillReadyAt[kind]) return false;
    if (kind === 'split') {
      if (!this.balls.length) return false;
      const originals = [...this.balls];
      for (const b of originals) for (const rotation of [-0.38, 0.38]) {
        let vx = b.vx * Math.cos(rotation) - b.vy * Math.sin(rotation);
        let vy = b.vx * Math.sin(rotation) + b.vy * Math.cos(rotation);
        if (Math.abs(vy) < SPEED * 0.28) { vy = Math.sign(vy || -1) * SPEED * 0.28; vx = Math.sign(vx || 1) * Math.sqrt(SPEED ** 2 - vy ** 2); }
        this.balls.push({ x: b.x, y: b.y, vx, vy, trail: [] });
      }
    } else {
      for (const a of [-0.38, 0, 0.38]) this.balls.push(this.newBall(this.paddle, PADDLE_Y - 10, a));
    }
    this.skillReadyAt[kind] = this.elapsed + SKILL_COOLDOWN;
    this[kind]++;
    this.shake = 3;
    this.onEvent?.('skill');
    return true;
  }
  hitBrick(brick: Brick) {
    if (this.status === 'won' || !this.bricks.has(brick.id)) return;
    brick.hp--;
    brick.flash = 0.11;
    if (brick.hp > 0) { this.score += 2; this.onEvent?.('hit'); return; }
    this.bricks.delete(brick.id);
    if (brick.maxHp === 1) this.greenRemaining--;
    this.combo++;
    this.comboTimer = 1.8;
    this.score += (brick.maxHp > 1 ? 50 : 10) + Math.min(30, Math.floor(this.combo / 5) * 2);
    const x = GRID_X + brick.col * CELL + CELL / 2;
    const y = GRID_Y + brick.row * CELL + CELL / 2;
    this.burst(x, y, brick.maxHp > 1 ? '#b9c5d9' : '#a7f768', this.balls.length > 24 ? 2 : 5);
    if (this.random() < (brick.maxHp > 1 ? 0.25 : 0.08)) this.drops.push({ x, y, kind: this.random() < 0.5 ? 'split' : 'volley' });
    this.onEvent?.('break');
    if (brick.maxHp === 1 && this.greenRemaining === 0) {
      this.status = 'won';
      this.shake = 6;
      this.onEvent?.('win');
      for (let i = 0; i < 12; i++) this.burst(this.random() * WIDTH, this.random() * HEIGHT * 0.8, ['#a7f768', '#aa9bff', '#ffcf75'][i % 3], 10);
    }
  }
  burst(x: number, y: number, color: string, count: number) {
    if (this.particles.length > 380) return;
    for (let i = 0; i < count; i++) {
      const a = this.random() * Math.PI * 2;
      const speed = 30 + this.random() * 120;
      this.particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: 0.4 + this.random() * 0.4, color });
    }
  }
  step(dt: number) {
    if (this.status !== 'playing' && this.status !== 'won') return;
    this.elapsed += dt;
    this.shake = Math.max(0, this.shake - dt * 12);
    for (const p of this.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 80 * dt; p.life -= dt; }
    this.particles = this.particles.filter(p => p.life > 0);
    if (this.status === 'won') { this.wonTime += dt; return; }
    this.paddle += (this.target - this.paddle) * Math.min(1, dt * 35);
    this.comboTimer -= dt;
    if (this.comboTimer <= 0) this.combo = 0;
    for (const brick of this.bricks.values()) brick.flash = Math.max(0, brick.flash - dt);
    // Fixed 120 Hz physics, further subdivided to stay below half a ball radius.
    for (const ball of this.balls) {
      if (this.balls.length <= 32) { ball.trail.unshift({ x: ball.x, y: ball.y }); ball.trail.length = Math.min(10, ball.trail.length); }
      else ball.trail = [];
      const steps = Math.ceil(SPEED * dt / (RADIUS / 2));
      for (let i = 0; i < steps; i++) {
        const oldX = ball.x, oldY = ball.y;
        ball.x += ball.vx * dt / steps;
        ball.y += ball.vy * dt / steps;
        if (ball.x < 12 + RADIUS) { ball.x = 12 + RADIUS; ball.vx = Math.abs(ball.vx); }
        if (ball.x > WIDTH - 12 - RADIUS) { ball.x = WIDTH - 12 - RADIUS; ball.vx = -Math.abs(ball.vx); }
        if (ball.y < 12 + RADIUS) { ball.y = 12 + RADIUS; ball.vy = Math.abs(ball.vy); }
        if (ball.vy > 0 && oldY + RADIUS <= PADDLE_Y && ball.y + RADIUS >= PADDLE_Y && Math.abs(ball.x - this.paddle) <= PADDLE_WIDTH / 2 + RADIUS) {
          const offset = Math.max(-1, Math.min(1, (ball.x - this.paddle) / (PADDLE_WIDTH / 2)));
          const angle = offset * 1.04;
          ball.vx = Math.sin(angle) * SPEED;
          if (Math.abs(ball.vx) < 22) ball.vx = Math.sign(ball.vx || 1) * 22;
          ball.vy = -Math.sqrt(SPEED ** 2 - ball.vx ** 2);
          ball.y = PADDLE_Y - RADIUS - 0.1;
        }
        const minC = Math.max(0, Math.floor((ball.x - RADIUS - GRID_X) / CELL));
        const maxC = Math.min(COLS - 1, Math.floor((ball.x + RADIUS - GRID_X) / CELL));
        const minR = Math.max(0, Math.floor((ball.y - RADIUS - GRID_Y) / CELL));
        const maxR = Math.floor((ball.y + RADIUS - GRID_Y) / CELL);
        let collided = false;
        for (let r = minR; r <= maxR && !collided; r++) for (let c = minC; c <= maxC && !collided; c++) {
          const brick = this.bricks.get(r * COLS + c);
          if (!brick) continue;
          const x = GRID_X + c * CELL + 1, y = GRID_Y + r * CELL + 1, size = CELL - 2;
          const nearX = Math.max(x, Math.min(x + size, ball.x)), nearY = Math.max(y, Math.min(y + size, ball.y));
          if ((ball.x - nearX) ** 2 + (ball.y - nearY) ** 2 >= RADIUS ** 2) continue;
          if (oldY + RADIUS <= y && ball.vy > 0) { ball.y = y - RADIUS - 0.01; ball.vy = -Math.abs(ball.vy); }
          else if (oldY - RADIUS >= y + size && ball.vy < 0) { ball.y = y + size + RADIUS + 0.01; ball.vy = Math.abs(ball.vy); }
          else if (oldX + RADIUS <= x && ball.vx > 0) { ball.x = x - RADIUS - 0.01; ball.vx = -Math.abs(ball.vx); }
          else if (oldX - RADIUS >= x + size && ball.vx < 0) { ball.x = x + size + RADIUS + 0.01; ball.vx = Math.abs(ball.vx); }
          else {
            const dx = ball.x - nearX, dy = ball.y - nearY;
            if (Math.abs(dx) > Math.abs(dy)) { ball.x = ball.x < x + size / 2 ? x - RADIUS - 0.01 : x + size + RADIUS + 0.01; ball.vx *= -1; }
            else { ball.y = ball.y < y + size / 2 ? y - RADIUS - 0.01 : y + size + RADIUS + 0.01; ball.vy *= -1; }
          }
          this.hitBrick(brick);
          collided = true;
        }
        if (this.greenRemaining === 0) break;
      }
      if (this.greenRemaining === 0) break;
    }
    if (this.greenRemaining === 0) return;
    this.balls = this.balls.filter(b => b.y < HEIGHT + 12);
    for (const drop of this.drops) {
      const before = drop.y;
      drop.y += 110 * dt;
      if (before <= PADDLE_Y + 10 && drop.y >= PADDLE_Y - 10 && Math.abs(drop.x - this.paddle) < PADDLE_WIDTH / 2 + 9) {
        const activated = this.activateSkill(drop.kind);
        drop.y = HEIGHT + 30;
        if (activated) {
          this.burst(drop.x, PADDLE_Y, drop.kind === 'split' ? '#b3a1ff' : '#ffcf75', 10);
          this.onEvent?.('catch');
        }
      }
    }
    this.drops = this.drops.filter(d => d.y < HEIGHT + 20);
    if (!this.balls.length && this.status === 'playing') {
      this.lives--;
      this.status = this.lives > 0 ? 'ready' : 'lost';
      this.drops = [];
      this.combo = 0;
      this.onEvent?.('life');
    }
  }
}
