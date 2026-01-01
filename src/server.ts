/**
 * PolyPanic Bot - Web GUI 服务器 (多市场版)
 * 支持多个 Polymarket 市场并列监控 + K线图
 */

import { createApp, App } from './app';
import { loadConfig } from './config';
import type { AppConfig } from './config/schema';

interface SSEClient { write(data: string): void; }

interface ServerState {
  app: App | null;
  config: AppConfig | null;
  clients: Set<SSEClient>;
  stats: { startTime: number; panicCount: number; hedgeCount: number; };
}

const state: ServerState = {
  app: null,
  config: null,
  clients: new Set(),
  stats: { startTime: Date.now(), panicCount: 0, hedgeCount: 0 },
};

// 市场名称映射（asset ID 前缀 -> 友好名称）- 在前端 JS 中使用
// const MARKET_NAMES 定义在 HTML_SCRIPT 中供前端使用

const HTML_PAGE = '<!DOCTYPE html>' +
'<html lang="zh-CN">' +
'<head>' +
'<meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
'<title>PolyPanic Bot - 多市场监控</title>' +
'<style>' +
'*{margin:0;padding:0;box-sizing:border-box}' +
'body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:linear-gradient(135deg,#0f0f1a 0%,#1a1a2e 50%,#16213e 100%);color:#e8e8e8;min-height:100vh;padding:15px}' +
'.container{max-width:1800px;margin:0 auto}' +
'header{display:flex;justify-content:space-between;align-items:center;margin-bottom:15px;padding:15px 20px;background:rgba(255,255,255,0.03);border-radius:12px;border:1px solid rgba(255,255,255,0.1)}' +
'.logo h1{font-size:20px;color:#00d4ff}' +
'.logo-sub{font-size:11px;color:#888;margin-top:2px}' +
'.controls{display:flex;gap:10px;align-items:center}' +
'.status-badge{padding:6px 14px;border-radius:16px;font-size:12px;font-weight:600;display:flex;align-items:center;gap:5px}' +
'.status-running{background:rgba(0,200,83,0.2);color:#00c853;border:1px solid #00c853}' +
'.status-stopped{background:rgba(255,82,82,0.2);color:#ff5252;border:1px solid #ff5252}' +
'.btn{padding:8px 16px;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;transition:all 0.2s}' +
'.btn-primary{background:#00d4ff;color:#000}' +
'.btn-danger{background:#ff5252;color:#fff}' +
'.btn:hover{transform:translateY(-1px)}' +
'.btn:disabled{opacity:0.5;cursor:not-allowed;transform:none}' +
'.conn-dot{width:6px;height:6px;border-radius:50%;display:inline-block}' +
'.conn-dot.connected{background:#00c853;box-shadow:0 0 6px #00c853}' +
'.conn-dot.disconnected{background:#ff5252}' +
'.section-title{font-size:13px;color:#888;margin-bottom:10px;display:flex;align-items:center;gap:8px}' +
'.btc-card{background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.3);border-radius:12px;padding:15px;margin-bottom:15px}' +
'.btc-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}' +
'.btc-price{font-size:28px;font-weight:700;color:#f7931a}' +
'.btc-info{font-size:11px;color:#888;display:flex;align-items:center;gap:8px}' +
'.btc-chart{height:80px;background:rgba(0,0,0,0.2);border-radius:8px;overflow:hidden}' +
'.markets-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:15px;margin-bottom:15px}' +
'.market-card{background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:15px;transition:border-color 0.3s}' +
'.market-card:hover{border-color:rgba(0,212,255,0.3)}' +
'.market-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}' +
'.market-name{font-size:14px;font-weight:600;color:#fff;max-width:200px}' +
'.market-id{font-size:10px;color:#666;margin-top:2px;font-family:monospace}' +
'.market-price{text-align:right}' +
'.market-mid{font-size:24px;font-weight:700;color:#00d4ff}' +
'.market-spread{font-size:11px;color:#888;margin-top:2px}' +
'.prob-bar{height:20px;background:rgba(255,82,82,0.3);border-radius:4px;overflow:hidden;margin:10px 0}' +
'.prob-fill{height:100%;background:linear-gradient(90deg,#00c853,#00d4ff);transition:width 0.3s;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#000}' +
'.market-chart{height:100px;background:rgba(0,0,0,0.2);border-radius:8px;margin-top:10px;position:relative;overflow:hidden}' +
'.chart-canvas{width:100%;height:100%}' +
'.market-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}' +
'.stat-box{background:rgba(0,0,0,0.2);border-radius:6px;padding:8px;text-align:center}' +
'.stat-val{font-size:14px;font-weight:600;color:#fff}' +
'.stat-lbl{font-size:9px;color:#888;margin-top:2px}' +
'.bottom-grid{display:grid;grid-template-columns:1fr 1fr;gap:15px}' +
'@media(max-width:900px){.bottom-grid{grid-template-columns:1fr}}' +
'.card{background:rgba(255,255,255,0.03);border-radius:12px;padding:15px;border:1px solid rgba(255,255,255,0.08)}' +
'.card-title{font-size:12px;color:#888;margin-bottom:10px;text-transform:uppercase;letter-spacing:0.5px}' +
'.account-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}' +
'.account-item{background:rgba(0,0,0,0.2);border-radius:8px;padding:10px;text-align:center}' +
'.account-val{font-size:18px;font-weight:700;color:#fff}' +
'.account-val.positive{color:#00c853}' +
'.account-val.negative{color:#ff5252}' +
'.account-lbl{font-size:10px;color:#888;margin-top:3px}' +
'.events-list{max-height:200px;overflow-y:auto}' +
'.event-item{padding:8px;margin-bottom:6px;background:rgba(0,0,0,0.2);border-radius:6px;border-left:3px solid #444;font-size:12px}' +
'.event-item.panic{border-left-color:#ff9800;background:rgba(255,152,0,0.1)}' +
'.event-item.hedge{border-left-color:#00c853;background:rgba(0,200,83,0.1)}' +
'.event-item.system{border-left-color:#00d4ff}' +
'.event-header{display:flex;justify-content:space-between;margin-bottom:3px}' +
'.event-type{font-weight:600}' +
'.event-time{color:#666;font-size:10px}' +
'.event-detail{color:#aaa;font-size:11px}' +
'.empty-state{text-align:center;padding:30px;color:#666}' +
'.no-data{color:#666;font-size:12px;text-align:center;padding:20px}' +
'</style>' +
'</head>' +
'<body>' +
'<div class="container">';

