/**
 * PolyPanic Bot - 风控控制器
 * 
 * 负责校验恐慌信号的有效性，通过对比 Binance 价格波动
 * 判断 Polymarket 的价格异常是"真跌"还是"流动性错杀"
 * 
 * 金融逻辑：
 * - 当 Polymarket 出现价格暴跌时，需要判断是否为真实市场波动
 * - 如果同时 Binance BTC 价格也在暴跌，说明是真实市场事件，不应入场
 * - 如果 Binance 价格平稳，说明是 Polymarket 内部的流动性问题，可以入场
 * - 数据新鲜度检查确保决策基于最新数据
 */

import type { RiskCheckResult } from '../types';
import type { RiskControllerConfig } from '../config/schema';
import type { ILogger } from '../logger/logger';
import { SlidingWindow } from './sliding-window';

/**
 * 风控控制器接口
 */
export interface IRiskController {
  updateBinancePrice(price: number, timestamp: number): void;
  checkPanicSignal(polyDrop: number, timestamp: number): RiskCheckResult;
  getBinanceVolatility(windowMs?: number): number | null;
  isDataFresh(): boolean;
  getLastUpdateTime(): number;
}

/**
 * 风控控制器实现
 */
export class RiskController implements IRiskController {
  private config: RiskControllerConfig;
  private logger: ILogger;
  private priceWindow: SlidingWindow;
  private lastUpdateTime = 0;

  constructor(config: RiskControllerConfig, logger: ILogger) {
    this.config = config;
    this.logger = logger;
    this.priceWindow = new SlidingWindow(config.windowSize);
  }

  /**
   * 更新 Binance 价格
   * 
   * 每次收到 Binance tick 数据时调用
   * 将价格添加到滑动窗口中
   */
  updateBinancePrice(price: number, timestamp: number): void {
    if (typeof price !== 'number' || isNaN(price) || price <= 0) {
      this.logger.warn('无效的 Binance 价格', { price });
      return;
    }

    this.priceWindow.add(price, timestamp);
    this.lastUpdateTime = timestamp;
  }

  /**
   * 校验恐慌信号
   * 
   * 核心风控逻辑：
   * 1. 检查数据新鲜度
   * 2. 检查是否有足够的数据点
   * 3. 计算 Binance 波动率
   * 4. 判断是"真跌"还是"流动性错杀"
   * 
   * @param polyDrop Polymarket 价格跌幅百分比（正数表示下跌）
   * @param timestamp 信号时间戳
   * @returns 风控校验结果
   */
  checkPanicSignal(polyDrop: number, timestamp: number): RiskCheckResult {
    // 1. 检查数据新鲜度
    if (!this.isDataFresh()) {
      this.logger.warn('Binance 数据过期，暂停信号处理', {
        lastUpdate: this.lastUpdateTime,
        currentTime: timestamp,
        latency: timestamp - this.lastUpdateTime,
      });
      
      return {
        passed: false,
        binanceVolatility: 0,
        polymarketDrop: polyDrop,
        reason: 'data_stale',
        timestamp,
      };
    }

    // 2. 检查是否有足够的数据点
    if (this.priceWindow.size() < 2) {
      this.logger.warn('Binance 数据不足，无法计算波动率', {
        dataPoints: this.priceWindow.size(),
      });
      
      return {
        passed: false,
        binanceVolatility: 0,
        polymarketDrop: polyDrop,
        reason: 'insufficient_data',
        timestamp,
      };
    }

    // 3. 计算 Binance 波动率
    const binanceVolatility = this.getBinanceVolatility() ?? 0;

    // 4. 判断是否通过风控
    // 如果 Binance 波动率 >= 阈值，说明是真实市场波动
    // 如果 Binance 波动率 < 阈值，说明是流动性错杀
    const passed = binanceVolatility < this.config.maxBinanceVolatility;
    const reason = passed ? 'approved' : 'real_drop';

    this.logger.debug('风控校验结果', {
      polyDrop,
      binanceVolatility,
      threshold: this.config.maxBinanceVolatility,
      passed,
      reason,
    });

    return {
      passed,
      binanceVolatility,
      polymarketDrop: polyDrop,
      reason,
      timestamp,
    };
  }

  /**
   * 获取 Binance 波动率
   * 
   * 计算滑动窗口内的价格波动率
   * 公式: (max - min) / min * 100
   * 
   * @param windowMs 可选的自定义窗口大小
   * @returns 波动率百分比，如 1.5 表示 1.5%
   */
  getBinanceVolatility(windowMs?: number): number | null {
    // 如果指定了自定义窗口大小，需要先清理数据
    if (windowMs && windowMs !== this.config.windowSize) {
      const now = Date.now();
      this.priceWindow.cleanup(now);
    }

    return this.priceWindow.getVolatility();
  }

  /**
   * 检查数据是否新鲜
   * 
   * 如果最后更新时间距离现在超过配置的最大延迟，则认为数据过期
   */
  isDataFresh(): boolean {
    if (this.lastUpdateTime === 0) {
      return false;
    }

    const now = Date.now();
    const latency = now - this.lastUpdateTime;
    return latency <= this.config.maxDataLatency;
  }

  /**
   * 获取最后更新时间
   */
  getLastUpdateTime(): number {
    return this.lastUpdateTime;
  }

  /**
   * 获取当前窗口内的数据点数量
   */
  getDataPointCount(): number {
    return this.priceWindow.size();
  }

  /**
   * 获取配置
   */
  getConfig(): RiskControllerConfig {
    return { ...this.config };
  }

  /**
   * 清空价格窗口
   */
  clear(): void {
    this.priceWindow.clear();
    this.lastUpdateTime = 0;
  }
}

/**
 * 创建风控控制器实例
 */
export function createRiskController(
  config: RiskControllerConfig,
  logger: ILogger
): RiskController {
  return new RiskController(config, logger);
}
