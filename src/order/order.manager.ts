/**
 * PolyPanic Bot - 订单管理器
 * 
 * 负责模拟交易执行和账户管理：
 * - 虚拟账户余额管理
 * - 持仓跟踪和管理
 * - 模拟买入/卖出执行
 * - PnL 计算和记录
 * 
 * 金融逻辑：
 * - 买入时扣除 price * quantity 的资金
 * - 对冲完成时，理论收益 = 1.0 - (entryPrice + hedgePrice)
 * - 资金守恒：初始余额 = 当前余额 + 持仓价值 + 已实现 PnL
 */

import { EventEmitter } from 'events';
import type { 
  Position, 
  Trade, 
  PnLRecord, 
  AccountState,
  PanicEvent,
  HedgeSignal 
} from '../types';
import type { OrderConfig } from '../config/schema';
import type { ILogger } from '../logger/logger';

/**
 * 订单管理器接口
 */
export interface IOrderManager {
  getAccountState(): AccountState;
  getPosition(positionId: string): Position | undefined;
  getOpenPositions(): Position[];
  getAllTrades(): Trade[];
  getPnLRecords(): PnLRecord[];
  executePanicEntry(event: PanicEvent): Position | null;
  executeHedge(signal: HedgeSignal): PnLRecord | null;
  executeForceClose(position: Position, currentPrice: number): PnLRecord | null;
  on(event: 'trade', handler: (trade: Trade) => void): void;
  on(event: 'pnl', handler: (record: PnLRecord) => void): void;
}

/**
 * 订单管理器实现
 */
export class OrderManager extends EventEmitter implements IOrderManager {
  private config: OrderConfig;
  private logger: ILogger;
  
  // 账户状态
  private balance: number;
  private initialBalance: number;
  private totalPnL: number = 0;
  private winCount: number = 0;
  private lossCount: number = 0;
  private totalHoldTime: number = 0;
  
  // 持仓和交易记录
  private positions: Map<string, Position> = new Map();
  private trades: Trade[] = [];
  private pnlRecords: PnLRecord[] = [];
  
  // ID 生成器
  private tradeIdCounter: number = 0;
  private positionIdCounter: number = 0;

  constructor(config: OrderConfig, logger: ILogger) {
    super();
    this.config = config;
    this.logger = logger;
    this.balance = config.initialBalance;
    this.initialBalance = config.initialBalance;
  }

  /**
   * 获取账户状态
   */
  getAccountState(): AccountState {
    const totalTrades = this.winCount + this.lossCount;
    return {
      balance: this.balance,
      initialBalance: this.initialBalance,
      totalPnL: this.totalPnL,
      winCount: this.winCount,
      lossCount: this.lossCount,
      totalTrades,
      avgHoldTime: totalTrades > 0 ? this.totalHoldTime / totalTrades : 0,
    };
  }

  /**
   * 获取指定持仓
   */
  getPosition(positionId: string): Position | undefined {
    return this.positions.get(positionId);
  }

  /**
   * 获取所有开放持仓
   */
  getOpenPositions(): Position[] {
    return Array.from(this.positions.values()).filter(p => p.status === 'open');
  }

  /**
   * 获取所有交易记录
   */
  getAllTrades(): Trade[] {
    return [...this.trades];
  }

  /**
   * 获取所有 PnL 记录
   */
  getPnLRecords(): PnLRecord[] {
    return [...this.pnlRecords];
  }