const HTML_HEADER = '' +
'<header>' +
'<div class="logo">' +
'<h1>🚀 PolyPanic Bot</h1>' +
'<div class="logo-sub">BTC相关预测市场 · 多市场并列监控</div>' +
'</div>' +
'<div class="controls">' +
'<span id="status" class="status-badge status-stopped"><span class="conn-dot disconnected"></span> 已停止</span>' +
'<button id="startBtn" class="btn btn-primary" onclick="startBot()">▶ 启动</button>' +
'<button id="stopBtn" class="btn btn-danger" onclick="stopBot()" disabled>■ 停止</button>' +
'</div>' +
'</header>';

const HTML_BTC = '' +
'<div class="btc-card">' +
'<div class="btc-header">' +
'<div>' +
'<div class="section-title">📊 Binance BTC/USDT 实时价格（风控参考）</div>' +
'<div class="btc-price" id="btcPrice">--</div>' +
'</div>' +
'<div class="btc-info">' +
'<span class="conn-dot" id="binanceDot"></span>' +
'<span id="binanceStatus">未连接</span>' +
'<span>·</span>' +
'<span id="binanceTicks">0</span> ticks' +
'</div>' +
'</div>' +
'<div class="btc-chart"><canvas id="btcChart" class="chart-canvas"></canvas></div>' +
'</div>';

const HTML_MARKETS = '' +
'<div class="section-title">🎯 Polymarket BTC相关预测市场</div>' +
'<div class="markets-grid" id="marketsGrid">' +
'<div class="no-data">启动后将显示市场数据...</div>' +
'</div>';

