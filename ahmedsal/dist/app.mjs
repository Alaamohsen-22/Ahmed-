import { markets, defaults, globalFrames, minuteMs, sample, toCsv, readCsv, analyze, indicatorScore, inferInterval, aggregateMinuteCandles, simulate, clock, currency } from "./engine.mjs";

const $ = id => document.getElementById(id);
const settingsForm = $("settings");
const marketButtons = Array.from(document.querySelectorAll("[data-market]"));
const rangeButtons = Array.from(document.querySelectorAll("[data-range]"));
const frameButtons = Array.from(document.querySelectorAll("[data-frame]"));
const settingsKey = key => "ahmedsal:settings:" + key;
const datasetKey = key => "ahmedsal:dataset:" + key;
const initialSettings = key => ({ ...defaults, atr: markets[key].atr, position: markets[key].position });
const read = key => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};
function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
const datasets = Object.fromEntries(Object.keys(markets).map(key => {
  const stored = read(datasetKey(key));
  if (stored?.csv && typeof stored.name === "string") {
    try { return [key, { name: stored.name, candles: readCsv(stored.csv) }]; } catch { /* Use sample. */ }
  }
  return [key, { name: "", candles: sample(key) }];
}));
function readSettings(key) {
  const baseline = initialSettings(key);
  const stored = read(settingsKey(key)) ?? {};
  for (const [name, fallback] of Object.entries(baseline)) {
    const field = settingsForm.elements.namedItem(name);
    field.value = Number.isFinite(stored[name]) ? String(stored[name]) : "";
    baseline[name] = field.validity.valid ? field.valueAsNumber : fallback;
  }
  return baseline;
}
const settings = Object.fromEntries(Object.keys(markets).map(key => [key, readSettings(key)]));
const savedMarket = read("ahmedsal:market");
let market = Object.hasOwn(markets, savedMarket) ? savedMarket : "global";
const savedFrame = read("ahmedsal:global-frame");
let globalFrame = globalFrames.includes(savedFrame) ? savedFrame : 1;
let range = 60;
let page = 0;
const pageSize = 12;
let current;
let chartView;
const canvas = $("chart");
const context = canvas.getContext("2d");
const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" });
const priceFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8, minimumFractionDigits: 4, useGrouping: false });
const ratioFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const display = (id, value) => { $(id).textContent = value; };
const moneyTone = value => value > 0 ? "positive" : value < 0 ? "negative" : "";
const rate = (wins, losses) => wins + losses ? ratioFmt.format(100 * wins / (wins + losses)) + "%" : "—";
const frameName = minutes => ({1: "دقيقة واحدة", 2: "دقيقتان", 3: "٣ دقائق", 5: "٥ دقائق"})[minutes] ?? ratioFmt.format(minutes) + " دقيقة";

