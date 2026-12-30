# Agent WeChat v4.18.0 接口与授权索引

**设计附件 · 2026-12-30 · 本表没有开通任何权限。** 对照 [固定版本的 OpenAPI](https://github.com/thisnick/agent-wechat/blob/v4.18.0/interfaces/http/openapi.json) 与 [标准事件目录](https://github.com/thisnick/agent-wechat/blob/v4.18.0/interfaces/http/events.txt) 逐项整理。本文保留当时的接口目录及设计边界。业务目录只实现了其中一部分，实际接入和验证范围见[实现与验证](./实现与验证.md)。上游已暂停，外部历史链接可能失效。字段、作用域和状态以对应版本接口定义为准。

## 统计口径

同一路径的 GET 和 PUT 分别计数。共 **176 个路径、220 个操作、18 个接口标签、25 种标准消费事件**。其中 7 项为旧别名，8 项是上游不支持的特殊接口，只计数。GET 92、POST 75、DELETE 26、PUT 17、PATCH 10。POST 可用于查询，GET 也可能产生邀请二维码或返回敏感内容，不能按 HTTP 动词自动授权。

| 功能 | 上游标签 | 操作数 | 其中 GET | 旧别名 |
| --- | --- | ---: | ---: | ---: |
| 事件 | `events` | 3 | 2 | 0 |
| 会话 | `threads` | 8 | 2 | 0 |
| 消息与发送 | `messages` | 28 | 12 | 0 |
| 群聊 | `groups` | 23 | 7 | 0 |
| 本人资料 | `profile` | 12 | 6 | 0 |
| 联系人 | `contacts` | 24 | 8 | 0 |
| 朋友圈 | `moments` | 15 | 6 | 0 |
| 收藏 | `favorites` | 13 | 6 | 0 |
| 表情 | `stickers` | 16 | 8 | 0 |
| 媒体与附件 | `media` | 21 | 8 | 4 |
| 公众号 | `official-accounts` | 11 | 5 | 0 |
| 小程序 | `mini-programs` | 2 | 2 | 0 |
| 通话 | `calls` | 4 | 3 | 0 |
| 本地账号和任务 | `accounts` | 17 | 8 | 2 |
| 登录及连接 | `auth` | 9 | 2 | 1 |
| 服务运行 | `system` | 3 | 2 | 0 |
| 凭据 | `tokens` | 3 | 1 | 0 |
| 上游不支持的特殊接口 | `unsafe` | 8 | 4 | 0 |
| 合计 | 18 类 | 220 | 92 | 7 |

## 如何理解授权列

- **网关内部**用于协议接入、路由和任务运行。**按需核实**只允许验证当前身份和已批准对象、读取授权消息或获取所属附件。插件不能借此遍历通讯录或取任意消息。
- **本人私域**仅限已经验证的微信账号拥有者使用。**本人批准**要求该拥有者确认具体动作。给好友开通个人助手或授予微信群管理员身份，都不赋予这两类权限。
- **本群申请**表示已授权群可提出与本群有关的候选操作。先核验申请人资格及目标，再由账号拥有者决定，最后由微信裁决。邀请时由号主在私域选择要邀请的联系人，群内不提供通讯录检索。退群、移人、任免和全群公告必须强化核实，不能使用长期授权。**头像特例**只适用于这个服务微信号的全局头像，必须提示全局影响，展示原图和目标图。
- **按字段拆分**将共享群名与个人备注、本人保存到通讯录等设置区分。**按目标拆分**将同会话回复、主动投递、跨会话分享、原生表情和媒体拆成不同权限。回复许可永远不能变成任意地址发信。全员置顶和自己置顶也使用不同的操作。
- **原操作回执**按发起者及资源归属校验，不能因知道任务号就查别人的状态。**邀请凭据**属于高风险分享，群友不直接取得原件。**站主管理**只在私有管理面操作。**资金隔离**不向模型和普通插件提供。**独立扩展**单独评审。**旧版兼容**只保留上游索引。
- 原生权项是上游 Bearer 令牌能力，和小鲸的产品授权分开。空权限数组记为“随操作”，不代表匿名。星号表示文档另有条件，取决于参数或关联操作。仅匿名健康检查记为“公开契约”，本项目仍不开放公网端口。
- 请求条件只摘录 OpenAPI 的头字段。叹号代表必填，问号代表可选。还要检查请求正文的版本、资源归属、操作者、可见范围与时效。例如给群改共享名称时须按上游规则发送幂等键，好友关系修改要带已检查的版本，自定义表情排序与删除需校验集合版本。
- 首响是规范列出的首个成功响应。202 仅表示已受理。发送的 accepted 表示微信接受，不能当作对方已读。对超时、不确定、部分成功分别保留回执，不自动重复具有外部影响的动作。

## 事件与数据边界

| 分组 | 标准事件 | 建议处理 |
| --- | --- | --- |
| 账号 | `account.connection`、`account.settings_updated`、`account.updated` | 使登录代次和能力缓存失效，重新确认账号。切换身份时冻结旧投递。 |
| 通讯录和群 | `contact.updated`、`contacts.labels.updated`、`friend_request.updated`、`group.updated` | 只刷新必要关系、角色和成员资格。收到好友申请不等于开通助手。 |
| 消息 | `message.committed`、`message.updated`、`message.recalled` | 入站事件先判目标、方向和时效，再按需取正文。撤回联动任务、记忆证据和缓存。 |
| 会话 | `thread.read-state`、`thread.updated` | 只更新会话视图，避免当作用户发言。 |
| 执行结果 | `job.updated`、`media.ready`、`operation.updated`、`send.updated` | 按原操作绑定核对，不能触发第二次发送。 |
| 资源 | `favorites.sync`、`metadata.changed`、`sticker-collections.changed` | 对应账号的缓存失效。私有收藏不自动进入聊天知识。 |
| 朋友圈 | `moment.published`、`moment_feed.read`、`moment_feed.updated`、`moment_notice.committed`、`moment_notice.read`、`moment_notice.removed` | 私有订阅，默认不扩散。事件本身不构成自动发布授权。 |

每个账号维护一份入站消费进度。先持久化事件引用并去重，再确认消费进度。旧游标失效时按 [上游恢复说明](https://thisnick.github.io/agent-wechat/zh-cn/api/overview/) 从最新边界恢复、重建必要目录并报告缺口。禁止将历史积压视为新群指令。游标、消息 ID 和长整型服务端 ID 以字符串处理。

## 逐项清单

以斜杠开头的是完整路径，其余以 `/v1/accounts/{a}/` 为前缀。操作名取自原始 operationId。归类用于讨论未来设计，不能作为功能完成或微信授权的证据。

### 事件 · 3 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 确认事件消费位置 | `acknowledgeEvents` | `POST consumers/{consumer}/ack` | read | — | 200 | 网关内部 |
| 事件分页和游标 | `listEvents` | `GET events` | read | — | 200 | 网关内部 |
| 订阅事件流 | `streamEvents` | `GET events/stream` | read | — | 200 | 网关内部 |

### 会话 · 8 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 微信会话目录 | `listThreads` | `GET threads` | read | — | 200 | 网关内部 |
| 校验单个会话的种类和对端 | `getThread` | `GET threads/{id}` | read | — | 200 | 网关内部 |
| 折叠免打扰的群 | `setThreadFold` | `PUT threads/{id}/fold` | admin | — | 202 | 本人批准 |
| 会话免打扰 | `setThreadNotifications` | `PUT threads/{id}/notifications` | admin | — | 202 | 本人批准 |
| 置顶本人会话 | `setThreadPin` | `PUT threads/{id}/pin` | admin | — | 202 | 本人批准 |
| 个人私聊输入状态 | `setThreadTyping` | `PUT threads/{id}/typing` | send | — | 200 | 网关内部 |
| 按版本标记已读 | `markThreadRead` | `POST threads/{thread}/read-state` | read-state | — | 200 | 本人批准 |
| 标为未读 | `markThreadUnread` | `PUT threads/{thread}/unread-mark` | read-state | — | 200 | 本人批准 |

### 消息与发送 · 28 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 创建下载包 | `createMessageDownload` | `POST downloads` | read＊ | — | 202 | 本人私域 |
| 下载项预览 | `previewMessageDownload` | `POST downloads/preview` | read＊ | — | 200 | 本人私域 |
| 取消下载 | `cancelMessageDownload` | `DELETE downloads/{id}` | read＊ | — | 200 | 本人私域 |
| 下载任务详情 | `getMessageDownload` | `GET downloads/{id}` | read＊ | — | 200 | 本人私域 |
| 下载包内容 | `getMessageDownloadContent` | `GET downloads/{id}/content` | read＊ | — | 200 | 本人私域 |
| 转发消息 | `forwardMessages` | `POST forwards` | read,send＊ | Idempotency-Key! | 202 | 本人批准 |
| 按请求键核对转发 | `forwardByKey` | `GET forwards/by-idempotency-key` | read,send | — | 200 | 原操作回执 |
| 消息提醒列表 | `messageReminders` | `GET message-reminders` | read | — | 200 | 本人私域 |
| 为消息设置提醒 | `addMessageReminder` | `POST message-reminders` | admin | — | 200 | 本人批准 |
| 移除消息提醒 | `removeMessageReminder` | `DELETE message-reminders/{id}` | admin | — | 200 | 本人批准 |
| 聊天记录搜索 | `searchMessages` | `GET messages` | read | — | 200 | 本人私域 |
| 批量撤回消息 | `recallMessages` | `POST messages/recall` | send | Idempotency-Key! | 202 | 本人批准 |
| 按标识取单条消息 | `getMessage` | `GET messages/{id}` | read | — | 200 | 按需核实 |
| 读取文章内容 | `getMessageArticle` | `GET messages/{id}/article` | read | — | 200 | 按需核实 |
| 撤回本账号消息 | `recallMessage` | `POST messages/{id}/recall` | send | Idempotency-Key! | 202 | 本人批准 |
| 红包信息 | `getRedPacket` | `GET messages/{id}/red-packet` | read | — | 200 | 资金隔离 |
| 打开红包 | `openRedPacket` | `POST messages/{id}/red-packet/open` | admin | — | 200 | 资金隔离 |
| 语音转写 | `transcribeMessage` | `POST messages/{id}/transcript` | read,media | — | 200 | 按需核实 |
| 收取转账 | `acceptTransfer` | `POST messages/{id}/transfer/accept` | admin | — | 200 | 资金隔离 |
| 退还转账 | `refuseTransfer` | `POST messages/{id}/transfer/refuse` | admin | — | 200 | 资金隔离 |
| 清除本地译文 | `clearMessageTranslation` | `DELETE messages/{id}/translation` | read | — | 200 | 本人批准 |
| 翻译消息 | `translateMessage` | `POST messages/{id}/translation` | read | — | 200 | 按需核实 |
| 向一个会话提交发送 | `createSend` | `POST sends` | send＊ | Idempotency-Key! | 202 | 按目标拆分 |
| 按请求键核实发送 | `getSendByKey` | `GET sends/by-idempotency-key` | send | — | 200 | 原操作回执 |
| 发送状态 | `getSend` | `GET sends/{id}` | send | — | 200 | 原操作回执 |
| 取消待发送消息 | `cancelSend` | `POST sends/{id}/cancel` | send | — | 200 | 原操作回执 |
| 单会话历史 | `listThreadMessages` | `GET threads/{thread}/messages` | read | — | 200 | 本人私域 |
| 待确认转账 | `pendingTransfers` | `GET transfers` | read | — | 200 | 资金隔离 |

### 群聊 · 23 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 同步群目录 | `syncGroups` | `POST group-sync` | read | — | 202 | 按需核实 |
| 浏览已保存的群 | `listGroups` | `GET groups` | read | — | 200 | 按需核实 |
| 新建群聊 | `createGroup` | `POST groups` | admin | Idempotency-Key! | 202 | 本人批准 |
| 本群资料与权限线索 | `getGroup` | `GET groups/{id}` | read | — | 200 | 按需核实 |
| 群名、个人备注或保存到通讯录 | `updateGroup` | `PATCH groups/{id}` | admin | Idempotency-Key? | 202 | 按字段拆分 |
| 取消管理员 | `removeGroupAdministrator` | `DELETE groups/{id}/administrators/{username}` | admin | — | 200 | 本群申请 |
| 设置管理员 | `addGroupAdministrator` | `PUT groups/{id}/administrators/{username}` | admin | — | 200 | 本群申请 |
| 清除群公告 | `clearGroupAnnouncement` | `DELETE groups/{id}/announcement` | admin | — | 202 | 本群申请 |
| 发布群公告 | `setGroupAnnouncement` | `PUT groups/{id}/announcement` | admin | Idempotency-Key! | 202 | 本群申请 |
| 开关进群审核 | `setGroupJoinApproval` | `PUT groups/{id}/join-approval` | admin | — | 200 | 本群申请 |
| 本账号退出该群 | `leaveGroup` | `POST groups/{id}/leave` | admin | Idempotency-Key! | 202 | 本群申请 |
| 刷新群成员 | `refreshGroupMembers` | `POST groups/{id}/members/refresh` | read | — | 202 | 按需核实 |
| 核对单个群成员 | `getGroupMember` | `GET groups/{id}/members/{username}` | read | — | 200 | 按需核实 |
| 修改本账号在群里的昵称 | `setMyGroupName` | `PUT groups/{id}/my-name` | admin | — | 202 | 本群申请 |
| 查看本群置顶消息 | `listGroupPins` | `GET groups/{id}/pins` | read | — | 200 | 按需核实 |
| 全群置顶消息 | `pinGroupMessage` | `POST groups/{id}/pins` | admin | — | 200 | 本群申请 |
| 取消全群消息置顶 | `unpinGroupMessage` | `DELETE groups/{id}/pins/{pin}` | admin | — | 200 | 本群申请 |
| 获取群邀请二维码 | `getGroupQrCode` | `GET groups/{id}/qr-code` | admin | — | 200 | 邀请凭据 |
| 刷新群详情 | `refreshGroup` | `POST groups/{id}/refresh` | read | — | 202 | 按需核实 |
| 在线核实群成员 | `lookupGroup` | `GET groups/{room}/lookup` | read | — | 200 | 按需核实 |
| 移出群成员 | `removeGroupMembers` | `DELETE groups/{room}/members` | admin | Idempotency-Key! | 202 | 本群申请 |
| 群成员列表 | `listGroupMembers` | `GET groups/{room}/members` | read | — | 200 | 按需核实 |
| 邀请加入群聊 | `addGroupMembers` | `POST groups/{room}/members` | admin | Idempotency-Key! | 202 | 本群申请 |

### 本人资料 · 12 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 本账号资料 | `ownProfile` | `GET profile` | read | — | 200 | 本人私域 |
| 昵称、签名、地区、性别和拍一拍 | `updateOwnProfile` | `PATCH profile` | admin | — | 200 | 本人批准 |
| 读取本账号头像 | `ownAvatar` | `GET profile/avatar` | media | — | 200 | 本人私域 |
| 修改本账号全局头像 | `updateOwnAvatar` | `PUT profile/avatar` | admin | — | 200 | 头像特例 |
| 读取朋友圈封面 | `ownCover` | `GET profile/cover` | media | — | 200 | 本人私域 |
| 修改朋友圈封面 | `updateOwnCover` | `PUT profile/cover` | admin | — | 200 | 本人批准 |
| 获取本账号二维码 | `ownQrCode` | `GET profile/qr-code` | admin | — | 200 | 站主管理 |
| 重置本账号二维码 | `resetOwnQrCode` | `POST profile/qr-code/reset` | admin | — | 200 | 站主管理 |
| 结束状态 | `clearOwnTextStatus` | `DELETE profile/status` | admin | — | 200 | 本人批准 |
| 当前微信状态 | `ownTextStatus` | `GET profile/status` | read | — | 200 | 本人私域 |
| 发表或更新状态 | `setOwnTextStatus` | `PUT profile/status` | admin | Idempotency-Key! | 200 | 本人批准 |
| 状态图标 | `textStatusIcons` | `GET profile/status/icons` | read | — | 200 | 本人私域 |

### 联系人 · 24 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 获取联系人头像 | `getAvatar` | `GET avatars/{id}` | media | — | 200 | 按需核实 |
| 刷新头像 | `refreshAvatar` | `POST avatars/{id}/refresh` | media,read | — | 202 | 按需核实 |
| 好友标签 | `contactLabels` | `GET contact-labels` | read | — | 200 | 本人私域 |
| 创建好友标签 | `createContactLabel` | `POST contact-labels` | admin | — | 202 | 本人批准 |
| 刷新好友标签 | `refreshContactLabels` | `POST contact-labels/refresh` | read | — | 202 | 本人私域 |
| 删除好友标签 | `deleteContactLabel` | `DELETE contact-labels/{id}` | admin | — | 202 | 本人批准 |
| 重命名好友标签 | `renameContactLabel` | `PATCH contact-labels/{id}` | admin | — | 202 | 本人批准 |
| 联系人修改回执 | `contactMutationByKey` | `GET contact-mutations/by-idempotency-key` | admin | — | 200 | 原操作回执 |
| 好友申请列表 | `contactRequests` | `GET contact-requests` | read | — | 200 | 本人私域 |
| 发送好友申请 | `sendContactRequest` | `POST contact-requests` | admin | Idempotency-Key! | 202 | 本人批准 |
| 删除申请记录 | `deleteContactRequest` | `DELETE contact-requests/{id}` | admin | — | 202 | 本人批准 |
| 单个好友申请 | `contactRequest` | `GET contact-requests/{id}` | read | — | 200 | 本人私域 |
| 接受好友申请 | `acceptContactRequest` | `POST contact-requests/{id}/accept` | admin | Idempotency-Key! | 202 | 本人批准 |
| 同步联系人 | `syncContacts` | `POST contact-sync` | read | — | 202 | 本人私域 |
| 联系人列表 | `listContacts` | `GET contacts` | read | — | 200 | 按需核实 |
| 在线核实联系人 | `lookupContacts` | `POST contacts/lookup` | read | — | 200 | 按需核实 |
| 删除好友 | `removeContact` | `DELETE contacts/{id}` | admin | — | 202 | 本人批准 |
| 核对好友关系 | `getContact` | `GET contacts/{id}` | read | — | 200 | 按需核实 |
| 备注、标签、权限、星标或黑名单 | `updateContact` | `PATCH contacts/{id}` | admin | — | 202 | 本人批准 |
| 刷新联系人 | `refreshContact` | `POST contacts/{id}/refresh` | read | — | 202 | 本人私域 |
| 清除好友备注图 | `removeContactRemarkImage` | `DELETE contacts/{id}/remark-image` | admin | — | 200 | 本人批准 |
| 查看好友备注图 | `contactRemarkImage` | `GET contacts/{id}/remark-image` | media | — | 200 | 本人私域 |
| 设置好友备注图 | `setContactRemarkImage` | `PUT contacts/{id}/remark-image` | admin | — | 200 | 本人批准 |
| 精确查找微信联系人 | `searchContacts` | `POST search/contacts` | read | — | 200 | 本人私域 |

### 朋友圈 · 15 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 朋友圈互动通知 | `listMomentNotices` | `GET moment-notices` | read | — | 200 | 本人私域 |
| 互动通知标为已读 | `markMomentNoticesRead` | `POST moment-notices/read` | read-state | — | 200 | 本人批准 |
| 朋友圈信息流 | `listMoments` | `GET moments` | read | — | 200 | 本人私域 |
| 发布朋友圈 | `postMoment` | `POST moments` | send | Idempotency-Key? | 202 | 本人批准 |
| 朋友圈标为已读 | `markMomentsRead` | `POST moments/read` | read-state | — | 200 | 本人批准 |
| 朋友圈状态 | `momentsStatus` | `GET moments/status` | read | — | 200 | 本人私域 |
| 删除自己发布的动态 | `deleteMoment` | `DELETE moments/{id}` | send | — | 200 | 本人批准 |
| 单条朋友圈详情 | `getMoment` | `GET moments/{id}` | read | — | 200 | 本人私域 |
| 置顶或取消置顶动态 | `updateMoment` | `PATCH moments/{id}` | send | — | 200 | 本人批准 |
| 获取动态文章 | `getMomentArticle` | `GET moments/{id}/article` | read | — | 200 | 本人私域 |
| 评论或回复评论 | `commentMoment` | `POST moments/{id}/comments` | send | Idempotency-Key? | 202 | 本人批准 |
| 删除本账号评论 | `deleteMomentComment` | `DELETE moments/{id}/comments/{comment}` | send | — | 200 | 本人批准 |
| 取消点赞 | `unlikeMoment` | `DELETE moments/{id}/like` | send | — | 200 | 本人批准 |
| 点赞 | `likeMoment` | `PUT moments/{id}/like` | send | — | 200 | 本人批准 |
| 朋友圈媒体 | `getMomentMedia` | `GET moments/{id}/media/{index}/content` | media | — | 200 | 本人私域 |

### 收藏 · 13 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 收藏标签 | `favoriteTags` | `GET favorite-tags` | read | — | 200 | 本人私域 |
| 删除收藏标签 | `deleteFavoriteTag` | `DELETE favorite-tags/{id}` | admin | — | 200 | 本人批准 |
| 修改收藏标签 | `renameFavoriteTag` | `PATCH favorite-tags/{id}` | admin | — | 200 | 本人批准 |
| 收藏列表 | `favorites` | `GET favorites` | read | — | 200 | 本人私域 |
| 新增收藏或笔记 | `addFavorite` | `POST favorites` | admin | — | 200 | 本人批准 |
| 删除收藏 | `deleteFavorite` | `DELETE favorites/{id}` | admin | — | 200 | 本人批准 |
| 查看单条收藏 | `favorite` | `GET favorites/{id}` | read | — | 200 | 本人私域 |
| 标签与星标 | `updateFavoriteTags` | `PATCH favorites/{id}` | admin | — | 200 | 本人批准 |
| 查看收藏文章 | `getFavoriteArticle` | `GET favorites/{id}/article` | read | — | 200 | 本人私域 |
| 获取收藏视频媒体 | `getFavoriteChannelsMedia` | `GET favorites/{id}/channels/content` | media | — | 200 | 本人私域 |
| 收藏项目媒体清单 | `listFavoriteItemMedia` | `GET favorites/{id}/items/{dataId}/media` | media | — | 200 | 本人私域 |
| 获取收藏附件 | `startFavoriteItemMediaTransfer` | `POST favorites/{id}/items/{dataId}/media-transfers` | media | — | 202 | 本人批准 |
| 修改收藏笔记 | `setFavoriteNote` | `PUT favorites/{id}/note` | admin | — | 200 | 本人批准 |

### 表情 · 16 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 已收藏表情列表 | `listCustomStickers` | `GET custom-stickers` | media | — | 200 | 本人私域 |
| 保存到我的表情 | `addCustomSticker` | `POST custom-stickers` | send | Idempotency-Key! | 202 | 本人批准 |
| 移除自定义表情 | `removeCustomSticker` | `DELETE custom-stickers/{id}` | send | Idempotency-Key!,If-Match! | 202 | 本人批准 |
| 自定义表情详情 | `getCustomSticker` | `GET custom-stickers/{id}` | media | — | 200 | 本人私域 |
| 调整表情顺序 | `moveCustomSticker` | `PATCH custom-stickers/{id}` | send | Idempotency-Key!,If-Match! | 202 | 本人批准 |
| 表情收藏概况 | `stickerCollections` | `GET sticker-collections` | media | — | 200 | 本人私域 |
| 下载表情或表情包 | `downloadSticker` | `POST sticker-downloads` | media | Idempotency-Key! | 202 | 本人私域 |
| 表情包列表 | `stickerPacks` | `GET sticker-packs` | media | — | 200 | 本人私域 |
| 单个表情包 | `stickerPack` | `GET sticker-packs/{id}` | media | — | 200 | 本人私域 |
| 取消表情包收藏 | `removeStickerPack` | `DELETE sticker-packs/{id}/membership` | send | Idempotency-Key! | 202 | 本人批准 |
| 加入可用的免费表情包 | `addStickerPack` | `PUT sticker-packs/{id}/membership` | send | Idempotency-Key! | 202 | 本人批准 |
| 包内表情列表 | `stickerPackItems` | `GET sticker-packs/{id}/stickers` | media | — | 200 | 本人私域 |
| 包内表情详情 | `stickerPackItem` | `GET sticker-packs/{id}/stickers/{stickerId}` | media | — | 200 | 本人私域 |
| 准备自定义表情 | `createStickerPreparation` | `POST sticker-preparations` | send | Idempotency-Key! | 202 | 本人私域 |
| 表情准备状态 | `getStickerPreparation` | `GET sticker-preparations/{id}` | media | — | 200 | 本人私域 |
| 同步表情 | `syncStickers` | `POST sticker-syncs` | send | Idempotency-Key! | 202 | 本人私域 |

### 媒体与附件 · 21 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 旧版媒体任务详情 | `getJob` | `GET jobs/{id}` | 随操作＊ | — | 200 | 旧版兼容 |
| 旧版取消媒体任务 | `cancelJob` | `POST jobs/{id}/cancel` | 随操作＊ | — | 200 | 旧版兼容 |
| 旧版重试媒体任务 | `retryJob` | `POST jobs/{id}/retry` | 随操作＊ | — | 202 | 旧版兼容 |
| 旧版恢复上传后的任务 | `retryJobCompletedUpload` | `POST jobs/{id}/retry-completed-upload` | send | — | 202 | 旧版兼容 |
| 媒体任务状态 | `getMediaJob` | `GET media-jobs/{id}` | 随操作＊ | — | 200 | 网关内部 |
| 取消媒体任务 | `cancelMediaJob` | `POST media-jobs/{id}/cancel` | 随操作＊ | — | 200 | 网关内部 |
| 申请重试媒体任务 | `retryMediaJob` | `POST media-jobs/{id}/retry` | 随操作＊ | — | 202 | 网关内部 |
| 恢复上传后的媒体任务 | `retryMediaJobCompletedUpload` | `POST media-jobs/{id}/retry-completed-upload` | send | — | 202 | 网关内部 |
| 签发媒体访问凭据 | `createMediaTicket` | `POST media-tickets` | media | — | 200 | 网关内部 |
| 修复媒体本地写回 | `repairMediaWriteback` | `POST media-writeback/repair` | media | — | 202 | 网关内部 |
| 查找媒体 | `lookupMedia` | `POST media/lookup` | media | — | 200 | 按需核实 |
| 媒体资源信息 | `getMediaAsset` | `GET media/{id}` | media | — | 200 | 按需核实 |
| 媒体内容 | `getMediaContent` | `GET media/{id}/content` | media | — | 200 | 按需核实 |
| 卡片头像 | `getMessageCardAvatar` | `GET messages/{id}/card-avatar` | media | — | 200 | 按需核实 |
| 读取图片 | `getMessageImage` | `GET messages/{id}/image` | media | — | 200 | 按需核实 |
| 转发记录内的媒体 | `listChatHistoryItemMedia` | `GET messages/{id}/items/{item}/media` | media | — | 200 | 按需核实 |
| 获取转发记录中的附件 | `startChatHistoryItemMediaTransfer` | `POST messages/{id}/items/{item}/media-transfers` | media | — | 202 | 按需核实 |
| 关联媒体列表 | `listMessageMedia` | `GET messages/{id}/media` | media | — | 200 | 按需核实 |
| 获取消息媒体 | `startMediaTransfer` | `POST messages/{id}/media-transfers` | media | — | 202 | 按需核实 |
| 暂存上传 | `uploadSource` | `POST uploads` | send | — | 201 | 按需核实 |
| 释放上传 | `releaseUpload` | `DELETE uploads/{id}` | send | — | 200 | 按需核实 |

### 公众号 · 11 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 关注的公众号 | `listOfficialAccounts` | `GET official-accounts` | read | — | 200 | 本人私域 |
| 关注公众号 | `followOfficialAccount` | `POST official-accounts` | admin | Idempotency-Key! | 202 | 本人批准 |
| 公众号信息流 | `officialAccountsFeed` | `GET official-accounts/feed` | read | — | 200 | 本人私域 |
| 查询公众号 | `searchOfficialAccounts` | `POST official-accounts/search` | read | — | 200 | 本人私域 |
| 取消关注 | `unfollowOfficialAccount` | `DELETE official-accounts/{id}` | admin | — | 202 | 本人批准 |
| 公众号资料 | `getOfficialAccount` | `GET official-accounts/{id}` | read | — | 200 | 本人私域 |
| 菜单 | `officialAccountMenu` | `GET official-accounts/{id}/menu` | read | — | 200 | 本人私域 |
| 提交菜单事件 | `clickOfficialAccountMenu` | `POST official-accounts/{id}/menu-clicks` | send | Idempotency-Key! | 202 | 本人批准 |
| 公众号通知 | `officialAccountNotices` | `GET official-accounts/{id}/notices` | read | — | 200 | 本人私域 |
| 刷新公众号 | `refreshOfficialAccount` | `POST official-accounts/{id}/refresh` | read | — | 200 | 本人私域 |
| 设置公众号星标 | `setOfficialAccountStarred` | `PUT official-accounts/{id}/star` | admin | — | 202 | 本人批准 |

### 小程序 · 2 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 小程序公开资料 | `getMiniProgram` | `GET mini-programs/{app}` | read | — | 200 | 独立扩展 |
| 小程序资源包 | `getMiniProgramPackage` | `GET mini-programs/{app}/packages/{version}/{package}` | media | — | 200 | 独立扩展 |

### 通话 · 4 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 当前通话 | `getCurrentCall` | `GET calls/current` | calls | — | 200 | 独立扩展 |
| 通话控制连接 | `openCallControlSocket` | `GET calls/socket` | calls | — | 101 | 独立扩展 |
| 签发临时通话票据 | `createCallSocketTicket` | `POST calls/tickets` | calls | — | 200 | 独立扩展 |
| 通话媒体连接 | `openCallMediaSocket` | `GET calls/{call}/media` | calls | — | 101 | 独立扩展 |

### 本地账号和任务 · 17 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 本地账号列表 | `listAccounts` | `GET /v1/accounts` | read | — | 200 | 站主管理 |
| 登记本地账号 | `createAccount` | `POST /v1/accounts` | admin | — | 201 | 站主管理 |
| 解除本地账号登记 | `removeAccount` | `DELETE /v1/accounts/{a}` | admin | — | 200 | 站主管理 |
| 登录与连接状态 | `getAccount` | `GET /v1/accounts/{a}` | read | — | 200 | 网关内部 |
| 别名或自动连接 | `updateAccount` | `PATCH /v1/accounts/{a}` | admin | — | 200 | 站主管理 |
| 取消账号操作 | `cancelAccountOperation` | `DELETE account-operations/{id}` | 随操作＊ | — | 200 | 网关内部 |
| 读取账号操作回执 | `getAccountOperation` | `GET account-operations/{id}` | 随操作＊ | — | 200 | 网关内部 |
| 账号能力查询 | `getCapabilities` | `GET capabilities` | read | — | 200 | 网关内部 |
| 旧版取消操作 | `cancelOperation` | `DELETE operations/{id}` | 随操作＊ | — | 200 | 旧版兼容 |
| 旧版操作详情 | `getOperation` | `GET operations/{id}` | 随操作＊ | — | 200 | 旧版兼容 |
| 恢复本地数据投影 | `recoverProjection` | `POST projection/recover` | admin | — | 200 | 站主管理 |
| 查看本地数据布局 | `getAccountSchema` | `GET schema` | read | — | 200 | 站主管理 |
| 客户端设置 | `getAccountSettings` | `GET settings` | read | — | 200 | 站主管理 |
| 修改自动下载限制 | `updateAccountSettings` | `PATCH settings` | media | — | 200 | 站主管理 |
| 账号存储状态 | `getAccountStorage` | `GET storage` | read | — | 200 | 站主管理 |
| 发起同步 | `sync` | `POST sync` | login | — | 200 | 站主管理 |
| 接入已有客户端资料 | `prepareOfficialProfile` | `POST /v1/profiles/official` | admin | — | 200 | 站主管理 |

### 登录及连接 · 9 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 登录二维码 | `getAccountOperationQr` | `GET account-operations/{id}/qr` | login | — | 200 | 站主管理 |
| 断开连接 | `disconnectAuth` | `POST auth/disconnect` | login | — | 200 | 站主管理 |
| 申请登录 | `login` | `POST auth/login` | login | Idempotency-Key? | 202 | 站主管理 |
| 本地退出 | `logoutLocal` | `POST auth/logout-local` | login | — | 200 | 站主管理 |
| 连接账号 | `connect` | `POST connect` | login | — | 202 | 站主管理 |
| 断开连接 | `disconnect` | `POST disconnect` | login | — | 200 | 站主管理 |
| 清除保存的登录资料 | `forgetCredentials` | `POST forget-credentials` | login | Idempotency-Key! | 202 | 站主管理 |
| 退出登录 | `logout` | `POST logout` | login | Idempotency-Key! | 202 | 站主管理 |
| 旧版登录二维码 | `getOperationQr` | `GET operations/{id}/qr` | login | — | 200 | 旧版兼容 |

### 服务运行 · 3 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 守护进程存活 | `health` | `GET /health` | 公开契约 | — | 200 | 站主管理 |
| 关闭守护进程 | `shutdownDaemon` | `POST /v1/daemon/shutdown` | owner | — | 200 | 站主管理 |
| 守护进程状态 | `getStatus` | `GET /v1/status` | read | — | 200 | 站主管理 |

### 凭据 · 3 项

| 业务含义 | 操作名 | 方法与路径 | 原生权项 | 请求条件 | 首响 | 建议边界 |
| --- | --- | --- | --- | --- | ---: | --- |
| 令牌清单 | `listTokens` | `GET /v1/tokens` | owner | — | 200 | 站主管理 |
| 签发凭据 | `issueToken` | `POST /v1/tokens` | owner | — | 200 | 站主管理 |
| 撤销凭据 | `revokeToken` | `DELETE /v1/tokens/{id}` | owner | — | 200 | 站主管理 |

### 上游不支持的特殊接口 · 8 项

8 项上游特殊接口统一排除。聊天、代理、插件和公开网页均不提供入口。保留数量用于比对版本。

## 核对依据

- 固定版 [HTTP 契约](https://github.com/thisnick/agent-wechat/blob/v4.18.0/interfaces/http/openapi.json) 的 SHA-256 为 `c9e0f29e32425e24f5cb081800fbf8ebb15c270713bf8c5064eb75c7c90d48a6`。
- 固定版 [事件清单](https://github.com/thisnick/agent-wechat/blob/v4.18.0/interfaces/http/events.txt) 的 SHA-256 为 `b63c49f711a587d24a8f336985605c1b8f18fa9edff5de6526d66a5abd55bf4f`。
- 对照 [账号资料](https://thisnick.github.io/agent-wechat/reference/http/profile/)、[会话](https://thisnick.github.io/agent-wechat/reference/http/threads/)、[群管理](https://thisnick.github.io/agent-wechat/zh-cn/use/groups/)、[联系人](https://thisnick.github.io/agent-wechat/reference/http/contacts/) 和 [发送回执](https://thisnick.github.io/agent-wechat/how-it-works/sends/)。在线说明可能随主分支变化。
