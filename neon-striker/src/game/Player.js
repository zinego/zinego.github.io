import * as THREE from 'three';

/**
 * Player: 玩家 3D 霓虹战机
 *
 * 【面试高频考点】
 * 1. Scene Graph 场景树层级（THREE.Group）：
 *    把机身、机翼、座舱、双引擎喷口、引擎点光源全部挂载到同一个 Group 下，
 *    移动和倾斜整个 Group 时，所有子部件通过局部矩阵自动跟随变换。
 * 2. PBR 材质（MeshStandardMaterial）：通过 metalness / roughness / emissive 表现金属光泽与自发光。
 * 3. AABB 包围盒（THREE.Box3）+ Box3Helper 碰撞调试可视化。
 */
export class Player {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.position.set(0, 0.5, 4.5);
    this.scene.add(this.group);

    // 玩家飞行边界
    this.bounds = { x: 9.8, yMin: -1.6, yMax: 5.2 };
    this.speed = 15.5;
    this.velocity = new THREE.Vector3();

    // 生命值与无敌帧
    this.maxHp = 100;
    this.hp = this.maxHp;
    this.invulnerableTime = 0;

    // 碰撞盒（Box3）及其调试框（Box3Helper）
    this.hitbox = new THREE.Box3();
    this.hitboxHelper = new THREE.Box3Helper(this.hitbox, 0x3dff9e);
    this.hitboxHelper.visible = false;
    this.scene.add(this.hitboxHelper);

    // 引擎火焰引用，用于动态脉冲动画
    this.thrusters = [];

