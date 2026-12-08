import * as THREE from 'three';
import { ObjectPool } from './ObjectPool.js';

/**
 * CombatManager: 管理对象池化的激光、敌机、爆炸粒子以及 AABB / 包围球碰撞检测
 *
 * 【面试高频考点】
 * 1. 资源共享（Shared Geometry & Material）：
 *    所有同类子弹/敌机/粒子共用同一份 Geometry，减少显存占用；
 *    注意：需要独立受击变色（emissive flash）的敌机使用独立克隆材质，在 teardown 时统一 dispose。
 * 2. 碰撞检测策略：
 *    - 敌机 vs 玩家：Box3.intersectsBox（AABB 轴对齐包围盒，附带 Box3Helper 可视化）
 *    - 子弹 vs 敌机：包围球距离平方比较 distanceToSquared(pos) < (r1+r2)^2
 *      （面试加分点：用距离平方比较避免每帧大量 Math.sqrt 开方运算）
 * 3. ObjectPool 对象池：子弹/敌机/粒子全部复用，保证游戏过程中 renderer.info.memory.geometries 恒定不变。
 */
export class CombatManager {
  constructor(scene, sfx, engine) {
    this.scene = scene;
    this.sfx = sfx;
    this.engine = engine;

    this.showHitboxes = false;
    this.fireCooldown = 0;
    this.spawnTimer = 0;

    // 复用临时向量，避免热循环中频繁 new Vector3()
    this._tmpDir = new THREE.Vector3();
    this._tmpSize = new THREE.Vector3();
    this._forward = new THREE.Vector3(0, 0, -1);

    this._initSharedAssets();
    this._initPools();
  }

  _initSharedAssets() {
    // 共享几何体（整个生命周期只创建一次！）
    this.laserGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6);
    this.laserGeo.rotateX(Math.PI / 2);

    this.laserMatCyan = new THREE.MeshBasicMaterial({ color: 0x38efff });
    this.laserMatLocked = new THREE.MeshBasicMaterial({ color: 0xff2e93 });

    // 两种敌机几何体：快速侦察机（八面体）与重装陨石（二十面体）
    this.droneGeo = new THREE.OctahedronGeometry(0.95, 0);
    this.asteroidGeo = new THREE.DodecahedronGeometry(1.35, 0);

