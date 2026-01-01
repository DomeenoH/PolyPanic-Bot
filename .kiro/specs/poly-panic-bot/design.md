# Design Document: PolyPanic Bot

## Overview

PolyPanic 是一个基于 TypeScript/Bun 的自动化套利机器人，通过双数据源监听（Polymarket + Binance）捕捉预测市场中的流动性错杀机会。系统采用事件驱动架构，支持高频数据录制和模拟交易两种运行模式。

核心策略逻辑：
1. **Leg 1 (Entry)**: 检测 Polymarket 恐慌性暴跌，同时校验 Binance BTC 价格稳定，确认为"流动性错杀"后入场
2. **Leg 2 (Exit)**: 监控价格回归，当 `持仓均价 + 反方向Ask < 阈值` 时执行对冲锁利

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           PolyPanic Bot                                  │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│  ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐  │
│  │  Polymarket WS   │    │   Binance WS     │    │   Config Loader  │  │
│  │  Market Listener │    │  Market Listener │    │                  │  │
│  └────────┬─────────┘    └────────┬─────────┘    └────────┬─────────┘  │
│           │                       │                       │             │
│           ▼                       ▼                       ▼             │
│  ┌────────────────────────────────────────────────────────────────────┐│
│  │                        Event Bus (EventEmitter)                    ││
│  │  Events: poly:tick, binance:tick, signal:panic, signal:hedge       ││
│  └────────────────────────────────────────────────────────────────────┘│
│           │                       │                       │             │
│           ▼                       ▼                       ▼             │
│  ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐  │
│  │  Data Recorder   │    │  Strategy Engine │    │  Risk Controller │  │
│  │  (SQLite/JSONL)  │    │  (Signal Detect) │    │  (Anchor Check)  │  │
│  └──────────────────┘    └────────┬─────────┘    └──────────────────┘  │
│                                   │                                     │
│                                   ▼                                     │
│                          ┌──────────────────┐                          │
│                          │  Order Manager   │                          │
│                          │  (Paper Trading) │                          │
│                          └────────┬─────────┘                          │
│                                   │                                     │
│                                   ▼                                     │
│  ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐  │
│  │     Logger       │    │ Telegram Notifier│    │  Trade Journal   │  │
│  └──────────────────┘    └──────────────────┘    └──────────────────┘  │
│                                                                          │
└─────────────────────────────────────────────────────────────────────────┘
```

## Components and Interfaces

### 1. MarketListener (市场监听器)

负责建立和维护 WebSocket 连接，解析市场数据并发布到事件总线。

```typescript
// 市场数据 Tick 结构
interface MarketTick {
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

// Polymarket 监听器配置
interface PolymarketListenerConfig {
  wsUrl: string;            // wss://ws-subscriptions-clob.polymarket.com/ws/market
  assetIds: string[];       // 要订阅的 asset IDs
  reconnectInterval: number; // 重连间隔 (ms)
  maxReconnectAttempts: number;
}

// Binance 监听器配置
interface BinanceListenerConfig {
  wsUrl: string;            // wss://fstream.binance.com/ws/btcusdt@aggTrade
  symbol: string;           // BTCUSDT
  reconnectInterval: number;
  maxReconnectAttempts: number;
}

// 监听器接口
interface IMarketListener {
  connect(): Promise<void>;
  disconnect(): void;
  subscribe(assetIds: string[]): void;
  unsubscribe(assetIds: string[]): void;
  on(event: 'tick', handler: (tick: MarketTick) => void): void;
  on(event: 'connected' | 'disconnected' | 'error', handler: (data: any) => void): void;
}
```

### 2. DataRecorder (数据记录器)

高频写入市场快照到 SQLite 数据库，支持数据轮转。

```typescript
// 数据库记录结构
interface MarketSnapshot {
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

// 记录器配置
interface DataRecorderConfig {
  dbPath: string;           // SQLite 文件路径
  maxFileSize: number;      // 最大文件大小 (bytes)
  flushInterval: number;    // 批量写入间隔 (ms)
  batchSize: number;        // 批量写入数量
}

// 记录器接口
interface IDataRecorder {
  init(): Promise<void>;
  record(tick: MarketTick): void;
  flush(): Promise<void>;
  getStats(): RecorderStats;
  close(): Promise<void>;
}

interface RecorderStats {
  totalRecords: number;
  recordsPerSecond: number;
  dbFileSize: number;
  lastFlushTime: number;
}
```

### 3. RiskController (风控模块)

维护 Binance 价格滑动窗口，计算波动率，校验恐慌信号。

```typescript
// 价格窗口数据点
interface PricePoint {
  price: number;
  timestamp: number;
}

// 风控配置
interface RiskControllerConfig {
  windowSize: number;       // 滑动窗口大小 (ms), 默认 3000
  maxBinanceVolatility: number; // Binance 最大允许波动率 (%), 默认 1.0
  maxDataLatency: number;   // 最大数据延迟 (ms), 默认 2000
}

// 风控校验结果
interface RiskCheckResult {
  passed: boolean;
  binanceVolatility: number;
  polymarketDrop: number;
  reason: 'approved' | 'real_drop' | 'data_stale' | 'insufficient_data';
  timestamp: number;
}

// 风控接口
interface IRiskController {
  updateBinancePrice(price: number, timestamp: number): void;
  checkPanicSignal(polyDrop: number, timestamp: number): RiskCheckResult;
  getBinanceVolatility(windowMs: number): number;
  isDataFresh(): boolean;
}
```

### 4. StrategyEngine (策略引擎)

核心策略逻辑，检测恐慌信号并生成交易决策。

```typescript
// 策略配置
interface StrategyConfig {
  // Leg 1 参数
  panicWindowMs: number;    // 恐慌检测时间窗口 (ms), 默认 3000
  panicThreshold: number;   // 价格跌幅阈值 (%), 默认 15
  minDropAmount: number;    // 最小跌幅绝对值, 默认 0.05
  
