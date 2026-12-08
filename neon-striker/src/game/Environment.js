import * as THREE from 'three';

/**
 * Environment: 负责光照、自定义 GLSL Shader 赛博网格地面、以及 InstancedMesh 星空与走廊柱子
 *
 * 【面试高频考点】
 * 1. 光照组合：HemisphereLight（环境漫反射）+ DirectionalLight（主光源/阴影）+ 轮廓光
 * 2. InstancedMesh（实例化渲染）：
 *    - 800 颗高速飞驰的星空粒子 -> 仅消耗 1 次 Draw Call！
 *    - 44 根赛博走廊霓虹柱 -> 仅消耗 1 次 Draw Call！
 *    - 如果用 844 个普通 Mesh，每帧会多出 844 次 Draw Call，CPU 瓶颈非常明显。
 * 3. ShaderMaterial（自定义着色器）：
 *    - 用极简 GLSL 片段着色器程序化生成无限滚动的霓虹透视网格，无需加载大尺寸贴图。
 */
export class Environment {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    // 复用临时 Object3D 计算矩阵，避免在每帧循环里 new 对象触发 GC
    this._dummy = new THREE.Object3D();

    this._setupLights();
    this._setupShaderGridFloor();
    this._setupInstancedStarfield();
    this._setupInstancedCorridorPillars();
  }

  _setupLights() {
    // 1. 半球光：天空青蓝、地面深紫，比纯 AmbientLight 更有立体层次
    const hemiLight = new THREE.HemisphereLight(0x7dd8ff, 0x1a0b2e, 0.85);
    this.group.add(hemiLight);

    // 2. 主平行光（开启阴影）
    const dirLight = new THREE.DirectionalLight(0xc2e9ff, 1.5);
    dirLight.position.set(12, 22, 14);
    dirLight.castShadow = true;
    // 面试点：收紧阴影相机的视锥范围，可在同样 shadowMap 分辨率下获得更清晰的阴影
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 65;
    dirLight.shadow.camera.left = -18;
    dirLight.shadow.camera.right = 18;
    dirLight.shadow.camera.top = 18;
    dirLight.shadow.camera.bottom = -18;
    this.group.add(dirLight);

    // 3. 赛博粉紫逆光（Rim Light），勾勒 PBR 金属战机的边缘高光
    const rimLight = new THREE.DirectionalLight(0xff2e93, 0.85);
    rimLight.position.set(-14, 6, -24);
    this.group.add(rimLight);
  }

  /**
   * 自定义 GLSL ShaderMaterial：程序化绘制无限滚动的赛博网格地面
   */
  _setupShaderGridFloor() {
    this.gridUniforms = {
      uTime: { value: 0 },
      uGridColorA: { value: new THREE.Color(0x00e5ff) },
      uGridColorB: { value: new THREE.Color(0xff2e93) },
    };

    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `;

    const fragmentShader = /* glsl */ `
      uniform float uTime;
      uniform vec3 uGridColorA;
      uniform vec3 uGridColorB;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        // 基于世界坐标生成无限网格（z 轴随 uTime 向前滚动）
        vec2 coord = vec2(vWorldPos.x * 0.45, (vWorldPos.z - uTime * 26.0) * 0.25);
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.0001));
        float line = min(grid.x, grid.y);
        float gridMask = 1.0 - min(line, 1.0);

        // 中心航道高亮青色，两侧渐变品红色
        float sideFactor = smoothstep(3.0, 18.0, abs(vWorldPos.x));
        vec3 lineColor = mix(uGridColorA, uGridColorB, sideFactor);

        // 按距离做柔和衰减，自然融入远处雾效
        float distFade = 1.0 - smoothstep(15.0, 125.0, abs(vWorldPos.z));
        float edgeFade = 1.0 - smoothstep(14.0, 48.0, abs(vWorldPos.x));
        float alpha = gridMask * distFade * edgeFade * 0.72;

        // 地面微弱底色
        vec3 baseColor = vec3(0.02, 0.03, 0.08);
        vec3 finalColor = mix(baseColor, lineColor * 1.35, alpha);

        gl_FragColor = vec4(finalColor, max(alpha, 0.28 * distFade));
      }
    `;

    const floorGeo = new THREE.PlaneGeometry(110, 190);
    const floorMat = new THREE.ShaderMaterial({
      uniforms: this.gridUniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
    });

    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.set(0, -3.2, -72);
    this.group.add(this.floorMesh);
  }

  /**
   * InstancedMesh #1：800 颗跃迁星光，仅 1 次 Draw Call
   */
  _setupInstancedStarfield() {
    this.starCount = 800;
    const starGeo = new THREE.BoxGeometry(0.11, 0.11, 1.5);
    const starMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });

    this.starInstanced = new THREE.InstancedMesh(starGeo, starMat, this.starCount);
    // 每颗星星的数据保存在纯 JS 数组里，更新矩阵后再统一提交 GPU
    this.starData = [];

    const colorPalette = [
      new THREE.Color(0x9beeff),
      new THREE.Color(0xffffff),
      new THREE.Color(0xff77c8),
      new THREE.Color(0x70a1ff),
    ];

    for (let i = 0; i < this.starCount; i++) {
      // 避开正中心航道，分布在周围太空
      const angle = Math.random() * Math.PI * 2;
      const radius = 14 + Math.random() * 52;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius * 0.65 + 6;
      const z = -Math.random() * 170 + 18;
      const speedMul = 0.7 + Math.random() * 1.2;
      const scale = 0.6 + Math.random() * 1.3;

      this.starData.push({ x, y, z, speedMul, scale });

      this._dummy.position.set(x, y, z);
      this._dummy.scale.set(scale, scale, scale * 1.4);
      this._dummy.updateMatrix();
      this.starInstanced.setMatrixAt(i, this._dummy.matrix);
      this.starInstanced.setColorAt(i, colorPalette[i % colorPalette.length]);
    }

    this.starInstanced.instanceMatrix.needsUpdate = true;
    if (this.starInstanced.instanceColor) {
      this.starInstanced.instanceColor.needsUpdate = true;
    }
    this.group.add(this.starInstanced);
  }

  /**
   * InstancedMesh #2：44 根两侧赛博霓虹柱，仅 1 次 Draw Call
   */
  _setupInstancedCorridorPillars() {
    this.pillarPairs = 22;
    this.pillarCount = this.pillarPairs * 2;
    this.pillarSpacing = 8.5;
    this.pillarSpan = this.pillarPairs * this.pillarSpacing;

    const pillarGeo = new THREE.BoxGeometry(0.65, 11.5, 0.65);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0b2a4a,
      emissiveIntensity: 0.9,
      metalness: 0.75,
      roughness: 0.25,
    });

    this.pillarInstanced = new THREE.InstancedMesh(pillarGeo, pillarMat, this.pillarCount);
    this.pillarData = [];

    const cyanColor = new THREE.Color(0x2ce8ff);
    const magentaColor = new THREE.Color(0xff2e93);

    let idx = 0;
    for (let i = 0; i < this.pillarPairs; i++) {
      const z = -i * this.pillarSpacing + 14;
      for (const side of [-1, 1]) {
        const x = side * 14.5;
        const y = 2.4;
        this.pillarData.push({ x, y, z });

        this._dummy.position.set(x, y, z);
        this._dummy.scale.set(1, 1, 1);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.updateMatrix();

        this.pillarInstanced.setMatrixAt(idx, this._dummy.matrix);
        this.pillarInstanced.setColorAt(idx, i % 3 === 0 ? magentaColor : cyanColor);
        idx++;
      }
    }

    this.pillarInstanced.instanceMatrix.needsUpdate = true;
    if (this.pillarInstanced.instanceColor) {
      this.pillarInstanced.instanceColor.needsUpdate = true;
    }
    this.group.add(this.pillarInstanced);
  }

  update(dt, speedMultiplier = 1) {
    // 1. 更新 Shader 时间 uniform
    this.gridUniforms.uTime.value += dt * speedMultiplier;

    // 2. 更新 InstancedMesh 星空矩阵
    const baseStarSpeed = 48 * speedMultiplier;
    for (let i = 0; i < this.starCount; i++) {
      const s = this.starData[i];
      s.z += baseStarSpeed * s.speedMul * dt;
      if (s.z > 20) {
        s.z -= 185;
      }
      this._dummy.position.set(s.x, s.y, s.z);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(s.scale, s.scale, s.scale * (1.2 + speedMultiplier * 0.4));
      this._dummy.updateMatrix();
      this.starInstanced.setMatrixAt(i, this._dummy.matrix);
    }
    // 面试点：修改完所有实例矩阵后必须将 needsUpdate 置为 true，才会上传新缓冲区到 GPU
    this.starInstanced.instanceMatrix.needsUpdate = true;

    // 3. 更新 InstancedMesh 两侧霓虹柱
    const pillarSpeed = 26 * speedMultiplier;
    for (let i = 0; i < this.pillarCount; i++) {
      const p = this.pillarData[i];
      p.z += pillarSpeed * dt;
      if (p.z > 20) {
        p.z -= this.pillarSpan;
      }
      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(1, 1, 1);
      this._dummy.updateMatrix();
      this.pillarInstanced.setMatrixAt(i, this._dummy.matrix);
    }
    this.pillarInstanced.instanceMatrix.needsUpdate = true;
  }
}
