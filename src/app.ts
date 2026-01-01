/**
 * PolyPanic Bot - 应用主类
 * 
 * 负责模块初始化、事件连接和生命周期管理：
 * - 初始化所有模块
 * - 连接事件总线
 * - 管理应用生命周期
 * 
 * 支持三种运行模式：
 * - recorder: 仅数据录制
 * - paper_trading: 仅模拟交易
 * - both: 同时运行
 */

import type { AppConfig } from './config/schema';
import type { ILogger } from './logger/logger';
import { createLogger } from './logger/logger';
import { BinanceListener } from './listeners/binance.listener';
import { PolymarketListener } from './listeners/polymarket.listener';
import { RiskController } from './risk/risk.controller';
import { StrategyEngine } from './strategy/strategy.engine';
import { OrderManager } from './order/order.manager';
import { DataRecorder } from './recorder/data.recorder';
import { TelegramNotifier } from './notifier/telegram.notifier';
import type { MarketTick, PanicEvent, HedgeSignal, Position } from './types';

/**
 * 应用状态
 */
export type AppState = 'stopped' | 'starting' | 'running' | 'stopping';

/**
 * 应用主类
 */
export class App {
  private config: AppConfig;
  private logger: ILogger;
  private state: AppState = 'stopped';

  // 模块实例
  private binanceListener: BinanceListener | null = null;
  private polymarketListener: PolymarketListener | null = null;
  private riskController: RiskController | null = null;
  private strategyEngine: StrategyEngine | null = null;
  private orderManager: OrderManager | null = null;
  private dataRecorder: DataRecorder | null = null;
  private telegramNotifier: TelegramNotifier | null = null;

  constructor(config: AppConfig) {
    this.config = config;
    this.logger = createLogger(config.logger);
  }