  // Leg 2 参数
  hedgeThreshold: number;   // 对冲阈值, 默认 0.98 (即 2% 利润)
  maxHoldTime: number;      // 最大持仓时间 (ms), 默认 300000 (5分钟)
  
  // 通用参数
  cooldownMs: number;       // 信号冷却时间 (ms), 默认 5000
}

// 恐慌事件
interface PanicEvent {
  type: 'panic_detected';
  assetId: string;
  symbol: string;
  side: 'YES' | 'NO';
  priceFrom: number;
  priceTo: number;
  dropPercent: number;
  windowMs: number;
  timestamp: number;
  riskCheck: RiskCheckResult;
}

// 对冲信号
interface HedgeSignal {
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

// 策略引擎接口
interface IStrategyEngine {
  processPolyTick(tick: MarketTick): void;
  processBinanceTick(tick: MarketTick): void;
  on(event: 'panic', handler: (event: PanicEvent) => void): void;
  on(event: 'hedge', handler: (signal: HedgeSignal) => void): void;
  getActivePositions(): Position[];
}
```

### 5. OrderManager (订单管理器)

管理模拟交易执行、持仓跟踪和 PnL 计算。

```typescript
// 持仓结构
interface Position {
  id: string;
  assetId: string;
  symbol: string;
  side: 'YES' | 'NO';
  entryPrice: number;
  quantity: number;
  entryTime: number;
  status: 'open' | 'hedged' | 'expired';
}

// 交易记录
interface Trade {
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

// PnL 记录
interface PnLRecord {
  positionId: string;
  entryPrice: number;
  exitPrice: number;
  hedgePrice?: number;
  theoreticalPnL: number;
  holdTimeMs: number;
  exitReason: 'hedged' | 'expired' | 'manual';
  timestamp: number;
}

// 账户状态
interface AccountState {
  balance: number;
  initialBalance: number;
  totalPnL: number;
  winCount: number;
  lossCount: number;
  totalTrades: number;
  avgHoldTime: number;
}

// 订单管理器配置
interface OrderManagerConfig {
  initialBalance: number;   // 初始虚拟资金, 默认 10000
  maxPositionSize: number;  // 单笔最大仓位, 默认 100
  maxOpenPositions: number; // 最大同时持仓数, 默认 5
}

// 订单管理器接口
interface IOrderManager {
  executeEntry(event: PanicEvent): Position | null;
  executeHedge(signal: HedgeSignal): PnLRecord | null;
  forceClosePosition(positionId: string, reason: string): PnLRecord | null;
  getPosition(positionId: string): Position | null;
  getOpenPositions(): Position[];
  getAccountState(): AccountState;
  getTrades(): Trade[];
  getPnLHistory(): PnLRecord[];
}
```

### 6. TelegramNotifier (Telegram 通知器)

发送交易机会和成交通知到 Telegram。

```typescript
// 通知配置
interface TelegramConfig {
  botToken: string;
  chatId: string;
  enabled: boolean;
  maxRetries: number;       // 默认 3
  retryDelay: number;       // 默认 1000ms
}

// 通知消息类型
interface NotificationMessage {
  type: 'panic_opportunity' | 'hedge_complete' | 'position_expired' | 'system_alert';
  title: string;
  body: string;
  data?: Record<string, any>;
  timestamp: number;
}

// 通知器接口
interface ITelegramNotifier {
  send(message: NotificationMessage): Promise<boolean>;
  sendPanicAlert(event: PanicEvent): Promise<boolean>;
  sendHedgeComplete(pnl: PnLRecord): Promise<boolean>;
  sendSystemAlert(message: string): Promise<boolean>;
}
```

### 7. Logger (日志模块)

统一日志输出，支持多级别和结构化日志。

```typescript
// 日志级别
type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

// 日志配置
interface LoggerConfig {
  level: LogLevel;
  outputFile?: string;      // 可选文件输出
  jsonFormat: boolean;      // 是否 JSON 格式
  includeTimestamp: boolean;
}

// 日志接口
interface ILogger {
  debug(message: string, meta?: Record<string, any>): void;
  info(message: string, meta?: Record<string, any>): void;
  warn(message: string, meta?: Record<string, any>): void;
  error(message: string, error?: Error, meta?: Record<string, any>): void;
}
```

## Data Models

### SQLite Schema

```sql
-- 市场快照表 (高频写入)
CREATE TABLE IF NOT EXISTS market_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,           -- 'polymarket' | 'binance'
  symbol TEXT NOT NULL,           -- 市场标识
  asset_id TEXT,                  -- Polymarket asset ID
  best_bid REAL NOT NULL,
  best_ask REAL NOT NULL,
  bid_size REAL,
  ask_size REAL,
  last_price REAL,
  timestamp INTEGER NOT NULL,     -- 数据时间戳
  created_at INTEGER NOT NULL     -- 写入时间戳
);

-- 创建索引优化查询
CREATE INDEX IF NOT EXISTS idx_snapshots_source_timestamp 
  ON market_snapshots(source, timestamp);
CREATE INDEX IF NOT EXISTS idx_snapshots_asset_timestamp 
  ON market_snapshots(asset_id, timestamp);

-- 交易记录表
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  position_id TEXT NOT NULL,
  type TEXT NOT NULL,             -- 'entry' | 'hedge' | 'force_close'
  asset_id TEXT NOT NULL,
  side TEXT NOT NULL,             -- 'BUY' | 'SELL'
  price REAL NOT NULL,
  quantity REAL NOT NULL,
  timestamp INTEGER NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL
);

-- 持仓表
CREATE TABLE IF NOT EXISTS positions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,             -- 'YES' | 'NO'
  entry_price REAL NOT NULL,
  quantity REAL NOT NULL,
  entry_time INTEGER NOT NULL,
  status TEXT NOT NULL,           -- 'open' | 'hedged' | 'expired'
  updated_at INTEGER NOT NULL
);

-- PnL 记录表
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
);
```

### Configuration Schema

```typescript
// 主配置结构
interface AppConfig {
  mode: 'recorder' | 'paper_trading' | 'both';
  
