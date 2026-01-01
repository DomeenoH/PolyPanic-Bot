/**
 * PolyPanic Bot - 监听器单元测试
 * 
 * 测试消息解析正确性和重连逻辑
 * Requirements: 1.3, 2.4
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import type { MarketTick } from '../../src/types';
import type { ILogger } from '../../src/logger/logger';

// Mock Logger
const createMockLogger = (): ILogger => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

/**
 * 测试 Binance 消息解析逻辑
 * 由于实际的 WebSocket 连接难以测试，我们测试消息解析逻辑
 */
describe('Binance Message Parsing', () => {
  /**
   * 解析 aggTrade 消息
   */
  function parseBinanceAggTrade(message: unknown): MarketTick | null {
    if (typeof message !== 'object' || message === null) {
      return null;
    }
    
    const msg = message as Record<string, unknown>;
    if (msg.e !== 'aggTrade' || typeof msg.p !== 'string' || typeof msg.T !== 'number') {
      return null;
    }

    const price = parseFloat(msg.p as string);
    if (isNaN(price) || price <= 0) {
      return null;
    }

    return {
      source: 'binance',
      symbol: msg.s as string,
      bestBid: price,
      bestAsk: price,
      lastPrice: price,
      timestamp: msg.T as number,
    };
  }

  it('should parse valid aggTrade message', () => {
    const message = {
      e: 'aggTrade',
      E: 1700000000000,
      s: 'BTCUSDT',
      a: 5933014,
      p: '42000.50',
      q: '0.5',
      f: 100,
      l: 105,
      T: 1700000000001,
      m: true,
    };

    const tick = parseBinanceAggTrade(message);
    
    expect(tick).not.toBeNull();
    expect(tick?.source).toBe('binance');
    expect(tick?.symbol).toBe('BTCUSDT');
    expect(tick?.bestBid).toBe(42000.50);
    expect(tick?.bestAsk).toBe(42000.50);
    expect(tick?.lastPrice).toBe(42000.50);
    expect(tick?.timestamp).toBe(1700000000001);
  });

  it('should return null for invalid message type', () => {
    const message = {
      e: 'trade',  // 不是 aggTrade
      p: '42000.50',
      T: 1700000000001,
    };

    const tick = parseBinanceAggTrade(message);
    expect(tick).toBeNull();
  });

  it('should return null for invalid price', () => {
    const message = {
      e: 'aggTrade',
      s: 'BTCUSDT',
      p: 'invalid',
      T: 1700000000001,
    };

    const tick = parseBinanceAggTrade(message);
    expect(tick).toBeNull();
  });

  it('should return null for negative price', () => {
    const message = {
      e: 'aggTrade',
      s: 'BTCUSDT',
      p: '-100',
      T: 1700000000001,
    };

    const tick = parseBinanceAggTrade(message);
    expect(tick).toBeNull();
  });

  it('should return null for null message', () => {
    const tick = parseBinanceAggTrade(null);
    expect(tick).toBeNull();
  });
});

/**
 * 测试 Polymarket 消息解析逻辑
 */
