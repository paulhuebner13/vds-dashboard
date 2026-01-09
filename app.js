// ======================
// Config
// ======================
const ATP_PATH = "ATP_rankings.csv";
const WTA_PATH = "WTA_rankings.csv";

const tooltip = d3.select("#tooltip");
const modeSelect = document.getElementById("modeSelect");
const clearSelectionBtn = document.getElementById("clearSelectionBtn");

// Prevent browser zoom gestures (trackpad pinch / ctrl+wheel / double-tap zoom)
document.addEventListener("wheel", (e) => {
  if (e.ctrlKey) e.preventDefault();
}, { passive: false });

// Safari (gesture events)
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("gesturechange", (e) => e.preventDefault());
document.addEventListener("gestureend", (e) => e.preventDefault());

// Double click on SVG should not trigger any zoom behaviour
document.addEventListener("dblclick", (e) => {
  if (e.target && (e.target.tagName === "svg" || e.target.closest("svg"))) {
    e.preventDefault();
  }
});


let rawATP = [];
let rawWTA = [];

let activeMode = "BOTH";       // ATP | WTA | BOTH
let activeCountry = null;      // country code
let allCountriesATP_WTA = null; // for chart4

// ======================
// Helpers
// ======================
function toNumber(x) {
  const v = +String(x).replaceAll(",", "").trim();
  return Number.isFinite(v) ? v : NaN;
}

function pickPointsCol(row) {
  // try common variants
  const candidates = ["Total Points", "Points", "Ranking Points", "Point", "Pts"];
  for (const c of candidates) if (row[c] !== undefined) return c;
  return null;
}

function getName(row) {
  // Robust name construction across possible columns
  const direct = row["PlayerName"] || row["Player"] || row["Name"];
  if (direct) return String(direct).trim();

  const first = row["FirstName"] || row["First Name"] || row["Firstname"] || "";
  const last  = row["Surname"] || row["LastName"] || row["Last Name"] || "";
  const name = `${String(first).trim()} ${String(last).trim()}`.trim();
  return name.length ? name : "Unknown";
}

function clampTooltip(x, y, w = 360, h = 320, pad = 12) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // Prefer right/bottom, but flip if needed
  let nx = x + 14;
  let ny = y + 14;

  if (nx + w + pad > vw) nx = x - w - 14;
  if (ny + h + pad > vh) ny = y - h - 14;

  // Clamp
  nx = Math.max(pad, Math.min(vw - w - pad, nx));
  ny = Math.max(pad, Math.min(vh - h - pad, ny));

  return [nx, ny];
}

function showTooltip(html, event) {
  tooltip.html(html).style("display", "block");
  const rect = tooltip.node().getBoundingClientRect();
  const [nx, ny] = clampTooltip(event.clientX, event.clientY, rect.width, rect.height);
  tooltip.style("left", `${nx}px`).style("top", `${ny}px`);
}

function hideTooltip() {
  tooltip.style("display", "none");
}

function formatInt(n) {
  // show full numbers like 10000, 20000, etc.
  return d3.format(",.0f")(n).replaceAll(",", "");
}

function logTicksWith125(scale) {
  // ticks at 1,2,5 per decade
  const domain = scale.domain();
  const min = domain[0], max = domain[1];
  const eMin = Math.floor(Math.log10(min));
  const eMax = Math.ceil(Math.log10(max));
  const ticks = [];
  for (let e = eMin; e <= eMax; e++) {
    for (const m of [1, 2, 5]) {
      const v = m * Math.pow(10, e);
      if (v >= min && v <= max) ticks.push(v);
    }
  }
  return ticks;
}

// ======================
// Data processing
// ======================
function normaliseRows(rows, genderLabel) {
  const ptsCol = pickPointsCol(rows[0] || {});
  if (!ptsCol) throw new Error("Could not find a points column in CSV.");

  return rows
    .map(r => ({
      Country: String(r.Country || r.Nationality || "").trim(),
      Points: toNumber(r[ptsCol]),
      Name: getName(r),
      Gender: genderLabel
    }))
    .filter(r => r.Country && Number.isFinite(r.Points) && r.Points >= 0);
}

function buildCountryModel(mode) {
  // mode: ATP | WTA | BOTH
  let players = [];
  if (mode === "ATP") players = rawATP;
  if (mode === "WTA") players = rawWTA;
  if (mode === "BOTH") players = rawATP.concat(rawWTA);

  // Group by country
  const byCountry = d3.group(players, d => d.Country);

  const countries = [];
  for (const [country, arr] of byCountry.entries()) {
    const total = d3.sum(arr, d => d.Points);
    const best = d3.max(arr, d => d.Points);
    const bestRow = arr.reduce((acc, cur) => (cur.Points > acc.Points ? cur : acc), arr[0]);
    const rest = total - best;

    countries.push({
      Country: country,
      totalPoints: total,
      bestPoints: best,
      bestName: bestRow ? bestRow.Name : "Unknown",
      bestGender: bestRow ? bestRow.Gender : "",
      restPoints: rest,
      countPlayers: arr.length,
      playersSorted: arr.slice().sort((a, b) => d3.descending(a.Points, b.Points))
    });
  }

  return countries;
}

