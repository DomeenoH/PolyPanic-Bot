# PolyPanic Bot 🎯

Polymarket 自动化套利机器人原型，通过监听 Polymarket 短线预测市场和 Binance BTC/USDT 价格，捕捉"巨鲸砸盘"引发的非理性价格错杀机会。

## 核心策略

**接针套利**：当 Polymarket 某方向价格因流动性冲击暴跌，但 Binance BTC 价格稳定时，判定为"错杀"机会：

1. **Leg 1 入场**：检测到恐慌信号后低价买入
2. **Leg 2 对冲**：价格回归后买入反方向份额，锁定无风险利润

## 功能特性

- 📊 **双数据源监听** - 同时连接 Polymarket 和 Binance WebSocket
- 🎯 **恐慌信号检测** - 可配置的跌幅阈值和时间窗口
- 🛡️ **风控校验** - 基于 Binance 锚定价格过滤"真跌"
- 💰 **模拟交易** - 虚拟资金验证策略，记录完整 PnL
- 💾 **数据录制** - SQLite 高频存储市场快照
- 📱 **Telegram 通知** - 实时推送交易机会和结果
- 🖥️ **Web GUI** - 实时监控面板

## 运行模式

| 模式 | 说明 |
|------|------|
| `recorder` | 仅数据录制，用于积累历史数据 |
| `paper_trading` | 仅模拟交易，验证策略逻辑 |
| `both` | 同时运行录制和模拟交易 |

## 快速开始

### 环境要求

- [Bun](https://bun.sh/) >= 1.0

### 安装

```bash
# 克隆项目
git clone <repo-url>
cd poly-panic

# 安装依赖
bun install

# 复制配置文件
cp .env.example .env
cp config.example.json config.json
```

### 配置

编辑 `.env` 文件：

```env
# 运行模式: recorder | paper_trading | both
APP_MODE=both

# Polymarket 订阅的 Asset IDs（逗号分隔）
POLYMARKET_ASSET_IDS=asset_id_1,asset_id_2

# Telegram 通知（可选）
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_CHAT_ID=your_chat_id
```

### 运行

```bash
# 启动机器人
bun run start

# 启动 Web GUI
bun run gui

# 开发模式
bun run dev
```

### Docker 部署

```bash
# 构建并启动
docker-compose up -d

# 查看日志
docker-compose logs -f
```

## 项目结构

```
src/
├── app.ts                 # 应用主类，模块初始化和事件连接
├── index.ts               # CLI 入口
├── server.ts              # Web GUI 服务
├── config/                # 配置管理
├── listeners/             # 市场数据监听器
│   ├── binance.listener   # Binance WebSocket
│   └── polymarket.listener# Polymarket WebSocket
├── strategy/              # 策略引擎
├── risk/                  # 风控模块
├── order/                 # 订单管理
├── recorder/              # 数据录制
├── notifier/              # Telegram 通知
├── logger/                # 日志模块
└── types/                 # 类型定义
```

## 策略参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `panicWindowMs` | 3000 | 恐慌检测时间窗口 (ms) |
| `panicThreshold` | 15 | 价格跌幅阈值 (%) |
| `hedgeThreshold` | 0.98 | 对冲触发阈值 |
| `maxHoldTime` | 300000 | 最大持仓时间 (ms) |
| `maxBinanceVolatility` | 1.0 | Binance 最大允许波动率 (%) |

## 测试

```bash
# 运行所有测试
bun run test

# 监听模式
bun run test:watch

# 覆盖率报告
bun run test:coverage
```

## 风险提示

⚠️ **本项目仅供学习和研究使用**

- 这是一个原型系统，未经过生产环境验证
- 模拟交易结果不代表真实收益
- 加密货币和预测市场存在高风险
- 请勿将本系统用于真实资金交易

## License

MIT