describe('Polymarket Message Parsing', () => {
  /**
   * 解析 price_change 消息
   */
  function parsePolymarketPriceChange(message: unknown): MarketTick[] {
    if (typeof message !== 'object' || message === null) {
      return [];
    }
    
    const msg = message as Record<string, unknown>;
    if (msg.event_type !== 'price_change') {
      return [];
    }

    const timestamp = parseInt(msg.timestamp as string, 10);
    if (isNaN(timestamp)) {
      return [];
    }

    const priceChanges = msg.price_changes as Array<{
      asset_id: string;
      best_bid: string;
      best_ask: string;
    }>;

    if (!Array.isArray(priceChanges)) {
      return [];
    }

    const ticks: MarketTick[] = [];
    for (const change of priceChanges) {
      const bestBid = parseFloat(change.best_bid);
      const bestAsk = parseFloat(change.best_ask);

      if (isNaN(bestBid) || isNaN(bestAsk)) {
        continue;
      }

      ticks.push({
        source: 'polymarket',
        symbol: `PM:${change.asset_id.substring(0, 8)}`,
        assetId: change.asset_id,
        bestBid,
        bestAsk,
        timestamp,
      });
    }

    return ticks;
  }

  it('should parse valid price_change message', () => {
    const message = {
      event_type: 'price_change',
      market: '0x5f65177b394277fd294cd75650044e32ba009a95022d88a0c1d565897d72f8f1',
      price_changes: [
        {
          asset_id: '71321045679252212594626385532706912750332728571942532289631379312455583992563',
          price: '0.5',
          size: '200',
          side: 'BUY',
          hash: '56621a121a47ed9333273e21c83b660cff37ae50',
          best_bid: '0.48',
          best_ask: '0.52',
        },
      ],
      timestamp: '1757908892351',
    };

    const ticks = parsePolymarketPriceChange(message);
    
    expect(ticks).toHaveLength(1);
    expect(ticks[0].source).toBe('polymarket');
    expect(ticks[0].bestBid).toBe(0.48);
    expect(ticks[0].bestAsk).toBe(0.52);
    expect(ticks[0].timestamp).toBe(1757908892351);
    expect(ticks[0].assetId).toBe('71321045679252212594626385532706912750332728571942532289631379312455583992563');
  });

  it('should parse multiple price changes', () => {
    const message = {
      event_type: 'price_change',
      market: '0x123',
      price_changes: [
        { asset_id: 'asset1', best_bid: '0.45', best_ask: '0.55' },
        { asset_id: 'asset2', best_bid: '0.55', best_ask: '0.45' },
      ],
      timestamp: '1700000000000',
    };

    const ticks = parsePolymarketPriceChange(message);
    expect(ticks).toHaveLength(2);
  });

  it('should return empty array for invalid event type', () => {
    const message = {
      event_type: 'book',
      timestamp: '1700000000000',
    };

    const ticks = parsePolymarketPriceChange(message);
    expect(ticks).toHaveLength(0);
  });

  it('should skip invalid price changes', () => {
    const message = {
      event_type: 'price_change',
      market: '0x123',
      price_changes: [
        { asset_id: 'asset1', best_bid: 'invalid', best_ask: '0.55' },
        { asset_id: 'asset2', best_bid: '0.45', best_ask: '0.55' },
      ],
      timestamp: '1700000000000',
    };

    const ticks = parsePolymarketPriceChange(message);
    expect(ticks).toHaveLength(1);
    expect(ticks[0].assetId).toBe('asset2');
  });

  it('should return empty array for invalid timestamp', () => {
    const message = {
      event_type: 'price_change',
      market: '0x123',
      price_changes: [
        { asset_id: 'asset1', best_bid: '0.45', best_ask: '0.55' },
      ],
      timestamp: 'invalid',
    };

    const ticks = parsePolymarketPriceChange(message);
    expect(ticks).toHaveLength(0);
  });
});

/**
 * 测试 book 消息解析
 */
