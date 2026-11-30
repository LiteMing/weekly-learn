const status = document.querySelector(".status");
const title = document.querySelector("#status-label");
const detail = document.querySelector("#status-detail");
const latency = document.querySelector("#latency");
const download = document.querySelector("#download");
const rate = document.querySelector("#download-rate");
const retry = document.querySelector("#retry");
const copy = document.querySelector("#copy");
const report = document.querySelector("#report");
const copyStatus = document.querySelector("#copy-status");
let running = false;
const navigation = performance.getEntriesByType("navigation")[0];
const pageResponse = navigation ? Math.round(navigation.responseStart) : null;

async function timed(path, milliseconds, consume) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), milliseconds);
  const start = performance.now();
  try {
    const response = await fetch(`${path}?t=${Date.now()}-${Math.random()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await consume(response);
    return { duration: Math.round(performance.now() - start), body };
  } finally {
    clearTimeout(timeout);
  }
}

async function run() {
  if (running) return;
  running = true;
  retry.disabled = true;
  copy.disabled = true;
  retry.textContent = "正在检测…";
  copyStatus.textContent = "";
  report.value = "";
  status.className = "status";
  title.textContent = "正在连接…";
  latency.textContent = download.textContent = "—";
  rate.textContent = "等待检测";
  const samples = [];
  let transfer;
  let outcome;
  try {
    for (let i = 0; i < 3; i++) {
      detail.textContent = `正在检测服务器响应（${i + 1}/3）…`;
      const sample = await timed("probe.json", 8000, (response) =>
        response.json(),
      );
      if (sample.body.ok !== true) throw new Error("响应内容不符");
      samples.push(sample.duration);
    }
    const median = [...samples].sort((a, b) => a - b)[1];
    latency.textContent = `${median} ms`;
    detail.textContent = "服务器已连接，正在下载 256 KB 测试文件…";
    transfer = await timed("sample.bin", 15000, (response) =>
      response.arrayBuffer(),
    );
    if (transfer.body.byteLength !== 262144) throw new Error("下载内容不完整");
    download.textContent = `${(transfer.duration / 1000).toFixed(2)} 秒`;
    const mbps = ((262144 * 8) / Math.max(transfer.duration, 1) / 1000).toFixed(
      2,
    );
    rate.textContent = `本次约 ${mbps} Mbps`;
    const firstConnectionSlow = pageResponse !== null && pageResponse > 2500;
    const good =
      median <= 500 && transfer.duration <= 2000 && !firstConnectionSlow;
    status.className = good ? "status good" : "status slow";
    outcome = good
      ? "本次访问顺畅"
      : firstConnectionSlow
        ? "可以访问，首次连接偏慢"
        : "可以访问，响应偏慢";
    title.textContent = outcome;
    detail.textContent = good
      ? "连接和下载均已完成。可以换成移动数据，再对比一次。"
      : "连接和下载均已完成。建议换一种网络再测，并比较多次结果。";
  } catch (error) {
    outcome = error.name === "AbortError" ? "检测超时" : "检测未完成";
    status.className = samples.length === 3 ? "status slow" : "status failed";
    title.textContent = outcome;
    detail.textContent =
      samples.length === 3
        ? "服务器可以连接，但测试下载没有完成。请重试或换一种网络。"
        : "页面已经打开，但后续请求没有完成。请重试或换一种网络。";
    rate.textContent = "未完成";
  } finally {
    report.value = [
      "每周自检 · 日本节点访问测试",
      `时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
      `入口：${location.origin}`,
      `结论：${outcome}`,
      `本次页面响应（含建连）：${pageResponse === null ? "未测得" : pageResponse + " ms"}`,
      `响应样本：${samples.length ? samples.join(" / ") + " ms" : "无"}`,
      `响应中位数：${latency.textContent}`,
      `256 KB 下载：${download.textContent}；${rate.textContent}`,
      "网络类型：请补充运营商、Wi-Fi 或移动数据",
    ].join("\n");
    running = false;
    retry.disabled = false;
    copy.disabled = false;
    retry.textContent = "重新检测";
  }
}

retry.addEventListener("click", run);
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(report.value);
    copyStatus.textContent = "已复制，请附上你使用的网络类型。";
  } catch {
    document.querySelector("#report-details").open = true;
    report.focus();
    report.select();
    copyStatus.textContent = "请长按或手动复制下方结果。";
  }
});
run();