  polymarket: PolymarketListenerConfig;
  binance: BinanceListenerConfig;
  
  strategy: StrategyConfig;
  risk: RiskControllerConfig;
  order: OrderManagerConfig;
  
  recorder: DataRecorderConfig;
  telegram: TelegramConfig;
  logger: LoggerConfig;
}

// 默认配置
const DEFAULT_CONFIG: AppConfig = {
  mode: 'both',
  
  polymarket: {
    wsUrl: 'wss://ws-subscriptions-clob.polymarket.com/ws/market',
    assetIds: [],  // 运行时动态配置
    reconnectInterval: 5000,
    maxReconnectAttempts: 10
  },
  
  binance: {
    wsUrl: 'wss://fstream.binance.com/ws/btcusdt@aggTrade',
    symbol: 'BTCUSDT',
    reconnectInterval: 5000,
    maxReconnectAttempts: 10
  },
  
  strategy: {
    panicWindowMs: 3000,
    panicThreshold: 15,
    minDropAmount: 0.05,
    hedgeThreshold: 0.98,
    maxHoldTime: 300000,
    cooldownMs: 5000
  },
  
  risk: {
    windowSize: 3000,
    maxBinanceVolatility: 1.0,
    maxDataLatency: 2000
  },
  
  order: {
    initialBalance: 10000,
    maxPositionSize: 100,
    maxOpenPositions: 5
  },
  
  recorder: {
    dbPath: './data/polypanic.db',
    maxFileSize: 1073741824,  // 1GB
    flushInterval: 1000,
    batchSize: 100
  },
  
  telegram: {
    botToken: '',
    chatId: '',
    enabled: false,
    maxRetries: 3,
    retryDelay: 1000
  },
  
  logger: {
    level: 'INFO',
    jsonFormat: false,
    includeTimestamp: true
  }
};
```



## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: 滑动窗口数据完整性

*For any* 价格更新序列和配置的窗口大小 W，滑动窗口中的所有数据点的时间戳都应该在 `[当前时间 - W, 当前时间]` 范围内，且窗口外的旧数据应被自动清除。

**Validates: Requirements 2.2**

### Property 2: 波动率计算正确性

*For any* 滑动窗口内的价格序列 `[p1, p2, ..., pn]`，计算的波动率应等于 `|max(prices) - min(prices)| / min(prices) * 100`，且结果精度应保持到小数点后 4 位。

**Validates: Requirements 2.3**

### Property 3: 数据新鲜度检查

*For any* 数据延迟时间 D 和配置的最大延迟阈值 T，当 `D > T` 时 `isDataFresh()` 应返回 `false`，当 `D <= T` 时应返回 `true`。

**Validates: Requirements 2.5**

### Property 4: 恐慌信号检测正确性

*For any* 价格序列，如果在配置的时间窗口 T 内价格从 P1 下跌到 P2，且跌幅 `(P1 - P2) / P1 * 100 >= X%`（配置阈值），则应生成 Panic_Event 信号；否则不应生成信号。

**Validates: Requirements 3.1**

### Property 5: 风控校验正确性

*For any* Panic_Event 信号和同时间段的 Binance 价格数据，如果 Binance 波动率 `>= Y%`（配置阈值），则 `RiskCheckResult.passed` 应为 `false` 且 `reason` 为 `'real_drop'`；如果 Binance 波动率 `< Y%`，则 `passed` 应为 `true` 且 `reason` 为 `'approved'`。

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 6: 对冲条件判断正确性

*For any* 持仓（入场价 E）和当前市场状态（反方向 Ask 价 A），当 `E + A < 阈值 T`（默认 0.98）时应触发对冲信号，否则不应触发。

**Validates: Requirements 4.2**

### Property 7: PnL 计算正确性

*For any* 完成的交易（入场价 E，对冲价 H），理论 PnL 应等于 `1.0 - E - H`（因为 Yes + No = 1.0），且 PnL 的符号应正确反映盈亏。

**Validates: Requirements 4.4**

### Property 8: 超时平仓触发正确性

*For any* 持仓和配置的最大持仓时间 M，当持仓时间 `>= M` 时应触发强制平仓信号，当持仓时间 `< M` 时不应触发。

**Validates: Requirements 4.5**

### Property 9: 资金计算守恒

*For any* 交易序列（买入和卖出），账户余额变化应满足：`最终余额 = 初始余额 - Σ(买入金额) + Σ(卖出金额)`，且任何时刻余额不应为负。

**Validates: Requirements 5.2, 5.3**

### Property 10: 交易记录完整性

*For any* 执行的交易，生成的 Trade 记录应包含所有必要字段（id, positionId, type, assetId, side, price, quantity, timestamp, reason），且所有字段值应非空。

**Validates: Requirements 5.4**

## Error Handling

### WebSocket 连接错误

```typescript
// 连接错误处理策略
interface ConnectionErrorHandler {
  // 指数退避重连
  calculateBackoff(attempt: number): number;  // 返回等待时间 (ms)
  
