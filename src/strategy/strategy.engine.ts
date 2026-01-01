/**
 * PolyPanic Bot - 策略引擎
 * 
 * 核心策略逻辑实现：
 * - Leg 1 (Entry): 检测恐慌性暴跌，通过风控校验后入场
 * - Leg 2 (Exit): 监控价格回归，触发对冲锁利
 * 
 * 金融逻辑：
 * - 预测市场中 Yes + No 理论上等于 1.0
 * - 当某一方出现恐慌性暴跌时，如果不是真实市场事件，价格会快速回归
 * - 通过买入暴跌方，然后在价格回归后买入反方向，形成无风险套利
 */

import { EventEmitter } from 'events';
import type { MarketTick, PanicEvent, HedgeSignal, Position, RiskCheckResult } from '../types';
import type { StrategyConfig } from '../config/schema';
import type { ILogger } from '../logger/logger';
import type { IRiskController } from '../risk/risk.controller';
import { SlidingWindow } from '../risk/sliding-window';

/**
 * 市场价格状态
 */
interface MarketState {
  assetId: string;
  symbol: string;
  side: 'YES' | 'NO';
  priceWindow: SlidingWindow;
  lastBid: number;
  lastAsk: number;
  lastTimestamp: number;
  oppositeAssetId?: string;
}

/**
 * 策略引擎接口
 */
export interface IStrategyEngine {
  processPolyTick(tick: MarketTick): void;
  processBinanceTick(tick: MarketTick): void;
  registerPosition(position: Position): void;
  removePosition(positionId: string): void;
  getActivePositions(): Position[];
  on(event: 'panic', handler: (event: PanicEvent) => void): void;
  on(event: 'hedge', handler: (signal: HedgeSignal) => void): void;
  on(event: 'timeout', handler: (position: Position) => void): void;
}

/**
 * 策略引擎实现
 */
export class StrategyEngine extends EventEmitter implements IStrategyEngine {
  private config: StrategyConfig;
  private logger: ILogger;
  private riskController: IRiskController;
  
  // 市场状态缓存
  private marketStates: Map<string, MarketState> = new Map();
  
  // 活跃持仓
  private positions: Map<string, Position> = new Map();
  
  // 资产对映射 (Yes <-> No)
  private assetPairs: Map<string, string> = new Map();
  
  // 冷却时间控制
  private lastSignalTime: Map<string, number> = new Map();
  