const HTML_BOTTOM = '' +
'<div class="bottom-grid">' +
'<div class="card">' +
'<div class="card-title">💰 模拟账户</div>' +
'<div class="account-grid">' +
'<div class="account-item"><div class="account-val" id="balance">$10,000</div><div class="account-lbl">账户余额</div></div>' +
'<div class="account-item"><div class="account-val" id="totalPnl">$0.00</div><div class="account-lbl">总盈亏</div></div>' +
'<div class="account-item"><div class="account-val" id="winRate">0%</div><div class="account-lbl">胜率</div></div>' +
'<div class="account-item"><div class="account-val" id="tradeCount">0</div><div class="account-lbl">交易次数</div></div>' +
'</div>' +
'</div>' +
'<div class="card">' +
'<div class="card-title">📜 实时日志</div>' +
'<div class="events-list" id="eventsList">' +
'<div class="event-item system"><div class="event-header"><span class="event-type">💡 提示</span></div><div class="event-detail">点击启动按钮开始监控</div></div>' +
'</div>' +
'</div>' +
'</div>' +
'</div>';

const HTML_SCRIPT = '' +
'<script>' +
'let eventSource=null,isRunning=false,marketCharts={},btcChartCtx=null;' +
'function formatPrice(p,d){if(p==null)return"--";const n=parseFloat(p);if(isNaN(n))return"--";return n>1000?"$"+n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):n.toFixed(d||4)}' +
'function formatTime(ts){return new Date(ts).toLocaleTimeString("zh-CN")}' +
'function drawChart(canvas,data,color,isPrice){' +
'if(!canvas||!data||data.length<2)return;' +
'const ctx=canvas.getContext("2d");' +
'const w=canvas.width=canvas.offsetWidth*2;' +
'const h=canvas.height=canvas.offsetHeight*2;' +
'ctx.scale(2,2);' +
'const cw=w/2,ch=h/2;' +
'ctx.clearRect(0,0,cw,ch);' +
'const prices=data.map(d=>d.price);' +
'const min=Math.min(...prices);' +
'const max=Math.max(...prices);' +
'const range=max-min||0.01;' +
'const pad=5;' +
'ctx.strokeStyle=color;' +
'ctx.lineWidth=1.5;' +
'ctx.beginPath();' +
'for(let i=0;i<data.length;i++){' +
'const x=pad+(cw-2*pad)*(i/(data.length-1));' +
'const y=ch-pad-(ch-2*pad)*((prices[i]-min)/range);' +
'if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);' +
'}' +
'ctx.stroke();' +
'ctx.fillStyle="rgba(255,255,255,0.5)";' +
'ctx.font="9px sans-serif";' +
'if(isPrice){ctx.fillText(formatPrice(max,0),2,12);ctx.fillText(formatPrice(min,0),2,ch-2);}' +
'else{ctx.fillText((max*100).toFixed(1)+"%",2,12);ctx.fillText((min*100).toFixed(1)+"%",2,ch-2);}' +
'}' +
'function renderMarkets(markets){' +
'const grid=document.getElementById("marketsGrid");' +
'if(!markets||markets.length===0){grid.innerHTML="<div class=\\"no-data\\">等待市场数据...</div>";return;}' +
'let html="";' +
'for(const m of markets){' +
'const prob=(m.midPrice*100).toFixed(1);' +
'const spread=((m.bestAsk-m.bestBid)*100).toFixed(2);' +
'const name=getMarketName(m.assetId);' +
'const shortId=m.assetId.substring(0,12)+"...";' +
'html+="<div class=\\"market-card\\">";' +
'html+="<div class=\\"market-header\\">";' +
'html+="<div><div class=\\"market-name\\">"+name+"</div><div class=\\"market-id\\">"+shortId+"</div></div>";' +
'html+="<div class=\\"market-price\\"><div class=\\"market-mid\\">"+prob+"%</div><div class=\\"market-spread\\">Spread: "+spread+"%</div></div>";' +
'html+="</div>";' +
'html+="<div class=\\"prob-bar\\"><div class=\\"prob-fill\\" style=\\"width:"+prob+"%\\">"+prob+"%</div></div>";' +
'html+="<div class=\\"market-stats\\">";' +
'html+="<div class=\\"stat-box\\"><div class=\\"stat-val\\">"+m.bestBid.toFixed(4)+"</div><div class=\\"stat-lbl\\">Best Bid</div></div>";' +
'html+="<div class=\\"stat-box\\"><div class=\\"stat-val\\">"+m.bestAsk.toFixed(4)+"</div><div class=\\"stat-lbl\\">Best Ask</div></div>";' +
'html+="<div class=\\"stat-box\\"><div class=\\"stat-val\\">"+(m.priceHistory?m.priceHistory.length:0)+"</div><div class=\\"stat-lbl\\">数据点</div></div>";' +
'html+="</div>";' +
'html+="<div class=\\"market-chart\\"><canvas id=\\"chart_"+m.assetId.substring(0,8)+"\\" class=\\"chart-canvas\\"></canvas></div>";' +
'html+="</div>";' +
'}' +
'grid.innerHTML=html;' +
'setTimeout(function(){' +
'for(const m of markets){' +
'if(m.priceHistory&&m.priceHistory.length>1){' +
'const canvas=document.getElementById("chart_"+m.assetId.substring(0,8));' +
'if(canvas)drawChart(canvas,m.priceHistory,"#00d4ff",false);' +
'}' +
'}' +
'},50);' +
'}' +
'const MARKET_NAMES={"95047670":"BTC跌至$70K?","10037575":"BTC达到$200K?","85949163":"BTC达到$130K?","36921569":"MicroStrategy卖BTC?"};' +
'function getMarketName(id){const p=id.substring(0,8);return MARKET_NAMES[p]||"PM:"+p;}' +
'function updateUI(data){' +
'if(data.btcPrice){document.getElementById("btcPrice").textContent=formatPrice(data.btcPrice);}' +
'if(data.btcHistory&&data.btcHistory.length>1){const c=document.getElementById("btcChart");if(c)drawChart(c,data.btcHistory,"#f7931a",true);}' +
'if(data.binanceTicks!=null)document.getElementById("binanceTicks").textContent=data.binanceTicks;' +
'if(data.running){document.getElementById("binanceDot").className="conn-dot connected";document.getElementById("binanceStatus").textContent="已连接";}' +
'if(data.markets)renderMarkets(data.markets);' +
'if(data.account){document.getElementById("balance").textContent=formatPrice(data.account.balance);var pnl=data.account.totalPnL||0,pnlEl=document.getElementById("totalPnl");pnlEl.textContent=(pnl>=0?"+":"")+formatPrice(pnl);pnlEl.className="account-val "+(pnl>=0?"positive":"negative");document.getElementById("winRate").textContent=data.account.totalTrades>0?((data.account.winCount/data.account.totalTrades)*100).toFixed(0)+"%":"0%";document.getElementById("tradeCount").textContent=data.account.totalTrades||0;}' +
'}' +
'function addEventLog(type,data,ts){var list=document.getElementById("eventsList"),item=document.createElement("div");item.className="event-item "+type;var icon="📌",label=type,detail=JSON.stringify(data);if(type==="panic"){icon="🔥";label="恐慌信号";detail="检测到价格暴跌";}else if(type==="hedge"){icon="✅";label="对冲完成";}else if(type==="system"){icon="💡";label="系统";detail=data.message||JSON.stringify(data);}else if(type==="tick")return;item.innerHTML="<div class=\\"event-header\\"><span class=\\"event-type\\">"+icon+" "+label+"</span><span class=\\"event-time\\">"+formatTime(ts)+"</span></div><div class=\\"event-detail\\">"+detail+"</div>";list.insertBefore(item,list.firstChild);while(list.children.length>30)list.removeChild(list.lastChild);}' +
'function connectSSE(){if(eventSource)eventSource.close();eventSource=new EventSource("/events");eventSource.addEventListener("state",function(e){updateUI(JSON.parse(e.data));});eventSource.addEventListener("event",function(e){var d=JSON.parse(e.data);addEventLog(d.type,d.data,d.timestamp);});eventSource.onerror=function(){setTimeout(connectSSE,3000);};}' +
'async function startBot(){try{var res=await fetch("/api/start",{method:"POST"});var data=await res.json();if(data.success){isRunning=true;document.getElementById("status").innerHTML="<span class=\\"conn-dot connected\\"></span> 运行中";document.getElementById("status").className="status-badge status-running";document.getElementById("startBtn").disabled=true;document.getElementById("stopBtn").disabled=false;addEventLog("system",{message:"机器人已启动"},Date.now());}}catch(err){addEventLog("system",{message:"启动失败: "+err.message},Date.now());}}' +
'async function stopBot(){try{var res=await fetch("/api/stop",{method:"POST"});var data=await res.json();if(data.success){isRunning=false;document.getElementById("status").innerHTML="<span class=\\"conn-dot disconnected\\"></span> 已停止";document.getElementById("status").className="status-badge status-stopped";document.getElementById("startBtn").disabled=false;document.getElementById("stopBtn").disabled=true;document.getElementById("binanceDot").className="conn-dot disconnected";document.getElementById("binanceStatus").textContent="未连接";addEventLog("system",{message:"机器人已停止"},Date.now());}}catch(err){console.error(err);}}' +
'connectSSE();' +
'fetch("/api/status").then(function(r){return r.json();}).then(function(data){if(data.running){isRunning=true;document.getElementById("status").innerHTML="<span class=\\"conn-dot connected\\"></span> 运行中";document.getElementById("status").className="status-badge status-running";document.getElementById("startBtn").disabled=true;document.getElementById("stopBtn").disabled=false;}updateUI(data);});' +
'</script>' +
'</body></html>';

