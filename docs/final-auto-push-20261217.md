# Caja 最终清点自动理论库存：二次排查与候选修复

## 用户反馈与版本
- 用户确认运行 1.0.145：最后清点面值已自动复制，自动复制当时实际库余有非零金额，但财务页图三「上次时间/金额」未更新。
- 最新 GitHub main 为 17df01e，与已交付145对应。修复基于该提交，独立分支 fix/final-caja-push-20261217。
- 本轮不编译、不推送、不发布，不改用户真实数据。

## 已复现代码缺口（不是对用户现场根因的断言）
1. 145 的自动守卫使用 Number(stock) 判有效，但金额显示/计算 num() 会去逗号。隔离 WebKit 中 actual_stock='2,442,700' 时，面值复制成功，推送键未变化，发缺值警告；格式化金额会被误判。
2. 实际库余输入仅 onchange 更新 model。隔离 WebKit 中输入框 value='2442700'、model='' 且未触发 change，自动复制成功但推送被旧空值拦住。该 probe 人为构造输入/model 差异，未在用户原机复现真实手势造成该差异，不能称用户根因已确定。
3. 145 只有短暂 toast，无持久阶段状态，无法从事后界面区分复制完成后被库余拦截、总额阻断或推送写入失败。原测试覆盖数值型库余，不足以排除上述实际输入链路。

## 最小改动
只改 finance.html 和该链路回归测试，不改动画、门店命名、数据库结构、现金箱计算或其他页面。
- actual_stock 新增 oninput 立即捕获 model，并更新合计；保留原 onchange 保存。避免只等 blur/change。
- confirmCentralCount 与 pushTheoretical 在库余输入框仍活动时再次捕获；最终记录仍先静默落库再自动复制/推送。
- 自动守卫和合计统一使用现有 Calc.parseSum，带逗号金额可解析；空值、无效及0仍不执行自动库存推送。
- 原自动复制开关、勾选Caja、最终日期条件保留。
- 图三按钮下面增加持久状态：保存中、等待其他Caja、已关闭/未参与、复制中、已复制待推送、库余阻断、总额阻断、推送失败、已推送。重开页面仍显示上次状态与时间。
- 状态存当前门店 localStorage `caja-final-auto-status-v1`，只记录阶段、原因、日期和时间，不记面值/库余金额。原数据库结构不变。
- 区分复制成功但库存写入失败，不再笼统说自动复制失败。

## 验证
- Node生产函数提取回归：41 passed / 0 failed（含之前34项），门店隔离回归PASS，财务5段内联脚本语法检查PASS，git diff --check通过。
- 原版/修复版同一组WebKit对照：格式化库余'2,442,700'原版复制但不推送；修复版phase=pushed且推送2442900（测试Caja现金200+库余2442700）。
- 修复版空串/数字0/字符串0/'0.00'都phase=blocked-stock，原推送不变。
- 真实DOM派发input、不派发change：model立即2442700；完整confirmCentralCount后数据库实际库余2442700、面值200×1、推送2442900，图三上次时间与持久状态均更新。
- 390px WebKit无横溢出。
- 浏览器后台执行focus()未真正聚焦（document.activeElement无id），所以未将人工set value+focus当成有效活动输入实测；主链路实测使用input事件。未做前台手指键盘验证。

## 运行与数据
- 开发源码 /root/caja-final-push-20261217。
- 持久交付 /var/minis/shared/caja-final-push-20261217/（补丁、bundle、报告、测试日志、修改源码）。
- 本地HTTP预览端口18816，根目录 /root/caja-final-push-20261217/www；日志/root/caja-final-push-preview.log，保持运行。
- 手机内置预览 /var/minis/workspace/caja-final-push/finance.html，独立测试门店与模拟金额，不是正式业务入口。

## 边界
用户原机现场未拿到model/输入/阶段证据，因此目前是覆盖已复现缺口的候选修复，不能承诺其确为用户唯一根因。尚未编译安装、验证原生WKWebView前台手指输入或复验用户真实门店数据。若之后仍失败，新增持久状态可直接定位最后成功阶段。
