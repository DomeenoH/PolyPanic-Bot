/**
 * PolyPanic Bot - Binance 监听器
 * 
 * 连接 Binance Futures WebSocket，监听 BTC/USDT 永续合约实时价格
 * 作为"真理层"用于校验 Polymarket 价格异常
 * 
 * 金融逻辑：
 * - Binance 是全球最大的加密货币交易所之一，其 BTC 价格具有高度参考价值
 * - 使用 aggTrade 流获取聚合交易数据，每 100ms 推送一次
 * - 当 Polymarket 出现价格异常时，通过对比 Binance 价格判断是否为真实市场波动
 * 
 * WebSocket 端点: wss://fstream.binance.com/ws/btcusdt@aggTrade
 * 
 * aggTrade 消息格式:
 * {
 *   "e": "aggTrade",     // 事件类型
 *   "E": 123456789,      // 事件时间
 *   "s": "BTCUSDT",      // 交易对
 *   "a": 5933014,        // 聚合交易 ID
 *   "p": "0.001",        // 价格
 *   "q": "100",          // 数量
 *   "f": 100,            // 首个交易 ID
 *   "l": 105,            // 末个交易 ID
 *   "T": 123456785,      // 交易时间
 *   "m": true            // 买方是否为做市商
 * }
 */

import { BaseListener } from './base.listener';
import type { BinanceListenerConfig } from '../config/schema';
import type { MarketTick } from '../types';
import type { ILogger } from '../logger/logger';

/**
 * Binance aggTrade 消息结构
 */
interface BinanceAggTradeMessage {
  e: string;      // 事件类型 "aggTrade"
  E: number;      // 事件时间 (毫秒)
  s: string;      // 交易对 "BTCUSDT"
  a: number;      // 聚合交易 ID
  p: string;      // 价格
  q: string;      // 数量
  f: number;      // 首个交易 ID
  l: number;      // 末个交易 ID
  T: number;      // 交易时间 (毫秒)
  m: boolean;     // 买方是否为做市商
}

/**
 * Binance 监听器
 */
export class BinanceListener extends BaseListener {
  private symbol: string;

  constructor(config: BinanceListenerConfig, logger: ILogger) {
    super(
      {
        wsUrl: config.wsUrl,
        reconnectInterval: config.reconnectInterval,
        maxReconnectAttempts: config.maxReconnectAttempts,
      },
      logger
    );
    this.symbol = config.symbol;
  }

  /**
   * 处理 Binance WebSocket 消息
   * 
   * 解析 aggTrade 消息并转换为统一的 MarketTick 格式
   */
  protected handleMessage(message: unknown): void {
    // 类型检查
    if (!this.isAggTradeMessage(message)) {
      // 可能是其他类型的消息（如 ping/pong），忽略
      this.logger.debug('非 aggTrade 消息', { type: typeof message, message });
      return;
    }

    const aggTrade = message as BinanceAggTradeMessage;
    
    // 解析价格
    const price = parseFloat(aggTrade.p);
    if (isNaN(price) || price <= 0) {
      this.logger.warn('Binance 价格解析失败', { price: aggTrade.p });
      return;
    }

    // 转换为统一的 MarketTick 格式
    // 注意：aggTrade 只有成交价，没有 bid/ask
    // 我们使用成交价作为 bestBid 和 bestAsk 的近似值
    const tick: MarketTick = {
      source: 'binance',
      symbol: aggTrade.s,
      bestBid: price,      // 使用成交价近似
      bestAsk: price,      // 使用成交价近似
      lastPrice: price,
      timestamp: aggTrade.T,
    };

    // 发射 tick 事件
    this.emit('tick', tick);
  }

  /**
   * 检查消息是否为 aggTrade 类型
   */
  private isAggTradeMessage(message: unknown): boolean {
    if (typeof message !== 'object' || message === null) {
      return false;
    }
    
    const msg = message as Record<string, unknown>;
    return msg.e === 'aggTrade' && typeof msg.p === 'string' && typeof msg.T === 'number';
  }

  /**
   * 获取当前监听的交易对
   */
  getSymbol(): string {
    return this.symbol;
  }
}

/**
 * 创建 Binance 监听器实例
 */
export function createBinanceListener(config: BinanceListenerConfig, logger: ILogger): BinanceListener {
  return new BinanceListener(config, logger);
}
