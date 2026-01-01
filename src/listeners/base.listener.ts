/**
 * PolyPanic Bot - 监听器基类
 * 
 * 提供 WebSocket 连接管理的通用功能：
 * - 自动重连机制（指数退避）
 * - 心跳检测
 * - 事件发射
 * 
 * 金融逻辑：
 * - 市场数据的实时性至关重要，断线重连必须快速可靠
 * - 使用指数退避避免在网络问题时过度重试
 */

import { EventEmitter } from 'events';
import WebSocket from 'ws';
import type { MarketTick } from '../types';
import type { ILogger } from '../logger/logger';

/**
 * 监听器基础配置
 */
export interface BaseListenerConfig {
  wsUrl: string;
  reconnectInterval: number;
  maxReconnectAttempts: number;
}

/**
 * 监听器事件类型
 */
export interface ListenerEvents {
  tick: (tick: MarketTick) => void;
  connected: () => void;
  disconnected: (reason: string) => void;
  error: (error: Error) => void;
  reconnecting: (attempt: number) => void;
}

/**
 * 监听器接口
 */
export interface IMarketListener {
  connect(): Promise<void>;
  disconnect(): void;
  isConnected(): boolean;
  on<K extends keyof ListenerEvents>(event: K, handler: ListenerEvents[K]): void;
  off<K extends keyof ListenerEvents>(event: K, handler: ListenerEvents[K]): void;
}

/**
 * 监听器基类
 * 
 * 子类需要实现：
 * - handleMessage(): 处理接收到的消息
 * - getSubscribeMessage(): 获取订阅消息（可选）
 */
export abstract class BaseListener extends EventEmitter implements IMarketListener {
  protected ws: WebSocket | null = null;
  protected config: BaseListenerConfig;
  protected logger: ILogger;
  protected reconnectAttempts = 0;
  protected reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  protected pingTimer: ReturnType<typeof setInterval> | null = null;
  protected isManualDisconnect = false;
  protected lastMessageTime = 0;

  constructor(config: BaseListenerConfig, logger: ILogger) {
    super();
    this.config = config;
    this.logger = logger;
  }

  /**
   * 连接到 WebSocket 服务器
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        resolve();
        return;
      }

      this.isManualDisconnect = false;
      
      try {
        this.ws = new WebSocket(this.config.wsUrl);
        
        this.ws.on('open', () => {
          this.logger.info('WebSocket 连接成功', { url: this.config.wsUrl });
          this.reconnectAttempts = 0;
          this.lastMessageTime = Date.now();
          
          // 发送订阅消息
          const subscribeMsg = this.getSubscribeMessage();
          if (subscribeMsg && this.ws) {
            this.ws.send(JSON.stringify(subscribeMsg));
            this.logger.debug('发送订阅消息', { message: subscribeMsg });
          }
          
          // 启动心跳检测
          this.startPingTimer();
          
          this.emit('connected');
          resolve();
        });

        this.ws.on('message', (data: WebSocket.Data) => {
          this.lastMessageTime = Date.now();
          try {
            const message = JSON.parse(data.toString());
            this.handleMessage(message);
          } catch (error) {
            this.logger.warn('消息解析失败', { 
              data: data.toString().substring(0, 200),
              error: String(error)
            });
          }
        });

        this.ws.on('close', (code, reason) => {
          const reasonStr = reason?.toString() || 'Unknown';
          this.logger.warn('WebSocket 连接关闭', { code, reason: reasonStr });
          this.stopPingTimer();
          this.emit('disconnected', reasonStr);
          
          if (!this.isManualDisconnect) {
            this.scheduleReconnect();
          }
        });

        this.ws.on('error', (error) => {
          this.logger.error('WebSocket 错误', error);
          this.emit('error', error);
          
          // 如果还没连接成功就出错，reject promise
          if (this.ws?.readyState !== WebSocket.OPEN) {
            reject(error);
          }
        });

        this.ws.on('ping', () => {
          this.ws?.pong();
        });

        this.ws.on('pong', () => {
          this.lastMessageTime = Date.now();
        });

      } catch (error) {
        this.logger.error('创建 WebSocket 连接失败', error as Error);
        reject(error);
      }
    });
  }

  /**
   * 断开连接
   */
  disconnect(): void {
    this.isManualDisconnect = true;
    this.stopPingTimer();
    this.clearReconnectTimer();
    
    if (this.ws) {
      this.ws.close(1000, 'Manual disconnect');
      this.ws = null;
    }
    
    this.logger.info('WebSocket 已断开');
  }

  /**
   * 检查是否已连接
   */
  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * 发送消息
   */
  protected send(message: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      this.logger.warn('尝试发送消息但 WebSocket 未连接');
    }
  }

  /**
   * 安排重连
   */
  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.config.maxReconnectAttempts) {
      this.logger.error('达到最大重连次数，停止重连', undefined, {
        attempts: this.reconnectAttempts,
        maxAttempts: this.config.maxReconnectAttempts,
      });
      return;
    }

    this.reconnectAttempts++;
    
    // 指数退避：基础间隔 * 2^(尝试次数-1)，最大 30 秒
    const backoff = Math.min(
      this.config.reconnectInterval * Math.pow(2, this.reconnectAttempts - 1),
      30000
    );
    
    this.logger.info('准备重连', {
      attempt: this.reconnectAttempts,
      maxAttempts: this.config.maxReconnectAttempts,
      delayMs: backoff,
    });
    
    this.emit('reconnecting', this.reconnectAttempts);
    
    this.reconnectTimer = setTimeout(async () => {
      try {
        await this.connect();
      } catch (error) {
        this.logger.error('重连失败', error as Error);
        this.scheduleReconnect();
      }
    }, backoff);
  }

  /**
   * 清除重连定时器
   */
  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * 启动心跳检测
   */
  private startPingTimer(): void {
    this.stopPingTimer();
    
    // 每 30 秒发送一次 ping
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.ping();
        
        // 检查是否超过 60 秒没收到消息
        const timeSinceLastMessage = Date.now() - this.lastMessageTime;
        if (timeSinceLastMessage > 60000) {
          this.logger.warn('超过 60 秒未收到消息，主动断开重连');
          this.ws.close(4000, 'No message timeout');
        }
      }
    }, 30000);
  }

  /**
   * 停止心跳检测
   */
  private stopPingTimer(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  /**
   * 获取最后消息时间
   */
  getLastMessageTime(): number {
    return this.lastMessageTime;
  }

  /**
   * 处理接收到的消息 - 子类实现
   */
  protected abstract handleMessage(message: unknown): void;

  /**
   * 获取订阅消息 - 子类可选实现
   */
  protected getSubscribeMessage(): unknown | null {
    return null;
  }
}
