# Mermaid 配方与避坑指南（whiteboard-draw 参考）

无限白板通过 `@excalidraw/mermaid-to-excalidraw` 将 Mermaid 渲染为 Excalidraw 骨架元素（再转为正式可编辑元素）。渲染结果是真正的矩形/菱形/椭圆/箭头元素，不是一张死图片，用户可以继续拖动编辑。

## 基本使用方式

直接传入代码（无需模型，最稳）：

```json
{
  "code": "flowchart LR\n  A([用户发起请求]) --> B[API 网关]\n  B --> C{是否登录?}\n  C -->|是| D[业务服务]\n  C -->|否| E[返回 401]",
  "mode": "newPage",
  "pageName": "鉴权流程"
}
```

如果代码写进了 `.mmd` 文件，用 CLI：

```bash
node wb-cli.mjs mermaid --file flow.mmd --new-page "流程图"
```

服务端模型生成（自动带最多 3 次错误回喂修复 + auto 通道骨架降级）：

```json
{ "prompt": "画一个订单超时自动取消的状态图", "channel": "mermaid", "mode": "newPage", "pageName": "订单状态机" }
```

## 常用配方

### 1. 流程图 Flowchart（最常用）

```mermaid
flowchart TD
  Start([开始]) --> Input[/输入账号密码/]
  Input --> Check{格式校验通过?}
  Check -->|否| Error[提示格式错误] --> Input
  Check -->|是| Auth[(查询用户表)]
  Auth --> OK{密码匹配?}
  OK -->|是| Success([登录成功])
  OK -->|否| Fail[剩余尝试次数减 1]
  Fail --> Lock{失败次数 >= 5?}
  Lock -->|是| Freeze[冻结账号 30 分钟] --> End([结束])
  Lock -->|否| Input
```

避坑要点：
- 首行声明方向：`flowchart LR`（横向，适合 3~5 步流水线）、`flowchart TD`（纵向，适合多分支判断树）。
- **节点文字含特殊字符（括号 `()`、方括号 `[]`、花括号 `{}`、双引号、斜杠 `/`、冒号 `:`）时，一律用双引号包起来**，例如 `A["调用支付接口 (沙箱)"]`、`B{"库存 > 0?"}`。不加引号最容易触发解析报错。
- 中文节点 id 虽然部分支持，但**节点 id 统一用英文短标识**（`A`、`B`、`check1`、`step_2`），中文显示文字放在 `[...]` 里。
- 虚线箭头：`A -.异步通知.-> B` 或 `A -.-> B`；粗线箭头 `A ==> B`；反向箭头 `A <--> B`。
- 子图分组 `subgraph`：可用来表示分层（如 `subgraph 接入层 ... end`），但如果子图嵌套很深或交叉连线过多，`mermaid-to-excalidraw` 转换后布局可能较挤——复杂分区架构建议改用骨架 JSON 手绘精确分区（见 `layout-style.md`）。

### 2. 时序图 Sequence Diagram

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant F as 前端页面
  participant G as API 网关
  participant S as 订单服务
  participant DB as Redis/DB
  U->>F: 点击提交订单
  F->>G: POST /api/orders
  G->>S: 转发请求（鉴权通过）
  S->>DB: 扣减库存（SETNX 防超卖）
  alt 库存充足
    DB-->>S: 扣减成功
    S-->>G: 200 订单号
    G-->>F: 返回成功
    F-->>U: 跳转支付页
  else 库存不足
    DB-->>S: 库存不足
    S-->>G: 409 库存不足
    G-->>F: 返回失败
    F-->>U: 弹出缺货提示
  end
```

避坑要点：
- 消息文本里不要用未转义的英文冒号以外的奇怪换行；换行用 `<br/>`。
- 参与者名称含中文或空格时用别名语法 `participant S as 订单服务`，箭头用 id `S`，显示名用 `as` 后面的中文。
- 消息类型：实线同步 `->>`、虚线返回 `-->>`、异步开放箭头 `->)` 或 `->`。
- 支持 `alt ... else ... end`、`opt ... end`、`loop ... end`、`Note over A,B: 说明`。

### 3. 状态图 State Diagram

```mermaid
stateDiagram-v2
  [*] --> 待付款
  待付款 --> 已付款: 支付成功
  待付款 --> 已取消: 超时30分钟 / 主动取消
  已付款 --> 发货中: 仓库发货
  发货中 --> 已完成: 确认收货
  已完成 --> [*]
  已取消 --> [*]
```

避坑要点：用 `stateDiagram-v2` 关键字；中文状态名可直接写，或 `state "待付款" as pending` 后用英文别名连线更稳。

### 4. ER 图（数据库表关系）

```mermaid
erDiagram
  USER ||--o{ ORDER : "拥有"
  ORDER ||--|{ ORDER_ITEM : "包含"
  PRODUCT ||--o{ ORDER_ITEM : "对应"

  USER {
    string id PK
    string name
    string email UK
    datetime created_at
  }
  ORDER {
    string id PK
    string user_id FK
    decimal amount
    string status
  }
```

避坑要点：
- 实体名用英文（`USER`、`ORDER` 等），字段类型写在字段名前面（`string id PK`）。
- 关系符号：一对一 `||--||`、一对多 `||--o{`、多对多 `}o--o{`；`--` 实线（标识关系），`..` 虚线（非标识关系）。
- 字段注释引号可用双引号：`string name "用户名"`，但字段不宜过多（每张表 4~7 个核心字段最清爽）。

### 5. 类图 Class Diagram

```mermaid
classDiagram
  class Animal {
    +String name
    +int age
    +eat() void
  }
  class Dog {
    +bark() void
  }
  Animal <|-- Dog : 继承
  class Owner {
    +String name
  }
  Owner "1" --> "*" Dog : 饲养
```

## 离线环境说明

当没有实时浏览器连在桥接器上时（离线模式）：
- 内置离线解析器只保证常见 `flowchart` / `graph` 节点与连线（`[文字]`、`{文字}`、`((文字))`、`-->`、`-->|文字|`）的 BFS 分层布局。
- `sequenceDiagram`、`erDiagram`、`stateDiagram-v2` 等复杂图离线会报错「需要打开浏览器」。
- 遇到离线报错时：提示用户先在浏览器打开白板页面（`http://127.0.0.1:3001/` 等），等待几秒 SSE 连上后重试；或者改用骨架 `wb_draw_shapes` 离线绘制（离线骨架 6 种类型全部支持）。
