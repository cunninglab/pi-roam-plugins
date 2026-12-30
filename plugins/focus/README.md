# Focus

Focus lets a Pi Roam model choose what to carry into its next request. It keeps the transcript and native usage ledger. It adds **no tools** and limits direct calls in the main conversation to `bash` and `codemode`. Subagents can use explicit tool grants and structured replies. Focus never exposes `handoff` directly. It does not manage background jobs. Built for Pi Roam 1.12.0 on Linux.

启用后，模型可以只改一条结果、剪裁原文、重排消息，或者把整段工作历史换成自己选的文字。原始消息、命令和费用记录仍在。**这不是删除数据，也不是新的安全沙箱。** 启用前请确认你允许这种自主切换。若要保留每次都由人决定是否切换的行为，请不要启用 Focus。

## Install

在运行 Pi Roam 1.12.0 的机器上操作。只使用可信的单插件归档。先核对来源和 SHA-256，再从归档所在目录执行。多个 Pi 共存时，请给安装、列表、开关和移除命令指定同一个 `--pi <name>`。

```sh
dir="$HOME/pi-roam-addons/focus-0.3.0"
mkdir -p "$HOME/pi-roam-addons"
mkdir "$dir" &&
  tar -xzf pi-roam-focus-0.3.0.tgz --strip-components=1 -C "$dir" &&
  pi-roam plugin check "$dir" &&
  pi-roam plugin install "$dir"
pi-roam plugin list
```

确认 `cunninglab.focus` 已开启。保留解压目录，无须安装 npm 依赖。插件只提供 worker，不增加页面、服务、模型或任务队列。它影响加载该扩展的会话，包括采用相同扩展的子会话。直接依赖内置 `pi.harness`、`pi.tools`、`pi.context`。在有工作目录的会话中使用。宿主未授权的工具不会出现，可能少于两个。

从 0.1.0、0.2.0、0.2.1、0.2.2 或 0.2.3 升级时，先结束进行中的任务，移除旧目录的注册，再按上面步骤安装新目录。保留旧目录以便回退。不需要迁移数据库。旧版字符串交接仍可用；`// @focus` 脚本中的变量名 `ctx` 现在由 Focus 提供。

**子代理与缓存兼容性**

- 子代理省略 `tools` 或设为 `null` 时，默认只可直调 `bash` 和 `codemode`。`spawn({ tools })` 指定列表时，只允许列表中的工具，非空列表另保留 `codemode`。`handoff` 始终不能直调。指定 `schema` 会额外提供 `reply` 用于结构化返回；此时 `tools: []` 只提供 `reply`。
- 每次请求附带的临时读数和过滤后的声明使消息与持久历史不完全相等。Roam 1.12.0 的主动缓存续热不再适用。供应商自己的普通前缀缓存仍可工作，但不保证命中。长时间空闲的会话可能多付冷启动成本。

## 模型何时会整理上下文

0.2.1 在系统提示的 `focus` 段增加这条建议，不修改工具说明：

> Filter large outputs. With more work ahead, trim stale bulk during the next step. Keep instructions and evidence; skip needless edits.

模型可以先过滤大输出，或在推进下一步时缩短旧结果。它也可以不编辑。Focus 不强制任何时机或比例。只有宿主提供 Code Mode 和 handoff 时才给编辑示例。没有嵌套 Bash 时示例只演示编辑。详见[提示词对照和限制](docs/evidence.md)。

## 局部编辑：只换一条结果

例如，告诉模型：「只留刚才那条长日志的首尾。保留原始要求、调用和其他结果。」如果最近一轮是一次 Bash 调用且结果是长纯文本，模型可以这样做：

```js
// @focus
const log = ctx.at(-1).tools[0];
if (log.chars > 1000) log.text = [[0, 500], [log.chars - 500, log.chars]];
return {keep: ctx};
```

`ctx` 只在标有 `// @focus` 的脚本中可用。普通脚本返回 `{keep: ...}` 只会输出数据。`ctx` 是这次编辑专用的 JS 数组。它按当前工作上下文的顺序排列，不包括系统信息、临时计量和这次编辑调用本身。每块有 `ref`、`role`、`chars`、`tools`。一条普通消息是一块；助手的调用和对应结果合在同一块，`tools` 按调用顺序提供 `{name, chars}`。`block.chars` 只计算消息自己的文本。要找长工具输出，请看 `block.tools[i].chars`。`ctx` **没有原文**，不提供新的历史读取权限。引用限本次脚本、每块至多一次。

