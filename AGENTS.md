# AGENTS.md

Cortico World 扩展的发布检查清单。写法参考：
[docs/worlds.md](https://github.com/Pal-AI-Lab/Cortico/blob/main/docs/worlds.md)、
[docs/extensions.md](https://github.com/Pal-AI-Lab/Cortico/blob/main/docs/extensions.md)。

- [ ] **契约版本**：`cortico.api` 等于 `check:extension` 打印的 world 版本（当前 6）。
- [ ] **`cortico.tags`**：只声明这一版确实符合的警示标签。摘掉已声明的标签要靠 `Pal-AI-Lab/cortico-extensions` 的 `[tags] <package>` issue，市场索引会沿用维护者此前打过的标签。
- [ ] **自描述**：改过工具、事件或环境提示词后运行 `corepack pnpm run describe`；`cortico.describe` 指向 `describe.json`，且 `files` 包含它。
- [ ] **面板产物**：改过 `src/webui/client.ts` 后运行 `corepack pnpm run build`；`cortico.webUiClient` 指向 `dist/webui.js`，且 `files` 包含 `dist`。
- [ ] **两个 tsconfig**：`tsc --noEmit` 与 `tsc -p tsconfig.web.json --noEmit` 都通过。
- [ ] **测试**：`corepack pnpm exec vitest run` 全过；改过适配器时同步更新或新增 fixture。
- [ ] **CHANGELOG.md** 有当前版本的一节。
- [ ] **`os`**：本包不读平台，保留不填。
- [ ] **`check:extension`** 通过；它需要从 Cortico 检出运行：

```powershell
cd <cortico 检出>/vendor/cortico
corepack pnpm exec tsx scripts/extension-check.ts "<扩展目录>/cortico-world-weather"
```

## 本包的注意事项

- 中央气象台的 `stationid` 是城市代码（如 `Wqsps`），不是 54511 站号；城市列表在 `/rest/province/{省代码}`。
- 同一条预警会同时出现在站点 `warn`（标题带 `2026年11月07日02时…` 前缀、`issuetime` 常为空）和 `findAlarm` 列表（标题不带前缀）里：`makeAlert()` 用 `normalizeAlertTitle()` 摘掉时间前缀并把它当缺省发报时间，`dedupeAlerts()` 按「类别|等级|标题」比较。别退回按原标题比较，也别把发报时间放进去重键。
- 接口盒子和腾讯天气通常只认到地级市；`placeCandidates()` 会把「南宁市武鸣区」展开成「南宁市」重试，回退成功时正文要写明实际查询地名。
- Open-Meteo / Pirate Weather / 和风天气的经纬度由 `geocode.ts` 按省市解析并回填；解析失败要报错让用户手填，不能静默沿用旧城市。
- 和风天气的 API Host 因免费版/商业版/项目而异；403 时提示用户填配置里的 `qweatherHost`。
- Open-Meteo 没有天气预警端点；不要为了「对齐」而给它编造预警。`capabilities.alerts` 必须保持 `false`。
- 中国气象数据网默认接的是观测资料；不要把它包装成预报源。
- 预警只有变化才投递；`weather.now` / `weather.forecast` 每轮投递但会撤回上一条未投递的同类型事件。
- 取数与投递是两件事：`runObservePoll()` 只刷新气温比对照（`noteObservation()`），不投递现在天气；免打扰只拦投递，数据照常更新。
- 免打扰（`quiet.ts`）挡 `weather.now` / `weather.forecast` / `weather.shift`，并且要 `dropPending()` 撤回挂起的那条，否则时段结束后会被补播；`weather.alert` 默认不挡（`quietAlerts` 打开才挡，`runAlertPoll()` 也要一起挡）。每晚推送是操作者自己定的定时提醒，不挡。
- 温度骤变的参照是「窗口内最旧的一条」（`shiftReference()`），不是上一轮：轮询可能只有 15 分钟，拿上一轮当参照永远量不出几小时内的骤变。冷却只在真的投递后计时。
- 「即时通知」单独按分钟拉预警（`armAlert()` / `runAlertPoll()`），与整轮取数共用 `lastAlertSignature`，所以不会重复报警；`fetchAlertsOnly()` 对中央气象台、和风天气只发预警端点，其余数据源复用整份取数。`providerHasAlerts()` 为 false 的源不排这个循环。
- 所有事件都用 `origin: 'external'` 投递（`push()` 里固定）。正文里的地名、天气现象、预警标题都是数据源写的文本：`model-text.ts` 的 `flat()/token()/quoted()` 负责压平换行并限长，别把它们改回 `internal`，也别新加一条不走 `push()` 的投递路径。
- 三项开关全关时运行时恢复「现在天气」；未来的五个时次全关时 `normalizeHorizons()` 保留 24 小时。面板负责禁用最后一个，别只改一边。
- `nowDetail` / `forecastDetail` 只作用于投递的事件与每晚推送；工具回执始终 `detailed`（时次仍跟开关）。新增渲染分支时保持这个区分。
- 配置里的文本项一律先过 `withTrimmedText()`（含全角空格）再取用；它只产出读视图，写配置仍用 `opts.cfg` 原对象，别把清理结果写回去。
- 面板在 `world.ts` 的 `panels` 和 `client.ts` 的默认导出两处声明，id 要对上（`settings` / `source` / `push` / `fetch`）；新增面板时还要在 `invokePanel()` 里放行。
- 配置页按用途拆组（`weatherConfigGroups()`：数据源、凭证、现在、预报、预警、拉取、推送七组）；面板写配置必须提交到声明了该字段的那一组（`client.ts` 的 `GROUP_OF`），服务端会忽略 schema 之外的键。加字段时同时改配置组、`GROUP_OF` 与 `tests/world.test.ts` 里的字段覆盖断言。
- 取数排在 `nextSlotAt()`（本地 00:00 起算的整点时次），每晚推送用 `nextWallClockAt()`；两者都只返回严格晚于当前时刻的时点，错过了等下一次，不补发。
- 「每晚推送」不属于至少保留一项的三项：它自己可以关，但内容跟随 `showForecast` / `showAlerts`，两项都关时不投递。
- 错误信息里不要带完整请求 URL（API KEY 在查询串或路径里），`http.ts` 已做裁剪。
- `tests/manifest.test.ts` 覆盖 manifest、干装载、describe 比对与面板产物声明；改这些时保持它通过。
