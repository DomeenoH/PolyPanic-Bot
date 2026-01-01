/**
 * PolyPanic Bot - 风控模块属性测试
 * 
 * Feature: poly-panic-bot
 * Property 2: 波动率计算正确性 - Validates: Requirements 2.3
 * Property 3: 数据新鲜度检查 - Validates: Requirements 2.5
 * Property 5: 风控校验正确性 - Validates: Requirements 3.2, 3.3, 3.4
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { RiskController } from '../../src/risk/risk.controller';
import type { ILogger } from '../../src/logger/logger';

// Mock Logger
const createMockLogger = (): ILogger => ({
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
});

describe('RiskController Property Tests', () => {
  let riskController: RiskController;
  const defaultConfig = {
    windowSize: 3000,
    maxBinanceVolatility: 1.0,
    maxDataLatency: 2000,
  };

  beforeEach(() => {
    riskController = new RiskController(defaultConfig, createMockLogger());
  });

  /**
   * Property 2: 波动率计算正确性
   * 
   * For any 滑动窗口内的价格序列 [p1, p2, ..., pn]，计算的波动率应等于
   * |max(prices) - min(prices)| / min(prices) * 100
   * 且结果精度应保持到小数点后 4 位
   */
  it('Property 2: Volatility calculation should be correct', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.float({ min: Math.fround(100), max: Math.fround(100000), noNaN: true }),
          { minLength: 2, maxLength: 50 }
        ),
        (prices) => {
          riskController.clear();
          const baseTime = Date.now();
          
          // 添加价格数据
          for (let i = 0; i < prices.length; i++) {
            riskController.updateBinancePrice(prices[i], baseTime + i * 10);
          }
          
          // 计算期望的波动率
          const max = Math.max(...prices);
          const min = Math.min(...prices);
          const expectedVolatility = ((max - min) / min) * 100;
          
          // 获取实际波动率
          const actualVolatility = riskController.getBinanceVolatility();
          
          expect(actualVolatility).not.toBeNull();
          if (actualVolatility !== null) {
            // 允许小数点后 2 位的误差（由于四舍五入）
            expect(actualVolatility).toBeCloseTo(expectedVolatility, 2);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property 3: 数据新鲜度检查
   * 
   * For any 数据延迟时间 D 和配置的最大延迟阈值 T，
   * 当 D > T 时 isDataFresh() 应返回 false，
   * 当 D <= T 时应返回 true
   */
  it('Property 3: Data freshness check should be correct', () => {
    fc.assert(
      fc.property(
        // 最大延迟阈值 (100ms - 10000ms)
        fc.integer({ min: 100, max: 10000 }),
        // 数据延迟 (0ms - 20000ms)
        fc.integer({ min: 0, max: 20000 }),
        (maxLatency, dataLatency) => {
          const config = {
            windowSize: 3000,
            maxBinanceVolatility: 1.0,
            maxDataLatency: maxLatency,
          };
          
          const controller = new RiskController(config, createMockLogger());
          
          // 模拟数据更新
          const now = Date.now();
          const updateTime = now - dataLatency;
          controller.updateBinancePrice(42000, updateTime);
          
          // 检查数据新鲜度
          const isFresh = controller.isDataFresh();
          
          // 验证结果
          if (dataLatency <= maxLatency) {
            expect(isFresh).toBe(true);
          } else {
            expect(isFresh).toBe(false);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property 5: 风控校验正确性
   * 
   * For any Panic_Event 信号和同时间段的 Binance 价格数据，
   * 如果 Binance 波动率 >= Y%（配置阈值），则 passed 应为 false 且 reason 为 'real_drop'
   * 如果 Binance 波动率 < Y%，则 passed 应为 true 且 reason 为 'approved'
   */
  it('Property 5: Risk check should correctly identify real drops vs liquidity kills', () => {
    fc.assert(
      fc.property(
        // Binance 波动率阈值 (0.1% - 5%)
        fc.float({ min: Math.fround(0.1), max: Math.fround(5), noNaN: true }),
        // Polymarket 跌幅 (1% - 50%)
        fc.float({ min: Math.fround(1), max: Math.fround(50), noNaN: true }),
        // Binance 价格序列（用于产生特定波动率）
        fc.float({ min: Math.fround(40000), max: Math.fround(50000), noNaN: true }),
        fc.float({ min: Math.fround(0), max: Math.fround(0.1), noNaN: true }),
        (threshold, polyDrop, basePrice, volatilityFactor) => {
          const config = {
            windowSize: 3000,
            maxBinanceVolatility: threshold,
            maxDataLatency: 5000,
          };
          
          const controller = new RiskController(config, createMockLogger());
          const now = Date.now();
          
          // 生成价格序列，波动率约为 volatilityFactor * 100%
          const minPrice = basePrice;
          const maxPrice = basePrice * (1 + volatilityFactor);
          
          controller.updateBinancePrice(minPrice, now - 100);
          controller.updateBinancePrice(maxPrice, now - 50);
          controller.updateBinancePrice((minPrice + maxPrice) / 2, now);
          
          // 执行风控校验
          const result = controller.checkPanicSignal(polyDrop, now);
          
          // 计算实际波动率
          const actualVolatility = ((maxPrice - minPrice) / minPrice) * 100;
          
          // 验证结果
          if (actualVolatility >= threshold) {
            expect(result.passed).toBe(false);
            expect(result.reason).toBe('real_drop');
          } else {
            expect(result.passed).toBe(true);
            expect(result.reason).toBe('approved');
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试数据不足时的行为
   */
  it('Should return insufficient_data when not enough data points', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(1), max: Math.fround(50), noNaN: true }),
        (polyDrop) => {
          const controller = new RiskController(defaultConfig, createMockLogger());
          const now = Date.now();
          
          // 只添加一个数据点
          controller.updateBinancePrice(42000, now);
          
          const result = controller.checkPanicSignal(polyDrop, now);
          
          expect(result.passed).toBe(false);
          expect(result.reason).toBe('insufficient_data');
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试无数据时的行为
   */
  it('Should return data_stale when no data', () => {
    const controller = new RiskController(defaultConfig, createMockLogger());
    const now = Date.now();
    
    const result = controller.checkPanicSignal(15, now);
    
    expect(result.passed).toBe(false);
    expect(result.reason).toBe('data_stale');
  });
});
