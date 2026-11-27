export const markets = {
  global: { label: "السوق العالمي", symbol: "EUR/USD", atr: 1, position: 70 },
  otc: { label: "سوق OTC", symbol: "EUR/USD OTC", atr: 1.2, position: 80 },
};

export const defaults = {
  atrLength: 10, momentum: 5, cooldown: 5, expiry: 1,
  stake: 5, payout: 80, lossLimit: 20, profitTarget: 25,
};

export const globalFrames = [1, 2, 3, 5];
export const minuteMs = 60000;

export const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" });

export function sample(market) {
  const closeData = market === "global"
    ? [48,46,50,44,40,45,50,55,52,58,54,63,67,61,55,46,43,47,50,54,60,64,74,72,70,75,72,70,74,88,84,90,85,80,74,70,67,62,52,58,56,62,68,72,77,80,76,82,94,91,96,92,98,104,101,107,103,109,102,116,
      118,115,121,119,123,120,116,113,112,110,105,101,98,91,84,87,89,86,92,88,81,78,81,76,71,69,74,78,79,80,85,90,95,101,113,118,119,124,127,132,135,133,130,127,126,123,120,124,127,130,136,141,139,144,146,150,148,154,157,160]
    : [66,62,57,51,54,60,73,78,76,69,61,50,53,49,57,66,69,72,59,57,54,51,58,73,70,65,67,65,62,42,45,52,64,67,55,66,76,88,83,89,94,82,80,78,73,68,62,56,41,43,46,43,45,53,64,71,69,71,85,80];
  const start = Date.UTC(2026, 10, 24, 7, 0);
  const price = n => (10800 + n) / 10000;
  return closeData.map((close, i) => {
    const open = closeData[i - 1] ?? close - 4;
    const up = close >= open;
    const nearOpen = (i % 3) + 1;
    return {
      time: start + i * 60000, open: price(open), close: price(close),
      high: price(Math.max(open, close) + (up ? 1 : nearOpen)),
      low: price(Math.min(open, close) - (up ? nearOpen : 1)),
    };
  });
}

function fields(line, separator) {
  const matches = line.match(/"(?:[^"]|"")*"|[^,;\t]+|[,;\t]/g) ?? [];
  const values = [""];
  for (const part of matches) {
    if (part === separator) values.push("");
    else values[values.length - 1] += part;
  }
  return values.map(value => value.trim().replace(/^"|"$/g, "").replace(/""/g, '"'));
}

function timestamp(value) {
  if (/^\d+(\.\d+)?$/.test(value)) {
    const n = Number(value);
    return n < 1e11 ? n * 1000 : n;
  }
  // A date-time without an offset is treated as UTC.
  const iso = value.replace(" ", "T");
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(iso) ? iso + "Z" : iso);
}

export function readCsv(input) {
  const lines = input.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const header = lines.shift();
  const separator = header.includes("\t") ? "\t" : header.includes(";") ? ";" : ",";
  const columns = fields(header, separator).map(s => s.toLowerCase());
  const wanted = ["time", "open", "high", "low", "close"];
  const positions = wanted.map(name => name === "time"
    ? columns.findIndex(col => ["time", "timestamp", "datetime", "date"].includes(col))
    : columns.indexOf(name));
  if (positions.includes(-1)) throw new Error("أعمدة CSV المطلوبة هي time, open, high, low, close.");
  const candles = [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const row = fields(line, separator);
    const [timeText, ...prices] = positions.map(position => row[position] ?? "");
    const time = timestamp(timeText);
    const [open, high, low, close] = prices.map(Number);
    if (!Number.isFinite(time) || Math.abs(time) > 8.64e15 || prices.some(value => !value || !Number.isFinite(Number(value)) || Number(value) <= 0)
      || high < Math.max(open, close) || low > Math.min(open, close)) {
      throw new Error("بيانات الشمعة غير صالحة في السطر " + (index + 2) + ".");
    }
    candles.push({ time, open, high, low, close });
  });
  if (candles.length < 2 || candles.length > 10000) throw new Error("استورد بين شمعتين و10,000 شمعة.");
  candles.sort((a, b) => a.time - b.time);
  if (candles.some((candle, i) => i > 0 && candles[i - 1].time === candle.time)) throw new Error("ملف CSV يحتوي على أوقات شموع مكررة.");
  return candles;
}

export function toCsv(candles) {
  return "time,open,high,low,close\n" + candles.map(c => [new Date(c.time).toISOString(), c.open, c.high, c.low, c.close].join(",")).join("\n");
}

