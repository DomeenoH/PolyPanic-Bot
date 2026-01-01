/**
 * PolyPanic Bot - SQLite 数据库封装
 * 
 * 提供高性能的数据库操作接口，支持批量写入和事务处理
 * 用于存储市场快照、交易记录和持仓数据
 */

import Database from 'better-sqlite3';
import type { MarketSnapshot, Trade, Position, PnLRecord } from '../types';
import type { DataRecorderConfig } from '../config/schema';
import { mkdirSync, existsSync, statSync } from 'fs';
import { dirname } from 'path';

/**
 * 数据库接口
 */
export interface IDatabase {
  init(): void;
  close(): void;
  
  // 市场快照操作
  insertSnapshot(snapshot: MarketSnapshot): void;
  insertSnapshots(snapshots: MarketSnapshot[]): void;
  getSnapshotCount(): number;
  
  // 交易记录操作
  insertTrade(trade: Trade): void;
  getTrades(): Trade[];
  getTradesByPosition(positionId: string): Trade[];
  
  // 持仓操作
  insertPosition(position: Position): void;
  updatePosition(position: Position): void;
  getPosition(id: string): Position | null;
  getOpenPositions(): Position[];
  
  // PnL 记录操作
  insertPnLRecord(record: PnLRecord): void;
  getPnLRecords(): PnLRecord[];
  
  // 工具方法
  getFileSize(): number;
  vacuum(): void;
}

/**
 * SQLite 数据库实现
 */
export class SQLiteDatabase implements IDatabase {
  private db: Database.Database | null = null;
  private dbPath: string;
  
  // 预编译语句缓存
  private stmtInsertSnapshot: Database.Statement | null = null;
  private stmtInsertTrade: Database.Statement | null = null;
  private stmtInsertPosition: Database.Statement | null = null;
  private stmtUpdatePosition: Database.Statement | null = null;
  private stmtInsertPnL: Database.Statement | null = null;

  constructor(config: DataRecorderConfig) {
    this.dbPath = config.dbPath;
  }

  /**
   * 初始化数据库
   * 创建表结构和索引
   */
  init(): void {
    // 确保目录存在
    const dir = dirname(this.dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    // 打开数据库连接
    this.db = new Database(this.dbPath);
    
    // 启用 WAL 模式提高写入性能
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('cache_size = 10000');
    
    // 创建表结构
    this.createTables();
    
    // 预编译常用语句
    this.prepareStatements();
  }

  /**
   * 创建数据库表
   */
  private createTables(): void {
    if (!this.db) throw new Error('Database not initialized');

    // 市场快照表 - 高频写入，用于回测
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS market_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        asset_id TEXT,
        best_bid REAL NOT NULL,
        best_ask REAL NOT NULL,
        bid_size REAL,
        ask_size REAL,
        last_price REAL,
        timestamp INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);

    // 创建索引优化查询
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_snapshots_source_timestamp 
        ON market_snapshots(source, timestamp)
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_snapshots_asset_timestamp 
        ON market_snapshots(asset_id, timestamp)
    `);

    // 交易记录表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY,
        position_id TEXT NOT NULL,
        type TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        side TEXT NOT NULL,
        price REAL NOT NULL,
        quantity REAL NOT NULL,
        timestamp INTEGER NOT NULL,
        reason TEXT,
        created_at INTEGER NOT NULL
      )
    `);

