/**
 * PolyPanic Bot - Polymarket 监听器
 * 
 * 连接 Polymarket CLOB WebSocket，监听目标市场的订单簿数据
 * 用于检测价格异常和恐慌性暴跌
 * 
 * 金融逻辑：
 * - Polymarket 是预测市场，价格代表事件发生的概率
 * - Yes + No 的价格理论上应该等于 1.0（扣除手续费后略低）
 * - 当出现"巨鲸砸盘"时，某一方价格会瞬间暴跌
 * - 我们需要捕捉这种非理性的价格错杀机会
 * 
 * WebSocket 端点: wss://ws-subscriptions-clob.polymarket.com/ws/market
 * 
 * 订阅消息格式:
 * {
 *   "type": "MARKET",
 *   "assets_ids": ["asset_id_1", "asset_id_2"],
 *   "custom_feature_enabled": true
 * }
 * 
 * price_change 消息格式:
 * {
 *   "event_type": "price_change",
 *   "market": "0x...",
 *   "price_changes": [{
 *     "asset_id": "...",
 *     "price": "0.5",
 *     "size": "200",
 *     "side": "BUY",
 *     "best_bid": "0.5",
 *     "best_ask": "0.52"
 *   }],
 *   "timestamp": "1757908892351"
 * }
 */

import { BaseListener } from './base.listener';
import type { PolymarketListenerConfig } from '../config/schema';
import type { MarketTick } from '../types';
import type { ILogger } from '../logger/logger';

/**
 * Polymarket price_change 消息中的价格变化对象
 */
interface PriceChange {
  asset_id: string;
  price: string;
  size: string;
  side: 'BUY' | 'SELL';
  hash: string;
  best_bid: string;
  best_ask: string;
}

/**
 * Polymarket price_change 消息结构
 */
interface PolymarketPriceChangeMessage {
  event_type: 'price_change';
  market: string;
  price_changes: PriceChange[];
  timestamp: string;
}

/**
 * Polymarket book 消息结构
 */
interface PolymarketBookMessage {
  event_type: 'book';
  asset_id: string;
  market: string;
  bids: Array<{ price: string; size: string }>;
  asks: Array<{ price: string; size: string }>;
  timestamp: string;
  hash: string;
}

/**
 * Polymarket 订阅消息
 */
interface PolymarketSubscribeMessage {
  type: string;
  assets_ids: string[];
  custom_feature_enabled: boolean;
}

/**
 * Polymarket 监听器
 */
export class PolymarketListener extends BaseListener {
  private assetIds: string[];
  private marketSymbols: Map<string, string> = new Map();

  constructor(config: PolymarketListenerConfig, logger: ILogger) {
    super(
      {
        wsUrl: config.wsUrl,
        reconnectInterval: config.reconnectInterval,
        maxReconnectAttempts: config.maxReconnectAttempts,
      },
      logger
    );
    this.assetIds = config.assetIds;
  }

  /**
   * 获取订阅消息
   */
  protected getSubscribeMessage(): PolymarketSubscribeMessage | null {
    if (this.assetIds.length === 0) {
      this.logger.warn('没有配置要订阅的 asset IDs');
      return null;
    }

    return {
      type: 'MARKET',
      assets_ids: this.assetIds,
      custom_feature_enabled: true,
    };
  }

  /**
   * 处理 Polymarket WebSocket 消息
   */
  protected handleMessage(message: unknown): void {
    if (typeof message !== 'object' || message === null) {
      return;
    }

    // Polymarket 初始订阅返回的是数组格式的订单簿快照
    if (Array.isArray(message)) {
      for (const item of message) {
        this.handleBookSnapshot(item);
      }
      return;
    }

    const msg = message as Record<string, unknown>;
    
    switch (msg.event_type) {
      case 'price_change':
        this.handlePriceChange(message as PolymarketPriceChangeMessage);
        break;
      case 'book':
        this.handleBook(message as PolymarketBookMessage);
        break;
      case 'best_bid_ask':
        this.handleBestBidAsk(message);
        break;
      default:
        // 检查是否是没有 event_type 的订单簿消息
        if (msg.bids !== undefined && msg.asks !== undefined && msg.asset_id !== undefined) {
          this.handleBookSnapshot(msg);
        }
        break;
    }
  }

  /**
   * 处理订单簿快照消息（初始订阅时返回）
   * 
   * 格式:
   * {
   *   "market": "0x...",
   *   "asset_id": "...",
   *   "timestamp": "...",
   *   "hash": "...",
   *   "bids": [{ "price": "0.5", "size": "100" }],
   *   "asks": [{ "price": "0.52", "size": "200" }]
   * }
   */
  private handleBookSnapshot(message: unknown): void {
    const msg = message as {
      market?: string;
      asset_id?: string;
      timestamp?: string;
      bids?: Array<{ price: string; size: string }>;
      asks?: Array<{ price: string; size: string }>;
    };

    if (!msg.asset_id || !msg.timestamp) {
      return;
    }

    const timestamp = parseInt(msg.timestamp, 10);
    if (isNaN(timestamp)) {
      return;
    }

    const bids = msg.bids || [];
    const asks = msg.asks || [];

    // 获取最优买卖价
    const bestBid = bids.length > 0 ? parseFloat(bids[0].price) : 0;
    const bestAsk = asks.length > 0 ? parseFloat(asks[0].price) : 0;
    const bidSize = bids.length > 0 ? parseFloat(bids[0].size) : 0;
    const askSize = asks.length > 0 ? parseFloat(asks[0].size) : 0;

    if (bestBid === 0 && bestAsk === 0) {
      return;
    }

    const symbol = this.getSymbolForAsset(msg.asset_id, msg.market || '');

    const tick: MarketTick = {
      source: 'polymarket',
      symbol,
      assetId: msg.asset_id,
      bestBid,
      bestAsk,
      bidSize,
      askSize,
      timestamp,
    };

    this.logger.debug('Polymarket tick', { symbol, bestBid, bestAsk });
    this.emit('tick', tick);
  }