export function analyze(candles, rules) {
  const { atrLength, momentum, cooldown, atr: multiple, position } = rules;
  const signals = [];
  let atr = 0;
  let nextEligible = 0;
  const detail = candles.map((candle, i) => {
    const { open, high, low, close } = candle;
    const range = high - low;
    const previous = candles[i - 1]?.close ?? close;
    const tr = Math.max(range, Math.abs(high - previous), Math.abs(low - previous));
    atr = i < atrLength ? atr + tr / atrLength : (atr * (atrLength - 1) + tr) / atrLength;
    const remaining = Math.max(0, nextEligible - i);
    const direction = close > open ? "CALL" : close < open ? "PUT" : null;
    const base = candles[i - momentum]?.close;
    const z = direction === "CALL" ? close - low : high - close;
    const closePosition = range ? z / range * 100 : 0;
    const ready = i >= atrLength - 1 && base !== undefined;
    const momentumOk = direction === "CALL" ? close > base : close < base;
    const rangeOk = range > atr * multiple;
    const positionOk = closePosition + 1e-8 >= position;
    const signal = ready && !remaining && direction && momentumOk && rangeOk && positionOk ? direction : null;
    if (signal) {
      signals.push({ index: i, direction: signal });
      nextEligible = i + cooldown + 1;
    }
    return { signal, direction, ready, remaining, momentumOk, rangeOk, positionOk, closePosition, rangeRatio: atr ? range / atr : 0 };
  });
  return { signals, detail };
}

export function indicatorScore(candles, signals) {
  let wins = 0, losses = 0;
  const match = ({ open, close }, direction) => direction === "CALL" ? close > open : close < open;
  for (const { index, direction } of signals) {
    const first = candles[index + 1], second = candles[index + 2];
    if (!first) continue;
    if (match(first, direction) || second && match(second, direction)) wins++;
    else if (second) losses++;
  }
  return { wins, losses };
}

export function inferInterval(candles) {
  const counts = new Map();
  for (let i = 1; i < candles.length; i++) {
    const difference = candles[i].time - candles[i - 1].time;
    counts.set(difference, (counts.get(difference) ?? 0) + 1);
  }
  let interval = 0, frequency = 0;
  for (const [candidate, count] of counts) {
    if (count > frequency || count === frequency && candidate < interval) {
      interval = candidate;
      frequency = count;
    }
  }
  return interval;
}

export function aggregateMinuteCandles(candles, frame) {
  if (frame === 1) return candles;
  if (!globalFrames.includes(frame)) throw new RangeError("Unsupported global timeframe");
  const width = frame * minuteMs;
  const result = [];
  for (let start = 0; start < candles.length;) {
    const open = candles[start];
    const time = Math.floor(open.time / width) * width;
    let high = open.high;
    let low = open.low;
    let end = start + 1;
    let complete = open.time === time;
    while (end < candles.length && candles[end].time < time + width) {
      const candle = candles[end];
      complete = complete && candle.time === time + (end - start) * minuteMs;
      high = Math.max(high, candle.high);
      low = Math.min(low, candle.low);
      end++;
    }
    if (complete && end - start === frame) result.push({ time, open: open.open, high, low, close: candles[end - 1].close });
    start = end;
  }
  return result;
}

export function simulate(candles, signals, options, interval = inferInterval(candles)) {
  const cumulative = new Map();
  const cents = value => Math.round(value * 100);
  let occupiedThrough = -1;
  let wins = 0, losses = 0, ties = 0, net = 0;
  const stake = cents(options.stake);
  const log = signals.map(({ index, direction }) => {
    const signal = candles[index];
    const fill = candles[index + 1];
    const expiryIndex = index + options.expiry;
    const expiry = candles[expiryIndex];
    const row = { signal, direction };
    if (index < occupiedThrough) return { ...row, status: "busy" };
    if (!fill || !expiry) return { ...row, status: "pending" };
    if (expiry.time - signal.time !== interval * options.expiry
      || candles.slice(index + 1, expiryIndex + 1).some((c, offset) => c.time - candles[index + offset].time !== interval)) {
      return { ...row, status: "gap" };
    }
    const date = day.format(fill.time);
    const daily = cumulative.get(date) ?? 0;
    if (daily >= cents(options.profitTarget) || daily - stake < -cents(options.lossLimit)) return { ...row, status: "limit" };
    const movement = expiry.close - fill.open;
    const tied = movement === 0;
    const won = !tied && (direction === "CALL" ? movement > 0 : movement < 0);
    const pnl = tied ? 0 : won ? Math.round(stake * options.payout / 100) : -stake;
    if (tied) ties++;
    else if (won) wins++;
    else losses++;
    const settledDate = day.format(expiry.time + interval);
    cumulative.set(settledDate, (cumulative.get(settledDate) ?? 0) + pnl);
    occupiedThrough = expiryIndex;
    net += pnl;
    return { ...row, status: tied ? "tie" : won ? "win" : "loss", entry: fill.open, exit: expiry.close, pnl: pnl / 100 };
  });
  return { wins, losses, ties, net: net / 100, interval, log };
}
