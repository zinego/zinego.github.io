import { Engine } from './game/Engine.js';
import { Environment } from './game/Environment.js';
import { Player } from './game/Player.js';
import { Targeting } from './game/Targeting.js';
import { CombatManager } from './game/CombatManager.js';
import { AudioSFX } from './game/AudioSFX.js';
import { disposeObject3D } from './game/DisposeUtils.js';

/**
 * 主控入口：串联状态机、输入控制、requestAnimationFrame 循环、HUD 与实时性能监控
 */
class GameApp {
  constructor() {
    this.dom = {
      container: document.getElementById('canvas-container'),
      hud: document.getElementById('hud'),
      score: document.getElementById('score-value'),
      wave: document.getElementById('wave-value'),
      combo: document.getElementById('combo-value'),
      hpFill: document.getElementById('hp-fill'),
      hpText: document.getElementById('hp-text'),
      lockIndicator: document.getElementById('lock-indicator'),
      crosshair: document.getElementById('crosshair'),
      damageFlash: document.getElementById('damage-flash'),

      // 性能监控面板元素
      perfFps: document.getElementById('perf-fps'),
      perfCalls: document.getElementById('perf-calls'),
      perfTris: document.getElementById('perf-tris'),
      perfGeos: document.getElementById('perf-geos'),
      perfPool: document.getElementById('perf-pool'),

      // 弹窗与按钮
      overlayStart: document.getElementById('overlay-start'),
      overlayPause: document.getElementById('overlay-pause'),
      overlayGameOver: document.getElementById('overlay-gameover'),
      finalScore: document.getElementById('final-score'),
      bestScore: document.getElementById('best-score'),
      finalWave: document.getElementById('final-wave'),

      btnStart: document.getElementById('btn-start'),
      btnResume: document.getElementById('btn-resume'),
      btnRestartPause: document.getElementById('btn-restart-pause'),
      btnRestart: document.getElementById('btn-restart'),
      btnHitbox: document.getElementById('btn-hitbox'),
      btnMute: document.getElementById('btn-mute'),
      btnPause: document.getElementById('btn-pause'),
    };

    // 初始化核心子系统
    this.engine = new Engine(this.dom.container);
    this.sfx = new AudioSFX();
    this.environment = new Environment(this.engine.scene);
    this.player = new Player(this.engine.scene);
    this.targeting = new Targeting(this.engine.scene, this.engine.camera);
    this.combat = new CombatManager(this.engine.scene, this.sfx, this.engine);

    // 游戏状态：'menu' | 'playing' | 'paused' | 'gameover'
    this.state = 'menu';
    this.score = 0;
    this.bestScore = Number(localStorage.getItem('neon_striker_best') || 0);
    this.wave = 1;
    this.kills = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.showHitboxes = false;

    // 输入状态表
    this.input = {
      left: false,
      right: false,
      up: false,
      down: false,
      firing: false,
    };

    // RAF 循环与 FPS 统计状态
    this.rafId = null;
    this.lastTime = performance.now();
    this.fpsFrames = 0;
    this.fpsAccum = 0;
    this.currentFps = 60;
    this.perfUpdateTimer = 0;

    this._bindEvents();
    this._startLoop();
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') this.input.left = true;
      if (e.code === 'KeyD' || e.code === 'ArrowRight') this.input.right = true;
      if (e.code === 'KeyW' || e.code === 'ArrowUp') this.input.up = true;
      if (e.code === 'KeyS' || e.code === 'ArrowDown') this.input.down = true;
      if (e.code === 'Space') {
        e.preventDefault();
        this.input.firing = true;
      }
      if (e.code === 'KeyH') this.toggleHitboxes();
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'KeyP' || e.code === 'Escape') {
        if (this.state === 'playing') this.pauseGame();
        else if (this.state === 'paused') this.resumeGame();
      }
    };

    this._onKeyUp = (e) => {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') this.input.left = false;
      if (e.code === 'KeyD' || e.code === 'ArrowRight') this.input.right = false;
      if (e.code === 'KeyW' || e.code === 'ArrowUp') this.input.up = false;
      if (e.code === 'KeyS' || e.code === 'ArrowDown') this.input.down = false;
      if (e.code === 'Space') this.input.firing = false;
    };

    this._onPointerMove = (e) => {
      this.targeting.updatePointer(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
      this.dom.crosshair.style.left = `${e.clientX}px`;
      this.dom.crosshair.style.top = `${e.clientY}px`;
    };

    this._onPointerDown = (e) => {
      if (this.state !== 'playing') return;
      // 点击右上角控制面板按钮时不触发开火
      if (e.target.closest('#perf-panel')) return;
      if (e.button === 0) this.input.firing = true;
    };

    this._onPointerUp = (e) => {
      if (e.button === 0) this.input.firing = false;
    };

    this._onBeforeUnload = () => this.destroy();

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('beforeunload', this._onBeforeUnload);

    // 按钮交互
    this.dom.btnStart.addEventListener('click', () => this.startGame());
    this.dom.btnResume.addEventListener('click', () => this.resumeGame());
    this.dom.btnRestartPause.addEventListener('click', () => this.startGame());
    this.dom.btnRestart.addEventListener('click', () => this.startGame());
    this.dom.btnHitbox.addEventListener('click', () => this.toggleHitboxes());
    this.dom.btnMute.addEventListener('click', () => this.toggleMute());
    this.dom.btnPause.addEventListener('click', () => {
      if (this.state === 'playing') this.pauseGame();
      else if (this.state === 'paused') this.resumeGame();
    });
  }

  startGame() {
    this.score = 0;
    this.wave = 1;
    this.kills = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.input.firing = false;

    this.player.reset();
    this.combat.reset();
    this.state = 'playing';

    this.dom.overlayStart.classList.add('hidden');
    this.dom.overlayPause.classList.add('hidden');
    this.dom.overlayGameOver.classList.add('hidden');
    this.dom.hud.classList.remove('hidden');
    this.dom.crosshair.classList.remove('hidden');
    document.body.classList.add('playing');

    this._syncHud();
  }

  pauseGame() {
    this.state = 'paused';
    this.input.firing = false;
    this.dom.overlayPause.classList.remove('hidden');
    this.dom.crosshair.classList.add('hidden');
    document.body.classList.remove('playing');
  }

  resumeGame() {
    this.state = 'playing';
    this.lastTime = performance.now();
    this.dom.overlayPause.classList.add('hidden');
    this.dom.crosshair.classList.remove('hidden');
    document.body.classList.add('playing');
  }

  gameOver() {
    this.state = 'gameover';
    this.input.firing = false;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      localStorage.setItem('neon_striker_best', String(this.bestScore));
    }

    this.dom.finalScore.textContent = String(this.score);
    this.dom.bestScore.textContent = String(this.bestScore);
    this.dom.finalWave.textContent = String(this.wave);

    this.dom.overlayGameOver.classList.remove('hidden');
    this.dom.crosshair.classList.add('hidden');
    document.body.classList.remove('playing');
  }

  toggleHitboxes() {
    this.showHitboxes = !this.showHitboxes;
    this.player.setShowHitbox(this.showHitboxes);
    this.combat.setShowHitboxes(this.showHitboxes);
    this.dom.btnHitbox.classList.toggle('active', this.showHitboxes);
  }

  toggleMute() {
    const muted = this.sfx.toggleMute();
    this.dom.btnMute.textContent = muted ? '音效: 关 [M]' : '音效: 开 [M]';
    this.dom.btnMute.classList.toggle('active', muted);
  }

  _triggerDamageFlash() {
    this.dom.damageFlash.classList.add('show');
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => {
      this.dom.damageFlash.classList.remove('show');
    }, 180);
  }

  _syncHud() {
    this.dom.score.textContent = String(this.score);
    this.dom.wave.textContent = String(this.wave);
    this.dom.combo.textContent = `x${this.combo}`;

    const hpPct = Math.round((this.player.hp / this.player.maxHp) * 100);
    this.dom.hpFill.style.width = `${hpPct}%`;
    this.dom.hpFill.classList.toggle('low', hpPct <= 35);
    this.dom.hpText.textContent = `${hpPct}%`;
  }

  _updatePerfPanel(dt) {
    this.fpsFrames++;
    this.fpsAccum += dt;
    this.perfUpdateTimer += dt;

    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (this.perfUpdateTimer >= 0.2) {
      this.perfUpdateTimer = 0;
      const stats = this.engine.getRenderStats();
      const poolStats = this.combat.getPoolStats();

      this.dom.perfFps.textContent = String(this.currentFps);
      this.dom.perfCalls.textContent = String(stats.calls);
      this.dom.perfTris.textContent = stats.triangles.toLocaleString();
      this.dom.perfGeos.textContent = String(stats.geometries);
      this.dom.perfPool.textContent = `${poolStats.active} / ${poolStats.total}`;
    }
  }

  _startLoop() {
    const tick = (now) => {
      this.rafId = requestAnimationFrame(tick);

      // 面试点：将 dt 上限钳制在 0.05s，防止切标签页回来一帧跨越几秒导致穿模瞬移
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(rawDt, 0.05);

      if (this.state === 'playing') {
        const speedMul = 1 + (this.wave - 1) * 0.1;

        this.environment.update(dt, speedMul);
        this.targeting.update(dt, this.combat.enemyPool.active, this.player.group.position);
        this.player.update(dt, this.input, this.targeting.aimPoint);

        if (this.input.firing) {
          this.combat.tryFire(this.player, this.targeting.aimPoint, this.targeting.lockedEnemy);
        }

        const result = this.combat.update(dt, this.wave, this.player);

        // 连击与波次计算
        if (result.kills > 0) {
          this.kills += result.kills;
          this.combo = Math.min(8, this.combo + result.kills);
          this.comboTimer = 3.2;
          this.score += result.scoreDelta * this.combo;
          this.wave = 1 + Math.floor(this.kills / 10);
          this._syncHud();
        } else if (this.combo > 1) {
          this.comboTimer -= dt;
          if (this.comboTimer <= 0) {
            this.combo = 1;
            this._syncHud();
          }
        }

        if (result.playerDamaged) {
          this.combo = 1;
          this._triggerDamageFlash();
          this._syncHud();
          if (this.player.hp <= 0) {
            this.gameOver();
          }
        }

        // 同步 Raycaster 锁定指示 UI
        const locked = Boolean(this.targeting.lockedEnemy);
        this.dom.crosshair.classList.toggle('locked', locked);
        this.dom.lockIndicator.classList.toggle('locked', locked);
        this.dom.lockIndicator.textContent = locked
          ? 'RAYCASTER LOCK: TARGET LOCKED'
          : 'RAYCASTER LOCK: SCANNING';

        this.engine.updateCamera(dt, this.player.group.position);
      } else if (this.state === 'menu' || this.state === 'gameover') {
        // 菜单背景缓慢巡航展示 3D 场景
        this.environment.update(dt, 0.55);
        this.player.group.position.x = Math.sin(now * 0.0012) * 2.2;
        this.player.group.position.y = 0.6 + Math.cos(now * 0.0018) * 0.45;
        this.player.group.rotation.z = -Math.cos(now * 0.0012) * 0.18;
        this.engine.updateCamera(dt, this.player.group.position);
      }

      this.engine.render();
      this._updatePerfPanel(rawDt > 0 ? Math.min(rawDt, 0.25) : 0.016);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  /**
   * 完整销毁方法（对应面试常问的组件卸载内存清理）
   */
  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('beforeunload', this._onBeforeUnload);

    disposeObject3D(this.engine.scene);
    this.combat.disposeSharedAssets();
    this.engine.dispose();
  }
}

// 启动应用
window.__NEON_STRIKER__ = new GameApp();
