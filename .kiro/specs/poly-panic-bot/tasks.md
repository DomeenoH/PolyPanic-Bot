# Implementation Plan: PolyPanic Bot

## Overview

基于设计文档，按照模块化方式逐步实现 PolyPanic 套利机器人。优先实现数据录制和信号检测核心功能，然后扩展到完整的模拟交易系统。

## Tasks

- [x] 1. 项目初始化和基础设施
  - [x] 1.1 创建项目结构和配置文件
    - 初始化 Bun/TypeScript 项目
    - 配置 tsconfig.json、package.json
    - 创建目录结构
    - _Requirements: 8.1, 8.2_
  - [x] 1.2 实现配置加载器和类型定义
    - 创建 src/config/schema.ts 定义配置类型
    - 创建 src/config/index.ts 实现配置加载
    - 支持环境变量和配置文件
    - _Requirements: 3.6, 6.4_
  - [x] 1.3 实现日志模块
    - 创建 src/logger/logger.ts
    - 支持 DEBUG/INFO/WARN/ERROR 级别
    - 支持结构化日志输出
    - _Requirements: 8.5_

- [x] 2. 数据层实现
  - [x] 2.1 实现 SQLite 数据库封装
    - 创建 src/recorder/db.ts
    - 实现表创建和索引
    - 实现批量写入接口
    - _Requirements: 1.2_
  - [x] 2.2 编写数据库封装属性测试
    - **Property 10: 交易记录完整性**
    - **Validates: Requirements 5.4**
  - [x] 2.3 实现滑动窗口数据结构
    - 创建 src/risk/sliding-window.ts
    - 支持时间窗口自动清理
    - 支持最大/最小值查询
    - _Requirements: 2.2_
  - [x] 2.4 编写滑动窗口属性测试
    - **Property 1: 滑动窗口数据完整性**
    - **Validates: Requirements 2.2**

- [x] 3. Checkpoint - 确保基础设施测试通过
  - 运行所有测试，确保通过
  - 如有问题请询问用户

- [x] 4. 市场监听器实现
  - [x] 4.1 实现监听器基类
    - 创建 src/listeners/base.listener.ts
    - 实现 WebSocket 连接管理
    - 实现自动重连逻辑
    - _Requirements: 1.3, 2.4_
  - [x] 4.2 实现 Binance 监听器
    - 创建 src/listeners/binance.listener.ts
    - 连接 wss://fstream.binance.com/ws/btcusdt@aggTrade
    - 解析 aggTrade 消息格式
    - _Requirements: 2.1_
  - [x] 4.3 实现 Polymarket 监听器
    - 创建 src/listeners/polymarket.listener.ts
    - 连接 Polymarket CLOB WebSocket
    - 解析 price_change 和 book 消息
    - _Requirements: 1.1_
  - [x] 4.4 编写监听器单元测试
    - 测试消息解析正确性
    - 测试重连逻辑
    - _Requirements: 1.3, 2.4_

- [x] 5. 数据记录器实现
  - [x] 5.1 实现数据记录器
    - 创建 src/recorder/data.recorder.ts
    - 实现高频批量写入
    - 实现统计信息输出
    - _Requirements: 1.2, 1.4_
  - [x] 5.2 实现数据库文件轮转
    - 检测文件大小
    - 自动创建新文件
    - _Requirements: 1.5_

- [x] 6. Checkpoint - 确保数据录制功能可用
  - 运行所有测试，确保通过
  - 如有问题请询问用户

- [x] 7. 风控模块实现
  - [x] 7.1 实现风控控制器
    - 创建 src/risk/risk.controller.ts
    - 维护 Binance 价格滑动窗口
    - 实现波动率计算
    - 实现数据新鲜度检查
    - _Requirements: 2.3, 2.5_
  - [x] 7.2 编写波动率计算属性测试
    - **Property 2: 波动率计算正确性**
    - **Validates: Requirements 2.3**
  - [x] 7.3 编写数据新鲜度属性测试
    - **Property 3: 数据新鲜度检查**
    - **Validates: Requirements 2.5**

