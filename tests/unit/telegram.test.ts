/**
 * PolyPanic Bot - Telegram 通知器单元测试
 * 
 * 测试消息格式化和重试逻辑
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TelegramNotifier } from '../../src/notifier/telegram.notifier';
import type { TelegramConfig } from '../../src/config/schema';
import type { ILogger } from '../../src/logger/logger';
import type { PanicEvent, HedgeSignal, Position, PnLRecord, RiskCheckResult } from '../../src/types';

// Mock Logger
const createMockLogger = (): ILogger => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

describe('TelegramNotifier', () => {
  let notifier: TelegramNotifier;
  let mockLogger: ILogger;
  let mockFetch: ReturnType<typeof vi.fn>;

  const defaultConfig: TelegramConfig = {
    botToken: 'test-bot-token',
    chatId: 'test-chat-id',
    enabled: true,
    maxRetries: 3,
    retryDelay: 100,
  };

  beforeEach(() => {
    mockLogger = createMockLogger();
    mockFetch = vi.fn();
    global.fetch = mockFetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isEnabled', () => {
    it('should return true when properly configured', () => {
      notifier = new TelegramNotifier(defaultConfig, mockLogger);
      expect(notifier.isEnabled()).toBe(true);
    });

    it('should return false when disabled', () => {
      notifier = new TelegramNotifier({ ...defaultConfig, enabled: false }, mockLogger);
      expect(notifier.isEnabled()).toBe(false);
    });

    it('should return false when botToken is empty', () => {
      notifier = new TelegramNotifier({ ...defaultConfig, botToken: '' }, mockLogger);
      expect(notifier.isEnabled()).toBe(false);
    });

    it('should return false when chatId is empty', () => {
      notifier = new TelegramNotifier({ ...defaultConfig, chatId: '' }, mockLogger);
      expect(notifier.isEnabled()).toBe(false);
    });
  });

  describe('sendMessage', () => {
    it('should send message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ ok: true }),
      });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);
      const result = await notifier.sendMessage('Test message');

      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('api.telegram.org'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('Test message'),
        })
      );
    });

    it('should return false when disabled', async () => {
      notifier = new TelegramNotifier({ ...defaultConfig, enabled: false }, mockLogger);
      const result = await notifier.sendMessage('Test message');

      expect(result).toBe(false);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should retry on failure', async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);
      const result = await notifier.sendMessage('Test message');

      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('should fail after max retries', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);
      const result = await notifier.sendMessage('Test message');

      expect(result).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockLogger.error).toHaveBeenCalled();
    });

    it('should handle network errors', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));

      notifier = new TelegramNotifier(defaultConfig, mockLogger);
      const result = await notifier.sendMessage('Test message');

      expect(result).toBe(false);
      expect(mockLogger.warn).toHaveBeenCalled();
    });
  });

  describe('notifyPanicOpportunity', () => {
    it('should format panic event correctly', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);

      const riskCheck: RiskCheckResult = {
        passed: true,
        binanceVolatility: 0.5,
        polymarketDrop: 20,
        reason: 'approved',
        timestamp: Date.now(),
      };

      const event: PanicEvent = {
        type: 'panic_detected',
        assetId: 'test-asset',
        symbol: 'BTC-UP',
        side: 'YES',
        priceFrom: 0.8,
        priceTo: 0.6,
        dropPercent: 25,
        windowMs: 3000,
        timestamp: Date.now(),
        riskCheck,
      };

      await notifier.notifyPanicOpportunity(event);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.text).toContain('恐慌信号检测');
      expect(callBody.text).toContain('BTC-UP');
      expect(callBody.text).toContain('YES');
      expect(callBody.text).toContain('25.00%');
      expect(callBody.text).toContain('风控通过');
    });

    it('should show risk rejection reason', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);

      const riskCheck: RiskCheckResult = {
        passed: false,
        binanceVolatility: 2.5,
        polymarketDrop: 20,
        reason: 'real_drop',
        timestamp: Date.now(),
      };

      const event: PanicEvent = {
        type: 'panic_detected',
        assetId: 'test-asset',
        symbol: 'BTC-UP',
        side: 'YES',
        priceFrom: 0.8,
        priceTo: 0.6,
        dropPercent: 25,
        windowMs: 3000,
        timestamp: Date.now(),
        riskCheck,
      };

      await notifier.notifyPanicOpportunity(event);

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.text).toContain('风控拒绝');
      expect(callBody.text).toContain('real_drop');
    });
  });

  describe('notifyHedgeComplete', () => {
    it('should format hedge completion correctly', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);

      const signal: HedgeSignal = {
        type: 'hedge_ready',
        positionAssetId: 'pos-asset',
        oppositeAssetId: 'opp-asset',
        entryPrice: 0.4,
        currentPrice: 0.45,
        oppositeAsk: 0.5,
        totalCost: 0.9,
        expectedProfit: 0.1,
        holdTimeMs: 30000,
        timestamp: Date.now(),
      };

      const pnl: PnLRecord = {
        positionId: 'pos-1',
        entryPrice: 0.4,
        exitPrice: 0.45,
        hedgePrice: 0.5,
        theoreticalPnL: 10,
        holdTimeMs: 30000,
        exitReason: 'hedged',
        timestamp: Date.now(),
      };

      await notifier.notifyHedgeComplete(signal, pnl);

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.text).toContain('对冲完成');
      expect(callBody.text).toContain('0.4000');
      expect(callBody.text).toContain('0.5000');
      expect(callBody.text).toContain('0.9000');
      expect(callBody.text).toContain('+10.0000');
    });
  });

  describe('notifyPositionExpired', () => {
    it('should format position expiry correctly', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);

      const position: Position = {
        id: 'pos-1',
        assetId: 'test-asset',
        symbol: 'BTC-UP',
        side: 'YES',
        entryPrice: 0.5,
        quantity: 100,
        entryTime: Date.now() - 300000,
        status: 'expired',
      };

      const pnl: PnLRecord = {
        positionId: 'pos-1',
        entryPrice: 0.5,
        exitPrice: 0.45,
        theoreticalPnL: -5,
        holdTimeMs: 300000,
        exitReason: 'expired',
        timestamp: Date.now(),
      };

      await notifier.notifyPositionExpired(position, pnl);

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.text).toContain('持仓超时平仓');
      expect(callBody.text).toContain('BTC-UP');
      expect(callBody.text).toContain('YES');
      expect(callBody.text).toContain('-5.0000');
      expect(callBody.text).toContain('5.0m');
    });
  });

  describe('notifySystemAlert', () => {
    it('should format system alert correctly', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });

      notifier = new TelegramNotifier(defaultConfig, mockLogger);

      await notifier.notifySystemAlert('连接断开', 'Polymarket WebSocket 连接已断开，正在重连...');

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(callBody.text).toContain('连接断开');
      expect(callBody.text).toContain('Polymarket WebSocket');
    });
  });
});
