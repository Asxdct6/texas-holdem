/**
 * The page every plain-HTTP visit gets once HTTPS is on: it first checks whether this device
 * already trusts the root (then forwards to the same address over https://), otherwise it walks
 * the player through installing the root on their device. Nothing else is served over plain HTTP, so
 * the game's look (client/src/index.css) is written out here.
 */
export function renderInstallPage(opts: { fingerprint256?: string; caName?: string }): string {
  const fp = opts.fingerprint256;
  // How the root shows up in iOS's trust settings and the Mac keychain.
  const caName = escapeHtml(opts.caName ?? "Clown Major Root CA");
  const download = (ios: boolean) =>
    fp
      ? `<a class="btn" href="/ca/clown-major-root.${ios ? "mobileconfig" : "crt"}">下载证书</a>`
      : `<p class="warn">服务器上还没有放根证书文件（ca.crt），请联系管理员。</p>`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f3b29">
<title>Clown Major · 安装证书</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; padding: 20px 12px 40px; color: #a9b3ae;
    font: 15px/1.65 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #0f3b29 radial-gradient(115% 100% at 50% 44%, #17543a 0%, #0f3b29 58%, #0a2419 100%) fixed; }
  main { max-width: 600px; margin: 0 auto; padding: 22px 18px 24px; border-radius: 20px; background: #27312f;
    box-shadow: 0 6px 0 #0b1010, 0 22px 44px rgba(0,0,0,.42); }
  .logo { display: block; width: 52px; }
  h1 { margin: 12px 0 6px; font-size: 22px; line-height: 1.3; font-weight: 800; color: #f4efe3; }
  p { margin: 8px 0; }
  .muted { font-size: 13px; }
  .status, .warn { margin: 16px 0; padding: 11px 14px; border-radius: 12px; font-size: 14px; background: #161d1d; }
  .status.ok { background: #1e3a2b; color: #86cda3; }
  .status.need { background: #43331a; color: #e6a963; }
  .warn { background: #4a241e; color: #f5a698; }
  details { margin: 0 0 13px; border-radius: 16px; background: #161d1d; box-shadow: 0 5px 0 #0b1010; }
  summary { cursor: pointer; padding: 12px 16px; border-radius: 16px; font-weight: 700; color: #f4efe3; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: "展开"; float: right; font-weight: 400; font-size: 13px; color: #a9b3ae; }
  details[open] summary::after { content: "收起"; }
  details > div { padding: 0 16px 14px; }
  ol { margin: 0; padding-left: 20px; }
  li { margin: 8px 0; }
  b { color: #f4efe3; }
  .btn { display: inline-block; margin: 8px 0 4px; padding: 10px 18px 15px; border: 0; border-radius: 12px; background: #bf7b18;
    box-shadow: inset 0 -5px 0 #7a4d0c; color: #fff; font: inherit; line-height: 20px; font-weight: 700; text-decoration: none;
    text-shadow: 0 1px 1px rgba(0,0,0,.45); cursor: pointer; }
  .btn.alt { background: #2e76a5; box-shadow: inset 0 -5px 0 #1b4b6b; }
  .btn:active { transform: translateY(2px); }
  :focus-visible { outline: 2px solid #f2b64e; outline-offset: 2px; }
  code { font: 12px/1.6 ui-monospace, Menlo, monospace; word-break: break-all; color: #f4efe3; }
  .fp { margin-top: 18px; padding: 10px 14px 12px; border-radius: 12px; background: #161d1d; }
</style>
</head>
<body>
<main>
  <svg class="logo" viewBox="-1 -1 66 72" aria-hidden="true">
    <circle cx="32" cy="38" r="32" fill="#772a20"/>
    <circle cx="32" cy="32" r="32" fill="#bd4839"/>
    <circle cx="32" cy="32" r="27" fill="none" stroke="#f4efe3" stroke-width="10" stroke-dasharray="10.6" stroke-dashoffset="5.3"/>
    <circle cx="32" cy="32" r="21" fill="#a03a2d"/>
    <path transform="translate(16.6 16) scale(.48)" fill="#f4efe3" d="M32 6C21 18 10 27 10 38c0 7.5 5.8 13 12.8 13 3.8 0 6.8-1.8 8.4-4.4-.5 5.5-2.6 9.5-7.2 11.4h16c-4.6-1.9-6.7-5.9-7.2-11.4 1.6 2.6 4.6 4.4 8.4 4.4C48.2 51 54 45.5 54 38 54 27 43 18 32 6z"/>
  </svg>
  <h1>先给这台设备装一次证书</h1>
  <p class="muted">本站用加密连接（HTTPS）。第一次在一台设备上打开时，需要装上并信任我们自己的根证书，之后两年内都不用再管（到期前会换新证书，到时再装一次）。这个证书只对本站地址有效，作用是让设备认出真的服务器，并加密传输。</p>

  <div id="status" class="status">正在检测这台设备是否已经装好证书…</div>
  <div id="inapp" class="warn" hidden>你是在聊天软件里打开的。请点右上角「…」，选择「在浏览器打开」，再按下面的步骤操作。</div>
  <div id="ios-other" class="warn" hidden>iPhone / iPad 上只有 <b>Safari</b> 能下载证书：请复制本页地址，用 Safari 打开。装好以后用什么浏览器玩都可以。</div>

  <div id="guides">
  <details id="p-ios">
    <summary>iPhone / iPad</summary>
    <div><ol>
      <li>用 <b>Safari</b> 打开本页，点下面的「下载证书」，弹窗里选<b>「允许」</b>。<br>${download(true)}</li>
      <li>打开<b>「设置」</b>，点最上面的<b>「已下载描述文件」</b> → 右上角<b>「安装」</b> → 输入锁屏密码 → 再点<b>「安装」</b>。页面上写着“未验证”是正常的。下载后 8 分钟内没装，描述文件会作废，重新下载即可。</li>
      <li>再到<b>「设置 → 通用 → 关于本机」</b>，拉到最底下 → <b>「证书信任设置」</b> → 打开<b>「${caName}」</b>的开关 → <b>「继续」</b>。<b>这一步最容易漏</b>，漏了还是会提示不安全。</li>
      <li>回到这里，点「装好了，进入」。</li>
    </ol></div>
  </details>
  <details id="p-android">
    <summary>安卓手机</summary>
    <div><ol>
      <li>点「下载证书」，保存文件 clown-major-root.crt。<br>${download(false)}</li>
      <li>打开<b>「设置」</b>，在顶部搜索<b>“证书”</b>，进入<b>「安装证书 → CA 证书」</b>（不同品牌位置略有不同，通常在「安全 → 加密与凭据」里），选<b>「仍然安装」</b>，再选刚下载的文件。没有锁屏密码的话，系统会要求先设置一个。</li>
      <li>通知栏可能提示“网络可能受到监控”，这是安卓对所有自己安装的证书都会给的提示，可以忽略。</li>
      <li>回到这里，点「装好了，进入」。</li>
    </ol></div>
  </details>
  <details id="p-mac">
    <summary>Mac 电脑</summary>
    <div><ol>
      <li>点「下载证书」，然后双击下载的 clown-major-root.crt，它会打开「钥匙串访问」。<br>${download(false)}</li>
      <li>在「钥匙串访问」里双击<b>「${caName}」</b> → 展开<b>「信任」</b> → “使用此证书时”选<b>「始终信任」</b>，关闭窗口时输入电脑密码。</li>
      <li>重新打开浏览器，回到这里点「装好了，进入」。</li>
    </ol></div>
  </details>
  <details id="p-windows">
    <summary>Windows 电脑</summary>
    <div><ol>
      <li>点「下载证书」，双击下载的 clown-major-root.crt。<br>${download(false)}</li>
      <li>点<b>「安装证书」</b> → 选<b>「当前用户」</b> → <b>「将所有的证书都放入下列存储」</b> → 「浏览」，选<b>「受信任的根证书颁发机构」</b> → 完成；弹出安全警告时点<b>「是」</b>。</li>
      <li>重新打开浏览器，回到这里点「装好了，进入」。</li>
    </ol></div>
  </details>
  </div>
  <p class="muted">火狐浏览器有自己单独的证书库，建议用 Safari、Chrome 或 Edge。</p>
  <p class="muted">以前装过旧证书的：新证书装好后，旧的可以删掉（名字里 until 后面的年月更早的那个）。iPhone 在「设置 → 通用 → VPN 与设备管理」里移除旧的描述文件；安卓在「设置 → 安全 → 加密与凭据 → 用户凭据」里删除；Mac 在「钥匙串访问」里删除；Windows 运行 certmgr.msc，在「受信任的根证书颁发机构」里删除。</p>

  <button id="go" class="btn alt" type="button">装好了，进入</button>

  ${
    fp
      ? `<div class="fp"><p class="muted" style="margin:0">证书指纹（SHA-256），想核对的话，和管理员发在群里的比一下：</p><code>${fp}</code></div>`
      : ""
  }
</main>
<script>
(function () {
  var ua = navigator.userAgent;
  var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var platform = ios ? "ios" : /Android/i.test(ua) ? "android" : /Mac/.test(navigator.platform || ua) ? "mac" : /Win/.test(navigator.platform || ua) ? "windows" : "";
  var mine = platform && document.getElementById("p-" + platform);
  if (mine) { mine.open = true; mine.parentNode.insertBefore(mine, mine.parentNode.firstChild); }
  if (/MicroMessenger|QQ\\/|DingTalk|Lark|Feishu/i.test(ua)) document.getElementById("inapp").hidden = false;
  else if (ios && /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)) document.getElementById("ios-other").hidden = false;

  var status = document.getElementById("status");
  function show(cls, text) { status.className = "status " + cls; status.textContent = text; }
  // Where to go once the certificate works: the same page over https (the home page for /ca/).
  var path = location.pathname.indexOf("/ca") === 0 ? "/" : location.pathname;
  var target = "https://" + location.host + path + location.search + location.hash;

  function check(manual) {
    if (location.protocol === "https:") { show("ok", "这台设备已经信任本站证书。要给别的设备装，按下面的步骤操作。"); return; }
    if (!window.fetch) { if (manual) location.href = target; return; }
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
    fetch("https://" + location.host + "/api/health?probe=" + Date.now(), { mode: "no-cors", cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function () { clearTimeout(timer); show("ok", "证书已装好，正在进入…"); location.replace(target); },
            function () {
              clearTimeout(timer);
              show("need", manual
                ? "还没检测到证书。iPhone 请确认第 3 步的开关已经打开；电脑请彻底关掉浏览器再打开。"
                : "这台设备还没装好证书，按下面对应设备的步骤操作（每台设备装一次，两年内有效）：");
            });
  }
  document.getElementById("go").onclick = function () { show("", "正在检测…"); check(true); };
  check(false);
})();
</script>
</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
