# crates/ocbot-engine-host

`ocbot-engine` 进程的托管层。

骨架阶段只实现**握手解析**（纯函数），进程 spawn 与监督留到 P1。

## 握手

引擎绑定端口后向 stdout 写一行：

```json
{"type":"ready","pid":1234,"host":"127.0.0.1","port":51234,"ms":42}
```

壳读到后轮询 `GET http://127.0.0.1:<port>/healthz`，成功后才创建 CEF tab。

## 进程规则（P1）

- detached spawn；宿主退出时直接结束引擎进程组（不依赖 stdin EOF）。
- stdout 只读握手行；其余输出走 stderr 日志。
- 退出时先 kill 引擎，再 kill opencode；Windows 用 job object 防僵尸。
- 崩溃重启最多 3 次，指数退避 1s/2s/4s。