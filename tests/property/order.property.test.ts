/**
 * PolyPanic Bot - 订单管理器属性测试
 * 
 * Feature: poly-panic-bot
 * Property 7: PnL 计算正确性 - Validates: Requirements 4.4
 * Property 9: 资金计算守恒 - Validates: Requirements 5.2, 5.3
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { OrderManager } from '../../src/order/order.manager';
import type { PanicEvent, HedgeSignal, RiskCheckResult } from '../../src/types';
import type { ILogger } from '../../src/logger/logger';

// Mock Logger
const createMockLogger = (): ILogger => ({
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
});

describe('OrderManager Property Tests', () => {
  const defaultConfig = {
    initialBalance: 10000,
    positionSize: 100,
  };

  /**
   * Property 7: PnL 计算正确性
   * 
   * For any 入场价 E 和对冲价 H，
   * 理论 PnL = quantity * (1.0 - E - H)
   */
  it('Property 7: PnL should be calculated correctly for hedged positions', () => {
    fc.assert(
      fc.property(
        // 入场价 (0.2 - 0.5)
        fc.float({ min: Math.fround(0.2), max: Math.fround(0.5), noNaN: true }),
        // 对冲价 (0.3 - 0.6)
        fc.float({ min: Math.fround(0.3), max: Math.fround(0.6), noNaN: true }),
        // 数量 (10 - 1000)
        fc.integer({ min: 10, max: 1000 }),
        (entryPrice, hedgePrice, quantity) => {
          const config = {
            initialBalance: 100000, // 足够大的余额
            positionSize: entryPrice * quantity + 1, // 确保能买入指定数量
          };
          
          const manager = new OrderManager(config, createMockLogger());
          
          // 创建恐慌事件
          const riskCheck: RiskCheckResult = {
            passed: true,
            binanceVolatility: 0.5,
            polymarketDrop: 20,
            reason: 'approved',
            timestamp: Date.now(),
          };
          
          const panicEvent: PanicEvent = {
            type: 'panic_detected',
            assetId: 'test-asset',
            symbol: 'TEST',
            side: 'YES',
            priceFrom: entryPrice + 0.1,
            priceTo: entryPrice,
            dropPercent: 20,
            windowMs: 3000,
            timestamp: Date.now(),
            riskCheck,
          };

          // 执行入场
          const position = manager.executePanicEntry(panicEvent);
          if (!position) {
            return true; // 余额不足时跳过
          }

          const actualQuantity = position.quantity;
          
          // 创建对冲信号
          const hedgeSignal: HedgeSignal = {
            type: 'hedge_ready',
            positionAssetId: position.assetId,
            oppositeAssetId: 'opposite-asset',
            entryPrice: position.entryPrice,
            currentPrice: entryPrice + 0.05,
            oppositeAsk: hedgePrice,
            totalCost: entryPrice + hedgePrice,
            expectedProfit: 1.0 - entryPrice - hedgePrice,
            holdTimeMs: 5000,
            timestamp: Date.now() + 5000,
          };

          // 执行对冲
          const pnlRecord = manager.executeHedge(hedgeSignal);
          if (!pnlRecord) {
            return true; // 余额不足时跳过
          }

          // 验证 PnL 计算
          const expectedPnL = actualQuantity * (1.0 - entryPrice - hedgePrice);
          expect(pnlRecord.theoreticalPnL).toBeCloseTo(expectedPnL, 4);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property 9: 资金计算守恒
   * 
   * For any 交易序列，
   * 当前余额 + 持仓价值 = 初始余额 + 已实现 PnL
   */
  it('Property 9: Funds should be conserved across all operations', () => {
    fc.assert(
      fc.property(
        // 初始余额 (1000 - 100000)
        fc.integer({ min: 1000, max: 100000 }),
        // 单笔仓位 (10 - 500)
        fc.integer({ min: 10, max: 500 }),
        // 交易次数 (1 - 10)
        fc.integer({ min: 1, max: 10 }),
        (initialBalance, positionSize, numTrades) => {
          const config = {
            initialBalance,
            positionSize,
          };
          
          const manager = new OrderManager(config, createMockLogger());
          
          // 执行多次交易
          for (let i = 0; i < numTrades; i++) {
            const entryPrice = 0.3 + Math.random() * 0.2; // 0.3 - 0.5
            const hedgePrice = 0.3 + Math.random() * 0.2; // 0.3 - 0.5
            
            const riskCheck: RiskCheckResult = {
              passed: true,
              binanceVolatility: 0.5,
              polymarketDrop: 20,
              reason: 'approved',
              timestamp: Date.now(),
            };
            
            const panicEvent: PanicEvent = {
              type: 'panic_detected',
              assetId: `asset-${i}`,
              symbol: 'TEST',
              side: 'YES',
              priceFrom: entryPrice + 0.1,
              priceTo: entryPrice,
              dropPercent: 20,
              windowMs: 3000,
              timestamp: Date.now(),
              riskCheck,
            };

            const position = manager.executePanicEntry(panicEvent);
            if (!position) continue;

            // 50% 概率执行对冲
            if (Math.random() > 0.5) {
              const hedgeSignal: HedgeSignal = {
                type: 'hedge_ready',
                positionAssetId: position.assetId,
                oppositeAssetId: `opposite-${i}`,
                entryPrice: position.entryPrice,
                currentPrice: entryPrice + 0.05,
                oppositeAsk: hedgePrice,
                totalCost: entryPrice + hedgePrice,
                expectedProfit: 1.0 - entryPrice - hedgePrice,
                holdTimeMs: 5000,
                timestamp: Date.now() + 5000,
              };
              manager.executeHedge(hedgeSignal);
            }
          }

          // 验证资金守恒
          expect(manager.verifyFundsConservation()).toBe(true);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试入场时余额扣除正确
   */
  it('Should deduct correct amount on entry', () => {
    fc.assert(
      fc.property(
        // 入场价 (0.2 - 0.8)
        fc.float({ min: Math.fround(0.2), max: Math.fround(0.8), noNaN: true }),
        (entryPrice) => {
          const initialBalance = 10000;
          const positionSize = 100;
          const config = { initialBalance, positionSize };
          
          const manager = new OrderManager(config, createMockLogger());
          const balanceBefore = manager.getAccountState().balance;
          
          const riskCheck: RiskCheckResult = {
            passed: true,
            binanceVolatility: 0.5,
            polymarketDrop: 20,
            reason: 'approved',
            timestamp: Date.now(),
          };
          
          const panicEvent: PanicEvent = {
            type: 'panic_detected',
            assetId: 'test-asset',
            symbol: 'TEST',
            side: 'YES',
            priceFrom: entryPrice + 0.1,
            priceTo: entryPrice,
            dropPercent: 20,
            windowMs: 3000,
            timestamp: Date.now(),
            riskCheck,
          };

          const position = manager.executePanicEntry(panicEvent);
          if (!position) return true;

          const balanceAfter = manager.getAccountState().balance;
          const expectedDeduction = position.entryPrice * position.quantity;
          
          expect(balanceBefore - balanceAfter).toBeCloseTo(expectedDeduction, 4);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试风控未通过时不执行入场
   */
  it('Should not execute entry when risk check fails', () => {
    const manager = new OrderManager(defaultConfig, createMockLogger());
    const balanceBefore = manager.getAccountState().balance;
    
    const riskCheck: RiskCheckResult = {
      passed: false,
      binanceVolatility: 2.0,
      polymarketDrop: 20,
      reason: 'real_drop',
      timestamp: Date.now(),
    };
    
    const panicEvent: PanicEvent = {
      type: 'panic_detected',
      assetId: 'test-asset',
      symbol: 'TEST',
      side: 'YES',
      priceFrom: 0.6,
      priceTo: 0.4,
      dropPercent: 33,
      windowMs: 3000,
      timestamp: Date.now(),
      riskCheck,
    };

    const position = manager.executePanicEntry(panicEvent);
    
    expect(position).toBeNull();
    expect(manager.getAccountState().balance).toBe(balanceBefore);
    expect(manager.getOpenPositions().length).toBe(0);
  });

  /**
   * 测试强制平仓 PnL 计算
   */
  it('Should calculate PnL correctly on force close', () => {
    fc.assert(
      fc.property(
        // 入场价 (0.3 - 0.6)
        fc.float({ min: Math.fround(0.3), max: Math.fround(0.6), noNaN: true }),
        // 退出价 (0.2 - 0.8)
        fc.float({ min: Math.fround(0.2), max: Math.fround(0.8), noNaN: true }),
        (entryPrice, exitPrice) => {
          const config = {
            initialBalance: 10000,
            positionSize: 100,
          };
          
          const manager = new OrderManager(config, createMockLogger());
          
          const riskCheck: RiskCheckResult = {
            passed: true,
            binanceVolatility: 0.5,
            polymarketDrop: 20,
            reason: 'approved',
            timestamp: Date.now(),
          };
          
          const panicEvent: PanicEvent = {
            type: 'panic_detected',
            assetId: 'test-asset',
            symbol: 'TEST',
            side: 'YES',
            priceFrom: entryPrice + 0.1,
            priceTo: entryPrice,
            dropPercent: 20,
            windowMs: 3000,
            timestamp: Date.now() - 10000,
            riskCheck,
          };

          const position = manager.executePanicEntry(panicEvent);
          if (!position) return true;

          const pnlRecord = manager.executeForceClose(position, exitPrice);
          if (!pnlRecord) return true;

          // 验证 PnL = (exitPrice - entryPrice) * quantity
          const expectedPnL = (exitPrice - position.entryPrice) * position.quantity;
          expect(pnlRecord.theoreticalPnL).toBeCloseTo(expectedPnL, 4);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * 测试账户统计正确性
   */
  it('Should track win/loss counts correctly', () => {
    const config = {
      initialBalance: 100000,
      positionSize: 100,
    };
    
    const manager = new OrderManager(config, createMockLogger());
    
    // 执行一笔盈利交易
    const winEntry: PanicEvent = {
      type: 'panic_detected',
      assetId: 'win-asset',
      symbol: 'TEST',
      side: 'YES',
      priceFrom: 0.5,
      priceTo: 0.4,
      dropPercent: 20,
      windowMs: 3000,
      timestamp: Date.now(),
      riskCheck: { passed: true, binanceVolatility: 0.5, polymarketDrop: 20, reason: 'approved', timestamp: Date.now() },
    };
    
    const winPosition = manager.executePanicEntry(winEntry);
    expect(winPosition).not.toBeNull();
    
    const winHedge: HedgeSignal = {
      type: 'hedge_ready',
      positionAssetId: 'win-asset',
      oppositeAssetId: 'win-opposite',
      entryPrice: 0.4,
      currentPrice: 0.45,
      oppositeAsk: 0.5, // 总成本 0.9，盈利 0.1
      totalCost: 0.9,
      expectedProfit: 0.1,
      holdTimeMs: 5000,
      timestamp: Date.now() + 5000,
    };
    
    manager.executeHedge(winHedge);
    
    // 执行一笔亏损交易
    const lossEntry: PanicEvent = {
      type: 'panic_detected',
      assetId: 'loss-asset',
      symbol: 'TEST',
      side: 'YES',
      priceFrom: 0.6,
      priceTo: 0.5,
      dropPercent: 17,
      windowMs: 3000,
      timestamp: Date.now(),
      riskCheck: { passed: true, binanceVolatility: 0.5, polymarketDrop: 17, reason: 'approved', timestamp: Date.now() },
    };
    
    const lossPosition = manager.executePanicEntry(lossEntry);
    expect(lossPosition).not.toBeNull();
    
    const lossHedge: HedgeSignal = {
      type: 'hedge_ready',
      positionAssetId: 'loss-asset',
      oppositeAssetId: 'loss-opposite',
      entryPrice: 0.5,
      currentPrice: 0.55,
      oppositeAsk: 0.55, // 总成本 1.05，亏损 0.05
      totalCost: 1.05,
      expectedProfit: -0.05,
      holdTimeMs: 5000,
      timestamp: Date.now() + 5000,
    };
    
    manager.executeHedge(lossHedge);
    
    const state = manager.getAccountState();
    expect(state.winCount).toBe(1);
    expect(state.lossCount).toBe(1);
    expect(state.totalTrades).toBe(2);
  });
});