  /**
   * 处理 price_change 消息
   * 
   * 这是最常见的消息类型，包含价格变化信息
   */
  private handlePriceChange(message: PolymarketPriceChangeMessage): void {
    const timestamp = parseInt(message.timestamp, 10);
    if (isNaN(timestamp)) {
      this.logger.warn('Polymarket 时间戳解析失败', { timestamp: message.timestamp });
      return;
    }

    for (const change of message.price_changes) {
      const bestBid = parseFloat(change.best_bid);
      const bestAsk = parseFloat(change.best_ask);

      // 验证价格有效性
      if (isNaN(bestBid) || isNaN(bestAsk)) {
        continue;
      }

      // 获取或生成市场符号
      const symbol = this.getSymbolForAsset(change.asset_id, message.market);

      const tick: MarketTick = {
        source: 'polymarket',
        symbol,
        assetId: change.asset_id,
        bestBid,
        bestAsk,
        timestamp,
      };

      this.emit('tick', tick);
    }
  }

  /**
   * 处理 book 消息
   * 
   * 完整的订单簿快照，通常在订阅时发送
   */
  private handleBook(message: PolymarketBookMessage): void {
    const timestamp = parseInt(message.timestamp, 10);
    if (isNaN(timestamp)) {
      return;
    }

    // 获取最优买卖价
    const bestBid = message.bids.length > 0 ? parseFloat(message.bids[0].price) : 0;
    const bestAsk = message.asks.length > 0 ? parseFloat(message.asks[0].price) : 0;
    const bidSize = message.bids.length > 0 ? parseFloat(message.bids[0].size) : 0;
    const askSize = message.asks.length > 0 ? parseFloat(message.asks[0].size) : 0;

    if (bestBid === 0 && bestAsk === 0) {
      return;
    }

    const symbol = this.getSymbolForAsset(message.asset_id, message.market);

    const tick: MarketTick = {
      source: 'polymarket',
      symbol,
      assetId: message.asset_id,
      bestBid,
      bestAsk,
      bidSize,
      askSize,
      timestamp,
    };

    this.emit('tick', tick);
  }

  /**
   * 处理 best_bid_ask 消息
   */
  private handleBestBidAsk(message: unknown): void {
    const msg = message as {
      event_type: string;
      market: string;
      asset_id: string;
      best_bid: string;
      best_ask: string;
      spread: string;
      timestamp: string;
    };

    const timestamp = parseInt(msg.timestamp, 10);
    const bestBid = parseFloat(msg.best_bid);
    const bestAsk = parseFloat(msg.best_ask);

    if (isNaN(timestamp) || isNaN(bestBid) || isNaN(bestAsk)) {
      return;
    }

    const symbol = this.getSymbolForAsset(msg.asset_id, msg.market);

    const tick: MarketTick = {
      source: 'polymarket',
      symbol,
      assetId: msg.asset_id,
      bestBid,
      bestAsk,
      timestamp,
    };

    this.emit('tick', tick);
  }

  /**
   * 获取资产的符号名称
   * 
   * 由于 Polymarket 使用长 asset_id，我们需要映射到更友好的符号
   */
  private getSymbolForAsset(assetId: string, market: string): string {
    // 检查缓存
    const cached = this.marketSymbols.get(assetId);
    if (cached) {
      return cached;
    }

    // 生成简短符号：使用 market 的前 8 位 + asset_id 的前 8 位
    const shortMarket = market.substring(0, 10);
    const shortAsset = assetId.substring(0, 8);
    const symbol = `PM:${shortMarket}:${shortAsset}`;
    
    this.marketSymbols.set(assetId, symbol);
    return symbol;
  }

  /**
   * 动态订阅新的 asset IDs
   */
  subscribe(assetIds: string[]): void {
    const newIds = assetIds.filter(id => !this.assetIds.includes(id));
    if (newIds.length === 0) {
      return;
    }

    this.assetIds.push(...newIds);
    
    if (this.isConnected()) {
      this.send({
        operation: 'subscribe',
        assets_ids: newIds,
      });
      this.logger.info('订阅新的 asset IDs', { assetIds: newIds });
    }
  }

  /**
   * 取消订阅 asset IDs
   */
  unsubscribe(assetIds: string[]): void {
    this.assetIds = this.assetIds.filter(id => !assetIds.includes(id));
    
    if (this.isConnected()) {
      this.send({
        operation: 'unsubscribe',
        assets_ids: assetIds,
      });
      this.logger.info('取消订阅 asset IDs', { assetIds });
    }
  }

  /**
   * 获取当前订阅的 asset IDs
   */
  getAssetIds(): string[] {
    return [...this.assetIds];
  }

  /**
   * 设置资产符号映射
   */
  setSymbolMapping(assetId: string, symbol: string): void {
    this.marketSymbols.set(assetId, symbol);
  }
}

/**
 * 创建 Polymarket 监听器实例
 */
export function createPolymarketListener(
  config: PolymarketListenerConfig,
  logger: ILogger
): PolymarketListener {
  return new PolymarketListener(config, logger);
}
