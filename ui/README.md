# ui/

DS Bot 前端的**构建壳**，不是重写。

- 源码：`third_party/DS-Bot/app/ui/src` + `third_party/DS-Bot/ds-bot/src/client`
- 依赖：`third_party/DS-Bot/app/package.json`（React 19、Vite 8、`@deepseek-ai/*`）
- 产物：`ui/dist`，由引擎同源托管

## 为什么不复制源码

`app/ui` 没有独立 `package.json`，通过相对路径 import `ds-bot/src/client/`，
并由 `app/vite.config.js` 做 alias 与 CSS 提取。复制会立刻与上游分叉；
我们只在构建配置与品牌层做覆盖。

## 构建

```powershell
pwsh scripts/build.ps1 -UiOnly
```

等价于在 `third_party/DS-Bot/app` 下用我们的配置构建：

```powershell
npm ci --prefix third_party/DS-Bot/app
npx --prefix third_party/DS-Bot/app vite build --config ../../ui/vite.config.mjs
```

## 覆盖点

| 文件 | 作用 |
| --- | --- |
| `vite.config.mjs` | root、outDir、alias、注入桥接脚本 |
| `src/bridge.js` | `window.dsBotApp` 垫片 |
| `src/brand.css` | 产品名与主题 token |
| `index.html` | 仅 title / 图标（通过 transformIndexHtml） |

## 禁止

- 修改上游组件、布局、文案结构。
- 在 UI 中直接调用 opencode。
- 新增宿主接口（先加 `api/bot` endpoint）。