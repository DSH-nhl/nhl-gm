/* NHL GM tools — front end. Reads data/picks.json (pipeline/picks.py) and
   data/players.json (pipeline/players.py). All values are trade value in
   point shares: what a player or pick is expected to add from now on, with
   each later season counted 10% less. */
(function () {
  "use strict";
  const app = document.getElementById("app");
  const tip = document.getElementById("tip");
  let D = null, PL = null, PBY = null;
  let boardSort = { key: "total", dir: -1 };
  let standSort = { key: "proj_pts", dir: -1 };
  let plState = { grp: "all", team: "all", status: "all", q: "", n: 100, sort: "value", dir: -1 };

  const fmt1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const pct = (x, d = 0) => (x * 100).toFixed(d) + "%";
  const pctSmart = (x) => (x > 0 && x < 0.01 ? "<1%" : x > 0.99 && x < 1 ? ">99%" : pct(x));
  const roundName = (r) => ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"][r];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const team = (a) => D.teams.find((t) => t.team === a);
  const tname = (a) => (team(a) || { name: a }).name;
  const pickTotal = (t) => t.pick_value_totals["2027"] + t.pick_value_totals["2028"] + t.pick_value_totals["2029"];
  const DIV = { A: "Atlantic", M: "Metropolitan", C: "Central", P: "Pacific" };
  const POS = { C: "C", L: "LW", R: "RW", D: "D", G: "G" };
  const chartW = () => Math.max(300, Math.min(1100, app.clientWidth) - 32 - 30);
  const seasonLabel = (y) => `${y}–${String(y + 1).slice(2)}`;

  function teamPlayers(abbr) {
    const ros = PL.players.filter((p) => p.team === abbr && p.status === "roster");
    const pro = PL.players.filter((p) => p.team === abbr && p.status === "prospect");
    const sum = (a) => a.reduce((s, p) => s + p.value, 0);
    return { ros, pro, rv: sum(ros), pv: sum(pro) };
  }

  function pickEquiv(v) {
    const c = D.curve;
    if (v >= c[0].trade[0]) return `More than the 2027 #1 pick (about ${fmt1(v / c[0].trade[0])}×)`;
    for (let i = 0; i < c.length; i++) {
      if (c[i].trade[0] <= v) return `About the same as the 2027 #${c[i].pick} pick`;
    }
    return "Less than a 2027 7th-round pick";
  }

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
  const sortTh = (state, key, label, cls = "") =>
    `<th class="${cls}" data-sort="${key}" scope="col">${label}${state.key === key ? (state.dir < 0 ? " ↓" : " ↑") : ""}</th>`;
  const cmp = (a, b) => (a > b ? 1 : a < b ? -1 : 0);

  /* ---------------- Teams board ---------------- */
  function renderBoard() {
    setTab("board");
    const rows = D.teams.map((t) => {
      const tp = teamPlayers(t.team);
      const picks = pickTotal(t);
      return { t, roster: tp.rv, prospects: tp.pv, picks, total: tp.rv + tp.pv + picks };
    });
    const k = boardSort.key;
    const val = (r) => (k === "team" ? r.t.name : k === "pts" ? r.t.pts : r[k]);
    rows.sort((a, b) => cmp(val(a), val(b)) * boardSort.dir);
    const max = Math.max(...rows.map((r) => r.total));
    const th = (key, label, cls) => sortTh(boardSort, key, label, cls);
    app.innerHTML = `
      <h1>Team value</h1>
      <p class="lede">Every team's players, prospects and draft picks, in one unit: <b>trade value</b>, the point shares (standings points) each is expected to add from today on, with each later season counted 10% less. Tap a team for its roster, prospects and picks.</p>
      <div class="tablewrap"><table>
        <thead><tr>${th("team", "Team", "l")}${th("pts", "Pts", "hide-sm")}${th("roster", "Roster", "hide-sm")}${th("prospects", "Prospects", "hide-sm")}${th("picks", "Picks 27–29")}${th("total", "Total")}<th class="hide-sm" aria-hidden="true"></th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr class="click" data-team="${r.t.team}">
            <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${r.t.w}-${r.t.l}-${r.t.otl} · ${r.t.pts} pts</span></div></td>
            <td class="num hide-sm">${r.t.pts}</td>
            <td class="num hide-sm">${fmt1(r.roster)}</td>
            <td class="num hide-sm">${fmt1(r.prospects)}</td>
            <td class="num">${fmt1(r.picks)}</td>
            <td class="num"><b>${fmt1(r.total)}</b></td>
            <td class="hide-sm"><div class="bar" aria-hidden="true"><i style="width:${(100 * r.total / max).toFixed(1)}%"></i></div></td>
          </tr>`).join("")}
        </tbody></table></div>
      <p class="small muted">Player values count a player's whole expected future, not just his current contract, because contract data isn't connected yet. Roster = current NHL roster; Prospects = the team's prospect list.</p>`;
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => {
      const key = h.dataset.sort;
      boardSort = boardSort.key === key ? { key, dir: -boardSort.dir } : { key, dir: key === "team" ? 1 : -1 };
      renderBoard();
    });
    app.querySelectorAll("tr[data-team]").forEach((r) => r.onclick = () => { location.hash = "#/team/" + r.dataset.team; });
  }

  /* ---------------- Player rows ---------------- */
  function playerRows(list, opts = {}) {
    return list.map((p) => `
      <tr class="click" data-player="${p.id}">
        ${opts.rank ? `<td class="num muted">${p.rank}</td>` : ""}
        <td class="l"><div class="teamcell"><b>${esc(p.name)}</b><span>${POS[p.pos] || p.pos} · ${fmt1(p.age)}${opts.team ? " · " + p.team : ""}${p.status === "prospect" ? " · prospect" : ""}</span></div></td>
        <td class="num hide-sm">${p.gp}</td>
        <td class="num hide-sm">${p.grp === "G" ? "–" : p.g + "-" + p.a}</td>
        <td class="num">${fmt1(p.ps)}</td>
        <td class="num hide-sm">${fmt1(p.proj[1])}</td>
        <td class="num"><b>${fmt1(p.value)}</b></td>
      </tr>`).join("");
  }
  const playerHead = (opts = {}) => `<thead><tr>${opts.rank ? "<th>#</th>" : ""}<th class="l">Player</th><th class="hide-sm">GP</th><th class="hide-sm">G-A</th><th>PS</th><th class="hide-sm">Next yr</th><th>Value</th></tr></thead>`;
  const wirePlayers = () => app.querySelectorAll("tr[data-player]").forEach((r) => r.onclick = () => { location.hash = "#/player/" + r.dataset.player; });

  /* ---------------- Team page ---------------- */
  function slotChart(t) {
    const W = chartW(), H = W < 500 ? 200 : 240, m = { l: 38, r: 8, t: 12, b: 34 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const ymax = Math.max(0.05, ...t.slot_dist_2027) * 1.1;
    const bw = iw / 32;
    const y = (v) => m.t + ih - (v / ymax) * ih;
    const step = ymax > 0.4 ? 0.1 : ymax > 0.2 ? 0.05 : 0.02;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chance of each 2027 first-round pick number for ${esc(t.name)}">`;
    for (let v = 0; v <= ymax + 1e-9; v += step) s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}%</text></g>`;
    t.slot_dist_2027.forEach((p, i) => {
      const x = m.l + i * bw + 1, h = Math.max(0, m.t + ih - y(p));
      if (h > 0) s += `<rect x="${x}" y="${y(p)}" width="${Math.max(1, bw - 2)}" height="${h}" rx="2" fill="var(--s1)"/>`;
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
    const tp = teamPlayers(abbr);
    const mine = D.picks.filter((p) => p.owner === abbr);
    const owedAway = D.picks.filter((p) => p.original === abbr && p.owner !== abbr);
    const top3 = t.slot_dist_2027.slice(0, 3).reduce((a, b) => a + b, 0);
    const pickRow = (p) => `
      <tr>
        <td class="l">${roundName(p.round)}</td>
        <td class="l">${p.original === abbr ? "Own" : esc(tname(p.original))}${p.prob < 0.995 ? `<span class="pill">conditional</span>` : ""}</td>
        <td class="num">${pctSmart(p.prob)}</td>
        <td class="num hide-sm">${fmt1(p.avg_overall)}</td>
        <td class="num"><b>${fmt1(p.value)}</b></td>
      </tr>${p.note && (p.traded || p.prob < 0.995) ? `<tr><td></td><td class="note" colspan="4">${esc(p.note)}</td></tr>` : ""}`;
    const yearTable = (y) => {
      const rows = mine.filter((p) => p.year === y).sort((a, b) => a.round - b.round || b.value - a.value);
      const sum = rows.reduce((a, p) => a + p.value, 0);
      return `<h3>${y} <span class="muted small">· ${fmt1(sum)}</span></h3>
        <div class="tablewrap"><table>
          <thead><tr><th class="l">Round</th><th class="l">Pick from</th><th>Chance</th><th class="hide-sm">Avg. pick no.</th><th>Value</th></tr></thead>
          <tbody>${rows.length ? rows.map(pickRow).join("") : `<tr><td class="l muted" colspan="5">No picks in this draft.</td></tr>`}</tbody>
        </table></div>`;
    };
    const picksV = pickTotal(t);
    app.innerHTML = `
      <a class="back" href="#/">← All teams</a>
      <h1>${esc(t.name)}</h1>
      <div class="stats">
        <div class="stat"><div class="k">Record</div><div class="v">${t.w}-${t.l}-${t.otl}</div><div class="s">${t.pts} pts in ${t.gp} games · proj. ${fmt1(t.proj_pts)}</div></div>
        <div class="stat"><div class="k">Makes playoffs</div><div class="v">${pctSmart(t.playoff_prob)}</div><div class="s">of simulated seasons</div></div>
        <div class="stat"><div class="k">Roster value</div><div class="v">${fmt1(tp.rv)}</div><div class="s">${tp.ros.length} players</div></div>
        <div class="stat"><div class="k">Prospect value</div><div class="v">${fmt1(tp.pv)}</div><div class="s">${tp.pro.length} prospects</div></div>
        <div class="stat"><div class="k">Pick value, 2027–29</div><div class="v">${fmt1(picksV)}</div><div class="s">own 2027 1st: avg. pick ${fmt1(t.exp_slot_2027)}</div></div>
      </div>
      <h2>Roster</h2>
      <div class="tablewrap"><table>${playerHead()}<tbody>${playerRows(tp.ros.slice().sort((a, b) => b.value - a.value))}</tbody></table></div>
      <h2>Prospects</h2>
      <div class="tablewrap"><table>${playerHead()}<tbody>${tp.pro.length ? playerRows(tp.pro.slice().sort((a, b) => b.value - a.value)) : `<tr><td class="l muted" colspan="7">No prospects listed.</td></tr>`}</tbody></table></div>
      <h2>Draft picks</h2>
      <div class="card">
        <div class="muted small">Where this team's own 2027 first-round pick lands across ${D.sims.toLocaleString()} simulated seasons (lottery included). #1 pick ${pctSmart(t.first_pick_prob)} · top 3 ${pctSmart(top3)}</div>
        <div class="chart" id="slotchart">${slotChart(t)}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th>Pick</th><th>Chance</th></tr></thead><tbody>
          ${t.slot_dist_2027.map((p, i) => p > 0 ? `<tr><td class="num">${i + 1}</td><td class="num">${pct(p, 1)}</td></tr>` : "").join("")}
          </tbody></table></div></details>
      </div>
      ${[2027, 2028, 2029].map(yearTable).join("")}
      ${owedAway.length ? `<h3>Their picks owned by other teams</h3>
        <div class="tablewrap"><table><thead><tr><th class="l">Year</th><th class="l">Round</th><th class="l">Owner</th><th>Chance</th><th>Value</th></tr></thead><tbody>
        ${owedAway.sort((a, b) => a.year - b.year || a.round - b.round).map((p) => `<tr><td class="l">${p.year}</td><td class="l">${roundName(p.round)}</td><td class="l">${esc(tname(p.owner))}</td><td class="num">${pctSmart(p.prob)}</td><td class="num">${fmt1(p.value)}</td></tr>`).join("")}
        </tbody></table></div>` : ""}
      <p class="small muted">PS = point shares so far this season. Next yr = projected point shares in 2027–28. "Chance" is below 100% when a trade condition (such as top-10 protection) decides who gets the pick; value already accounts for it.</p>`;
    wirePlayers();
    app.querySelectorAll("#slotchart .hit").forEach((r) => {
      const i = +r.dataset.i;
      const show = (e) => showTip(e, `Pick <b>${i + 1}</b>: <b>${pct(t.slot_dist_2027[i], 1)}</b> chance<br><span class="muted">Trade value ${fmt1(D.curve[i].trade[0])}</span>`);
      r.addEventListener("pointermove", show);
      r.addEventListener("pointerdown", show);
      r.addEventListener("pointerleave", hideTip);
    });
    window.scrollTo(0, 0);
  }

  /* ---------------- Players ---------------- */
  function renderPlayers() {
    setTab("players");
    const s = plState;
    let list = PL.players.filter((p) =>
      (s.grp === "all" || p.grp === s.grp) && (s.team === "all" || p.team === s.team) &&
      (s.status === "all" || p.status === s.status) &&
      (!s.q || p.name.toLowerCase().includes(s.q.toLowerCase())));
    const shown = list.slice(0, s.n);
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-${key}="${v}" aria-pressed="${s[key] === v}">${l}</button>`).join("")}</div>`;
    const teamsSorted = D.teams.slice().sort((a, b) => cmp(a.name, b.name));
    app.innerHTML = `
      <h1>Player values</h1>
      <p class="lede">Every NHL player and prospect, ranked by trade value: the point shares he is expected to add from today on, each later season counted 10% less. Picks use the same unit, so a player worth 25 is worth about as much as a pick worth 25.</p>
      <div class="controls">
        ${seg("grp", [["all", "All"], ["F", "F"], ["D", "D"], ["G", "G"]])}
        ${seg("status", [["all", "All"], ["roster", "NHL roster"], ["prospect", "Prospects"]])}
        <select class="search" id="teamsel" aria-label="Team"><option value="all">All teams</option>${teamsSorted.map((t) => `<option value="${t.team}" ${s.team === t.team ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <input class="search" id="q" type="search" placeholder="Search player" value="${esc(s.q)}" aria-label="Search player">
      </div>
      <div class="tablewrap"><table>${playerHead({ rank: true })}<tbody>${playerRows(shown, { rank: true, team: true })}</tbody></table></div>
      ${list.length > s.n ? `<p><button class="more" id="more">Show more (${list.length - s.n} left)</button></p>` : ""}
      <p class="small muted">GP, G-A and PS are this season. Next yr = projected point shares in 2027–28. Rank is league-wide.</p>`;
    app.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.grp = b.dataset.grp; s.n = 100; renderPlayers(); });
    app.querySelectorAll("[data-status]").forEach((b) => b.onclick = () => { s.status = b.dataset.status; s.n = 100; renderPlayers(); });
    app.querySelector("#teamsel").onchange = (e) => { s.team = e.target.value; s.n = 100; renderPlayers(); };
    const q = app.querySelector("#q");
    q.oninput = () => { s.q = q.value; clearTimeout(q._t); q._t = setTimeout(() => { renderPlayers(); const n = app.querySelector("#q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
    const more = app.querySelector("#more");
    if (more) more.onclick = () => { s.n += 100; renderPlayers(); };
    wirePlayers();
  }

  function projChart(p) {
    const labels = ["Rest of 26–27", "27–28", "28–29", "29–30", "30–31", "31–32"];
    const vals = p.proj;
    const W = chartW(), H = W < 500 ? 200 : 230, m = { l: 34, r: 8, t: 18, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const ymax = Math.max(2, ...vals) * 1.15;
    const step = ymax > 12 ? 4 : ymax > 6 ? 2 : 1;
    const y = (v) => m.t + ih - (v / ymax) * ih;
    const bw = iw / vals.length;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Projected point shares by season for ${esc(p.name)}">`;
    for (let v = 0; v <= ymax; v += step) s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text></g>`;
    vals.forEach((v, i) => {
      const x = m.l + i * bw + bw * 0.2, w = bw * 0.6;
      s += `<rect x="${x}" y="${y(v)}" width="${w}" height="${Math.max(0, m.t + ih - y(v))}" rx="4" fill="var(--s1)"/>`;
      s += `<text x="${x + w / 2}" y="${y(v) - 5}" text-anchor="middle" font-size="11.5" fill="var(--ink)">${fmt1(v)}</text>`;
      s += `<g class="axis"><text x="${x + w / 2}" y="${H - 10}" text-anchor="middle">${W < 500 && i === 0 ? "Rest" : labels[i]}</text></g>`;
    });
    return s + "</svg>";
  }

  function renderPlayer(id) {
    setTab("players");
    const p = PBY[id];
    if (!p) { app.innerHTML = "<p>Player not found.</p>"; return; }
    const t = team(p.team);
    const dr = p.draft && p.draft[0] ? `${p.draft[0]}, round ${p.draft[1]}, #${p.draft[2]} overall (${p.draft[3]})` : "Undrafted";
    const basis = { nhl: "his NHL results and age", blend: "a mix of his NHL games so far and what players taken around his draft slot went on to do", prospect: "what players taken around his draft slot, at the same stage, went on to do" }[p.basis];
    app.innerHTML = `
      <a class="back" href="javascript:history.back()">← Back</a>
      <h1>${esc(p.name)}</h1>
      <p class="lede">${POS[p.pos] || p.pos} · age ${fmt1(p.age)} · <a href="#/team/${p.team}">${esc(t ? t.name : p.team)}</a>${p.status === "prospect" ? " (prospect)" : ""} · Drafted: ${dr}</p>
      <div class="stats">
        <div class="stat"><div class="k">Trade value</div><div class="v">${fmt1(p.value)}</div><div class="s">#${p.rank} of ${PL.players.length}</div></div>
        <div class="stat"><div class="k">Equal to</div><div class="v" style="font-size:16px;line-height:1.3">${pickEquiv(p.value)}</div><div class="s">in trade value</div></div>
        <div class="stat"><div class="k">This season</div><div class="v">${fmt1(p.ps)}</div><div class="s">point shares in ${p.gp} GP${p.grp !== "G" && p.gp ? ` · ${p.g}G ${p.a}A` : ""}</div></div>
        <div class="stat"><div class="k">Last season</div><div class="v">${fmt1(p.ps_last)}</div><div class="s">point shares in ${p.gp_last} GP</div></div>
        <div class="stat"><div class="k">Rest of career</div><div class="v">${fmt1(p.total)}</div><div class="s">expected point shares, no discount</div></div>
      </div>
      <div class="card">
        <div class="muted small">Projected point shares by season (84-game seasons)</div>
        <div class="chart">${projChart(p)}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th class="l">Season</th><th>Projected PS</th></tr></thead><tbody>
          ${p.proj.map((v, i) => `<tr><td class="l">${i === 0 ? "Rest of 2026–27" : seasonLabel(2026 + i)}</td><td class="num">${fmt1(v)}</td></tr>`).join("")}
          </tbody></table></div></details>
      </div>
      <p class="small muted">Based on ${basis}. Projections include the chance he gets hurt, plays less or leaves the NHL, so they fall off with age. Seasons beyond 2031–32 are counted in the value but not shown.</p>`;
    window.scrollTo(0, 0);
  }

  /* ---------------- Standings & lottery ---------------- */
  function renderStandings() {
    setTab("standings");
    const rows = D.teams.map((t) => ({ t, top3: t.slot_dist_2027.slice(0, 3).reduce((a, b) => a + b, 0) }));
    const k = standSort.key;
    const val = (r) => (k === "team" ? r.t.name : k === "top3" ? r.top3 : r.t[k]);
    rows.sort((a, b) => cmp(val(a), val(b)) * standSort.dir);
    const th = (key, label, cls) => sortTh(standSort, key, label, cls);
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
    const W = chartW(), H = W < 500 ? 250 : 330, m = { l: 38, r: 14, t: 14, b: 38 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = (p) => m.l + ((p - 1) / (c.length - 1)) * iw;
    const y = (v) => m.t + ih - (v / 120) * ih;
    const path = (f) => c.map((d, i) => (i ? "L" : "M") + x(d.pick).toFixed(1) + " " + y(f(d)).toFixed(1)).join(" ");
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Career value and 2027 trade value by overall pick number">`;
    [0, 20, 40, 60, 80, 100, 120].forEach((v) => { s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text></g>`; });
    (W < 500 ? [1, 64, 128, 192, 224] : [1, 32, 64, 96, 128, 160, 192, 224]).forEach((p) => { s += `<g class="axis"><text x="${x(p)}" y="${H - 20}" text-anchor="middle">${p}</text></g>`; });
    s += `<g class="axis"><text x="${m.l + iw / 2}" y="${H - 4}" text-anchor="middle">Overall pick number (rounds of 32)</text></g>`;
    s += `<path d="${path((d) => d.value)}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
    s += `<path d="${path((d) => d.trade[0])}" fill="none" stroke="var(--s2)" stroke-width="2"/>`;
    s += `<text x="${x(1) + 10}" y="${y(c[0].value) + 4}" font-size="11.5" fill="var(--ink)">Career value: ${fmt1(c[0].value)}</text>`;
    s += `<text x="${x(1) + 10}" y="${y(c[0].trade[0]) + 4}" font-size="11.5" fill="var(--ink)">2027 trade value: ${fmt1(c[0].trade[0])}</text>`;
    s += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--ink-2)" stroke-dasharray="3 3" visibility="hidden"/>`;
    s += `<circle id="xd1" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<circle id="xd2" r="5" fill="var(--s2)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect id="ov" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg>`;
    app.innerHTML = `
      <h1>What each pick is worth</h1>
      <p class="lede"><b>Career value</b> is the expected career point shares of the player taken at each pick, from the regression in "When Losing Pays" (all 3,768 players drafted 2000–2015). <b>Trade value</b> is the unit used everywhere else on this site: it spreads that career over the seasons after the draft the way past careers unfolded and counts each later season 10% less, so it can be compared with players.</p>
      <div class="legend"><span><i style="background:var(--s1)"></i>Career value</span><span><i style="background:var(--s2)"></i>2027 trade value</span></div>
      <div class="card"><div class="chart" id="valchart">${s}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th>Pick</th><th>Career</th><th>2027</th><th class="hide-sm">2028</th><th class="hide-sm">2029</th></tr></thead><tbody>
          ${c.map((d) => `<tr><td class="num">${d.pick}</td><td class="num">${fmt1(d.value)}</td><td class="num">${fmt1(d.trade[0])}</td><td class="num hide-sm">${fmt1(d.trade[1])}</td><td class="num hide-sm">${fmt1(d.trade[2])}</td></tr>`).join("")}
          </tbody></table></div></details>
      </div>`;
    const svg = app.querySelector("#valchart svg");
    const ov = svg.querySelector("#ov"), xh = svg.querySelector("#xh"), d1 = svg.querySelector("#xd1"), d2 = svg.querySelector("#xd2");
    const move = (e) => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
      const p = Math.min(c.length, Math.max(1, Math.round(1 + ((loc.x - m.l) / iw) * (c.length - 1))));
      const d = c[p - 1];
      xh.setAttribute("x1", x(p)); xh.setAttribute("x2", x(p)); xh.setAttribute("visibility", "visible");
      d1.setAttribute("cx", x(p)); d1.setAttribute("cy", y(d.value)); d1.setAttribute("visibility", "visible");
      d2.setAttribute("cx", x(p)); d2.setAttribute("cy", y(d.trade[0])); d2.setAttribute("visibility", "visible");
      showTip(e, `Pick <b>${p}</b> (round ${Math.ceil(p / 32)})<br>Career value <b>${fmt1(d.value)}</b><br>Trade value: 2027 <b>${fmt1(d.trade[0])}</b> · 2028 ${fmt1(d.trade[1])} · 2029 ${fmt1(d.trade[2])}`);
    };
    ov.addEventListener("pointermove", move);
    ov.addEventListener("pointerdown", move);
    ov.addEventListener("pointerleave", () => { hideTip(); [xh, d1, d2].forEach((el) => el.setAttribute("visibility", "hidden")); });
  }

  /* ---------------- Method ---------------- */
  function renderMethod() {
    setTab("method");
    const st = D.settings;
    app.innerHTML = `<div class="method">
      <h1>How it works</h1>
      <h2>The unit: trade value</h2>
      <p>Everything on this site is measured in <b>point shares</b>, Hockey-Reference's estimate of how many standings points a player adds to his team. A player's or pick's <b>trade value</b> is the point shares it is expected to add from today on, with each later season counted 10% less than the one before (this season counts in full). Players and picks use the same rule, so their values can be added and compared, and a trade can be judged by adding up each side.</p>
      <h2>1. Point shares</h2>
      <p>The site computes point shares for every NHL player-season since 2000–01 from the NHL's own stats, following Hockey-Reference's published method: credit for goals created on offence, for goals prevented on defence (shared by ice time and plus-minus) and in goal (by shots and goals against), converted to standings points. Checked against Hockey-Reference's career totals for 1,475 retired players, the two match closely (correlation 0.9997 or better for forwards, defencemen and goalies).</p>
      <h2>2. Player values</h2>
      <p>Each player's future seasons are projected from his last three seasons (this one included, weighted by games so far; recent seasons count more) and his age. The projection is fit on every NHL player-season from 2002–03 to 2024–25, and it predicts what really happened next, including injuries, decline and players leaving the NHL. In a test on seasons it wasn't fit on, projected 10-year totals correlated about 0.80 with what skaters actually produced (about 0.64 for goalies, who are harder to predict).</p>
      <p>Prospects with fewer than 82 NHL games are valued by what players taken in the same part of the draft went on to produce, measured at the same number of seasons after their draft, scaled to their exact pick on the draft-value curve. Young players with some NHL games get a mix of both, weighted by games played.</p>
      <h2>3. Pick values</h2>
      <p>Each overall pick has a career value from the regression in "When Losing Pays": <code>114.2 − 40.76 ln(pick) + 3.73 [ln(pick)]²</code>. Its trade value spreads that career over the seasons after the draft the way the careers of players drafted 2005–2010 actually unfolded, then applies the same 10%-per-season discount. A 2027 #1 pick is worth about ${fmt1(D.curve[0].trade[0])} in trade value; a 2027 #32 pick about ${fmt1(D.curve[31].trade[0])}.</p>
      <p>Pick numbers aren't known until the season ends, so the rest of the season is simulated ${D.sims.toLocaleString()} times (${st.remaining_games} games remain). Each team's strength is its share of goals this season, pulled toward league average as if it had also played ${st.k_regress} games at a .500 pace. Home teams get a small edge and about ${Math.round(st.p_ot * 100)}% of games go to overtime. Each simulated season sets the playoff field, plays the playoffs and draws the 2027 lottery under the current rules: two drawings, the worst team's 18.5% odds, a 10-spot limit on moving up, and no team moving up by lottery more than twice in five years. Rounds 2–7 follow reverse standings. For 2028 and 2029, each season's ranking is a noisy copy of the year before (correlation ${st.rho}), then its own lottery.</p>
      <h2>4. Who owns each pick</h2>
      <p>Traded picks are moved to their current owner using public trade records as of ${new Date(D.ownership_as_of + "T12:00:00Z").toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}. Conditional picks are settled inside each simulated season. Conditions modeled:</p>
      <ul>${D.conditions.map((c) => `<li class="small">${esc(c)}</li>`).join("")}</ul>
      <h2>Limits</h2>
      <ul>
        <li><b>No contracts yet.</b> Values count a player's whole expected future, not just the years his team controls him, and ignore salary and cap hit.</li>
        <li>Point shares reward offence and ice time. They rate high-scoring defencemen very well and can miss defensive value that doesn't show up in goals against or plus-minus.</li>
        <li>Prospect values use draft position and NHL games, not junior or college stats yet.</li>
        <li>Team strength uses this season's goals only. Pick ownership is compiled by hand; rounds 2–7 may miss very recent trades.</li>
      </ul>
      <p class="small muted">Standings as of ${new Date(D.standings_as_of).toLocaleString()}. Pick model run ${D.generated_utc}; player model run ${PL.meta.generated_utc}.</p>
    </div>`;
  }

  /* ---------------- Router ---------------- */
  function route() {
    hideTip();
    const h = location.hash || "#/";
    let m;
    if ((m = h.match(/^#\/team\/([A-Z]{3})/))) renderTeam(m[1]);
    else if ((m = h.match(/^#\/player\/(\d+)/))) renderPlayer(+m[1]);
    else if (h.startsWith("#/players")) renderPlayers();
    else if (h.startsWith("#/standings")) renderStandings();
    else if (h.startsWith("#/chart")) renderChart();
    else if (h.startsWith("#/method")) renderMethod();
    else renderBoard();
  }

  Promise.all([
    fetch("data/picks.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/players.json", { cache: "no-cache" }).then((r) => r.json()),
  ]).then(([d, pl]) => {
    D = d; PL = pl;
    PBY = Object.fromEntries(pl.players.map((p) => [p.id, p]));
    const when = new Date(d.standings_as_of);
    document.getElementById("updated").textContent = "Updated " + when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    window.addEventListener("hashchange", route);
    document.addEventListener("scroll", hideTip, { passive: true });
    let lastW = window.innerWidth, rt = null;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40) { lastW = window.innerWidth; route(); } }, 200); });
    route();
  }).catch(() => { app.innerHTML = "<p>Couldn't load the data. Try refreshing.</p>"; });
})();