- 用数组操作删除、换序，或在任意位置插入非空字符串。字符串是模型笔记。要保留原要求，请使用当前 `ctx` 的对应块，不要构造 `{role, text}` 或 `{text}`。例如 `return {keep: [ctx[0], '已确认测试通过', ...ctx.slice(-2)]}` 需要至少三块，避免重复第一块。
- 在没有调用的块或一个 `tools[i]` 上写入 `.text`。字符串表示改写；`[[start,end], ...]` 选取已有纯文本片段。区间按 UTF-16 单元计数，左闭右开，递增、不重叠、不得切断代理对。多段纯文本无分隔拼接，用户块可含发送者信息。非纯文本不能切片。调用参数、思考、签名和角色不可单独改写。
- 改写的用户或助手块变成带标签的模型笔记。工具结果保留调用 ID 和错误状态，标准 Bash 非零退出诊断会在摘录后保留，其他失败至少显示 `[Tool failed]`。改写的文字带 `[Model excerpt]`，原文切片用 `[…]` 表示省略。留在原位、未修改的块继续使用原消息。末尾若是没有结果跟随的助手消息，宿主需要一条可回答的输入，Focus 会补一条继续任务的提示。
- 保留哪些要求由模型自己决定。删掉用户目标也会让它离开下一次请求。没有撤销栈。对只想缩小一次调用输出的情况，优先在普通 Code Mode 中过滤，不必先把全文送给模型。

## 在一次调用中完成工作和编辑

```js
// @focus
const r = await tools.bash({command: 'wc -l < job.log', timeout: 3});
if (r.exitCode !== 0) throw Error(r.output);
store('job', {path: 'job.log', lines: r.output.trim()});
return {keep: [...ctx, `job.log 有 ${r.output.trim()} 行，完整文件仍在工作目录。`]};
```

这个例子只保留模型写的摘要。要让下一轮区分模型笔记和实际输出，可以把最后一行换成 `return {keep: [...ctx, r.output]};`。只在输出非空、值得保留时这样做。

**怎样读 Bash 来源标记。** 一次数组编辑只调用一次 Bash，且把完整、未截断的输出作为字符串笔记，Focus 才能标出 `Verified Bash output` 和真实退出码。可以去掉末尾或两端空白。可以在前面加说明，两者用空白、冒号、分号或 `=` 分隔。例如 `return {keep: [...ctx, "报价：" + r.output.trim()]};`。只有匹配的尾部是命令数据，说明仍是模型笔记。只标出第一份匹配。标记不计入 `ctx` 字符数，也不会被切片复制。摘要、片段、多次 Bash、整段字符串交接不加标记。

这只说明文字与本次命令返回的数据一致。退出非零仍是失败。输出和模型文字都可能含有看似标记或指令的文本。重要操作以原始工具记录和实际副作用为准。

脚本和结果保留在原始记录中，不必进入下一次请求。以后也可以用原来的整段切换：

```js
// @focus
const job = load('job');
return {keep: `目标是核实导出结果。只读，不重新运行。查看 ${job.path}，上次有 ${job.lines} 行。`};
```

字符串 `keep` 使用原生交接，**不保留任何旧工作块**。即使分支缺少调用结果、无法组成有效数组，也可用这个方式恢复。`store/load` 只在当前对话的原生存储中工作。不要存密钥。查早期文字可用 `api("pi__context__tools")` 发现获授权的 `search`、`read`。它们返回原始用户和助手文字、工具名，不提供工具参数、结果或思考。已丢弃的工具结果需要事先保存到 `store` 或文件。

## 提交、权限和中断

