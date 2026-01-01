# Requirements Document

## Introduction

PolyPanic 是一个基于 Polymarket 的自动化套利/做市机器人原型。该系统通过监听 Polymarket 短线预测市场（如 "BTC 15min Up/Down"）和 Binance BTC/USDT 永续合约价格，捕捉由"巨鲸砸盘"引发的非理性价格错杀机会，执行"接针"策略并在价格回归后对冲锁利。

## Glossary

- **PolyPanic_Bot**: 套利机器人主系统
- **Market_Listener**: 市场数据监听模块，负责 WebSocket 连接和数据接收
- **Strategy_Engine**: 策略引擎，负责信号检测和交易决策
- **Order_Manager**: 订单管理器，负责模拟交易执行和持仓管理
- **Data_Recorder**: 数据记录器，负责高频市场快照持久化
- **Risk_Controller**: 风控模块，负责校验 Binance 锚定价格
- **Telegram_Notifier**: Telegram 通知模块
- **Panic_Event**: 恐慌事件，指 Polymarket 上某方向在短时间内价格暴跌
- **Anchor_Price**: 锚定价格，来自 Binance 的 BTC/USDT 实时价格作为真理层
- **Hedge_Position**: 对冲持仓，通过买入反方向份额形成无风险套利闭环

## Requirements

### Requirement 1: 数据录制模式

**User Story:** As a 量化交易员, I want to 高频录制 Polymarket 市场数据, so that 我可以积累历史数据用于回测和策略优化。

#### Acceptance Criteria

1. WHEN the Data_Recorder 启动时, THE Market_Listener SHALL 通过 WebSocket 连接到 Polymarket 并订阅包含 "BTC" 关键词的短线市场
2. WHEN Polymarket 推送 Tick 数据时, THE Data_Recorder SHALL 在 100ms 内将 Best Bid、Best Ask 和时间戳写入 SQLite 数据库
3. WHEN WebSocket 连接断开时, THE Market_Listener SHALL 在 5 秒内自动重连并恢复数据订阅
4. WHILE 数据录制模式运行时, THE Data_Recorder SHALL 每分钟输出一次录制统计信息（记录数、写入速率）
5. WHEN 数据库文件大小超过配置阈值时, THE Data_Recorder SHALL 自动轮转到新文件并记录日志

### Requirement 2: Binance 锚定价格监听

**User Story:** As a 套利策略执行者, I want to 实时获取 Binance BTC/USDT 永续合约价格, so that 我可以将其作为真理层校验 Polymarket 价格异常。

#### Acceptance Criteria

1. WHEN the Market_Listener 启动时, THE Market_Listener SHALL 通过 WebSocket 连接到 Binance 并订阅 BTCUSDT 永续合约实时价格流
2. WHEN Binance 推送价格更新时, THE Market_Listener SHALL 维护一个滑动时间窗口（可配置，默认 3 秒）的价格历史
3. WHEN 需要计算价格波动率时, THE Risk_Controller SHALL 基于滑动窗口计算 Binance 价格变化百分比
4. WHEN Binance WebSocket 连接断开时, THE Market_Listener SHALL 在 5 秒内自动重连
5. IF Binance 数据延迟超过 2 秒, THEN THE Risk_Controller SHALL 暂停策略信号生成并记录警告日志

### Requirement 3: 恐慌信号检测（Leg 1 Entry）

**User Story:** As a 套利策略执行者, I want to 检测 Polymarket 上的恐慌性价格暴跌, so that 我可以在错误定价时入场。

#### Acceptance Criteria

1. WHEN Polymarket 某方向（Yes/No）价格在 T 秒内下跌超过 X% 时, THE Strategy_Engine SHALL 生成 Panic_Event 信号
2. WHEN Panic_Event 信号生成时, THE Risk_Controller SHALL 检查同时间段内 Binance BTC 价格波动是否小于 Y%
3. IF Binance 价格波动大于等于 Y%, THEN THE Strategy_Engine SHALL 标记该信号为"真跌"并放弃入场
4. IF Binance 价格波动小于 Y%, THEN THE Strategy_Engine SHALL 标记该信号为"流动性错杀"并触发买入决策
5. WHEN 买入决策触发时, THE Order_Manager SHALL 记录入场价格、时间戳和决策原因到日志
6. THE Strategy_Engine SHALL 支持通过配置文件调整 T（时间窗口）、X（Polymarket 跌幅阈值）、Y（Binance 波动阈值）参数

