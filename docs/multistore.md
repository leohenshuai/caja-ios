# Caja 多门店实现与验证边界

## 使用与兼容
- 首页网络状态行显示店名胶囊；各模块标题下显示店名。点击均就地打开底部选择器，可切换、新建、重命名或找回门店，不再占用首页卡片空间。切换成功后完整重载首页并关闭选择器。
- 旧数据保留为 `default`（默认门店）。不搬迁、不批量改名、不修改旧数据库版本。
- 新门店 ID 是 `s_` + 24 位随机十六进制；显示名不作为数据主键，重命名不会搬数据。
- 当前门店按页面捕获。切换后完整重载，其他同源页面通过 storage 事件同步到新门店；旧异步请求仍使用原页面的门店 ID。
- 不提供删店入口，避免误删历史。找回门店可先从带 store 元信息的总备份恢复门店入口，然后切到该店恢复数据。

## 隔离范围
- `store-scope.js` 必须在所有业务脚本之前加载，覆盖 7 个 HTML 入口。
- IndexedDB：open/deleteDatabase/databases 都映射逻辑名；新店物理前缀 `__caja_store__<id>:`，默认店不加前缀。
- localStorage/sessionStorage：读写、属性访问、length/key、枚举和 clear 均作用于当前门店。全局门店注册表不会进入业务备份。
- 所有模块的跨库联动也经过同一个作用域，不更改原业务计算。
- 原生 backup/watch 请求携带捕获的 storeId。默认店保留旧目录与 UserDefaults 键，新店分目录/前缀。
- 原生目录选择或备份请求在途时，首页拒绝切店。原生 picker 也绑定请求门店并阻止主页面导航。
- 总备份带 store 元信息，拒绝直接恢复别店备份；无门店标记的旧总备份只能在默认店恢复。
- 用户主动选择同一个外部到账导入目录仍会读到同一批文件；请为不同店选不同文件夹，新店不会继承旧店监听目录。

## 验证
- `node tests/store-scope.test.cjs`：默认兼容、A/B 存储与清空/删库隔离、枚举、storage 事件、备份门店校验、门店找回、原生请求 payload 和 busy 状态。
- WebKit 浏览器实测：原默认库可见；新建 A/B 初始看不到其他店数据；A/B 使用同名键和数据库后相互不可见；B 清空后 A/default 标记不变；财务跨页初始化只创建本店数据库；首页 A→B→default 连续切换会完整重载；海报小组标题和默认门店页脚已生成成图。测试门店和测试数据库已清理，默认业务库未清空。
- 未编译、未推送。原生 iOS 目录选择、自动备份、真机切店/后台恢复尚未验证。

## 回归命令
```
node tests/store-scope.test.cjs
node --check www/store-scope.js
node --check www/stores-ui.js
node --check www/native-bridge.js
git diff --check
```