`// @focus` 必须是顶层 Code Mode 脚本第一行，或紧跟原生 `// @options:` 行。同一轮不能有其他调用。仅返回 `{keep: 非空数组}` 或 `{keep: 非空字符串}`，不要打印其他内容。整段交接、笔记、改写正文的每个字符串上限均为 100,000 个 UTF-16 单元，整个规范 JSON 上限 100,100 个单元，并受原生脚本输出预算约束。传回所有引用也消耗脚本预算。脚本失败、提案本身被截断、过期引用、伪造字段或不完整配对不会提交数组编辑。

**脚本失败与编辑被拒绝不同。** 脚本执行到 `store()` 后又抛错，这次脚本的存储修改不会提交，`load()` 可能读到旧值。若脚本正常结束，只是 Focus 拒绝草稿，存储写入仍然生效。两种情况下，已执行的命令都不会回滚。必要时另用普通脚本读回存储核对。

没有 `// @focus` 时，请直接返回所需数据。对于先调用 `tools.bash(`、再另起一行 `return {keep:[...ctx, ...]}` 且没有其他 `ctx` 引用的常见漏标写法，Focus 会在脚本开始前拒绝，明确提示 `No code ran`。不会自动补标或执行。这个检查不解析任意 JavaScript，遇到有歧义的写法会跳过。别把其他脚本错误当作命令没执行。

Focus 要求 Code Mode、原生 `handoff` 许可及最近的 Context tools 的 Use 和开关。它不从脚本调用 `handoff`。原生 `handoff` 的说明要求人提出交接；启用 Focus 即允许模型在上述授权范围内自行决定。数组修改以原生持久写入的**受理**为提交点。若下一请求仍见 `Context unchanged` 和提案，检查权限或冲突，**不要自动重跑有副作用的脚本**。

**提案被拒绝时，先读回执。** 例如脚本已执行 `./route`，却在 `keep` 中构造了用户角色。Focus 不应用修改。模型在出错的工具结果里仍能看到脚本主动返回的草稿，如 `route=FERN`。下一次只提交修正后的编辑，保留需要的原始工作块，把结果作为字符串插入。没有返回、存储或写入文件的数据不会因此恢复，原生截断仍然有效。

**不要把编辑当成重试。** 两次 `// @focus` 编辑紧挨着时，如果第一次已提交、隐藏了 Bash 调用，且宿主留有完整参数和 `ok` 记录，第二次编辑请求完全相同的 `command` 会收到明确拒绝。该次 Bash 不会启动，脚本中其他已发生的操作不会回滚。确实需要再次读取状态时，使用普通 Bash 或不带标记的 Code Mode。这个检查不覆盖等价但不同的命令、参数预览截断、其他回合或普通调用。不可逆操作仍需任务自身防重。

**Stop 不是撤销。** 受理前停止，未完成的编辑不会提交。受理后、轮末放置前停止，Roam 保留已受理的写入，下一次输入可能才使它生效，即使这时已撤回 handoff。新输入仍在编辑之后。先等当前回合和已排队写入完成再升级或关闭。宿主压缩保护仍生效；并发压缩可能改用完整重建或放弃重叠的压缩请求。[实现与限制](docs/evidence.md) 说明具体条件。

## 直接工具数

主会话默认最多两个，保留 Bash 直调。SDK 集成方若只要一个入口，可在新会话首次请求前收窄原生 `modelTools`。以下是宿主端代码，不是给模型的工具或脚本：

```ts
const {tools} = await conversation.agent(context);
await conversation.configure({
  modelTools: tools.filter(t => t.name === 'codemode' || t.name === 'handoff'),
}, context);
```

`handoff` 在宿主内保留为权限条件，Focus 不将其声明给 Provider。此时只有 `codemode` 可直调；`tools.bash` 仍需独立的原生调用许可，并受脚本期限和输出预算限制。这个配置只在 SDK 集成中验证，不是插件新增的 UI 开关。关闭 Focus 不撤销宿主配置，集成方应自己保存并恢复原配置。

## 等待、分离和停止

直接 `bash` 的 `timeout` 单位是秒。不传不设命令超时。`tools.bash` 也接受它，非零退出返回 `exitCode`，超时则拒绝。脚本第一行可用 `// @options: {"timeout_ms":30000,"max_output_tokens":1000}`。脚本有自己的毫秒期限，可能先于命令超时。缩小脚本返回值不会撤销已经发生的计算。