    this._buildShipMesh();
    this.updateHitbox();
  }

  _buildShipMesh() {
    // 机身主材质（PBR 金属感）
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xdbeeff,
      metalness: 0.72,
      roughness: 0.22,
    });

    // 霓虹青色装饰材质
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x152544,
      emissive: 0x00e5ff,
      emissiveIntensity: 0.85,
      metalness: 0.6,
      roughness: 0.25,
    });

    // 座舱玻璃材质
    const cockpitMat = new THREE.MeshStandardMaterial({
      color: 0x38efff,
      emissive: 0x0099cc,
      emissiveIntensity: 0.6,
      metalness: 0.9,
      roughness: 0.08,
    });

    // 1. 机身主体（指向 -Z 方向）
    const fuselageGeo = new THREE.ConeGeometry(0.55, 3.0, 6);
    fuselageGeo.rotateX(-Math.PI / 2);
    const fuselage = new THREE.Mesh(fuselageGeo, bodyMat);
    fuselage.castShadow = true;
    this.group.add(fuselage);

    // 2. 驾驶舱罩
    const cockpitGeo = new THREE.SphereGeometry(0.36, 12, 10);
    cockpitGeo.scale(0.85, 0.55, 1.8);
    const cockpit = new THREE.Mesh(cockpitGeo, cockpitMat);
    cockpit.position.set(0, 0.24, -0.15);
    this.group.add(cockpit);

    // 3. 左右主掠翼
    const wingGeo = new THREE.BoxGeometry(3.4, 0.1, 1.05);
    const wings = new THREE.Mesh(wingGeo, accentMat);
    wings.position.set(0, -0.05, 0.45);
    wings.castShadow = true;
    this.group.add(wings);

    // 4. 两侧翼尖稳定鳍
    const finGeo = new THREE.BoxGeometry(0.14, 0.62, 0.95);
    for (const side of [-1, 1]) {
      const fin = new THREE.Mesh(finGeo, bodyMat);
      fin.position.set(side * 1.65, 0.15, 0.55);
      fin.rotation.z = side * -0.22;
      fin.castShadow = true;
      this.group.add(fin);
    }

    // 5. 双尾焰喷口（MeshBasicMaterial 不受光照影响，纯自发光感）
    const flameGeo = new THREE.ConeGeometry(0.18, 0.95, 8);
    flameGeo.rotateX(Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38efff,
      transparent: true,
      opacity: 0.9,
    });

    for (const side of [-0.42, 0.42]) {
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(side, -0.05, 1.62);
      this.group.add(flame);
      this.thrusters.push(flame);
    }

    // 6. 引擎局部点光源（随战机 Group 一起移动）
    this.engineLight = new THREE.PointLight(0x38efff, 2.2, 8);
    this.engineLight.position.set(0, 0, 1.8);
    this.group.add(this.engineLight);
  }

  /**
   * 重置玩家状态（重新开局）
   */
  reset() {
    this.hp = this.maxHp;
    this.invulnerableTime = 0;
    this.group.visible = true;
    this.group.position.set(0, 0.5, 4.5);
    this.group.rotation.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.updateHitbox();
  }

  /**
   * @param {number} dt 帧间隔（秒）
   * @param {{ left:boolean, right:boolean, up:boolean, down:boolean }} input
   * @param {THREE.Vector3} aimPoint 3D 瞄准点（来自 Raycaster）
   */
  update(dt, input, aimPoint) {
    const moveX = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const moveY = (input.up ? 1 : 0) - (input.down ? 1 : 0);

    // 惯性平滑插值移动，提升飞行手感
    const targetVx = moveX * this.speed;
    const targetVy = moveY * this.speed * 0.8;
    const smooth = Math.min(1, dt * 11);

    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, targetVx, smooth);
    this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, targetVy, smooth);

    this.group.position.x = THREE.MathUtils.clamp(
      this.group.position.x + this.velocity.x * dt,
      -this.bounds.x,
      this.bounds.x
    );
    this.group.position.y = THREE.MathUtils.clamp(
      this.group.position.y + this.velocity.y * dt,
      this.bounds.yMin,
      this.bounds.yMax
    );

    // 机身姿态反馈：左右侧滚（Roll）、上下俯仰（Pitch）、轻微朝向瞄准点偏航（Yaw）
    const targetRoll = -this.velocity.x * 0.038;
    const targetPitch = this.velocity.y * 0.028;
    let targetYaw = 0;
    if (aimPoint) {
      const dx = aimPoint.x - this.group.position.x;
      targetYaw = THREE.MathUtils.clamp(-dx * 0.014, -0.25, 0.25);
    }

    this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, targetRoll, smooth);
    this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, targetPitch, smooth);
    this.group.rotation.y = THREE.MathUtils.lerp(this.group.rotation.y, targetYaw, smooth);

    // 双喷口尾焰脉冲
    const pulse = 0.85 + Math.sin(performance.now() * 0.03) * 0.22;
    for (const flame of this.thrusters) {
      flame.scale.set(1, 1, pulse);
    }

    // 受伤无敌闪烁
    if (this.invulnerableTime > 0) {
      this.invulnerableTime = Math.max(0, this.invulnerableTime - dt);
      this.group.visible = Math.floor(this.invulnerableTime * 18) % 2 === 0 || this.invulnerableTime === 0;
    } else {
      this.group.visible = true;
    }

    this.group.updateMatrixWorld();
    this.updateHitbox();
  }

  /**
   * 更新玩家碰撞盒（适当缩窄一点，给闪避留出友好容错手感）
   */
  updateHitbox() {
    const p = this.group.position;
    this.hitbox.min.set(p.x - 1.15, p.y - 0.35, p.z - 1.1);
    this.hitbox.max.set(p.x + 1.15, p.y + 0.45, p.z + 1.1);
  }

  setShowHitbox(show) {
    this.hitboxHelper.visible = show;
  }

  takeDamage(amount) {
    if (this.invulnerableTime > 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.invulnerableTime = 1.15;
    return true;
  }

  getMuzzlePositions() {
    // 返回左右翼炮口的世界坐标
    const left = new THREE.Vector3(-1.1, -0.05, -0.45).applyMatrix4(this.group.matrixWorld);
    const right = new THREE.Vector3(1.1, -0.05, -0.45).applyMatrix4(this.group.matrixWorld);
    return [left, right];
  }
}
