import { useState } from "react";
import { Wifi } from "lucide-react";
import { useNetStatus, type NetStatus } from "../net";

/**
 * The latency badge at the table. Tapping it opens the last minute of measurements and says where
 * a jumpy latency comes from: the line between the player and the server, or the server itself.
 */
/**
 * "850ms", or "4.0s" from a second up: never wider than "999ms". On phones the header has no
 * room to spare, and "12000ms" ran over the buttons next to it.
 */
function formatRtt(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return ms < 9950 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
}

export function NetBadge({ rttMs }: { rttMs: number }) {
  const [open, setOpen] = useState(false);
  const net = useNetStatus();
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="到服务器的往返延迟，点开看详情"
        className={`inline-flex items-center gap-1 rounded-md border-2 border-nb-ink bg-slate-800 px-2 py-0.5 text-xs font-mono hover:bg-slate-700 ${
          rttMs < 120 ? "text-emerald-300" : rttMs < 280 ? "text-amber-300" : "text-rose-300"
        }`}
      >
        <Wifi className="h-3.5 w-3.5" />
        {formatRtt(rttMs)}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="fx-fade-up fixed inset-x-3 top-14 z-50 rounded-2xl border border-slate-700 bg-slate-900 p-4 text-left text-sm text-slate-200 shadow-2xl sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-1.5 sm:w-80">
            <NetDetails net={net} />
          </div>
        </>
      )}
    </span>
  );
}

function NetDetails({ net }: { net: NetStatus }) {
  const s = net.stats;
  const verdict = judge(net);
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-white">网络状况</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-slate-400">最近一分钟</dt>
        <dd className="font-mono">
          {s ? `最低 ${s.min} · 中位 ${s.median} · 最高 ${s.max} ms` : "测量中…"}
          {s && <span className="text-slate-500">（{s.count} 次）</span>}
        </dd>
        <dt className="text-slate-400">明显卡住</dt>
        <dd>{s ? `${s.slow} 次` : "—"}<span className="text-slate-500">（3.5 秒以上没回应）</span></dd>
        <dt className="text-slate-400">服务器卡顿</dt>
        <dd className="font-mono">
          {net.serverLagMs === null ? "—" : `${net.serverLagMs} ms`}
          <span className="font-sans text-slate-500">（最近十几秒最长一次）</span>
        </dd>
        <dt className="text-slate-400">连接方式</dt>
        <dd>
          {net.transport === "websocket"
            ? "WebSocket 长连接"
            : net.transport === "polling"
              ? "轮询（备用方式，较慢）"
              : "—"}
        </dd>
      </dl>
      <p
        className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
          verdict.tone === "ok"
            ? "bg-emerald-500/10 text-emerald-200"
            : verdict.tone === "warn"
              ? "bg-amber-500/10 text-amber-200"
              : "bg-slate-800 text-slate-300"
        }`}
      >
        {verdict.text}
      </p>
      <p className="text-[11px] leading-relaxed text-slate-500">
        最低值大致是线路本身的距离；最高和最低差得越多，线路越不稳。网页之间不能直接比：浏览器在后台时会少测。
      </p>
    </div>
  );
}

export function judge(net: NetStatus): { tone: "ok" | "warn" | "wait"; text: string } {
  const s = net.stats;
  const lag = net.serverLagMs ?? 0;
  if (net.transport === "polling") {
    return {
      tone: "warn",
      text: "这个网络拦住了 WebSocket，正在用备用的轮询方式，延迟会更高、更跳。可以换个网络试试（比如 Wi-Fi 和流量互换）。",
    };
  }
  if (lag >= 100) {
    return { tone: "warn", text: `服务器最近卡了 ${lag} ms，这段时间的延迟升高有服务器的原因。` };
  }
  if (!s || s.count < 3) return { tone: "wait", text: "正在测量，过半分钟再看。" };
  const spread = s.max - s.min;
  if (s.slow > 0 || spread > Math.max(250, s.min * 0.6)) {
    return {
      tone: "warn",
      text: `服务器处理正常（最长只卡 ${lag} ms），延迟的波动来自网络线路：你的运营商、Wi-Fi 信号或跨洋线路。`,
    };
  }
  return { tone: "ok", text: `连接稳定，服务器处理正常（最长只卡 ${lag} ms）。` };
}
