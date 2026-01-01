/**
 * PolyPanic Bot - 应用入口
 * 
 * Polymarket 自动化套利/做市机器人
 * 通过监听 Polymarket 和 Binance 数据，捕捉流动性错杀机会
 * 
 * 使用方式:
 *   bun run src/index.ts [mode]
 * 
 * 模式:
 *   recorder       - 仅数据录制
 *   paper_trading  - 仅模拟交易
 *   both           - 同时运行（默认）
 */

import { loadConfig } from './config';
import { createApp } from './app';
import type { AppMode } from './config/schema';

// 解析命令行参数
function parseArgs(): { mode?: AppMode } {
  const args = process.argv.slice(2);
  const modeArg = args[0];
  
  if (modeArg && ['recorder', 'paper_trading', 'both'].includes(modeArg)) {
    return { mode: modeArg as AppMode };
  }
  
  return {};
}

// 主函数
async function main() {
  const args = parseArgs();
  const config = loadConfig();
  
  // 命令行参数覆盖配置
  if (args.mode) {
    config.mode = args.mode;
  }
  
  // 创建并启动应用
  const app = createApp(config);
  
  // 优雅关闭处理
  const shutdown = async (signal: string) => {
    console.log(`\n收到 ${signal} 信号，正在关闭...`);
    await app.stop();
    process.exit(0);
  };
  
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  
  // 启动应用
  await app.start();
  
  // 定期输出状态
  setInterval(() => {
    const accountState = app.getAccountState();
    const recorderStats = app.getRecorderStats();
    
    if (accountState) {
      console.log(`[状态] 余额: ${accountState.balance.toFixed(2)} | PnL: ${accountState.totalPnL.toFixed(2)} | 胜/负: ${accountState.winCount}/${accountState.lossCount}`);
    }
    
    if (recorderStats) {
      console.log(`[录制] 记录数: ${recorderStats.totalRecords} | 速率: ${recorderStats.recordsPerSecond.toFixed(1)}/s`);
    }
  }, 30000); // 每 30 秒输出一次
}

main().catch((error) => {
  console.error('启动失败:', error);
  process.exit(1);
});
