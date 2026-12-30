# 第三方来源与权利说明

本仓库保留了小鲸应用代码、原创界面和本地表情，以及实现所需的若干上游适配模块。以下清单区分实际采用的代码和架构研究资料。

| 来源 | 使用范围 | 许可和版本 |
| --- | --- | --- |
| [GASNOOVA/dsh-im-persona](https://github.com/GASNOOVA/dsh-im-persona/tree/9b5f6410f02f0d5d35a156d73e71f19b44435113) | 微信 iLink 适配器、Agent WeChat 客户端封装、群触发器、群上下文和成员画像等 | [MIT 声明](vendor/LICENSE.dsh-im-persona)及[上游原始第三方告知](vendor/THIRD_PARTY_NOTICES.md) |
| [YKY0521/dsh-yangyu](https://github.com/YKY0521/dsh-yangyu/blob/8d58e7c3aeb68d2b46f1d913f4891c388da65923/lib/store.js) | 用于检索的分词函数，见 [terms.mjs](vendor/groups/terms.mjs) | [MIT 声明](vendor/groups/LICENSE.dsh-yangyu) |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 受信的 Cordis 模型插件，历史版本 0.4.0-rc.2 | 通过根目录 npm 锁文件引用，无模型凭据和依赖安装目录 |
| [QuickJS Emscripten](https://github.com/justjake/quickjs-emscripten) 与 [node-qrcode](https://github.com/soldair/node-qrcode) | 隔离计算与二维码展示 | 分别由 worker 和 fish-deps 中的锁文件记录版本及依赖 |
| [Agent WeChat](https://github.com/thisnick/agent-wechat) | 历史协议参照为 4.18.0 | 仅保留应用适配和操作映射，未打包或镜像上游 Rust 原生客户端 |

上游原始告知涵盖其自身项目中的其他功能，不能据此推断小鲸启用了所有模块。AstrBot、MaiBot 和其他项目是架构参考，详见[调研记录](docs/成熟项目调研.md)。商标和服务名称归各自权利人所有。本项目与微信或 DeepSeek 没有官方隶属关系。

公开存档不改变各上游文件的许可条款。除已明确附有许可的内容外，本仓库没有额外授予统一的再许可或商用权利。
