/**
 * PolyPanic Bot - Telegram 通知器
 * 
 * 负责发送交易信号和系统通知到 Telegram：
 * - 恐慌机会通知
 * - 对冲完成通知
 * - 持仓超时通知
 * - 系统告警
 * 
 * 支持重试机制和消息格式化
 */

import type { NotificationMessage, PanicEvent, HedgeSignal, Position, PnLRecord } from '../types';
import type { TelegramConfig } from '../config/schema';
import type { ILogger } from '../logger/logger';

/**
 * Telegram 通知器接口
 */
export interface ITelegramNotifier {
  sendMessage(message: string): Promise<boolean>;
  notifyPanicOpportunity(event: PanicEvent): Promise<boolean>;
  notifyHedgeComplete(signal: HedgeSignal, pnl: PnLRecord): Promise<boolean>;
  notifyPositionExpired(position: Position, pnl: PnLRecord): Promise<boolean>;
  notifySystemAlert(title: string, body: string): Promise<boolean>;
  isEnabled(): boolean;
}

/**
 * Telegram 通知器实现
 */
export class TelegramNotifier implements ITelegramNotifier {
  private config: TelegramConfig;
  private logger: ILogger;
  private apiUrl: string;

  constructor(config: TelegramConfig, logger: ILogger) {
    this.config = config;
    this.logger = logger;
    this.apiUrl = `https://api.telegram.org/bot${config.botToken}/sendMessage`;
  }

  /**
   * 检查是否启用
   */
  isEnabled(): boolean {
    return this.config.enabled && !!this.config.botToken && !!this.config.chatId;
  }

  /**
   * 发送消息（带重试）
   */
  async sendMessage(message: string): Promise<boolean> {
    if (!this.isEnabled()) {
      this.logger.debug('Telegram 通知未启用');
      return false;
    }

    let lastError: Error | null = null;
    
    for (let attempt = 1; attempt <= this.config.maxRetries; attempt++) {
      try {
        const response = await fetch(this.apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            chat_id: this.config.chatId,
            text: message,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        });

        if (response.ok) {
          this.logger.debug('Telegram 消息发送成功');
          return true;
        }

        const errorData = await response.json().catch(() => ({}));
        lastError = new Error(`Telegram API error: ${response.status} - ${JSON.stringify(errorData)}`);
        
        this.logger.warn(`Telegram 发送失败 (尝试 ${attempt}/${this.config.maxRetries})`, {
          status: response.status,
          error: errorData,
        });

      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        this.logger.warn(`Telegram 发送异常 (尝试 ${attempt}/${this.config.maxRetries})`, {
          error: lastError.message,
        });
      }

      // 等待后重试
      if (attempt < this.config.maxRetries) {
        await this.delay(this.config.retryDelay * attempt);
      }
    }

    this.logger.error('Telegram 消息发送最终失败', { error: lastError?.message });
    return false;
  }

  /**
   * 通知恐慌机会
   */
  async notifyPanicOpportunity(event: PanicEvent): Promise<boolean> {
    const emoji = event.riskCheck.passed ? '🚨' : '⚠️';
    const status = event.riskCheck.passed ? '✅ 风控通过' : `❌ 风控拒绝: ${event.riskCheck.reason}`;
    
    const message = `
${emoji} <b>恐慌信号检测</b>

📊 <b>市场:</b> ${event.symbol}
📈 <b>方向:</b> ${event.side}
💰 <b>价格:</b> ${event.priceFrom.toFixed(4)} → ${event.priceTo.toFixed(4)}
📉 <b>跌幅:</b> ${event.dropPercent.toFixed(2)}%
⏱ <b>窗口:</b> ${event.windowMs}ms

🛡 <b>风控状态:</b> ${status}
📊 <b>Binance 波动:</b> ${event.riskCheck.binanceVolatility.toFixed(2)}%

⏰ ${new Date(event.timestamp).toLocaleString()}
`.trim();

    return this.sendMessage(message);
  }

  /**
   * 通知对冲完成
   */
  async notifyHedgeComplete(signal: HedgeSignal, pnl: PnLRecord): Promise<boolean> {
    const profitEmoji = pnl.theoreticalPnL >= 0 ? '💰' : '📉';
    const profitSign = pnl.theoreticalPnL >= 0 ? '+' : '';
    
    const message = `
${profitEmoji} <b>对冲完成</b>

📊 <b>入场价:</b> ${signal.entryPrice.toFixed(4)}
📊 <b>对冲价:</b> ${signal.oppositeAsk.toFixed(4)}
💵 <b>总成本:</b> ${signal.totalCost.toFixed(4)}

💰 <b>理论 PnL:</b> ${profitSign}${pnl.theoreticalPnL.toFixed(4)}
📈 <b>收益率:</b> ${profitSign}${((1.0 - signal.totalCost) * 100).toFixed(2)}%
⏱ <b>持仓时间:</b> ${this.formatDuration(signal.holdTimeMs)}

⏰ ${new Date(signal.timestamp).toLocaleString()}
`.trim();

    return this.sendMessage(message);
  }

  /**
   * 通知持仓超时
   */
  async notifyPositionExpired(position: Position, pnl: PnLRecord): Promise<boolean> {
    const profitEmoji = pnl.theoreticalPnL >= 0 ? '💰' : '📉';
    const profitSign = pnl.theoreticalPnL >= 0 ? '+' : '';
    
    const message = `
⏰ <b>持仓超时平仓</b>

📊 <b>市场:</b> ${position.symbol}
📈 <b>方向:</b> ${position.side}
💰 <b>入场价:</b> ${position.entryPrice.toFixed(4)}
💰 <b>退出价:</b> ${pnl.exitPrice.toFixed(4)}
📦 <b>数量:</b> ${position.quantity}

${profitEmoji} <b>理论 PnL:</b> ${profitSign}${pnl.theoreticalPnL.toFixed(4)}
⏱ <b>持仓时间:</b> ${this.formatDuration(pnl.holdTimeMs)}

⏰ ${new Date(pnl.timestamp).toLocaleString()}
`.trim();

    return this.sendMessage(message);
  }

  /**
   * 通知系统告警
   */
  async notifySystemAlert(title: string, body: string): Promise<boolean> {
    const message = `
🔔 <b>${title}</b>

${body}

⏰ ${new Date().toLocaleString()}
`.trim();

    return this.sendMessage(message);
  }

  /**
   * 格式化持续时间
   */
  private formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    if (ms < 3600000) return `${(ms / 60000).toFixed(1)}m`;
    return `${(ms / 3600000).toFixed(1)}h`;
  }

  /**
   * 延迟函数
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * 创建 Telegram 通知器实例
 */
export function createTelegramNotifier(config: TelegramConfig, logger: ILogger): TelegramNotifier {
  return new TelegramNotifier(config, logger);
}