- [x] 8. 策略引擎实现
  - [x] 8.1 实现恐慌信号检测
    - 创建 src/strategy/strategy.engine.ts
    - 维护 Polymarket 价格历史
    - 实现价格跌幅检测逻辑
    - _Requirements: 3.1_
  - [x] 8.2 编写恐慌信号检测属性测试
    - **Property 4: 恐慌信号检测正确性**
    - **Validates: Requirements 3.1**
  - [x] 8.3 实现风控校验集成
    - 集成 RiskController 进行 Binance 波动率校验
    - 实现信号过滤逻辑
    - _Requirements: 3.2, 3.3, 3.4_
  - [x] 8.4 编写风控校验属性测试
    - **Property 5: 风控校验正确性**
    - **Validates: Requirements 3.2, 3.3, 3.4**
  - [x] 8.5 实现对冲信号检测
    - 监控持仓价格和反方向 Ask
    - 实现对冲条件判断
    - _Requirements: 4.1, 4.2_
  - [x] 8.6 编写对冲条件属性测试
    - **Property 6: 对冲条件判断正确性**
    - **Validates: Requirements 4.2**
  - [x] 8.7 实现超时平仓逻辑
    - 监控持仓时间
    - 触发强制平仓信号
    - _Requirements: 4.5_
  - [x] 8.8 编写超时平仓属性测试
    - **Property 8: 超时平仓触发正确性**
    - **Validates: Requirements 4.5**

- [x] 9. Checkpoint - 确保策略引擎测试通过
  - 运行所有测试，确保通过
  - 如有问题请询问用户

- [x] 10. 订单管理器实现
  - [x] 10.1 实现订单管理器核心
    - 创建 src/order/order.manager.ts
    - 实现虚拟账户管理
    - 实现持仓跟踪
    - _Requirements: 5.1_
  - [x] 10.2 实现模拟交易执行
    - 实现买入/卖出模拟
    - 实现资金计算
    - _Requirements: 5.2, 5.3_
  - [x] 10.3 编写资金计算属性测试
    - **Property 9: 资金计算守恒**
    - **Validates: Requirements 5.2, 5.3**
  - [x] 10.4 实现 PnL 计算
    - 计算理论盈亏
    - 记录交易详情
    - _Requirements: 4.4, 5.4_
  - [x] 10.5 编写 PnL 计算属性测试
    - **Property 7: PnL 计算正确性**
    - **Validates: Requirements 4.4**

- [x] 11. Telegram 通知实现
  - [x] 11.1 实现 Telegram 通知器
    - 创建 src/notifier/telegram.notifier.ts
    - 实现消息发送
    - 实现重试逻辑
    - _Requirements: 6.1, 6.2, 6.3_
  - [x] 11.2 编写通知器单元测试
    - 测试消息格式化
    - 测试重试逻辑
    - _Requirements: 6.3_

- [x] 12. 应用集成
  - [x] 12.1 实现应用主类
    - 创建 src/app.ts
    - 实现模块初始化和连接
    - 实现事件总线连接
    - _Requirements: 8.4_
  - [x] 12.2 实现应用入口
    - 创建 src/index.ts
    - 实现命令行参数解析
    - 支持 recorder/paper_trading/both 模式
    - _Requirements: 8.1_
  - [x] 12.3 编写集成测试
    - 测试完整数据流
    - 测试模式切换
    - _Requirements: 8.1_

- [x] 13. Checkpoint - 确保应用集成测试通过
  - 运行所有测试，确保通过
  - 如有问题请询问用户

- [x] 14. 容器化部署
  - [x] 14.1 创建 Dockerfile
    - 基于 oven/bun 镜像
    - 多阶段构建优化
    - _Requirements: 7.1_
  - [x] 14.2 创建 docker-compose.yml
    - 配置数据卷持久化
    - 配置环境变量
    - _Requirements: 7.2, 7.3, 7.4_
  - [x] 14.3 创建配置示例文件
    - 创建 .env.example
    - 创建 config.example.json
    - _Requirements: 7.4_

- [x] 15. Final Checkpoint - 确保所有测试通过
  - 运行完整测试套件 ✅ 65 tests passed
  - 验证 Docker 构建 (Dockerfile 已创建，需要 Docker 环境验证)
  - 如有问题请询问用户

## Notes

- 所有任务（包括测试任务）都是必须执行的
- 每个 Checkpoint 用于验证阶段性成果
- 属性测试使用 fast-check 库，每个测试至少运行 100 次
- 优先实现数据录制功能（任务 1-6），这是后续回测的基础