function buildATPvsWTA() {
  // Always based on both datasets, union of countries, missing => 0
  const atpBy = d3.rollup(rawATP, v => d3.sum(v, d => d.Points), d => d.Country);
  const wtaBy = d3.rollup(rawWTA, v => d3.sum(v, d => d.Points), d => d.Country);
  const all = new Set([...atpBy.keys(), ...wtaBy.keys()]);

  const out = [];
  for (const c of all) {
    out.push({
      Country: c,
      atp: atpBy.get(c) ?? 0,
      wta: wtaBy.get(c) ?? 0
    });
  }
  // keep only >0 for log axes (otherwise cannot plot)
  return out.filter(d => d.atp > 0 && d.wta > 0);
}

// ======================
// Brushing & Linking
// ======================
function setActiveCountry(countryOrNull) {
  activeCountry = countryOrNull;
  updateHighlight();   // nur Styles anpassen, kein Re-Render
}

function updateHighlight() {
  // Circles (scatterplots)
  d3.selectAll("circle[data-country]")
    .attr("opacity", d => (activeCountry && d.Country !== activeCountry ? 0.35 : 0.8))
    .attr("stroke", d => (d.Country === activeCountry ? "#ffffff" : "none"))
    .attr("stroke-width", d => (d.Country === activeCountry ? 2 : 0));

  // Bars (rectangles)
  d3.selectAll("rect[data-country]")
    .attr("opacity", d => (activeCountry && d.Country !== activeCountry ? 0.35 : 0.8))
    .attr("fill", d => (d.Country === activeCountry ? "#ffffff" : "gray"));
}


// ======================
// Chart rendering (D3)
// ======================
function clearNode(sel) {
  d3.select(sel).selectAll("*").remove();
}

function renderChart1(container, data) {
  // Best player vs rest of country (log-log), with regression
  clearNode(container);

  const el = document.querySelector(container);
  const W = el.clientWidth;
  const H = el.clientHeight;

  const margin = { top: 18, right: 18, bottom: 42, left: 58 };
  const w = W - margin.left - margin.right;
  const h = H - margin.top - margin.bottom;

  const svg = d3.select(container).append("svg")
  .attr("viewBox", `0 0 ${W} ${H}`)
  .attr("preserveAspectRatio", "none");

  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  // filter for log axes (rest must be >0)
  const pts = data.filter(d => d.restPoints > 0 && d.bestPoints > 0);

  const x = d3.scaleLog()
    .domain(d3.extent(pts, d => d.restPoints))
    .nice()
    .range([0, w]);

  const y = d3.scaleLog()
    .domain(d3.extent(pts, d => d.bestPoints))
    .nice()
    .range([h, 0]);

  // Axes with full numbers
  const xTicks = logTicksWith125(x);
  const yTicks = logTicksWith125(y);

  g.append("g")
    .attr("transform", `translate(0,${h})`)
    .call(d3.axisBottom(x).tickValues(xTicks).tickFormat(formatInt))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  g.append("g")
    .call(d3.axisLeft(y).tickValues(yTicks).tickFormat(formatInt))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  // Axis labels
  g.append("text")
    .attr("x", w / 2).attr("y", h + 36)
    .attr("text-anchor", "middle")
    .attr("fill", "#a8b3c2")
    .text("Country points excluding best player");

  g.append("text")
    .attr("x", -h / 2).attr("y", -44)
    .attr("transform", "rotate(-90)")
    .attr("text-anchor", "middle")
    .attr("fill", "#a8b3c2")
    .text("Best player points");

  // Regression in ln-ln: ln(y)=a+b ln(x) => y=exp(a)*x^b
  const lnX = pts.map(d => Math.log(d.restPoints));
  const lnY = pts.map(d => Math.log(d.bestPoints));
  const n = pts.length;

  // simple OLS
  const meanX = d3.mean(lnX), meanY = d3.mean(lnY);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (lnX[i] - meanX) * (lnY[i] - meanY);
    den += (lnX[i] - meanX) ** 2;
  }
  const b = den === 0 ? 0 : num / den;
  const a = meanY - b * meanX;

  const xLine = d3.scaleLog().domain(x.domain()).range([0, w]);
  const xs = d3.range(0, 220).map(i => {
    const t = i / 219;
    const v = x.domain()[0] * Math.pow(x.domain()[1] / x.domain()[0], t);
    return v;
  });
  const line = d3.line()
    .x(v => xLine(v))
    .y(v => y(Math.exp(a) * Math.pow(v, b)));

  g.append("path")
    .datum(xs)
    .attr("fill", "none")
    .attr("stroke", "red")
    .attr("stroke-width", 1.2)
    .attr("d", line);

  // Points
  g.selectAll("circle")
  .data(pts, d => d.Country)
  .join("circle")
  .attr("cx", d => x(d.restPoints))
  .attr("cy", d => y(d.bestPoints))
  .attr("data-country", d => d.Country)
  .attr("r", 4)
  .attr("fill", "gray")
  .attr("opacity", d => (activeCountry && d.Country !== activeCountry ? 0.35 : 0.8))
  .attr("stroke", d => (d.Country === activeCountry ? "#ffffff" : "none"))
  .attr("stroke-width", d => (d.Country === activeCountry ? 2 : 0))
  .style("cursor", "pointer")
  .on("mousemove", (event, d) => {
    const html = `
      <div class="tTitle">${d.Country}</div>
      <div class="tRow"><b>Best player:</b> ${d.bestName} (${d.bestGender})</div>
      <div class="tRow"><b>Best points:</b> ${formatInt(d.bestPoints)}</div>
      <div class="tRow"><b>Rest of country:</b> ${formatInt(d.restPoints)}</div>
    `;
    showTooltip(html, event);
  })
  .on("mouseleave", hideTooltip)
  .on("click", (event, d) => {
    event.preventDefault();
    setActiveCountry(d.Country === activeCountry ? null : d.Country);
  });
}

