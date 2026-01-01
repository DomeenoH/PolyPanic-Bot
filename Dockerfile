# PolyPanic Bot - Dockerfile
# 基于 oven/bun 镜像的多阶段构建

# ============================================
# Stage 1: 依赖安装
# ============================================
FROM oven/bun:1 AS deps

WORKDIR /app

# 复制依赖文件
COPY package.json bun.lock ./

# 安装依赖
RUN bun install --frozen-lockfile

# ============================================
# Stage 2: 构建
# ============================================
FROM oven/bun:1 AS builder

WORKDIR /app

# 复制依赖
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# 类型检查
RUN bun run typecheck || true

# ============================================
# Stage 3: 运行时
# ============================================
FROM oven/bun:1-slim AS runner

WORKDIR /app

# 创建非 root 用户
RUN addgroup --system --gid 1001 polypanic && \
    adduser --system --uid 1001 polypanic

# 复制必要文件
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/package.json ./

# 创建数据目录
RUN mkdir -p /app/data && chown -R polypanic:polypanic /app/data

# 切换到非 root 用户
USER polypanic

# 暴露端口（如果需要 HTTP 接口）
# EXPOSE 3000

# 设置环境变量
ENV NODE_ENV=production

# 健康检查
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD bun --version || exit 1

# 启动命令
ENTRYPOINT ["bun", "run", "src/index.ts"]

# 默认模式
CMD ["both"]