function feedback(id, message = "", error = false) {
  const messageNode = $(id);
  messageNode.textContent = message;
  messageNode.classList.toggle("error", error);
  messageNode.hidden = !message;
}
function syncForm() {
  for (const [name, value] of Object.entries(settings[market])) settingsForm.elements.namedItem(name).value = value;
}
function render() {
  const source = datasets[market];
  const global = market === "global";
  const sourceInterval = inferInterval(source.candles);
  const nativeFrame = sourceInterval / minuteMs;
  const canAggregate = global && nativeFrame === 1;
  const frame = canAggregate ? globalFrame : nativeFrame;
  const interval = frame * minuteMs;
  const aggregated = canAggregate && frame !== 1;
  const candles = aggregated ? aggregateMinuteCandles(source.candles, frame) : source.candles;
  const { name } = source;
  const rules = settings[market];
  const { signals, detail } = analyze(candles, rules);
  const indicator = indicatorScore(candles, signals);
  const simulation = simulate(candles, signals, rules, interval);
  current = { candles, signals, detail, simulation };
  page = 0;

  marketButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.market === market)));
  display("symbol", name ? name.replace(/\.(csv|tsv)$/i, "") : markets[market].symbol);
  display("source-tag", name ? "ملف مستورد" : "بيانات تجريبية");
  $("source-tag").classList.toggle("imported", Boolean(name));
  $("restore-sample").hidden = !name;
  $("frame-bar").hidden = !global;
  if (global) {
    frameButtons.forEach(button => {
      const candidate = Number(button.dataset.frame);
      button.setAttribute("aria-pressed", String(candidate === frame));
      button.disabled = !canAggregate && candidate !== nativeFrame;
    });
    const note = !canAggregate ? "لاختيار كل الفريمات، استورد شموع دقيقة واحدة." : aggregated ? "جُمّعت شموع دقيقة واحدة إلى شموع مكتملة." : "";
    feedback("frame-note", note);
  }
  const duration = interval < minuteMs ? ratioFmt.format(interval / 1000) + " ثانية" : frameName(frame);
  display("dataset-info", candles.length + " شمعة مغلقة · " + duration + " · توقيت الرياض");
  const lastCandle = candles.at(-1);
  display("price", lastCandle ? priceFmt.format(lastCandle.close) : "—");
  display("preset-info", market === "global" ? "الإعدادات الأصلية لسكربت Ahmed SAL" : "إعدادات مستقلة مع قيم تجريبية قابلة للتعديل");
  display("signal-count", signals.length);
  display("indicator-rate", rate(indicator.wins, indicator.losses));
  display("indicator-detail", indicator.wins + " نجاح · " + indicator.losses + " إخفاق");
  display("simulation-rate", rate(simulation.wins, simulation.losses));
  display("simulation-detail", simulation.wins + " فوز · " + simulation.losses + " خسارة · " + simulation.ties + " تعادل");
  display("net", currency.format(simulation.net));
  $("net").className = moneyTone(simulation.net);

  const last = detail.at(-1);
  const directionLabel = last?.signal === "CALL" ? "صعود · CALL" : last?.signal === "PUT" ? "هبوط · PUT" : "انتظار";
  display("last-direction", directionLabel);
  $("last-direction").className = last?.signal === "CALL" ? "positive" : last?.signal === "PUT" ? "negative" : "";
  display("latest-time", lastCandle ? dateTime.format(lastCandle.time + interval) : "—");
  const failures = [];
  if (!last?.momentumOk) failures.push("الزخم");
  if (!last?.rangeOk) failures.push("نطاق ATR");
  if (!last?.positionOk) failures.push("موقع الإغلاق");
  const reason = !last ? "استورد شموعًا مكتملة لهذا الفريم."
    : last.signal
    ? "تحقق الزخم وموقع الإغلاق. نطاق الشمعة " + ratioFmt.format(last.rangeRatio) + " × ATR."
    : !last.ready ? "عدد الشموع غير كافٍ لحساب ATR والزخم."
    : last.remaining ? "الشمعة ضمن فترة انتظار ما بعد الإشارة السابقة."
    : !last.direction ? "سعر الإغلاق يساوي سعر الافتتاح."
    : "الشروط غير المتحققة: " + failures.join("، ") + ".";
  display("last-reason", reason);
  canvas.hidden = !lastCandle;
  $("chart-empty").hidden = Boolean(lastCandle);
  $("chart-tip").hidden = true;
  drawChart();
  renderLog();
}

const statuses = {
  win: "فوز", loss: "خسارة", tie: "تعادل", pending: "بانتظار شموع", busy: "صفقة مفتوحة", gap: "انقطاع البيانات", limit: "حدود الجلسة",
};
function renderLog() {
  const rows = current.simulation.log;
  const first = Math.max(0, rows.length - (page + 1) * pageSize);
  const last = rows.length - page * pageSize;
  const visible = rows.slice(first, last).reverse();
  const fragment = document.createDocumentFragment();
  visible.forEach(({ signal, direction, status, entry, exit, pnl }) => {
    const row = document.createElement("tr");
    const values = [
      dateTime.format(signal.time + current.simulation.interval), direction, entry === undefined ? "—" : priceFmt.format(entry),
      exit === undefined ? "—" : priceFmt.format(exit), statuses[status], pnl === undefined ? "—" : currency.format(pnl),
    ];
    values.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (index !== 4) td.dir = "ltr";
      if (index === 1) td.className = direction === "CALL" ? "positive" : "negative";
      if (index === 5) td.className = moneyTone(pnl);
      row.append(td);
    });
    fragment.append(row);
  });
  if (!visible.length) {
    const row = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.textContent = "لا توجد إشارات مع البيانات والإعدادات الحالية.";
    row.append(td);
    fragment.append(row);
  }
  $("log").replaceChildren(fragment);
  $("export").disabled = !rows.length;
  $("pagination").hidden = rows.length <= pageSize;
  $("newer").disabled = page === 0;
  $("older").disabled = first === 0;
  display("page-label", first + 1 + "–" + last + " / " + rows.length);
}