### Requirement 4: 对冲退出（Leg 2 Exit）

**User Story:** As a 套利策略执行者, I want to 在价格回归后执行对冲操作, so that 我可以锁定无风险利润。

#### Acceptance Criteria

1. WHILE 持有 Leg 1 仓位时, THE Strategy_Engine SHALL 持续监控持仓方向价格和反方向 Ask 价格
2. WHEN (持仓均价 + 反方向当前 Ask 价) < 目标阈值（默认 0.98）时, THE Strategy_Engine SHALL 触发对冲信号
3. WHEN 对冲信号触发时, THE Order_Manager SHALL 模拟买入反方向份额并记录退出价格
4. WHEN 对冲完成时, THE Order_Manager SHALL 计算并记录理论 PnL、持仓时间、入场价、退出价
5. IF 持仓时间超过最大持仓时限（可配置）, THEN THE Strategy_Engine SHALL 触发强制平仓信号

### Requirement 5: 模拟交易模式

**User Story:** As a 策略开发者, I want to 在不消耗真实资金的情况下运行策略, so that 我可以验证策略逻辑和评估收益。

#### Acceptance Criteria

1. WHEN 模拟交易模式启动时, THE Order_Manager SHALL 初始化虚拟资金账户（可配置初始金额）
2. WHEN 执行模拟买入时, THE Order_Manager SHALL 基于当前 Best Ask 价格计算成交价并扣减虚拟资金
3. WHEN 执行模拟卖出或对冲时, THE Order_Manager SHALL 基于当前 Best Bid 价格计算成交价并增加虚拟资金
4. THE Order_Manager SHALL 为每笔模拟交易记录：Entry Price、Exit Price、Theoretical PnL、Time Gap、决策原因
5. WHILE 模拟交易模式运行时, THE Order_Manager SHALL 每小时输出一次账户摘要（总 PnL、胜率、平均持仓时间）

### Requirement 6: Telegram 通知

**User Story:** As a 交易员, I want to 通过 Telegram 接收机会通知, so that 我可以实时了解策略发现的套利机会。

#### Acceptance Criteria

1. WHEN Panic_Event 信号通过风控校验时, THE Telegram_Notifier SHALL 发送包含市场名称、价格跌幅、Binance 波动率的通知
2. WHEN 对冲完成时, THE Telegram_Notifier SHALL 发送包含理论 PnL 和持仓时间的通知
3. IF Telegram API 调用失败, THEN THE Telegram_Notifier SHALL 重试 3 次后记录错误日志并继续运行
4. THE Telegram_Notifier SHALL 支持通过环境变量配置 Bot Token 和 Chat ID

### Requirement 7: 容器化部署

**User Story:** As a 运维工程师, I want to 通过 Docker 一键部署机器人, so that 我可以快速在任何环境启动服务。

#### Acceptance Criteria

1. THE PolyPanic_Bot SHALL 提供 Dockerfile 支持构建生产镜像
2. THE PolyPanic_Bot SHALL 提供 docker-compose.yml 支持一键启动所有服务
3. WHEN 使用 docker-compose up 启动时, THE PolyPanic_Bot SHALL 自动创建数据持久化卷
4. THE PolyPanic_Bot SHALL 支持通过环境变量或 .env 文件配置所有运行参数

### Requirement 8: 模块化代码结构

**User Story:** As a 开发者, I want to 代码结构清晰模块化, so that 我可以方便地维护和扩展功能。

#### Acceptance Criteria

1. THE PolyPanic_Bot SHALL 将 Market_Listener、Strategy_Engine、Order_Manager、Data_Recorder 实现为独立模块
2. THE PolyPanic_Bot SHALL 使用 TypeScript 编写并包含完整类型定义
3. THE PolyPanic_Bot SHALL 在关键代码处包含注释解释金融逻辑
4. THE PolyPanic_Bot SHALL 使用依赖注入模式实现模块间解耦
5. THE PolyPanic_Bot SHALL 提供统一的日志模块支持不同级别（DEBUG、INFO、WARN、ERROR）的日志输出
