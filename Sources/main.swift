import UIKit
import WebKit
import AVFoundation
import AudioToolbox
import UniformTypeIdentifiers
import Photos

final class SchemeHandler: NSObject, WKURLSchemeHandler {
    let root: URL
    init(root: URL) { self.root = root }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst()).removingPercentEncoding ?? "")
        guard file.standardizedFileURL.path.hasPrefix(root.standardizedFileURL.path),
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!)
            task.didFinish(); return
        }
        let mimes = ["html": "text/html; charset=utf-8", "js": "application/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "png": "image/png", "webmanifest": "application/manifest+json",
                     "json": "application/json", "svg": "image/svg+xml", "mp3": "audio/mpeg"]
        let ext = file.pathExtension.lowercased()
        let mime = mimes[ext] ?? "application/octet-stream"
        // 页面用 no-cache（每次导航都拿最新的一份，反正读的是本地文件）；
        // 其余静态资源给长缓存，避免每次切页面都重新走一遍 scheme handler。
        // 换 build 时 App 启动会清一次 WebView 缓存（见 VC.purgeCacheIfNewBuild），所以不会串版本。
        let cache = (ext == "html") ? "no-cache" : "public, max-age=31536000, immutable"
        let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                   headerFields: ["Content-Type": mime, "Content-Length": "\(data.count)", "Cache-Control": cache])!
        task.didReceive(resp); task.didReceive(data); task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class VC: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIDocumentPickerDelegate {
    var web: WKWebView!
    var keepAwake = UserDefaults.standard.object(forKey: "keepAwake") as? Bool ?? true

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.043, green: 0.067, blue: 0.125, alpha: 1)
        overrideUserInterfaceStyle = .dark
        let cfg = WKWebViewConfiguration()
        let www = Bundle.main.bundleURL.appendingPathComponent("www")
        cfg.setURLSchemeHandler(SchemeHandler(root: www), forURLScheme: "app")
        cfg.userContentController.add(self, name: "keepAwake")
        cfg.userContentController.add(self, name: "native")
        let js = "window.__NATIVE_KEEP_AWAKE__=\(keepAwake ? "true" : "false");"
        cfg.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.allowsInlineMediaPlayback = true
        let lang = Locale.preferredLanguages.first ?? "zh-Hans"
        cfg.userContentController.addUserScript(WKUserScript(source: "document.documentElement.lang='\(lang)';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: cfg)
        // 整页都有 CSS 背景，没必要让 WKWebView 做透明合成：不透明能少一次全屏混合，
        // 切页面时也不会先露出底下的透明层。底色与 html 兜底色 #0a1020 一致。
        let shell = UIColor(red: 0.039, green: 0.063, blue: 0.125, alpha: 1)
        web.isOpaque = true
        web.backgroundColor = shell
        web.scrollView.backgroundColor = shell
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.bounces = false
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor)])
        setupAudioSession()
        preloadVoices()
        apply()
        purgeCacheIfNewBuild { [weak self] in
            self?.web.load(URLRequest(url: URL(string: "app://localhost/index.html")!))
        }
        NotificationCenter.default.addObserver(self, selector: #selector(apply), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    // 静态资源带了长缓存，换 build 时必须清一次 WebView 缓存，否则会拿到上一个版本的 css/js。
    // 换 build 才清，平时启动不做任何事；清完再加载首页，避免抢在清缓存前面读到旧的。
    func purgeCacheIfNewBuild(_ done: @escaping () -> Void) {
        let cur = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0") ?? 0
        if UserDefaults.standard.integer(forKey: "cacheBuild") == cur { done(); return }
        let types: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache,
                                  WKWebsiteDataTypeOfflineWebApplicationCache]
        WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: Date(timeIntervalSince1970: 0)) {
            UserDefaults.standard.set(cur, forKey: "cacheBuild")
            DispatchQueue.main.async { done() }
        }
    }
    var lastCheck = Date.distantPast
    @objc func apply() {
        UIApplication.shared.isIdleTimerDisabled = keepAwake
        checkUpdate()
    }

    func checkUpdate(force: Bool = false, replyId: String? = nil) {
        if !force && Date().timeIntervalSince(lastCheck) < 600 { return }
        lastCheck = Date()
        guard let url = URL(string: "https://api.github.com/repos/leohenshuai/caja-ios/releases/latest") else { return }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let self = self else { return }
            guard let data = data,
                  let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tag = j["tag_name"] as? String,
                  let latest = Int(tag.trimmingCharacters(in: CharacterSet(charactersIn: "vV"))) else {
                if let r = replyId { self.reply(r, ["ok": false, "error": "检查失败,请确认网络"]) }
                return }
            UserDefaults.standard.set(Date().timeIntervalSince1970 * 1000, forKey: "lastUpdateCheck")
            let cur = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0") ?? 0
            let skipped = UserDefaults.standard.integer(forKey: "skipVersion")
            if let r = replyId { self.reply(r, ["ok": true, "latest": latest, "current": cur, "hasUpdate": latest > cur]) }
            guard latest > cur, force || latest != skipped else { return }
            var link = j["html_url"] as? String ?? ""
            if let assets = j["assets"] as? [[String: Any]],
               let a = assets.first(where: { ($0["name"] as? String ?? "").hasSuffix(".ipa") }),
               let u = a["browser_download_url"] as? String { link = u }
            let notes = (j["body"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { self.promptUpdate(latest, cur, link, notes) }
        }.resume()
    }

    func promptUpdate(_ latest: Int, _ cur: Int, _ link: String, _ notes: String) {
        if presentedViewController != nil { return }
        let msg = "当前版本 \(cur),最新版本 \(latest)。\n下载后需要用 AltStore / Sideloadly 等工具重新签名安装。" + (notes.isEmpty ? "" : "\n\n" + notes)
        let a = UIAlertController(title: "发现新版本", message: msg, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "下载", style: .default) { _ in
            if let u = URL(string: link) { UIApplication.shared.open(u) }
        })
        a.addAction(UIAlertAction(title: "跳过此版本", style: .destructive) { _ in
            UserDefaults.standard.set(latest, forKey: "skipVersion")
        })
        a.addAction(UIAlertAction(title: "稍后", style: .cancel))
        present(a, animated: true)
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        if m.name == "keepAwake", let b = m.body as? Bool {
            keepAwake = b
            UserDefaults.standard.set(b, forKey: "keepAwake")
            apply()
            return
        }
        guard m.name == "native", let d = m.body as? [String: Any],
              let id = d["id"] as? String, let op = d["op"] as? String else { return }
        let p = d["payload"] as? [String: Any] ?? [:]
        // Business requests must carry the immutable page scope; never fall back to another store.
        let scopedOps: Set<String> = ["backupWrite", "backupList", "backupRead", "backupDelete", "backupShare", "watchPick", "watchLocal", "watchInfo", "watchClear", "watchScan"]
        let storeId = validatedStoreId(p["storeId"])
        if scopedOps.contains(op) || p["storeId"] != nil {
            guard let scope = storeId else { return reply(id, ["ok": false, "error": "invalid storeId"]) }
            if let pending = watchPickRequest, pending.storeId != scope {
                return reply(id, ["ok": false, "error": "watch picker busy in another store"])
            }
        }
        switch op {
        // 触觉/提示音/播报是"发完即忘":不再回调 JS(每次回调都是一次 evaluateJavaScript,连按键盘时会堵主线程);
        // 声音与播报放到独立串行队列,不占主线程。
        case "warm":
            warmHaptics(); audioQueue.async { self.ensureAudio() }
            if id != "w" { reply(id, ["ok": true]) }
        case "haptic": haptic(p["type"] as? String ?? "light"); if id != "h" { reply(id, ["ok": true]) }
        case "sound":
            let t = p["type"] as? String ?? "key"
            audioQueue.async { self.playKeySound(t) }
            if id != "s" { reply(id, ["ok": true]) }
        case "speak":
            let tx = p["text"] as? String ?? "", k = p["key"] as? String
            let rt = p["rate"] as? Double ?? 1.0, vl = p["vol"] as? Double ?? 1.0
            audioQueue.async { self.speak(tx, key: k, rate: rt, vol: vl) }
            if id != "s" { reply(id, ["ok": true]) }
        case "clipboardWrite":
            UIPasteboard.general.string = p["text"] as? String ?? ""; reply(id, ["ok": true])
        case "clipboardRead": reply(id, ["ok": true, "text": UIPasteboard.general.string ?? ""])
        case "shareFile": shareFile(id, p)
        case "savePosterToPhotos": savePosterToPhotos(id, p)
        case "backupWrite": backupWrite(id, p, storeId: storeId!)
        case "backupList": backupList(id, storeId: storeId!)
        case "backupRead": backupRead(id, p, storeId: storeId!)
        case "backupDelete": backupDelete(id, p, storeId: storeId!)
        case "backupShare": backupShare(id, p, storeId: storeId!)
        case "watchPick": watchPick(id, storeId: storeId!)
        case "watchLocal":
            let scope = storeId!
            guard watchPickRequest == nil else { return reply(id, ["ok": false, "error": "watch picker busy"]) }
            let name = scope == "default" ? "Caja/资金到账导入" : "Caja/资金到账导入/\(scope)"
            UserDefaults.standard.removeObject(forKey: watchKey("watchBookmark", scope))
            UserDefaults.standard.set(true, forKey: watchKey("watchLocal", scope)); UserDefaults.standard.set(name, forKey: watchKey("watchName", scope))
            _ = localWatchDir(scope)
            reply(id, ["ok": true, "name": name])
        case "watchInfo": reply(id, ["ok": true, "name": UserDefaults.standard.string(forKey: watchKey("watchName", storeId!)) ?? ""])
        case "watchClear":
            guard watchPickRequest == nil else { return reply(id, ["ok": false, "error": "watch picker busy"]) }
            for key in ["watchBookmark", "watchName", "watchLocal"] { UserDefaults.standard.removeObject(forKey: watchKey(key, storeId!)) }
            reply(id, ["ok": true])
        case "watchScan": watchScan(id, last: p["last"] as? String ?? "", storeId: storeId!)
        case "checkUpdate": lastCheck = .distantPast; checkUpdate(force: true, replyId: id)
        case "appInfo":
            reply(id, ["ok": true, "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0",
                       "lastUpdateCheck": UserDefaults.standard.double(forKey: "lastUpdateCheck")])
        default: reply(id, ["ok": false, "error": "unknown op"])
        }
    }

    func reply(_ id: String, _ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.web.evaluateJavaScript("window.__nativeReply && window.__nativeReply(\(String(reflecting: id)), \(json))", completionHandler: nil)
        }
    }

    // ---- 触觉 ----
    // ---- 提示音(系统按键音,跟随静音开关)与数字播报 ----
    func playKeySound(_ type: String) {
        // 名称映射到自带的短音效;"key" 用于键盘按键
        let name = ["delete", "action", "tap", "tab", "danger", "success", "warning", "error", "key"].contains(type) ? type : "tap"
        if let buf = sfxBuffers[name], !sfxNodes.isEmpty {
            if !voiceEngine.isRunning { try? voiceEngine.start() }
            if voiceEngine.isRunning {
                let node = sfxNodes[sfxIdx]; sfxIdx = (sfxIdx + 1) % sfxNodes.count
                node.volume = 0.7
                node.stop()
                node.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
                node.play()
                return
            }
        }
        // 引擎起不来时,回退到系统音
        switch type {
        case "delete": AudioServicesPlaySystemSound(1155)
        case "action": AudioServicesPlaySystemSound(1156)
        case "danger": AudioServicesPlaySystemSound(1107)
        case "success": AudioServicesPlaySystemSound(1407)
        case "warning": AudioServicesPlaySystemSound(1053)
        case "error":  AudioServicesPlaySystemSound(1521)
        default: AudioServicesPlaySystemSound(1104)
        }
    }
    lazy var synth = AVSpeechSynthesizer()
    lazy var zhVoice: AVSpeechSynthesisVoice? = AVSpeechSynthesisVoice(language: "zh-CN")
    // 预录的神经网络真人语音(晓晓,1.4 倍速,每个约 0.25 秒)。
    // 用 AVAudioEngine:启动时把 17 段录音解码成内存缓冲区,按键时立即调度播放,延迟极低。
    // 允许重叠:每次按键马上响,上一个没读完也不打断、不排队、不丢弃(轮流使用 8 个播放节点)。
    let voiceEngine = AVAudioEngine()
    var voiceBuffers: [String: AVAudioPCMBuffer] = [:]
    var voiceNodes: [AVAudioPlayerNode] = []
    var voiceNodeIdx = 0
    var sfxBuffers: [String: AVAudioPCMBuffer] = [:]
    var sfxNodes: [AVAudioPlayerNode] = []
    var sfxIdx = 0
    // 保证音频引擎处于运行状态:停手一会儿后系统可能已把它停掉,第一下按键才临时重启会晚几十毫秒,
    // 紧接着的第二键又把它淡出——表现为"第一个数字消失"。所以在触摸发生的一刻就提前唤醒。
    func ensureAudio() {
        if voiceNodes.isEmpty { return }
        if !voiceEngine.isRunning {
            try? AVAudioSession.sharedInstance().setActive(true)
            try? voiceEngine.start()
        }
    }
    func watchAudioEvents() {
        let nc = NotificationCenter.default
        nc.addObserver(forName: .AVAudioEngineConfigurationChange, object: voiceEngine, queue: nil) { [weak self] _ in self?.audioQueue.async { self?.ensureAudio() } }
        nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] n in
            if let t = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, t == AVAudioSession.InterruptionType.ended.rawValue { self?.audioQueue.async { self?.ensureAudio() } }
        }
        nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { [weak self] _ in self?.audioQueue.async { self?.ensureAudio() } }
    }
    // 追赶式播报:连按时,新数字一来上一个在 ~30ms 内淡出收尾(避免声音叠在一起),
    // 并按手速自动加快语速(间隔越短越快,最高 1.8×),保证耳朵里始终只有最新一键的清晰数字。
    var lastSpeakAt = Date.distantPast
    var userVol: Float = 1.0
    var curNode = -1
    var nodeGen: [Int] = Array(repeating: 0, count: 12)
    var nodeStart: [Date] = Array(repeating: .distantPast, count: 12)   // 该通道真正开始发声的时刻(不是按键时刻)
    func fadeOut(_ i: Int) {
        guard i >= 0, i < voiceNodes.count else { return }
        nodeGen[i] += 1; let gen = nodeGen[i]
        let node = voiceNodes[i], v0 = userVol      // 用「设定音量」作基准,不读当前值:连按时当前值可能已被上一次淡出降到一半,恢复成半音量就会让那个通道的数字很轻
        let steps = 6
        // 每个数字至少完整响 80ms 才开始淡出:发声稍有延迟时(如停手后的第一下)不会还没听清就被下一键切掉
        let wait = max(0, 0.08 - Date().timeIntervalSince(nodeStart[i]))
        for k in 1...steps {
            audioQueue.asyncAfter(deadline: .now() + wait + 0.005 * Double(k)) { [weak self] in
                guard let self = self, self.nodeGen[i] == gen else { return }   // 该通道已被新播放接管
                if k == steps { node.stop(); node.volume = v0 } else { node.volume = v0 * Float(steps - k) / Float(steps) }
            }
        }
    }
    func preloadVoices() {
        var format: AVAudioFormat?
        var entries: [(String, URL)] = []
        for (sub, prefix) in [("www/voice", ""), ("www/voice-yi", "yi/"), ("www/voice-rate", ""), ("www/voice-yi-rate", "yi/")] {
            let d = Bundle.main.bundleURL.appendingPathComponent(sub)
            guard let fs = try? FileManager.default.contentsOfDirectory(atPath: d.path) else { continue }
            for f in fs where f.hasSuffix(".mp3") { entries.append((prefix + String(f.dropLast(4)), d.appendingPathComponent(f))) }
        }
        for (key, url) in entries {
            guard let file = try? AVAudioFile(forReading: url),
                  let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)) else { continue }
            do { try file.read(into: buf) } catch { continue }
            if format == nil { format = file.processingFormat }
            guard let fmt = format, buf.format.sampleRate == fmt.sampleRate, buf.format.channelCount == fmt.channelCount else { continue }
            voiceBuffers[key] = buf
        }
        guard let fmt = format else { return }
        // 提示音:和语音走同一个引擎混音,不再用系统的 AudioServices(它走另一条通路,播放时会把 App 里的语音压小声)
        let sd = Bundle.main.bundleURL.appendingPathComponent("www/sfx")
        if let fs = try? FileManager.default.contentsOfDirectory(atPath: sd.path) {
            for f in fs where f.hasSuffix(".mp3") {
                guard let file = try? AVAudioFile(forReading: sd.appendingPathComponent(f)),
                      let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
                      (try? file.read(into: buf)) != nil,
                      buf.format.sampleRate == fmt.sampleRate, buf.format.channelCount == fmt.channelCount else { continue }
                sfxBuffers[String(f.dropLast(4))] = buf
            }
        }
        for _ in 0..<4 {
            let node = AVAudioPlayerNode()
            voiceEngine.attach(node)
            voiceEngine.connect(node, to: voiceEngine.mainMixerNode, format: fmt)
            sfxNodes.append(node)
        }
        // 不再在链路里放变速单元:语速改为预渲染好的多档录音(见 voice-rate),按键只管"选档 + 播放"。
        // 变速单元不仅有处理延迟,在整段缓冲很短(0.2s)时还会吃掉开头/结尾的响度,是"尾字很轻"的原因之一。
        for _ in 0..<12 {
            let node = AVAudioPlayerNode()
            voiceEngine.attach(node)
            voiceEngine.connect(node, to: voiceEngine.mainMixerNode, format: fmt)
            voiceNodes.append(node)
        }
        voiceEngine.prepare()
        try? voiceEngine.start()
        watchAudioEvents()
    }
    // rate:1.0 为录音原速(已是 1.4 倍裁紧版);vol:0~1
    func speak(_ text: String, key: String? = nil, rate: Double = 1.0, vol: Double = 1.0) {
        if text.isEmpty && key == nil {                        // 关闭播报:全部停止
            for (i, n) in voiceNodes.enumerated() { nodeGen[i] += 1; n.stop() }; curNode = -1
            synth.stopSpeaking(at: .immediate); return
        }
        let r = min(1.8, max(0.6, rate)), v = Float(min(1.0, max(0.0, vol)))
        userVol = v
        if v <= 0.001 { return }                               // 音量拉到 0 等于静音
        if let k = key, voiceBuffers[k] != nil || voiceBuffers[k.hasPrefix("yi/") ? String(k.dropFirst(3)) : k] != nil, !voiceNodes.isEmpty {
            if !voiceEngine.isRunning { try? voiceEngine.start() }   // 被电话/Siri 等打断后自动恢复
            if voiceEngine.isRunning {
                let nowT = Date(); let gap = nowT.timeIntervalSince(lastSpeakAt); lastSpeakAt = nowT
                let bare = k.hasPrefix("yi/") ? String(k.dropFirst(3)) : k
                let isDigitKey = bare.count <= 2 || bare == "dot" || bare == "neg"          // 数字/小数点/负号才追赶,功能键(删除/清空/确认)读完整
                var rr = r
                if isDigitKey && gap < 0.45 {
                    let boost: Double = gap > 0.25 ? 1.25 : (gap > 0.17 ? 1.5 : 1.8)
                    rr = min(1.8, max(r, boost))
                }
                if isDigitKey && curNode >= 0 && gap < 0.45 { fadeOut(curNode) }    // 上一个快速淡出;慢速按键不打断
                let i = voiceNodeIdx
                voiceNodeIdx = (voiceNodeIdx + 1) % voiceNodes.count
                nodeGen[i] += 1                                                     // 取消该通道上尚未完成的淡出
                curNode = i
                let node = voiceNodes[i]
                // 选最接近的预渲染档位(0.6 / 0.8 / 1.0 / 1.25 / 1.5 / 1.8)
                let tiers: [(Double, String)] = [(0.6, "@0.6"), (0.8, "@0.8"), (1.0, ""), (1.25, "@1.25"), (1.5, "@1.5"), (1.8, "@1.8")]
                let suffix = tiers.min(by: { abs($0.0 - rr) < abs($1.0 - rr) })!.1
                let base = k.hasPrefix("yi/") ? String(k.dropFirst(3)) : k
                let buf = voiceBuffers[k + suffix] ?? voiceBuffers[base + suffix] ?? voiceBuffers[k] ?? voiceBuffers[base]!
                node.volume = v
                node.stop()
                node.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
                node.play()
                nodeStart[i] = Date()
                return
            }
        }
        // 没有对应录音或引擎起不来时,回退到系统语音
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        let u = AVSpeechUtterance(string: text)
        u.voice = zhVoice
        u.rate = min(AVSpeechUtteranceMaximumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * 1.15 * Float(r))
        u.volume = v
        synth.speak(u)
    }
    func setupAudioSession() {
        // 与其他音频(音乐/播客)混音,不打断;静音开关打开时播报也能出声
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    // 常驻的震动发生器 + prepare():避免每次现建导致首震延迟、力度偏弱
    lazy var gLight = UIImpactFeedbackGenerator(style: .light)
    lazy var gMedium = UIImpactFeedbackGenerator(style: .medium)
    lazy var gHeavy = UIImpactFeedbackGenerator(style: .heavy)
    lazy var gRigid = UIImpactFeedbackGenerator(style: .rigid)
    let audioQueue = DispatchQueue(label: "caja.audio", qos: .userInteractive)
    lazy var gNotify = UINotificationFeedbackGenerator()
    lazy var gSelect = UISelectionFeedbackGenerator()
    // 触觉引擎闲置几秒会休眠,下一次震动要先唤醒,会让主线程顿一下(键盘表现为短暂卡住)。
    // 有触摸活动时每秒给所有发生器 prepare 一次,保持待命;停手 8 秒后不再唤醒,省电。
    var lastTouchAt = Date.distantPast
    var warmTimer: Timer?
    func warmHaptics() {
        lastTouchAt = Date()
        if warmTimer != nil { return }
        warmTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] t in
            guard let self = self else { t.invalidate(); return }
            if Date().timeIntervalSince(self.lastTouchAt) > 8 { t.invalidate(); self.warmTimer = nil; return }
            self.gLight.prepare(); self.gRigid.prepare()
        }
        gLight.prepare(); gRigid.prepare()
    }
    func haptic(_ type: String) {
        warmHaptics()
        switch type {
        case "success": gNotify.notificationOccurred(.success); gNotify.prepare()
        case "warning": gNotify.notificationOccurred(.warning); gNotify.prepare()
        case "error": gNotify.notificationOccurred(.error); gNotify.prepare()
        case "selection": gSelect.selectionChanged(); gSelect.prepare()
        case "medium": gMedium.impactOccurred(intensity: 1.0); gMedium.prepare()
        case "heavy": gHeavy.impactOccurred(intensity: 1.0); gHeavy.prepare()
        case "rigid": gRigid.impactOccurred(intensity: 1.0); gRigid.prepare()
        default: gLight.impactOccurred(); gLight.prepare()
        }
    }

    // ---- 监控文件夹(资金到账自动导入):选一次文件夹,保存安全书签;打开页面/回前台时读取其中最新的 json/csv ----
    func validatedStoreId(_ value: Any?) -> String? {
        guard let id = value as? String else { return nil }
        if id == "default" { return id }
        guard id.hasPrefix("s_"), id.count > 2,
              id.dropFirst(2).allSatisfy({ "0123456789abcdefABCDEF".contains($0) }) else { return nil }
        return id
    }
    func watchKey(_ key: String, _ storeId: String) -> String {
        return storeId == "default" ? key : "\(storeId).\(key)"
    }
    func localWatchDir(_ storeId: String) -> URL {
        var d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("资金到账导入")
        if storeId != "default" { d.appendPathComponent(storeId, isDirectory: true) }
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    // Capture both request id and store before presenting; a second picker cannot replace them.
    var watchPickRequest: (id: String, storeId: String)?
    func watchPick(_ id: String, storeId: String) {
        guard watchPickRequest == nil else { return reply(id, ["ok": false, "error": "watch picker busy"]) }
        // 旧式初始化(.open 模式)对「原地打开文件夹」更稳:返回的文件夹自带安全作用域权限
        let pk = UIDocumentPickerViewController(documentTypes: ["public.folder"], in: .open)
        pk.delegate = self; pk.allowsMultipleSelection = false
        watchPickRequest = (id: id, storeId: storeId)
        (presentedViewController ?? self).present(pk, animated: true)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let request = watchPickRequest else { return }; watchPickRequest = nil
        let id = request.id, storeId = request.storeId
        guard let u = urls.first else { return reply(id, ["ok": false, "error": "cancel"]) }
        let ok = u.startAccessingSecurityScopedResource(); defer { if ok { u.stopAccessingSecurityScopedResource() } }
        var bmData: Data?; var why = ""
        do { bmData = try u.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) }
        catch let e1 {
            why = "\(e1.localizedDescription)"
            do { bmData = try u.bookmarkData(options: [.minimalBookmark], includingResourceValuesForKeys: nil, relativeTo: nil) }
            catch let e2 { why += " / \(e2.localizedDescription)" }
        }
        guard let bm = bmData else { return reply(id, ["ok": false, "error": "bookmark", "detail": "access=\(ok) \(why)"]) }
        UserDefaults.standard.set(bm, forKey: watchKey("watchBookmark", storeId)); UserDefaults.standard.removeObject(forKey: watchKey("watchLocal", storeId))
        UserDefaults.standard.set(u.lastPathComponent, forKey: watchKey("watchName", storeId))
        reply(id, ["ok": true, "name": u.lastPathComponent])
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if let request = watchPickRequest { watchPickRequest = nil; reply(request.id, ["ok": false, "error": "cancel"]) }
    }
    func watchScan(_ id: String, last: String, storeId: String) {
        // Resolve configuration before dispatch so later requests cannot redirect this scan.
        let local = UserDefaults.standard.bool(forKey: watchKey("watchLocal", storeId))
        let bookmarkKey = watchKey("watchBookmark", storeId)
        let bookmark = UserDefaults.standard.data(forKey: bookmarkKey)
        let localDir = local ? localWatchDir(storeId) : nil
        DispatchQueue.global(qos: .userInitiated).async {
            let dir: URL
            var ok = false
            if let localDir = localDir {
                dir = localDir
            } else {
                guard let bm = bookmark else { return self.reply(id, ["ok": false, "error": "none"]) }
                var stale = false
                guard let d = try? URL(resolvingBookmarkData: bm, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else {
                    return self.reply(id, ["ok": false, "error": "resolve"]) }
                dir = d
                ok = dir.startAccessingSecurityScopedResource()
                if stale, let nb = try? dir.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
                    DispatchQueue.main.async {
                        // Do not resurrect a bookmark cleared/replaced while the scan was running.
                        if UserDefaults.standard.data(forKey: bookmarkKey) == bm {
                            UserDefaults.standard.set(nb, forKey: bookmarkKey)
                        }
                    }
                }
            }
            defer { if ok { dir.stopAccessingSecurityScopedResource() } }
            let fm = FileManager.default
            var names: [String] = []; var err: NSError?
            NSFileCoordinator().coordinate(readingItemAt: dir, options: [], error: &err) { d in
                names = (try? fm.contentsOfDirectory(atPath: d.path)) ?? []
            }
            if err != nil { return self.reply(id, ["ok": false, "error": "list"]) }
            var best: (URL, Date, Int)?; var downloading = false
            for n in names {
                var real = n
                if n.hasPrefix(".") && n.hasSuffix(".icloud") {              // iCloud 占位文件:触发下载,稍后再读
                    real = String(n.dropFirst().dropLast(7))
                    let ext = (real as NSString).pathExtension.lowercased()
                    if ext == "json" || ext == "csv" { try? fm.startDownloadingUbiquitousItem(at: dir.appendingPathComponent(real)); downloading = true }
                    continue
                }
                let ext = (n as NSString).pathExtension.lowercased()
                guard ext == "json" || ext == "csv", !n.hasPrefix(".") else { continue }
                let u = dir.appendingPathComponent(real)
                let v = try? u.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
                let m = v?.contentModificationDate ?? .distantPast
                if best == nil || m > best!.1 { best = (u, m, v?.fileSize ?? 0) }
            }
            guard let b = best else { return self.reply(id, ["ok": true, "empty": true, "downloading": downloading]) }
            let sig = "\(b.0.lastPathComponent)|\(Int(b.1.timeIntervalSince1970))|\(b.2)"
            if sig == last { return self.reply(id, ["ok": true, "same": true, "name": b.0.lastPathComponent]) }
            var data: Data?; var err2: NSError?
            NSFileCoordinator().coordinate(readingItemAt: b.0, options: [], error: &err2) { u in data = try? Data(contentsOf: u) }
            guard let d = data, let text = String(data: d, encoding: .utf8) else { return self.reply(id, ["ok": false, "error": "read", "name": b.0.lastPathComponent]) }
            self.reply(id, ["ok": true, "name": b.0.lastPathComponent, "sig": sig, "mtime": b.1.timeIntervalSince1970, "text": text])
        }
    }

    // ---- 系统分享 ----
    func present(share items: [Any]) {
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let pop = vc.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        (presentedViewController ?? self).present(vc, animated: true)
    }
    func shareFile(_ id: String, _ p: [String: Any]) {
        let name = (p["name"] as? String ?? "export.json").replacingOccurrences(of: "/", with: "_")
        // base64 优先:二进制文件(如 .xlsx)只能走 base64,走 text 会被 UTF-8 替换字符损坏;旧版网页的 text 字段继续兼容
        let data: Data
        if let b64 = p["base64"] as? String, let d = Data(base64Encoded: b64) { data = d }
        else if let text = p["text"] as? String, let d = text.data(using: .utf8) { data = d }
        else { return reply(id, ["ok": false, "error": "no data"]) }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do { try data.write(to: url, options: .atomic) } catch { return reply(id, ["ok": false, "error": "\(error)"]) }
        present(share: [url]); reply(id, ["ok": true])
    }

    private var savingPosterToPhotos = false
    func savePosterToPhotos(_ id: String, _ p: [String: Any]) {
        guard !savingPosterToPhotos else { return reply(id, ["ok": false, "error": "busy"]) }
        guard let b64 = p["base64"] as? String, let data = Data(base64Encoded: b64),
              data.starts(with: [0xff, 0xd8, 0xff]), UIImage(data: data) != nil else {
            return reply(id, ["ok": false, "error": "invalid-image"])
        }
        savingPosterToPhotos = true
        let finish: (Bool, String) -> Void = { ok, error in
            DispatchQueue.main.async {
                self.savingPosterToPhotos = false
                self.reply(id, ["ok": ok, "error": error])
            }
        }
        let write: (PHAuthorizationStatus) -> Void = { status in
            guard status == .authorized || status == .limited else {
                finish(false, status == .restricted ? "restricted" : "denied")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                let request = PHAssetCreationRequest.forAsset()
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = "Caja-海报.jpg"
                request.addResource(with: .photo, data: data, options: options)
            }, completionHandler: { success, error in
                finish(success, success ? "" : (error?.localizedDescription ?? "write-failed"))
            })
        }
        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        if status == .notDetermined { PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: write) }
        else { write(status) }
    }

    // ---- 备份保险箱 ----
    func backupDir(_ storeId: String) -> URL {
        var d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Backups")
        if storeId != "default" { d.appendPathComponent(storeId, isDirectory: true) }
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    func safeName(_ s: String) -> String? {
        guard !s.contains("/"), !s.contains("\\"), !s.contains("\0") else { return nil }
        return (s.isEmpty || s.hasPrefix(".") || !s.hasSuffix(".json")) ? nil : s
    }
    func backupWrite(_ id: String, _ p: [String: Any], storeId: String) {
        let backupDir = self.backupDir(storeId)
        guard let kind = p["kind"] as? String, ["auto", "manual", "snapshot"].contains(kind), let text = p["text"] as? String, let data = text.data(using: .utf8) else {
            return reply(id, ["ok": false, "error": "bad args"]) }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd_HH-mm-ss"; f.locale = Locale(identifier: "en_US_POSIX")
        let name = "\(kind)_\(f.string(from: Date())).json"
        let fm = FileManager.default
        do {
            try data.write(to: backupDir.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            try data.write(to: backupDir.appendingPathComponent("latest.json"), options: .atomic)
        } catch { return reply(id, ["ok": false, "error": "\(error)"]) }
        // 滚动保留:自动 + 手动 合计最多 5 份(两者共用名额),快照单独最多 5 份
        if let files = try? fm.contentsOfDirectory(atPath: backupDir.path) {
            let regular = files.filter { ($0.hasPrefix("auto_") || $0.hasPrefix("manual_")) && $0.hasSuffix(".json") }.sorted(by: >)
            for old in regular.dropFirst(5) { try? fm.removeItem(at: backupDir.appendingPathComponent(old)) }
            let snap = files.filter { $0.hasPrefix("snapshot_") && $0.hasSuffix(".json") }.sorted(by: >)
            for old in snap.dropFirst(5) { try? fm.removeItem(at: backupDir.appendingPathComponent(old)) }
        }
        reply(id, ["ok": true, "name": name, "size": data.count])
    }
    func backupList(_ id: String, storeId: String) {
        let backupDir = self.backupDir(storeId)
        let fm = FileManager.default
        let files = (try? fm.contentsOfDirectory(atPath: backupDir.path)) ?? []
        var out: [[String: Any]] = []
        for n in files where n.hasSuffix(".json") && n != "latest.json" {
            let a = try? fm.attributesOfItem(atPath: backupDir.appendingPathComponent(n).path)
            out.append(["name": n, "size": (a?[.size] as? Int) ?? 0,
                        "mtime": ((a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000])
        }
        out.sort { ($0["mtime"] as? Double ?? 0) > ($1["mtime"] as? Double ?? 0) }
        reply(id, ["ok": true, "files": out])
    }
    func backupRead(_ id: String, _ p: [String: Any], storeId: String) {
        let backupDir = self.backupDir(storeId)
        guard let n = (p["name"] as? String).flatMap(safeName),
              let t = try? String(contentsOf: backupDir.appendingPathComponent(n), encoding: .utf8) else {
            return reply(id, ["ok": false, "error": "读取失败"]) }
        reply(id, ["ok": true, "text": t])
    }
    func backupDelete(_ id: String, _ p: [String: Any], storeId: String) {
        let backupDir = self.backupDir(storeId)
        guard let n = (p["name"] as? String).flatMap(safeName) else { return reply(id, ["ok": false, "error": "bad name"]) }
        try? FileManager.default.removeItem(at: backupDir.appendingPathComponent(n)); reply(id, ["ok": true])
    }
    func backupShare(_ id: String, _ p: [String: Any], storeId: String) {
        let backupDir = self.backupDir(storeId)
        guard let n = (p["name"] as? String).flatMap(safeName) else { return reply(id, ["ok": false, "error": "bad name"]) }
        present(share: [backupDir.appendingPathComponent(n)]); reply(id, ["ok": true])
    }

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Keep the originating page/store alive until the directory picker completes.
        if watchPickRequest != nil, a.targetFrame == nil || a.targetFrame?.isMainFrame == true {
            decisionHandler(.cancel); return
        }
        if let u = a.request.url, u.scheme == "app" || u.scheme == "about" || u.scheme == "blob" || u.scheme == "data" {
            decisionHandler(.allow)
        } else if let u = a.request.url {
            UIApplication.shared.open(u); decisionHandler(.cancel)
        } else { decisionHandler(.cancel) }
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { if u.scheme == "app" { w.load(a.request) } else { UIApplication.shared.open(u) } }
        return nil
    }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText d: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: p, preferredStyle: .alert)
        a.addTextField { $0.text = d }
        a.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = VC()
        window?.makeKeyAndVisible()
        return true
    }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
