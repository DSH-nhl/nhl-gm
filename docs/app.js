/* NHL Pick Values — front end. Reads data/picks.json produced by pipeline/picks.py. */
(function () {
  "use strict";
  const app = document.getElementById("app");
  const tip = document.getElementById("tip");
  let D = null;
  let boardYear = "all";
  let boardSort = { key: "total", dir: -1 };
  let standSort = { key: "proj_pts", dir: -1 };

  const fmt1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const pct = (x, d = 0) => (x * 100).toFixed(d) + "%";
  const pctSmart = (x) => (x > 0 && x < 0.01 ? "<1%" : x > 0.99 && x < 1 ? ">99%" : pct(x));
  const roundName = (r) => ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"][r];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const team = (a) => D.teams.find((t) => t.team === a);
  const tname = (a) => (team(a) || { name: a }).name;
  const total = (t) => t.pick_value_totals["2027"] + t.pick_value_totals["2028"] + t.pick_value_totals["2029"];

  function showTip(evt, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    const pad = 12, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY - h - pad;
    if (x + w > window.innerWidth - 6) x = evt.clientX - w - pad;
    if (y < 6) y = evt.clientY + pad;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }
  const hideTip = () => { tip.hidden = true; };

  function setTab(name) {
    document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === name));
  }

  /* ---------------- Pick board ---------------- */
  function boardRows() {
    return D.teams.map((t) => ({
      t,
      total: total(t),
      v27: t.pick_value_totals["2027"], v28: t.pick_value_totals["2028"], v29: t.pick_value_totals["2029"],
      shown: boardYear === "all" ? total(t) : t.pick_value_totals[boardYear],
    }));
  }

  function renderBoard() {
    setTab("board");
    const rows = boardRows();
    const k = boardSort.key;
    rows.sort((a, b) => {
      const va = k === "team" ? a.t.name : k === "slot" ? a.t.exp_slot_2027 : k === "pts" ? a.t.pts : k === "shown" ? a.shown : a[k];
      const vb = k === "team" ? b.t.name : k === "slot" ? b.t.exp_slot_2027 : k === "pts" ? b.t.pts : k === "shown" ? b.shown : b[k];
      return (va > vb ? 1 : va < vb ? -1 : 0) * boardSort.dir;
    });
    const maxShown = Math.max(...rows.map((r) => r.shown));
    const yearBtns = ["all", "2027", "2028", "2029"].map((y) =>
      `<button data-year="${y}" aria-pressed="${boardYear === y}">${y === "all" ? "2027–29" : y}</button>`).join("");
    const th = (key, label, cls = "") => `<th class="${cls}" data-sort="${key}" scope="col">${label}${boardSort.key === key ? (boardSort.dir < 0 ? " ↓" : " ↑") : ""}</th>`;
    app.innerHTML = `
      <h1>Draft pick value by team</h1>
      <p class="lede">What each team's picks are worth, in expected career point shares (the standings points a player adds over his career). It counts every pick a team owns in the next three drafts, including picks it got in trades, and updates as the standings change. Tap a team to see its picks.</p>
      <div class="controls"><div class="seg" role="group" aria-label="Draft year">${yearBtns}</div></div>
      <div class="tablewrap"><table>
        <thead><tr>
          ${th("team", "Team", "l")}${th("pts", "Pts")}${th("slot", "Proj. 2027 pick", "hide-sm")}
          ${boardYear === "all" ? th("v27", "2027", "hide-sm") + th("v28", "2028", "hide-sm") + th("v29", "2029", "hide-sm") : ""}
          ${th("shown", boardYear === "all" ? "Total value" : boardYear + " value")}<th class="l hide-sm" scope="col"><span class="sr-only"></span></th>
        </tr></thead>
        <tbody>${rows.map((r) => `
          <tr class="click" data-team="${r.t.team}">
            <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${r.t.w}-${r.t.l}-${r.t.otl}</span></div></td>
            <td class="num">${r.t.pts}</td>
            <td class="num hide-sm">${fmt1(r.t.exp_slot_2027)}</td>
            ${boardYear === "all" ? `<td class="num hide-sm">${fmt1(r.v27)}</td><td class="num hide-sm">${fmt1(r.v28)}</td><td class="num hide-sm">${fmt1(r.v29)}</td>` : ""}
            <td class="num"><b>${fmt1(r.shown)}</b></td>
            <td class="l hide-sm"><div class="bar" aria-hidden="true"><i style="width:${(100 * r.shown / maxShown).toFixed(1)}%"></i></div></td>
          </tr>`).join("")}
        </tbody></table></div>
      <p class="small muted">"Proj. 2027 pick" is the average first-round pick number a team is projected to get, lottery included. Future picks are discounted ${Math.round((1 - D.settings.discount) * 100)}% per year.</p>`;
    app.querySelectorAll("[data-year]").forEach((b) => b.onclick = () => { boardYear = b.dataset.year; if (boardSort.key.startsWith("v")) boardSort.key = "shown"; renderBoard(); });
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => {
      const key = h.dataset.sort;
      boardSort = boardSort.key === key ? { key, dir: -boardSort.dir } : { key, dir: key === "team" || key === "slot" ? 1 : -1 };
      renderBoard();
    });
    app.querySelectorAll("tr[data-team]").forEach((r) => r.onclick = () => { location.hash = "#/team/" + r.dataset.team; });
  }

  /* ---------------- Team page ---------------- */
  const DIV = { A: "Atlantic", M: "Metropolitan", C: "Central", P: "Pacific" };
  const chartW = () => Math.max(300, Math.min(1100, app.clientWidth) - 32 - 30);

  function slotChart(t) {
    const W = chartW(), H = W < 500 ? 200 : 240, m = { l: 38, r: 8, t: 12, b: 34 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const ymax = Math.max(0.05, ...t.slot_dist_2027) * 1.1;
    const bw = iw / 32;
    const y = (v) => m.t + ih - (v / ymax) * ih;
    const ticks = [];
    const step = ymax > 0.4 ? 0.1 : ymax > 0.2 ? 0.05 : 0.02;
    for (let v = 0; v <= ymax + 1e-9; v += step) ticks.push(v);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chance of each 2027 first-round pick number for ${esc(t.name)}">`;
    ticks.forEach((v) => { s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}%</text></g>`; });
    t.slot_dist_2027.forEach((p, i) => {
      const x = m.l + i * bw + 1, h = Math.max(0, m.t + ih - y(p));
      if (h > 0) s += `<rect x="${x}" y="${y(p)}" width="${bw - 2}" height="${h}" rx="2" fill="var(--s1)"/>`;
      s += `<rect class="hit" data-i="${i}" x="${m.l + i * bw}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
    });
    [1, 8, 16, 24, 32].forEach((p) => { s += `<g class="axis"><text x="${m.l + (p - 0.5) * bw}" y="${H - 16}" text-anchor="middle">${p}</text></g>`; });
    s += `<g class="axis"><text x="${m.l + iw / 2}" y="${H - 2}" text-anchor="middle">2027 first-round pick number</text></g>`;
    return s + "</svg>";
  }

  function renderTeam(abbr) {
    setTab("board");
    const t = team(abbr);
    if (!t) { app.innerHTML = `<p>Unknown team.</p>`; return; }
    const mine = D.picks.filter((p) => p.owner === abbr);
    const owedAway = D.picks.filter((p) => p.original === abbr && p.owner !== abbr);
    const top3 = t.slot_dist_2027.slice(0, 3).reduce((a, b) => a + b, 0);
    const byYear = (y) => mine.filter((p) => p.year === y).sort((a, b) => a.round - b.round || b.value - a.value);
    const pickRow = (p) => `
      <tr>
        <td class="l">${roundName(p.round)}</td>
        <td class="l">${p.original === abbr ? "Own" : esc(tname(p.original))}${p.prob < 0.995 ? `<span class="pill">conditional</span>` : ""}</td>
        <td class="num">${pctSmart(p.prob)}</td>
        <td class="num hide-sm">${fmt1(p.avg_overall)}</td>
        <td class="num"><b>${fmt1(p.value)}</b></td>
      </tr>${p.note && (p.traded || p.prob < 0.995) ? `<tr><td></td><td class="note" colspan="4">${esc(p.note)}</td></tr>` : ""}`;
    const yearTable = (y) => {
      const rows = byYear(y);
      const sum = rows.reduce((a, p) => a + p.value, 0);
      return `<h2>${y} picks <span class="muted small">· total ${fmt1(sum)}</span></h2>
        <div class="tablewrap"><table>
          <thead><tr><th class="l">Round</th><th class="l">Pick from</th><th>Chance</th><th class="hide-sm">Avg. pick no.</th><th>Value</th></tr></thead>
          <tbody>${rows.length ? rows.map(pickRow).join("") : `<tr><td class="l muted" colspan="5">No picks in this draft.</td></tr>`}</tbody>
        </table></div>`;
    };
    app.innerHTML = `
      <a class="back" href="#/">← All teams</a>
      <h1>${esc(t.name)}</h1>
      <div class="stats">
        <div class="stat"><div class="k">Record</div><div class="v">${t.w}-${t.l}-${t.otl}</div><div class="s">${t.pts} pts in ${t.gp} games</div></div>
        <div class="stat"><div class="k">Projected points</div><div class="v">${fmt1(t.proj_pts)}</div><div class="s">84-game season</div></div>
        <div class="stat"><div class="k">Makes playoffs</div><div class="v">${pctSmart(t.playoff_prob)}</div><div class="s">of simulated seasons</div></div>
        <div class="stat"><div class="k">Own 2027 1st: avg. pick</div><div class="v">${fmt1(t.exp_slot_2027)}</div><div class="s">#1 pick ${pctSmart(t.first_pick_prob)} · top 3 ${pctSmart(top3)}</div></div>
        <div class="stat"><div class="k">Pick value, 2027–29</div><div class="v">${fmt1(total(t))}</div><div class="s">expected career point shares</div></div>
      </div>
      <div class="card">
        <div class="muted small">Where this team's own 2027 first-round pick lands across ${D.sims.toLocaleString()} simulated seasons (lottery included)</div>
        <div class="chart" id="slotchart">${slotChart(t)}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th>Pick</th><th>Chance</th></tr></thead><tbody>
          ${t.slot_dist_2027.map((p, i) => p > 0 ? `<tr><td class="num">${i + 1}</td><td class="num">${pct(p, 1)}</td></tr>` : "").join("")}
          </tbody></table></div></details>
      </div>
      ${[2027, 2028, 2029].map(yearTable).join("")}
      ${owedAway.length ? `<h2>Their picks owned by other teams</h2>
        <div class="tablewrap"><table><thead><tr><th class="l">Year</th><th class="l">Round</th><th class="l">Owner</th><th>Chance</th><th>Value</th></tr></thead><tbody>
        ${owedAway.sort((a, b) => a.year - b.year || a.round - b.round).map((p) => `<tr><td class="l">${p.year}</td><td class="l">${roundName(p.round)}</td><td class="l">${esc(tname(p.owner))}</td><td class="num">${pctSmart(p.prob)}</td><td class="num">${fmt1(p.value)}</td></tr>`).join("")}
        </tbody></table></div>` : ""}
      <p class="small muted">"Chance" is below 100% when a trade condition (such as top-10 protection) decides who ends up with the pick. Value already accounts for that chance.</p>`;
    const svg = app.querySelector("#slotchart svg");
    svg.querySelectorAll(".hit").forEach((r) => {
      const i = +r.dataset.i;
      const show = (e) => showTip(e, `Pick <b>${i + 1}</b>: <b>${pct(t.slot_dist_2027[i], 1)}</b> chance<br><span class="muted">Pick value ${fmt1(D.curve[i].value)}</span>`);
      r.addEventListener("pointermove", show);
      r.addEventListener("pointerdown", show);
      r.addEventListener("pointerleave", hideTip);
    });
    window.scrollTo(0, 0);
  }

  /* ---------------- Standings & lottery ---------------- */
  function renderStandings() {
    setTab("standings");
    const rows = D.teams.map((t) => ({ t, top3: t.slot_dist_2027.slice(0, 3).reduce((a, b) => a + b, 0) }));
    const k = standSort.key;
    const val = (r) => k === "team" ? r.t.name : k === "top3" ? r.top3 : r.t[k];
    rows.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * standSort.dir);
    const th = (key, label, cls = "") => `<th class="${cls}" data-sort="${key}">${label}${standSort.key === key ? (standSort.dir < 0 ? " ↓" : " ↑") : ""}</th>`;
    app.innerHTML = `
      <h1>Standings, playoff odds and lottery odds</h1>
      <p class="lede">The rest of the season is simulated ${D.sims.toLocaleString()} times from each team's goal share so far, pulled toward league average. "#1 pick" and "Top 3" include the draft lottery.</p>
      <div class="tablewrap"><table>
        <thead><tr>${th("team", "Team", "l")}${th("gp", "GP", "hide-sm")}${th("pts", "Pts")}${th("proj_pts", "Proj. pts", "hide-sm")}${th("playoff_prob", "Playoffs")}${th("first_pick_prob", "#1 pick")}${th("top3", "Top 3", "hide-sm")}${th("exp_slot_2027", "Avg. pick", "hide-sm")}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="click" data-team="${r.t.team}">
          <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${DIV[r.t.div] || r.t.div}</span></div></td>
          <td class="num hide-sm">${r.t.gp}</td><td class="num">${r.t.pts}</td><td class="num hide-sm">${fmt1(r.t.proj_pts)}</td>
          <td class="num">${pctSmart(r.t.playoff_prob)}</td><td class="num">${pctSmart(r.t.first_pick_prob)}</td>
          <td class="num hide-sm">${pctSmart(r.top3)}</td><td class="num hide-sm">${fmt1(r.t.exp_slot_2027)}</td></tr>`).join("")}
        </tbody></table></div>`;
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => {
      const key = h.dataset.sort;
      standSort = standSort.key === key ? { key, dir: -standSort.dir } : { key, dir: key === "team" || key === "exp_slot_2027" ? 1 : -1 };
      renderStandings();
    });
    app.querySelectorAll("tr[data-team]").forEach((r) => r.onclick = () => { location.hash = "#/team/" + r.dataset.team; });
  }

  /* ---------------- Value chart ---------------- */
  function renderChart() {
    setTab("chart");
    const c = D.curve;
    const W = chartW(), H = W < 500 ? 240 : 320, m = { l: 38, r: 14, t: 14, b: 38 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = (p) => m.l + ((p - 1) / (c.length - 1)) * iw;
    const y = (v) => m.t + ih - (v / 120) * ih;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Expected career point shares by overall pick number">`;
    [0, 20, 40, 60, 80, 100, 120].forEach((v) => { s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text></g>`; });
    (W < 500 ? [1, 64, 128, 192, 224] : [1, 32, 64, 96, 128, 160, 192, 224]).forEach((p) => { s += `<g class="axis"><text x="${x(p)}" y="${H - 20}" text-anchor="middle">${p}</text></g>`; });
    s += `<g class="axis"><text x="${m.l + iw / 2}" y="${H - 4}" text-anchor="middle">Overall pick number (rounds of 32)</text></g>`;
    s += `<path d="${c.map((d, i) => (i ? "L" : "M") + x(d.pick).toFixed(1) + " " + y(d.value).toFixed(1)).join(" ")}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
    [1, 10, 32].forEach((p) => { const d = c[p - 1]; s += `<circle cx="${x(p)}" cy="${y(d.value)}" r="4" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/><text x="${x(p) + 8}" y="${y(d.value) - 6}" font-size="11.5" fill="var(--ink)">#${p}: ${fmt1(d.value)}</text>`; });
    s += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--ink-2)" stroke-dasharray="3 3" visibility="hidden"/>`;
    s += `<circle id="xd" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect id="ov" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/>`;
    s += "</svg>";
    app.innerHTML = `
      <h1>What each pick is worth</h1>
      <p class="lede">Expected career point shares of the player taken at each overall pick, from the log-quadratic regression in "When Losing Pays" (all 3,768 players drafted 2000–2015). The 1st pick is worth almost three times the 10th and more than six times the 32nd.</p>
      <div class="card"><div class="chart" id="valchart">${s}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th>Pick</th><th>Value</th><th>Pick</th><th>Value</th><th>Pick</th><th>Value</th><th>Pick</th><th>Value</th></tr></thead><tbody>
          ${Array.from({ length: 56 }, (_, i) => `<tr>${[0, 56, 112, 168].map((o) => `<td class="num">${c[i + o].pick}</td><td class="num">${fmt1(c[i + o].value)}</td>`).join("")}</tr>`).join("")}
          </tbody></table></div></details>
      </div>`;
    const svg = app.querySelector("#valchart svg");
    const ov = svg.querySelector("#ov"), xh = svg.querySelector("#xh"), xd = svg.querySelector("#xd");
    const move = (e) => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
      const p = Math.min(c.length, Math.max(1, Math.round(1 + ((loc.x - m.l) / iw) * (c.length - 1))));
      const d = c[p - 1];
      xh.setAttribute("x1", x(p)); xh.setAttribute("x2", x(p)); xh.setAttribute("visibility", "visible");
      xd.setAttribute("cx", x(p)); xd.setAttribute("cy", y(d.value)); xd.setAttribute("visibility", "visible");
      showTip(e, `Pick <b>${p}</b> (round ${Math.ceil(p / 32)})<br>Value <b>${fmt1(d.value)}</b> point shares`);
    };
    ov.addEventListener("pointermove", move);
    ov.addEventListener("pointerdown", move);
    ov.addEventListener("pointerleave", () => { hideTip(); xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); });
  }

  /* ---------------- Method ---------------- */
  function renderMethod() {
    setTab("method");
    const st = D.settings;
    app.innerHTML = `<div class="method">
      <h1>How it works</h1>
      <h2>1. What a pick is worth</h2>
      <p>Each overall pick number has a value: the expected career point shares of the player taken there. Point shares estimate how many standings points a player adds to his teams. The values come from a regression on all 3,768 players chosen in the 2000–2015 NHL drafts: <code>value = 114.2 − 40.76 ln(pick) + 3.73 [ln(pick)]²</code>. Pick 1 is worth 114.2, pick 2 is worth 87.7, pick 10 is worth 40.2 and pick 32 is worth 17.8.</p>
      <h2>2. Where each pick will land</h2>
      <p>Pick numbers aren't known until the season ends, so the site simulates the rest of the season ${D.sims.toLocaleString()} times (${st.remaining_games} games remain). Each team's strength is its share of goals scored this season, pulled toward league average as if it had also played ${st.k_regress} games at a .500 pace, because part of a season is a small sample. Home teams get a small edge, and about ${Math.round(st.p_ot * 100)}% of games go to overtime, where the loser still earns a point.</p>
      <p>In each simulated season the playoff field is set (top three in each division plus two wild cards per conference), the playoffs are played out, and the 2027 draft lottery is drawn using the rules in place since 2021: two drawings, the worst team's 18.5% odds, a 10-spot limit on moving up, and no team moving up by lottery more than twice in five years (no team is blocked for 2027; the rule can bite in 2028–29). Rounds 2–7 follow reverse order of the standings with no lottery.</p>
      <h2>3. Future drafts (2028 and 2029)</h2>
      <p>Team quality carries over only partly from one year to the next. Each later season's ranking is a noisy copy of the year before (correlation ${st.rho}), followed by its own lottery. So a bad team today is still expected to pick high in 2028, but less surely, and 2029 picks sit close to league average. Future picks are also discounted ${Math.round((1 - st.discount) * 100)}% per year, because a player arriving later helps less today.</p>
      <h2>4. Who owns each pick</h2>
      <p>Every team starts with its own pick in each round. Traded picks are moved to their current owner, using public trade records as of ${new Date(D.ownership_as_of + "T12:00:00Z").toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}. Conditional picks, such as a top-10 protected first-rounder, are settled inside each simulated season, so a team's value already accounts for the chance a condition is met. Conditions currently modeled:</p>
      <ul>${D.conditions.map((c) => `<li class="small">${esc(c)}</li>`).join("")}</ul>
      <h2>Limits</h2>
      <ul>
        <li>Values measure production, not cost. A drafted player's cheap early contract and how long a team controls him are not counted yet.</li>
        <li>Team strength uses this season's goals only. Injuries, trades and goaltending changes show up only as they affect results.</li>
        <li>Pick ownership is compiled by hand from public sources. Rounds 2–7 may miss very recent trades. Forfeited and compensatory picks are not modeled.</li>
        <li>Playoff tiebreakers beyond points and regulation wins are approximated.</li>
      </ul>
      <p class="small muted">Standings as of ${new Date(D.standings_as_of).toLocaleString()}. Model run ${D.generated_utc}.</p>
    </div>`;
  }

  /* ---------------- Router ---------------- */
  function route() {
    hideTip();
    const h = location.hash || "#/";
    const m = h.match(/^#\/team\/([A-Z]{3})/);
    if (m) renderTeam(m[1]);
    else if (h.startsWith("#/standings")) renderStandings();
    else if (h.startsWith("#/chart")) renderChart();
    else if (h.startsWith("#/method")) renderMethod();
    else renderBoard();
  }

  fetch("data/picks.json", { cache: "no-cache" })
    .then((r) => r.json())
    .then((d) => {
      D = d;
      const when = new Date(d.standings_as_of);
      document.getElementById("updated").textContent = "Standings as of " + when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      window.addEventListener("hashchange", route);
      document.addEventListener("scroll", hideTip, { passive: true });
      let lastW = window.innerWidth, rt = null;
      window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40) { lastW = window.innerWidth; route(); } }, 200); });
      route();
    })
    .catch(() => { app.innerHTML = "<p>Couldn't load the data. Try refreshing.</p>"; });
})();
