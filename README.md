# Edge Translate - 双语翻译插件

一款 Edge 浏览器双语翻译扩展，支持整页翻译，翻译结果直接显示在原文下方。

## 功能特性

- **整页双语翻译** — 原文与译文对照显示
- **双 API 模式**：
  - OpenAI 兼容接口（支持任意兼容 API）
  - 腾讯混元原生接口（`hunyuan-translation` 专业翻译模型）
- **实时翻译** — 隐藏元素（下拉菜单、悬浮面板）出现时才翻译，不提前翻译
- **智能排版** — 导航链接等行内元素译文跟随原文，段落元素译文另起一行
- **轻量无依赖** — 纯原生 JS，零构建工具，Manifest V3

## 安装

1. 下载或克隆本仓库
2. 打开 Edge，进入 `edge://extensions/`
3. 开启「开发人员模式」
4. 点击「加载解压缩的扩展」，选择本项目文件夹

## 配置

点击扩展图标 → 「打开设置」，选择 API 模式：

### OpenAI 兼容模式
| 字段 | 说明 |
|------|------|
| API 地址 | 例如 `https://api.openai.com/v1` |
| API Key | Bearer Token |
| 模型名称 | 例如 `gpt-4o-mini` |

### 腾讯混元模式
| 字段 | 说明 |
|------|------|
| SecretId | 腾讯云 API 密钥 ID |
| SecretKey | 腾讯云 API 密钥 Key |
| 模型名称 | 默认 `hunyuan-translation` |

> 腾讯云密钥获取：[控制台 → 访问管理 → API 密钥](https://console.cloud.tencent.com/cam/capi)

## 使用

1. 配置好 API 后，打开任意网页
2. 点击扩展图标 → 「翻译此页面」
3. 页面内容将自动翻译为中文，译文显示在原文下方

## 技术架构

```
content.js  →  chrome.runtime.sendMessage  →  background.js (Service Worker)
   ↑                                              ↓
DOM 注入 ← ─ ─ ─ ─ ─ ─ 翻译结果 ← ─ ─ ─ ─ ─  API 调用
```

- **content.js** — 页面扫描、可见性检测、MutationObserver 实时监听、DOM 注入
- **background.js** — API 路由、腾讯 TC3-HMAC-SHA256 签名、批量翻译
- **popup.js** — 弹窗控制
- **options.js** — 设置页面

## License

MIT