function renderBarTop20(container, items, valueKey, titleSuffix, tooltipBuilder) {
  clearNode(container);

  const el = document.querySelector(container);
  const W = el.clientWidth;
  const H = el.clientHeight;

  const margin = { top: 12, right: 14, bottom: 30, left: 74 };
  const w = W - margin.left - margin.right;
  const h = H - margin.top - margin.bottom;

  const svg = d3.select(container).append("svg")
    .attr("width", W)
    .attr("height", H);

  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  const top20 = items
    .slice()
    .sort((a, b) => d3.descending(a[valueKey], b[valueKey]))
    .slice(0, 20)
    .reverse(); // for horizontal bars bottom-up

  const y = d3.scaleBand()
    .domain(top20.map(d => d.Country))
    .range([h, 0])
    .padding(0.14);

  const x = d3.scaleLinear()
    .domain([0, d3.max(top20, d => d[valueKey]) || 1])
    .nice()
    .range([0, w]);

  g.append("g")
    .attr("transform", `translate(0,${h})`)
    .call(d3.axisBottom(x).ticks(5))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  g.append("g")
    .call(d3.axisLeft(y))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  g.selectAll("rect")
    .data(top20, d => d.Country)
    .join("rect")
    .attr("data-country", d => d.Country)
    .attr("x", 0)
    .attr("y", d => y(d.Country))
    .attr("height", y.bandwidth())
    .attr("width", d => x(d[valueKey]))
    .attr("fill", d => (d.Country === activeCountry ? "#ffffff" : "gray"))
    .attr("opacity", d => (activeCountry && d.Country !== activeCountry ? 0.35 : 0.8))
    .style("cursor", "pointer")
    .on("mousemove", (event, d) => showTooltip(tooltipBuilder(d), event))
    .on("mouseleave", hideTooltip)
    .on("click", (_, d) => setActiveCountry(d.Country === activeCountry ? null : d.Country));
}

function renderChart2(container, data) {
  // Top 20 by player count; tooltip lists players
  renderBarTop20(
    container,
    data,
    "countPlayers",
    "players",
    (d) => {
      const shown = d.playersSorted.slice(0, 10).map(p => `${p.Name} (${formatInt(p.Points)})`);
      const remaining = Math.max(0, d.playersSorted.length - 10);

      let list = shown.map(x => `<li>${x}</li>`).join("");
      if (remaining > 0) list += `<li>... (+${remaining} more)</li>`;
      return `
        <div class="tTitle">${d.Country}</div>
        <div class="tRow"><b>Players in dataset:</b> ${d.countPlayers}</div>
        <div class="tRow">Sorted by points:</div>
        <ul>${list}</ul>
      `;
    }
  );
}

function renderChart3(container, data) {
  // Top 20 by total points; tooltip lists only top 10 players (then "... +X more")
  renderBarTop20(
    container,
    data,
    "totalPoints",
    "points",
    (d) => {
      const shown = d.playersSorted
        .slice(0, 10)
        .map(p => `${p.Name} (${formatInt(p.Points)})`);

      const remaining = Math.max(0, d.playersSorted.length - 10);

      let list = shown.map(x => `<li>${x}</li>`).join("");
      if (remaining > 0) list += `<li>... (+${remaining} more)</li>`;

      return `
        <div class="tTitle">${d.Country}</div>
        <div class="tRow"><b>Total points:</b> ${formatInt(d.totalPoints)}</div>
        <div class="tRow">Top 10 players (sorted):</div>
        <ul>${list}</ul>
      `;
    }
  );
}