function drawChart() {
  if (!current?.candles.length || !context) {
    chartView = null;
    return;
  }
  const { width, height } = canvas.getBoundingClientRect();
  if (width < 120 || height < 120) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.font = "11px system-ui, sans-serif";
  const { candles, detail } = current;
  const start = range ? Math.max(0, candles.length - range) : 0;
  const shown = candles.slice(start);
  let min = Infinity, max = -Infinity;
  shown.forEach(({ low, high }) => { min = Math.min(min, low); max = Math.max(max, high); });
  const padding = Math.max((max - min) * 0.12, max * 0.000001);
  min -= padding;
  max += padding;
  const left = 8;
  const right = width - 74;
  const top = 16;
  const bottom = height - 23;
  const maxMarks = Math.max(2, Math.floor((right - left) / 4));
  const bucket = Math.ceil(shown.length / maxMarks);
  const groups = [];
  for (let i = 0; i < shown.length; i += bucket) {
    const slice = shown.slice(i, i + bucket);
    let high = -Infinity, low = Infinity, call = false, put = false;
    slice.forEach((candle, offset) => {
      high = Math.max(high, candle.high);
      low = Math.min(low, candle.low);
      const signal = detail[start + i + offset].signal;
      call ||= signal === "CALL";
      put ||= signal === "PUT";
    });
    groups.push({ time: slice[0].time, open: slice[0].open, close: slice.at(-1).close, high, low, call, put });
  }
  const spacing = (right - left) / groups.length;
  const x = index => left + spacing * (index + .5);
  const y = value => bottom - (value - min) * (bottom - top) / (max - min);
  chartView = { left, right, spacing, groups, bucket };
  const line = (x1, y1, x2, y2, color) => {
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  };
  for (let i = 0; i <= 4; i++) {
    const value = min + (max - min) * i / 4;
    const at = y(value);
    line(left, at, right, at, "#233244");
    context.fillStyle = "#9aadc2";
    context.fillText(priceFmt.format(value), right + 6, at + 4, 66);
  }
  const ticks = Math.min(width < 430 ? 3 : 6, groups.length);
  context.textAlign = "center";
  for (let i = 0; i < ticks; i++) {
    const index = Math.round(i * (groups.length - 1) / Math.max(1, ticks - 1));
    const at = Math.max(22, Math.min(right - 19, x(index)));
    context.fillStyle = "#9aadc2";
    context.fillText(clock.format(groups[index].time), at, height - 4);
  }
  const up = "#53d6b3", down = "#ee7795";
  groups.forEach(({ open, close, high, low, call, put }, index) => {
    const at = x(index);
    const color = close > open ? up : down;
    line(at, y(high), at, y(low), color);
    const body = Math.min(11, spacing * .61);
    context.fillStyle = color;
    context.fillRect(at - body / 2, y(Math.max(open, close)), body, Math.max(1, Math.abs(y(open) - y(close))));
    for (const direction of ["call", "put"]) {
      if (direction === "call" ? !call : !put) continue;
      const bullish = direction === "call";
      const atY = y(bullish ? low : high) + (bullish ? 8 : -8);
      const half = Math.min(5, spacing * .62);
      context.fillStyle = bullish ? up : down;
      context.beginPath();
      context.moveTo(at, atY + (bullish ? -4 : 4));
      context.lineTo(at - half, atY + (bullish ? 3 : -3));
      context.lineTo(at + half, atY + (bullish ? 3 : -3));
      context.closePath();
      context.fill();
    }
  });
  canvas.setAttribute("aria-label", "رسم " + shown.length + " شمعة مع علامات الصعود والهبوط. تظهر الإشارات أيضًا في سجل النتائج.");
}

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.download = name;
  anchor.href = url;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