  // 最大重试次数后的处理
  onMaxRetriesExceeded(): void;
  
  // 连接恢复后的处理
  onConnectionRestored(): void;
}

// 实现示例
const backoffStrategy = {
  baseDelay: 1000,
  maxDelay: 30000,
  multiplier: 2,
  
  calculateBackoff(attempt: number): number {
    const delay = this.baseDelay * Math.pow(this.multiplier, attempt);
    return Math.min(delay, this.maxDelay);
  }
};
```

### 数据异常处理

```typescript
// 数据验证错误
class DataValidationError extends Error {
  constructor(
    public field: string,
    public value: any,
    public expected: string
  ) {
    super(`Invalid ${field}: ${value}, expected ${expected}`);
  }
}

// 数据延迟警告
class DataLatencyWarning extends Error {
  constructor(
    public source: string,
    public latencyMs: number,
    public thresholdMs: number
  ) {
    super(`${source} data latency ${latencyMs}ms exceeds threshold ${thresholdMs}ms`);
  }
}
```

### 交易执行错误

```typescript
// 资金不足错误
class InsufficientFundsError extends Error {
  constructor(
    public required: number,
    public available: number
  ) {
    super(`Insufficient funds: required ${required}, available ${available}`);
  }
}

// 持仓限制错误
class PositionLimitError extends Error {
  constructor(
    public currentPositions: number,
    public maxPositions: number
  ) {
    super(`Position limit reached: ${currentPositions}/${maxPositions}`);
  }
}
```

### 错误恢复策略

| 错误类型 | 处理策略 | 恢复动作 |
|---------|---------|---------|
| WebSocket 断开 | 指数退避重连 | 自动重新订阅 |
| 数据延迟 | 暂停信号生成 | 数据恢复后自动继续 |
| 资金不足 | 拒绝交易 | 记录日志，等待资金释放 |
| 持仓超限 | 拒绝新开仓 | 等待现有持仓平仓 |
| 数据库写入失败 | 重试 3 次 | 切换到内存缓存 |
| Telegram 发送失败 | 重试 3 次 | 记录日志，继续运行 |

## Testing Strategy

### 测试框架选择

- **单元测试**: Vitest (Bun 原生支持，快速执行)
- **属性测试**: fast-check (TypeScript 原生 PBT 库)
- **集成测试**: Vitest + Mock WebSocket

### 单元测试覆盖

```typescript
// 测试文件结构
src/
├── listeners/
│   ├── polymarket.listener.ts
│   └── polymarket.listener.test.ts
├── strategy/
│   ├── strategy.engine.ts
│   └── strategy.engine.test.ts
├── risk/
│   ├── risk.controller.ts
│   └── risk.controller.test.ts
├── order/
│   ├── order.manager.ts
│   └── order.manager.test.ts
└── utils/
    ├── sliding-window.ts
    └── sliding-window.test.ts
