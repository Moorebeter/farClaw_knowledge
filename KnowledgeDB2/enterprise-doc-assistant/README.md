# 企业智能文档助手

## 快速启动

```bash
# 安装依赖（首次）
npm install

# 开发模式（同时启动前端 + 代理服务）
npm run dev
```

浏览器访问：http://localhost:5173

## 生产部署

```bash
# 构建前端
npm run build

# 启动代理服务（后端）
node server.js
# 用 nginx 将 5173 端口的请求指向 dist/ 目录，/api 路由代理到 3001
```

## 端口说明

| 服务 | 端口 | 说明 |
|------|------|------|
| 前端开发服务 | 5173 | Vite dev server |
| 后端代理服务 | 3001 | Express，代理 AI 引擎接口 |
