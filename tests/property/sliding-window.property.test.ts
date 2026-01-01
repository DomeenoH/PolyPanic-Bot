/**
 * PolyPanic Bot - 滑动窗口属性测试
 * 
 * Feature: poly-panic-bot, Property 1: 滑动窗口数据完整性
 * Validates: Requirements 2.2
 * 
 * 测试滑动窗口中的所有数据点的时间戳都应该在有效范围内
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { SlidingWindow } from '../../src/risk/sliding-window';

describe('SlidingWindow Property Tests', () => {
  /**
   * Property 1: 滑动窗口数据完整性
   * 
   * For any 价格更新序列和配置的窗口大小 W，滑动窗口中的所有数据点的时间戳
   * 都应该在 [当前时间 - W, 当前时间] 范围内，且窗口外的旧数据应被自动清除
   */
  it('Property 1: All data points should be within the configured time window', () => {
    fc.assert(
      fc.property(
        // 窗口大小 (100ms - 10000ms)
        fc.integer({ min: 100, max: 10000 }),
        // 价格数据点序列
        fc.array(
          fc.record({
            price: fc.float({ min: Math.fround(0.01), max: Math.fround(100), noNaN: true }),
            // 时间戳偏移量 (相对于基准时间)
            timestampOffset: fc.integer({ min: 0, max: 20000 }),
          }),
          { minLength: 1, maxLength: 100 }
        ),
        (windowSizeMs, dataPoints) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 按时间顺序添加数据点
          const sortedPoints = [...dataPoints].sort((a, b) => a.timestampOffset - b.timestampOffset);
          
          for (const point of sortedPoints) {
            const timestamp = baseTime + point.timestampOffset;
            window.add(point.price, timestamp);
          }
          
          // 获取最后添加的时间戳作为当前时间
          const lastTimestamp = baseTime + sortedPoints[sortedPoints.length - 1].timestampOffset;
          const cutoffTime = lastTimestamp - windowSizeMs;
          
          // 验证所有数据点都在有效范围内
          const allPoints = window.getAll();
          for (const point of allPoints) {
            expect(point.timestamp).toBeGreaterThanOrEqual(cutoffTime);
            expect(point.timestamp).toBeLessThanOrEqual(lastTimestamp);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试过期数据自动清理
   */
  it('Expired data should be automatically removed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 5000 }),
        fc.array(
          fc.float({ min: Math.fround(0.01), max: Math.fround(100), noNaN: true }),
          { minLength: 2, maxLength: 50 }
        ),
        (windowSizeMs, prices) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 添加第一批数据（在窗口外）
          for (let i = 0; i < Math.floor(prices.length / 2); i++) {
            window.add(prices[i], baseTime + i * 10);
          }
          
          // 添加第二批数据（在窗口内，但时间跨度超过窗口大小）
          const futureTime = baseTime + windowSizeMs + 1000;
          for (let i = Math.floor(prices.length / 2); i < prices.length; i++) {
            window.add(prices[i], futureTime + (i - Math.floor(prices.length / 2)) * 10);
          }
          
          // 验证旧数据已被清理
          const allPoints = window.getAll();
          const cutoffTime = futureTime + (prices.length - Math.floor(prices.length / 2) - 1) * 10 - windowSizeMs;
          
          for (const point of allPoints) {
            expect(point.timestamp).toBeGreaterThanOrEqual(cutoffTime);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试最大/最小值计算正确性
   */
  it('Max and min values should be correct for all data in window', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 10000 }),
        fc.array(
          fc.float({ min: Math.fround(0.01), max: Math.fround(100), noNaN: true }),
          { minLength: 1, maxLength: 50 }
        ),
        (windowSizeMs, prices) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 添加所有数据点（在窗口内）
          for (let i = 0; i < prices.length; i++) {
            window.add(prices[i], baseTime + i * 10);
          }
          
          // 获取窗口内的所有数据
          const allPoints = window.getAll();
          const windowPrices = allPoints.map(p => p.price);
          
          if (windowPrices.length > 0) {
            const expectedMax = Math.max(...windowPrices);
            const expectedMin = Math.min(...windowPrices);
            
            expect(window.getMax()).toBeCloseTo(expectedMax, 5);
            expect(window.getMin()).toBeCloseTo(expectedMin, 5);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试波动率计算正确性
   */
  it('Volatility calculation should be correct', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 10000 }),
        fc.array(
          fc.float({ min: Math.fround(0.1), max: Math.fround(100), noNaN: true }),
          { minLength: 2, maxLength: 50 }
        ),
        (windowSizeMs, prices) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 添加所有数据点
          for (let i = 0; i < prices.length; i++) {
            window.add(prices[i], baseTime + i * 10);
          }
          
          const allPoints = window.getAll();
          if (allPoints.length >= 2) {
            const windowPrices = allPoints.map(p => p.price);
            const max = Math.max(...windowPrices);
            const min = Math.min(...windowPrices);
            
            if (min > 0) {
              const expectedVolatility = ((max - min) / min) * 100;
              const actualVolatility = window.getVolatility();
              
              expect(actualVolatility).not.toBeNull();
              if (actualVolatility !== null) {
                expect(actualVolatility).toBeCloseTo(expectedVolatility, 2);
              }
            }
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试价格变化计算正确性
   */
  it('Price change calculation should be correct', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 10000 }),
        fc.array(
          fc.float({ min: Math.fround(0.1), max: Math.fround(100), noNaN: true }),
          { minLength: 2, maxLength: 50 }
        ),
        (windowSizeMs, prices) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 添加所有数据点
          for (let i = 0; i < prices.length; i++) {
            window.add(prices[i], baseTime + i * 10);
          }
          
          const first = window.getFirst();
          const last = window.getLast();
          
          if (first && last && first.price > 0) {
            const expectedChange = ((last.price - first.price) / first.price) * 100;
            const actualChange = window.getPriceChange();
            
            expect(actualChange).not.toBeNull();
            if (actualChange !== null) {
              expect(actualChange).toBeCloseTo(expectedChange, 2);
            }
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试清空窗口
   */
  it('Clear should remove all data', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 10000 }),
        fc.array(
          fc.float({ min: Math.fround(0.01), max: Math.fround(100), noNaN: true }),
          { minLength: 1, maxLength: 50 }
        ),
        (windowSizeMs, prices) => {
          const window = new SlidingWindow(windowSizeMs);
          const baseTime = 1700000000000;
          
          // 添加数据
          for (let i = 0; i < prices.length; i++) {
            window.add(prices[i], baseTime + i * 10);
          }
          
          // 清空
          window.clear();
          
          // 验证
          expect(window.size()).toBe(0);
          expect(window.getAll()).toEqual([]);
          expect(window.getMax()).toBeNull();
          expect(window.getMin()).toBeNull();
          expect(window.getFirst()).toBeNull();
          expect(window.getLast()).toBeNull();
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
