/**
 * PolyPanic Bot - 日志模块
 * 
 * 统一日志输出，支持多级别和结构化日志
 */

import type { LogLevel } from '../types';
import type { LoggerConfig } from '../config/schema';

/**
 * 日志级别优先级映射
 */
const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

/**
 * 日志级别颜色映射 (ANSI)
 */
const LOG_LEVEL_COLORS: Record<LogLevel, string> = {
  DEBUG: '\x1b[36m',  // Cyan
  INFO: '\x1b[32m',   // Green
  WARN: '\x1b[33m',   // Yellow
  ERROR: '\x1b[31m',  // Red
};

const RESET_COLOR = '\x1b[0m';

/**
 * 日志接口
 */
export interface ILogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, error?: Error, meta?: Record<string, unknown>): void;
}

/**
 * 日志模块实现
 */
export class Logger implements ILogger {
  private config: LoggerConfig;
  private minPriority: number;

  constructor(config: LoggerConfig) {
    this.config = config;
    this.minPriority = LOG_LEVEL_PRIORITY[config.level];
  }

  /**
   * 检查是否应该输出该级别的日志
   */
  private shouldLog(level: LogLevel): boolean {
    return LOG_LEVEL_PRIORITY[level] >= this.minPriority;
  }

  /**
   * 格式化时间戳
   */
  private formatTimestamp(): string {
    return new Date().toISOString();
  }

  /**
   * 格式化日志消息
   */
  private formatMessage(
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
    error?: Error
  ): string {
    if (this.config.jsonFormat) {
      // JSON 格式输出
      const logObject: Record<string, unknown> = {
        level,
        message,
        ...(this.config.includeTimestamp && { timestamp: this.formatTimestamp() }),
        ...(meta && { meta }),
        ...(error && {
          error: {
            name: error.name,
            message: error.message,
            stack: error.stack,
          },
        }),
      };
      return JSON.stringify(logObject);
    }

    // 文本格式输出
    const parts: string[] = [];
    
    if (this.config.includeTimestamp) {
      parts.push(`[${this.formatTimestamp()}]`);
    }
    
    const color = LOG_LEVEL_COLORS[level];
    parts.push(`${color}[${level}]${RESET_COLOR}`);
    parts.push(message);
    
    if (meta && Object.keys(meta).length > 0) {
      parts.push(JSON.stringify(meta));
    }
    
    if (error) {
      parts.push(`\n  Error: ${error.message}`);
      if (error.stack) {
        parts.push(`\n  Stack: ${error.stack}`);
      }
    }
    
    return parts.join(' ');
  }

  /**
   * 输出日志
   */
  private log(
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
    error?: Error
  ): void {
    if (!this.shouldLog(level)) return;

    const formattedMessage = this.formatMessage(level, message, meta, error);
    
    // 输出到控制台
    switch (level) {
      case 'ERROR':
        console.error(formattedMessage);
        break;
      case 'WARN':
        console.warn(formattedMessage);
        break;
      default:
        console.log(formattedMessage);
    }
    
    // TODO: 如果配置了文件输出，写入文件
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.log('DEBUG', message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log('INFO', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log('WARN', message, meta);
  }

  error(message: string, error?: Error, meta?: Record<string, unknown>): void {
    this.log('ERROR', message, meta, error);
  }
}

/**
 * 创建默认日志实例
 */
export function createLogger(config?: Partial<LoggerConfig>): Logger {
  const defaultConfig: LoggerConfig = {
    level: 'INFO',
    jsonFormat: false,
    includeTimestamp: true,
  };
  
  return new Logger({ ...defaultConfig, ...config });
}
