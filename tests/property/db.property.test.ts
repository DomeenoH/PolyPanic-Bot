/**
 * PolyPanic Bot - 数据库封装属性测试
 * 
 * Feature: poly-panic-bot, Property 10: 交易记录完整性
 * Validates: Requirements 5.4
 * 
 * 测试交易记录的完整性：所有必要字段应非空
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { SQLiteDatabase } from '../../src/recorder/db';
import type { Trade, Position, PnLRecord } from '../../src/types';
import { unlinkSync, existsSync } from 'fs';

const TEST_DB_PATH = './data/test-db.db';

/**
 * 生成有效的 Trade 对象
 */
const tradeArbitrary = fc.record({
  id: fc.uuid(),
  positionId: fc.uuid(),
  type: fc.constantFrom('entry', 'hedge', 'force_close') as fc.Arbitrary<Trade['type']>,
  assetId: fc.hexaString({ minLength: 10, maxLength: 64 }),
  side: fc.constantFrom('BUY', 'SELL') as fc.Arbitrary<Trade['side']>,
  price: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
  quantity: fc.float({ min: Math.fround(1), max: Math.fround(1000), noNaN: true }),
  timestamp: fc.integer({ min: 1700000000000, max: 1800000000000 }),
  reason: fc.string({ minLength: 1, maxLength: 100 }),
});

/**
 * 生成有效的 Position 对象
 */
const positionArbitrary = fc.record({
  id: fc.uuid(),
  assetId: fc.hexaString({ minLength: 10, maxLength: 64 }),
  symbol: fc.string({ minLength: 1, maxLength: 50 }),
  side: fc.constantFrom('YES', 'NO') as fc.Arbitrary<Position['side']>,
  entryPrice: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
  quantity: fc.float({ min: Math.fround(1), max: Math.fround(1000), noNaN: true }),
  entryTime: fc.integer({ min: 1700000000000, max: 1800000000000 }),
  status: fc.constantFrom('open', 'hedged', 'expired') as fc.Arbitrary<Position['status']>,
});

/**
 * 生成有效的 PnLRecord 对象
 */
const pnlRecordArbitrary = fc.record({
  positionId: fc.uuid(),
  entryPrice: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
  exitPrice: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
  hedgePrice: fc.option(fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }), { nil: undefined }),
  theoreticalPnL: fc.float({ min: Math.fround(-1.0), max: Math.fround(1.0), noNaN: true }),
  holdTimeMs: fc.integer({ min: 0, max: 3600000 }),
  exitReason: fc.constantFrom('hedged', 'expired', 'manual') as fc.Arbitrary<PnLRecord['exitReason']>,
  timestamp: fc.integer({ min: 1700000000000, max: 1800000000000 }),
});

