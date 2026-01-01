/**
 * PolyPanic Bot - 数据记录器
 * 
 * 高频记录市场数据到 SQLite 数据库
 * 支持批量写入、统计输出和文件轮转
 * 
 * 金融逻辑：
 * - 高频数据记录是回测和策略优化的基础
 * - 使用批量写入减少 I/O 开销，提高写入性能
 * - 定期输出统计信息便于监控数据采集状态
 */

import type { MarketTick, MarketSnapshot, RecorderStats } from '../types';
import type { DataRecorderConfig } from '../config/schema';
import type { ILogger } from '../logger/logger';
import { SQLiteDatabase, type IDatabase } from './db';

/**
 * 数据记录器接口
 */
export interface IDataRecorder {
  init(): Promise<void>;
  record(tick: MarketTick): void;
  flush(): Promise<void>;
  getStats(): RecorderStats;
  close(): Promise<void>;
}

/**
 * 数据记录器实现
 */
export class DataRecorder implements IDataRecorder {
  private config: DataRecorderConfig;
  private logger: ILogger;
  private db: IDatabase;
  
  // 写入缓冲区
  private buffer: MarketSnapshot[] = [];
  
  // 统计信息
  private totalRecords = 0;
  private recordsInLastSecond = 0;
  private lastFlushTime = Date.now();
  private lastStatsTime = Date.now();
  private recordsPerSecond = 0;
  
  // 定时器
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  
  // 文件轮转计数
  private fileRotationCount = 0;

  constructor(config: DataRecorderConfig, logger: ILogger) {
    this.config = config;
    this.logger = logger;
    this.db = new SQLiteDatabase(config);
  }

  /**
   * 初始化数据记录器
   */
  async init(): Promise<void> {
    // 初始化数据库
    this.db.init();
    this.logger.info('数据记录器初始化完成', { dbPath: this.config.dbPath });
    
    // 启动定时刷新
    this.startFlushTimer();
    
    // 启动统计输出
    this.startStatsTimer();
  }

  /**
   * 记录市场数据
   * 
   * 将 tick 数据转换为快照并添加到缓冲区
   * 当缓冲区达到阈值时自动刷新
   */
  record(tick: MarketTick): void {
    const snapshot: MarketSnapshot = {
      source: tick.source,
      symbol: tick.symbol,
      assetId: tick.assetId || '',
      bestBid: tick.bestBid,
      bestAsk: tick.bestAsk,
      bidSize: tick.bidSize || 0,
      askSize: tick.askSize || 0,
      timestamp: tick.timestamp,
      createdAt: Date.now(),
    };
    
    this.buffer.push(snapshot);
    this.recordsInLastSecond++;
    
    // 检查是否需要刷新
    if (this.buffer.length >= this.config.batchSize) {
      this.flushSync();
    }
  }

  /**
   * 同步刷新缓冲区到数据库
   */
  private flushSync(): void {
    if (this.buffer.length === 0) {
      return;
    }
    
    try {
      // 批量写入
      this.db.insertSnapshots(this.buffer);
      this.totalRecords += this.buffer.length;
      this.lastFlushTime = Date.now();
      
      this.logger.debug('数据刷新完成', {
        count: this.buffer.length,
        total: this.totalRecords,
      });
      
      // 清空缓冲区
      this.buffer = [];
      
      // 检查是否需要文件轮转
      this.checkFileRotation();
    } catch (error) {
      this.logger.error('数据刷新失败', error as Error);
    }
  }

  /**
   * 异步刷新缓冲区
   */
  async flush(): Promise<void> {
    this.flushSync();
  }

  /**
   * 获取统计信息
   */
  getStats(): RecorderStats {
    return {
      totalRecords: this.totalRecords,
      recordsPerSecond: this.recordsPerSecond,
      dbFileSize: this.db.getFileSize(),
      lastFlushTime: this.lastFlushTime,
    };
  }

  /**
   * 关闭数据记录器
   */
  async close(): Promise<void> {
    // 停止定时器
    this.stopFlushTimer();
    this.stopStatsTimer();
    
    // 刷新剩余数据
    await this.flush();
    
    // 关闭数据库
    this.db.close();
    
    this.logger.info('数据记录器已关闭', {
      totalRecords: this.totalRecords,
    });
  }

  /**
   * 启动定时刷新
   */
  private startFlushTimer(): void {
    this.flushTimer = setInterval(() => {
      this.flushSync();
    }, this.config.flushInterval);
  }

  /**
   * 停止定时刷新
   */
  private stopFlushTimer(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  /**
   * 启动统计输出
   * 每分钟输出一次统计信息
   */
  private startStatsTimer(): void {
    this.statsTimer = setInterval(() => {
      this.outputStats();
    }, 60000); // 每分钟
  }

  /**
   * 停止统计输出
   */
  private stopStatsTimer(): void {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  /**
   * 输出统计信息
   */
  private outputStats(): void {
    const now = Date.now();
    const elapsed = (now - this.lastStatsTime) / 1000;
    
    // 计算每秒记录数
    this.recordsPerSecond = elapsed > 0 ? this.recordsInLastSecond / elapsed : 0;
    
    const stats = this.getStats();
    
    this.logger.info('数据记录统计', {
      totalRecords: stats.totalRecords,
      recordsPerSecond: Math.round(this.recordsPerSecond * 100) / 100,
      dbFileSize: this.formatFileSize(stats.dbFileSize),
      bufferSize: this.buffer.length,
    });
    
    // 重置计数器
    this.recordsInLastSecond = 0;
    this.lastStatsTime = now;
  }

  /**
   * 检查文件轮转
   * 当文件大小超过阈值时，创建新的数据库文件
   */
  private checkFileRotation(): void {
    const fileSize = this.db.getFileSize();
    
    if (fileSize >= this.config.maxFileSize) {
      this.rotateFile();
    }
  }

  /**
   * 执行文件轮转
   */
  private rotateFile(): void {
    this.fileRotationCount++;
    
    // 关闭当前数据库
    this.db.close();
    
    // 生成新的文件名
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = this.config.dbPath.replace('.db', '');
    const newPath = `${basePath}_${timestamp}_${this.fileRotationCount}.db`;
    
    this.logger.info('数据库文件轮转', {
      oldPath: this.config.dbPath,
      newPath,
      rotationCount: this.fileRotationCount,
    });
    
    // 更新配置并重新初始化
    this.config = { ...this.config, dbPath: newPath };
    this.db = new SQLiteDatabase(this.config);
    this.db.init();
  }

  /**
   * 格式化文件大小
   */
  private formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  /**
   * 获取当前数据库路径
   */
  getDbPath(): string {
    return this.config.dbPath;
  }

  /**
   * 获取缓冲区大小
   */
  getBufferSize(): number {
    return this.buffer.length;
  }
}

/**
 * 创建数据记录器实例
 */
export function createDataRecorder(
  config: DataRecorderConfig,
  logger: ILogger
): DataRecorder {
  return new DataRecorder(config, logger);
}
