/**
 * DisposeUtils: Three.js 显存回收标准工具函数
 *
 * 【面试必考题：Three.js 如何防止内存 / 显存泄漏？】
 * 很多初学者以为调用 `scene.remove(mesh)` 就释放内存了，其实不然：
 * - `scene.remove(mesh)` 只是把节点从 JS 场景树里移除，不再参与渲染；
 * - 底层 GPU 上的顶点缓冲（Geometry）、着色器程序/状态（Material）、纹理贴图（Texture）
 *   都不会被 JS 垃圾回收自动释放！
 * - 在单页应用（如 React/Vue 切换路由卸载 3D 画布）或销毁场景时，必须：
 *   1. cancelAnimationFrame 停止渲染循环
 *   2. removeEventListener 解绑 resize/鼠标/键盘监听
 *   3. traverse 场景树，对每个节点的 geometry、material（含数组）、texture 调用 .dispose()
 *   4. 最后调用 renderer.dispose() 释放 WebGL 上下文资源
 */

function disposeMaterial(material) {
  if (!material) return;

  // 释放材质上挂载的所有 Texture 贴图（如 map / normalMap / roughnessMap / envMap 等）
  for (const key of Object.keys(material)) {
    const value = material[key];
    if (value && typeof value === 'object' && typeof value.dispose === 'function') {
      value.dispose();
    }
  }
  material.dispose();
}

export function disposeObject3D(root) {
  if (!root) return;

  // 用 Set 去重，防止共享 Geometry / Material 被重复 dispose
  const geometries = new Set();
  const materials = new Set();

  root.traverse((obj) => {
    if (obj.geometry) {
      geometries.add(obj.geometry);
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => materials.add(m));
      } else {
        materials.add(obj.material);
      }
    }
  });

  geometries.forEach((geo) => geo.dispose());
  materials.forEach((mat) => disposeMaterial(mat));
}