  // 持仓超时检查定时器
  private timeoutCheckTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    config: StrategyConfig,
    riskController: IRiskController,
    logger: ILogger
  ) {
    super();
    this.config = config;
    this.riskController = riskController;
    this.logger = logger;
    
    // 启动持仓超时检查
    this.startTimeoutCheck();
  }

  /**
   * 处理 Polymarket tick 数据
   * 
   * 核心逻辑：
   * 1. 更新市场状态
   * 2. 检测恐慌信号 (Leg 1)
   * 3. 检测对冲机会 (Leg 2)
   */
  processPolyTick(tick: MarketTick): void {
    if (!tick.assetId) {
      return;
    }

    // 更新市场状态
    this.updateMarketState(tick);
    
    // 检测恐慌信号
    this.detectPanicSignal(tick);
    
    // 检测对冲机会
    this.detectHedgeOpportunity(tick);
  }

  /**
   * 处理 Binance tick 数据
   * 
   * 将价格更新传递给风控模块
   */
  processBinanceTick(tick: MarketTick): void {
    if (tick.lastPrice) {
      this.riskController.updateBinancePrice(tick.lastPrice, tick.timestamp);
    } else {
      // 使用 bid/ask 中间价
      const midPrice = (tick.bestBid + tick.bestAsk) / 2;
      this.riskController.updateBinancePrice(midPrice, tick.timestamp);
    }
  }

  /**
   * 更新市场状态
   */
  private updateMarketState(tick: MarketTick): void {
    const assetId = tick.assetId!;
    
    let state = this.marketStates.get(assetId);
    if (!state) {
      state = {
        assetId,
        symbol: tick.symbol,
        side: this.inferSide(tick.symbol),
        priceWindow: new SlidingWindow(this.config.panicWindowMs),
        lastBid: tick.bestBid,
        lastAsk: tick.bestAsk,
        lastTimestamp: tick.timestamp,
      };
      this.marketStates.set(assetId, state);
    }

    // 更新价格窗口（使用 bid 价格作为参考）
    state.priceWindow.add(tick.bestBid, tick.timestamp);
    state.lastBid = tick.bestBid;
    state.lastAsk = tick.bestAsk;
    state.lastTimestamp = tick.timestamp;
  }

  /**
   * 检测恐慌信号 (Leg 1)
   * 
   * 触发条件：
   * 1. 价格在 T 秒内下跌超过 X%
   * 2. 跌幅绝对值超过最小阈值
   * 3. 不在冷却期内
   * 4. 通过风控校验
   */
  private detectPanicSignal(tick: MarketTick): void {
    const assetId = tick.assetId!;
    const state = this.marketStates.get(assetId);
    if (!state) return;

    // 检查冷却期
    const lastSignal = this.lastSignalTime.get(assetId) || 0;
    if (tick.timestamp - lastSignal < this.config.cooldownMs) {
      return;
    }

    // 计算价格变化
    const priceChange = state.priceWindow.getPriceChange();
    if (priceChange === null) {
      return;
    }

    // 检查是否满足恐慌条件（价格下跌）
    // priceChange 为负数表示下跌
    const dropPercent = -priceChange;
    if (dropPercent < this.config.panicThreshold) {
      return;
    }

    // 检查绝对跌幅
    const first = state.priceWindow.getFirst();
    const last = state.priceWindow.getLast();
    if (!first || !last) return;
    
    const absoluteDrop = first.price - last.price;
    if (absoluteDrop < this.config.minDropAmount) {
      return;
    }

    // 执行风控校验
    const riskCheck = this.riskController.checkPanicSignal(dropPercent, tick.timestamp);

    // 生成恐慌事件
    const panicEvent: PanicEvent = {
      type: 'panic_detected',
      assetId,
      symbol: state.symbol,
      side: state.side,
      priceFrom: first.price,
      priceTo: last.price,
      dropPercent,
      windowMs: this.config.panicWindowMs,
      timestamp: tick.timestamp,
      riskCheck,
    };

    // 更新冷却时间
    this.lastSignalTime.set(assetId, tick.timestamp);

    // 发射事件
    this.logger.info('检测到恐慌信号', {
      assetId,
      dropPercent: dropPercent.toFixed(2) + '%',
      riskPassed: riskCheck.passed,
      reason: riskCheck.reason,
    });

    this.emit('panic', panicEvent);
  }

  /**
   * 检测对冲机会 (Leg 2)
   * 
   * 触发条件：
   * 持仓均价 + 反方向当前 Ask < 目标阈值
   */
  private detectHedgeOpportunity(tick: MarketTick): void {
    const assetId = tick.assetId!;
    
    // 查找该资产的持仓
    for (const position of this.positions.values()) {
      if (position.status !== 'open') continue;
      
      // 检查是否是持仓资产或反方向资产
      const oppositeAssetId = this.assetPairs.get(position.assetId);
      
      if (assetId === position.assetId) {
        // 更新持仓方向的当前价格，检查是否可以对冲
        if (oppositeAssetId) {
          const oppositeState = this.marketStates.get(oppositeAssetId);
          if (oppositeState) {
            this.checkHedgeCondition(position, tick.bestBid, oppositeState.lastAsk, tick.timestamp);
          }
        }
      } else if (assetId === oppositeAssetId) {
        // 更新反方向的价格，检查是否可以对冲
        const positionState = this.marketStates.get(position.assetId);
        if (positionState) {
          this.checkHedgeCondition(position, positionState.lastBid, tick.bestAsk, tick.timestamp);
        }
      }
    }
  }

  /**
   * 检查对冲条件
   */
  private checkHedgeCondition(
    position: Position,
    currentPrice: number,
    oppositeAsk: number,
    timestamp: number
  ): void {
    // 计算总成本
    const totalCost = position.entryPrice + oppositeAsk;
    
    // 检查是否满足对冲条件
    if (totalCost < this.config.hedgeThreshold) {
      const expectedProfit = 1.0 - totalCost;
      const holdTimeMs = timestamp - position.entryTime;
      
      const hedgeSignal: HedgeSignal = {
        type: 'hedge_ready',
        positionAssetId: position.assetId,
        oppositeAssetId: this.assetPairs.get(position.assetId) || '',
        entryPrice: position.entryPrice,
        currentPrice,
        oppositeAsk,
        totalCost,
        expectedProfit,
        holdTimeMs,
        timestamp,
      };

      this.logger.info('检测到对冲机会', {
        positionId: position.id,
        totalCost: totalCost.toFixed(4),
        expectedProfit: (expectedProfit * 100).toFixed(2) + '%',
        holdTimeMs,
      });

      this.emit('hedge', hedgeSignal);
    }
  }

  /**
   * 注册持仓
   */
  registerPosition(position: Position): void {
    this.positions.set(position.id, position);
    this.logger.debug('注册持仓', { positionId: position.id, assetId: position.assetId });
  }

  /**
   * 移除持仓
   */
  removePosition(positionId: string): void {
    this.positions.delete(positionId);
    this.logger.debug('移除持仓', { positionId });
  }

  /**
   * 获取活跃持仓
   */
  getActivePositions(): Position[] {
    return Array.from(this.positions.values()).filter(p => p.status === 'open');
  }

  /**
   * 设置资产对映射
   */
  setAssetPair(yesAssetId: string, noAssetId: string): void {
    this.assetPairs.set(yesAssetId, noAssetId);
    this.assetPairs.set(noAssetId, yesAssetId);
  }

  /**
   * 推断资产方向
   */
  private inferSide(symbol: string): 'YES' | 'NO' {
    // 简单推断：如果符号包含 "yes" 或以偶数结尾，认为是 YES
    const lowerSymbol = symbol.toLowerCase();
    if (lowerSymbol.includes('yes')) return 'YES';
    if (lowerSymbol.includes('no')) return 'NO';
    return 'YES'; // 默认
  }

  /**
   * 启动持仓超时检查
   */
  private startTimeoutCheck(): void {
    this.timeoutCheckTimer = setInterval(() => {
      this.checkPositionTimeouts();
    }, 1000); // 每秒检查一次
  }

  /**
   * 检查持仓超时
   */
  private checkPositionTimeouts(): void {
    const now = Date.now();
    
    for (const position of this.positions.values()) {
      if (position.status !== 'open') continue;
      
      const holdTime = now - position.entryTime;
      if (holdTime >= this.config.maxHoldTime) {
        this.logger.warn('持仓超时', {
          positionId: position.id,
          holdTimeMs: holdTime,
          maxHoldTime: this.config.maxHoldTime,
        });
        
        this.emit('timeout', position);
      }
    }
  }

  /**
   * 停止策略引擎
   */
  stop(): void {
    if (this.timeoutCheckTimer) {
      clearInterval(this.timeoutCheckTimer);
      this.timeoutCheckTimer = null;
    }
  }

  /**
   * 获取市场状态
   */
  getMarketState(assetId: string): MarketState | undefined {
    return this.marketStates.get(assetId);
  }

  /**
   * 获取配置
   */
  getConfig(): StrategyConfig {
    return { ...this.config };
  }
}

/**
 * 创建策略引擎实例
 */
export function createStrategyEngine(
  config: StrategyConfig,
  riskController: IRiskController,
  logger: ILogger
): StrategyEngine {
  return new StrategyEngine(config, riskController, logger);
}
