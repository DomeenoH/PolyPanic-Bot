/**
 * PolyPanic Bot - 应用集成测试
 * 
 * 测试应用初始化、模式切换和事件流
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { App, createApp } from '../../src/app';
import { DEFAULT_CONFIG } from '../../src/config/schema';
import type { AppConfig } from '../../src/config/schema';

// Mock all external dependencies
vi.mock('ws', () => ({
  default: vi.fn().mockImplementation(() => ({
    on: vi.fn((event, cb) => {
      if (event === 'open') setTimeout(cb, 0);
    }),
    send: vi.fn(),
    close: vi.fn(),
    ping: vi.fn(),
    pong: vi.fn(),
    readyState: 1,
  })),
}));

vi.mock('better-sqlite3', () => ({
  default: vi.fn().mockImplementation(() => ({
    exec: vi.fn(),
    prepare: vi.fn().mockReturnValue({
      run: vi.fn(),
      get: vi.fn(),
      all: vi.fn().mockReturnValue([]),
    }),
    pragma: vi.fn(),
    close: vi.fn(),
  })),
}));

describe('App', () => {
  let app: App;
  let testConfig: AppConfig;

  beforeEach(() => {
    testConfig = {
      ...DEFAULT_CONFIG,
      mode: 'paper_trading',
      telegram: { ...DEFAULT_CONFIG.telegram, enabled: false },
      recorder: { ...DEFAULT_CONFIG.recorder, dbPath: ':memory:' },
    };
  });

  afterEach(async () => {
    if (app) await app.stop();
  });


  describe('createApp', () => {
    it('should create app instance', () => {
      app = createApp(testConfig);
      expect(app).toBeInstanceOf(App);
      expect(app.getState()).toBe('stopped');
    });
  });

  describe('getState', () => {
    it('should return stopped initially', () => {
      app = createApp(testConfig);
      expect(app.getState()).toBe('stopped');
    });
  });

  describe('mode: recorder', () => {
    it('should initialize in recorder mode', async () => {
      testConfig.mode = 'recorder';
      app = createApp(testConfig);
      await app.start();
      expect(app.getState()).toBe('running');
      expect(app.getRecorderStats()).toBeDefined();
    });
  });

  describe('mode: paper_trading', () => {
    it('should initialize in paper_trading mode', async () => {
      testConfig.mode = 'paper_trading';
      app = createApp(testConfig);
      await app.start();
      expect(app.getState()).toBe('running');
      expect(app.getAccountState()).toBeDefined();
      expect(app.getAccountState()?.balance).toBe(testConfig.order.initialBalance);
    });
  });

  describe('mode: both', () => {
    it('should initialize in both mode', async () => {
      testConfig.mode = 'both';
      app = createApp(testConfig);
      await app.start();
      expect(app.getState()).toBe('running');
      expect(app.getRecorderStats()).toBeDefined();
      expect(app.getAccountState()).toBeDefined();
    });
  });

  describe('stop', () => {
    it('should stop gracefully', async () => {
      app = createApp(testConfig);
      await app.start();
      expect(app.getState()).toBe('running');
      await app.stop();
      expect(app.getState()).toBe('stopped');
    });

    it('should handle multiple stop calls', async () => {
      app = createApp(testConfig);
      await app.start();
      await app.stop();
      await app.stop();
      expect(app.getState()).toBe('stopped');
    });
  });

  describe('getAccountState', () => {
    it('should return initial account state', async () => {
      testConfig.mode = 'paper_trading';
      app = createApp(testConfig);
      await app.start();
      const state = app.getAccountState();
      expect(state).toBeDefined();
      expect(state?.balance).toBe(testConfig.order.initialBalance);
      expect(state?.totalPnL).toBe(0);
    });
  });
});
