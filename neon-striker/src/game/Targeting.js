import * as THREE from 'three';

/**
 * Targeting: 基于 THREE.Raycaster 的 3D 射线瞄准与敌机锁定系统
 *
 * 【面试必考题：Raycaster 射线拾取原理】
 * 1. 先把浏览器屏幕像素坐标 (clientX, clientY) 转换为标准化设备坐标 NDC：
 *    ndc.x =  (clientX / width)  * 2 - 1    // 范围 [-1, 1]，左负右正
 *    ndc.y = -(clientY / height) * 2 + 1    // 范围 [-1, 1]，注意 Y 轴翻转！
 * 2. raycaster.setFromCamera(ndc, camera)：从相机出发，穿过近裁剪面上的 NDC 点生成一条 3D 射线。
 * 3. 本模块展示了 Raycaster 的两种高频用法：
 *    - intersectObjects(enemyMeshes)：检测射线是否命中敌机，实现「悬浮锁定 + 追踪瞄准」
 *    - ray.intersectPlane(aimPlane, targetPoint)：未命中敌机时，与前方虚拟平面求交得到 3D 瞄准点
 */
export class Targeting {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2(0, 0);
    this.hasPointerMoved = false;

    // 前方虚拟瞄准平面：z = -38（法线指向 +Z）
    this.aimPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 38);
    this.aimPoint = new THREE.Vector3(0, 0.8, -38);
    this.lockedEnemy = null;
    this.lockRingSpin = 0;

    // 3D 锁定光环（锁定敌机时套在敌机周围并旋转）
    const ringGeo = new THREE.RingGeometry(1.15, 1.38, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff2e93,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.lockRing = new THREE.Mesh(ringGeo, ringMat);
    this.lockRing.visible = false;
    this.scene.add(this.lockRing);
  }

  /**
   * 屏幕坐标 -> NDC [-1, 1]
   */
  updatePointer(clientX, clientY, viewportWidth, viewportHeight) {
    this.hasPointerMoved = true;
    this.pointerNDC.x = (clientX / viewportWidth) * 2 - 1;
    this.pointerNDC.y = -(clientY / viewportHeight) * 2 + 1;
  }

  /**
   * 每帧执行一次射线检测，更新 3D 瞄准点与锁定目标
   * @param {number} dt
   * @param {Array} activeEnemies 活跃敌机列表
   * @param {THREE.Vector3} playerPos
   */
  update(dt, activeEnemies, playerPos) {
    if (!this.hasPointerMoved) {
      // 纯键盘游玩时默认瞄准正前方
      this.aimPoint.set(playerPos.x, playerPos.y, -42);
      this.lockedEnemy = null;
      this.lockRing.visible = false;
      return;
    }

    // 1. 生成从相机出发的 3D 射线
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 2. 收集活跃敌机 Mesh 进行相交检测（只检测视野前方的活跃敌机，缩小检测范围）
    const candidateMeshes = [];
    for (let i = 0; i < activeEnemies.length; i++) {
      const enemy = activeEnemies[i];
      if (enemy.active && enemy.mesh.position.z < playerPos.z - 2) {
        candidateMeshes.push(enemy.mesh);
      }
    }

    const hits = candidateMeshes.length > 0
      ? this.raycaster.intersectObjects(candidateMeshes, false)
      : [];

    if (hits.length > 0) {
      // 命中最近敌机 -> 锁定目标！
      const enemyRef = hits[0].object.userData.enemyRef;
      this.lockedEnemy = enemyRef;
      this.aimPoint.copy(enemyRef.mesh.position);

      this.lockRing.visible = true;
      this.lockRing.position.copy(enemyRef.mesh.position);
      this.lockRing.lookAt(this.camera.position);
      this.lockRingSpin += dt * 4.5;
      this.lockRing.rotateZ(this.lockRingSpin);
      const scale = enemyRef.radius * 1.15;
      this.lockRing.scale.set(scale, scale, 1);
    } else {
      // 未直接指到敌机 -> 与前方虚拟平面求交得到 3D 瞄准点
      this.lockedEnemy = null;
      this.lockRing.visible = false;
      this.raycaster.ray.intersectPlane(this.aimPlane, this.aimPoint);
      // 限制瞄准范围，防止极端角度打飞
      this.aimPoint.x = THREE.MathUtils.clamp(this.aimPoint.x, -16, 16);
      this.aimPoint.y = THREE.MathUtils.clamp(this.aimPoint.y, -2.5, 9.5);
    }
  }
}
