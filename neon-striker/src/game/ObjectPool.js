/**
 * ObjectPool: 通用对象池
 *
 * 【面试高频考点：性能优化 - 避免频繁创建销毁导致 GC 卡顿】
 * 在高频发射子弹、生成敌机和爆炸粒子的 3D 游戏中：
 * - 如果每发子弹都 new THREE.Mesh(...) 并 scene.add / scene.remove：
 *   1) 频繁分配 JS 对象 + WebGL 缓冲区，触发垃圾回收 (GC) 导致掉帧卡顿
 *   2) 忘记 dispose() 还会造成显存持续泄漏
 * - 使用对象池：
 *   1) 启动时或首次需要时预创建一批对象（共享 Geometry / Material）
 *   2) 发射时 acquire() 取出并设 visible = true
 *   3) 失效时 release() 隐藏 visible = false 并放回空闲数组，零 GC、零显存波动
 */
export class ObjectPool {
  /**
   * @param {() => any} factory 创建新池对象的工厂函数
   * @param {number} initialSize 预热数量
   */
  constructor(factory, initialSize = 0) {
    this.factory = factory;
    this.free = [];
    this.active = [];

    for (let i = 0; i < initialSize; i++) {
      const item = this.factory();
      if (item.mesh) item.mesh.visible = false;
      this.free.push(item);
    }
  }

  /**
   * 借出一个对象（空闲池为空时自动扩容）
   */
  acquire() {
    const item = this.free.length > 0 ? this.free.pop() : this.factory();
    item.active = true;
    if (item.mesh) item.mesh.visible = true;
    this.active.push(item);
    return item;
  }

  /**
   * 归还指定索引的活跃对象（使用 swap-and-pop O(1) 删除，避免 Array.splice O(n) 移位）
   */
  releaseAt(index) {
    const item = this.active[index];
    if (!item) return;

    item.active = false;
    if (item.mesh) item.mesh.visible = false;
    if (item.helper) item.helper.visible = false;

    const last = this.active.pop();
    if (index < this.active.length) {
      this.active[index] = last;
    }
    this.free.push(item);
  }

  /**
   * 归还全部活跃对象（用于重开游戏，零内存重建）
   */
  releaseAll() {
    while (this.active.length > 0) {
      this.releaseAt(this.active.length - 1);
    }
  }

  get activeCount() {
    return this.active.length;
  }

  get totalCount() {
    return this.active.length + this.free.length;
  }
}