    // 爆炸粒子共享几何体
    this.particleGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
  }

  _initPools() {
    // 1. 激光子弹对象池（预热 40 发）
    this.laserPool = new ObjectPool(() => {
      const mesh = new THREE.Mesh(this.laserGeo, this.laserMatCyan);
      mesh.visible = false;
      this.scene.add(mesh);
      return {
        mesh,
        velocity: new THREE.Vector3(),
        life: 0,
        damage: 1,
        radius: 0.45,
        homingTarget: null,
        active: false,
      };
    }, 40);

    // 2. 敌机对象池（预热 28 架）
    this.enemyPool = new ObjectPool(() => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xff4b8b,
        emissive: 0x5c0a35,
        emissiveIntensity: 0.7,
        metalness: 0.55,
        roughness: 0.3,
      });
      const mesh = new THREE.Mesh(this.droneGeo, mat);
      mesh.castShadow = true;
      mesh.visible = false;
      this.scene.add(mesh);

      const hitbox = new THREE.Box3();
      const helper = new THREE.Box3Helper(hitbox, 0xffb830);
      helper.visible = false;
      this.scene.add(helper);

      const enemyObj = {
        mesh,
        mat,
        hitbox,
        helper,
        type: 'drone',
        hp: 2,
        maxHp: 2,
        speed: 20,
        radius: 1.05,
        scoreValue: 100,
        rotSpeed: new THREE.Vector3(),
        driftX: 0,
        hitFlash: 0,
        active: false,
      };
      // 把引用挂在 userData 上，方便 Raycaster 命中 Mesh 后直接拿到敌机逻辑对象
      mesh.userData.enemyRef = enemyObj;
      return enemyObj;
    }, 28);

    // 3. 爆炸粒子对象池（预热 90 个）
    this.particlePool = new ObjectPool(() => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff8833,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      return {
        mesh,
        mat,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        active: false,
      };
    }, 90);
  }

  setShowHitboxes(show) {
    this.showHitboxes = show;
    for (let i = 0; i < this.enemyPool.active.length; i++) {
      this.enemyPool.active[i].helper.visible = show;
    }
  }

  reset() {
    this.laserPool.releaseAll();
    this.enemyPool.releaseAll();
    this.particlePool.releaseAll();
    this.fireCooldown = 0;
    this.spawnTimer = 0.4;
  }

  /**
   * 发射双联激光（若 Raycaster 锁定了敌机，发射粉色追踪强化光束）
   */
  tryFire(player, aimPoint, lockedEnemy) {
    if (this.fireCooldown > 0) return;

    const isLocked = Boolean(lockedEnemy && lockedEnemy.active);
    this.fireCooldown = isLocked ? 0.13 : 0.15;

    const muzzles = player.getMuzzlePositions();
    for (const muzzlePos of muzzles) {
      const laser = this.laserPool.acquire();
      laser.mesh.position.copy(muzzlePos);
      laser.mesh.material = isLocked ? this.laserMatLocked : this.laserMatCyan;
      laser.damage = isLocked ? 1.5 : 1;
      laser.life = 1.8;
      laser.homingTarget = isLocked ? lockedEnemy : null;

      this._tmpDir.copy(aimPoint).sub(muzzlePos).normalize();
      laser.velocity.copy(this._tmpDir).multiplyScalar(92);

      // 让激光朝向飞行方向
      laser.mesh.quaternion.setFromUnitVectors(this._forward, this._tmpDir);
    }

    this.sfx.playLaser(isLocked);
  }

  _spawnEnemy(wave) {
    const enemy = this.enemyPool.acquire();
    const isHeavy = Math.random() < Math.min(0.42, 0.18 + wave * 0.04);

    if (isHeavy) {
      enemy.type = 'heavy';
      enemy.mesh.geometry = this.asteroidGeo;
      enemy.mat.color.setHex(0xff9f1c);
      enemy.mat.emissive.setHex(0x662200);
      enemy.maxHp = 3 + Math.floor(wave / 2);
      enemy.hp = enemy.maxHp;
      enemy.radius = 1.45;
      enemy.speed = 15 + wave * 1.4 + Math.random() * 4;
      enemy.scoreValue = 220;
      enemy.driftX = (Math.random() - 0.5) * 1.8;
    } else {
      enemy.type = 'drone';
      enemy.mesh.geometry = this.droneGeo;
      enemy.mat.color.setHex(0xff2e93);
      enemy.mat.emissive.setHex(0x550830);
      enemy.maxHp = 2;
      enemy.hp = 2;
      enemy.radius = 1.05;
      enemy.speed = 23 + wave * 2.0 + Math.random() * 6;
      enemy.scoreValue = 120;
      enemy.driftX = (Math.random() - 0.5) * 4.2;
    }

    const x = (Math.random() - 0.5) * 18.5;
    const y = -0.8 + Math.random() * 5.2;
    const z = -98 - Math.random() * 22;

    enemy.mesh.position.set(x, y, z);
    enemy.mesh.scale.set(1, 1, 1);
    enemy.rotSpeed.set(
      (Math.random() - 0.5) * 3.5,
      (Math.random() - 0.5) * 3.5,
      (Math.random() - 0.5) * 3.5
    );
    enemy.hitFlash = 0;

    this._tmpSize.set(enemy.radius * 1.7, enemy.radius * 1.7, enemy.radius * 1.7);
    enemy.hitbox.setFromCenterAndSize(enemy.mesh.position, this._tmpSize);
    enemy.helper.visible = this.showHitboxes;
  }

  _spawnExplosion(pos, colorHex, count = 14) {
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.acquire();
      p.mesh.position.copy(pos);
      p.mat.color.setHex(colorHex);
      p.mat.opacity = 1;
      p.maxLife = 0.35 + Math.random() * 0.32;
      p.life = p.maxLife;
      p.mesh.scale.setScalar(0.8 + Math.random() * 1.1);

      p.velocity.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18
      );
    }
  }

  /**
   * 每帧更新所有战斗实体并执行碰撞检测
   * @returns {{ scoreDelta: number, kills: number, playerDamaged: boolean }}
   */
  update(dt, wave, player) {
    let scoreDelta = 0;
    let kills = 0;
    let playerDamaged = false;

    if (this.fireCooldown > 0) {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    }

    // 1. 按波次刷怪
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this._spawnEnemy(wave);
      // 随波次提高刷新频率
      this.spawnTimer = Math.max(0.28, 0.92 - wave * 0.065) * (0.75 + Math.random() * 0.5);
    }

    // 2. 更新敌机位置 & 玩家 AABB 碰撞检测
    const enemies = this.enemyPool.active;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.mesh.position.z += e.speed * dt;
      e.mesh.position.x += e.driftX * dt;

      // 遇到左右航道边界反弹
      if (e.mesh.position.x > 10.5 || e.mesh.position.x < -10.5) {
        e.driftX *= -1;
        e.mesh.position.x = THREE.MathUtils.clamp(e.mesh.position.x, -10.5, 10.5);
      }

      e.mesh.rotation.x += e.rotSpeed.x * dt;
      e.mesh.rotation.y += e.rotSpeed.y * dt;
      e.mesh.rotation.z += e.rotSpeed.z * dt;

      // 受击闪白恢复
      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt * 6);
        e.mat.emissiveIntensity = 0.7 + e.hitFlash * 2.5;
      }

      // 更新敌机 AABB 包围盒（Box3）
      const size = e.radius * 1.65;
      e.hitbox.min.set(
        e.mesh.position.x - size * 0.5,
        e.mesh.position.y - size * 0.5,
        e.mesh.position.z - size * 0.5
      );
      e.hitbox.max.set(
        e.mesh.position.x + size * 0.5,
        e.mesh.position.y + size * 0.5,
        e.mesh.position.z + size * 0.5
      );

      // 面试点：AABB 轴对齐包围盒碰撞检测（Box3.intersectsBox）
      if (player.hitbox.intersectsBox(e.hitbox)) {
        const damaged = player.takeDamage(25);
        this._spawnExplosion(e.mesh.position, 0xff4757, 18);
        this.enemyPool.releaseAt(i);
        if (damaged) {
          playerDamaged = true;
          this.engine.addShake(0.65);
          this.sfx.playDamage();
        }
        continue;
      }

      // 飞出相机后方 -> 回收进对象池
      if (e.mesh.position.z > 16) {
        this.enemyPool.releaseAt(i);
      }
    }

    // 3. 更新激光子弹 & 包围球碰撞检测（distanceToSquared 避免开根号）
    const lasers = this.laserPool.active;
    for (let i = lasers.length - 1; i >= 0; i--) {
      const laser = lasers[i];
      laser.life -= dt;

      // 若是 Raycaster 锁定追踪光束，平滑修正飞向锁定敌机
      if (laser.homingTarget && laser.homingTarget.active) {
        this._tmpDir.copy(laser.homingTarget.mesh.position).sub(laser.mesh.position).normalize();
        laser.velocity.lerp(this._tmpDir.multiplyScalar(96), Math.min(1, dt * 12));
        this._tmpDir.copy(laser.velocity).normalize();
        laser.mesh.quaternion.setFromUnitVectors(this._forward, this._tmpDir);
      }

      laser.mesh.position.addScaledVector(laser.velocity, dt);

      if (laser.life <= 0 || laser.mesh.position.z < -130) {
        this.laserPool.releaseAt(i);
        continue;
      }

      // 检测是否击中任意活跃敌机
      let hit = false;
      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j];
        const hitDist = e.radius + laser.radius;
        // 面试优化点：比较距离平方，省去 Math.sqrt()
        if (laser.mesh.position.distanceToSquared(e.mesh.position) <= hitDist * hitDist) {
          e.hp -= laser.damage;
          e.hitFlash = 1.0;
          hit = true;

          if (e.hp <= 0) {
            scoreDelta += e.scoreValue;
            kills += 1;
            const boomColor = e.type === 'heavy' ? 0xffb830 : 0xff2e93;
            this._spawnExplosion(e.mesh.position, boomColor, e.type === 'heavy' ? 20 : 12);
            this.engine.addShake(e.type === 'heavy' ? 0.25 : 0.12);
            this.sfx.playExplosion(e.type === 'heavy');
            this.enemyPool.releaseAt(j);
          } else {
            this._spawnExplosion(laser.mesh.position, 0x38efff, 4);
          }
          break;
        }
      }

      if (hit) {
        this.laserPool.releaseAt(i);
      }
    }

    // 4. 更新爆炸粒子
    const particles = this.particlePool.active;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particlePool.releaseAt(i);
        continue;
      }
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.velocity.multiplyScalar(0.95);
      p.mesh.rotation.x += dt * 6;
      p.mesh.rotation.y += dt * 5;
      const ratio = p.life / p.maxLife;
      p.mat.opacity = ratio;
      p.mesh.scale.setScalar(ratio * 1.1);
    }

    return { scoreDelta, kills, playerDamaged };
  }

  getPoolStats() {
    const active =
      this.laserPool.activeCount +
      this.enemyPool.activeCount +
      this.particlePool.activeCount;
    const total =
      this.laserPool.totalCount +
      this.enemyPool.totalCount +
      this.particlePool.totalCount;
    return { active, total };
  }

  disposeSharedAssets() {
    this.laserGeo.dispose();
    this.laserMatCyan.dispose();
    this.laserMatLocked.dispose();
    this.droneGeo.dispose();
    this.asteroidGeo.dispose();
    this.particleGeo.dispose();
  }
}