describe('Polymarket Book Message Parsing', () => {
  function parsePolymarketBook(message: unknown): MarketTick | null {
    if (typeof message !== 'object' || message === null) {
      return null;
    }
    
    const msg = message as Record<string, unknown>;
    if (msg.event_type !== 'book') {
      return null;
    }

    const timestamp = parseInt(msg.timestamp as string, 10);
    if (isNaN(timestamp)) {
      return null;
    }

    const bids = msg.bids as Array<{ price: string; size: string }>;
    const asks = msg.asks as Array<{ price: string; size: string }>;

    const bestBid = Array.isArray(bids) && bids.length > 0 ? parseFloat(bids[0].price) : 0;
    const bestAsk = Array.isArray(asks) && asks.length > 0 ? parseFloat(asks[0].price) : 0;

    if (bestBid === 0 && bestAsk === 0) {
      return null;
    }

    return {
      source: 'polymarket',
      symbol: `PM:${(msg.asset_id as string).substring(0, 8)}`,
      assetId: msg.asset_id as string,
      bestBid,
      bestAsk,
      bidSize: Array.isArray(bids) && bids.length > 0 ? parseFloat(bids[0].size) : undefined,
      askSize: Array.isArray(asks) && asks.length > 0 ? parseFloat(asks[0].size) : undefined,
      timestamp,
    };
  }

  it('should parse valid book message', () => {
    const message = {
      event_type: 'book',
      asset_id: '65818619657568813474341868652308942079804919287380422192892211131408793125422',
      market: '0xbd31dc8a20211944f6b70f31557f1001557b59905b7738480ca09bd4532f84af',
      bids: [
        { price: '0.48', size: '30' },
        { price: '0.47', size: '20' },
      ],
      asks: [
        { price: '0.52', size: '25' },
        { price: '0.53', size: '60' },
      ],
      timestamp: '123456789000',
      hash: '0x0...',
    };

    const tick = parsePolymarketBook(message);
    
    expect(tick).not.toBeNull();
    expect(tick?.source).toBe('polymarket');
    expect(tick?.bestBid).toBe(0.48);
    expect(tick?.bestAsk).toBe(0.52);
    expect(tick?.bidSize).toBe(30);
    expect(tick?.askSize).toBe(25);
    expect(tick?.timestamp).toBe(123456789000);
  });

  it('should return null for empty order book', () => {
    const message = {
      event_type: 'book',
      asset_id: 'asset1',
      bids: [],
      asks: [],
      timestamp: '123456789000',
    };

    const tick = parsePolymarketBook(message);
    expect(tick).toBeNull();
  });
});

/**
 * 测试重连逻辑
 */
describe('Reconnection Logic', () => {
  /**
   * 计算指数退避延迟
   */
  function calculateBackoff(
    attempt: number,
    baseInterval: number,
    maxDelay: number = 30000
  ): number {
    const delay = baseInterval * Math.pow(2, attempt - 1);
    return Math.min(delay, maxDelay);
  }

  it('should calculate exponential backoff correctly', () => {
    const baseInterval = 1000;
    
    expect(calculateBackoff(1, baseInterval)).toBe(1000);
    expect(calculateBackoff(2, baseInterval)).toBe(2000);
    expect(calculateBackoff(3, baseInterval)).toBe(4000);
    expect(calculateBackoff(4, baseInterval)).toBe(8000);
    expect(calculateBackoff(5, baseInterval)).toBe(16000);
  });

  it('should cap backoff at max delay', () => {
    const baseInterval = 5000;
    const maxDelay = 30000;
    
    expect(calculateBackoff(1, baseInterval, maxDelay)).toBe(5000);
    expect(calculateBackoff(2, baseInterval, maxDelay)).toBe(10000);
    expect(calculateBackoff(3, baseInterval, maxDelay)).toBe(20000);
    expect(calculateBackoff(4, baseInterval, maxDelay)).toBe(30000);  // capped
    expect(calculateBackoff(5, baseInterval, maxDelay)).toBe(30000);  // capped
  });

  it('should handle different base intervals', () => {
    expect(calculateBackoff(1, 500)).toBe(500);
    expect(calculateBackoff(2, 500)).toBe(1000);
    expect(calculateBackoff(3, 2000)).toBe(8000);
  });
});

/**
 * 测试事件发射
 */
describe('Event Emission', () => {
  it('should emit tick events correctly', () => {
    const emitter = new EventEmitter();
    const ticks: MarketTick[] = [];
    
    emitter.on('tick', (tick: MarketTick) => {
      ticks.push(tick);
    });

    const tick: MarketTick = {
      source: 'binance',
      symbol: 'BTCUSDT',
      bestBid: 42000,
      bestAsk: 42001,
      timestamp: Date.now(),
    };

    emitter.emit('tick', tick);
    
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toEqual(tick);
  });

  it('should handle multiple listeners', () => {
    const emitter = new EventEmitter();
    let count1 = 0;
    let count2 = 0;
    
    emitter.on('tick', () => { count1++; });
    emitter.on('tick', () => { count2++; });

    emitter.emit('tick', {});
    
    expect(count1).toBe(1);
    expect(count2).toBe(1);
  });
});