```

### 属性测试配置

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.ts', '**/*.property.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});

// 属性测试示例结构
// Feature: poly-panic-bot, Property 4: 恐慌信号检测正确性
// Validates: Requirements 3.1
describe('StrategyEngine - Panic Detection Property', () => {
  it('should detect panic when price drops exceed threshold', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: 0.01, max: 1.0 }), { minLength: 2, maxLength: 100 }),
        fc.float({ min: 1, max: 30 }),  // threshold %
        (prices, threshold) => {
          // Property implementation
        }
      ),
      { numRuns: 100 }
    );
  });
});
```

### 测试优先级

1. **核心策略逻辑** (Property 4, 5, 6, 7) - 最高优先级
2. **风控模块** (Property 2, 3) - 高优先级
3. **资金管理** (Property 8, 9) - 高优先级
4. **数据完整性** (Property 1, 10) - 中优先级
5. **集成测试** - 中优先级
6. **边界条件** - 低优先级

### Mock 策略

```typescript
// WebSocket Mock
class MockWebSocket {
  private handlers: Map<string, Function[]> = new Map();
  
  on(event: string, handler: Function) {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event)!.push(handler);
  }
  
  emit(event: string, data: any) {
    this.handlers.get(event)?.forEach(h => h(data));
  }
  
  simulateTick(tick: MarketTick) {
    this.emit('message', JSON.stringify(tick));
  }
  
  simulateDisconnect() {
    this.emit('close', { code: 1006, reason: 'Connection lost' });
  }
}
```

## Project Structure

```
poly-panic/
├── src/
│   ├── index.ts                    # 应用入口
│   ├── app.ts                      # 应用主类
│   ├── config/
│   │   ├── index.ts                # 配置加载器
│   │   └── schema.ts               # 配置类型定义
│   ├── listeners/
│   │   ├── base.listener.ts        # 监听器基类
│   │   ├── polymarket.listener.ts  # Polymarket WebSocket
│   │   └── binance.listener.ts     # Binance WebSocket
│   ├── strategy/
│   │   ├── strategy.engine.ts      # 策略引擎
│   │   └── signal.types.ts         # 信号类型定义
│   ├── risk/
│   │   ├── risk.controller.ts      # 风控模块
│   │   └── sliding-window.ts       # 滑动窗口实现
│   ├── order/
│   │   ├── order.manager.ts        # 订单管理器
│   │   └── position.types.ts       # 持仓类型定义
│   ├── recorder/
│   │   ├── data.recorder.ts        # 数据记录器
│   │   └── db.ts                   # SQLite 封装
│   ├── notifier/
│   │   └── telegram.notifier.ts    # Telegram 通知
│   ├── logger/
│   │   └── logger.ts               # 日志模块
│   └── types/
│       └── index.ts                # 公共类型定义
├── tests/
│   ├── unit/                       # 单元测试
│   └── property/                   # 属性测试
├── data/                           # 数据目录 (gitignore)
├── docker/
│   ├── Dockerfile
│   └── docker-compose.yml
├── .env.example                    # 环境变量示例
├── config.example.json             # 配置文件示例
├── package.json
├── tsconfig.json
├── vitest.config.ts
└── README.md
```