function renderChart4(container, data) {
  // ATP vs WTA scatter (always all countries), log-log, hover shows both
  clearNode(container);

  const el = document.querySelector(container);
  const W = el.clientWidth;
  const H = el.clientHeight;

  const margin = { top: 18, right: 18, bottom: 42, left: 58 };
  const w = W - margin.left - margin.right;
  const h = H - margin.top - margin.bottom;

  const svg = d3.select(container).append("svg")
    .attr("width", W)
    .attr("height", H);

  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  const x = d3.scaleLog()
    .domain(d3.extent(data, d => d.atp))
    .nice()
    .range([0, w]);

  const y = d3.scaleLog()
    .domain(d3.extent(data, d => d.wta))
    .nice()
    .range([h, 0]);

  const xTicks = logTicksWith125(x);
  const yTicks = logTicksWith125(y);

  g.append("g")
    .attr("transform", `translate(0,${h})`)
    .call(d3.axisBottom(x).tickValues(xTicks).tickFormat(formatInt))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  g.append("g")
    .call(d3.axisLeft(y).tickValues(yTicks).tickFormat(formatInt))
    .call(s => s.selectAll("text").attr("fill", "#cbd5e1"))
    .call(s => s.selectAll("path,line").attr("stroke", "rgba(255,255,255,0.15)"));

  g.append("text")
    .attr("x", w / 2).attr("y", h + 36)
    .attr("text-anchor", "middle")
    .attr("fill", "#a8b3c2")
    .text("ATP total points");

  g.append("text")
    .attr("x", -h / 2).attr("y", -44)
    .attr("transform", "rotate(-90)")
    .attr("text-anchor", "middle")
    .attr("fill", "#a8b3c2")
    .text("WTA total points");

  g.selectAll("circle")
  .data(data, d => d.Country)
  .join("circle")
  .attr("cx", d => x(d.atp))
  .attr("cy", d => y(d.wta))
  .attr("data-country", d => d.Country)
  .attr("r", 4)
  .attr("fill", "gray")
  .attr("opacity", d => (activeCountry && d.Country !== activeCountry ? 0.35 : 0.8))
  .attr("stroke", d => (d.Country === activeCountry ? "#ffffff" : "none"))
  .attr("stroke-width", d => (d.Country === activeCountry ? 2 : 0))
  .style("cursor", "pointer")
  .on("mousemove", (event, d) => {
    const html = `
      <div class="tTitle">${d.Country}</div>
      <div class="tRow"><b>ATP points:</b> ${formatInt(d.atp)}</div>
      <div class="tRow"><b>WTA points:</b> ${formatInt(d.wta)}</div>
    `;
    showTooltip(html, event);
  })
  .on("mouseleave", hideTooltip)
  .on("click", (event, d) => {
    event.preventDefault();
    setActiveCountry(d.Country === activeCountry ? null : d.Country);
  });
}

// ======================
// Render orchestration
// ======================
function renderAll() {
  // Titles update (mode affects 3 charts)
  const modeLabel = activeMode === "BOTH" ? "Both (ATP+WTA)" : activeMode;

  document.getElementById("chart1Title").textContent =
    `Best player vs rest of country (log–log) — ${modeLabel}`;

  document.getElementById("chart2Title").textContent =
    `Top 20 countries by number of players (Top 400) — ${modeLabel}`;

  document.getElementById("chart3Title").textContent =
    `Top 20 countries by total points — ${modeLabel}`;

  const countryData = buildCountryModel(activeMode);

  renderChart1("#chart1", countryData);
  renderChart2("#chart2", countryData);
  renderChart3("#chart3", countryData);
  renderChart4("#chart4", allCountriesATP_WTA);
  updateHighlight();
}

// ======================
// Init
// ======================
async function init() {
  const [atpRows, wtaRows] = await Promise.all([
    d3.csv(ATP_PATH),
    d3.csv(WTA_PATH)
  ]);

  rawATP = normaliseRows(atpRows, "ATP");
  rawWTA = normaliseRows(wtaRows, "WTA");

  allCountriesATP_WTA = buildATPvsWTA();

  modeSelect.value = activeMode;
  modeSelect.addEventListener("change", () => {
    activeMode = modeSelect.value;
    renderAll();
  });

  clearSelectionBtn.addEventListener("click", () => {
    setActiveCountry(null);
  });

  renderAll();
}

init().catch(err => {
  console.error(err);
  alert("Error loading or processing data. Open console for details.");
});
