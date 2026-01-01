/**
 * 测试 Polymarket WebSocket 连接
 * 
 * 使用方式:
 *   POLYMARKET_ASSET_IDS=id1,id2 bun run test-polymarket-ws.ts
 */

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

// 从环境变量读取 Asset IDs，或使用示例占位符
const ASSET_IDS = process.env.POLYMARKET_ASSET_IDS
  ? process.env.POLYMARKET_ASSET_IDS.split(',').map(s => s.trim())
  : ['YOUR_ASSET_ID_1', 'YOUR_ASSET_ID_2'];

// 解析订单簿数据
function parseBookData(item: any) {
  const bids = item.bids || [];
  const asks = item.asks || [];
  const bestBid = bids.length > 0 ? parseFloat(bids[0].price) : 0;
  const bestAsk = asks.length > 0 ? parseFloat(asks[0].price) : 0;
  
  console.log(`  Asset: ${item.asset_id?.substring(0, 20)}...`);
  console.log(`  Best Bid: ${bestBid} (${bids.length} levels)`);
  console.log(`  Best Ask: ${bestAsk} (${asks.length} levels)`);
  if (bids.length > 0) {
    console.log(`  Top Bid: price=${bids[0].price}, size=${bids[0].size}`);
  }
  if (asks.length > 0) {
    console.log(`  Top Ask: price=${asks[0].price}, size=${asks[0].size}`);
  }
}

if (ASSET_IDS[0] === 'YOUR_ASSET_ID_1') {
  console.log('⚠️  请设置 POLYMARKET_ASSET_IDS 环境变量');
  console.log('   示例: POLYMARKET_ASSET_IDS=id1,id2 bun run test-polymarket-ws.ts\n');
  process.exit(1);
}

console.log('🔌 连接 Polymarket WebSocket...');
console.log(`   URL: ${WS_URL}`);
console.log(`   Asset IDs: ${ASSET_IDS.length} 个\n`);

const ws = new WebSocket(WS_URL);

ws.onopen = () => {
  console.log('✅ WebSocket 已连接!\n');
  
  // 发送订阅消息
  const subscribeMsg = {
    type: 'MARKET',
    assets_ids: ASSET_IDS,
    custom_feature_enabled: true,
  };
  
  console.log('📤 发送订阅消息:');
  console.log(JSON.stringify(subscribeMsg, null, 2));
  console.log();
  
  ws.send(JSON.stringify(subscribeMsg));
  
  console.log('⏳ 等待消息...\n');
};

ws.onmessage = (event) => {
  const data = event.data;
  console.log('📥 收到消息:');
  
  try {
    const parsed = JSON.parse(data as string);
    
    // 如果是数组（初始订单簿快照）
    if (Array.isArray(parsed)) {
      console.log(`  类型: 数组 (${parsed.length} 个订单簿)`);
      for (const item of parsed) {
        parseBookData(item);
      }
    } else {
      console.log(`  类型: ${parsed.event_type || '未知'}`);
      console.log(JSON.stringify(parsed, null, 2).substring(0, 800));
    }
  } catch {
    console.log(data);
  }
  console.log();
};

ws.onerror = (error) => {
  console.error('❌ WebSocket 错误:', error);
};

ws.onclose = (event) => {
  console.log(`🔴 WebSocket 关闭: code=${event.code}, reason=${event.reason}`);
};

// 30秒后关闭
setTimeout(() => {
  console.log('\n⏰ 30秒测试结束，关闭连接');
  ws.close();
  process.exit(0);
}, 30000);