  /**
   * 启动应用
   */
  async start(): Promise<void> {
    if (this.state !== 'stopped') {
      this.logger.warn('应用已在运行中');
      return;
    }

    this.state = 'starting';
    this.logger.info('PolyPanic Bot 启动中...', { mode: this.config.mode });

    try {
      // 初始化模块
      await this.initializeModules();

      // 连接事件
      this.connectEvents();

      // 启动监听器
      await this.startListeners();

      this.state = 'running';
      this.logger.info('PolyPanic Bot 启动完成');

      // 发送启动通知
      if (this.telegramNotifier?.isEnabled()) {
        await this.telegramNotifier.notifySystemAlert(
          '🚀 PolyPanic Bot 已启动',
          `运行模式: ${this.config.mode}\n初始资金: ${this.config.order.initialBalance} USDC`
        );
      }
    } catch (error) {
      this.state = 'stopped';
      this.logger.error('应用启动失败', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  /**
   * 停止应用
   */
  async stop(): Promise<void> {
    if (this.state !== 'running') {
      return;
    }

    this.state = 'stopping';
    this.logger.info('PolyPanic Bot 停止中...');

    try {
      // 停止监听器
      this.binanceListener?.disconnect();
      this.polymarketListener?.disconnect();

      // 停止策略引擎
      this.strategyEngine?.stop();

      // 关闭数据记录器
      await this.dataRecorder?.close();

      // 发送停止通知
      if (this.telegramNotifier?.isEnabled()) {
        const accountState = this.orderManager?.getAccountState();
        await this.telegramNotifier.notifySystemAlert(
          '🛑 PolyPanic Bot 已停止',
          accountState
            ? `总 PnL: ${accountState.totalPnL.toFixed(2)} USDC\n胜率: ${accountState.totalTrades > 0 ? ((accountState.winCount / accountState.totalTrades) * 100).toFixed(1) : 0}%`
            : '无交易数据'
        );
      }

      this.state = 'stopped';
      this.logger.info('PolyPanic Bot 已停止');
    } catch (error) {
      this.logger.error('应用停止时出错', error instanceof Error ? error : new Error(String(error)));
      this.state = 'stopped';
    }
  }

  /**
   * 初始化模块
   */
  private async initializeModules(): Promise<void> {
    const mode = this.config.mode;

    // 始终初始化 Telegram 通知器
    this.telegramNotifier = new TelegramNotifier(this.config.telegram, this.logger);

    // 数据录制模式或两者模式
    if (mode === 'recorder' || mode === 'both') {
      this.dataRecorder = new DataRecorder(this.config.recorder, this.logger);
      await this.dataRecorder.init();
      this.logger.info('数据记录器已初始化');
    }

    // 模拟交易模式或两者模式
    if (mode === 'paper_trading' || mode === 'both') {
      this.riskController = new RiskController(this.config.risk, this.logger);
      this.strategyEngine = new StrategyEngine(
        this.config.strategy,
        this.riskController,
        this.logger
      );
      this.orderManager = new OrderManager(
        { initialBalance: this.config.order.initialBalance, positionSize: this.config.order.maxPositionSize },
        this.logger
      );
      this.logger.info('交易模块已初始化');
    }

    // 初始化监听器
    this.binanceListener = new BinanceListener(this.config.binance, this.logger);
    this.polymarketListener = new PolymarketListener(this.config.polymarket, this.logger);
    this.logger.info('市场监听器已初始化');
  }

  // 调试计数器
  private binanceTickCount = 0;
  private polyTickCount = 0;
  private lastLogTime = 0;
  private lastBinanceTick: MarketTick | null = null;
  private lastPolyTick: MarketTick | null = null;

  // 多市场价格历史（用于K线图）
  private priceHistory: Map<string, Array<{ price: number; timestamp: number }>> = new Map();
  private marketTicks: Map<string, MarketTick> = new Map();
  private readonly MAX_HISTORY_POINTS = 100; // 保留最近100个数据点

  /**
   * 连接事件
   */
  private connectEvents(): void {
    const mode = this.config.mode;

    // Binance tick 事件
    this.binanceListener?.on('tick', (tick: MarketTick) => {
      this.binanceTickCount++;
      this.lastBinanceTick = tick;
      
      // 记录 BTC 价格历史
      if (tick.lastPrice) {
        if (!this.priceHistory.has('btc')) {
          this.priceHistory.set('btc', []);
        }
        const history = this.priceHistory.get('btc')!;
        history.push({ price: tick.lastPrice, timestamp: tick.timestamp });
        while (history.length > this.MAX_HISTORY_POINTS) {
          history.shift();
        }
      }
      
      // 每 5 秒输出一次统计
      const now = Date.now();
      if (now - this.lastLogTime > 5000) {
        this.logger.info('📊 实时数据统计', {
          binanceTicks: this.binanceTickCount,
          polyTicks: this.polyTickCount,
          btcPrice: tick.lastPrice?.toFixed(2),
          markets: this.marketTicks.size,
        });
        this.lastLogTime = now;
      }

      // 数据录制
      if (mode === 'recorder' || mode === 'both') {
        this.dataRecorder?.record(tick);
      }

      // 策略处理
      if (mode === 'paper_trading' || mode === 'both') {
        this.strategyEngine?.processBinanceTick(tick);
      }
    });

    // Polymarket tick 事件
    this.polymarketListener?.on('tick', (tick: MarketTick) => {
      this.polyTickCount++;
      this.lastPolyTick = tick;

      // 记录多市场数据
      if (tick.assetId) {
        this.marketTicks.set(tick.assetId, tick);
        this.addPriceHistory(tick.assetId, tick);
      }

      // 数据录制
      if (mode === 'recorder' || mode === 'both') {
        this.dataRecorder?.record(tick);
      }

      // 策略处理
      if (mode === 'paper_trading' || mode === 'both') {
        this.strategyEngine?.processPolyTick(tick);
      }
    });

    // 策略事件（仅交易模式）
    if (mode === 'paper_trading' || mode === 'both') {
      // 恐慌信号
      this.strategyEngine?.on('panic', async (event: PanicEvent) => {
        this.logger.info('收到恐慌信号', {
          assetId: event.assetId,
          dropPercent: event.dropPercent.toFixed(2),
          riskPassed: event.riskCheck.passed,
        });

        // 执行入场
        const position = this.orderManager?.executePanicEntry(event);
        if (position) {
          this.strategyEngine?.registerPosition(position);
        }

        // 发送通知
        await this.telegramNotifier?.notifyPanicOpportunity(event);
      });

      // 对冲信号
      this.strategyEngine?.on('hedge', async (signal: HedgeSignal) => {
        this.logger.info('收到对冲信号', {
          positionAssetId: signal.positionAssetId,
          totalCost: signal.totalCost.toFixed(4),
          expectedProfit: signal.expectedProfit.toFixed(4),
        });

        // 执行对冲
        const pnl = this.orderManager?.executeHedge(signal);
        if (pnl) {
          // 从策略引擎移除持仓
          const positions = this.orderManager?.getOpenPositions() || [];
          const closedPosition = positions.find(p => p.assetId === signal.positionAssetId);
          if (closedPosition) {
            this.strategyEngine?.removePosition(closedPosition.id);
          }

          // 发送通知
          await this.telegramNotifier?.notifyHedgeComplete(signal, pnl);
        }
      });

      // 超时信号
      this.strategyEngine?.on('timeout', async (position: Position) => {
        this.logger.warn('持仓超时', { positionId: position.id });

        // 获取当前价格（使用入场价作为近似）
        const currentPrice = position.entryPrice;
        const pnl = this.orderManager?.executeForceClose(position, currentPrice);
        if (pnl) {
          this.strategyEngine?.removePosition(position.id);
          await this.telegramNotifier?.notifyPositionExpired(position, pnl);
        }
      });
    }

    // 连接状态事件
    this.binanceListener?.on('connected', () => {
      this.logger.info('Binance WebSocket 已连接');
    });

    this.binanceListener?.on('disconnected', () => {
      this.logger.warn('Binance WebSocket 已断开');
    });

    this.polymarketListener?.on('connected', () => {
      this.logger.info('Polymarket WebSocket 已连接');
    });

    this.polymarketListener?.on('disconnected', () => {
      this.logger.warn('Polymarket WebSocket 已断开');
    });
  }

  /**
   * 启动监听器
   */
  private async startListeners(): Promise<void> {
    // 启动 Binance 监听器
    await this.binanceListener?.connect().catch(err => {
      this.logger.warn('Binance 连接失败，将自动重试', { error: String(err) });
    });

    // 启动 Polymarket 监听器
    await this.polymarketListener?.connect().catch(err => {
      this.logger.warn('Polymarket 连接失败，将自动重试', { error: String(err) });
    });
  }

  /**
   * 获取应用状态
   */
  getState(): AppState {
    return this.state;
  }

  /**
   * 获取账户状态
   */
  getAccountState() {
    return this.orderManager?.getAccountState();
  }

  /**
   * 获取记录器统计
   */
  getRecorderStats() {
    return this.dataRecorder?.getStats();
  }

  /**
   * 获取 tick 统计（用于 GUI）
   */
  getTickStats() {
    return {
      binanceTickCount: this.binanceTickCount,
      polyTickCount: this.polyTickCount,
      lastBinanceTick: this.lastBinanceTick,
      lastPolyTick: this.lastPolyTick,
    };
  }

  /**
   * 获取持仓列表
   */
  getOpenPositions() {
    return this.orderManager?.getOpenPositions() || [];
  }

  /**
   * 获取配置
   */
  getConfig() {
    return this.config;
  }

  /**
   * 添加价格历史记录
   */
  private addPriceHistory(assetId: string, tick: MarketTick): void {
    if (!this.priceHistory.has(assetId)) {
      this.priceHistory.set(assetId, []);
    }
    const history = this.priceHistory.get(assetId)!;
    const price = tick.bestBid > 0 && tick.bestAsk > 0 
      ? (tick.bestBid + tick.bestAsk) / 2 
      : tick.bestBid || tick.bestAsk || 0;
    
    if (price > 0) {
      history.push({ price, timestamp: tick.timestamp });
      // 保留最近的数据点
      while (history.length > this.MAX_HISTORY_POINTS) {
        history.shift();
      }
    }
  }

  /**
   * 获取所有市场数据（用于多市场GUI）
   */
  getMarketsData() {
    const markets: Array<{
      assetId: string;
      symbol: string;
      bestBid: number;
      bestAsk: number;
      midPrice: number;
      priceHistory: Array<{ price: number; timestamp: number }>;
      lastUpdate: number;
    }> = [];

    for (const [assetId, tick] of this.marketTicks) {
      const history = this.priceHistory.get(assetId) || [];
      const midPrice = tick.bestBid > 0 && tick.bestAsk > 0 
        ? (tick.bestBid + tick.bestAsk) / 2 
        : tick.bestBid || tick.bestAsk || 0;
      
      markets.push({
        assetId,
        symbol: tick.symbol,
        bestBid: tick.bestBid,
        bestAsk: tick.bestAsk,
        midPrice,
        priceHistory: history,
        lastUpdate: tick.timestamp,
      });
    }

    return markets;
  }

  /**
   * 获取 Binance 价格历史
   */
  getBtcPriceHistory() {
    return this.priceHistory.get('btc') || [];
  }
}

/**
 * 创建应用实例
 */
export function createApp(config: AppConfig): App {
  return new App(config);
}
