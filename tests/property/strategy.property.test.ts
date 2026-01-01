/**
 * PolyPanic Bot - 策略引擎属性测试
 * 
 * Feature: poly-panic-bot
 * Property 4: 恐慌信号检测正确性 - Validates: Requirements 3.1
 * Property 6: 对冲条件判断正确性 - Validates: Requirements 4.2
 * Property 8: 超时平仓触发正确性 - Validates: Requirements 4.5
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fc from 'fast-check';
import { StrategyEngine } from '../../src/strategy/strategy.engine';
import { RiskController } from '../../src/risk/risk.controller';
import type { MarketTick, PanicEvent, HedgeSignal, Position } from '../../src/types';
import type { ILogger } from '../../src/logger/logger';

// Mock Logger
const createMockLogger = (): ILogger => ({
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
});

describe('StrategyEngine Property Tests', () => {
  const defaultStrategyConfig = {
    panicWindowMs: 3000,
    panicThreshold: 15,
    minDropAmount: 0.05,
    hedgeThreshold: 0.98,
    maxHoldTime: 300000,
    cooldownMs: 5000,
  };

  const defaultRiskConfig = {
    windowSize: 3000,
    maxBinanceVolatility: 1.0,
    maxDataLatency: 5000,
  };

  let strategyEngine: StrategyEngine;
  let riskController: RiskController;

  beforeEach(() => {
    riskController = new RiskController(defaultRiskConfig, createMockLogger());
    strategyEngine = new StrategyEngine(
      defaultStrategyConfig,
      riskController,
      createMockLogger()
    );
    
    // 预填充 Binance 数据使风控通过
    const now = Date.now();
    riskController.updateBinancePrice(42000, now - 100);
    riskController.updateBinancePrice(42000, now);
  });

  afterEach(() => {
    strategyEngine.stop();
  });

  /**
   * Property 4: 恐慌信号检测正确性
   * 
   * For any 价格序列，如果在配置的时间窗口 T 内价格从 P1 下跌到 P2，
   * 且跌幅 (P1 - P2) / P1 * 100 >= X%（配置阈值），则应生成 Panic_Event 信号
   */
  it('Property 4: Panic signal should be detected when price drops exceed threshold', () => {
    fc.assert(
      fc.property(
        // 初始价格 (0.3 - 0.9)
        fc.float({ min: Math.fround(0.3), max: Math.fround(0.9), noNaN: true }),
        // 跌幅百分比 (5% - 50%)
        fc.float({ min: Math.fround(5), max: Math.fround(50), noNaN: true }),
        // 阈值 (10% - 30%)
        fc.float({ min: Math.fround(10), max: Math.fround(30), noNaN: true }),
        (initialPrice, dropPercent, threshold) => {
          const config = {
            ...defaultStrategyConfig,
            panicThreshold: threshold,
            cooldownMs: 0, // 禁用冷却
          };
          
          const engine = new StrategyEngine(config, riskController, createMockLogger());
          const panicEvents: PanicEvent[] = [];
          
          engine.on('panic', (event) => {
            panicEvents.push(event);
          });

          const baseTime = Date.now();
          const assetId = 'test-asset-' + Math.random();
          
          // 发送初始价格
          engine.processPolyTick({
            source: 'polymarket',
            symbol: 'TEST',
            assetId,
            bestBid: initialPrice,
            bestAsk: initialPrice + 0.02,
            timestamp: baseTime,
          });

          // 计算下跌后的价格
          const finalPrice = initialPrice * (1 - dropPercent / 100);
          
          // 发送下跌后的价格
          engine.processPolyTick({
            source: 'polymarket',
            symbol: 'TEST',
            assetId,
            bestBid: finalPrice,
            bestAsk: finalPrice + 0.02,
            timestamp: baseTime + 100,
          });

          engine.stop();

          // 验证结果
          const absoluteDrop = initialPrice - finalPrice;
          const shouldTrigger = dropPercent >= threshold && absoluteDrop >= config.minDropAmount;
          
          if (shouldTrigger) {
            expect(panicEvents.length).toBeGreaterThanOrEqual(1);
            if (panicEvents.length > 0) {
              expect(panicEvents[0].dropPercent).toBeCloseTo(dropPercent, 0);
            }
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property 6: 对冲条件判断正确性
   * 
   * For any 持仓（入场价 E）和当前市场状态（反方向 Ask 价 A），
   * 当 E + A < 阈值 T（默认 0.98）时应触发对冲信号
   */
  it('Property 6: Hedge signal should be triggered when total cost is below threshold', () => {
    fc.assert(
      fc.property(
        // 入场价 (0.3 - 0.6)
        fc.float({ min: Math.fround(0.3), max: Math.fround(0.6), noNaN: true }),
        // 反方向 Ask 价 (0.3 - 0.6)
        fc.float({ min: Math.fround(0.3), max: Math.fround(0.6), noNaN: true }),
        // 对冲阈值 (0.9 - 1.0)
        fc.float({ min: Math.fround(0.9), max: Math.fround(1.0), noNaN: true }),
        (entryPrice, oppositeAsk, hedgeThreshold) => {
          const config = {
            ...defaultStrategyConfig,
            hedgeThreshold,
          };
          
          const engine = new StrategyEngine(config, riskController, createMockLogger());
          const hedgeSignals: HedgeSignal[] = [];
          
          engine.on('hedge', (signal) => {
            hedgeSignals.push(signal);
          });

          const baseTime = Date.now();
          const positionAssetId = 'position-asset';
          const oppositeAssetId = 'opposite-asset';
          
          // 设置资产对
          engine.setAssetPair(positionAssetId, oppositeAssetId);
          
          // 注册持仓
          const position: Position = {
            id: 'test-position',
            assetId: positionAssetId,
            symbol: 'TEST-YES',
            side: 'YES',
            entryPrice,
            quantity: 100,
            entryTime: baseTime - 10000,
            status: 'open',
          };
          engine.registerPosition(position);

          // 发送持仓方向的价格更新
          engine.processPolyTick({
            source: 'polymarket',
            symbol: 'TEST-YES',
            assetId: positionAssetId,
            bestBid: entryPrice + 0.05,
            bestAsk: entryPrice + 0.07,
            timestamp: baseTime,
          });

          // 发送反方向的价格更新
          engine.processPolyTick({
            source: 'polymarket',
            symbol: 'TEST-NO',
            assetId: oppositeAssetId,
            bestBid: oppositeAsk - 0.02,
            bestAsk: oppositeAsk,
            timestamp: baseTime + 10,
          });

          engine.stop();

          // 验证结果
          const totalCost = entryPrice + oppositeAsk;
          const shouldTrigger = totalCost < hedgeThreshold;
          
          if (shouldTrigger) {
            expect(hedgeSignals.length).toBeGreaterThanOrEqual(1);
            if (hedgeSignals.length > 0) {
              expect(hedgeSignals[0].totalCost).toBeCloseTo(totalCost, 2);
              expect(hedgeSignals[0].expectedProfit).toBeCloseTo(1.0 - totalCost, 2);
            }
          } else {
            expect(hedgeSignals.length).toBe(0);
          }
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property 8: 超时平仓触发正确性
   * 
   * For any 持仓和配置的最大持仓时间 M，
   * 当持仓时间 >= M 时应触发强制平仓信号
   */
  it('Property 8: Timeout signal should be triggered when hold time exceeds max', async () => {
    // 测试超时情况
    const maxHoldTime = 500; // 500ms
    const config = {
      ...defaultStrategyConfig,
      maxHoldTime,
    };
    
    const engine = new StrategyEngine(config, riskController, createMockLogger());
    const timeoutPositions: Position[] = [];
    
    engine.on('timeout', (position) => {
      timeoutPositions.push(position);
    });

    const now = Date.now();
    
    // 注册一个已经超时的持仓
    const expiredPosition: Position = {
      id: 'expired-position',
      assetId: 'test-asset-1',
      symbol: 'TEST',
      side: 'YES',
      entryPrice: 0.5,
      quantity: 100,
      entryTime: now - 1000, // 1秒前，超过 500ms
      status: 'open',
    };
    engine.registerPosition(expiredPosition);
    
    // 注册一个未超时的持仓
    const freshPosition: Position = {
      id: 'fresh-position',
      assetId: 'test-asset-2',
      symbol: 'TEST',
      side: 'YES',
      entryPrice: 0.5,
      quantity: 100,
      entryTime: now, // 刚创建
      status: 'open',
    };
    engine.registerPosition(freshPosition);

    // 等待超时检查执行
    await new Promise(resolve => setTimeout(resolve, 1200));
    
    engine.stop();

    // 验证：超时的持仓应该触发信号
    const expiredTriggered = timeoutPositions.some(p => p.id === 'expired-position');
    expect(expiredTriggered).toBe(true);
  });

  /**
   * 测试未超时的持仓不应触发信号
   */
  it('Should not trigger timeout for fresh positions', async () => {
    const maxHoldTime = 5000; // 5秒
    const config = {
      ...defaultStrategyConfig,
      maxHoldTime,
    };
    
    const engine = new StrategyEngine(config, riskController, createMockLogger());
    const timeoutPositions: Position[] = [];
    
    engine.on('timeout', (position) => {
      timeoutPositions.push(position);
    });

    const now = Date.now();
    
    // 注册一个刚创建的持仓
    const freshPosition: Position = {
      id: 'fresh-position',
      assetId: 'test-asset',
      symbol: 'TEST',
      side: 'YES',
      entryPrice: 0.5,
      quantity: 100,
      entryTime: now,
      status: 'open',
    };
    engine.registerPosition(freshPosition);

    // 等待一小段时间
    await new Promise(resolve => setTimeout(resolve, 1200));
    
    engine.stop();

    // 验证：未超时的持仓不应触发信号
    expect(timeoutPositions.length).toBe(0);
  });

  /**
   * 测试冷却期机制
   */
  it('Should not trigger panic signal during cooldown period', () => {
    const config = {
      ...defaultStrategyConfig,
      panicThreshold: 10,
      cooldownMs: 5000,
    };
    
    const engine = new StrategyEngine(config, riskController, createMockLogger());
    const panicEvents: PanicEvent[] = [];
    
    engine.on('panic', (event) => {
      panicEvents.push(event);
    });

    const baseTime = Date.now();
    const assetId = 'test-asset';
    
    // 第一次恐慌信号
    engine.processPolyTick({
      source: 'polymarket',
      symbol: 'TEST',
      assetId,
      bestBid: 0.8,
      bestAsk: 0.82,
      timestamp: baseTime,
    });
    
    engine.processPolyTick({
      source: 'polymarket',
      symbol: 'TEST',
      assetId,
      bestBid: 0.6, // 25% 下跌
      bestAsk: 0.62,
      timestamp: baseTime + 100,
    });

    const firstCount = panicEvents.length;

    // 在冷却期内再次触发
    engine.processPolyTick({
      source: 'polymarket',
      symbol: 'TEST',
      assetId,
      bestBid: 0.8,
      bestAsk: 0.82,
      timestamp: baseTime + 1000,
    });
    
    engine.processPolyTick({
      source: 'polymarket',
      symbol: 'TEST',
      assetId,
      bestBid: 0.6,
      bestAsk: 0.62,
      timestamp: baseTime + 1100,
    });

    engine.stop();

    // 冷却期内不应该有新的信号
    expect(panicEvents.length).toBe(firstCount);
  });
});