const HTML_FULL = HTML_PAGE + HTML_HEADER + HTML_BTC + HTML_MARKETS + HTML_BOTTOM + HTML_SCRIPT;

// HTTP 服务器
const server = Bun.serve({
  port: 3000,
  
  async fetch(req) {
    const url = new URL(req.url);
    
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(HTML_FULL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    
    if (url.pathname === '/events') {
      const stream = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          const client: SSEClient = { write(data: string) { controller.enqueue(encoder.encode(data)); } };
          state.clients.add(client);
          const init = getFullState();
          client.write("event: state\ndata: " + JSON.stringify(init) + "\n\n");
          const interval = setInterval(() => {
            client.write("event: state\ndata: " + JSON.stringify(getFullState()) + "\n\n");
          }, 1000);
          req.signal.addEventListener('abort', () => { clearInterval(interval); state.clients.delete(client); });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' } });
    }
    
    if (url.pathname === '/api/status') {
      return Response.json(getFullState());
    }
    
    if (url.pathname === '/api/start' && req.method === 'POST') {
      try {
        if (!state.app || state.app.getState() === 'stopped') {
          state.config = loadConfig();
          state.app = createApp(state.config);
          await state.app.start();
          state.stats.startTime = Date.now();
        }
        return Response.json({ success: true });
      } catch (error) {
        return Response.json({ success: false, error: String(error) }, { status: 500 });
      }
    }
    
    if (url.pathname === '/api/stop' && req.method === 'POST') {
      try {
        if (state.app && state.app.getState() === 'running') { await state.app.stop(); }
        return Response.json({ success: true });
      } catch (error) {
        return Response.json({ success: false, error: String(error) }, { status: 500 });
      }
    }
    
    return new Response('Not Found', { status: 404 });
  },
});

function getFullState() {
  const account = state.app?.getAccountState();
  const appState = state.app?.getState() || 'stopped';
  const tickStats = state.app?.getTickStats() || { binanceTickCount: 0, polyTickCount: 0, lastBinanceTick: null, lastPolyTick: null };
  const markets = state.app?.getMarketsData() || [];
  const btcHistory = state.app?.getBtcPriceHistory() || [];
  
  return {
    running: appState === 'running',
    mode: state.config?.mode || '--',
    btcPrice: tickStats.lastBinanceTick?.lastPrice,
    btcHistory,
    binanceTicks: tickStats.binanceTickCount,
    polyTicks: tickStats.polyTickCount,
    markets,
    uptime: appState === 'running' ? Date.now() - state.stats.startTime : 0,
    panicCount: state.stats.panicCount,
    hedgeCount: state.stats.hedgeCount,
    account: account || { balance: state.config?.order?.initialBalance || 10000, totalPnL: 0, winCount: 0, lossCount: 0, totalTrades: 0 },
  };
}

console.log("\n" +
"╔═══════════════════════════════════════════════════════════╗\n" +
"║                                                           ║\n" +
"║   🚀 PolyPanic Bot - 多市场监控版                         ║\n" +
"║                                                           ║\n" +
"║   访问地址: http://localhost:" + server.port + "                    ║\n" +
"║                                                           ║\n" +
"║   按 Ctrl+C 停止服务器                                    ║\n" +
"║                                                           ║\n" +
"╚═══════════════════════════════════════════════════════════╝\n");
