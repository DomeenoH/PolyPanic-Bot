/**
 * PolyPanic Bot - 滑动窗口数据结构
 * 
 * 用于维护时间窗口内的价格历史数据
 * 支持自动清理过期数据和快速查询最大/最小值
 * 
 * 金融逻辑：
 * - 滑动窗口用于计算短时间内的价格波动率
 * - 通过比较窗口内的最高价和最低价来判断市场波动程度
 * - 窗口大小通常设置为 3 秒，用于检测瞬间的价格异常
 */

import type { PricePoint } from '../types';

/**
 * 滑动窗口接口
 */
export interface ISlidingWindow {
  /**
   * 添加价格数据点
   */
  add(price: number, timestamp: number): void;
  
  /**
   * 清理过期数据
   */
  cleanup(currentTime: number): void;
  
  /**
   * 获取窗口内的最大价格
   */
  getMax(): number | null;
  
  /**
   * 获取窗口内的最小价格
   */
  getMin(): number | null;
  
  /**
   * 获取窗口内的第一个价格（最早）
   */
  getFirst(): PricePoint | null;
  
  /**
   * 获取窗口内的最后一个价格（最新）
   */
  getLast(): PricePoint | null;
  
  /**
   * 获取窗口内的所有数据点
   */
  getAll(): PricePoint[];
  
  /**
   * 获取窗口内的数据点数量
   */
  size(): number;
  
  /**
   * 清空窗口
   */
  clear(): void;
  
  /**
   * 计算价格变化百分比
   * 公式: (max - min) / min * 100
   */
  getVolatility(): number | null;
  
  /**
   * 计算从第一个价格到最后一个价格的变化百分比
   * 公式: (last - first) / first * 100
   */
  getPriceChange(): number | null;
}

/**
 * 滑动窗口实现
 * 
 * 使用数组存储数据点，按时间戳排序
 * 每次添加数据时自动清理过期数据
 */
export class SlidingWindow implements ISlidingWindow {
  private data: PricePoint[] = [];
  private windowSizeMs: number;

  /**
   * @param windowSizeMs 窗口大小（毫秒）
   */
  constructor(windowSizeMs: number) {
    if (windowSizeMs <= 0) {
      throw new Error('Window size must be positive');
    }
    this.windowSizeMs = windowSizeMs;
  }

  /**
   * 添加价格数据点
   * 
   * 添加后自动清理过期数据
   * 数据按时间戳升序排列
   */
  add(price: number, timestamp: number): void {
    if (typeof price !== 'number' || isNaN(price)) {
      throw new Error('Price must be a valid number');
    }
    if (typeof timestamp !== 'number' || isNaN(timestamp)) {
      throw new Error('Timestamp must be a valid number');
    }

    // 添加新数据点
    this.data.push({ price, timestamp });
    
    // 按时间戳排序（确保顺序正确）
    this.data.sort((a, b) => a.timestamp - b.timestamp);
    
    // 清理过期数据
    this.cleanup(timestamp);
  }

  /**
   * 清理过期数据
   * 
   * 移除时间戳早于 (currentTime - windowSizeMs) 的数据点
   */
  cleanup(currentTime: number): void {
    const cutoffTime = currentTime - this.windowSizeMs;
    this.data = this.data.filter(point => point.timestamp >= cutoffTime);
  }

  /**
   * 获取窗口内的最大价格
   */
  getMax(): number | null {
    if (this.data.length === 0) return null;
    return Math.max(...this.data.map(p => p.price));
  }

  /**
   * 获取窗口内的最小价格
   */
  getMin(): number | null {
    if (this.data.length === 0) return null;
    return Math.min(...this.data.map(p => p.price));
  }

  /**
   * 获取窗口内的第一个价格（最早）
   */
  getFirst(): PricePoint | null {
    if (this.data.length === 0) return null;
    return this.data[0];
  }

  /**
   * 获取窗口内的最后一个价格（最新）
   */
  getLast(): PricePoint | null {
    if (this.data.length === 0) return null;
    return this.data[this.data.length - 1];
  }

  /**
   * 获取窗口内的所有数据点
   */
  getAll(): PricePoint[] {
    return [...this.data];
  }

  /**
   * 获取窗口内的数据点数量
   */
  size(): number {
    return this.data.length;
  }

  /**
   * 清空窗口
   */
  clear(): void {
    this.data = [];
  }

  /**
   * 计算价格波动率
   * 
   * 金融逻辑：
   * - 波动率 = (最高价 - 最低价) / 最低价 * 100
   * - 用于衡量价格在窗口期内的波动幅度
   * - 返回百分比值，如 1.5 表示 1.5%
   */
  getVolatility(): number | null {
    const max = this.getMax();
    const min = this.getMin();
    
    if (max === null || min === null || min === 0) {
      return null;
    }
    
    // 计算波动率百分比，保留 4 位小数
    const volatility = ((max - min) / min) * 100;
    return Math.round(volatility * 10000) / 10000;
  }

  /**
   * 计算价格变化百分比
   * 
   * 金融逻辑：
   * - 价格变化 = (最新价 - 最早价) / 最早价 * 100
   * - 正值表示上涨，负值表示下跌
   * - 用于检测恐慌性暴跌（大幅负值）
   */
  getPriceChange(): number | null {
    const first = this.getFirst();
    const last = this.getLast();
    
    if (first === null || last === null || first.price === 0) {
      return null;
    }
    
    // 计算价格变化百分比，保留 4 位小数
    const change = ((last.price - first.price) / first.price) * 100;
    return Math.round(change * 10000) / 10000;
  }

  /**
   * 获取窗口大小配置
   */
  getWindowSize(): number {
    return this.windowSizeMs;
  }
}