marketButtons.forEach(button => button.addEventListener("click", () => {
  if (market === button.dataset.market) return;
  market = button.dataset.market;
  write("ahmedsal:market", market);
  feedback("data-feedback");
  feedback("settings-feedback");
  syncForm();
  render();
}));
rangeButtons.forEach(button => button.addEventListener("click", () => {
  range = Number(button.dataset.range);
  rangeButtons.forEach(candidate => candidate.setAttribute("aria-pressed", String(candidate === button)));
  $("chart-tip").hidden = true;
  drawChart();
}));
frameButtons.forEach(button => button.addEventListener("click", () => {
  if (market !== "global" || button.disabled) return;
  globalFrame = Number(button.dataset.frame);
  write("ahmedsal:global-frame", globalFrame);
  render();
}));
settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  settings[market] = Object.fromEntries(Array.from(settingsForm.elements)
    .filter(input => input.type === "number").map(input => [input.name, input.valueAsNumber]));
  const persisted = write(settingsKey(market), settings[market]);
  render();
  feedback("settings-feedback", persisted ? "تم تحديث الإشارات وحفظ إعدادات هذا السوق." : "تحدّثت الإشارات في الجلسة الحالية.");
});
settingsForm.addEventListener("invalid", event => {
  if (event.target.closest("details")) event.target.closest("details").open = true;
}, true);
$("reset").addEventListener("click", () => {
  settings[market] = initialSettings(market);
  write(settingsKey(market), null);
  syncForm();
  render();
  feedback("settings-feedback", "تمت استعادة القيم الأصلية لهذا السوق.");
});
const importVersions = { global: 0, otc: 0 };
$("csv").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const destination = market;
  const version = ++importVersions[destination];
  try {
    if (file.size > 4000000) throw new Error("الحد الأقصى للملف هو 4 ميغابايت.");
    const csv = await file.text();
    const candles = readCsv(csv);
    if (destination === "global" && !globalFrames.includes(inferInterval(candles) / minuteMs)) {
      throw new Error("فريم الملف للسوق العالمي لازم يكون ١ أو ٢ أو ٣ أو ٥ دقائق.");
    }
    if (version !== importVersions[destination]) return;
    datasets[destination] = { name: file.name, candles };
    const saved = write(datasetKey(destination), { name: file.name, csv });
    if (market === destination) {
      render();
      feedback("data-feedback", saved ? "تم استيراد " + candles.length + " شمعة لهذا السوق." : "تم الاستيراد للجلسة الحالية. مساحة تخزين المتصفح غير كافية.");
    }
  } catch (error) {
    if (market === destination && version === importVersions[destination]) feedback("data-feedback", error.message, true);
  }
});
$("download-sample").addEventListener("click", () => download("ahmedsal-" + market + "-sample.csv", toCsv(sample(market))));
$("restore-sample").addEventListener("click", () => {
  importVersions[market]++;
  datasets[market] = { name: "", candles: sample(market) };
  write(datasetKey(market), null);
  render();
  feedback("data-feedback", "تمت استعادة الشموع التجريبية.");
});
$("export").addEventListener("click", () => {
  const lines = current.simulation.log.map(row => [
    new Date(row.signal.time + current.simulation.interval).toISOString(), row.direction, row.entry ?? "", row.exit ?? "", row.status, row.pnl ?? "",
  ].join(","));
  download("ahmedsal-" + market + "-results.csv", "signal_at,direction,entry,expiry_price,status,net_usd\n" + lines.join("\n"));
});
$("newer").addEventListener("click", () => { page--; renderLog(); });
$("older").addEventListener("click", () => { page++; renderLog(); });
canvas.addEventListener("pointermove", event => {
  if (!chartView) return;
  const bounds = canvas.getBoundingClientRect();
  const position = event.clientX - bounds.left;
  const { left, right, spacing, groups, bucket } = chartView;
  const tip = $("chart-tip");
  tip.hidden = position < left || position >= right;
  if (tip.hidden) return;
  const candle = groups[Math.floor((position - left) / spacing)];
  if (!candle) return;
  tip.textContent = clock.format(candle.time) + " · " + (bucket > 1 ? "Group " : "") + "O " + priceFmt.format(candle.open) + "  H " + priceFmt.format(candle.high)
    + "  L " + priceFmt.format(candle.low) + "  C " + priceFmt.format(candle.close);
});
canvas.addEventListener("pointerleave", () => { $("chart-tip").hidden = true; });
new ResizeObserver(drawChart).observe(canvas);
syncForm();
render();
