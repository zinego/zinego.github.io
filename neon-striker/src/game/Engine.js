import * as THREE from 'three';

/**
 * Engine: 封装 Three.js 最核心的三要素 (Scene / Camera / WebGLRenderer)
 *
 * 【面试高频考点】
 * 1. Scene / PerspectiveCamera / WebGLRenderer 的职责划分
 * 2. devicePixelRatio 限制为 Math.min(dpr, 2)，防止 3x 屏像素量暴增导致帧率骤降
 * 3. resize 时必须同步更新 camera.aspect 并调用 camera.updateProjectionMatrix()
 * 4. 使用 deltaTime（并做上限 clamp）实现帧率无关动画，防止切换标签页后 dt 过大导致物体瞬移
 */
export class Engine {
  constructor(container) {
    this.container = container;
    this.width = container.clientWidth || window.innerWidth;
    this.height = container.clientHeight || window.innerHeight;

    // 1. 场景 Scene + 指数雾（营造纵深感，同时柔和隐藏远处裁剪边界）
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050712);
    this.scene.fog = new THREE.FogExp2(0x050712, 0.0135);

    // 2. 透视相机 PerspectiveCamera(fov, aspect, near, far)
    this.camera = new THREE.PerspectiveCamera(58, this.width / this.height, 0.1, 220);
    this.baseCameraPos = new THREE.Vector3(0, 4.4, 13.8);
    this.cameraLookTarget = new THREE.Vector3(0, 1.0, -24);
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.cameraLookTarget);

    // 相机震动状态（用于爆炸/受击反馈）
    this.shakeIntensity = 0;

    // 3. WebGL 渲染器
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(this.width, this.height);
    // 面试必考点：限制最大 DPR 为 2，兼顾清晰度与 GPU 填充率
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.container.appendChild(this.renderer.domElement);

    // 绑定窗口缩放事件
    this._onResize = this._handleResize.bind(this);
    window.addEventListener('resize', this._onResize);
  }

  _handleResize() {
    this.width = this.container.clientWidth || window.innerWidth;
    this.height = this.container.clientHeight || window.innerHeight;

    // 面试必考点：修改 camera.aspect 后必须调用 updateProjectionMatrix() 才会生效
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  }

  /**
   * 触发相机震动
   */
  addShake(amount) {
    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + amount);
  }

  /**
   * 相机轻微跟随玩家位置 + 震动衰减
   */
  updateCamera(dt, playerPos) {
    const targetX = this.baseCameraPos.x + playerPos.x * 0.28;
    const targetY = this.baseCameraPos.y + playerPos.y * 0.18;

    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetX, Math.min(1, dt * 6));
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetY, Math.min(1, dt * 6));
    this.camera.position.z = this.baseCameraPos.z;

    if (this.shakeIntensity > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity * 0.9;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity * 0.7;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 3.2);
    }

    this.camera.lookAt(
      playerPos.x * 0.15,
      this.cameraLookTarget.y + playerPos.y * 0.1,
      this.cameraLookTarget.z
    );
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 读取 Three.js 内置渲染统计信息（面试展示性能优化效果的利器）
   */
  getRenderStats() {
    const { render, memory } = this.renderer.info;
    return {
      calls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
    };
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
