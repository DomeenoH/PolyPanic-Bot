/**
 * PolyPanic Bot - 公共类型定义
 * 
 * 定义系统中使用的所有核心数据结构和接口
 */

// ============================================
// 市场数据类型
// ============================================

/**
 * 市场数据 Tick 结构
 * 统一表示来自 Polymarket 和 Binance 的市场数据
 */
export interface MarketTick {
  source: 'polymarket' | 'binance';
  symbol: string;           // 市场标识符
  assetId?: string;         // Polymarket asset ID
  bestBid: number;          // 最优买价
  bestAsk: number;          // 最优卖价
  bidSize?: number;         // 买盘深度
  askSize?: number;         // 卖盘深度
  lastPrice?: number;       // 最新成交价
  timestamp: number;        // Unix 毫秒时间戳
}

/**
 * 价格数据点 - 用于滑动窗口
 */
export interface PricePoint {
  price: number;
  timestamp: number;
}

// ============================================
// 策略信号类型
// ============================================

/**
 * 恐慌事件 - Leg 1 入场信号
 */
export interface PanicEvent {
  type: 'panic_detected';
  assetId: string;
  symbol: string;
  side: 'YES' | 'NO';
  priceFrom: number;        // 窗口起始价格
  priceTo: number;          // 当前价格
  dropPercent: number;      // 跌幅百分比
  windowMs: number;         // 检测窗口时长
  timestamp: number;
  riskCheck: RiskCheckResult;
}

/**
 * 对冲信号 - Leg 2 退出信号
 */
export interface HedgeSignal {
  type: 'hedge_ready';
  positionAssetId: string;
  oppositeAssetId: string;
  entryPrice: number;
  currentPrice: number;
  oppositeAsk: number;
  totalCost: number;        // entryPrice + oppositeAsk
  expectedProfit: number;   // 1.0 - totalCost
  holdTimeMs: number;
  timestamp: number;
}

/**
 * 风控校验结果
 */
export interface RiskCheckResult {
  passed: boolean;
  binanceVolatility: number;
  polymarketDrop: number;
  reason: 'approved' | 'real_drop' | 'data_stale' | 'insufficient_data';
  timestamp: number;
}

// ============================================
// 交易和持仓类型
// ============================================

/**
 * 持仓结构
 */
export interface Position {
  id: string;
  assetId: string;
  symbol: string;
  side: 'YES' | 'NO';
  entryPrice: number;
  quantity: number;
  entryTime: number;
  status: 'open' | 'hedged' | 'expired';
}

/**
 * 交易记录
 */
export interface Trade {
  id: string;
  positionId: string;
  type: 'entry' | 'hedge' | 'force_close';
  assetId: string;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  timestamp: number;
  reason: string;
}

/**
 * PnL 记录
 */
export interface PnLRecord {
  positionId: string;
  entryPrice: number;
  exitPrice: number;
  hedgePrice?: number;
  theoreticalPnL: number;
  holdTimeMs: number;
  exitReason: 'hedged' | 'expired' | 'manual';
  timestamp: number;
}

/**
 * 账户状态
 */
export interface AccountState {
  balance: number;
  initialBalance: number;
  totalPnL: number;
  winCount: number;
  lossCount: number;
  totalTrades: number;
  avgHoldTime: number;
}

// ============================================
// 数据库记录类型
// ============================================

/**
 * 市场快照数据库记录
 */
export interface MarketSnapshot {
  id?: number;
  source: string;
  symbol: string;
  assetId: string;
  bestBid: number;
  bestAsk: number;
  bidSize: number;
  askSize: number;
  timestamp: number;
  createdAt: number;
}

/**
 * 数据记录器统计
 */
export interface RecorderStats {
  totalRecords: number;
  recordsPerSecond: number;
  dbFileSize: number;
  lastFlushTime: number;
}

// ============================================
// 通知类型
// ============================================

/**
 * 通知消息
 */
export interface NotificationMessage {
  type: 'panic_opportunity' | 'hedge_complete' | 'position_expired' | 'system_alert';
  title: string;
  body: string;
  data?: Record<string, unknown>;
  timestamp: number;
}

// ============================================
// 日志类型
// ============================================

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