describe('Database Property Tests', () => {
  let db: SQLiteDatabase;

  beforeEach(() => {
    // 清理测试数据库
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
    if (existsSync(TEST_DB_PATH + '-wal')) {
      unlinkSync(TEST_DB_PATH + '-wal');
    }
    if (existsSync(TEST_DB_PATH + '-shm')) {
      unlinkSync(TEST_DB_PATH + '-shm');
    }
    
    db = new SQLiteDatabase({
      dbPath: TEST_DB_PATH,
      maxFileSize: 1073741824,
      flushInterval: 1000,
      batchSize: 100,
    });
    db.init();
  });

  afterEach(() => {
    db.close();
    // 清理测试数据库
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
    if (existsSync(TEST_DB_PATH + '-wal')) {
      unlinkSync(TEST_DB_PATH + '-wal');
    }
    if (existsSync(TEST_DB_PATH + '-shm')) {
      unlinkSync(TEST_DB_PATH + '-shm');
    }
  });

  /**
   * Property 10: 交易记录完整性
   * 
   * For any 执行的交易，生成的 Trade 记录应包含所有必要字段
   * (id, positionId, type, assetId, side, price, quantity, timestamp, reason)
   * 且所有字段值应非空
   */
  it('Property 10: Trade records should contain all required non-empty fields', () => {
    fc.assert(
      fc.property(tradeArbitrary, (trade) => {
        // 插入交易记录
        db.insertTrade(trade);
        
        // 读取所有交易记录
        const trades = db.getTrades();
        const retrieved = trades.find(t => t.id === trade.id);
        
        // 验证记录存在
        expect(retrieved).toBeDefined();
        
        if (retrieved) {
          // 验证所有必要字段非空
          expect(retrieved.id).toBeTruthy();
          expect(retrieved.positionId).toBeTruthy();
          expect(retrieved.type).toBeTruthy();
          expect(retrieved.assetId).toBeTruthy();
          expect(retrieved.side).toBeTruthy();
          expect(typeof retrieved.price).toBe('number');
          expect(typeof retrieved.quantity).toBe('number');
          expect(typeof retrieved.timestamp).toBe('number');
          expect(retrieved.reason).toBeTruthy();
          
          // 验证字段值与输入一致
          expect(retrieved.id).toBe(trade.id);
          expect(retrieved.positionId).toBe(trade.positionId);
          expect(retrieved.type).toBe(trade.type);
          expect(retrieved.assetId).toBe(trade.assetId);
          expect(retrieved.side).toBe(trade.side);
          expect(retrieved.price).toBeCloseTo(trade.price, 5);
          expect(retrieved.quantity).toBeCloseTo(trade.quantity, 5);
          expect(retrieved.timestamp).toBe(trade.timestamp);
          expect(retrieved.reason).toBe(trade.reason);
        }
        
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Position 记录完整性测试
   */
  it('Position records should contain all required fields and be retrievable', () => {
    fc.assert(
      fc.property(positionArbitrary, (position) => {
        // 插入持仓记录
        db.insertPosition(position);
        
        // 读取持仓记录
        const retrieved = db.getPosition(position.id);
        
        // 验证记录存在
        expect(retrieved).toBeDefined();
        
        if (retrieved) {
          // 验证所有必要字段
          expect(retrieved.id).toBe(position.id);
          expect(retrieved.assetId).toBe(position.assetId);
          expect(retrieved.symbol).toBe(position.symbol);
          expect(retrieved.side).toBe(position.side);
          expect(retrieved.entryPrice).toBeCloseTo(position.entryPrice, 5);
          expect(retrieved.quantity).toBeCloseTo(position.quantity, 5);
          expect(retrieved.entryTime).toBe(position.entryTime);
          expect(retrieved.status).toBe(position.status);
        }
        
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * PnL 记录完整性测试
   */
  it('PnL records should contain all required fields', () => {
    fc.assert(
      fc.property(pnlRecordArbitrary, (record) => {
        // 插入 PnL 记录
        db.insertPnLRecord(record);
        
        // 读取所有 PnL 记录
        const records = db.getPnLRecords();
        const retrieved = records.find(r => r.positionId === record.positionId);
        
        // 验证记录存在
        expect(retrieved).toBeDefined();
        
        if (retrieved) {
          // 验证必要字段
          expect(retrieved.positionId).toBe(record.positionId);
          expect(retrieved.entryPrice).toBeCloseTo(record.entryPrice, 5);
          expect(retrieved.exitPrice).toBeCloseTo(record.exitPrice, 5);
          expect(retrieved.theoreticalPnL).toBeCloseTo(record.theoreticalPnL, 5);
          expect(retrieved.holdTimeMs).toBe(record.holdTimeMs);
          expect(retrieved.exitReason).toBe(record.exitReason);
          expect(retrieved.timestamp).toBe(record.timestamp);
        }
        
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * 批量插入快照测试
   */
  it('Batch snapshot insertion should preserve all records', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            source: fc.constantFrom('polymarket', 'binance'),
            symbol: fc.string({ minLength: 1, maxLength: 20 }),
            assetId: fc.hexaString({ minLength: 10, maxLength: 64 }),
            bestBid: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
            bestAsk: fc.float({ min: Math.fround(0.01), max: Math.fround(1.0), noNaN: true }),
            bidSize: fc.float({ min: Math.fround(1), max: Math.fround(1000), noNaN: true }),
            askSize: fc.float({ min: Math.fround(1), max: Math.fround(1000), noNaN: true }),
            timestamp: fc.integer({ min: 1700000000000, max: 1800000000000 }),
            createdAt: fc.integer({ min: 1700000000000, max: 1800000000000 }),
          }),
          { minLength: 1, maxLength: 50 }
        ),
        (snapshots) => {
          const initialCount = db.getSnapshotCount();
          
          // 批量插入
          db.insertSnapshots(snapshots);
          
          // 验证记录数量增加
          const finalCount = db.getSnapshotCount();
          expect(finalCount).toBe(initialCount + snapshots.length);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