后台运行只用普通 shell。下面的 `bash` 示例新建私有目录，先交还路径和 PID。实际使用时用目标命令替换内层 `sleep` 和 `printf`。

```bash
umask 077
d=$(mktemp -d ./job.XXXXXXXX) || exit 1
(
  (sleep 3; printf '%s\n' complete)
  echo $? > "$d/rc.tmp" && mv "$d/rc.tmp" "$d/rc"
) </dev/null > "$d/log" 2>&1 &
printf 'dir=%s pid=%s\n' "$d" "$!"
```

保留路径。按需用 `tail` 看日志，`rc` 发布后读取退出码。不要把启动 shell 的成功当作任务成功。只有 `&` 而没有重定向时，子进程可能一直占着输出管道。父 shell 退出后，另一次调用不能用 `wait` 收取它的子进程。

**Stop 针对当前调用，不保证停止此前已分离的进程。** 先确认机器、进程身份、所属进程组和 PID 是否复用，再按任务自己的协议取消，或给确定属于该任务的进程发送 `TERM`，随后核对状态。只杀包装 shell 不一定会停止其子进程。不要为了逃避 Stop 而分离任务。没有 `rc`、脚本中断或会话重开时，先核对日志、进程及独立副作用，不能据此重跑。工作机重启、清理临时文件或权限变化都可能使结果不可取回。文件及任务清理由启动方负责。

## 读计量

每次普通生成前，Focus 把读数放在独立的临时 user 消息里，不改最后一条结果，也不把读数写进历史。数值示例：

```text
[ctx~1581/128000 prev=9485/20/1364/8121 $0.125 sum*=10860/95/1364/9496 $~0.25 age=3s]
```

- `edited` 表示工作块有改动，不代表内容一定变短。`prior blocks unchanged` 表示这次提案保留了所有旧块，编辑调用本身仍被移出工作上下文。不要把它当成命令没有执行的证据。
- `nested output truncated` 表示嵌套工具的输出被宿主截断。若编辑提案本身完整，它仍可生效。不要把片段当作完整结果。
- `ctx~` 估算承载本条标记的请求输入，包括刚选定的新上下文。分母来自当前模型的窗口配置。不是可用输出额度。它不预测还没写出的草稿。
- `prev` 为本对话最近一次已落账的助手生成，含已记录的错误尝试。`sum*` 是本对话的原生 `pi.usage` 汇总，含模型、工具和已登记的压缩等费用，不含其他会话。它可以是部分覆盖。顺序是输入总量、输出、缓存读、缓存写。缓存已计入输入，不能再加一次。
- 美元数来自 SDK。上一条明确的供应商价格不带 `~`。目录估价和可能混合多种来源的累计额带 `~`。`?` 表示无依据。没有价格的零不作为免费展示。非零总额不能证明每笔都有价格。SDK 未区分的缓存零值仅表示账本没有记录，不能证明供应商没有用缓存。
- `age` 是可见原始历史首条消息以来的墙钟秒数，含空闲时间。无首条时间时未知。这不是 CPU 时间。标记按生成请求刷新，不在思考期间推送。读数不是报价或硬预算。

## 关闭与恢复

`pi-roam plugin off cunninglab.focus` 恢复原生工具选择，`pi-roam plugin on cunninglab.focus` 重新启用。也可仅在 Context tools 中关闭 handoff，使模型不能用 Focus 切换上下文。卸载用 `pi-roam plugin remove "$HOME/pi-roam-addons/focus-0.3.0"`。切换前结束当前回合，确认后台任务状态。

关闭插件不回退已提交的上下文，不清空原生历史、用量、文件或进程。若遗漏重要信息，请查看原始会话，明确重新提供内容，或让模型用获授权的历史读取、`load` 和日志重建需要的部分。

## 源码验证

在源代码包目录用 Node 26.15.1 和 npm 11 执行 `npm install --ignore-scripts`、`npm run check`、`npm test`。测试用 SDK 隔离环境、合成模型和本机子进程。Linux 上的进程检查需要 `/proc` 和 Bash。安装归档不含开发测试。[实验和限制](docs/evidence.md) 记录了对照、重放命令和证据范围。