    // 持仓表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS positions (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        entry_price REAL NOT NULL,
        quantity REAL NOT NULL,
        entry_time INTEGER NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    // PnL 记录表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pnl_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        position_id TEXT NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        hedge_price REAL,
        theoretical_pnl REAL NOT NULL,
        hold_time_ms INTEGER NOT NULL,
        exit_reason TEXT NOT NULL,
        timestamp INTEGER NOT NULL
      )
    `);
  }

  /**
   * 预编译常用 SQL 语句
   */
  private prepareStatements(): void {
    if (!this.db) throw new Error('Database not initialized');

    this.stmtInsertSnapshot = this.db.prepare(`
      INSERT INTO market_snapshots 
        (source, symbol, asset_id, best_bid, best_ask, bid_size, ask_size, last_price, timestamp, created_at)
      VALUES 
        (@source, @symbol, @assetId, @bestBid, @bestAsk, @bidSize, @askSize, @lastPrice, @timestamp, @createdAt)
    `);

    this.stmtInsertTrade = this.db.prepare(`
      INSERT INTO trades 
        (id, position_id, type, asset_id, side, price, quantity, timestamp, reason, created_at)
      VALUES 
        (@id, @positionId, @type, @assetId, @side, @price, @quantity, @timestamp, @reason, @createdAt)
    `);

    this.stmtInsertPosition = this.db.prepare(`
      INSERT INTO positions 
        (id, asset_id, symbol, side, entry_price, quantity, entry_time, status, updated_at)
      VALUES 
        (@id, @assetId, @symbol, @side, @entryPrice, @quantity, @entryTime, @status, @updatedAt)
    `);

    this.stmtUpdatePosition = this.db.prepare(`
      UPDATE positions SET status = @status, updated_at = @updatedAt WHERE id = @id
    `);

    this.stmtInsertPnL = this.db.prepare(`
      INSERT INTO pnl_records 
        (position_id, entry_price, exit_price, hedge_price, theoretical_pnl, hold_time_ms, exit_reason, timestamp)
      VALUES 
        (@positionId, @entryPrice, @exitPrice, @hedgePrice, @theoreticalPnL, @holdTimeMs, @exitReason, @timestamp)
    `);
  }

  /**
   * 关闭数据库连接
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  /**
   * 插入单条市场快照
   */
  insertSnapshot(snapshot: MarketSnapshot): void {
    if (!this.stmtInsertSnapshot) throw new Error('Database not initialized');
    
    this.stmtInsertSnapshot.run({
      source: snapshot.source,
      symbol: snapshot.symbol,
      assetId: snapshot.assetId,
      bestBid: snapshot.bestBid,
      bestAsk: snapshot.bestAsk,
      bidSize: snapshot.bidSize ?? null,
      askSize: snapshot.askSize ?? null,
      lastPrice: null,
      timestamp: snapshot.timestamp,
      createdAt: snapshot.createdAt,
    });
  }

  /**
   * 批量插入市场快照 - 使用事务提高性能
   */
  insertSnapshots(snapshots: MarketSnapshot[]): void {
    if (!this.db || !this.stmtInsertSnapshot) throw new Error('Database not initialized');
    if (snapshots.length === 0) return;

    const insertMany = this.db.transaction((items: MarketSnapshot[]) => {
      for (const snapshot of items) {
        this.stmtInsertSnapshot!.run({
          source: snapshot.source,
          symbol: snapshot.symbol,
          assetId: snapshot.assetId,
          bestBid: snapshot.bestBid,
          bestAsk: snapshot.bestAsk,
          bidSize: snapshot.bidSize ?? null,
          askSize: snapshot.askSize ?? null,
          lastPrice: null,
          timestamp: snapshot.timestamp,
          createdAt: snapshot.createdAt,
        });
      }
    });

    insertMany(snapshots);
  }

  /**
   * 获取快照总数
   */
  getSnapshotCount(): number {
    if (!this.db) throw new Error('Database not initialized');
    const result = this.db.prepare('SELECT COUNT(*) as count FROM market_snapshots').get() as { count: number };
    return result.count;
  }

  /**
   * 插入交易记录
   */
  insertTrade(trade: Trade): void {
    if (!this.stmtInsertTrade) throw new Error('Database not initialized');
    
    this.stmtInsertTrade.run({
      id: trade.id,
      positionId: trade.positionId,
      type: trade.type,
      assetId: trade.assetId,
      side: trade.side,
      price: trade.price,
      quantity: trade.quantity,
      timestamp: trade.timestamp,
      reason: trade.reason,
      createdAt: Date.now(),
    });
  }

  /**
   * 获取所有交易记录
   */
  getTrades(): Trade[] {
    if (!this.db) throw new Error('Database not initialized');
    
    const rows = this.db.prepare(`
      SELECT id, position_id, type, asset_id, side, price, quantity, timestamp, reason
      FROM trades ORDER BY timestamp DESC
    `).all() as Array<{
      id: string;
      position_id: string;
      type: string;
      asset_id: string;
      side: string;
      price: number;
      quantity: number;
      timestamp: number;
      reason: string;
    }>;

    return rows.map(row => ({
      id: row.id,
      positionId: row.position_id,
      type: row.type as Trade['type'],
      assetId: row.asset_id,
      side: row.side as Trade['side'],
      price: row.price,
      quantity: row.quantity,
      timestamp: row.timestamp,
      reason: row.reason,
    }));
  }

  /**
   * 获取指定持仓的交易记录
   */
  getTradesByPosition(positionId: string): Trade[] {
    if (!this.db) throw new Error('Database not initialized');
    
    const rows = this.db.prepare(`
      SELECT id, position_id, type, asset_id, side, price, quantity, timestamp, reason
      FROM trades WHERE position_id = ? ORDER BY timestamp ASC
    `).all(positionId) as Array<{
      id: string;
      position_id: string;
      type: string;
      asset_id: string;
      side: string;
      price: number;
      quantity: number;
      timestamp: number;
      reason: string;
    }>;

    return rows.map(row => ({
      id: row.id,
      positionId: row.position_id,
      type: row.type as Trade['type'],
      assetId: row.asset_id,
      side: row.side as Trade['side'],
      price: row.price,
      quantity: row.quantity,
      timestamp: row.timestamp,
      reason: row.reason,
    }));
  }

  /**
   * 插入持仓记录
   */
  insertPosition(position: Position): void {
    if (!this.stmtInsertPosition) throw new Error('Database not initialized');
    
    this.stmtInsertPosition.run({
      id: position.id,
      assetId: position.assetId,
      symbol: position.symbol,
      side: position.side,
      entryPrice: position.entryPrice,
      quantity: position.quantity,
      entryTime: position.entryTime,
      status: position.status,
      updatedAt: Date.now(),
    });
  }

  /**
   * 更新持仓状态
   */
  updatePosition(position: Position): void {
    if (!this.stmtUpdatePosition) throw new Error('Database not initialized');
    
    this.stmtUpdatePosition.run({
      id: position.id,
      status: position.status,
      updatedAt: Date.now(),
    });
  }

  /**
   * 获取指定持仓
   */
  getPosition(id: string): Position | null {
    if (!this.db) throw new Error('Database not initialized');
    
    const row = this.db.prepare(`
      SELECT id, asset_id, symbol, side, entry_price, quantity, entry_time, status
      FROM positions WHERE id = ?
    `).get(id) as {
      id: string;
      asset_id: string;
      symbol: string;
      side: string;
      entry_price: number;
      quantity: number;
      entry_time: number;
      status: string;
    } | undefined;

    if (!row) return null;

    return {
      id: row.id,
      assetId: row.asset_id,
      symbol: row.symbol,
      side: row.side as Position['side'],
      entryPrice: row.entry_price,
      quantity: row.quantity,
      entryTime: row.entry_time,
      status: row.status as Position['status'],
    };
  }

  /**
   * 获取所有开放持仓
   */
  getOpenPositions(): Position[] {
    if (!this.db) throw new Error('Database not initialized');
    
    const rows = this.db.prepare(`
      SELECT id, asset_id, symbol, side, entry_price, quantity, entry_time, status
      FROM positions WHERE status = 'open' ORDER BY entry_time ASC
    `).all() as Array<{
      id: string;
      asset_id: string;
      symbol: string;
      side: string;
      entry_price: number;
      quantity: number;
      entry_time: number;
      status: string;
    }>;

    return rows.map(row => ({
      id: row.id,
      assetId: row.asset_id,
      symbol: row.symbol,
      side: row.side as Position['side'],
      entryPrice: row.entry_price,
      quantity: row.quantity,
      entryTime: row.entry_time,
      status: row.status as Position['status'],
    }));
  }

  /**
   * 插入 PnL 记录
   */
  insertPnLRecord(record: PnLRecord): void {
    if (!this.stmtInsertPnL) throw new Error('Database not initialized');
    
    this.stmtInsertPnL.run({
      positionId: record.positionId,
      entryPrice: record.entryPrice,
      exitPrice: record.exitPrice,
      hedgePrice: record.hedgePrice ?? null,
      theoreticalPnL: record.theoreticalPnL,
      holdTimeMs: record.holdTimeMs,
      exitReason: record.exitReason,
      timestamp: record.timestamp,
    });
  }

  /**
   * 获取所有 PnL 记录
   */
  getPnLRecords(): PnLRecord[] {
    if (!this.db) throw new Error('Database not initialized');
    
    const rows = this.db.prepare(`
      SELECT position_id, entry_price, exit_price, hedge_price, theoretical_pnl, hold_time_ms, exit_reason, timestamp
      FROM pnl_records ORDER BY timestamp DESC
    `).all() as Array<{
      position_id: string;
      entry_price: number;
      exit_price: number;
      hedge_price: number | null;
      theoretical_pnl: number;
      hold_time_ms: number;
      exit_reason: string;
      timestamp: number;
    }>;

    return rows.map(row => ({
      positionId: row.position_id,
      entryPrice: row.entry_price,
      exitPrice: row.exit_price,
      hedgePrice: row.hedge_price ?? undefined,
      theoreticalPnL: row.theoretical_pnl,
      holdTimeMs: row.hold_time_ms,
      exitReason: row.exit_reason as PnLRecord['exitReason'],
      timestamp: row.timestamp,
    }));
  }

  /**
   * 获取数据库文件大小
   */
  getFileSize(): number {
    try {
      const stats = statSync(this.dbPath);
      return stats.size;
    } catch {
      return 0;
    }
  }

  /**
   * 执行 VACUUM 压缩数据库
   */
  vacuum(): void {
    if (!this.db) throw new Error('Database not initialized');
    this.db.exec('VACUUM');
  }
}