  /**
   * 执行恐慌入场 (Leg 1)
   * 
   * 当检测到恐慌信号且通过风控时，执行模拟买入
   */
  executePanicEntry(event: PanicEvent): Position | null {
    // 检查风控是否通过
    if (!event.riskCheck.passed) {
      this.logger.info('风控未通过，跳过入场', {
        assetId: event.assetId,
        reason: event.riskCheck.reason,
      });
      return null;
    }

    // 计算买入数量（使用配置的单笔金额）
    const entryPrice = event.priceTo;
    const quantity = Math.floor(this.config.positionSize / entryPrice);
    const cost = entryPrice * quantity;

    // 检查余额是否足够
    if (cost > this.balance) {
      this.logger.warn('余额不足，无法入场', {
        required: cost,
        available: this.balance,
      });
      return null;
    }

    // 扣除资金
    this.balance -= cost;

    // 创建持仓
    const positionId = this.generatePositionId();
    const position: Position = {
      id: positionId,
      assetId: event.assetId,
      symbol: event.symbol,
      side: event.side,
      entryPrice,
      quantity,
      entryTime: event.timestamp,
      status: 'open',
    };
    this.positions.set(positionId, position);

    // 记录交易
    const trade: Trade = {
      id: this.generateTradeId(),
      positionId,
      type: 'entry',
      assetId: event.assetId,
      side: 'BUY',
      price: entryPrice,
      quantity,
      timestamp: event.timestamp,
      reason: `恐慌入场: ${event.dropPercent.toFixed(2)}% 下跌`,
    };
    this.trades.push(trade);
    this.emit('trade', trade);

    this.logger.info('执行恐慌入场', {
      positionId,
      assetId: event.assetId,
      entryPrice,
      quantity,
      cost,
      remainingBalance: this.balance,
    });

    return position;
  }

  /**
   * 执行对冲平仓 (Leg 2)
   * 
   * 当检测到对冲机会时，买入反方向完成套利
   */
  executeHedge(signal: HedgeSignal): PnLRecord | null {
    // 查找持仓
    const position = this.findPositionByAssetId(signal.positionAssetId);
    if (!position || position.status !== 'open') {
      this.logger.warn('未找到有效持仓', { assetId: signal.positionAssetId });
      return null;
    }

    const hedgePrice = signal.oppositeAsk;
    const hedgeCost = hedgePrice * position.quantity;

    // 检查余额
    if (hedgeCost > this.balance) {
      this.logger.warn('余额不足，无法对冲', {
        required: hedgeCost,
        available: this.balance,
      });
      return null;
    }

    // 扣除对冲资金
    this.balance -= hedgeCost;

    // 计算 PnL
    // 理论上 Yes + No = 1.0，所以收益 = quantity * (1.0 - entryPrice - hedgePrice)
    const theoreticalPnL = position.quantity * (1.0 - position.entryPrice - hedgePrice);
    
    // 返还本金 + 收益（模拟结算）
    // 持有 quantity 份 Yes 和 quantity 份 No，结算时获得 quantity * 1.0
    this.balance += position.quantity * 1.0;

    // 更新持仓状态
    position.status = 'hedged';

    // 记录对冲交易
    const trade: Trade = {
      id: this.generateTradeId(),
      positionId: position.id,
      type: 'hedge',
      assetId: signal.oppositeAssetId,
      side: 'BUY',
      price: hedgePrice,
      quantity: position.quantity,
      timestamp: signal.timestamp,
      reason: `对冲平仓: 总成本 ${signal.totalCost.toFixed(4)}`,
    };
    this.trades.push(trade);
    this.emit('trade', trade);

    // 记录 PnL
    const pnlRecord: PnLRecord = {
      positionId: position.id,
      entryPrice: position.entryPrice,
      exitPrice: signal.currentPrice,
      hedgePrice,
      theoreticalPnL,
      holdTimeMs: signal.holdTimeMs,
      exitReason: 'hedged',
      timestamp: signal.timestamp,
    };
    this.pnlRecords.push(pnlRecord);
    this.emit('pnl', pnlRecord);

    // 更新统计
    this.totalPnL += theoreticalPnL;
    this.totalHoldTime += signal.holdTimeMs;
    if (theoreticalPnL >= 0) {
      this.winCount++;
    } else {
      this.lossCount++;
    }

    this.logger.info('执行对冲平仓', {
      positionId: position.id,
      entryPrice: position.entryPrice,
      hedgePrice,
      theoreticalPnL,
      holdTimeMs: signal.holdTimeMs,
      newBalance: this.balance,
    });

    return pnlRecord;
  }

