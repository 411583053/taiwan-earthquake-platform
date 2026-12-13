(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const status = $("#data-status");
  const count = $("#record-count");
  const message = $("#filter-message");
  const tbody = $("#earthquake-rows");
  const pageSizeSelect = $("#page-size");
  const pageStatus = $("#page-status");
  const numberFormat = new Intl.NumberFormat("zh-TW");
  const dataBase = new URL("../data/processed/", window.location.href);
  let summary;
  let records = [];
  let filtered = [];
  let visibleRows = [];
  let currentPage = 1;
  let pageSize = 25;
  let searchTerm = "";

  const showNumber = (value, digits = 2) => Number.isFinite(value)
    ? new Intl.NumberFormat("zh-TW", { maximumFractionDigits: digits }).format(value)
    : "—";

  async function loadJson(path) {
    const url = new URL(path, dataBase);
    let response;
    try {
      response = await fetch(url);
    } catch (error) {
      throw new Error(`${url.pathname} 無法連線：${error.message}`);
    }
    if (!response.ok) throw new Error(`${url.pathname} 回應 HTTP ${response.status}`);
    try {
      return await response.json();
    } catch (error) {
      throw new Error(`${url.pathname} 不是有效 JSON：${error.message}`);
    }
  }

  function setFailure(error) {
    const detail = error instanceof Error ? error.message : String(error);
    status.textContent = `資料載入失敗：${detail}`;
    count.textContent = "—";
    message.textContent = "網站資料未完整載入；請確認 GitHub Pages 部署包含 summary.json、web_catalog/manifest.json 及全部資料分檔。";
    $("#stat-count").textContent = "—";
    $("#stat-mean-mag").textContent = "—";
    $("#stat-mean-depth").textContent = "—";
    $("#stat-max-mag").textContent = "—";
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">地震資料無法載入，請查看上方錯誤訊息。</td></tr>';
    $("#chart-annual").textContent = "資料載入失敗";
    $("#chart-magnitude").textContent = "資料載入失敗";
    $("#chart-depth").textContent = "資料載入失敗";
    pageStatus.textContent = "資料載入失敗";
    console.error("Earthquake catalog load failed:", error);
  }

  function validateRows(shard, filename) {
    if (!Array.isArray(shard)) throw new Error(`${filename} 格式錯誤（預期為紀錄陣列）`);
    return shard.map((row, index) => {
      if (!Array.isArray(row) || row.length !== 5) throw new Error(`${filename} 第 ${index + 1} 筆欄位數錯誤`);
      const [time, magnitude, depth, longitude, latitude] = row;
      if (typeof time !== "string" || !Number.isFinite(Date.parse(time))) throw new Error(`${filename} 第 ${index + 1} 筆發震時間無效`);
      if (![magnitude, depth, longitude, latitude].every(Number.isFinite)) throw new Error(`${filename} 第 ${index + 1} 筆數值欄位無效`);
      return { time, year: Number(time.slice(0, 4)), magnitude, depth, longitude, latitude };
    });
  }

  function inputNumber(selector) {
    const raw = $(selector).value.trim();
    return raw === "" ? null : Number(raw);
  }

  function readFilters() {
    const filters = {
      yearMin: inputNumber("#year-min"), yearMax: inputNumber("#year-max"),
      magMin: inputNumber("#mag-min"), magMax: inputNumber("#mag-max"),
      depthMin: inputNumber("#depth-min"), depthMax: inputNumber("#depth-max")
    };
    for (const [name, value] of Object.entries(filters)) {
      if (value !== null && !Number.isFinite(value)) throw new Error(`${name} 不是有效數值`);
    }
    for (const [low, high, label] of [["yearMin", "yearMax", "年份"], ["magMin", "magMax", "規模"], ["depthMin", "depthMax", "深度"]]) {
      if (filters[low] !== null && filters[high] !== null && filters[low] > filters[high]) throw new Error(`${label}最小值不可大於最大值。`);
    }
    for (const key of ["yearMin", "yearMax"]) {
      const value = filters[key];
      if (value !== null && (!Number.isInteger(value) || value < summary.period.start || value > summary.period.end)) throw new Error(`年份必須介於 ${summary.period.start} 至 ${summary.period.end}。`);
    }
    return filters;
  }

  function matches(record, f) {
    return (f.yearMin === null || record.year >= f.yearMin) &&
      (f.yearMax === null || record.year <= f.yearMax) &&
      (f.magMin === null || record.magnitude >= f.magMin) &&
      (f.magMax === null || record.magnitude <= f.magMax) &&
      (f.depthMin === null || record.depth >= f.depthMin) &&
      (f.depthMax === null || record.depth <= f.depthMax);
  }

  function updateStats() {
    const sumMag = filtered.reduce((sum, row) => sum + row.magnitude, 0);
    const sumDepth = filtered.reduce((sum, row) => sum + row.depth, 0);
    const maxMag = filtered.reduce((max, row) => Math.max(max, row.magnitude), -Infinity);
    $("#stat-count").textContent = numberFormat.format(filtered.length);
    $("#stat-mean-mag").textContent = filtered.length ? showNumber(sumMag / filtered.length) : "—";
    $("#stat-mean-depth").textContent = filtered.length ? showNumber(sumDepth / filtered.length) : "—";
    $("#stat-max-mag").textContent = filtered.length ? showNumber(maxMag, 1) : "—";
  }

  function svgElement(name, attrs = {}, text = "") {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== "") node.textContent = text;
    return node;
  }

  function drawBars(target, items, options) {
    const host = $(target);
    host.replaceChildren();
    if (!items.length || !items.some((item) => item.value > 0)) {
      host.textContent = "目前條件沒有符合資料。";
      host.classList.add("chart-empty");
      return;
    }
    host.classList.remove("chart-empty");
    const width = 920, height = 390, left = options.left ?? 82, right = 22, top = 20, bottom = options.rotate ? 114 : 76;
    const plotW = width - left - right, plotH = height - top - bottom;
    const maxValue = Math.max(...items.map((item) => item.value));
    const tickStep = Math.max(1, Math.ceil(maxValue / 4));
    const scaleMax = Math.ceil(maxValue / tickStep) * tickStep || 1;
    const svg = svgElement("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": options.aria });
    const y = (value) => top + plotH - (value / scaleMax) * plotH;
    for (let tick = 0; tick <= scaleMax; tick += tickStep) {
      const yy = y(tick);
      svg.append(svgElement("line", { x1: left, y1: yy, x2: width - right, y2: yy, class: "chart-grid-line" }));
      svg.append(svgElement("text", { x: left - 12, y: yy + 5, "text-anchor": "end", class: "chart-tick" }, numberFormat.format(tick)));
    }
    const band = plotW / items.length;
    const barW = Math.max(2, band * 0.72);
    items.forEach((item, i) => {
      const x = left + i * band + (band - barW) / 2;
      const yy = y(item.value);
      const rect = svgElement("rect", { x, y: yy, width: barW, height: Math.max(0, top + plotH - yy), rx: 2, class: "chart-bar" });
      rect.append(svgElement("title", {}, `${item.label}：${numberFormat.format(item.value)} 筆`));
      svg.append(rect);
      const showLabel = !options.sparse || i === 0 || i === items.length - 1 || (Number(item.key) % 5 === 0);
      if (showLabel) {
        const label = svgElement("text", { x: left + i * band + band / 2, y: top + plotH + (options.rotate ? 20 : 25), "text-anchor": options.rotate ? "end" : "middle", class: "chart-category" }, item.label);
        if (options.rotate) label.setAttribute("transform", `rotate(-42 ${left + i * band + band / 2} ${top + plotH + 20})`);
        svg.append(label);
      }
    });
    svg.append(svgElement("line", { x1: left, y1: top, x2: left, y2: top + plotH, class: "chart-axis-line" }));
    svg.append(svgElement("line", { x1: left, y1: top + plotH, x2: width - right, y2: top + plotH, class: "chart-axis-line" }));
    svg.append(svgElement("text", { x: left + plotW / 2, y: height - 8, "text-anchor": "middle", class: "chart-axis-title" }, options.xLabel));
    svg.append(svgElement("text", { x: 20, y: top + plotH / 2, "text-anchor": "middle", class: "chart-axis-title", transform: `rotate(-90 20 ${top + plotH / 2})` }, "目錄紀錄數（筆）"));
    host.append(svg);
  }

  function updateCharts() {
    const annual = new Map();
    for (const row of filtered) annual.set(row.year, (annual.get(row.year) || 0) + 1);
    const firstYear = Number($("#year-min").value) || summary.period.start;
    const lastYear = Number($("#year-max").value) || summary.period.end;
    const years = Array.from({ length: Math.max(0, lastYear - firstYear + 1) }, (_, i) => firstYear + i);
    drawBars("#chart-annual", years.map((year) => ({ key: year, label: String(year), value: annual.get(year) || 0 })), { sparse: true, xLabel: "發震年份", aria: "目前篩選下各年度地震目錄紀錄數" });

    const mags = new Map();
    for (const row of filtered) {
      const start = Math.floor(row.magnitude * 2) / 2;
      mags.set(start, (mags.get(start) || 0) + 1);
    }
    const magItems = [...mags.entries()].sort((a, b) => a[0] - b[0]).map(([start, value]) => ({ key: start, label: `${start.toFixed(1)}–${(start + 0.5).toFixed(1)}`, value }));
    drawBars("#chart-magnitude", magItems, { rotate: true, left: 100, xLabel: "地震規模區間（ML）", aria: "目前篩選下地震規模分布" });

    const depthEdges = [0, 10, 20, 30, 50, 100, 150, 200, 250, 300, 350];
    const depthCounts = new Map(depthEdges.slice(0, -1).map((edge, i) => [`${edge}-${depthEdges[i + 1]}`, 0]));
    depthCounts.set("350+", 0);
    for (const row of filtered) {
      let bucket = "350+";
      for (let i = 0; i < depthEdges.length - 1; i++) {
        if (row.depth >= depthEdges[i] && row.depth < depthEdges[i + 1]) { bucket = `${depthEdges[i]}-${depthEdges[i + 1]}`; break; }
      }
      depthCounts.set(bucket, (depthCounts.get(bucket) || 0) + 1);
    }
    const depthItems = [...depthCounts.entries()].map(([key, value]) => ({ key, label: key === "350+" ? "350 以上" : key.replace("-", "–"), value }));
    drawBars("#chart-depth", depthItems, { rotate: true, xLabel: "震源深度區間（km）", aria: "目前篩選下震源深度分布" });
  }

  function tableMatches(row) {
    if (!searchTerm) return true;
    const haystack = [row.time, row.magnitude, row.depth, row.longitude, row.latitude].join(" ").toLocaleLowerCase("zh-TW");
    return haystack.includes(searchTerm);
  }

  function updateTable() {
    const matches = filtered.filter(tableMatches);
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    currentPage = Math.min(currentPage, pages);
    const start = matches.length ? (currentPage - 1) * pageSize : 0;
    visibleRows = matches.slice(start, start + pageSize);
    tbody.replaceChildren();
    if (!matches.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "empty-row";
      cell.textContent = filtered.length ? "搜尋條件沒有相符紀錄。" : "目前條件沒有符合資料。";
      row.append(cell); tbody.append(row);
    } else {
      const fragment = document.createDocumentFragment();
      for (const record of visibleRows) {
        const tr = document.createElement("tr");
        const values = [record.time.replace("T", " ").replace(/([+-]\d\d:\d\d)$/, " $1"), showNumber(record.magnitude, 1), showNumber(record.depth), showNumber(record.longitude, 3), showNumber(record.latitude, 3)];
        for (const value of values) { const td = document.createElement("td"); td.textContent = value; tr.append(td); }
        fragment.append(tr);
      }
      tbody.append(fragment);
    }
    $("#table-count").textContent = `篩選結果 ${numberFormat.format(filtered.length)} 筆；符合搜尋 ${numberFormat.format(matches.length)} 筆。`;
    pageStatus.textContent = matches.length ? `第 ${currentPage} / ${pages} 頁｜顯示 ${numberFormat.format(start + 1)}–${numberFormat.format(Math.min(start + pageSize, matches.length))} 筆` : "沒有可顯示的紀錄";
    $("#page-prev").disabled = currentPage <= 1 || !matches.length;
    $("#page-next").disabled = currentPage >= pages || !matches.length;
  }

  function applyFilters() {
    try {
      const f = readFilters();
      filtered = records.filter((row) => matches(row, f));
      currentPage = 1;
      message.textContent = "";
      updateStats(); updateCharts(); updateTable();
    } catch (error) {
      message.textContent = error.message;
    }
  }

  async function init() {
    try {
      const [loadedSummary, manifest] = await Promise.all([
        loadJson("summary.json"), loadJson("web_catalog/manifest.json")
      ]);
      if (loadedSummary.status !== "ready" || !Number.isInteger(loadedSummary.record_count)) throw new Error("summary.json 未標記為 ready 或筆數欄位無效");
      if (!Array.isArray(manifest.shards) || manifest.record_count !== loadedSummary.record_count) throw new Error("summary.json 與 web_catalog/manifest.json 筆數不一致");
      summary = loadedSummary;
      const shards = await Promise.all(manifest.shards.map(async (entry) => {
        if (!entry || typeof entry.file !== "string" || !/^catalog_\d{4}_\d{4}\.json$/.test(entry.file)) throw new Error("資料分檔清單包含無效檔名");
        const part = validateRows(await loadJson(`web_catalog/${entry.file}`), entry.file);
        if (part.length !== entry.record_count) throw new Error(`${entry.file} 筆數與 manifest 不符`);
        return part;
      }));
      records = shards.flat();
      if (records.length !== loadedSummary.record_count || records.length !== manifest.record_count) throw new Error(`載入 ${numberFormat.format(records.length)} 筆，與摘要 ${numberFormat.format(loadedSummary.record_count)} 筆不符`);
      records.sort((a, b) => a.time.localeCompare(b.time));
      const ranges = { magMin: Infinity, magMax: -Infinity, depthMin: Infinity, depthMax: -Infinity };
      for (const row of records) {
        ranges.magMin = Math.min(ranges.magMin, row.magnitude); ranges.magMax = Math.max(ranges.magMax, row.magnitude);
        ranges.depthMin = Math.min(ranges.depthMin, row.depth); ranges.depthMax = Math.max(ranges.depthMax, row.depth);
      }
      const { magMin, magMax, depthMin, depthMax } = ranges;
      for (const [selector, value] of [["#mag-min", magMin], ["#mag-max", magMax], ["#depth-min", depthMin], ["#depth-max", depthMax]]) $(selector).placeholder = `資料範圍 ${showNumber(value, 1)}`;
      count.textContent = numberFormat.format(records.length);
      status.textContent = `已驗證 ${numberFormat.format(records.length)} 筆目錄紀錄｜${loadedSummary.period.start}–${loadedSummary.period.end}｜CSV 與原始 XML 筆數一致`;
      $("#filter-form").addEventListener("submit", (event) => { event.preventDefault(); applyFilters(); });
      $("#filter-form").addEventListener("input", applyFilters);
      $("#filter-form").addEventListener("reset", () => setTimeout(() => { $("#table-search").value = ""; searchTerm = ""; applyFilters(); }, 0));
      $("#reset-filters").addEventListener("click", () => { $("#table-search").value = ""; searchTerm = ""; });
      $("#table-search").addEventListener("input", (event) => { searchTerm = event.target.value.trim().toLocaleLowerCase("zh-TW"); currentPage = 1; updateTable(); });
      pageSizeSelect.addEventListener("change", () => { pageSize = Number(pageSizeSelect.value); currentPage = 1; updateTable(); });
      $("#page-prev").addEventListener("click", () => { currentPage = Math.max(1, currentPage - 1); updateTable(); });
      $("#page-next").addEventListener("click", () => { currentPage += 1; updateTable(); });
      applyFilters();
    } catch (error) {
      setFailure(error);
    }
  }

  init();
})();
