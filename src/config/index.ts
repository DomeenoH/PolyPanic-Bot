/**
 * PolyPanic Bot - 配置加载器
 * 
 * 支持从环境变量和配置文件加载配置
 * 环境变量优先级高于配置文件
 */

import { config as dotenvConfig } from 'dotenv';
import type { AppConfig, AppMode } from './schema';
import { DEFAULT_CONFIG } from './schema';
import type { LogLevel } from '../types';

// 加载 .env 文件
dotenvConfig();

/**
 * 从环境变量获取字符串值
 */
function getEnvString(key: string, defaultValue: string): string {
  return process.env[key] ?? defaultValue;
}

/**
 * 从环境变量获取数字值
 */
function getEnvNumber(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (value === undefined) return defaultValue;
  const parsed = parseFloat(value);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * 从环境变量获取布尔值
 */
function getEnvBoolean(key: string, defaultValue: boolean): boolean {
  const value = process.env[key];
  if (value === undefined) return defaultValue;
  return value.toLowerCase() === 'true' || value === '1';
}

/**
 * 从环境变量获取字符串数组
 */
function getEnvStringArray(key: string, defaultValue: string[]): string[] {
  const value = process.env[key];
  if (!value) return defaultValue;
  return value.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

/**
 * 验证运行模式
 */
function validateAppMode(mode: string): AppMode {
  const validModes: AppMode[] = ['recorder', 'paper_trading', 'both'];
  if (validModes.includes(mode as AppMode)) {
    return mode as AppMode;
  }
  return 'both';
}

/**
 * 验证日志级别
 */
function validateLogLevel(level: string): LogLevel {
  const validLevels: LogLevel[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
  const upperLevel = level.toUpperCase() as LogLevel;
  if (validLevels.includes(upperLevel)) {
    return upperLevel;
  }
  return 'INFO';
}

/**
 * 加载配置
 * 
 * 优先级: 环境变量 > 默认配置
 */
export function loadConfig(): AppConfig {
  return {
    mode: validateAppMode(getEnvString('APP_MODE', DEFAULT_CONFIG.mode)),
    
    polymarket: {
      wsUrl: getEnvString('POLYMARKET_WS_URL', DEFAULT_CONFIG.polymarket.wsUrl),
      assetIds: getEnvStringArray('POLYMARKET_ASSET_IDS', DEFAULT_CONFIG.polymarket.assetIds),
      reconnectInterval: getEnvNumber('POLYMARKET_RECONNECT_INTERVAL', DEFAULT_CONFIG.polymarket.reconnectInterval),
      maxReconnectAttempts: getEnvNumber('POLYMARKET_MAX_RECONNECT_ATTEMPTS', DEFAULT_CONFIG.polymarket.maxReconnectAttempts),
    },
    
    binance: {
      wsUrl: getEnvString('BINANCE_WS_URL', DEFAULT_CONFIG.binance.wsUrl),
      symbol: getEnvString('BINANCE_SYMBOL', DEFAULT_CONFIG.binance.symbol),
      reconnectInterval: getEnvNumber('BINANCE_RECONNECT_INTERVAL', DEFAULT_CONFIG.binance.reconnectInterval),
      maxReconnectAttempts: getEnvNumber('BINANCE_MAX_RECONNECT_ATTEMPTS', DEFAULT_CONFIG.binance.maxReconnectAttempts),
    },
    
    strategy: {
      panicWindowMs: getEnvNumber('STRATEGY_PANIC_WINDOW_MS', DEFAULT_CONFIG.strategy.panicWindowMs),
      panicThreshold: getEnvNumber('STRATEGY_PANIC_THRESHOLD', DEFAULT_CONFIG.strategy.panicThreshold),
      minDropAmount: getEnvNumber('STRATEGY_MIN_DROP_AMOUNT', DEFAULT_CONFIG.strategy.minDropAmount),
      hedgeThreshold: getEnvNumber('STRATEGY_HEDGE_THRESHOLD', DEFAULT_CONFIG.strategy.hedgeThreshold),
      maxHoldTime: getEnvNumber('STRATEGY_MAX_HOLD_TIME', DEFAULT_CONFIG.strategy.maxHoldTime),
      cooldownMs: getEnvNumber('STRATEGY_COOLDOWN_MS', DEFAULT_CONFIG.strategy.cooldownMs),
    },
    
    risk: {
      windowSize: getEnvNumber('RISK_WINDOW_SIZE', DEFAULT_CONFIG.risk.windowSize),
      maxBinanceVolatility: getEnvNumber('RISK_MAX_BINANCE_VOLATILITY', DEFAULT_CONFIG.risk.maxBinanceVolatility),
      maxDataLatency: getEnvNumber('RISK_MAX_DATA_LATENCY', DEFAULT_CONFIG.risk.maxDataLatency),
    },
    
    order: {
      initialBalance: getEnvNumber('ORDER_INITIAL_BALANCE', DEFAULT_CONFIG.order.initialBalance),
      maxPositionSize: getEnvNumber('ORDER_MAX_POSITION_SIZE', DEFAULT_CONFIG.order.maxPositionSize),
      maxOpenPositions: getEnvNumber('ORDER_MAX_OPEN_POSITIONS', DEFAULT_CONFIG.order.maxOpenPositions),
    },
    
    recorder: {
      dbPath: getEnvString('RECORDER_DB_PATH', DEFAULT_CONFIG.recorder.dbPath),
      maxFileSize: getEnvNumber('RECORDER_MAX_FILE_SIZE', DEFAULT_CONFIG.recorder.maxFileSize),
      flushInterval: getEnvNumber('RECORDER_FLUSH_INTERVAL', DEFAULT_CONFIG.recorder.flushInterval),
      batchSize: getEnvNumber('RECORDER_BATCH_SIZE', DEFAULT_CONFIG.recorder.batchSize),
    },
    
    telegram: {
      botToken: getEnvString('TELEGRAM_BOT_TOKEN', DEFAULT_CONFIG.telegram.botToken),
      chatId: getEnvString('TELEGRAM_CHAT_ID', DEFAULT_CONFIG.telegram.chatId),
      enabled: getEnvBoolean('TELEGRAM_ENABLED', DEFAULT_CONFIG.telegram.enabled),
      maxRetries: getEnvNumber('TELEGRAM_MAX_RETRIES', DEFAULT_CONFIG.telegram.maxRetries),
      retryDelay: getEnvNumber('TELEGRAM_RETRY_DELAY', DEFAULT_CONFIG.telegram.retryDelay),
    },
    
    logger: {
      level: validateLogLevel(getEnvString('LOG_LEVEL', DEFAULT_CONFIG.logger.level)),
      outputFile: process.env['LOG_OUTPUT_FILE'],
      jsonFormat: getEnvBoolean('LOG_JSON_FORMAT', DEFAULT_CONFIG.logger.jsonFormat),
      includeTimestamp: getEnvBoolean('LOG_INCLUDE_TIMESTAMP', DEFAULT_CONFIG.logger.includeTimestamp),
    },
  };
}

// 导出类型和默认配置
export * from './schema';
