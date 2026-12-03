# ui/public

放到这里的文件会被原样复制到 `ui/dist`：

- `bridge.js`（由 `src/bridge.js` 构建或直接复制）
- `brand.css`
- 产品图标

骨架阶段为空，构建脚本负责把 `ui/src/bridge.js` 与 `ui/src/brand.css` 复制进来。