  /**
   * 执行强制平仓（超时或手动）
   * 
   * 当持仓超时时，以当前市场价格平仓
   */
  executeForceClose(position: Position, currentPrice: number): PnLRecord | null {
    if (position.status !== 'open') {
      return null;
    }

    const now = Date.now();
    const holdTimeMs = now - position.entryTime;

    // 计算 PnL（假设以当前价格卖出）
    // 强制平仓时只卖出持仓方，不进行对冲
    const exitValue = currentPrice * position.quantity;
    const entryCost = position.entryPrice * position.quantity;
    const theoreticalPnL = exitValue - entryCost;

    // 返还卖出所得
    this.balance += exitValue;

    // 更新持仓状态
    position.status = 'expired';

    // 记录交易
    const trade: Trade = {
      id: this.generateTradeId(),
      positionId: position.id,
      type: 'force_close',
      assetId: position.assetId,
      side: 'SELL',
      price: currentPrice,
      quantity: position.quantity,
      timestamp: now,
      reason: `强制平仓: 持仓超时 ${holdTimeMs}ms`,
    };
    this.trades.push(trade);
    this.emit('trade', trade);

    // 记录 PnL
    const pnlRecord: PnLRecord = {
      positionId: position.id,
      entryPrice: position.entryPrice,
      exitPrice: currentPrice,
      theoreticalPnL,
      holdTimeMs,
      exitReason: 'expired',
      timestamp: now,
    };
    this.pnlRecords.push(pnlRecord);
    this.emit('pnl', pnlRecord);

    // 更新统计
    this.totalPnL += theoreticalPnL;
    this.totalHoldTime += holdTimeMs;
    if (theoreticalPnL >= 0) {
      this.winCount++;
    } else {
      this.lossCount++;
    }

    this.logger.info('执行强制平仓', {
      positionId: position.id,
      entryPrice: position.entryPrice,
      exitPrice: currentPrice,
      theoreticalPnL,
      holdTimeMs,
      newBalance: this.balance,
    });

    return pnlRecord;
  }

  /**
   * 根据 assetId 查找持仓
   */
  private findPositionByAssetId(assetId: string): Position | undefined {
    for (const position of this.positions.values()) {
      if (position.assetId === assetId && position.status === 'open') {
        return position;
      }
    }
    return undefined;
  }

  /**
   * 生成交易 ID
   */
  private generateTradeId(): string {
    return `trade-${++this.tradeIdCounter}-${Date.now()}`;
  }

  /**
   * 生成持仓 ID
   */
  private generatePositionId(): string {
    return `pos-${++this.positionIdCounter}-${Date.now()}`;
  }

  /**
   * 计算持仓总价值（用于资金守恒验证）
   */
  getPositionValue(): number {
    let total = 0;
    for (const position of this.positions.values()) {
      if (position.status === 'open') {
        total += position.entryPrice * position.quantity;
      }
    }
    return total;
  }

  /**
   * 验证资金守恒
   * 初始余额 = 当前余额 + 持仓价值 + 已实现 PnL（的负值，因为 PnL 已经反映在余额中）
   */
  verifyFundsConservation(): boolean {
    const positionValue = this.getPositionValue();
    // 当前余额 + 持仓价值 应该等于 初始余额 + 已实现 PnL
    const expected = this.initialBalance + this.totalPnL;
    const actual = this.balance + positionValue;
    const diff = Math.abs(expected - actual);
    return diff < 0.0001; // 允许浮点误差
  }
}

/**
 * 创建订单管理器实例
 */
export function createOrderManager(config: OrderConfig, logger: ILogger): OrderManager {
  return new OrderManager(config, logger);
}
