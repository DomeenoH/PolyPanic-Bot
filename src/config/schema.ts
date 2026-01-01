/**
 * PolyPanic Bot - 配置类型定义
 * 
 * 定义所有模块的配置结构和默认值
 */

import type { LogLevel } from '../types';

// ============================================
// 监听器配置
// ============================================

/**
 * Polymarket WebSocket 监听器配置
 */
export interface PolymarketListenerConfig {
  wsUrl: string;                    // WebSocket URL
  assetIds: string[];               // 要订阅的 asset IDs
  reconnectInterval: number;        // 重连间隔 (ms)
  maxReconnectAttempts: number;     // 最大重连次数
}

/**
 * Binance WebSocket 监听器配置
 */
export interface BinanceListenerConfig {
  wsUrl: string;                    // WebSocket URL
  symbol: string;                   // 交易对符号
  reconnectInterval: number;        // 重连间隔 (ms)
  maxReconnectAttempts: number;     // 最大重连次数
}

// ============================================
// 策略配置
// ============================================

/**
 * 策略引擎配置
 */
export interface StrategyConfig {
  // Leg 1 参数 - 恐慌检测
  panicWindowMs: number;            // 恐慌检测时间窗口 (ms)
  panicThreshold: number;           // 价格跌幅阈值 (%)
  minDropAmount: number;            // 最小跌幅绝对值
  
  // Leg 2 参数 - 对冲退出
  hedgeThreshold: number;           // 对冲阈值 (如 0.98 表示 2% 利润)
  maxHoldTime: number;              // 最大持仓时间 (ms)
  
  // 通用参数
  cooldownMs: number;               // 信号冷却时间 (ms)
}

/**
 * 风控配置
 */
export interface RiskControllerConfig {
  windowSize: number;               // 滑动窗口大小 (ms)
  maxBinanceVolatility: number;     // Binance 最大允许波动率 (%)
  maxDataLatency: number;           // 最大数据延迟 (ms)
}

// ============================================
// 订单管理配置
// ============================================

/**
 * 订单管理器配置
 */
export interface OrderManagerConfig {
  initialBalance: number;           // 初始虚拟资金
  maxPositionSize: number;          // 单笔最大仓位
  maxOpenPositions: number;         // 最大同时持仓数
}

/**
 * 订单配置（用于 OrderManager 构造）
 */
export interface OrderConfig {
  initialBalance: number;           // 初始虚拟资金
  positionSize: number;             // 单笔仓位大小
}

// ============================================
// 数据记录配置
// ============================================

/**
 * 数据记录器配置
 */
export interface DataRecorderConfig {
  dbPath: string;                   // SQLite 文件路径
  maxFileSize: number;              // 最大文件大小 (bytes)
  flushInterval: number;            // 批量写入间隔 (ms)
  batchSize: number;                // 批量写入数量
}

// ============================================
// 通知配置
// ============================================

/**
 * Telegram 通知配置
 */
export interface TelegramConfig {
  botToken: string;                 // Bot Token
  chatId: string;                   // Chat ID
  enabled: boolean;                 // 是否启用
  maxRetries: number;               // 最大重试次数
  retryDelay: number;               // 重试延迟 (ms)
}

// ============================================
// 日志配置
// ============================================

/**
 * 日志配置
 */
export interface LoggerConfig {
  level: LogLevel;                  // 日志级别
  outputFile?: string;              // 可选文件输出
  jsonFormat: boolean;              // 是否 JSON 格式
  includeTimestamp: boolean;        // 是否包含时间戳
}

// ============================================
// 主配置
// ============================================

/**
 * 应用运行模式
 */
export type AppMode = 'recorder' | 'paper_trading' | 'both';

/**
 * 应用主配置
 */
export interface AppConfig {
  mode: AppMode;
  
  polymarket: PolymarketListenerConfig;
  binance: BinanceListenerConfig;
  
  strategy: StrategyConfig;
  risk: RiskControllerConfig;
  order: OrderManagerConfig;
  
  recorder: DataRecorderConfig;
  telegram: TelegramConfig;
  logger: LoggerConfig;
}

/**
 * 默认配置
 */
export const DEFAULT_CONFIG: AppConfig = {
  mode: 'both',
  
  polymarket: {
    wsUrl: 'wss://ws-subscriptions-clob.polymarket.com/ws/market',
    assetIds: [],
    reconnectInterval: 5000,
    maxReconnectAttempts: 10,
  },
  
  binance: {
    wsUrl: 'wss://fstream.binance.com/ws/btcusdt@aggTrade',
    symbol: 'BTCUSDT',
    reconnectInterval: 5000,
    maxReconnectAttempts: 10,
  },
  
  strategy: {
    panicWindowMs: 3000,            // 3 秒窗口
    panicThreshold: 15,             // 15% 跌幅
    minDropAmount: 0.05,            // 最小 0.05 绝对跌幅
    hedgeThreshold: 0.98,           // 2% 利润阈值
    maxHoldTime: 300000,            // 5 分钟最大持仓
    cooldownMs: 5000,               // 5 秒冷却
  },
  
  risk: {
    windowSize: 3000,               // 3 秒窗口
    maxBinanceVolatility: 1.0,      // 1% 最大波动
    maxDataLatency: 2000,           // 2 秒最大延迟
  },
  
  order: {
    initialBalance: 10000,          // 10000 USDC 初始资金
    maxPositionSize: 100,           // 单笔最大 100 USDC
    maxOpenPositions: 5,            // 最多 5 个持仓
  },
  
  recorder: {
    dbPath: './data/polypanic.db',
    maxFileSize: 1073741824,        // 1GB
    flushInterval: 1000,            // 1 秒刷新
    batchSize: 100,                 // 100 条批量写入
  },
  
  telegram: {
    botToken: '',
    chatId: '',
    enabled: false,
    maxRetries: 3,
    retryDelay: 1000,
  },
  
  logger: {
    level: 'INFO',
    jsonFormat: false,
    includeTimestamp: true,
  },
};
