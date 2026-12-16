/* NHL GM tools — front end. Reads data/picks.json (pipeline/picks.py) and
   data/players.json (pipeline/players.py). All values are trade value in
   point shares: what a player or pick is expected to add from now on, with
   each later season counted 10% less. */
(function () {
  "use strict";
  const app = document.getElementById("app");
  const tip = document.getElementById("tip");
  let D = null, PL = null, PBY = null, TR = [], LN = null, TST = null;
  let boardSort = { key: "total", dir: -1 };
  let standSort = { key: "proj_pts", dir: -1 };
  let plState = { grp: "all", team: "all", status: "all", view: "main", q: "", n: 100, sort: "value", dir: -1 };
  let teamView = "main", standView = "odds";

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
    const oth = PL.players.filter((p) => p.team === abbr && p.status === "other");
    const sum = (a) => a.reduce((s, p) => s + p.value, 0);
    return { ros, pro, oth, rv: sum(ros), pv: sum(pro), ov: sum(oth) };
  }

  /* ---- team types: how much each season counts ---- */
  const MODES = {
    win: { label: "Win now", short: "Win now", w: (n) => Math.pow(0.7, n), desc: "this season counts in full, next season 70%, and each later season 70% of the one before" },
    bal: { label: "Balanced", short: "Balanced", w: (n) => Math.pow(0.9, n), desc: "each later season counts 10% less than the one before (the site's standard value)" },
    reb: { label: "Rebuilding", short: "Rebuild", w: (n) => (n === 0 ? 0.4 : Math.pow(0.97, n)), desc: "this season counts only 40%, and each later season counts 3% less than the one before" },
  };
  const autoMode = (abbr) => { const t = team(abbr); return !t ? "bal" : t.playoff_prob >= 0.6 ? "win" : t.playoff_prob <= 0.25 ? "reb" : "bal"; };
  // trade value for a team type: each season's expected production (half once he can leave as a UFA)
  // plus what his contract saves or costs that season, weighted by the team type
  const UFA_KEEP = () => (PL.meta.contracts && PL.meta.contracts.ufa_keep != null ? PL.meta.contracts.ufa_keep : 0.5);
  const pVal = (p, mode) => {
    if (mode === "bal") return p.value;
    const cs = p.cs || [], n = Math.max(p.s.length, cs.length), cf = p.ctlf != null ? p.ctlf : 99, k = p.ctlw != null ? p.ctlw : UFA_KEEP();
    let a = 0;
    for (let i = 0; i < n; i++) a += MODES[mode].w(i) * ((p.s[i] || 0) * (i >= cf ? k : 1) + (cs[i] || 0));
    return a;
  };
  let PF = null;                      // pick factor tables: PF[mode][year][pick]
  let AV = null;                      // GM mode: each asset's value by team type
  function buildPickFactors() {
    const tm = D.timing, scale = tm.season_games / 82;
    PF = {};
    for (const mode of Object.keys(MODES)) {
      PF[mode] = {};
      for (const y of [0, 1, 2].map((i) => tm.first_draft + i)) {
        const mids = [], facs = [];
        tm.tiers.forEach(([a, b], i) => {
          mids.push(Math.log(Math.sqrt(a * Math.min(b, 234))));
          facs.push(tm.shares[i].reduce((acc, x, j) => acc + x * MODES[mode].w(j + 1 + y - tm.first_draft), 0));
        });
        const arr = [0];
        for (let p = 1; p <= 224; p++) {
          const lp = Math.log(p);
          let f;
          if (lp <= mids[0]) f = facs[0];
          else if (lp >= mids[mids.length - 1]) f = facs[facs.length - 1];
          else { let i = 0; while (lp > mids[i + 1]) i++; const t = (lp - mids[i]) / (mids[i + 1] - mids[i]); f = facs[i] * (1 - t) + facs[i + 1] * t; }
          arr.push(f * scale);
        }
        PF[mode][y] = arr;
      }
    }
  }
  const rowVal = (r, mode) => {
    if (mode === "bal") return r.value;
    const p = Math.min(224, Math.max(1, Math.round(r.avg_overall)));
    return r.value * PF[mode][r.year][p] / PF.bal[r.year][p];
  };
  const pickKey = (r) => `${r.year}-${r.round}-${r.original}`;
  function teamPickAssets(abbr) {
    const g = {};
    D.picks.filter((r) => r.owner === abbr).forEach((r) => { (g[pickKey(r)] = g[pickKey(r)] || []).push(r); });
    return Object.entries(g).map(([k, rows]) => {
      const r0 = rows[0];
      const prob = rows.reduce((a, r) => a + r.prob, 0);
      return { kind: "k", id: k, rows, year: r0.year, round: r0.round, original: r0.original, prob,
        label: `${r0.year} ${roundName(r0.round)}${r0.original === abbr ? "" : " (" + r0.original + ")"}`,
        sub: prob < 0.995 ? `conditional · ${pctSmart(prob)} chance` : `avg. pick ${fmt1(r0.avg_overall)}`,
        val: (mode) => rows.reduce((a, r) => a + rowVal(r, mode), 0) };
    }).sort((a, b) => a.year - b.year || a.round - b.round);
  }
  function playerAsset(p) {
    return { kind: "p", id: String(p.id), label: p.name, sub: `${POS[p.pos] || p.pos} · ${fmt1(p.age)}${p.status === "prospect" ? " · prospect" : p.status === "other" ? " · minors/injured" : ""}`, val: (mode) => pVal(p, mode) };
  }
  function teamAssets(abbr) {
    const pl = PL.players.filter((p) => p.team === abbr).sort((a, b) => b.value - a.value).map(playerAsset);
    return pl.concat(teamPickAssets(abbr));
  }
  /* Quality over quantity: on each side the best piece counts in full, the
     2nd 80%, the 3rd 65%, the 4th 55%, then 50%, 45%... so a pile of small
     pieces can't add up to a star. */
  const QW = [1, 0.8, 0.65, 0.55, 0.5];
  const packageValue = (vals) => {
    // bad contracts (negative value) count in full: taking one on is a real cost
    const pos = vals.filter((v) => v > 0).sort((a, b) => b - a), neg = vals.filter((v) => v <= 0);
    return pos.reduce((acc, v, i) => acc + v * (QW[i] != null ? QW[i] : Math.max(0.3, 0.5 - 0.05 * (i - 4))), 0) + neg.reduce((a, v) => a + v, 0);
  };
  const GRADES = [[0.30, "A+", "Big win"], [0.15, "A", "Win"], [0.05, "B+", "Slight win"], [-0.05, "B", "Fair"], [-0.15, "C", "Slight loss"], [-0.30, "D", "Loss"], [-Infinity, "F", "Big loss"]];
  function grade(gets, gives) {
    const r = (gets - gives) / (Math.max(Math.abs(gets), Math.abs(gives)) + 10);   // +10 keeps small trades from swinging to extremes
    const g = GRADES.find(([t]) => r >= t);
    return { letter: g[1], word: g[2], r };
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
      return { t, roster: tp.rv, prospects: tp.pv, other: tp.ov, picks, total: tp.rv + tp.pv + tp.ov + picks, ...(() => { if (!PL.meta.contracts) return { cap: 0, cap2: 0 }; const c = teamCap(t.team); return { cap: c.space, cap2: c.capNext - c.next, unk: c.unknown }; })() };
    });
    const k = boardSort.key;
    const val = (r) => (k === "team" ? r.t.name : k === "pts" ? r.t.pts : r[k]);
    rows.sort((a, b) => cmp(val(a), val(b)) * boardSort.dir);
    const max = Math.max(...rows.map((r) => r.total));
    const th = (key, label, cls) => sortTh(boardSort, key, label, cls);
    let prevB, rB = 0;
    rows.forEach((r, i) => { const v = val(r); if (rB === 0 || v !== prevB) rB = i + 1; prevB = v; r.rk = k === "team" ? i + 1 : rB; });
    app.innerHTML = `
      <h1>Team value</h1>
      <p class="lede">Every team's players, prospects and draft picks, in one unit: <b>trade value</b>, the point shares (standings points) each is expected to add from today on above what a call-up from the minors would, with each later season counted 10% less. Tap a team for its roster, prospects and picks.</p>
      <div class="tablewrap"><table>
        <thead><tr><th class="num" title="Rank in the sorted column">#</th>${th("team", "Team", "l")}${th("pts", "Pts", "hide-sm")}${th("roster", "Roster", "hide-sm")}${th("prospects", "Prospects", "hide-sm")}${th("other", "Other", "hide-sm")}${th("picks", "Picks 27–29")}${th("total", "Total")}${PL.meta.contracts ? th("cap", "Cap space", "hide-sm") + th("cap2", "Space 27–28", "hide-sm") : ""}<th class="hide-sm" aria-hidden="true"></th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr class="click" data-team="${r.t.team}">
            <td class="num muted">${r.rk}</td>
            <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${r.t.w}-${r.t.l}-${r.t.otl} · ${r.t.pts} pts</span></div></td>
            <td class="num hide-sm">${r.t.pts}</td>
            <td class="num hide-sm">${fmt1(r.roster)}</td>
            <td class="num hide-sm">${fmt1(r.prospects)}</td>
            <td class="num hide-sm">${fmt1(r.other)}</td>
            <td class="num">${fmt1(r.picks)}</td>
            <td class="num"><b>${fmt1(r.total)}</b></td>
            ${PL.meta.contracts ? `<td class="num hide-sm">${money(r.cap)}</td><td class="num hide-sm" ${r.unk ? `title="${r.unk} roster player${r.unk === 1 ? "'s" : "s'"} contract length not found yet, so not counted"` : ""}>${money(r.cap2)}${r.unk >= 3 ? "*" : ""}</td>` : ""}
            <td class="hide-sm"><div class="bar" aria-hidden="true"><i style="width:${(100 * r.total / max).toFixed(1)}%"></i></div></td>
          </tr>`).join("")}
        </tbody></table></div>
      <p class="small muted">Player values count contracts: a cheap deal adds value, an expensive one takes it away, and seasons after a player can leave as a free agent count half. Cap space is shown beside value but not added to it (see Method). Cap space = this season's cap minus the 23 most-used players' cap hits; Space 27–28 = next season's $${(PL.meta.contracts ? PL.meta.contracts.cap["2027"] : 113.5).toFixed(1)}M cap minus deals already signed for it. Both are estimates until every cap hit is confirmed; * = three or more roster players whose contract length isn't found yet, so next season's room is overstated. Roster = current NHL roster. Prospects = the team's prospect list plus unsigned draft picks it holds. Other = players in the minors or on injured reserve who played in the NHL recently.</p>`;
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => {
      const key = h.dataset.sort;
      boardSort = boardSort.key === key ? { key, dir: -boardSort.dir } : { key, dir: key === "team" ? 1 : -1 };
      renderBoard();
    });
    app.querySelectorAll("tr[data-team]").forEach((r) => r.onclick = () => { location.hash = "#/team/" + r.dataset.team; });
  }

  /* ---------------- Sortable player tables ---------------- */
  const mmss = (m) => (m == null ? "–" : `${Math.floor(m)}:${String(Math.round((m % 1) * 60)).padStart(2, "0")}`);
  const signed = (x) => (x == null ? "–" : x > 0 ? "+" + x : String(x));
  const dash = (f) => (v) => (v == null ? "–" : f(v));
  const int = (v) => (v == null ? "–" : String(v));
  const nextYr = (p) => p.s[1] || 0;
  const money = (v) => (v == null ? "–" : (v < 0 ? "−$" : "$") + Math.abs(v).toFixed(Math.abs(v) >= 10 ? 1 : 2) + "M");
  const aavCell = (p) => (p.aav == null ? null : p.aav);
  const expCell = (p) => (p.exp ? `${p.exp} ${p.fa || ""}` : "–");
  const CAP_NOW = () => (PL.meta.contracts && PL.meta.contracts.cap ? PL.meta.contracts.cap["2026"] : 104);
  const COLS = {
    sk: [
      { k: "value", l: "Value", f: fmt1, bold: true, t: "Trade value: on-ice value plus what his contract and term add or take away" },
      { k: "pvalue", l: "On-ice", f: fmt1, t: "On-ice value: what he's expected to produce from today on, before his contract" },
      { k: "cval", l: "Contract", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)), t: "What his contract and term add to or take from his trade value" },
      { k: "age", l: "Age", f: fmt1 },
      { k: "gp", l: "GP", f: int }, { k: "g", l: "G", f: int }, { k: "a", l: "A", f: int }, { k: "pts", l: "P", f: int },
      { k: "pm", l: "+/-", f: signed }, { k: "pim", l: "PIM", f: int }, { k: "sog", l: "SOG", f: int }, { k: "ppp", l: "PPP", f: int },
      { k: "toi", l: "TOI", f: mmss, t: "Average time on ice" },
      { k: "ps", l: "PS", f: fmt1, t: "Point shares this season" },
      { k: "next", l: "Next yr", f: fmt1, get: nextYr, t: "Projected point shares above replacement in 2027–28" },
      { k: "cgp", l: "Car GP", f: int }, { k: "cp", l: "Car P", f: int }, { k: "cps", l: "Car PS", f: fmt1, t: "Career point shares (since 2000–01)" },
      { k: "xoff", l: "Off xG", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(2)), t: "Offensive impact at 5-on-5: expected goals for per 60 minutes above average, with linemates and opponents accounted for (last 3 seasons). Counted in his value." },
      { k: "xdef", l: "Def xG", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(2)), t: "Defensive impact at 5-on-5: expected goals against prevented per 60 minutes, with linemates and opponents accounted for (last 3 seasons). Counted in his value." },
      { k: "sqv", l: "SQ adj", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)), t: "How much 5-on-5 shot quality changed his on-ice value compared with point shares alone" },
      { k: "aav", l: "Cap hit", f: (v) => money(v), t: "Cap hit (average annual value); * = estimated. His page shows the source." , get: aavCell, star: true },
      { k: "yl", l: "Yrs", f: int, t: "Seasons left on the contract, this one included" },
      { k: "exp", l: "Expires", f: (v, p) => expCell(p), t: "Summer the contract ends, and UFA or RFA then" },
      { k: "fair", l: "Fair", f: (v) => money(v), t: "Fair cap hit today for his projected value" },
      { k: "surplus", l: "Surplus", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)), t: "Value minus cost over the rest of the contract, $M (discounted)" },
    ],
    g: [
      { k: "value", l: "Value", f: fmt1, bold: true, t: "Trade value: on-ice value plus what his contract and term add or take away" },
      { k: "pvalue", l: "On-ice", f: fmt1, t: "On-ice value: what he's expected to produce from today on, before his contract" },
      { k: "cval", l: "Contract", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)), t: "What his contract and term add to or take from his trade value" },
      { k: "age", l: "Age", f: fmt1 },
      { k: "gp", l: "GP", f: int }, { k: "w", l: "W", f: int }, { k: "l", l: "L", f: int }, { k: "otl", l: "OTL", f: int },
      { k: "sv", l: "SV%", f: dash((v) => v.toFixed(3).replace(/^0/, "")) }, { k: "gaa", l: "GAA", f: dash((v) => v.toFixed(2)) }, { k: "so", l: "SO", f: int },
      { k: "gt", l: "Quality", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)), t: "Projected save % above league average, in goals per 1,000 shots" },
      { k: "gsh", l: "Proj shots", f: int, t: "Projected shots faced in 2027–28" },
      { k: "ps", l: "PS", f: fmt1, t: "Point shares this season" },
      { k: "next", l: "Next yr", f: fmt1, get: nextYr, t: "Projected point shares above replacement in 2027–28" },
      { k: "cgp", l: "Car GP", f: int }, { k: "cw", l: "Car W", f: int }, { k: "cps", l: "Car PS", f: fmt1, t: "Career point shares (since 2000–01)" },
      { k: "aav", l: "Cap hit", f: (v) => money(v), get: aavCell, star: true }, { k: "yl", l: "Yrs", f: int },
      { k: "exp", l: "Expires", f: (v, p) => expCell(p) }, { k: "fair", l: "Fair", f: (v) => money(v) },
      { k: "surplus", l: "Surplus", f: dash((v) => (v > 0 ? "+" : "") + v.toFixed(1)) },
    ],
  };
  /* "More stats" view: faceoffs, physical play, special-teams ice time and shootouts.
     Rates need a minimum (need) to be ranked; below it they show in grey and sort last. */
  const plus1 = dash((v) => (v > 0.049 ? "+" : "") + (Math.abs(v) < 0.05 ? "0.0" : v.toFixed(1)));
  const foQual = () => Math.ceil(teamGames() * 3), SO_QUAL = 3;
  const ratio = (a, b) => (b ? a / b : null);
  const foNeed = (p) => p.fot >= foQual(), soNeed = (p) => p.sa >= SO_QUAL, soCarNeed = (p) => p.csa >= 10;
  const gSoNeed = (p) => p.soa >= 6, gSoCarNeed = (p) => p.csoa >= 30;
  COLS.sk2 = [
    { k: "value", l: "Value", f: fmt1, bold: true, t: "Trade value. None of the stats in this view are part of it." },
    { k: "gp", l: "GP", f: int },
    { k: "toi", l: "TOI", f: mmss }, { k: "ppt", l: "PP TOI", f: mmss }, { k: "pkt", l: "PK TOI", f: mmss },
    { k: "hit", l: "Hits", f: int }, { k: "blk", l: "Blocks", f: int }, { k: "tk", l: "TK", f: int }, { k: "gv", l: "GV", f: int },
    { k: "fow", l: "FOW", f: int }, { k: "fot", l: "FO", f: int }, { k: "fop", l: "FO%", f: dash((v) => pct(v, 1)), need: foNeed }, { k: "fog", l: "FO goals", f: plus1 },
    { k: "sg", l: "SO G", f: int }, { k: "sa", l: "SO Att", f: int }, { k: "sop", l: "SO%", f: dash((v) => pct(v)), get: (p) => ratio(p.sg, p.sa), need: soNeed },
    { k: "csg", l: "Car SO G", f: int }, { k: "csop", l: "Car SO%", f: dash((v) => pct(v)), get: (p) => ratio(p.csg, p.csa), need: soCarNeed },
  ];
  COLS.g2 = [
    { k: "value", l: "Value", f: fmt1, bold: true, t: "Trade value. Shootouts aren't part of it." },
    { k: "gp", l: "GP", f: int },
    { k: "sow", l: "SO W", f: int }, { k: "sol", l: "SO L", f: int }, { k: "sos", l: "SO saves", f: int }, { k: "soa", l: "SO shots", f: int },
    { k: "sosp", l: "SO SV%", f: dash((v) => v.toFixed(3).replace(/^0/, "")), get: (p) => ratio(p.sos, p.soa), need: gSoNeed },
    { k: "csow", l: "Car SO W", f: int }, { k: "csol", l: "Car SO L", f: int },
    { k: "csosp", l: "Car SO SV%", f: dash((v) => v.toFixed(3).replace(/^0/, "")), get: (p) => ratio(p.csos, p.csoa), need: gSoCarNeed },
  ];
  const statNote = () => `Hits, blocks, takeaways (TK) and giveaways (GV) are counted by each rink's scorers, and some count more generously than others. FO% is ranked from ${foQual()} faceoffs, shootout % from ${SO_QUAL} attempts; players below that show in grey. None of these stats are added to trade value (see Method).`;
  const SMALL_KEEP = { sk: ["value", "pts", "aav"], g: ["value", "gt", "aav"], sk2: ["hit", "blk", "pkt", "fop"], g2: ["value", "sow", "sol", "sosp"] };   // columns kept on narrow screens
  const colVal = (c, p) => (c.k === "name" ? p.name : c.get ? c.get(p) : p[c.k]);
  const rankVal = (c, p) => (c.need && !c.need(p) ? null : colVal(c, p));      // what sorting and ranks use
  function playerTable(list, sort, opts = {}) {
    const set = opts.set || "sk";
    const cols = opts.extra ? COLS[set].slice(0, 2).concat(opts.extra, COLS[set].slice(2)) : COLS[set];
    const c = sort.k === "name" ? { k: "name" } : (cols.find((x) => x.k === sort.k) || cols[0]);
    const sorted = list.slice().sort((a, b) => {
      const va = rankVal(c, a), vb = rankVal(c, b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return cmp(va, vb) * sort.dir;
    });
    // rank in the sorted column among the players shown (ties share a rank)
    const rk = new Map();
    if (c.k !== "name") {
      let prev, r = 0;
      sorted.forEach((p, i) => { const v = rankVal(c, p); if (v == null) return; if (r === 0 || v !== prev) r = i + 1; prev = v; rk.set(p.id, r); });
    }
    const rows = sorted.slice(0, opts.n || 100000);
    const small = (k) => (opts.compact && !SMALL_KEEP[set].includes(k) ? " hide-sm" : "");
    return `<div class="tablewrap stats"><table>
      <thead><tr><th class="l sticky1" data-sk="name">Player${sort.k === "name" ? (sort.dir < 0 ? " ↓" : " ↑") : ""}</th>
      ${cols.map((x) => `<th class="${small(x.k)}" data-sk="${x.k}" ${x.t ? `title="${x.t}"` : ""}>${x.l}${sort.k === x.k ? (sort.dir < 0 ? " ↓" : " ↑") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((p) => `<tr class="click" data-player="${p.id}">
        <td class="l sticky1"><div class="teamcell"><b>${esc(p.name)}</b><span>${opts.rank ? (c.k === "name" ? (p.rank ? "#" + p.rank + " · " : "") : (rk.has(p.id) ? `<b title="Rank in the sorted column among the players shown">#${rk.get(p.id)}</b> · ` : "")) : ""}${POS[p.pos] || p.pos}${opts.team ? " · " + (p.team || "–") : ""}${p.status === "prospect" ? " · prospect" : p.status === "other" ? " · minors/IR" : ""}</span></div></td>
        ${cols.map((x) => `<td class="num${small(x.k)}${x.need && !x.need(p) ? " muted" : ""}">${x.bold ? "<b>" : ""}${p.grp === "G" && set === "sk" && !["value", "pvalue", "cval", "age", "gp", "ps", "next", "cgp", "cps", "aav", "yl", "exp", "fair", "surplus", "next_aav", "fa"].includes(x.k) ? "–" : x.f(colVal(x, p), p) + (x.star && p.aav_est ? "*" : "")}${x.bold ? "</b>" : ""}</td>`).join("")}
      </tr>`).join("") || `<tr><td class="l muted" colspan="${cols.length + 2}">No players.</td></tr>`}</tbody></table></div>`;
  }
  function wireTable(sort, rerender) {
    app.querySelectorAll("th[data-sk]").forEach((h) => h.onclick = () => {
      const k = h.dataset.sk;
      if (sort.k === k) sort.dir = -sort.dir; else { sort.k = k; sort.dir = k === "name" || k === "age" || k === "gaa" ? 1 : -1; }
      rerender();
    });
    wirePlayers();
  }
  const wirePlayers = () => app.querySelectorAll("tr[data-player]").forEach((r) => r.onclick = () => { location.hash = "#/player/" + r.dataset.player; });
  const teamSort = { k: "value", dir: -1 };


  function lineupCard(abbr) {
    const L = LN && LN.teams && LN.teams[abbr];
    if (!L) return "";
    const nm = (id) => { const p = PBY[id]; return p ? p.name : (LN.names[String(id)] || "Player " + id); };
    const val = (id) => (PBY[id] ? PBY[id].value : 0);
    const last = (n) => { const parts = n.split(" "); return parts.length > 1 ? parts.slice(1).join(" ") : n; };
    const cell = (id) => `<a href="#/player/${id}" class="lp" title="${esc(nm(id))}"><b><span class="hide-sm">${esc(nm(id))}</span><span class="show-sm">${esc(last(nm(id)))}</span></b><small>${PBY[id] ? (POS[PBY[id].pos] || PBY[id].pos) + " · " + fmt1(val(id)) : ""}<span class="hide-sm">${L.toi[String(id)] ? " · " + L.toi[String(id)] + " min 5v5" : ""}</span></small></a>`;
    // each unit's expected goal impact this season (sum of "rp", goals per 82), ranked against the same slot on all 32 teams
    const rpv = (id) => (PBY[id] && PBY[id].rp != null ? PBY[id].rp : 0), unit = (ids) => ids.reduce((a, id) => a + rpv(id), 0);
    const slotAll = (kind, i) => Object.values(LN.teams).map((T) => (kind === "G" ? (T.G ? rpv(T.G) : null) : T[kind] && T[kind][i] ? unit(T[kind][i]) : null)).filter((x) => x != null);
    const slotName = { F: ["first lines", "second lines", "third lines", "fourth lines"], D: ["top pairs", "second pairs", "third pairs"], G: ["starting goalies"] };
    const rk = (kind, i, ids) => { const all = slotAll(kind, i), v = unit(ids), r = all.filter((x) => x > v).length + 1; return `<small class="lrank ${r <= 5 ? "rk-top" : ""}" title="${ordinal(r)} of ${all.length} ${slotName[kind][i] || "units"} by expected goal impact this season (${v > 0 ? "+" : ""}${fmt1(v)} goals per 82)">${ordinal(r)}</small>`; };
    const row = (label, ids, kind, i) => `<div class="lrow"><div class="ltag">${label}</div><div class="lcells c${ids.length}">${ids.map(cell).join("")}</div><div class="lval num">${fmt1(ids.reduce((a, id) => a + val(id), 0))}${rk(kind, i, ids)}</div></div>`;
    const totalOf = (T) => T.F.reduce((a, l) => a + unit(l), 0) + T.D.reduce((a, l) => a + unit(l), 0) + (T.G ? rpv(T.G) : 0);
    const totals = Object.values(LN.teams).map(totalOf), myTot = totalOf(L), totRank = totals.filter((x) => x > myTot).length + 1;
    const lastG = L.games[0];
    return `<h2>Projected lineup</h2>
      <div class="card lineup">
        <div class="small muted" style="margin-bottom:8px">From who played together at 5-on-5 in the last ${L.games.length} games (most recent ${new Date(lastG.date + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric" })} vs ${lastG.opp}). Players who didn't dress last game are left out. The number on the right is the line's total trade value.</div>
        <div class="small" style="margin-bottom:8px"><b>Whole lineup: ${ordinal(totRank)} of ${totals.length}</b> by expected goal impact this season. Each line, pair and the starting goalie is ranked against the same slot on every team (right column: trade value, then rank).</div>
        ${L.F.map((t, i) => row("L" + (i + 1), t, "F", i)).join("")}
        <div style="height:8px"></div>
        ${L.D.map((t, i) => row("D" + (i + 1), t, "D", i)).join("")}
        ${L.G ? `<div style="height:8px"></div>${row("G", [L.G], "G", 0)}` : ""}
        ${L.extra.length ? `<div class="small muted" style="margin-top:8px">Also dressed: ${L.extra.map((id) => esc(nm(id))).join(", ")}</div>` : ""}
      </div>`;
  }

  // moves a team could make with what it has: dress better players, buy out contracts that cost more than they give
  function teamMoves(abbr) {
    const L = LN && LN.teams && LN.teams[abbr], items = [];
    const rpv = (p) => (p && p.rp != null ? p.rp : 0);
    if (L) {
      const dressed = new Set([...L.F.flat(), ...L.D.flat(), L.G].filter(Boolean));
      for (const [grp, ids, word] of [["F", L.F.flat(), "forward"], ["D", L.D.flat(), "defenceman"]]) {
        const inLine = ids.map((id) => PBY[id]).filter(Boolean).sort((a, b) => rpv(a) - rpv(b));
        // only players who did play in the recent games the lineup comes from (so in and out of the lineup, not injured or away)
        const out = PL.players.filter((p) => p.team === abbr && p.status === "roster" && p.grp === grp && !dressed.has(p.id) && L.toi && L.toi[String(p.id)] != null).sort((a, b) => rpv(b) - rpv(a));
        out.slice(0, 2).forEach((p, i) => {
          const q = inLine[i];
          if (q && rpv(p) - rpv(q) >= 1.5) items.push(`Dress <a href="#/player/${p.id}">${esc(p.name)}</a> (${rpv(p) > 0 ? "+" : ""}${fmt1(rpv(p))}) over <a href="#/player/${q.id}">${esc(q.name)}</a> (${rpv(q) > 0 ? "+" : ""}${fmt1(rpv(q))}): about +${fmt1(rpv(p) - rpv(q))} goals per 82 (he's been in and out of the lineup lately).`);
        });
      }
    }
    PL.players.filter((p) => p.team === abbr && p.bo && p.bo[2] > 0).sort((a, b) => b.bo[2] - a.bo[2]).forEach((p) => items.push(`Buy out <a href="#/player/${p.id}">${esc(p.name)}</a> after the season: ${money(p.bo[0])} a season for ${p.bo[1]} seasons instead of ${money(p.aav)}, worth +${fmt1(p.bo[2])} in trade value (see Insights).`));
    const neg = PL.players.filter((p) => p.team === abbr && p.status === "roster" && p.value <= -1).sort((a, b) => a.value - b.value).slice(0, 2);
    neg.forEach((p) => items.push(`Move <a href="#/player/${p.id}">${esc(p.name)}</a>'s contract (trade value ${fmt1(p.value)}): <a href="#/finder?t=p${p.id}&o=${abbr}">see what it would cost to trade him</a>.`));
    return `<h2>Moves to consider</h2><div class="card small">${items.length ? `<ul class="alist">${items.map((x) => `<li>${x}</li>`).join("")}</ul>` : "Nothing stands out: the lineup uses its best available players and no contract is worth buying out."}
      <div class="muted" style="margin-top:6px">Goals per 82 are expected goal impact this season (the roster strength behind playoff odds). For trades that would help, use the <a href="#/finder">trade finder</a>.</div></div>`;
  }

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

  // buyouts and salary kept on traded players, for the season starting in year y
  const deadIn = (abbr, y) => { const d = PL.meta.contracts && PL.meta.contracts.dead; return (d && d[abbr] && d[abbr][y]) || 0; };
  function teamCap(abbr) {
    if (D.capRoom) { const cap = capIn(YR()), n = PL.players.filter((p) => p.team === abbr && p.status === "roster").length; return { cap, committed: cap - D.capRoom[abbr], space: D.capRoom[abbr], known: n, n, next: 0, unknown: 0, capNext: capIn(YR() + 1) }; }
    // the 23 roster players with the most games this season stand in for the
    // active roster; unknown cap hits use 93% of fair (the typical existing deal)
    const ros = PL.players.filter((p) => p.team === abbr && p.status === "roster")
      .sort((a, b) => b.gp - a.gp || b.value - a.value).slice(0, 23);
    const known = ros.filter((p) => p.aav != null && !p.aav_est);
    const hit = (p) => (p.aav != null && !p.aav_est ? p.aav : Math.max(0.85, 0.93 * (p.fair || 0.85)));
    const committed = ros.reduce((a, p) => a + hit(p), 0) + deadIn(abbr, YR()) + ((D.dead || {})[abbr] || 0);      // D.dead: salary kept on traded players in GM mode
    const next = committedIn(abbr, 2027);
    const cap = CAP_NOW();
    const unknown = PL.players.filter((p) => p.team === abbr && p.status === "roster" && !p.exp).length;   // term not found
    return { cap, committed, space: cap - committed, known: known.length, n: ros.length, next, unknown, capNext: PL.meta.contracts ? PL.meta.contracts.cap["2027"] : 113.5 };
  }

  // cap hits already signed for the season starting in year y (NHL roster, minors and injured players)
  function committedIn(abbr, y) {
    return PL.players.filter((p) => p.team === abbr && (p.status === "roster" || p.status === "other")).reduce((a, p) => {
      if (p.exp && p.exp > y) return a + (p.aav || 0);
      if (p.ext && p.exp && y >= p.exp && y < p.ext[2]) return a + (p.ext[0] || 0);
      return a;
    }, deadIn(abbr, y));
  }
  function capBySeason(abbr) {
    const caps = PL.meta.contracts ? PL.meta.contracts.cap : { 2026: 104, 2027: 113.5, 2028: 127.5, 2029: 133.875 };
    const out = [];
    for (let n = 0; n < 4; n++) {
      const y = 2026 + n, cap = caps[String(y)] || caps["2029"] * Math.pow(1.05, y - 2029);
      const used = n === 0 ? teamCap(abbr).committed : committedIn(abbr, y);
      out.push({ y, cap, used });
    }
    return out;
  }
  function capChart(abbr) {
    const d = capBySeason(abbr), W = chartW(), H = W < 500 ? 200 : 220, m = { l: 40, r: 8, t: 22, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const ymax = Math.max(...d.map((x) => Math.max(x.cap, x.used))) * 1.12;
    const y = (v) => m.t + ih - (v / ymax) * ih, bw = iw / d.length;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cap committed by season">`;
    for (let v = 0; v <= ymax; v += 25) s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">$${v}M</text></g>`;
    d.forEach((x, i) => {
      const bx = m.l + i * bw + bw * 0.22, w = bw * 0.56, room = x.cap - x.used;
      s += `<rect x="${bx}" y="${y(x.used)}" width="${w}" height="${Math.max(0, m.t + ih - y(x.used))}" rx="4" fill="var(--s1)"><title>${seasonLabel(x.y)}: ${money(x.used)} committed of ${money(x.cap)}</title></rect>`;
      s += `<line x1="${bx - 6}" x2="${bx + w + 6}" y1="${y(x.cap)}" y2="${y(x.cap)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="4 3"/>`;
      s += `<text x="${bx + w / 2}" y="${Math.min(y(x.cap), y(x.used)) - 6}" text-anchor="middle" font-size="11.5" fill="var(--ink)">${room >= 0 ? money(room) + (W < 500 ? "" : " room") : (W < 500 ? "−" + money(-room) : money(-room) + " over")}</text>`;
      s += `<g class="axis"><text x="${bx + w / 2}" y="${H - 10}" text-anchor="middle">${seasonLabel(x.y)}</text></g>`;
    });
    return s + "</svg>";
  }

  function renderTeam(abbr, keepScroll) {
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
        ${TST && TST[abbr] && TST[abbr].roster_gd82 != null ? (() => { const v = TST[abbr].roster_gd82, rk = Object.values(TST).filter((x) => x.roster_gd82 > v).length + 1; return `<div class="stat"><div class="k" title="Expected goal differential per 82 games from the current roster: players' projections plus 5-on-5 shot quality">Roster strength</div><div class="v">${v > 0 ? "+" : ""}${Math.round(v)}</div><div class="s">goals per 82 vs. average · ${ordinal(rk)} of 32</div></div>`; })() : ""}
        <div class="stat"><div class="k">Roster value</div><div class="v">${fmt1(tp.rv)}</div><div class="s">${tp.ros.length} players</div></div>
        <div class="stat"><div class="k">Prospect value</div><div class="v">${fmt1(tp.pv)}</div><div class="s">${tp.pro.length} prospects</div></div>
        ${PL.meta.contracts ? (() => { const c = teamCap(abbr); return `<div class="stat"><div class="k">Cap space (est.)</div><div class="v">${money(c.space)}</div><div class="s">${money(c.committed)} of ${money(c.cap)} for the ${c.n} most-used players${deadIn(abbr, YR()) ? ` and ${money(deadIn(abbr, YR()))} of buyouts and kept salary` : ""} · ${c.known} cap hits known, rest estimated</div></div>
        <div class="stat"><div class="k">Committed 2027–28</div><div class="v">${money(c.next)}</div><div class="s">known contracts only, of a ${money(c.capNext)} cap</div></div>`; })() : ""}
        <div class="stat"><div class="k">Team type (auto)</div><div class="v" style="font-size:18px">${MODES[autoMode(abbr)].label}</div><div class="s">from playoff odds; used for trade grades</div></div>
        <div class="stat"><div class="k">Pick value, 2027–29</div><div class="v">${fmt1(picksV)}</div><div class="s">own 2027 1st: avg. pick ${fmt1(t.exp_slot_2027)}</div></div>
      </div>
      ${teamRanks(abbr)}
      ${PL.meta.contracts ? `<h2>Cap by season</h2><div class="card"><div class="small muted">Blue = cap hits already signed for each season; dashed line = the cap. This season uses the 23 most-used players; later seasons count only deals already signed, so the room shrinks as players are re-signed.</div><div class="chart">${capChart(abbr)}</div></div>` : ""}
      ${lineupCard(abbr)}${teamMoves(abbr)}
      <h2 id="roster">Roster</h2>
      <div class="controls"><div class="seg" role="group" aria-label="Stats shown">${[["main", "Main stats"], ["more", "Faceoffs, hits, PP/PK, shootouts"]].map(([v, l]) => `<button data-tview="${v}" aria-pressed="${teamView === v}">${l}</button>`).join("")}</div></div>
      ${playerTable(tp.ros.filter((p) => p.grp !== "G"), teamSort, { compact: true, set: teamView === "more" ? "sk2" : "sk" })}
      <h3>Goalies</h3>
      ${playerTable(tp.ros.filter((p) => p.grp === "G"), teamSort.k in { value: 1, age: 1, gp: 1, ps: 1, next: 1, cgp: 1, cps: 1, name: 1 } ? teamSort : { k: "value", dir: -1 }, { compact: true, set: teamView === "more" ? "g2" : "g" })}
      ${teamView === "more" ? `<p class="small muted">${statNote()}</p>` : ""}
      <p><a class="btn" href="#/trade?a=${abbr}">Build a trade with ${esc(t.name)}</a></p>
      <h2>Prospects</h2>
      ${playerTable(tp.pro, { k: "value", dir: -1 }, { compact: true })}
      ${tp.oth.length ? `<h2>Others in the organization</h2><p class="small muted">In the minors or on injured reserve, with recent NHL games. ${fmt1(tp.ov)} in total.</p>
      ${playerTable(tp.oth, { k: "value", dir: -1 }, { compact: true })}` : ""}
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
      <p class="small muted">PS = point shares so far this season. Next yr = projected point shares above replacement in 2027–28. Tap a column to sort the roster. "Chance" is below 100% when a trade condition (such as top-10 protection) decides who gets the pick; value already accounts for it.</p>`;
    wireTable(teamSort, () => renderTeam(abbr, true));
    app.querySelectorAll("[data-tview]").forEach((b) => b.onclick = () => { teamView = b.dataset.tview; if (!COLS[teamView === "more" ? "sk2" : "sk"].some((c) => c.k === teamSort.k) && teamSort.k !== "name") { teamSort.k = "value"; teamSort.dir = -1; } renderTeam(abbr, true); });
    app.querySelectorAll("#slotchart .hit").forEach((r) => {
      const i = +r.dataset.i;
      const show = (e) => showTip(e, `Pick <b>${i + 1}</b>: <b>${pct(t.slot_dist_2027[i], 1)}</b> chance<br><span class="muted">Trade value ${fmt1(D.curve[i].trade[0])}</span>`);
      r.addEventListener("pointermove", show);
      r.addEventListener("pointerdown", show);
      r.addEventListener("pointerleave", hideTip);
    });
    if (!keepScroll) window.scrollTo(0, 0);
  }

  /* ---------------- Players ---------------- */
  const plSort = { k: "value", dir: -1 };
  function renderPlayers() {
    setTab("players");
    const s = plState;
    let list = PL.players.filter((p) =>
      (s.grp === "all" ? true : s.grp === "S" ? p.grp !== "G" : p.grp === s.grp) && (s.team === "all" || p.team === s.team) &&
      (s.status === "all" ? p.status !== "other" && p.status !== "fa" : s.status === "fa" ? p.exp === 2027 && !p.ext && p.status !== "fa" : p.status === s.status) &&
      (!s.q || p.name.toLowerCase().includes(s.q.toLowerCase())));
    const more2 = s.view === "more";
    const set = (s.grp === "G" ? "g" : "sk") + (more2 ? "2" : "");
    if (!COLS[set].some((c) => c.k === plSort.k) && plSort.k !== "name") { plSort.k = "value"; plSort.dir = -1; }
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-${key}="${v}" aria-pressed="${s[key] === v}">${l}</button>`).join("")}</div>`;
    const teamsSorted = D.teams.slice().sort((a, b) => cmp(a.name, b.name));
    app.innerHTML = `
      <h1>Players</h1>
      <p class="lede">Every NHL player and prospect with this season's stats, career totals and trade value (point shares above a call-up's level that he is expected to add from today on, each later season counted 10% less). Tap any column to sort; tap a player for his page.</p>
      <div class="controls">
        ${seg("grp", [["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]])}
        ${seg("status", [["all", "All"], ["roster", "NHL roster"], ["prospect", "Prospects"], ["other", "Minors/IR"], ["fa", "Free agents 2027"]])}
        ${seg("view", [["main", "Main stats"], ["more", s.grp === "G" ? "Shootouts" : "Faceoffs, hits, PP/PK, shootouts"]])}
        <select class="search" id="teamsel" aria-label="Team"><option value="all">All teams</option>${teamsSorted.map((t) => `<option value="${t.team}" ${s.team === t.team ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <input class="search" id="q" type="search" placeholder="Search player" value="${esc(s.q)}" aria-label="Search player">
      </div>
      <p class="small muted" style="margin:0 0 6px">${list.length} players · swipe the table sideways for more stats</p>
      ${s.status === "fa" ? `<p class="small muted" style="margin:0 0 6px">Contracts that end next summer. "Next" is the cap hit his projected value would earn on the 2027–28 cap ($${(PL.meta.contracts ? PL.meta.contracts.cap["2027"] : 113.5).toFixed(1)}M). RFAs usually sign for less than that.</p>` : ""}
      ${playerTable(list, plSort, { rank: true, team: true, set, n: s.n, extra: s.status === "fa" && !more2 ? [{ k: "next_aav", l: "Next", f: (v) => money(v), t: "Projected next cap hit" }] : null })}
      ${list.length > s.n ? `<p><button class="more" id="more">Show more (${list.length - s.n} left)</button></p>` : ""}
      ${more2 ? `<p class="small muted">${statNote()} FO goals = estimated goals gained or lost on faceoffs; shootout goals don't count in a player's season goals.</p>` : ""}<p class="small muted">Stats are this regular season unless marked Car (career). PS = point shares (Hockey-Reference's method). Next yr = projected point shares above replacement in 2027–28. Contracts: checked by hand for the top players, otherwise from the team announcements Wikipedia cites or Wikipedia itself; * = cap hit not found, so estimated. Each player's page names the source. Fair = the cap hit his projected value would earn on today's market. Surplus = fair minus actual over the rest of the deal.</p>`;
    app.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.grp = b.dataset.grp; s.n = 100; renderPlayers(); });
    app.querySelectorAll("[data-status]").forEach((b) => b.onclick = () => { s.status = b.dataset.status; s.n = 100; renderPlayers(); });
    app.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { s.view = b.dataset.view; renderPlayers(); });
    app.querySelector("#teamsel").onchange = (e) => { s.team = e.target.value; s.n = 100; renderPlayers(); };
    const q = app.querySelector("#q");
    q.oninput = () => { s.q = q.value; clearTimeout(q._t); q._t = setTimeout(() => { renderPlayers(); const n = app.querySelector("#q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
    const more = app.querySelector("#more");
    if (more) more.onclick = () => { s.n += 100; renderPlayers(); };
    wireTable(plSort, renderPlayers);
  }

  function projChart(p) {
    const labels = ["Rest of 26–27", "27–28", "28–29", "29–30", "30–31", "31–32"];
    const vals = [0, 1, 2, 3, 4, 5].map((i) => p.s[i] || 0);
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

  /* ---------------- Ranks ---------------- */
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"));
  // rank of v among values (higher is better unless asc); ties share a rank
  function rankOf(vals, v, asc) {
    const ok = vals.filter((x) => x != null && Number.isFinite(x));
    if (v == null || !Number.isFinite(v)) return null;
    return { r: ok.filter((x) => (asc ? x < v : x > v)).length + 1, n: ok.length, tie: ok.filter((x) => x === v).length > 1 };
  }
  const rankTxt = (o) => (o ? `<span class="${o.r <= 10 ? "rk-top" : ""}">${o.tie ? "T-" : ""}${ordinal(o.r)}</span><span class="muted hide-sm"> of ${o.n}</span>` : "–");
  const teamGames = () => Math.max(...D.teams.map((t) => t.gp || 0));
  function playerRanks(p) {
    const G = p.grp === "G", grpName = { F: "forwards", D: "defensemen", G: "goalies" }[p.grp];
    const qual = Math.ceil(teamGames() * (G ? 0.3 : 1 / 3));
    const pop = PL.players.filter((x) => (G ? x.grp === "G" : x.grp !== "G"));
    const sea = pop.filter((x) => x.gp > 0), same = (xs) => xs.filter((x) => x.grp === p.grp);
    const sg = (v, d) => (v > 0 ? "+" : "") + v.toFixed(d);
    const rows = [];
    // [section, label, value text, key, population, asc, qualified-only]
    const add = (sec, label, key, fmt, list, asc, need) => {
      const v = p[key];
      if (v == null || (need && !need(p))) return rows.push([sec, label, v == null ? "–" : fmt(v), null, null]);
      const L = need ? list.filter(need) : list;
      rows.push([sec, label, fmt(v), rankOf(L.map((x) => x[key]), v, asc), rankOf(same(L).map((x) => x[key]), v, asc)]);
    };
    const n0 = (v) => String(v), f1 = (v) => fmt1(v);
    const season = "This season";
    if (p.gp > 0) {
      if (!G) {
        add(season, "Games played", "gp", n0, sea); add(season, "Goals", "g", n0, sea); add(season, "Assists", "a", n0, sea);
        add(season, "Points", "pts", n0, sea); add(season, "Plus-minus", "pm", (v) => signed(v), sea); add(season, "Penalty minutes", "pim", n0, sea);
        add(season, "Shots on goal", "sog", n0, sea); add(season, "Power-play points", "ppp", n0, sea);
        add(season, `Time on ice per game (min. ${qual} GP)`, "toi", mmss, sea, false, (x) => x.gp >= qual);
        add(season, "Point shares", "ps", f1, sea);
        if (p.hit != null) {
          const st2 = "Ice time, hits and puck battles", g0 = (x) => x.gp >= qual;
          add(st2, `Power-play time per game (min. ${qual} GP)`, "ppt", mmss, sea, false, g0); add(st2, `Penalty-kill time per game (min. ${qual} GP)`, "pkt", mmss, sea, false, g0);
          add(st2, "Hits", "hit", n0, sea); add(st2, "Blocked shots", "blk", n0, sea);
          add(st2, "Takeaways", "tk", n0, sea); add(st2, "Giveaways (most first)", "gv", n0, sea);
        }
        if (p.fot >= 10) {
          const fo = "Faceoffs", q = foQual();
          add(fo, "Won", "fow", n0, sea); add(fo, "Taken", "fot", n0, sea);
          add(fo, `Faceoff % (min. ${q} taken)`, "fop", (v) => pct(v, 1), sea, false, foNeed);
          add(fo, "Estimated goals from faceoffs", "fog", plus1, sea.filter((x) => x.fot >= 10));
        }
        if (p.csa) {
          const so = "Shootouts";
          if (p.sa) { add(so, "Goals this season", "sg", n0, sea); rows.push([so, "Attempts this season", String(p.sa), null, null]); }
          add(so, "Career goals (active players)", "csg", n0, pop);
          const cs = pop.filter(soCarNeed).map((x) => x.csg / x.csa);
          rows.push([so, "Career % (min. 10 attempts)", `${pct(p.csg / p.csa)} (${p.csg} of ${p.csa})`, soCarNeed(p) ? rankOf(cs, p.csg / p.csa) : null, soCarNeed(p) ? rankOf(pop.filter((x) => x.grp === p.grp && soCarNeed(x)).map((x) => x.csg / x.csa), p.csg / p.csa) : null]);
        }
      } else {
        add(season, "Games played", "gp", n0, sea); add(season, "Wins", "w", n0, sea);
        add(season, `Save % (min. ${qual} GP)`, "sv", (v) => v.toFixed(3).replace(/^0/, ""), sea, false, (x) => x.gp >= qual);
        add(season, `Goals-against average (min. ${qual} GP)`, "gaa", (v) => v.toFixed(2), sea, true, (x) => x.gp >= qual);
        add(season, "Shutouts", "so", n0, sea); add(season, "Point shares", "ps", f1, sea);
        if (p.csoa) {
          const so = "Shootouts", s3 = (v) => v.toFixed(3).replace(/^0/, ""), cs = pop.filter(gSoCarNeed).map((x) => x.csos / x.csoa), cr = gSoCarNeed(p) ? rankOf(cs, p.csos / p.csoa) : null;
          if (p.soa) { add(so, "Wins this season", "sow", n0, sea); rows.push([so, "Record this season", `${p.sow}-${p.sol}`, null, null]); rows.push([so, "Saves this season", `${p.sos} of ${p.soa}`, null, null]); }
          add(so, "Career wins (active goalies)", "csow", n0, pop);
          rows.push([so, "Career save % (min. 30 shots)", `${s3(p.csos / p.csoa)} (${p.csos} of ${p.csoa})`, cr, cr]);
        }
      }
    }
    const car = "Career (active players)";
    add(car, "Games played", "cgp", n0, pop);
    if (!G) { add(car, "Goals", "cg", n0, pop); add(car, "Assists", "ca", n0, pop); add(car, "Points", "cp", n0, pop); }
    else add(car, "Wins", "cw", n0, pop);
    add(car, "Point shares", "cps", f1, pop);
    const val = "Value and contract", ranked = PL.players.filter((x) => x.status !== "fa" && (G ? x.grp === "G" : x.grp !== "G"));
    add(val, "Trade value", "value", f1, ranked); add(val, "On-ice value", "pvalue", f1, ranked);
    add(val, "Contract & term effect", "cval", (v) => sg(v, 1), ranked);
    if (G) add(val, "Projected save quality (goals per 1,000 shots)", "gt", (v) => sg(v, 1), ranked);
    else { add(val, "Offense at 5-on-5 (xG/60, 1,500+ min)", "xoff", (v) => sg(v, 2), ranked, false, (x) => x.xmin >= 1500);
           add(val, "Defense at 5-on-5 (xG/60, 1,500+ min)", "xdef", (v) => sg(v, 2), ranked, false, (x) => x.xmin >= 1500); }
    add(val, "Cap hit (highest first)", "aav", (v) => money(v) + (p.aav_est ? "*" : ""), ranked.filter((x) => !x.aav_est));
    add(val, "Contract surplus", "surplus", (v) => money(v), ranked);
    let html = "", last = "";
    rows.forEach(([sec, label, vt, all, grp]) => {
      if (sec !== last) { html += `<tr><td class="l" colspan="4" style="padding-top:10px"><b>${sec}</b></td></tr>`; last = sec; }
      html += `<tr><td class="l">${label}</td><td class="num">${vt}</td><td class="num">${rankTxt(all)}</td><td class="num">${rankTxt(grp)}</td></tr>`;
    });
    return `<h2>Where he ranks</h2><div class="tablewrap"><table class="ranks" data-noenh="1"><thead><tr><th class="l">Stat</th><th>His</th><th><span class="hide-sm">${G ? "Among goalies" : "Among skaters"}</span><span class="show-sm">NHL</span></th><th><span class="hide-sm">Among ${grpName}</span><span class="show-sm">${p.grp === "F" ? "Fwds" : p.grp === "D" ? "D-men" : "Goalies"}</span></th></tr></thead><tbody>${html}</tbody></table></div>
      <p class="small muted">Ranks among NHL players in the site's data this season (including players in the minors or injured who've played). Rate stats need the games shown. Top 10 in bold. On a computer each rank also shows how many players it's out of.</p>`;
  }
  function teamRanks(abbr) {
    const totals = D.teams.map((t) => { const tp = teamPlayers(t.team), pk = pickTotal(t); const c = PL.meta.contracts ? teamCap(t.team) : null;
      return { team: t.team, roster: tp.rv, prospects: tp.pv, other: tp.ov, picks: pk, total: tp.rv + tp.pv + tp.ov + pk,
               cap: c ? c.space : null, cap2: c ? c.capNext - c.next : null, playoff: t.playoff_prob, proj: t.proj_pts }; });
    const me = totals.find((x) => x.team === abbr);
    const rows = [];
    const add = (sec, label, v, vals, fmt, asc) => rows.push([sec, label, v == null ? "–" : fmt(v), rankOf(vals, v, asc)]);
    const pct = (v) => (v * 100).toFixed(1) + "%";
    if (TST && TST[abbr]) {
      const T = TST[abbr], all = (k) => Object.values(TST).map((x) => x[k]);
      const sec = "This season";
      add(sec, "Points", T.pts, all("pts"), String); add(sec, "Points %", T.ptpct, all("ptpct"), (v) => v.toFixed(3).replace(/^0/, ""));
      add(sec, "Wins", T.w, all("w"), String); add(sec, "Goals for", T.gf, all("gf"), String);
      add(sec, "Goals against (fewest first)", T.ga, all("ga"), String, true); add(sec, "Goal differential", T.gd, all("gd"), (v) => signed(v));
      add(sec, "Power play %", T.pp, all("pp"), pct); add(sec, "Penalty kill %", T.pk, all("pk"), pct);
      add(sec, "Shots for per game", T.sfpg, all("sfpg"), (v) => v.toFixed(1)); add(sec, "Shots against per game (fewest first)", T.sapg, all("sapg"), (v) => v.toFixed(1), true);
      add(sec, "Faceoff %", T.fo, all("fo"), pct); add(sec, "Shutouts", T.so, all("so"), String);
      if (T.hitpg != null) {
        const f1 = (v) => v.toFixed(1), s5 = "Special teams and faceoffs", s6 = "Physical play and puck battles", s7 = "Shootouts";
        add(s5, "Power-play time per game", T.ppt, all("ppt"), mmss); add(s5, "Power plays per game", T.ppo, all("ppo"), f1);
        add(s5, "Penalty-kill time per game (least first)", T.pkt, all("pkt"), mmss, true); add(s5, "Times shorthanded per game (fewest first)", T.pko, all("pko"), f1, true);
        add(s5, "Faceoffs won", T.fow, all("fow"), String); add(s5, "Estimated goals from faceoffs", T.fog, all("fog"), plus1);
        add(s6, "Hits per game", T.hitpg, all("hitpg"), f1); add(s6, "Blocked shots per game", T.blkpg, all("blkpg"), f1);
        add(s6, "Takeaways per game", T.tkpg, all("tkpg"), f1); add(s6, "Giveaways per game (fewest first)", T.gvpg, all("gvpg"), f1, true);
        const tv = Object.values(TST), n = T.sow + T.sol;
        rows.push([s7, "Record", `${T.sow}-${T.sol}`, n ? rankOf(tv.filter((x) => x.sow + x.sol).map((x) => x.sow / (x.sow + x.sol)), T.sow / n) : null]);
        if (T.sa) rows.push([s7, "Shooting %", `${pct(T.sg / T.sa, 1)} (${T.sg} of ${T.sa})`, rankOf(tv.filter((x) => x.sa).map((x) => x.sg / x.sa), T.sg / T.sa)]);
        if (T.sosa) rows.push([s7, "Save %", `${(T.sos / T.sosa).toFixed(3).replace(/^0/, "")} (${T.sos} of ${T.sosa})`, rankOf(tv.filter((x) => x.sosa).map((x) => x.sos / x.sosa), T.sos / T.sosa)]);
      }
    }
    const s2 = "Outlook";
    add(s2, "Playoff chance", me.playoff, totals.map((x) => x.playoff), pctSmart); add(s2, "Projected points", me.proj, totals.map((x) => x.proj), fmt1);
    const s3 = "Value";
    add(s3, "Total value", me.total, totals.map((x) => x.total), fmt1); add(s3, "Roster value", me.roster, totals.map((x) => x.roster), fmt1);
    add(s3, "Prospect value", me.prospects, totals.map((x) => x.prospects), fmt1); add(s3, "Minors / injured value", me.other, totals.map((x) => x.other), fmt1);
    add(s3, "Pick value 2027–29", me.picks, totals.map((x) => x.picks), fmt1);
    if (PL.meta.contracts) {
      const s4 = "Cap (estimates)";
      add(s4, "Cap space this season", me.cap, totals.map((x) => x.cap), money); add(s4, "Room under the 2027–28 cap", me.cap2, totals.map((x) => x.cap2), money);
    }
    let html = "", last = "";
    rows.forEach(([sec, label, vt, rk]) => {
      if (sec !== last) { html += `<tr><td class="l" colspan="3" style="padding-top:10px"><b>${sec}</b></td></tr>`; last = sec; }
      html += `<tr><td class="l">${label}</td><td class="num">${vt}</td><td class="num">${rankTxt(rk)}</td></tr>`;
    });
    return `<h2>Where they rank</h2><div class="tablewrap"><table class="ranks" data-noenh="1"><thead><tr><th class="l">Stat</th><th>Team</th><th>NHL rank</th></tr></thead><tbody>${html}</tbody></table></div>`;
  }

  function contractSource(p) {
    const a = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>`;
    const wiki = p.wiki ? a("https://en.wikipedia.org/wiki/" + encodeURIComponent(p.wiki.replace(/ /g, "_")), "Wikipedia") + " (CC BY-SA)" : "Wikipedia (CC BY-SA)";
    let s = "";
    if (p.csrc === "verified") s = `✓ Checked by hand against ${a(p.curl, "this report")}.`;
    else if (p.csrc === "capsheet") s = `Cap hit and term from ${a(p.curl, "The Stanley Cap's team page")}.${p.kept ? ` The whole cap hit is ${money(p.aav + p.kept[0])}; ${esc(tname(p.kept[1]))} keep ${money(p.kept[0])} of it.` : ""}`;
    else if (p.csrc === "release" && p.curl) s = `Cap hit from ${a(p.curl, "the team's announcement")}, found through ${wiki}.`;
    else if (p.csrc === "elc-max") s = `* Entry-level deal with no figure stated, so the entry-level maximum is shown. Term from ${wiki}.`;
    else if (p.aav_est) s = `* The term is known (${wiki}) but not the cap hit, so it's estimated from his value.`;
    else s = `Source: ${wiki}.`;
    if (p.ext && p.extv) s += ` Extension ✓ checked against ${a(p.extv, "this report")}.`;
    return s;
  }

  function contractChart(p) {
    const cs = p.cs || [];
    if (!cs.length) return "";
    const vals = cs.slice(0, 8), W = chartW(), H = W < 500 ? 190 : 210, m = { l: 36, r: 8, t: 20, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = Math.max(1, hi - lo) * 1.25;
    const top = hi + (span - (hi - lo)) / 2, y = (v) => m.t + ((top - v) / span) * ih;
    const step = span > 12 ? 4 : span > 6 ? 2 : span > 3 ? 1 : 0.5;
    const bw = iw / Math.max(vals.length, 4);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Contract value by season for ${esc(p.name)}">`;
    for (let v = Math.ceil((top - span) / step) * step; v <= top; v += step) s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text></g>`;
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ink-2)" stroke-width="1"/>`;
    vals.forEach((v, i) => {
      const x = m.l + i * bw + bw * 0.2, w = bw * 0.6, y0 = y(Math.max(v, 0)), h = Math.abs(y(v) - y(0));
      s += `<rect x="${x}" y="${y0}" width="${w}" height="${Math.max(1, h)}" rx="4" fill="${v >= 0 ? "var(--s1)" : "var(--s2)"}"><title>${seasonLabel(2026 + i)}: ${v > 0 ? "+" : ""}${fmt1(v)}</title></rect>`;
      s += `<text x="${x + w / 2}" y="${v >= 0 ? y(v) - 5 : y(v) + 14}" text-anchor="middle" font-size="11.5" fill="var(--ink)">${v > 0 ? "+" : ""}${fmt1(v)}</text>`;
      s += `<g class="axis"><text x="${x + w / 2}" y="${H - 10}" text-anchor="middle">${i === 0 ? (W < 500 ? "Rest" : "Rest of 26–27") : String(26 + i) + "–" + String(27 + i)}</text></g>`;
    });
    return s + "</svg>";
  }

  // latest backtest of shot-quality impact vs point shares (team goal differential next season)
  function sqVerdict() {
    const sq = PL.meta.shot_quality, bl = sq && sq.blend;
    if (!bl || !bl.used) return null;
    const t = bl.test["1"];
    return { n: t.team_seasons, both: t.share_better, r0: t.cv_r2.projection, r1: t.cv_r2["projection+def"], r2: t.cv_r2["projection+off+def"],
      keep: bl.keep, wo: bl.w_off, wd: bl.w_def, test: bl.test, helps: true };
  }
  const sqLine = (p) => p.sqv == null ? "" : `shot quality ${p.sqv > 0 ? "+" : ""}${fmt1(p.sqv)}`;
  function shotCard(p) {
    if (p.xdef == null) return "";
    const regs = PL.players.filter((x) => x.xmin >= 1500);
    const rank = (k, v) => `#${regs.filter((x) => x[k] > v).length + 1} of ${regs.length} regulars`;
    const sg = (v) => (v > 0 ? "+" : "") + v.toFixed(2);
    return `<h2>Shot quality at 5-on-5</h2><div class="card small">
      <div class="stats" style="margin:0 0 6px">
        <div class="stat"><div class="k">Offense</div><div class="v">${sg(p.xoff)}</div><div class="s">expected goals for / 60${p.xmin >= 1500 ? " · " + rank("xoff", p.xoff) : ""}</div></div>
        <div class="stat"><div class="k">Defense</div><div class="v">${sg(p.xdef)}</div><div class="s">expected goals against prevented / 60${p.xmin >= 1500 ? " · " + rank("xdef", p.xdef) : ""}</div></div>
      </div>
      <div class="muted">From ${Math.round(p.xmin).toLocaleString()} minutes at 5-on-5 over the last three seasons, crediting him only for what changes when he's on the ice, after accounting for linemates and opponents. ${(() => { const v = sqVerdict(); if (!v) return "Shown for information only (see Method)."; return p.sqv != null ? `These ratings are part of his value: they ${p.sqv >= 0 ? "add" : "take away"} <b>${fmt1(p.sqv).replace("-", "")}</b> on-ice value compared with point shares alone. Each expected goal he adds is worth ${v.wo.toFixed(2)} point shares and each he prevents ${v.wd.toFixed(2)}, weights from testing the site's own projections on ${v.n} team-seasons (see Method).` : "Too few minutes for these ratings to change his value yet."; })()}</div></div>`;
  }

  function contractCard(p) {
    if (p.aav == null && p.fair == null) return "";
    if (p.aav == null) return `<div class="card small">${p.status === "fa" ? "Not under contract." : "No current contract found."}${p.elcb ? ` His expected entry-level deal adds <b>${fmt1(p.elcb)}</b> to his trade value (cheap seasons once he turns pro; see Method).` : ""} Fair cap hit for his projected value: <b>${money(p.fair)}</b>${p.status === "fa" ? " (roughly what a team signing him today would pay)" : ""}.${p.fa_note ? `<div class="muted" style="margin-top:4px">From his Wikipedia article: “${esc(p.fa_note)}”</div>` : ""}</div>`;
    const end = p.exp ? `${p.exp - 1}–${String(p.exp).slice(2)}` : "?";
    return `<div class="card"><div class="small muted">Contract</div>
      <div style="font-size:18px;font-weight:700;margin:2px 0">${money(p.aav)}${p.aav_est ? "*" : ""} cap hit${p.elc ? " (entry-level)" : ""}</div>
      <div class="small">Through ${end} (${p.yl} season${p.yl === 1 ? "" : "s"} left, this one included), then ${p.fa || "free agent"}.${p.ext ? ` Already extended: ${money(p.ext[0])} for ${p.ext[1]} more season${p.ext[1] === 1 ? "" : "s"} (to ${p.ext[2]}).` : ""}</div>
      <div class="small" style="margin-top:4px">Fair cap hit today: <b>${money(p.fair)}</b>${p.cgrade ? ` · Contract grade <b>${p.cgrade}</b> (surplus ${p.surplus > 0 ? "+" : ""}${p.surplus.toFixed(1)}M over the deal)` : ""}${p.next_aav && !p.ext ? ` · Projected next contract: <b>${money(p.next_aav)}</b>` : ""}</div>
      <div class="small muted" style="margin-top:4px">${contractSource(p)}</div>
      ${p.wv ? `<div class="small" style="margin-top:6px"><b>Waivers:</b> ${p.wv[0] ? "exempt (can be sent to the minors without waivers)" : "must clear waivers to be sent to the minors"} · first contract at age ${p.wv[1]}: exempt for ${p.wv[5]} season${p.wv[5] === 1 ? "" : "s"}${p.wv[3] ? ` or ${p.wv[3]} NHL games` : ""}, whichever comes first; ${p.wv[4]} season${p.wv[4] === 1 ? "" : "s"} and ${p.wv[2]} NHL games so far (estimate; doesn't track the 30-day rule after clearing).</div>` : ""}
      ${p.cs ? `<div class="small" style="margin-top:10px"><b>What the contract does to his trade value, by season</b> (above zero: he's paid less than his play is worth that season; below: more)</div><div class="chart">${contractChart(p)}</div>` : ""}
      ${p.ctlf != null && p.pvalue != null ? `<div class="small muted">${p.ctlf <= 0 ? `He can already leave as a free agent, so every season counts ${Math.round((p.ctlw || 0.5) * 100)}%, the chance a player of his value re-signs.` : `His team controls him through ${seasonLabel(2025 + p.ctlf)}${p.exp && 2025 + p.ctlf >= p.exp ? " (restricted free agency after this deal)" : ""}; after that he can leave as a UFA, so later seasons count ${Math.round((p.ctlw || 0.5) * 100)}%, the chance a player of his value re-signs.`}</div>` : ""}</div>`;
  }

  function renderPlayer(id) {
    setTab("players");
    const p = PBY[id];
    if (!p) { app.innerHTML = "<p>Player not found.</p>"; return; }
    const t = team(p.team);
    const dr = p.draft && p.draft[0] ? `${p.draft[0]}, round ${p.draft[1]}, #${p.draft[2]} overall (${p.draft[3]})` : "Undrafted";
    const basis = {
      nhl: "his NHL results and age",
      "blend-scoring": "a mix of his NHL games so far and what past prospects with his draft slot, age, league and scoring went on to do",
      "blend-draft": "a mix of his NHL games so far and what players taken around his draft slot went on to do",
      "prospect-scoring": "what past prospects with his draft slot, age, league and scoring rate went on to do in the NHL",
      "prospect-draft": "what players taken around his draft slot, at the same stage, went on to do",
    }[p.basis] || "his results so far";
    app.innerHTML = `
      <a class="back" href="javascript:history.back()">← Back</a>
      <h1>${esc(p.name)}</h1>
      <p class="lede">${POS[p.pos] || p.pos} · age ${fmt1(p.age)} · ${p.status === "fa" ? `<b>Unsigned free agent</b> (last played for ${esc(p.last_team || "?")} in ${seasonLabel(Math.floor((p.last_season || 20252026) / 10000))})` : `<a href="#/team/${p.team}">${esc(t ? t.name : p.team)}</a>`}${p.status === "prospect" ? " (prospect)" : ""} · Drafted: ${dr}</p>
      <div class="stats">
        <div class="stat"><div class="k">Trade value</div><div class="v">${fmt1(p.value)}</div><div class="s">${p.pvalue != null ? `on-ice ${fmt1(p.pvalue)}${p.sqv != null ? ` (${sqLine(p)})` : ""}, contract & term ${p.cval > 0 ? "+" : ""}${fmt1(p.cval)} · ` : ""}${p.rank ? `${ordinal(p.rank)} of ${PL.players.filter((x) => x.status !== "other" && x.status !== "fa").length} in the NHL` : p.status === "fa" ? "if signed now" : "not ranked (minors/injured)"}</div></div>
        <div class="stat"><div class="k">Equal to</div><div class="v" style="font-size:16px;line-height:1.3">${pickEquiv(p.value)}</div><div class="s">in trade value</div></div>
        <div class="stat"><div class="k">This season</div><div class="v">${fmt1(p.ps)}</div><div class="s">point shares in ${p.gp} GP${p.grp !== "G" && p.gp ? ` · ${p.g}G ${p.a}A ${p.pts}P · ${signed(p.pm)} · ${mmss(p.toi)} TOI` : p.grp === "G" && p.gp ? ` · ${p.w}-${p.l}-${p.otl} · ${p.sv != null ? p.sv.toFixed(3).replace(/^0/, "") : "–"} · ${p.gaa != null ? p.gaa.toFixed(2) : "–"} GAA` : ""}</div></div>
        <div class="stat"><div class="k">Last season</div><div class="v">${fmt1(p.ps_last)}</div><div class="s">point shares in ${p.gp_last} GP</div></div>
        <div class="stat"><div class="k">Career (NHL)</div><div class="v">${fmt1(p.cps)}</div><div class="s">point shares · ${p.cgp} GP${p.grp !== "G" ? ` · ${p.cg}G ${p.ca}A ${p.cp}P` : ` · ${p.cw} wins`}</div></div>
        <div class="stat"><div class="k">Rest of career</div><div class="v">${fmt1(p.total)}</div><div class="s">expected point shares above replacement, no discount</div></div>
      </div>
      <div class="card">
        <div class="muted small">Projected point shares above replacement by season (84-game seasons)</div>
        <div class="chart">${projChart(p)}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th class="l">Season</th><th>Projected PS</th></tr></thead><tbody>
          ${[0, 1, 2, 3, 4, 5].map((i) => `<tr><td class="l">${i === 0 ? "Rest of 2026–27" : seasonLabel(2026 + i)}</td><td class="num">${fmt1(p.s[i] || 0)}</td></tr>`).join("")}
          </tbody></table></div></details>
      </div>
      ${p.grp === "G" && p.gt != null ? `<div class="card small">Goalie value = shots he'll face × saves above a call-up goalie. His projected save % is <b>${p.gt > 0 ? "+" : ""}${p.gt.toFixed(1)}</b> goals per 1,000 shots above league average (a call-up is about −${p.grep.toFixed(1)}), and he projects to face about <b>${p.gsh.toLocaleString()}</b> shots in 2027–28. Save % is pulled toward average because it swings a lot from season to season, and older goalies are projected to slip a little each year.</div>` : ""}
      ${playerRanks(p)}
      ${shotCard(p)}
      ${contractCard(p)}
      <h2>Value to different teams</h2>
      <div class="stats">
        ${Object.entries(MODES).map(([k, m]) => `<div class="stat"><div class="k">${m.label}</div><div class="v">${fmt1(pVal(p, k))}</div><div class="s">${k === "bal" ? "standard value" : k === "win" ? "this season and next count most" : "future counts most"}</div></div>`).join("")}
      </div>
      ${p.status === "fa" ? `<p><a class="btn" href="#/sign?p=${p.id}">Sign him (GM mode)</a> <a class="btn" href="#/fa">All free agents</a></p>` : `<p><a class="btn" href="#/trade?a=${p.team}&ga=p${p.id}">Put ${esc(p.name)} in a trade</a> <a class="btn" href="#/finder?t=p${p.id}&o=${p.team}">Find fair trades for him</a></p>`}
      <p class="small muted">Based on ${basis}. Projections include the chance he gets hurt, plays less or leaves the NHL, so they fall off with age. Seasons beyond 2031–32 are counted in the value but not shown.</p>`;
    window.scrollTo(0, 0);
  }


  /* ---------------- Trade builder ---------------- */
  function parseQuery(h) {
    const q = {};
    const i = h.indexOf("?");
    if (i < 0) return q;
    h.slice(i + 1).split("&").forEach((kv) => { const [k, v] = kv.split("="); if (k) q[k] = decodeURIComponent(v || ""); });
    return q;
  }
  let TS = null;   // trade state
  function tradeFromHash() {
    const q = parseQuery(location.hash);
    const valid = (a) => D.teams.some((t) => t.team === a);
    const a = valid(q.a) ? q.a : null, b = valid(q.b) && q.b !== a ? q.b : null;
    return {
      a, b,
      ma: MODES[q.ma] ? q.ma : (a ? autoMode(a) : "bal"),
      mb: MODES[q.mb] ? q.mb : (b ? autoMode(b) : "bal"),
      ga: (q.ga || "").split(".").filter(Boolean), gb: (q.gb || "").split(".").filter(Boolean),
      ret: Object.fromEntries((q.ret || "").split(".").filter(Boolean).map((x) => x.split("~")).filter(([c, r]) => c && [25, 50].includes(+r)).map(([c, r]) => [c, +r])),
      open: null, q: "",
    };
  }
  let TSO = null;  // the other trade in progress: the builder keeps one for the site and one for your GM game
  const gmTrade = () => location.hash.startsWith("#/gmtrade");
  function tradeHash() {
    const parts = [];
    if (TS.a) parts.push("a=" + TS.a);
    if (TS.b) parts.push("b=" + TS.b);
    if (TS.a) parts.push("ma=" + TS.ma);
    if (TS.b) parts.push("mb=" + TS.mb);
    if (TS.ga.length) parts.push("ga=" + TS.ga.join("."));
    if (TS.gb.length) parts.push("gb=" + TS.gb.join("."));
    const ret = Object.entries(TS.ret || {}).filter(([c]) => TS.ga.includes(c) || TS.gb.includes(c));
    if (ret.length) parts.push("ret=" + ret.map(([c, r]) => c + "~" + r).join("."));
    return (TS.gm ? "#/gmtrade" : "#/trade") + (parts.length ? "?" + parts.join("&") : "");
  }
  function setTradeHash() { history.replaceState(null, "", tradeHash()); }
  /* Retained salary (CBA): the trading team keeps up to 50% of the cap hit for
     the rest of the deal. That money is value moving with the player: the
     receiving team gets a cheaper contract, the sending team keeps paying. Per
     season: share x cap hit / (market price of a point share x that season's cap). */
  const YR = () => D.year || 2026;                  // the season the data is for (GM mode's second season: 2027)
  const capIn = (y) => { const c = PL.meta.contracts && PL.meta.contracts.cap; return c && c[y] != null ? c[y] : (c ? c["2029"] || 113.5 : 113.5) * Math.pow(1.05, y - 2029); };
  function retainedSeasons(p, pct) {
    const out = [];
    if (!pct || p.aav == null || !p.yl || !PL.meta.contracts) return out;
    const k = PL.meta.contracts.k_share, played = PL.meta.season_share_played || 0;
    for (let n = 0; n < p.yl; n++) out.push((pct / 100) * p.aav * (n === 0 ? 1 - played : 1) / (k * capIn(YR() + n)));
    return out;
  }
  function assetById(team, code) {
    if (!team) return null;
    const x = teamAssets(team).find((y) => y.kind + y.id === code) || null;
    const pct = TS && TS.ret ? TS.ret[code] : 0;
    if (!x || x.kind !== "p" || !pct) return x;
    const rs = retainedSeasons(PBY[+x.id], pct);
    return { ...x, ret: pct, label: `${x.label} (${pct}% retained)`, val: (mode) => x.val(mode) + rs.reduce((a, v, n) => a + MODES[mode].w(n) * v, 0) };
  }
  // expected value an asset adds in each season from this one on (no discount; contracts and
  // free-agency risk included), used for the trade builder's season-by-season chart
  function assetSeasons(team, code, N) {
    const x = assetById(team, code), out = new Array(N).fill(0);
    if (!x) return out;
    if (x.kind === "p") {
      const p = PBY[+x.id], cs = p.cs || [], cf = p.ctlf != null ? p.ctlf : 99, k = p.ctlw != null ? p.ctlw : UFA_KEEP();
      const rs = retainedSeasons(p, x.ret || 0);
      for (let n = 0; n < N; n++) out[n] = (p.s[n] || 0) * (n >= cf ? k : 1) + (cs[n] || 0) + (rs[n] || 0);
      return out;
    }
    const tm = D.timing, scale = tm.season_games / 82;
    x.rows.forEach((r) => {
      const pk = Math.min(224, Math.max(1, Math.round(r.avg_overall)));
      let ti = tm.tiers.findIndex(([a, b]) => pk >= a && pk <= b);
      if (ti < 0) ti = tm.tiers.length - 1;
      const per = r.value / PF.bal[r.year][pk];
      tm.shares[ti].forEach((sh, j) => { const n = j + 1 + r.year - tm.first_draft; if (n < N) out[n] += per * scale * sh; });
    });
    return out;
  }
  function tradeChart() {
    const N = 8, sum = (team, codes) => codes.reduce((acc, c) => { const v = assetSeasons(team, c, N); return acc.map((a, i) => a + v[i]); }, new Array(N).fill(0));
    const getsA = sum(TS.b, TS.gb), getsB = sum(TS.a, TS.ga);
    const W = chartW(), H = W < 500 ? 210 : 240, m = { l: 34, r: 8, t: 14, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const all = getsA.concat(getsB), lo = Math.min(0, ...all), hi = Math.max(1, ...all), span = (hi - lo) * 1.15;
    const top = hi + (span - (hi - lo)) * 0.7, y = (v) => m.t + ((top - v) / span) * ih;
    const step = span > 30 ? 10 : span > 12 ? 4 : span > 6 ? 2 : 1;
    const gw = iw / N, bw = Math.min(26, gw * 0.36);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Value each team gets by season">`;
    for (let v = Math.ceil((top - span) / step) * step; v <= top; v += step) s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><g class="axis"><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text></g>`;
    if (lo < 0) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ink-2)" stroke-width="1"/>`;
    const bar = (v, x, col, who, n) => `<rect x="${x}" y="${y(Math.max(v, 0))}" width="${bw}" height="${Math.max(1, Math.abs(y(v) - y(0)))}" rx="3" fill="${col}"><title>${esc(who)} gets in ${seasonLabel(YR() + n)}: ${fmt1(v)}</title></rect>`;
    for (let n = 0; n < N; n++) {
      const cx = m.l + n * gw + gw / 2;
      s += bar(getsA[n], cx - bw - 1, "var(--s1)", team(TS.a).name, n) + bar(getsB[n], cx + 1, "var(--s2)", team(TS.b).name, n);
      s += `<g class="axis"><text x="${cx}" y="${H - 10}" text-anchor="middle">${n === 0 && YR() === 2026 ? (W < 500 ? "Rest" : "Rest 26–27") : (W < 500 ? "'" + String(YR() - 2000 + n) : String(YR() - 2000 + n) + "–" + String(YR() - 1999 + n))}</text></g>`;
    }
    s += "</svg>";
    const key = (col, name, arr) => `<span style="display:inline-flex;align-items:center;gap:6px;margin-right:14px"><i style="width:12px;height:12px;border-radius:3px;background:${col};display:inline-block"></i>${esc(name)} gets (${fmt1(arr.reduce((a, b) => a + b, 0))} total)</span>`;
    return `<div class="small" style="margin:4px 0 6px">${key("var(--s1)", team(TS.a).name, getsA)}${key("var(--s2)", team(TS.b).name, getsB)}</div><div class="chart">${s}</div>
      <details class="tableview"><summary>Show as table</summary><div class="tablewrap"><table><thead><tr><th class="l">Season</th><th>${esc(TS.a)} gets</th><th>${esc(TS.b)} gets</th></tr></thead><tbody>
      ${getsA.map((v, n) => `<tr><td class="l">${n === 0 && YR() === 2026 ? "Rest of 2026–27" : seasonLabel(YR() + n)}</td><td class="num">${fmt1(v)}</td><td class="num">${fmt1(getsB[n])}</td></tr>`).join("")}</tbody></table></div></details>`;
  }
  function sideSum(team, codes, mode) {
    return packageValue(codes.map((c) => assetById(team, c)).filter(Boolean).map((x) => x.val(mode)));
  }
  const rawSum = (team, codes, mode) => codes.map((c) => assetById(team, c)).filter(Boolean).reduce((a, x) => a + x.val(mode), 0);

  /* ---- This season's playoff chances with and without a trade ----
     Re-simulates the remaining games in the browser exactly like the site's
     standings model (picks.py): each team's goal share so far, pulled toward its
     roster strength, which the trade changes by the players who move (their
     share of roster strength, "rp"). Both versions use the same random draws, so
     the difference comes from the trade, not from luck. */
  const SIM_N = 4000;
  let simCache = {};
  function mulberry32(a) {
    return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function teamRatings(delta) {
    const st = D.settings, ex = st.pyth_exp, K0 = st.k_regress, K = st.k_roster || K0;
    const pyth = (f, a) => Math.pow(f, ex) / (Math.pow(f, ex) + Math.pow(a, ex));
    let gf = 0, gp = 0;
    D.teams.forEach((t) => { gf += t.gf; gp += t.gp; });
    const g = D.lgGoals || gf / Math.max(1, gp), r = {};
    D.teams.forEach((t) => {
      const obs = pyth(Math.max(t.gf, 1), Math.max(t.ga, 1));
      const pr = TST && TST[t.team] ? TST[t.team].roster_gd82 : null;
      let p0 = 0.5, k = K0;
      if (st.roster_prior && pr != null) { const d = (pr + (delta[t.team] || 0)) / 82 / 2; p0 = pyth(g + d, g - d); k = K; }
      const p = (t.gp * obs + k * p0) / (t.gp + k);
      r[t.team] = Math.log(p / (1 - p));
    });
    return r;
  }
  function simPlayoffs(ratingSets) {
    const S = D.sim, st = D.settings, names = D.teams.map((t) => t.team), n = names.length, idx = {};
    names.forEach((a, i) => { idx[a] = i; });
    const G = S.games.length, rnd = mulberry32(20270415);
    const hi = Int16Array.from(S.games, (x) => idx[x[0]]), ai = Int16Array.from(S.games, (x) => idx[x[1]]);
    const pts0 = Float64Array.from(names, (a) => team(a).pts), rw0 = Float64Array.from(names, (a) => S.rw[a] || 0);
    const confs = {};
    names.forEach((a, i) => { const t = team(a); ((confs[t.conf] = confs[t.conf] || {})[t.div] = confs[t.conf][t.div] || []).push(i); });
    const P = ratingSets.map((r) => Float64Array.from(S.games, (x) => 1 / (1 + Math.exp(-(r[x[0]] - r[x[1]] + st.home_edge)))));
    const made = ratingSets.map(() => new Float64Array(n)), ptsSum = ratingSets.map(() => new Float64Array(n));
    const u = new Float64Array(G), v = new Float64Array(G), tie = new Float64Array(n), pts = new Float64Array(n), rw = new Float64Array(n);
    for (let s = 0; s < SIM_N; s++) {
      for (let j = 0; j < G; j++) { u[j] = rnd(); v[j] = rnd(); }
      for (let i = 0; i < n; i++) tie[i] = rnd();
      for (let k = 0; k < P.length; k++) {
        pts.set(pts0); rw.set(rw0);
        const pk = P[k];
        for (let j = 0; j < G; j++) {
          const hw = u[j] < pk[j], ot = v[j] < st.p_ot, h = hi[j], a = ai[j];
          if (hw) { pts[h] += 2; if (ot) pts[a] += 1; else rw[h] += 1; }
          else { pts[a] += 2; if (ot) pts[h] += 1; else rw[a] += 1; }
        }
        const key = (i) => pts[i] + rw[i] * 1e-3 + tie[i] * 1e-6;
        for (const divs of Object.values(confs)) {
          let rest = [];
          for (const list of Object.values(divs)) {
            const srt = list.slice().sort((x, y) => key(y) - key(x));
            srt.slice(0, 3).forEach((i) => { made[k][i] += 1; });
            rest = rest.concat(srt.slice(3));
          }
          rest.sort((x, y) => key(y) - key(x)).slice(0, 2).forEach((i) => { made[k][i] += 1; });
        }
        for (let i = 0; i < n; i++) ptsSum[k][i] += pts[i];
      }
    }
    return ratingSets.map((_, k) => ({ names, made: Array.from(made[k], (x) => x / SIM_N), pts: Array.from(ptsSum[k], (x) => x / SIM_N) }));
  }
  // CBA rules the trade can be checked against with the site's data (2025 CBA)
  function cbaChecks() {
    const notes = [], cap = capIn(YR());
    for (const [me, codes] of [["a", TS.ga], ["b", TS.gb]]) {
      const abbr = TS[me], other = TS[me === "a" ? "b" : "a"], name = team(abbr).name;
      const ret = codes.filter((c) => (TS.ret || {})[c]).map((c) => [PBY[+c.slice(1)], TS.ret[c]]).filter(([p]) => p);
      const kept = ret.reduce((a, [p, r]) => a + p.aav * r / 100, 0);
      if (ret.length > 3) notes.push(`⚠ ${esc(name)} retains salary on ${ret.length} contracts; a team can carry at most 3 retained contracts at a time.`);
      if (kept > 0.15 * cap) notes.push(`⚠ ${esc(name)} would keep ${money(kept)} of retained cap hits; the total can't pass 15% of the cap (${money(0.15 * cap)}).`);
      // NHL roster size: players on the NHL roster coming in vs going out
      const ros = (c) => c.filter((x) => x[0] === "p").map((x) => PBY[+x.slice(1)]).filter((p) => p && p.status === "roster").length;
      const net = ros(me === "a" ? TS.gb : TS.ga) - ros(codes);
      const now = PL.players.filter((p) => p.team === abbr && p.status === "roster").length;
      if (net > 0 && now + net > 23) notes.push(`${esc(name)} adds ${net} NHL roster player${net === 1 ? "" : "s"} (${now + net} listed, injured players included): with a 23-man active limit it may have to send someone down or put him on waivers.`);
    }
    const rules = `Rules checked: retention of up to 50% of a cap hit, at most 3 retained contracts and 15% of the cap per team, and the 23-man active roster. Not checked (no reliable free data): contracts a team already retains, the 50-contract limit, no-trade clauses, and the rule that a retained contract can't be retained again within 75 regular-season days.`;
    return `<div class="small" style="margin-top:10px"><b>CBA check:</b> ${notes.length ? notes.join("<br>") : "no problems found."}<div class="muted">${rules}</div></div>`;
  }
  function tradeOdds() {
    if (!D.sim || !TST || !D.settings.roster_prior) return "";
    const rpOf = (codes) => codes.filter((c) => c[0] === "p").map((c) => PBY[+c.slice(1)]).filter((p) => p && p.rp != null).reduce((acc, p) => acc + p.rp, 0);
    const dA = rpOf(TS.gb) - rpOf(TS.ga);
    if (Math.abs(dA) < 0.05) return `<div class="small" style="margin-top:10px"><b>This season:</b> no NHL roster players change teams, so neither team's playoff chances move.</div>`;
    const delta = { [TS.a]: dA, [TS.b]: -dA }, ck = `${TS.a}|${TS.b}|${dA.toFixed(2)}`;
    if (!simCache[ck]) { const [b, a] = simPlayoffs([teamRatings({}), teamRatings(delta)]); simCache[ck] = { b, a }; }
    const { b, a } = simCache[ck];
    const line = (t) => {
      const k = b.names.indexOf(t), d = Math.round((a.made[k] - b.made[k]) * 100);
      return `${esc(team(t).name)}: ${pctSmart(b.made[k])} → <b>${pctSmart(a.made[k])}</b> (${d > 0 ? "+" : ""}${d}) · projected points ${fmt1(b.pts[k])} → ${fmt1(a.pts[k])} · roster strength ${delta[t] > 0 ? "+" : ""}${fmt1(delta[t])} goals per 82`;
    };
    return `<div class="small" style="margin-top:10px"><b>Playoff chances this season, before → after:</b><br>${line(TS.a)}<br>${line(TS.b)}<div class="muted">${SIM_N.toLocaleString()} re-simulations of the ${D.sim.games.length} games left, with the same luck before and after, so only the trade differs. Players count as if healthy; picks and prospects don't change this season.</div></div>`;
  }

  function renderTrade() {
    if (!gmTrade()) return renderTradeIn(null);
    const root = gmLoad(); openSeason(root, root.more.length + 1);
    const g = activeSeason(root), ok = g.team && within(gmData(g), () => !gmNow(g).over);
    if (!ok) { location.hash = "#/gm"; return; }
    within(gmData(g), () => within(gmBundle(g), () => renderTradeIn(g)));
  }
  function renderTradeIn(gm) {
    setTab(gm ? "gm" : "trade");
    const hasQ = location.hash.includes("?");
    if (TS && !!TS.gm !== !!gm) { const x = TS; TS = TSO; TSO = x; }
    if (!TS) TS = tradeFromHash();
    else if (hasQ) { const fresh = tradeFromHash(); if (fresh.a !== TS.a || fresh.b !== TS.b || fresh.ga.join() !== TS.ga.join() || fresh.gb.join() !== TS.gb.join() || fresh.ma !== TS.ma || fresh.mb !== TS.mb) TS = fresh; }
    TS.gm = !!gm;
    if (gm && TS.a !== gm.team) Object.assign(TS, { a: gm.team, ga: [], ma: autoMode(gm.team), b: TS.b === gm.team ? null : TS.b });
    if (gm) [["a", "ga"], ["b", "gb"]].forEach(([k, gk]) => { if (TS[k]) TS[gk] = TS[gk].filter((c) => assetById(TS[k], c)); });       // pieces that have since moved drop out
    if (gm || !hasQ) setTradeHash();          // plain tab link: keep the trade in progress
    const teamsSorted = D.teams.slice().sort((x, y) => cmp(x.name, y.name)), modeOf = Object.fromEntries(D.teams.map((x) => [x.team, autoMode(x.team)]));
    const side = (key) => {
      const abbr = TS[key], mode = TS["m" + key], gives = TS["g" + key];
      const other = key === "a" ? TS.b : TS.a;
      const assets = gives.map((c) => assetById(abbr, c)).filter(Boolean);
      const opts = teamsSorted.filter((t) => t.team !== other).map((t) => `<option value="${t.team}" ${t.team === abbr ? "selected" : ""}>${esc(t.name)}</option>`).join("");
      let picker = "";
      if (abbr && TS.open === key) {
        const q = TS.q.toLowerCase();
        const list = teamAssets(abbr).filter((x) => !gives.includes(x.kind + x.id) && (!q || x.label.toLowerCase().includes(q))).slice(0, 60);
        picker = `<div class="picker">
          <input class="search" id="pq" type="search" placeholder="Search ${esc(team(abbr).name)} players and picks" value="${esc(TS.q)}" aria-label="Search assets">
          <div class="plist">${list.map((x) => `<button class="pitem" data-add="${key}" data-code="${x.kind + x.id}"><span><b>${esc(x.label)}</b><small>${esc(x.sub)}</small></span><span class="num">${fmt1(x.val("bal"))}</span></button>`).join("") || `<p class="muted small">Nothing matches.</p>`}</div>
          <button class="linkbtn" data-close="1">Done</button></div>`;
      }
      return `<div class="card tside">
        <label class="small muted" for="sel${key}">${key === "a" ? "Team 1" : "Team 2"}</label>
        <select class="search wide" id="sel${key}" data-team="${key}" ${gm && key === "a" ? "disabled" : ""}><option value="">Choose a team</option>${opts}</select>
        ${abbr ? `<div class="seg modeseg" role="group" aria-label="Team type">${Object.entries(MODES).map(([k, m]) => `<button data-mode="${key}" data-m="${k}" aria-pressed="${mode === k}">${m.short}</button>`).join("")}</div>
        <div class="small muted" style="margin:6px 0 8px">${esc(team(abbr).name)} sends:</div>
        <div class="chips">${assets.map((x) => `<span class="chip"><span><b>${esc(x.label)}</b><small>${esc(x.sub)} · ${fmt1(x.val("bal"))}</small></span>${x.kind === "p" && PBY[+x.id].aav != null && PBY[+x.id].yl ? `<select class="retsel" data-ret="${x.kind + x.id}" aria-label="Salary retained by ${esc(team(abbr).name)}" title="Share of his cap hit ${esc(team(abbr).name)} keeps paying"><option value="0">No retention</option>${[25, 50].map((r) => `<option value="${r}" ${x.ret === r ? "selected" : ""}>Retain ${r}%</option>`).join("")}</select>` : ""}<button aria-label="Remove ${esc(x.label)}" data-rm="${key}" data-code="${x.kind + x.id}">×</button></span>`).join("") || `<span class="muted small">Nothing yet.</span>`}</div>
        ${TS.open === key ? picker : `<button class="more" data-open="${key}">+ Add player or pick</button>`}` : ""}
      </div>`;
    };
    let result = "";
    if (TS.a && TS.b && (TS.ga.length || TS.gb.length)) {
      const res = (me, them) => {
        const mode = TS["m" + me];
        const gives = sideSum(TS[me], TS["g" + me], mode), gets = sideSum(TS[them], TS["g" + them], mode);
        return { gives, gets, g: grade(gets, gives), mode };
      };
      const ra = res("a", "b"), rb = res("b", "a");
      const balA = sideSum(TS.a, TS.ga, "bal"), balB = sideSum(TS.b, TS.gb, "bal");
      const gap = balA - balB;                 // >0: A sends more
      let even = "";
      if (Math.abs(gap) > Math.max(2, 0.08 * Math.max(balA, balB))) {
        const short = gap > 0 ? "b" : "a";     // side that should add
        const abbr = TS[short], need = Math.abs(gap);
        const cur = TS["g" + short].map((c) => assetById(abbr, c)).filter(Boolean).map((x) => x.val("bal"));
        const target = Math.max(balA, balB);
        const cands = teamAssets(abbr).filter((x) => !TS["g" + short].includes(x.kind + x.id))
          .map((x) => ({ x, after: packageValue(cur.concat([x.val("bal")])) }))
          .filter((o) => o.after <= target * 1.15 && o.after > Math.min(balA, balB))
          .map((o) => ({ x: o.x, d: Math.abs(o.after - target) }))
          .sort((p, q) => p.d - q.d).slice(0, 3);
        if (cands.length) even = `<div class="small" style="margin-top:10px">To even it out, ${esc(team(abbr).name)} could add about ${fmt1(need)}: ${cands.map((o) => `<button class="chipbtn" data-add="${short}" data-code="${o.x.kind + o.x.id}">${esc(o.x.label)} (${fmt1(o.x.val("bal"))})</button>`).join(" ")}</div>`;
      }
      const card = (me, r) => `<div class="gcard">
        <div class="grade g${r.g.letter.replace("+", "p")}">${r.g.letter}</div>
        <div><b>${esc(team(TS[me]).name)}</b> <span class="muted small">(${MODES[r.mode].label})</span><br>
        <span class="small">${r.g.word}: gets ${fmt1(r.gets)}, gives ${fmt1(r.gives)}</span></div></div>`;
      result = `<div class="card result">
        <h2 style="margin-top:0">Trade grade</h2>
        ${card("a", ra)}${card("b", rb)}
        <div class="small muted" style="margin-top:8px">Standard (balanced) value, after the quality-over-quantity adjustment: ${esc(team(TS.a).name)} sends ${fmt1(balA)}${TS.ga.length > 1 ? ` (${fmt1(rawSum(TS.a, TS.ga, "bal"))} before)` : ""}, ${esc(team(TS.b).name)} sends ${fmt1(balB)}${TS.gb.length > 1 ? ` (${fmt1(rawSum(TS.b, TS.gb, "bal"))} before)` : ""}.</div>
        ${(() => {
          if (!PL.meta.contracts) return "";
          const capOf = (team, codes) => codes.filter((c) => c[0] === "p").map((c) => [PBY[+c.slice(1)], (TS.ret || {})[c] || 0]).filter(([p]) => p).reduce((a, [p, r]) => a + (p.aav != null ? p.aav * (1 - r / 100) : 0), 0);
          const sa = capOf(TS.a, TS.ga), sb = capOf(TS.b, TS.gb);
          const ca = teamCap(TS.a), cb = teamCap(TS.b);
          const line = (abbr, c, inn, out) => { const after = c.space + out - inn; return `${esc(team(abbr).name)} takes on ${money(inn)}, sends out ${money(out)} → est. cap space after: <b>${money(after)}</b>${after < 0 ? " ⚠ over the cap" : ""}`; };
          return `<div class="small" style="margin-top:10px"><b>Cap check (estimated):</b><br>${line(TS.a, ca, sb, sa)}<br>${line(TS.b, cb, sa, sb)}</div>`;
        })()}
        ${cbaChecks()}
        ${gm ? `<div class="small" style="margin-top:10px"><b>Would ${esc(team(TS.b).name)} do it?</b> ${rb.g.r >= -0.05 ? "Yes: it grades as fair or better for them." : "No: it's a loss for them. Add something, or force it through anyway."}</div>` : ""}
        ${gm && D.gm > 0 ? "" : tradeOdds()}
        ${even}
        <h3 style="margin:16px 0 2px">What each team gets, season by season</h3>
        <div class="small muted">Expected point shares above replacement each season, with contracts and free-agency risk counted (before the quality-over-quantity adjustment). A win-now team weights the left side most; a rebuilding team, the right.</div>
        ${tradeChart()}
        <p style="margin:12px 0 0"><button class="more" id="share">Copy link to this trade</button> <button class="${gm ? "btn" : "more"}" id="togm">${gm ? (rb.g.r >= -0.05 ? "Make this trade" : "Force this trade") : "Make this trade in GM mode"}</button> <span class="small muted" id="shared"></span></p>
      </div>`;
    }
    app.innerHTML = `
      ${gm ? `<a class="back" href="#/gm">← Back to your GM game</a>` : ""}
      <h1>${gm ? "Build a trade in your GM game" : "Build a trade"}</h1>
      <p class="lede">Pick two teams and what each one sends. Each team's side is graded with its own team type: a contender counts this season and next the most, a rebuilding team counts the future most, so both teams can come out ahead. Cap hits come from team announcements, reports and Wikipedia, and some are estimated, so the cap check is a guide, not the league's official number. A team can keep up to 50% of a traded player's cap hit (retained salary): the receiving team gets a cheaper contract and the sending team keeps paying, so the player is worth more in the trade by what that money buys. The CBA check covers retention limits and the 23-man roster, and the result shows how each team's playoff chances change this season.</p>
      <div class="tgrid">${side("a")}${side("b")}</div>
      ${result}
      <p class="small muted">Quality over quantity: on each side the best piece counts in full, the 2nd 80%, the 3rd 65%, the 4th 55% and the rest about half, so a pile of small pieces can't add up to a star. Grades compare what a team gets with what it gives, in its own team-type value, as a share of the bigger side plus 10: within ±5% is Fair (B); +5% Slight win (B+), +15% Win (A), +30% Big win (A+), and the same steps down to F.</p>`;

    app.querySelectorAll("select[data-team]").forEach((el) => el.onchange = () => {
      const k = el.dataset.team; TS[k] = el.value || null; TS["g" + k] = []; TS["m" + k] = TS[k] ? modeOf[TS[k]] : "bal"; TS.open = null; setTradeHash(); renderTrade();
    });
    app.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => { TS["m" + b.dataset.mode] = b.dataset.m; setTradeHash(); renderTrade(); });
    app.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => { TS.open = b.dataset.open; TS.q = ""; renderTrade(); const i = app.querySelector("#pq"); if (i) i.focus(); });
    app.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => { TS.open = null; renderTrade(); });
    app.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => { const k = b.dataset.add; TS["g" + k].push(b.dataset.code); setTradeHash(); renderTrade(); });
    const tg = document.getElementById("togm");
    if (tg) tg.onclick = () => { if (gmAdd({ type: "trade", a: TS.a, b: TS.b, ga: TS.ga.slice(), gb: TS.gb.slice(), ret: { ...(TS.ret || {}) } })) { if (TS.gm) { TS.ga = []; TS.gb = []; TS.ret = {}; } location.hash = "#/gm"; } };
    app.querySelectorAll("[data-ret]").forEach((el) => el.onchange = () => { TS.ret = TS.ret || {}; const r = +el.value; if (r) TS.ret[el.dataset.ret] = r; else delete TS.ret[el.dataset.ret]; setTradeHash(); renderTrade(); });
    app.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { const k = b.dataset.rm; TS["g" + k] = TS["g" + k].filter((c) => c !== b.dataset.code); setTradeHash(); renderTrade(); });
    const pq = app.querySelector("#pq");
    if (pq) pq.oninput = () => { TS.q = pq.value; clearTimeout(pq._t); pq._t = setTimeout(() => { renderTrade(); const n = app.querySelector("#pq"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 200); };
    const share = app.querySelector("#share");
    if (share) share.onclick = () => {
      const url = location.href;
      const done = (ok) => { app.querySelector("#shared").textContent = ok ? "Link copied." : url; };
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => done(true), () => done(false)); else done(false);
    };
  }


  /* ---------------- Trade finder ---------------- */
  let FS = { q: "", target: null, owner: null, by: "all" };
  function allTargets() {
    const out = [];
    PL.players.forEach((p) => { if (p.team) out.push({ code: "p" + p.id, owner: p.team, label: p.name, sub: `${POS[p.pos] || p.pos} · ${fmt1(p.age)} · ${p.team}`, v: p.value }); });
    D.teams.forEach((t) => teamPickAssets(t.team).forEach((x) => out.push({ code: "k" + x.id, owner: t.team, label: `${t.team} owns ${x.label}`, sub: x.sub, v: x.val("bal") })));
    return out;
  }
  function findPackages(code, owner, by) {
    const X = assetById(owner, code);
    if (!X) return [];
    const mO = autoMode(owner);
    const vxO = X.val(mO);
    const res = [];
    if (X.val("bal") < 0) return capDumps(X, owner, by, mO);
    const teamsToTry = by === "all" ? D.teams.map((t) => t.team).filter((t) => t !== owner) : [by];
    for (const T of teamsToTry) {
      const mT = autoMode(T), vxT = X.val(mT);
      const pool = teamAssets(T).filter((a) => a.val("bal") >= 0.3).sort((a, b) => b.val("bal") - a.val("bal")).slice(0, 35)
        .map((a) => ({ a, o: a.val(mO), t: a.val(mT), b: a.val("bal") }));
      const n = pool.length;
      const cands = [];
      const consider = (idx) => {
        const pkgO = packageValue(idx.map((i) => pool[i].o)), pkgT = packageValue(idx.map((i) => pool[i].t));
        const rO = (pkgO - vxO) / (Math.max(Math.abs(pkgO), Math.abs(vxO)) + 10), rT = (vxT - pkgT) / (Math.max(Math.abs(vxT), Math.abs(pkgT)) + 10);
        if (rO < -0.05 || rT < -0.05) return;
        cands.push({ T, idx, rO, rT, score: -Math.min(rO, rT) + Math.abs(rO - rT) * 0.5 + 0.06 * (idx.length - 1), pkgB: packageValue(idx.map((i) => pool[i].b)) });
      };
      for (let i = 0; i < n; i++) {
        consider([i]);
        for (let j = i + 1; j < n; j++) {
          consider([i, j]);
          for (let k = j + 1; k < n; k++) consider([i, j, k]);
        }
      }
      cands.sort((x, y) => x.score - y.score);
      const seen = new Set(), keep = [];
      for (const c of cands) {
        const top = pool[c.idx[0]].a.id;
        if (seen.has(top)) continue;
        seen.add(top);
        keep.push({ ...c, assets: c.idx.map((i) => pool[i].a), mT });
        if (keep.length >= (by === "all" ? 1 : 6)) break;
      }
      res.push(...keep);
    }
    return { X, mO, list: res.sort((x, y) => x.score - y.score).slice(0, by === "all" ? 12 : 6) };
  }
  // A player whose contract makes his value negative can only be moved if his
  // team adds something. Find the smallest add-on that makes taking him fair,
  // among teams with the cap room to absorb him.
  function capDumps(X, owner, by, mO) {
    const p = PBY[X.id], hit = p && p.aav != null ? p.aav : 0;
    const own = teamAssets(owner).filter((a) => !(a.kind === X.kind && a.id === X.id) && a.val("bal") >= 0.3)
      .sort((a, b) => b.val("bal") - a.val("bal")).slice(0, 30);
    const teamsToTry = by === "all" ? D.teams.map((t) => t.team).filter((t) => t !== owner) : [by];
    const res = [];
    for (const T of teamsToTry) {
      if (PL.meta.contracts && teamCap(T).space < hit) continue;              // can't fit him
      const mT = autoMode(T);
      let best = null;
      const consider = (idx) => {
        const add = idx.map((i) => own[i]);
        const forT = X.val(mT) + packageValue(add.map((a) => a.val(mT)));     // what T gains
        const forO = X.val(mO) + packageValue(add.map((a) => a.val(mO)));     // what the owner gives up
        const rT = forT / (Math.abs(forT) + 10), rO = -forO / (Math.abs(forO) + 10);
        if (rT < -0.05 || rO < -0.05) return;
        const score = Math.abs(rT) + Math.abs(rO) + 0.06 * (idx.length - 1);
        if (!best || score < best.score) best = { T, mT, idx, score, assets: add };
      };
      for (let i = 0; i < own.length; i++) { consider([i]); for (let j = i + 1; j < own.length; j++) consider([i, j]); }
      if (best) res.push(best);
    }
    return { X, mO, dump: true, list: res.sort((a, b) => a.score - b.score).slice(0, by === "all" ? 12 : 6) };
  }

  function renderFinder() {
    setTab("finder");
    const q0 = parseQuery(location.hash);
    if (q0.t && q0.o && (q0.t !== FS.target || q0.o !== FS.owner)) { FS.target = q0.t; FS.owner = q0.o; FS.by = q0.by || "all"; }
    let body = "";
    if (!FS.target) {
      const q = FS.q.toLowerCase();
      const list = q.length >= 2 ? allTargets().filter((x) => x.label.toLowerCase().includes(q)).sort((a, b) => b.v - a.v).slice(0, 25) : [];
      body = `<div class="card"><input class="search" style="width:100%" id="fq" type="search" placeholder="Type a player's name, or a team abbreviation for its picks (e.g. CHI)" value="${esc(FS.q)}" aria-label="Find a player or pick">
        <div class="plist">${list.map((x) => `<button class="pitem" data-tgt="${x.code}" data-own="${x.owner}"><span><b>${esc(x.label)}</b><small>${esc(x.sub)}</small></span><span class="num">${fmt1(x.v)}</span></button>`).join("") || `<p class="muted small">${q.length >= 2 ? "Nothing matches." : "Start typing to search."}</p>`}</div></div>`;
    } else {
      const r = findPackages(FS.target, FS.owner, FS.by);
      const teamsSorted = D.teams.slice().sort((a, b) => cmp(a.name, b.name)).filter((t) => t.team !== FS.owner);
      if (!r.X) body = `<p>That asset isn't available any more.</p>`;
      else body = `
        <div class="card">
          <div class="small muted">Find fair trades for</div>
          <div style="font-size:18px;font-weight:700;margin:2px 0">${esc(r.X.label)} <span class="muted small">(${esc(tname(FS.owner))} · value ${fmt1(r.X.val("bal"))})</span></div>
          <div class="controls" style="margin:8px 0 0">
            <select class="search" id="fby" aria-label="Trade partner"><option value="all">Best offer from each team</option>${teamsSorted.map((t) => `<option value="${t.team}" ${FS.by === t.team ? "selected" : ""}>Offers from ${esc(t.name)}</option>`).join("")}</select>
            <button class="linkbtn" id="fnew">Pick someone else</button>
          </div>
        </div>
        ${r.dump ? `<p class="small">His contract is worth less than nothing in trade value (${fmt1(r.X.val("bal"))}), so ${esc(tname(FS.owner))} would have to add something to move him. These are the smallest add-ons that make taking him fair, from teams with the cap room to fit his ${money((PBY[r.X.id] || {}).aav)} cap hit.</p>` + (r.list.length ? r.list.map((c) => {
          const gO = grade(0, packageValue([r.X.val(r.mO)].concat(c.assets.map((a) => a.val(r.mO))))), gT = grade(packageValue([r.X.val(c.mT)].concat(c.assets.map((a) => a.val(c.mT)))), 0);
          const link = `#/trade?a=${FS.owner}&b=${c.T}&ma=${r.mO}&mb=${c.mT}&ga=${[FS.target].concat(c.assets.map((a) => a.kind + a.id)).join(".")}`;
          return `<div class="card">
            <div class="small muted">${esc(tname(c.T))} (${MODES[c.mT].label}) takes him if ${esc(tname(FS.owner))} adds</div>
            <ul class="alist" style="margin:4px 0 8px">${c.assets.map((a) => `<li><b>${esc(a.label)}</b> <span class="muted small">${esc(a.sub)} · ${fmt1(a.val("bal"))}</span></li>`).join("")}</ul>
            <div class="small">Grades: ${esc(tname(FS.owner))} <b>${gO.letter}</b> (${gO.word}) · ${esc(tname(c.T))} <b>${gT.letter}</b> (${gT.word})</div>
            <p style="margin:8px 0 0"><a class="linkbtn" href="${link}">Open in trade builder</a></p></div>`;
        }).join("") : `<p class="muted">No team with enough cap room would take him for an add-on of two pieces or fewer.</p>`) : r.list.length ? r.list.map((c) => {
          const gO = grade(packageValue(c.assets.map((a) => a.val(r.mO))), r.X.val(r.mO)), gT = grade(r.X.val(c.mT), packageValue(c.assets.map((a) => a.val(c.mT))));
          const link = `#/trade?a=${FS.owner}&b=${c.T}&ma=${r.mO}&mb=${c.mT}&ga=${FS.target}&gb=${c.assets.map((a) => a.kind + a.id).join(".")}`;
          return `<div class="card">
            <div class="small muted">${esc(tname(c.T))} (${MODES[c.mT].label}) sends</div>
            <ul class="alist" style="margin:4px 0 8px">${c.assets.map((a) => `<li><b>${esc(a.label)}</b> <span class="muted small">${esc(a.sub)} · ${fmt1(a.val("bal"))}</span></li>`).join("")}</ul>
            <div class="small">Grades: ${esc(tname(FS.owner))} <b>${gO.letter}</b> (${gO.word}) · ${esc(tname(c.T))} <b>${gT.letter}</b> (${gT.word})</div>
            <p style="margin:8px 0 0"><a class="linkbtn" href="${link}">Open in trade builder</a></p></div>`;
        }).join("") : `<p class="muted">No fair package found${FS.by === "all" ? "" : " from that team"} with up to three pieces.</p>`}`;
    }
    app.innerHTML = `
      <h1>Trade finder</h1>
      <p class="lede">Pick any player, prospect or pick, and the finder looks for packages of up to three pieces from other teams that both sides would grade as at least fair, using each team's team type and the quality-over-quantity rule.</p>
      ${body}`;
    const fq = app.querySelector("#fq");
    if (fq) { fq.oninput = () => { FS.q = fq.value; clearTimeout(fq._t); fq._t = setTimeout(() => { renderFinder(); const n = app.querySelector("#fq"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); }; if (!FS.q) fq.focus(); }
    app.querySelectorAll("[data-tgt]").forEach((b) => b.onclick = () => { location.hash = `#/finder?t=${b.dataset.tgt}&o=${b.dataset.own}`; });
    const fby = app.querySelector("#fby");
    if (fby) fby.onchange = () => { FS.by = fby.value; history.replaceState(null, "", `#/finder?t=${FS.target}&o=${FS.owner}&by=${FS.by}`); renderFinder(); };
    const fnew = app.querySelector("#fnew");
    if (fnew) fnew.onclick = () => { FS = { q: "", target: null, owner: null, by: "all" }; history.replaceState(null, "", "#/finder"); renderFinder(); };
  }

  /* ---------------- Real trades ---------------- */
  function realSide(tr, abbr, mode) {
    const side = tr.sides[abbr];
    const items = [];
    side.players.forEach((id) => { const p = PBY[id]; items.push({ label: p ? p.name : "Player " + id, sub: p ? `${POS[p.pos] || p.pos} · ${fmt1(p.age)}` : "not valued", v: p ? pVal(p, mode) : 0, vb: p ? p.value : 0, link: p ? "#/player/" + id : null }); });
    side.picks.forEach((g) => {
      let v = 0, vb = 0;
      g.keys.forEach((k) => {
        const rows = D.picks.filter((r) => pickKey(r) === k);
        const mine = rows.filter((r) => r.owner === abbr);
        (mine.length ? mine : rows).forEach((r) => { v += rowVal(r, mode); vb += r.value; });
      });
      items.push({ label: g.label, sub: "draft pick", v, vb });
    });
    return { items, total: packageValue(items.map((x) => x.v)), totalBal: packageValue(items.map((x) => x.vb)) };
  }
  function renderRealTrades() {
    setTab("trades");
    const cards = TR.map((tr) => {
      const [a, b] = tr.teams;
      const ma = autoMode(a), mb = autoMode(b);
      const A = realSide(tr, a, ma), B = realSide(tr, b, mb);           // what each team received
      const Ab = realSide(tr, b, ma), Ba = realSide(tr, a, mb);         // what each gave, in its own mode
      const ga = grade(A.total, Ab.total), gb = grade(B.total, Ba.total);
      const col = (abbr, S, g, mode) => `<div class="tcol">
        <div class="gcard"><div class="grade g${g.letter.replace("+", "p")}">${g.letter}</div><div><b>${esc(tname(abbr))}</b><br><span class="small muted">${g.word} · ${MODES[mode].label}</span></div></div>
        <div class="small muted" style="margin:6px 0 2px">Received (package value ${fmt1(S.totalBal)})</div>
        <ul class="alist">${S.items.map((x) => `<li>${x.link ? `<a href="${x.link}">${esc(x.label)}</a>` : esc(x.label)} <span class="muted">${fmt1(x.vb)}</span></li>`).join("")}</ul></div>`;
      const q = `a=${a}&b=${b}&ma=${ma}&mb=${mb}`;
      return `<div class="card">
        <div class="small muted">${new Date(tr.date + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}</div>
        <h2 style="margin:2px 0 10px">${esc(tr.title)}</h2>
        <div class="tgrid">${col(a, A, ga, ma)}${col(b, B, gb, mb)}</div>
        <p class="small" style="margin:8px 0 0"><a href="${tr.source}" target="_blank" rel="noopener">Trade details</a></p>
      </div>`;
    }).join("");
    app.innerHTML = `
      <h1>Real trades, graded</h1>
      <p class="lede">Recent NHL trades, graded with today's values, so a grade can change as players play and the standings move. Each team is graded with its team type from its playoff odds (win now above 60%, rebuilding below 25%). The numbers next to each asset are standard (balanced) trade value.</p>
      ${cards}
      <p class="small muted">Players are valued as they are now, on their new teams. A pick that has changed hands again since the trade is valued in full.</p>`;
  }

  /* ---------------- Standings & lottery ---------------- */
  const TCOLS = [
    { k: "gp", l: "GP", f: String }, { k: "ptpct", l: "Pts%", f: (v) => v.toFixed(3).replace(/^0/, "") },
    { k: "gfpg", l: "GF/GP", f: (v) => v.toFixed(2) }, { k: "gapg", l: "GA/GP", f: (v) => v.toFixed(2), asc: 1 },
    { k: "sfpg", l: "SF/GP", f: fmt1 }, { k: "sapg", l: "SA/GP", f: fmt1, asc: 1 },
    { k: "pp", l: "PP%", f: (v) => pct(v, 1) }, { k: "ppt", l: "PP TOI", f: mmss }, { k: "ppo", l: "PP/GP", f: fmt1 },
    { k: "pk", l: "PK%", f: (v) => pct(v, 1) }, { k: "pkt", l: "PK TOI", f: mmss, asc: 1 }, { k: "pko", l: "SH/GP", f: fmt1, asc: 1 },
    { k: "fo", l: "FO%", f: (v) => pct(v, 1) }, { k: "fog", l: "FO goals", f: plus1 },
    { k: "hitpg", l: "Hits/GP", f: fmt1 }, { k: "blkpg", l: "Blocks/GP", f: fmt1 }, { k: "tkpg", l: "TK/GP", f: fmt1 }, { k: "gvpg", l: "GV/GP", f: fmt1, asc: 1 },
    { k: "sow", l: "SO W", f: String }, { k: "sol", l: "SO L", f: String, asc: 1 },
    { k: "sop", l: "SO%", f: (v) => pct(v), get: (x) => ratio(x.sg, x.sa) }, { k: "sosp", l: "SO SV%", f: (v) => v.toFixed(3).replace(/^0/, ""), get: (x) => ratio(x.sos, x.sosa) },
  ];
  let tsSort = { k: "ptpct", dir: -1 };
  const standSeg = () => `<div class="controls"><div class="seg" role="group" aria-label="Show">${[["odds", "Standings and odds"], ["stats", "Team stats"]].map(([v, l]) => `<button data-sview="${v}" aria-pressed="${standView === v}">${l}</button>`).join("")}</div></div>`;
  const wireStandSeg = () => app.querySelectorAll("[data-sview]").forEach((b) => b.onclick = () => { standView = b.dataset.sview; renderStandings(); });
  function renderTeamStats() {
    const get = (c, a) => { const x = TST[a]; const v = c.get ? c.get(x) : x[c.k]; return v == null || !Number.isFinite(v) ? null : v; };
    const c = TCOLS.find((x) => x.k === tsSort.k), list = D.teams.filter((t) => TST[t.team]);
    list.sort((a, b) => { if (!c) return cmp(a.name, b.name) * tsSort.dir; const x = get(c, a.team), y = get(c, b.team); return x == null ? (y == null ? 0 : 1) : y == null ? -1 : cmp(x, y) * tsSort.dir; });
    let prev, r = 0;
    app.innerHTML = `
      <h1>Team stats</h1>
      <p class="lede">This regular season, all 32 teams. Tap a column to sort; the number beside each team is its rank in that column. Tap a team for its page, where every stat shows its NHL rank.</p>
      ${standSeg()}
      <div class="tablewrap stats"><table><thead><tr><th class="l sticky1" data-sort="name">Team${c ? "" : tsSort.dir < 0 ? " ↓" : " ↑"}</th>${TCOLS.map((x) => `<th data-sort="${x.k}">${x.l}${tsSort.k === x.k ? (tsSort.dir < 0 ? " ↓" : " ↑") : ""}</th>`).join("")}</tr></thead>
      <tbody>${list.map((t, i) => { const v = c ? get(c, t.team) : null; if (c && v != null) { if (r === 0 || v !== prev) r = i + 1; prev = v; }
        return `<tr class="click" data-team="${t.team}"><td class="l sticky1"><div class="teamcell"><b>${esc(t.name)}</b><span>${c && v != null ? "#" + r + " · " : ""}${t.w}-${t.l}-${t.otl}</span></div></td>${TCOLS.map((x) => { const y = get(x, t.team); return `<td class="num">${y == null ? "–" : x.k === (c && c.k) ? `<b>${x.f(y)}</b>` : x.f(y)}</td>`; }).join("")}</tr>`; }).join("")}</tbody></table></div>
      <p class="small muted">FO goals = estimated goals gained or lost on faceoffs (see Method). Hits, blocks, takeaways (TK) and giveaways (GV) are counted by each rink's scorers, and some count more generously than others. Shootouts are mostly luck over one season. None of these are added to team or player value.</p>`;
    wireStandSeg();
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => { const k = h.dataset.sort, x = TCOLS.find((y) => y.k === k); tsSort = tsSort.k === k ? { k, dir: -tsSort.dir } : { k, dir: k === "name" || (x && x.asc) ? 1 : -1 }; renderTeamStats(); });
    app.querySelectorAll("tr[data-team]").forEach((x) => x.onclick = () => { location.hash = "#/team/" + x.dataset.team; });
  }
  function renderStandings() {
    setTab("standings");
    if (standView === "stats" && TST && Object.values(TST).some((x) => x.hitpg != null)) return renderTeamStats();
    const rows = D.teams.map((t) => ({ t, top3: t.slot_dist_2027.slice(0, 3).reduce((a, b) => a + b, 0) }));
    const k = standSort.key;
    const ts = (r, key) => (TST && TST[r.t.team] ? TST[r.t.team][key] : null);
    const val = (r) => (k === "team" ? r.t.name : k === "top3" ? r.top3 : ["gf", "ga", "gd", "pp", "pk"].includes(k) ? ts(r, k) : r.t[k]);
    rows.sort((a, b) => cmp(val(a), val(b)) * standSort.dir);
    const th = (key, label, cls) => sortTh(standSort, key, label, cls);
    let prevS, rS = 0;
    rows.forEach((r, i) => { const v = val(r); if (rS === 0 || v !== prevS) rS = i + 1; prevS = v; r.rk = k === "team" ? i + 1 : rS; });
    const pc = (v) => (v == null ? "–" : (v * 100).toFixed(1) + "%");
    app.innerHTML = `
      <h1>Standings, playoff odds and lottery odds</h1>
      <p class="lede">The rest of the season is simulated ${D.sims.toLocaleString()} times from each team's goal share so far, pulled toward what its current roster is expected to do. "#1 pick" and "Top 3" include the draft lottery.</p>
      ${TST && Object.values(TST).some((x) => x.hitpg != null) ? standSeg() : ""}
      <div class="tablewrap"><table>
        <thead><tr><th class="num" title="Rank in the sorted column">#</th>${th("team", "Team", "l")}${th("gp", "GP", "hide-sm")}${th("pts", "Pts")}${TST ? th("gf", "GF", "hide-sm") + th("ga", "GA", "hide-sm") + th("gd", "Diff", "hide-sm") + th("pp", "PP%", "hide-sm") + th("pk", "PK%", "hide-sm") : ""}${th("proj_pts", "Proj. pts", "hide-sm")}${th("playoff_prob", "Playoffs")}${th("first_pick_prob", "#1 pick")}${th("top3", "Top 3", "hide-sm")}${th("exp_slot_2027", "Avg. pick", "hide-sm")}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="click" data-team="${r.t.team}">
          <td class="num muted">${r.rk}</td>
          <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${DIV[r.t.div] || r.t.div}</span></div></td>
          <td class="num hide-sm">${r.t.gp}</td><td class="num">${r.t.pts}</td>${TST ? `<td class="num hide-sm">${ts(r, "gf") ?? "–"}</td><td class="num hide-sm">${ts(r, "ga") ?? "–"}</td><td class="num hide-sm">${signed(ts(r, "gd"))}</td><td class="num hide-sm">${pc(ts(r, "pp"))}</td><td class="num hide-sm">${pc(ts(r, "pk"))}</td>` : ""}<td class="num hide-sm">${fmt1(r.t.proj_pts)}</td>
          <td class="num">${pctSmart(r.t.playoff_prob)}</td><td class="num">${pctSmart(r.t.first_pick_prob)}</td>
          <td class="num hide-sm">${pctSmart(r.top3)}</td><td class="num hide-sm">${fmt1(r.t.exp_slot_2027)}</td></tr>`).join("")}
        </tbody></table></div>`;
    app.querySelectorAll("th[data-sort]").forEach((h) => h.onclick = () => {
      const key = h.dataset.sort;
      standSort = standSort.key === key ? { key, dir: -standSort.dir } : { key, dir: key === "team" || key === "exp_slot_2027" || key === "ga" ? 1 : -1 };
      renderStandings();
    });
    app.querySelectorAll("tr[data-team]").forEach((r) => r.onclick = () => { location.hash = "#/team/" + r.dataset.team; });
    wireStandSeg();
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
    s += `<path d="${path((d) => d.career)}" fill="none" stroke="var(--s2)" stroke-width="2"/>`;
    s += `<path d="${path((d) => d.trade[0])}" fill="none" stroke="var(--s3)" stroke-width="2"/>`;
    s += `<text x="${x(1) + 10}" y="${y(c[0].value) + 4}" font-size="11.5" fill="var(--ink)">Paper: ${fmt1(c[0].value)}</text>`;
    s += `<text x="${x(1) + 10}" y="${y(c[0].career) + 4}" font-size="11.5" fill="var(--ink)">Above replacement: ${fmt1(c[0].career)}</text>`;
    s += `<text x="${x(1) + 10}" y="${y(c[0].trade[0]) + 4}" font-size="11.5" fill="var(--ink)">2027 trade value: ${fmt1(c[0].trade[0])}</text>`;
    s += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--ink-2)" stroke-dasharray="3 3" visibility="hidden"/>`;
    s += `<circle id="xd1" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<circle id="xd2" r="5" fill="var(--s3)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<circle id="xd3" r="5" fill="var(--s2)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect id="ov" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg>`;
    app.innerHTML = `
      <h1>What each pick is worth</h1>
      <p class="lede"><b>Paper</b> is the expected career point shares at each pick from the regression in "When Losing Pays" (3,768 players drafted 2000–2015). <b>Above replacement</b> re-fits the same curve on drafts 2000–2009, whose careers are mostly complete, counting only point shares above what a call-up from the minors would earn. <b>Trade value</b>, the unit used everywhere else on the site, spreads that career over the seasons after the draft the way past careers unfolded and counts each later season 10% less, so picks compare directly with players.</p>
      <div class="legend"><span><i style="background:var(--s1)"></i>Paper: career point shares</span><span><i style="background:var(--s2)"></i>Career above replacement</span><span><i style="background:var(--s3)"></i>2027 trade value</span></div>
      <div class="card"><div class="chart" id="valchart">${s}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th>Pick</th><th>Paper</th><th>Above repl.</th><th>2027</th><th class="hide-sm">2028</th><th class="hide-sm">2029</th></tr></thead><tbody>
          ${c.map((d) => `<tr><td class="num">${d.pick}</td><td class="num">${fmt1(d.value)}</td><td class="num">${fmt1(d.career)}</td><td class="num">${fmt1(d.trade[0])}</td><td class="num hide-sm">${fmt1(d.trade[1])}</td><td class="num hide-sm">${fmt1(d.trade[2])}</td></tr>`).join("")}
          </tbody></table></div></details>
      </div>`;
    const svg = app.querySelector("#valchart svg");
    const ov = svg.querySelector("#ov"), xh = svg.querySelector("#xh"), d1 = svg.querySelector("#xd1"), d2 = svg.querySelector("#xd2"), d3 = svg.querySelector("#xd3");
    const move = (e) => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
      const p = Math.min(c.length, Math.max(1, Math.round(1 + ((loc.x - m.l) / iw) * (c.length - 1))));
      const d = c[p - 1];
      xh.setAttribute("x1", x(p)); xh.setAttribute("x2", x(p)); xh.setAttribute("visibility", "visible");
      d1.setAttribute("cx", x(p)); d1.setAttribute("cy", y(d.value)); d1.setAttribute("visibility", "visible");
      d2.setAttribute("cx", x(p)); d2.setAttribute("cy", y(d.trade[0])); d2.setAttribute("visibility", "visible");
      d3.setAttribute("cx", x(p)); d3.setAttribute("cy", y(d.career)); d3.setAttribute("visibility", "visible");
      showTip(e, `Pick <b>${p}</b> (round ${Math.ceil(p / 32)})<br>Paper career point shares <b>${fmt1(d.value)}</b><br>Career above replacement <b>${fmt1(d.career)}</b><br>Trade value: 2027 <b>${fmt1(d.trade[0])}</b> · 2028 ${fmt1(d.trade[1])} · 2029 ${fmt1(d.trade[2])}`);
    };
    ov.addEventListener("pointermove", move);
    ov.addEventListener("pointerdown", move);
    ov.addEventListener("pointerleave", () => { hideTip(); [xh, d1, d2, d3].forEach((el) => el.setAttribute("visibility", "hidden")); });
  }

  /* ---------------- Method ---------------- */
  /* ---------------- Free agents ---------------- */
  const faSort = { k: "value", dir: -1 };
  const faState = { kind: "now", grp: "all", type: "all" };
  /* ---- GM mode: sign a free agent ----
     Pick a team, a cap hit and a term within the CBA limits (league minimum to
     20% of the cap; 7 years to re-sign with his last team, 6 elsewhere). Shows
     cap room after, what the deal is worth against his fair cap hit each
     season, a contract grade, and how the team's playoff chances move. */
  const minIn = (y) => ({ 2025: 0.775, 2026: 0.85, 2027: 0.9, 2028: 0.95, 2029: 1.0 }[y] || 1.0 * Math.pow(1.05, y - 2029));
  // fair cap hit as a share of the cap, n seasons from now (players.py fair_share: the league minimum plus an amount that grows with value)
  function fairPctAt(p, n) {
    const c = PL.meta.contracts, b = c.coef, s = p.s.concat(new Array(30).fill(0)), proj = Math.max(0, (s[n + 1] + s[n + 2] + s[n + 3]) / 3), low = minIn(YR() + n) / capIn(YR() + n);
    const v = c.form === "min+sqrt" ? low + Math.max(0, b[0] * proj + b[1] * Math.sqrt(proj) + (p.grp === "G" ? b[2] * proj : 0))
      : b[0] + b[1] * proj + b[2] * proj * proj + b[3] * (p.age + n < 26 ? 1 : 0);          // GM games saved before December 16, 2026
    return Math.min(PL.meta.max_share || 0.2, Math.max(v, low));
  }
  function renderSign() {
    setTab("fa");
    const q = parseQuery(location.hash), p = PBY[+q.p];
    if (!p || p.status !== "fa") { app.innerHTML = `<h1>Sign a free agent</h1><p>Pick an unsigned player from <a href="#/fa">Free agents</a>.</p>`; return; }
    const teams = D.teams.slice().sort((x, y) => cmp(x.name, y.name)), t = teams.some((x) => x.team === q.t) ? q.t : "";
    const own = t && p.last_team === t, maxYrs = own ? 7 : 6, minAav = minIn(2026), maxAav = Math.round((PL.meta.max_share || 0.2) * capIn(2026) * 100) / 100;
    const aav = q.aav != null && !isNaN(+q.aav) ? +q.aav : Math.round((p.next_aav || p.fair || minAav) * 100) / 100;
    const yrs = Math.max(1, Math.min(7, q.y ? +q.y : 3));
    const set = (o) => { const v = { p: p.id, t, aav, y: yrs, ...o }; location.hash = `#/sign?p=${v.p}${v.t ? "&t=" + v.t : ""}&aav=${v.aav}&y=${v.y}`; };
    const errs = [];
    if (aav < minAav - 1e-9) errs.push(`The cap hit must be at least the league minimum, ${money(minAav)}.`);
    if (aav > maxAav + 1e-9) errs.push(`The cap hit can't be more than 20% of the cap, ${money(maxAav)}.`);
    if (yrs > maxYrs) errs.push(`${own ? "Re-signing with his last team" : "Signing with a new team"} allows at most ${maxYrs} years.`);
    let body = "";
    if (t && !errs.length) {
      const k = PL.meta.contracts.k_share, played = PL.meta.season_share_played || 0, rows = [];
      let sur = 0, onice = 0, surM = 0;
      for (let n = 0; n < yrs; n++) {
        const cap = capIn(2026 + n), f = n === 0 ? 1 - played : 1, fair = fairPctAt(p, n) * cap;
        const sv = (fair - aav) * f / (k * cap), ov = (p.s[n] || 0);
        sur += Math.pow(0.9, n) * sv; onice += Math.pow(0.9, n) * ov; surM += (fair - aav) * f;
        rows.push(`<tr><td class="l">${n === 0 ? "Rest of 2026–27" : seasonLabel(2026 + n)}</td><td class="num">${money(fair)}</td><td class="num">${fmt1(ov)}</td><td class="num">${sv > 0 ? "+" : ""}${fmt1(sv)}</td></tr>`);
      }
      const ratio = surM / Math.max(1, aav * yrs);
      const g = [[0.4, "A+"], [0.2, "A"], [0.05, "B+"], [-0.05, "B"], [-0.2, "C"], [-0.4, "D"], [-1e9, "F"]].find(([x]) => ratio >= x)[1];
      const room = teamCap(t).space - aav;
      let odds = "";
      if (p.rp != null && D.sim && TST && D.settings.roster_prior) {
        const ck = `sign|${t}|${p.id}`;
        if (!simCache[ck]) { const [b, a] = simPlayoffs([teamRatings({}), teamRatings({ [t]: p.rp })]); simCache[ck] = { b, a }; }
        const { b, a } = simCache[ck], i = b.names.indexOf(t), d = Math.round((a.made[i] - b.made[i]) * 100);
        odds = `<p class="small"><b>Playoff chances this season:</b> ${pctSmart(b.made[i])} → <b>${pctSmart(a.made[i])}</b> (${d > 0 ? "+" : ""}${d}); projected points ${fmt1(b.pts[i])} → ${fmt1(a.pts[i])}. He adds ${p.rp > 0 ? "+" : ""}${fmt1(p.rp)} goals per 82 to the roster.</p>`;
      }
      body = `<div class="card result">
        <div class="gcard"><div class="grade g${g.replace("+", "p")}">${g}</div><div><b>${esc(p.name)} to ${esc(team(t).name)}</b><br><span class="small">${money(aav)} × ${yrs} year${yrs === 1 ? "" : "s"} · ${surM >= 0 ? "saves" : "costs"} ${money(Math.abs(surM))} against his fair pay over the deal</span></div></div>
        <p><button class="more" id="signgm">Sign him in GM mode</button></p>
        <p class="small"><b>Value of the deal:</b> on-ice ${fmt1(onice)} + contract ${sur > 0 ? "+" : ""}${fmt1(sur)} = <b>${fmt1(onice + sur)}</b> (point shares above a call-up, each later season counted 10% less, as everywhere on the site).</p>
        <p class="small"><b>Cap room after signing:</b> ${money(room)}${room < 0 ? " ⚠ over the cap: the team would have to clear space first" : ""} (estimated, from known and estimated cap hits).</p>
        ${odds}
        <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Season</th><th>Fair cap hit</th><th>On-ice value</th><th>Contract value</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>
      </div>`;
    }
    app.innerHTML = `<p><a href="#/player/${p.id}">← ${esc(p.name)}</a></p>
      <h1>Sign ${esc(p.name)}</h1>
      <p class="lede">GM mode: offer a contract and see what it does to the team. Fair cap hit today: <b>${money(p.fair)}</b>${p.next_aav ? `; projected next contract ${money(p.next_aav)}` : ""}. Last NHL team: ${esc(p.last_team || "–")}.</p>
      <div class="card">
        <label class="small muted" for="st">Team</label>
        <select class="search wide" id="st"><option value="">Choose a team</option>${teams.map((x) => `<option value="${x.team}" ${x.team === t ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px">
          <label class="small">Cap hit ($M)<br><input class="search" id="sa" type="number" step="0.05" min="${minAav}" max="${maxAav}" value="${aav}" style="width:120px"></label>
          <label class="small">Years<br><select class="search" id="sy">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === yrs ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        </div>
        <div class="small muted" style="margin-top:8px">CBA limits: ${money(minAav)} to ${money(maxAav)} a season; up to 7 years to re-sign with his last team, 6 with a new one.</div>
        ${errs.length ? `<p class="small" style="color:var(--bad, #b00020)">⚠ ${errs.join("<br>⚠ ")}</p>` : ""}
      </div>
      ${t ? body : `<p class="small muted">Choose a team to see the deal.</p>`}`;
    document.getElementById("st").onchange = (e) => set({ t: e.target.value });
    document.getElementById("sa").onchange = (e) => set({ aav: Math.round(+e.target.value * 100) / 100 });
    document.getElementById("sy").onchange = (e) => set({ y: +e.target.value });
    const sg = document.getElementById("signgm");
    if (sg) sg.onclick = () => { if (gmAdd({ type: "sign", p: p.id, t, aav, y: yrs })) location.hash = "#/gm"; };
  }

  /* ================= GM mode =================
     Your game is saved in this browser: your team, your moves and how far you've
     played (localStorage), plus a frozen copy of the site's data and every result
     so far (IndexedDB), so nothing changes when the site updates.
     The season: make moves and answer offers now, play to a stop in late January
     and to deadline day (more offers at each), then finish it (playoffs, lottery).
     The summer: decide on your expiring contracts, bid for free agents day by day
     against the other teams, then play 2027-28.
     Nobody has two lottery advances in five years yet, so that rule doesn't
     bind in 2027. */
  const GM_KEY = "nhlgm-v1";
  const gmNew = () => ({ v: 2, team: "", moves: [], pos: 0, seed: null, off: {}, resign: {}, mkt: null, played28: null, dr: {}, more: [], hist: [], gen: 3, fz: null });
  function gmLoad() {
    try {
      let raw = gmMem;                                                // storage blocked: the game lives as long as the page
      try { raw = localStorage.getItem(GM_KEY) || raw; } catch (e) { /* storage off */ }
      const g = JSON.parse(raw || "null");
      if (g && g.v === 2) { if (!g.more) { g.more = g.y2 ? [{ resign: {}, mkt: null, shed: [], dr: {}, ...g.y2 }] : []; g.hist = []; delete g.y2; } return g; }
      if (g && g.moves) return { ...gmNew(), team: g.team || "", moves: g.moves.map((m) => ({ ...m, at: 0 })), seed: g.played || null, pos: g.played ? 9 : 0, resign: g.resign || {} };   // saves from before stops and bidding
    } catch (e) { /* storage off */ }
    return gmNew();
  }
  let gmMem = null;
  function gmSave(x) { const g = x.root || x, raw = JSON.stringify(g); try { localStorage.setItem(GM_KEY, raw); gmMem = null; } catch (e) { gmMem = raw; } }

  /* ---- The frozen copy ----
     Everything on the site reads D, PL, TST...; within() points them at another
     copy of the data while a function runs. */
  const grab = () => ({ D, PL, PBY, TST, LN, PF, AV, simCache });
  const put = (x) => { D = x.D; PL = x.PL; PBY = x.PBY; TST = x.TST; LN = x.LN; PF = x.PF; AV = x.AV; simCache = x.simCache; };
  function within(b, fn) {
    if (!b || b.D === D) return fn();
    const keep = grab();
    put(b);
    try { return fn(); } finally { Object.assign(b, { PF, AV, simCache }); put(keep); }
  }
  function bundle(d, pl, tst, ln) {
    const b = { D: d, PL: pl, PBY: Object.fromEntries(pl.players.map((p) => [p.id, p])), TST: tst, LN: ln, PF: null, AV: null, simCache: {} };
    if (d === D) return Object.assign(b, { PF, AV, simCache });
    within(b, buildPickFactors);
    return b;
  }
  let FZ = null;                                  // { id, when, b: data bundle, bs: later seasons' bundles by number, runs: results }
  function idb(mode, fn) {
    return new Promise((res) => {
      try {
        const o = indexedDB.open("nhlgm", 1);
        o.onupgradeneeded = () => o.result.createObjectStore("kv");
        o.onerror = o.onblocked = () => res(null);
        o.onsuccess = () => {
          try {
            const tx = o.result.transaction("kv", mode), rq = fn(tx.objectStore("kv"));
            tx.oncomplete = () => { o.result.close(); res(rq ? rq.result : true); };
            tx.onerror = tx.onabort = () => res(null);
          } catch (e) { res(null); }
        };
      } catch (e) { res(null); }
    });
  }
  async function fzOpen() {
    const id = gmLoad().fz;
    if (!id) return;
    const x = await idb("readonly", (s) => s.get("data")), r = await idb("readonly", (s) => s.get("runs"));
    if (x && x.id === id) FZ = { id, when: x.when, b: bundle(x.D, x.PL, x.TST, null), bs: {}, runs: r && r.id === id ? r.runs : {} };
    const last = gmLoad().more.length + 1;
    for (const n of [last - 1, last]) {
      const y = FZ && n > 1 ? await idb("readonly", (s) => s.get(bKey(n))) : null;
      if (y && y.id === id) FZ.bs[n] = bundle(y.D, y.PL, y.TST, null);
    }
  }
  function fzTake(g) {                            // freeze the site's data as it is now (call with the live data in place)
    g.fz = "g" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    FZ = { id: g.fz, when: D.generated_utc, b: bundle(D, PL, TST, LN), bs: {}, runs: {} };
    const rec = { id: FZ.id, when: FZ.when, D, PL, TST };
    const mine = FZ;
    idb("readwrite", (s) => s.put(rec, "data")).then((r) => { if (r === null) { mine.unsaved = true; if (FZ === mine && /^#\/gm(\?|$)/.test(location.hash)) renderGM(); } });
    fzRuns();
  }
  const fzRuns = () => { if (FZ) { const rec = { id: FZ.id, runs: FZ.runs }; idb("readwrite", (s) => s.put(rec, "runs")); } };
  const gmData = (g) => (g.fz && FZ && FZ.id === g.fz ? (g.root ? FZ.bs[g.n] : FZ.b) : null);

  // league after a list of moves: player -> team, signings, cap changes, pick owners, roster-strength changes
  function gmWorld(g) {
    const teamOf = {}, signed = {}, capDelta = {}, delta = {}, pickOwner = {}, retained = {};
    const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    for (const m of g.moves) {
      if (m.type === "trade") {
        for (const [from, to, codes] of [[m.a, m.b, m.ga], [m.b, m.a, m.gb]]) {
          for (const c of codes) {
            if (c[0] === "p") {
              const p = PBY[+c.slice(1)]; if (!p) continue;
              const r = (m.ret || {})[c] || 0, hit = p.aav != null ? p.aav * (1 - r / 100) : 0;
              teamOf[p.id] = to; add(capDelta, from, -hit); add(capDelta, to, hit);
              if (r) retained[p.id] = { pct: r, by: from };
              if (p.rp != null && p.status === "roster") { add(delta, from, -p.rp); add(delta, to, p.rp); }
            } else {
              const key = c.slice(1);
              if (pickOwner[key] ? pickOwner[key] === from : D.picks.some((r) => pickKey(r) === key && r.owner === from)) pickOwner[key] = to;
            }
          }
        }
      } else if (m.type === "sign") {
        const p = PBY[m.p]; if (!p) continue;
        teamOf[p.id] = m.t; signed[p.id] = m; add(capDelta, m.t, m.aav);
        if (p.rp != null) add(delta, m.t, p.rp);
      }
    }
    return { teamOf, signed, capDelta, delta, pickOwner, retained };
  }

  /* ---- Other teams' trades during the season ----
     How many, when and between whom comes from the 11 weeks before the last five
     deadlines (2022-2026, Wikipedia's transaction lists): about 46 trades a season
     involving a player with 25+ NHL games, 40% of them on deadline day and three
     quarters in the last week; 77% send a regular one way for picks, prospects or
     spare parts (mostly from teams out of the race to teams in it), 23% swap
     regulars. The season is played in date order, and on each trade day a team
     buys or sells by its playoff odds at that point of this particular season.
     Every trade has to grade as fair or better for both teams with the site's own
     values and team types, and fit the cap and the retention rules. Nothing moves
     twice (a contract can't be retained on again within 75 regular-season days). */
  const TRADE_DAYS = [[140, 1.6], [125, 1.6], [110, 1.6], [95, 2], [79, 2], [62, 1.4], [52, 1.4], [44, 1.3], [37, 1.3], [31, 1.3], [25, 1.2], [17, 1.0], [9, 2.9], [5, 2.9], [3, 2.8], [2, 4.6], [1, 5.8], [0, 18.3]];   // days before the deadline, average trades
  const SWAP_SHARE = 0.23;
  const modeAt = (o) => (o >= 0.6 ? "win" : o <= 0.25 ? "reb" : "bal");
  const gradeR = (gets, gives) => (gets - gives) / (Math.max(Math.abs(gets), Math.abs(gives)) + 10);
  // AV: every asset's value by team type (doesn't depend on who owns it)
  function assetVal(code) {
    if (!AV || AV.d !== D) AV = { d: D, v: {}, rows: {} };
    if (!AV.n) { AV.n = 1; D.picks.forEach((r) => { if (r.prob >= 0.995) AV.rows["k" + pickKey(r)] = r; }); }
    if (!AV.v[code]) AV.v[code] = Object.fromEntries(Object.keys(MODES).map((m) => [m, code[0] === "p" ? pVal(PBY[+code.slice(1)], m) : AV.rows[code] ? rowVal(AV.rows[code], m) : 0]));
    return AV.v[code];
  }
  const retVal = (p, pct, mode) => retainedSeasons(p, pct).reduce((a, v, n) => a + MODES[mode].w(n) * v, 0);
  const seasonsAfter = (p) => (p.exp ? Math.max(0, p.exp - YR() - 1) + (p.ext ? p.ext[1] : 0) : null);       // 0 = deal ends this summer
  // the site's cap figures run high until every cap hit is confirmed (injured players and estimates are counted),
  // and no real team can be over, so a team shown with less than this is taken to have this much room
  const MIN_ROOM = 2.5;
  // long-time faces of a franchise (drafted by the team, 700+ NHL games) aren't moved, and usually can veto a trade
  const starsOf = (X) => X.ros.slice().sort((a, b) => b.pvalue - a.pvalue).slice(0, 3);          // a team's three best players by on-ice value
  const icon = (p, a) => !!(p.draft && p.draft[3] === a && p.cgp >= 700);
  const kid = (p) => p.age < 25 && p.value >= 12;                                                     // a young cornerstone: never sold for futures or a veteran, only (rarely) for another kid
  function leagueState(W, mine, rnd) {
    const T = {}, avail = {};
    D.teams.forEach((x) => { T[x.team] = { ros: [], fut: [], space: Math.max(D.capRoom ? 0 : MIN_ROOM, PL.meta.contracts ? teamCap(x.team).space - (W.capDelta[x.team] || 0) : 0), retN: 0, retAmt: 0, n: 0, firsts: 0 }; });
    PL.players.forEach((p) => { if (p.status === "roster") avail[p.id] = rnd(); });        // each season a different set of players is on the block
    PL.players.forEach((p) => {
      const x = T[W.teamOf[p.id] || p.team]; if (!x) return;
      if (p.status === "roster" || W.signed[p.id]) x.ros.push(p);
      else if (p.status === "prospect" && p.value >= 0.3) x.fut.push("p" + p.id);
    });
    D.picks.forEach((r) => { if (r.prob < 0.995 || r.value < 0.2) return; const x = T[W.pickOwner[pickKey(r)] || r.owner]; if (x) x.fut.push("k" + pickKey(r)); });
    Object.entries(W.retained).forEach(([id, r]) => { const x = T[r.by], p = PBY[id]; if (x && p) { x.retN += 1; x.retAmt += (p.aav || 0) * r.pct / 100; } });
    const moved = new Set(Object.keys(W.teamOf).map((id) => "p" + id).concat(Object.keys(W.pickOwner).map((k) => "k" + k)));   // your trades stay put
    return { T, moved, mine, avail };
  }
  // chance each team makes the playoffs from a point in this season
  function oddsFrom(pts0, rw0, left, P, rnd, N) {
    const st = D.settings, n = D.teams.length, made = new Float64Array(n), groups = {};
    D.teams.forEach((t, i) => { ((groups[t.conf] = groups[t.conf] || {})[t.div] = groups[t.conf][t.div] || []).push(i); });
    for (let s = 0; s < N; s++) {
      const pts = pts0.slice(), rw = rw0.slice();
      for (const g of left) {
        const hw = rnd() < P[g.j], ot = rnd() < st.p_ot;
        if (hw) { pts[g.h] += 2; if (ot) pts[g.a] += 1; else rw[g.h] += 1; } else { pts[g.a] += 2; if (ot) pts[g.h] += 1; else rw[g.a] += 1; }
      }
      const tie = pts.map(() => rnd()), by = (x, y) => pts[y] - pts[x] || rw[y] - rw[x] || tie[y] - tie[x];
      for (const divs of Object.values(groups)) {
        let rest = [];
        for (const l of Object.values(divs)) { const o = l.slice().sort(by); o.slice(0, 3).forEach((i) => { made[i] += 1; }); rest = rest.concat(o.slice(3)); }
        rest.sort(by).slice(0, 2).forEach((i) => { made[i] += 1; });
      }
    }
    return Object.fromEntries(D.teams.map((t, i) => [t.team, made[i] / N]));
  }
  const pickW = (items, w, rnd) => { const tot = items.reduce((a, x) => a + w(x), 0); if (!(tot > 0)) return null; let u = rnd() * tot; for (const x of items) { u -= w(x); if (u <= 0) return x; } return items[items.length - 1]; };
  const rpOf = (p) => (p.rp != null ? p.rp : 0);
  // how much better he is than the player whose job he'd take (third-line forward, second-pair defenceman, starting goalie), or at least a spare
  function needFor(X, p) {
    const same = X.ros.filter((q) => q.grp === p.grp).map(rpOf).sort((a, b) => b - a), at = (k) => (same[k - 1] != null ? same[k - 1] : -3);
    if (p.grp === "G") return rpOf(p) - at(1);
    const [k1, k2] = p.grp === "F" ? [9, 13] : [4, 7];
    return Math.max(rpOf(p) - at(k1), 0.3 * (rpOf(p) - at(k2)));
  }
  const fits = (X, add) => add <= Math.max(0, X.space) + 1e-9;            // a trade can't add more salary than the room left
  // spare parts a team would send back to make the money work: outside its top seven forwards or top four defencemen
  const depthOf = (X, a, L) => ["F", "D"].flatMap((gr) => X.ros.filter((q) => q.grp === gr).sort((x, y) => rpOf(y) - rpOf(x)).slice(gr === "F" ? 7 : 4))
    .filter((q) => q.aav != null && q.aav <= 6 && q.exp && q.value <= 4 && !L.moved.has("p" + q.id) && !icon(q, a) && L.avail[q.id] < 0.6);
  const bestCombo = (pool, base, test) => {                   // best package of up to 3 futures on top of `base`
    let best = null;
    const n = pool.length, go = (ids) => { const r = test(ids.map((i) => pool[i])); if (r != null && (!best || r > best.s)) best = { s: r, ids: ids.map((i) => pool[i]) }; };
    if (base) go([]);
    for (let i = 0; i < n; i++) { go([i]); for (let j = i + 1; j < n; j++) { go([i, j]); if (n <= 16) for (let k = j + 1; k < n; k++) go([i, j, k]); } }
    return best;
  };
  /* opt: an offer to you. opt.seller / opt.buyer = your team's side; opt.tgt = the
     least your side should grade. The other team then proposes the package that's
     best for it, and opt.alt is what it would say if you asked for more. */
  function tradeForFutures(L, odds, rnd, opt = {}) {
    const teams = Object.keys(L.T).filter((a) => a !== L.mine), T = L.T, offer = opt.seller || opt.buyer;
    const S = opt.seller || pickW(teams, (a) => (odds[a] <= 0.25 ? 1 : odds[a] < 0.6 ? 0.35 : 0.05) / (1 + 0.5 * T[a].n), rnd);
    const X = T[S], mS = modeAt(odds[S]), top = starsOf(X);
    const chip = pickW(X.ros, (p) => {
      const left = seasonsAfter(p);
      if (left == null || p.aav == null || p.gp < 10 || p.rp == null || L.moved.has("p" + p.id) || icon(p, S) || kid(p)) return 0;
      const walk = left === 0 && p.fa === "UFA";                                            // can leave for nothing this summer
      if (!(L.avail[p.id] < (walk ? 0.65 : 0.45))) return 0;
      const term = walk ? 1 : left === 0 ? 0.12 : left === 1 ? 0.15 : left <= 3 ? 0.07 : 0.02;
      const age = p.age < 23 ? 0.02 : p.age < 26 ? 0.3 : p.age < 33 ? 1 : 0.7;
      return term * age * Math.min(3, Math.max(0.15, (p.rp + 2) / 3)) * (left > 0 && top.includes(p) ? 0.05 : 1);
    }, rnd);
    if (!chip) return null;
    const code = "p" + chip.id, after = seasonsAfter(chip), maxKeep = after <= 1 ? 50 : after <= 3 ? 25 : 0;      // nobody keeps paying on a long deal
    const buyers = (opt.buyer ? [opt.buyer] : teams.filter((a) => a !== S && odds[a] > 0.25)).map((a) => ({ a, need: needFor(T[a], chip) })).filter((b) => b.need > (chip.grp === "G" ? 1 : 0.3))
      .map((b) => ({ ...b, w: b.need * (odds[b.a] >= 0.6 ? 1 : 0.45) / (1 + 0.7 * T[b.a].n) * (0.5 + rnd()) })).sort((x, y) => y.w - x.w).slice(0, 5);
    let best = null;
    for (const b of buyers) {
      const Y = T[b.a], mB = modeAt(odds[b.a]), hitAt = (pct) => chip.aav * (1 - pct / 100);
      const canKeep = (pct) => !pct || (pct <= maxKeep && chip.aav >= 2 && X.retN < 3 && X.retAmt + chip.aav * pct / 100 <= 0.15 * capIn(YR()));
      const back = (pct) => depthOf(Y, b.a, L).filter((q) => rpOf(q) <= rpOf(chip) - 0.5 && fits(Y, hitAt(pct) - q.aav) && fits(X, q.aav - hitAt(pct)))
        .sort((q, z) => (seasonsAfter(q) - seasonsAfter(z)) || q.aav - z.aav)[0];
      let deal = fits(Y, chip.aav) ? { pct: 0 } : null;
      const keepFirst = rnd() < 0.4, kept = [25, 50].filter(canKeep).find((pct) => fits(Y, hitAt(pct)));
      if (!deal && keepFirst && kept) deal = { pct: kept };                                 // the seller keeps part of his cap hit,
      if (!deal) { const q = back(0); if (q) deal = { pct: 0, back: q }; }                    // or a contract comes back,
      if (!deal && kept) deal = { pct: kept };
      if (!deal && canKeep(50)) { const q = back(50); if (q) deal = { pct: 50, back: q }; }   // or both
      if (!deal) continue;
      const worth = (m) => assetVal(code)[m] + retVal(chip, deal.pct, m), giveS = worth(mS), getB = worth(mB), std = worth("bal");
      if (getB < 0.4) continue;
      const base = deal.back ? ["p" + deal.back.id] : [], isFirst = (c) => c[0] === "k" && c.split("-")[1] === "1";
      const pool = Y.fut.filter((c) => !L.moved.has(c) && assetVal(c)[mS] >= 0.25 && assetVal(c)[mB] <= getB * 1.3 + 1 && !(isFirst(c) && Y.firsts >= 2)).sort((c, d) => assetVal(d).bal - assetVal(c).bal).slice(0, getB > 12 ? 16 : 24);
      const sides = (fut) => { const all = base.concat(fut); return [gradeR(packageValue(all.map((c) => assetVal(c)[mS])), giveS), gradeR(getB, packageValue(all.map((c) => assetVal(c)[mB])))]; };
      const maxFirsts = Math.min(2 - Y.firsts, chip.value >= 15 ? 2 : 1);                        // two a season at most, and two in one deal only for a top-of-the-lineup player
      const propose = (tgt, floor) => bestCombo(pool, base.length, (fut) => {                    // an offer to you: best for them, at least `tgt` for you
        if (fut.filter(isFirst).length > maxFirsts) return null;
        const [rS, rB] = sides(fut), me = opt.seller ? rS : rB, them = opt.seller ? rB : rS;
        const off = Math.abs(gradeR(packageValue(base.concat(fut).map((c) => assetVal(c).bal)), std));
        return me < tgt || them < floor || off > 0.3 ? null : them - 0.3 * off - 0.015 * fut.length - 0.02 * fut.filter((c) => c[0] === "p").length;
      });
      const r = offer ? propose(opt.tgt, 0.02) : bestCombo(pool, base.length, (fut) => {
        if (fut.filter(isFirst).length > maxFirsts) return null;
        const all = base.concat(fut), rS = gradeR(packageValue(all.map((c) => assetVal(c)[mS])), giveS), rB = gradeR(getB, packageValue(all.map((c) => assetVal(c)[mB])));
        const off = Math.abs(gradeR(packageValue(all.map((c) => assetVal(c).bal)), std));       // and a sensible price in standard value
        return rS < -0.04 || rB < -0.04 || off > 0.2 ? null : Math.min(rS, rB) - 0.8 * off - 0.015 * fut.length - 0.02 * fut.filter((c) => c[0] === "p").length;
      });
      if (!r) continue;
      const score = r.s + 0.01 * b.need;
      if (!best || score > best.score) {
        let alt = null;
        if (offer) { const now = sides(r.ids)[opt.seller ? 0 : 1], x = propose(now + 0.05, 0); if (x) alt = { ga: base.concat(x.ids), gb: [code] }; }
        best = { score, B: b.a, pct: deal.pct, send: base.concat(r.ids), mB, alt };
      }
    }
    if (!best) return null;
    return { a: best.B, b: S, ga: best.send, gb: [code], ret: best.pct ? { [code]: best.pct } : {}, main: chip, modes: [best.mB, mS], alt: best.alt };
  }
  function tradeSwap(L, odds, rnd, opt = {}) {
    const T = L.T, teams = Object.keys(T).filter((a) => a !== L.mine);
    const cand = (a) => { const top = starsOf(T[a]);
      return T[a].ros.filter((p) => p.grp !== "G" && p.aav != null && p.exp && p.gp >= 10 && p.rp != null && p.value >= 1.5 && p.value <= 25 && !L.moved.has("p" + p.id) && !top.includes(p) && !icon(p, a) && L.avail[p.id] < 0.6); };
    const A = pickW(teams, (a) => 1 / (1 + 0.4 * T[a].n), rnd), mA = modeAt(odds[A]);
    const x = pickW(cand(A), (p) => (p.age <= 31 ? 1 : 0.4) * (kid(p) ? 0.3 : 1) / (1 + 0.15 * (seasonsAfter(p) || 0)), rnd);
    if (!x) return null;
    const vx = assetVal("p" + x.id), list = [];
    for (const B of opt.with ? [opt.with] : teams) {
      if (B === A) continue;
      const mB = modeAt(odds[B]);
      for (const y of cand(B)) {
        const d = y.aav - x.aav;
        if (Math.abs(d) > 3.5 || !fits(T[A], d) || !fits(T[B], -d)) continue;
        if (kid(x) !== kid(y) && Math.min(x.age, y.age) < 24 && Math.max(x.age, y.age) >= 27) continue;
        if (Math.abs(x.pvalue - y.pvalue) > 2 + 0.3 * Math.max(x.pvalue, y.pvalue)) continue;      // similar players, not just similar contracts
        const vy = assetVal("p" + y.id), rA = gradeR(vy[mA], vx[mA]), rB = gradeR(vx[mB], vy[mB]);
        if (opt.with ? rA < 0 || rB < opt.tgt || rB > 0.12 : rA < -0.04 || rB < -0.04) continue;
        list.push({ B, y, mB, rB, s: (opt.with ? rA : Math.min(rA, rB)) + (x.grp !== y.grp ? 0.03 : 0) + 0.06 * rnd() });
      }
    }
    const z = list.sort((p, q) => q.s - p.s)[0];
    let alt = null;
    if (z && opt.with) {                                     // ask for more: the best pick or prospect they'd add and still come out even
      const vy = assetVal("p" + z.y.id), add = T[A].fut.filter((c) => !L.moved.has(c) && assetVal(c)[mA] >= 0.25 && gradeR(vy[mA], packageValue([vx[mA], assetVal(c)[mA]])) >= 0)
        .sort((c, d) => assetVal(d)[z.mB] - assetVal(c)[z.mB])[0];
      if (add && gradeR(packageValue([vx[z.mB], assetVal(add)[z.mB]]), vy[z.mB]) >= z.rB + 0.02) alt = { ga: ["p" + x.id, add], gb: ["p" + z.y.id] };
    }
    return z ? { alt, a: A, b: z.B, ga: ["p" + x.id], gb: ["p" + z.y.id], ret: {}, main: z.y.value > x.value ? z.y : x, modes: [mA, z.mB] } : null;
  }
  function applyTrade(L, m) {
    for (const [from, to, codes] of [[m.a, m.b, m.ga], [m.b, m.a, m.gb]]) {
      const F = L.T[from], G = L.T[to];
      F.n += 1;
      F.firsts += codes.filter((c) => c[0] === "k" && c.split("-")[1] === "1").length;
      for (const c of codes) {
        L.moved.add(c);
        if (c[0] === "k") { F.fut = F.fut.filter((x) => x !== c); G.fut.push(c); continue; }
        const p = PBY[+c.slice(1)], pct = (m.ret || {})[c] || 0;
        if (!p) continue;
        if (F.fut.includes(c)) { F.fut = F.fut.filter((x) => x !== c); G.fut.push(c); continue; }
        F.ros = F.ros.filter((q) => q !== p); G.ros.push(p);
        const hit = (p.aav || 0) * (1 - pct / 100);
        F.space += hit; G.space -= hit;
        if (pct) { F.retN += 1; F.retAmt += p.aav * pct / 100; }
      }
    }
  }
  /* ---- Playing the season, with stops ----
     leagueRun plays the first `upto` parts of the season in date order, the other
     teams trading along the way and your moves applied at the stop you made them.
     A finished part is stored with the game and never recomputed. */
  const STOP_DAYS = [95, 31, 0];                  // stops: Thanksgiving (2027-28 only), a month before the deadline, and deadline day
  const deadlineDay = () => (D.sim.days && D.sim.deadline ? Math.round((Date.parse(D.sim.deadline) - Date.parse(D.sim.day0)) / 864e5) : -1);
  const stopDays = () => STOP_DAYS.map((b) => deadlineDay() - b).filter((d) => d >= 1);
  const gmDate = (n) => new Date(Date.parse(D.sim.day0 + "T12:00:00Z") + n * 864e5);
  const dayText = (d, long) => d.toLocaleDateString([], { month: long ? "long" : "short", day: "numeric", timeZone: "UTC" });
  const STATE = new WeakMap();                    // a paused run's league state, for making offers
  function leagueRun(g, upto, need) {
    const mine = g.team, stopsAt = stopDays(), segs = stopsAt.length + 1, end = upto >= segs;
    const used = g.moves.filter((m) => (m.at || 0) < upto), key = JSON.stringify([g.seed, mine, upto, used.map((m) => [m.type, m.a, m.b, m.ga, m.gb, m.ret, m.p, m.t, m.aav, m.y, m.at || 0])]);
    const slot = (g.pre || "") + (end ? "end" : upto), store = FZ && FZ.id === g.fz ? FZ.runs : {}, hit = store[slot];
    if (hit && hit.key === key && (!need || STATE.has(hit))) return hit;
    const S = D.sim, st = D.settings, names = D.teams.map((t) => t.team), idx = Object.fromEntries(names.map((a, i) => [a, i]));
    const rnd = mulberry32((g.seed ^ 0x5bd1e995) >>> 0), days = S.days || S.games.map(() => 0);
    const games = S.games.map((x, j) => ({ j, h: idx[x[0]], a: idx[x[1]], d: days[j] })).sort((x, y) => x.d - y.d || x.j - y.j);
    const pts = names.map((a) => team(a).pts), rw = names.map((a) => S.rw[a] || 0), gp = names.map((a) => team(a).gp), P = new Float64Array(games.length);
    const at = (i) => used.filter((m) => (m.at || 0) === i), all = at(0), ai = [], dl = deadlineDay();
    let W = gmWorld({ moves: all }), R = teamRatings(W.delta), k = 0, seg = 0;
    const L = leagueState(W, mine, rnd);
    const rate = () => { for (let i = k; i < games.length; i++) { const x = S.games[games[i].j]; P[games[i].j] = 1 / (1 + Math.exp(-(R[x[0]] - R[x[1]] + st.home_edge))); } };
    const update = () => { W = gmWorld({ moves: all }); R = teamRatings(W.delta); rate(); };
    const playTo = (d) => { for (; k < games.length && games[k].d < d; k++) { const x = games[k], hw = rnd() < P[x.j], ot = rnd() < st.p_ot; gp[x.h] += 1; gp[x.a] += 1; if (hw) { pts[x.h] += 2; if (ot) pts[x.a] += 1; else rw[x.h] += 1; } else { pts[x.a] += 2; if (ot) pts[x.h] += 1; else rw[x.a] += 1; } } };
    const poisson = (m) => { let n = 0, q = Math.exp(-m), u = rnd(), c = q; while (u > c && n < 60) { n += 1; q *= m / n; c += q; } return n; };
    const done = (x) => {
      const you = gmWorld({ moves: used }), res = { key, end, W, all, moves: ai, pts, rw, gp, delta: Object.fromEntries(names.map((a) => [a, (W.delta[a] || 0) - (you.delta[a] || 0)])), ...x };
      STATE.set(res, L);
      store[slot] = res;
      fzRuns();
      return res;
    };
    rate();
    for (const [before, avg] of TRADE_DAYS) {
      const d = dl - before;
      if (d < 1) continue;
      playTo(d);
      if (stopsAt.includes(d)) {
        seg += 1;
        if (seg === upto) return done({ day: d, odds: oddsFrom(pts, rw, games.slice(k), P, mulberry32(g.seed + 977 * upto), 400) });
        const mv = at(seg);
        if (mv.length) { mv.forEach((m) => { if (m.type === "trade") applyTrade(L, m); else if (PBY[m.p]) { L.T[m.t].ros.push(PBY[m.p]); L.T[m.t].space -= m.aav; } all.push({ ...m, day: d }); }); update(); }
      }
      const want = poisson(avg), odds = oddsFrom(pts, rw, games.slice(k), P, rnd, 120);
      let made = 0;
      for (let w = 0; w < want; w++) {
        const swap = rnd() < SWAP_SHARE;
        let m = null;
        for (let tries = 0; !m && tries < 12; tries++) m = swap ? tradeSwap(L, odds, rnd) : tradeForFutures(L, odds, rnd);
        if (!m) continue;
        applyTrade(L, m); made += 1;
        const x = { type: "trade", a: m.a, b: m.b, ga: m.ga, gb: m.gb, ret: m.ret, date: gmDate(d), main: m.main.id, size: Math.max(m.main.value, 0) + 0.3 * Math.abs(rpOf(m.main)), modes: m.modes, odds: [odds[m.a], odds[m.b]] };
        ai.push(x); all.push(x);
      }
      if (made) update();
    }
    playTo(Infinity);
    return done({ R: seasonSim(R, 4000, g.seed, { P, first: { pts, rw } }) });
  }

  /* ---- Offers to you ----
     Made by the same trade engine the other teams use with each other, with your
     team on one side: out of the race, they call about your veterans; in it,
     sellers offer you theirs; in between, some of each, plus swaps. The other team
     opens with a package that suits it. "Ask for more" gets its best offer, if it
     has one, but one time in four it walks away. */
  function makeOffers(L, odds, mine, rnd, stage) {
    const want = STOP_DAYS[STOP_DAYS.length - 1] === 0 && stage === stopDays().length ? 6 : 4, o = odds[mine], mix = o >= 0.6 ? [0.15, 0.55] : o <= 0.25 ? [0.7, 0.05] : [0.4, 0.35], out = [], from = {}, asked = {};
    const side = (cs, ret, m) => packageValue(cs.map((c) => assetVal(c)[m] + (ret[c] ? retVal(PBY[+c.slice(1)], ret[c], m) : 0)));
    for (let tries = 0; out.length < want && tries < 200; tries++) {
      const u = rnd(), tgt = -0.05 + 0.13 * rnd();
      const x = u < mix[0] ? tradeForFutures(L, odds, rnd, { seller: mine, tgt }) : u < mix[0] + mix[1] ? tradeForFutures(L, odds, rnd, { buyer: mine, tgt }) : tradeSwap(L, odds, rnd, { with: mine, tgt });
      if (!x) continue;
      const me = x.a === mine ? "a" : "b", them = me === "a" ? x.b : x.a, mG = x.modes[me === "a" ? 0 : 1], mT = x.modes[me === "a" ? 1 : 0];
      const view = (ga, gb) => { const give = me === "a" ? ga : gb, get = me === "a" ? gb : ga; return { give, get, r: [gradeR(side(get, x.ret, mG), side(give, x.ret, mG)), gradeR(side(give, x.ret, mT), side(get, x.ret, mT))] }; };
      const v = view(x.ga, x.gb), key = v.give.concat(v.get).sort().join(), tag = "p" + x.main.id;
      if (from[them] || (asked[tag] || 0) >= 2 || out.some((y) => y.key === key)) continue;
      from[them] = 1; asked[tag] = (asked[tag] || 0) + 1;
      out.push({ id: `${stage}-${out.length}`, key, from: them, ret: x.ret, main: x.main.id, modes: [mG, mT], ...v, alt: x.alt ? view(x.alt.ga, x.alt.gb) : null, walk: rnd() < 0.25, st: "open", asked: false });
    }
    return out;
  }
  const hash32 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  function offersAt(g, stage) {                   // makes a stop's offers once; they stay as made
    if (!g.team) return [];
    const tag = stage === 0 ? `${g.team}|${D.generated_utc}${g.pre ? "|" + g.born : ""}` : `${g.seed}|${stage}`;
    if (g.off[stage] && g.off[stage].tag === tag) return g.off[stage].list;
    const rnd = mulberry32(hash32(tag));
    let L, odds;
    if (stage === 0) { L = leagueState(gmWorld({ moves: g.moves }), g.team, rnd); odds = Object.fromEntries(D.teams.map((x) => [x.team, x.playoff_prob])); }
    else { const run = leagueRun(g, stage, true); L = STATE.get(run); odds = run.odds; }
    g.off[stage] = { tag, list: makeOffers(L, odds, g.team, rnd, stage) };
    gmSave(g);
    return g.off[stage].list;
  }
  // who holds what in your game right now
  function gmNow(g) {
    const pos = Math.min(g.pos, stopDays().length + 1), run = pos > 0 ? leagueRun(g, pos) : null, W = gmWorld({ moves: (run ? run.all : []).concat(g.moves.filter((m) => (m.at || 0) >= pos)) });
    return { pos, run, W, over: pos > stopDays().length };
  }
  const holds = (W, a, c) => {
    if (c[0] === "p") { const p = PBY[+c.slice(1)]; return !!p && (W.teamOf[p.id] || p.team) === a; }
    const k = c.slice(1), rows = D.picks.filter((r) => pickKey(r) === k);
    return W.pickOwner[k] ? W.pickOwner[k] === a : rows.some((r) => r.owner === a);
  };
  // add a move from the trade builder or the signing tool to your game
  function gmAdd(m) {
    const root = gmLoad();
    if (!root.team) root.team = m.type === "trade" ? m.a : m.t;
    const g = activeSeason(root);
    if (g.root) openSeason(root, g.n);
    const why = within(gmData(g), () => {
      const { W, over } = gmNow(g);
      if (over) return `Your ${seasonLabel(YR())} season is over. Finish the summer and start the next one, or play it again, to make more moves.`;
      if (m.type === "sign") return g.root ? "In later seasons, free agents are signed in the summer." : !PBY[m.p] || W.signed[m.p] ? "He isn't available in your GM game." : "";
      for (const [a, cs] of [[m.a, m.ga], [m.b, m.gb]]) for (const c of cs) if (!holds(W, a, c)) {
        const p = c[0] === "p" ? PBY[+c.slice(1)] : null, now = p && (W.teamOf[p.id] || p.team);
        return `In your GM game, ${p ? p.name + (now && team(now) ? ` plays for ${team(now).name}` : " isn't available") : `${team(a).name} no longer own that pick`}.`;
      }
      return "";
    });
    if (why) { alertBox(why); return false; }
    if (!root.fz) fzTake(root);
    g.moves.push({ ...m, at: within(gmData(g), () => gmNow(g).pos) });
    gmSave(root);
    return true;
  }
  /* The trade builder inside your game: the site's data with your game's rosters,
     picks, cap hits and playoff odds in place of the real ones. */
  let WB = null;
  function gmBundle(g) {
    const { pos, run, W } = gmNow(g), key = JSON.stringify([g.fz, g.pre || "", g.born || 0, D.generated_utc, pos, run && run.key, g.moves]);
    if (WB && WB.key === key) return WB.b;
    const k = PL.meta.contracts ? PL.meta.contracts.k_share : 0.023, played = PL.meta.season_share_played || 0, dead = {};
    const players = PL.players.map((p) => {
      const sg = W.signed[p.id], r = W.retained[p.id], to = W.teamOf[p.id];
      if (!to) return p;
      const q = { ...p, team: to };
      if (sg) {
        const cs = []; for (let n = 0; n < sg.y; n++) cs.push((fairPctAt(p, n) * capIn(YR() + n) - sg.aav) * (n ? 1 : 1 - played) / (k * capIn(YR() + n)));
        Object.assign(q, { status: "roster", aav: sg.aav, aav_est: false, yl: sg.y, exp: YR() + sg.y, fa: "UFA", ctlf: sg.y, cs, cval: cs.reduce((a, v, n) => a + v * Math.pow(0.9, n), 0) });
        q.value = (p.pvalue != null ? p.pvalue : p.value) + q.cval;
      }
      if (r) {
        const rs = retainedSeasons(p, r.pct), cs = (p.cs || []).slice();
        rs.forEach((v, n) => { cs[n] = (cs[n] || 0) + v; });
        const add = rs.reduce((a, v, n) => a + v * Math.pow(0.9, n), 0);
        dead[r.by] = (dead[r.by] || 0) + p.aav * r.pct / 100;
        Object.assign(q, { aav: p.aav * (1 - r.pct / 100), cs, value: p.value + add, cval: (p.cval || 0) + add });
      }
      return q;
    });
    const top = {};
    D.picks.forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    const d = { ...D, dead, gm: pos, capRoom: D.capRoom && Object.fromEntries(Object.entries(D.capRoom).map(([a, v]) => [a, v - (W.capDelta[a] || 0)])), teams: D.teams.map((x, i) => (run ? { ...x, playoff_prob: run.odds[x.team], pts: run.pts[i], gp: run.gp[i] } : x)),
      picks: D.picks.map((r) => { const to = W.pickOwner[pickKey(r)]; return to && top[pickKey(r)] === r ? { ...r, owner: to, traded: to !== r.original } : r; }) };
    const tst = TST && Object.fromEntries(Object.entries(TST).map(([a, x]) => [a, { ...x, roster_gd82: x.roster_gd82 != null ? x.roster_gd82 + (W.delta[a] || 0) : null }]));
    WB = { key, b: bundle(d, { ...PL, players }, tst, LN) };
    return WB.b;
  }
  const codeText = (c, from, ret) => {
    if (c[0] === "p") { const p = PBY[+c.slice(1)]; return `${p.id > 0 ? `<a href="#/player/${p.id}">${esc(p.name)}</a>` : esc(p.name)}${p.status === "prospect" ? " (prospect)" : ""}${ret && ret[c] ? ` (${ret[c]}% retained)` : ""}`; }
    const [y, r, o] = c.slice(1).split("-");
    return `${y} ${roundName(+r)}${o === from ? "" : ` (${esc(o)})`}`;
  };
  const aiText = (m) => `<b>${m.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })}:</b> ${esc(team(m.a).name)} get ${m.gb.map((c) => codeText(c, m.b, m.ret)).join(", ")} from ${esc(team(m.b).name)} for ${m.ga.map((c) => codeText(c, m.a, m.ret)).join(", ")}`;
  function seriesP(p) { let s = 0; for (let k = 0; k < 4; k++) { const c = [1, 4, 10, 20][k]; s += c * Math.pow(p, 4) * Math.pow(1 - p, k); } return s; }
  function lotteryDraw(rnd) {
    const O = [18.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6.0, 5.0, 3.5, 3.0, 2.5, 2.0, 1.5, 0.5, 0.5], all = [...Array(16).keys()];
    const draw = (ids) => { let x = rnd() * ids.reduce((a, i) => a + O[i], 0); for (const i of ids) { x -= O[i]; if (x <= 0) return i; } return ids[ids.length - 1]; };
    const asg = {}, w1 = draw(all);
    if (w1 <= 10) asg[w1] = 1; else { asg[w1] = w1 + 1 - 10; asg[0] = 1; }
    const w2 = draw(all.filter((i) => !(i in asg))), target = Math.max(2, w2 + 1 - 10);
    if (!Object.values(asg).includes(target)) asg[w2] = target;
    const used = new Set(Object.values(asg)), free = [...Array(16).keys()].map((i) => i + 1).filter((p) => !used.has(p));
    all.filter((i) => !(i in asg)).forEach((i, k) => { asg[i] = free[k]; });
    return all.map((i) => asg[i]);
  }
  // full seasons: standings, playoffs, lottery; per-team odds, plus the details of the first run
  function seasonSim(r, N, seed, opt = {}) {
    const S = D.sim, st = D.settings, names = D.teams.map((t) => t.team), n = names.length, idx = {};
    names.forEach((a, i) => { idx[a] = i; });
    const games = opt.games || S.games, rnd = mulberry32(seed), G = games.length;
    const hi = Int16Array.from(games, (x) => idx[x[0]]), ai = Int16Array.from(games, (x) => idx[x[1]]);
    const P = opt.P || Float64Array.from(games, (x) => 1 / (1 + Math.exp(-(r[x[0]] - r[x[1]] + st.home_edge))));
    const pts0 = names.map((a) => (opt.fresh ? 0 : team(a).pts)), rw0 = names.map((a) => (opt.fresh ? 0 : S.rw[a] || 0));
    const confs = {};
    names.forEach((a, i) => { const t = team(a); ((confs[t.conf] = confs[t.conf] || {})[t.div] = confs[t.conf][t.div] || []).push(i); });
    const out = { names, made: new Float64Array(n), pts: new Float64Array(n), champ: new Float64Array(n), first: new Float64Array(n), slot: new Float64Array(n), detail: null, hist: opt.hist ? names.map(() => new Array(32).fill(0)) : null };
    const play = (a, b) => (rnd() < seriesP(1 / (1 + Math.exp(-(r[names[a]] - r[names[b]])))) ? [a, b] : [b, a]);
    for (let s = 0; s < N; s++) {
      const played = s === 0 && opt.first, pts = (played ? opt.first.pts : pts0).slice(), rw = (played ? opt.first.rw : rw0).slice();
      for (let j = 0; j < G && !played; j++) {
        const hw = rnd() < P[j], ot = rnd() < st.p_ot, h = hi[j], a = ai[j];
        if (hw) { pts[h] += 2; if (ot) pts[a] += 1; else rw[h] += 1; } else { pts[a] += 2; if (ot) pts[h] += 1; else rw[a] += 1; }
      }
      const tie = names.map(() => rnd()), key = (i) => pts[i] + rw[i] * 1e-3 + tie[i] * 1e-6, byKey = (x, y) => key(y) - key(x);
      const outRound = {}, divWin = new Set(), field = [], finals = [];
      for (const divs of Object.values(confs)) {
        const dn = Object.keys(divs).sort(), seeds = {};
        let rest = [];
        for (const d of dn) { const srt = divs[d].slice().sort(byKey); seeds[d] = srt.slice(0, 3); divWin.add(srt[0]); rest = rest.concat(srt.slice(3)); }
        const wc = rest.sort(byKey).slice(0, 2);
        const better = key(seeds[dn[0]][0]) > key(seeds[dn[1]][0]) ? dn[0] : dn[1], other = better === dn[0] ? dn[1] : dn[0];
        dn.forEach((d) => seeds[d].forEach((i) => field.push(i))); wc.forEach((i) => field.push(i));
        const champs = [];
        for (const [d, pairs] of [[better, [[seeds[better][0], wc[1]], [seeds[better][1], seeds[better][2]]]], [other, [[seeds[other][0], wc[0]], [seeds[other][1], seeds[other][2]]]]]) {
          const w = pairs.map(([x, y]) => { const [wi, lo] = play(x, y); outRound[lo] = 1; return wi; });
          const [w2, l2] = play(w[0], w[1]); outRound[l2] = 2; champs.push(w2);
        }
        const [cw, cl] = play(champs[0], champs[1]); outRound[cl] = 3; finals.push(cw);
      }
      const [cup, fl] = play(finals[0], finals[1]); outRound[fl] = 4; outRound[cup] = 5;
      const inPO = new Set(field), non = names.map((_, i) => i).filter((i) => !inPO.has(i)).sort((x, y) => key(x) - key(y));
      const lot = lotteryDraw(rnd), slot = {};
      non.forEach((i, k) => { slot[i] = lot[k]; });
      const asc = (x, y) => key(x) - key(y), po = [...inPO];
      const order = po.filter((i) => outRound[i] <= 2 && !divWin.has(i)).sort(asc).concat(po.filter((i) => outRound[i] <= 2 && divWin.has(i)).sort(asc), po.filter((i) => outRound[i] === 3).sort(asc), po.filter((i) => outRound[i] === 4), po.filter((i) => outRound[i] === 5));
      order.forEach((i, k) => { slot[i] = 17 + k; });
      for (let i = 0; i < n; i++) { out.pts[i] += pts[i]; out.slot[i] += slot[i]; if (inPO.has(i)) out.made[i] += 1; if (outRound[i] === 5) out.champ[i] += 1; if (slot[i] === 1) out.first[i] += 1; if (out.hist) out.hist[i][slot[i] - 1] += 1 / N; }
      if (s === 0) out.detail = { pts: pts.slice(), outRound: { ...outRound }, slot: { ...slot }, made: [...inPO], lotteryWinners: non.filter((i) => slot[i] <= 2).map((i) => [i, slot[i], non.indexOf(i) + 1]) };
    }
    ["made", "pts", "champ", "first", "slot"].forEach((k) => { out[k] = Array.from(out[k], (x) => x / N); });
    out.n = N;
    return out;
  }
  // a full schedule: everyone plays everyone home and away, division rivals 3 more times (83 games)
  function fullSchedule() {
    const names = D.teams.map((t) => t.team), games = [];
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const a = names[i], b = names[j];
      games.push([a, b], [b, a]);
      if (team(a).div === team(b).div) games.push([a, b], [b, a], (i + j) % 2 ? [a, b] : [b, a]);
    }
    return games;
  }
  function ratingsFrom(strength) {
    const st = D.settings, ex = st.pyth_exp, pyth = (f, a) => Math.pow(f, ex) / (Math.pow(f, ex) + Math.pow(a, ex));
    let gf = 0, gp = 0;
    D.teams.forEach((t) => { gf += t.gf; gp += t.gp; });
    const g = gf / Math.max(1, gp), vals = Object.values(strength), mean = vals.reduce((a, v) => a + v, 0) / vals.length, r = {};
    for (const [a, v] of Object.entries(strength)) { const d = (v - mean) / 82 / 2, p = pyth(g + d, g - d); r[a] = Math.log(p / (1 - p)); }
    return r;
  }
  function seasonView(R, t, label, draftYear, W) {
    const d = R.detail, i = R.names.indexOf(t), div = team(t).div;
    const roundTxt = ["Missed the playoffs", "Lost in round 1", "Lost in round 2", "Lost in the conference final", "Lost in the Stanley Cup Final", "Won the Stanley Cup!"];
    const res = d.made.includes(i) ? roundTxt[d.outRound[i]] : roundTxt[0];
    const own = D.picks.filter((r) => r.year === draftYear && r.round === 1).reduce((acc, r) => { const o = W.pickOwner[pickKey(r)] || r.owner; if (!acc[r.original] || r.prob > acc[r.original].prob) acc[r.original] = { owner: o, prob: r.prob }; return acc; }, {});
    const mine = Object.entries(own).filter(([, v]) => v.owner === t).map(([orig]) => ({ orig, slot: d.slot[R.names.indexOf(orig)] })).sort((x, y) => x.slot - y.slot);
    const divRows = R.names.map((a, k) => ({ a, k })).filter((x) => team(x.a).div === div).sort((x, y) => d.pts[y.k] - d.pts[x.k]);
    const lw = d.lotteryWinners.map(([k, sl, seed]) => `${esc(team(R.names[k]).name)} won pick #${sl}${seed > sl ? ` (from ${ordinal(seed)}-worst)` : ""}`).join("; ");
    return { mine, html: `<div class="card"><h2 style="margin-top:0">${label}</h2>
      <p><b>${esc(team(t).name)}: ${Math.round(d.pts[i])} points, ${res}</b></p>
      <div class="tablewrap"><table data-noenh><thead><tr><th class="l">${esc({ A: "Atlantic", M: "Metropolitan", C: "Central", P: "Pacific" }[div] || div)} Division</th><th>Pts</th><th>Result</th></tr></thead><tbody>${divRows.map((x) => `<tr${x.a === t ? ' class="rk-top"' : ""}><td class="l">${esc(team(x.a).name)}</td><td class="num">${Math.round(d.pts[x.k])}</td><td class="num">${d.made.includes(x.k) ? ["", "R1", "R2", "Conf. final", "Final", "Champion"][d.outRound[x.k]] : "–"}</td></tr>`).join("")}</tbody></table></div>
      <p class="small"><b>Stanley Cup:</b> ${esc(team(R.names[Object.keys(d.outRound).find((k) => d.outRound[k] === 5)]).name)}. <b>${draftYear} lottery:</b> ${lw || "no movement"}.</p>
      <p class="small"><b>Your ${draftYear} first-round pick${mine.length === 1 ? "" : "s"}:</b> ${mine.length ? mine.map((x) => `#${x.slot}${x.orig !== t ? ` (from ${esc(x.orig)})` : ""}`).join("; ") : "none (traded away)"}.</p>
      <p class="small muted">Odds over ${R.n.toLocaleString()} seasons: playoffs ${pctSmart(R.made[i])}, Cup ${pctSmart(R.champ[i])}, #1 pick ${pctSmart(R.first[i])}, average points ${fmt1(R.pts[i])}, average draft slot ${fmt1(R.slot[i])}.</p></div>` };
  }

  function alertBox(msg) { const el = document.createElement("div"); el.className = "card small"; el.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:50"; el.textContent = msg; document.body.appendChild(el); setTimeout(() => el.remove(), 3500); }

  /* ---- The summer ----
     Who is under contract for next season, who reaches the market, the draft, which
     prospects are ready, and every team's room. y1 is the season being built (the
     first summer builds 2027-28). A contract whose length the site hasn't found yet
     is taken to run through 2027-28 (the same two seasons trade value assumes).
     full: games started before December 16, 2026 keep their first summer as it was
     (no prospects joining, every free agent willing to re-sign). */
  const nowOf = () => (YR() === 2026 ? 2026.96 : YR() + 0.74);               // the date ages are counted at: mid-December 2026, then opening day
  const ageNext = (p) => p.age + (YR() === 2026 ? 0.55 : 0.77);              // his age on July 1
  // on-ice strength (goals per 82) of a player with no NHL record yet, from his projected value (fit on today's rosters, r = 0.91-0.94)
  const RP0 = { F: -0.75, D: -1.13, G: 0.41 }, RP1 = { F: 2.16, D: 2.08, G: 1.62 }, READY = { F: 0.65, D: 0.65, G: 1.1 };
  // entry-level deals: three seasons signed at 18-21, two at 22-23, one at 24; the maximum is the league minimum + $175k
  const elcDeal = (p, y1) => ({ aav: minIn(y1) + (p.draft && p.draft[1] === 1 ? 0.175 : p.draft && p.draft[1] <= 3 ? 0.1 : 0.05), y: ageNext(p) < 21.75 ? 3 : ageNext(p) < 23.75 ? 2 : 1 });
  // chance a player whose contract is up calls it a career (from 33 on). Since 2010, about 3 in 10 players 33 and older near a call-up's level were gone a year later, 1 in 12 solid regulars, and hardly any stars
  const quits = (p) => { const a = ageNext(p), v = worth3(p); return a < 33 ? 0 : Math.min(0.95, (v < 0.3 ? 0.45 : v < 1 ? 0.4 : v < 2 ? 0.15 : 0.05) * (a < 35 ? 0.7 : a < 37 ? 1.1 : a < 39 ? 1.6 : 2.4)); };
  function summerOf(g, run) {
    const t = g.team, W = run.W, d = run.R.detail, names = run.R.names, y1 = YR() + 1, capN = capIn(y1), minN = minIn(y1), played = PL.meta.season_share_played || 0, full = !!(g.root || g.gen >= 3);
    const own = D.picks.filter((r) => r.year === y1 && r.round === 1).reduce((acc, r) => { const o = W.pickOwner[pickKey(r)] || r.owner; if (!acc[r.original] || r.prob > acc[r.original].prob) acc[r.original] = { owner: o, prob: r.prob }; return acc; }, {});
    const mine = Object.entries(own).filter(([, v]) => v.owner === t).map(([orig]) => ({ orig, slot: d.slot[names.indexOf(orig)] })).sort((x, y) => x.slot - y.slot);
      // this season's rookies had no earlier record to rate them on, so they're rated on their forecast
    const next = (p) => { if (full && (p.rp == null || (YR() === 2026 && p.cgp < 82))) return Math.max(RP0[p.grp] + RP1[p.grp] * (p.s[1] || 0), p.rp || -4);  const cur = (p.s[0] || 0) / Math.max(0.2, 1 - played), f = Math.min(1.6, Math.max(0.3, ((p.s[1] || 0) + 1) / (cur + 1))); return (p.rp || 0) * f; };
    // a traded player's cap hit, less what his old team keeps paying to the end of that contract; plus buyouts and salary already kept on players dealt before the game
    const keepsN = (a) => Object.entries(W.retained).reduce((acc, [id, r]) => { const p = PBY[id]; return acc + (r.by === a && p.exp > y1 ? p.aav * r.pct / 100 : 0); }, full ? deadIn(a, y1) + (((D.owed || {})[a] || {})[y1] || 0) : 0);
    const hitN = (p) => (p.ext && p.exp <= y1 ? p.ext[0] : p.aav != null ? p.aav * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)) : Math.max(minN, 0.93 * (p.fair || minN)));
    const signed = (p) => !!(p.exp > y1 || p.ext || !p.exp), ask0 = (p) => Math.min(0.2 * capN, (p.next_aav || p.fair || minN) * (D.heat || 1));
    // what he re-signs for: restricted players at the fair price, unrestricted ones at what the open market pays players like him
    const stayAsk = (p) => (p.fa === "UFA" && PL.meta.contracts && PL.meta.contracts.form ? Math.min(0.2 * capN, Math.max(minN, ask0(p) * (1.03 - 0.15 * Math.min(1.2, Math.max(0, worth3(p) - 1))))) : ask0(p));
    const rr = mulberry32((g.seed || 1) + 7), T = {}, market = [], mineExp = [], test = new Set(), on = new Set(), done = [];
    D.teams.forEach((x) => { T[x.team] = { ros: [], keep: keepsN(x.team) }; });
    const putN = (a, p, hit, z) => { T[a].ros.push({ p, hit, ...z }); };
    // players in the minors or hurt who are on real NHL contracts
    const farm = (p) => full && p.status === "other" && (p.farm || ((p.exp || p.ext) && (p.cgp >= 82 || p.aav >= 1.5)));
    PL.players.forEach((p) => {
      const sg = W.signed[p.id], a = W.teamOf[p.id] || p.team;
      if ((p.status !== "roster" && !sg && !farm(p)) || !T[a]) return;
      on.add(p.id);
      // one fixed draw per season: an unrestricted free agent re-signs as often as players of his value do; restricted ones are kept, unless they've shown nothing
      const open = !sg && p.exp === y1 && !p.ext, spare = full && (worth3(p) < 0.12 || p.farm) && ageNext(p) >= 23;
      if (full && open && hash32(`quit|${g.seed}|${p.id}`) / 4294967296 < quits(p)) { done.push({ p, a }); return; }
      const stays = open ? (p.fa !== "UFA" ? !spare : rr() < (p.ctlw || 0.5) * (spare ? 0.2 : 1)) : null;
      if (sg) { if (sg.y > 1) putN(a, p, sg.aav); return; }
      if (signed(p)) { putN(a, p, hitN(p)); return; }
      if (a === t) {
        mineExp.push(p);
        // some of your own unrestricted free agents want to hear other offers first (half as often as players of their value leave)
        if (full && p.fa === "UFA" && hash32(`test|${g.seed}|${p.id}`) / 4294967296 < 0.5 * (1 - (p.ctlw || 0.5))) test.add(p.id);
        if (g.resign[p.id] === "keep" && !test.has(p.id)) putN(a, p, stayAsk(p)); else market.push(p);
      }
      else if (stays) putN(a, p, stayAsk(p), p.fa === "UFA" ? { re: 1 } : full ? { re: 2 } : null);
      else market.push(p);
    });
    // the draft, undrafted signings, and the prospects who are ready: each joins on his entry-level deal (or the contract he already has)
    const draft = draftClass(g, run), udfa = undrafted(g, y1), rooks = [], sys = {};
    if (full) PL.players.filter((p) => !on.has(p.id) && (p.status === "prospect" || p.status === "other")).concat(draft.map((x) => x.p), udfa).forEach((p) => {
      const a = W.teamOf[p.id] || p.team;
      if (!T[a] || W.signed[p.id]) return;
      if ((p.s[1] || 0) < READY[p.grp]) { if (ageNext(p) >= 19.5) (sys[a] = sys[a] || []).push(p); return; }
      const has = p.aav != null && (p.exp > y1 || p.ext), x = has ? { aav: hitN(p) } : elcDeal(p, y1);
      putN(a, p, x.aav, { rook: 1, y: x.y });
      if (a === t) rooks.push(T[a].ros[T[a].ros.length - 1]);
    });
    // a team can't keep more of its own free agents than fit under the cap: the least valuable ones go to market, unrestricted ones first
    if (PL.meta.contracts && PL.meta.contracts.form) Object.entries(T).forEach(([a, x]) => {
      while (a !== t && capOf(x, { minN }) > capN) {
        const r = x.ros.filter((z) => z.re).sort((y, z) => y.re - z.re || y.p.value - z.p.value)[0];
        if (!r) return;
        x.ros = x.ros.filter((z) => z !== r); market.push(r.p);
      }
    });
    (g.shed || []).forEach((x) => { const k = T[t].ros.findIndex((r) => r.p.id === x.p); if (k >= 0 && T[x.to]) T[x.to].ros.push(T[t].ros.splice(k, 1)[0]); });
    const rookies = full ? 0 : mine.filter((x) => x.slot <= 32).length;
    T[t].keep += rookies * (minN + 0.175);
    return { t, y1, full, W, R: run.R, own, mine, rookies, rooks, sys, draft, udfa, test, done, next, T, market, mineExp, ask0, stayAsk, capN, minN };
  }

  /* ---- The draft ----
     The real players in later drafts aren't known, so draftees get made-up names.
     A pick is worth what players taken there have gone on to give (the site's pick
     curve and timing); how it turns out is decided as he develops (see develop).
     You can choose among three prospects at each of your picks: the best available,
     a boom-or-bust one (same average, wider spread) and a safer one. */
  const FIRST = { CAN: "Liam Noah Ethan Lucas Owen Carter Logan Jack Nathan Tyler Cole Ryan Dylan Mason Connor Cameron Brady Hunter Parker Tanner Olivier Mathis Xavier Felix Antoine Samuel Zachary Jacob Aiden Gavin Wyatt Landon".split(" "),
    USA: "Jake Luke Chase Drew Will Ben Max Charlie Cooper Brock Austin Henry Teddy Sam Eli Trevor Blake Jackson Danny Grant Reid Caden Shane Brody Casey Griffin".split(" "),
    SWE: "Elias Oscar Hugo Axel Viktor Filip Anton Emil Isak Albin Ludvig Melker Nils Arvid Love Kalle".split(" "), FIN: "Aleksi Eetu Juho Lauri Niko Otto Roni Samu Topi Veeti Antti Kasper Jesse Oliver".split(" "),
    RUS: "Alexei Artyom Daniil Dmitri Ivan Kirill Maxim Nikita Pavel Roman Timur Yegor Ilya Matvei".split(" "), CZE: "Adam David Dominik Jakub Jan Marek Matej Ondrej Petr Simon Tomas Vojtech Filip Samuel".split(" ") };
  const LAST = { CAN: "Tremblay Gagnon Roy Cote Bouchard Gauthier Morin Lavoie Fortin Gagne Ouellet Pelletier Belanger Levesque Bergeron Leblanc Girard Simard Boucher Caron Macdonald Campbell Stewart Reid Fraser Murray Ross Grant Mackenzie Sinclair Walker Bennett Hughes Clarke Peters Friesen Thiessen Dueck Wiebe Penner Olsen Hayes Burke Doyle".split(" "),
    USA: "Anderson Johnson Miller Sullivan Murphy Kelly Walsh Larson Peterson Nelson Hansen Schmidt Weber Keller Fischer Becker Novak Kowalski Moore Foster Brooks Hayden Parker Sawyer Carlson Lindgren Donovan Callahan Brennan Quinn Porter Wagner".split(" "),
    SWE: "Lindberg Nystrom Bergman Holm Sandberg Forsberg Ekstrom Wallin Hedlund Norberg Sjoberg Lundgren Engstrom Berglund Dahlgren Soderberg Ostberg Falk".split(" "), FIN: "Virtanen Korhonen Nieminen Makinen Laine Heikkinen Koskinen Jarvinen Lehtonen Salonen Heino Rantala Kallio Ahonen Harju Niskanen".split(" "),
    RUS: "Ivanov Smirnov Volkov Kuznetsov Sokolov Morozov Petrov Lebedev Kozlov Novikov Orlov Zaitsev Belov Titov Fedorov Egorov".split(" "), CZE: "Novak Svoboda Dvorak Cerny Prochazka Kucera Vesely Horak Nemec Marek Pokorny Hajek Kral Ruzicka Fiala Benes".split(" ") };
  const FROM = [["CAN", 0.4], ["USA", 0.67], ["SWE", 0.79], ["FIN", 0.86], ["RUS", 0.95], ["CZE", 1]];                 // about where draftees come from
  function madePlayer(seed, id, team, age, s, extra) {
    const rnd = mulberry32(hash32(seed)); rnd();
    const u = rnd(), c = FROM.find(([, x]) => u <= x)[0], real = new Set();
    let name = "";
    for (let k = 0; k < 6; k++) { name = `${FIRST[c][Math.floor(rnd() * FIRST[c].length)]} ${LAST[c][Math.floor(rnd() * LAST[c].length)]}`; if (!TAKEN().has(name)) break; }
    const v = rnd(), pos = v < (extra.gk || 0.1) ? "G" : v < 0.43 ? "D" : v < 0.7 ? "C" : v < 0.85 ? "L" : "R";
    return { id, name, made: true, team, status: "prospect", pos, grp: pos === "D" || pos === "G" ? pos : "F", age: age + rnd() * 0.9, gp: 0, cgp: 0, s, cs: [], ctlf: 99, ...extra };
  }
  let TK = null;                                  // names already in use, so a made-up player never shares one
  const TAKEN = () => { if (!TK || TK.d !== PL) TK = { d: PL, s: new Set(PL.players.map((p) => p.name)) }; return TK.s; };
  /* What pick no. gives by season. The timing table used for pick values (tm.shares)
     adds what entry-level deals are worth and counts seasons after his team's control
     ends at the re-sign rate; a player needs the two apart: s = his play (tm.raw),
     cs = the entry-level bonus, until he signs and his real contract takes over. */
  function slotSeries(no) {
    const tm = D.timing, ti = Math.max(0, tm.tiers.findIndex(([a, b]) => no >= a && no <= b)), c = D.curve[Math.min(224, no) - 1].career * tm.season_games / 82, kc = PL.meta.contracts || {}, w = (j) => (j >= 8 ? kc.pick_keep || 0.71 : 1);
    let raw = tm.raw && tm.raw[ti];
    if (!raw) { const x = tm.shares[ti].map((v, j) => v / w(j) / [1.71, 1.65, 1.6, 1.3][j] || v / w(j)), t = x.reduce((a, v) => a + v, 0); raw = x.map((v) => v / t); }      // games frozen before the raw table was published
    return { s: raw.map((v) => v * c), cs: raw.map((v, j) => Math.max(0, (tm.shares[ti][j] - v * w(j)) * c)) };
  }
  const PICK_KINDS = [["Best available", 1, 1], ["Boom or bust", 1, 1.3], ["Safer", 0.95, 0.65]];                       // label, average, spread
  function draftClass(g, run) {
    const y1 = YR() + 1, W = run.W, d = run.R.detail, names = run.R.names, inPO = new Set(d.made), pos = {}, top = {}, key = `${g.seed}|${y1}|${JSON.stringify(g.dr || {})}|${Object.keys(W.pickOwner).length}`;
    if (run.dc && run.dc.key === key) return run.dc.list;
    names.map((_, i) => i).filter((i) => !inPO.has(i)).sort((x, y) => d.pts[x] - d.pts[y]).forEach((i, n) => { pos[i] = n + 1; });
    d.made.forEach((i) => { pos[i] = d.slot[i]; });                                                                     // rounds 2-7 go by the standings, without the lottery
    D.picks.filter((r) => r.year === y1).forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    const list = Object.values(top).map((r) => {
      const i = names.indexOf(r.original), no = r.round === 1 ? d.slot[i] : 32 * (r.round - 1) + pos[i], team = W.pickOwner[pickKey(r)] || r.owner, kind = team === g.team ? +((g.dr || {})[no] || 0) : 0;
      return { no, round: r.round, team, orig: r.original, kind, p: prospectAt(g, y1, no, r.round, team, kind) };
    }).sort((a, b) => a.no - b.no);
    Object.defineProperty(run, "dc", { value: { key, list }, configurable: true, enumerable: false });
    return list;
  }
  function prospectAt(g, y1, no, round, team, kind) {
    const [, avg, spread] = PICK_KINDS[kind], x = slotSeries(no);
    return madePlayer(`draft|${g.seed}|${y1}|${no}|${kind}`, -(y1 * 1000 + no), team, 17.35, [0].concat(x.s.map((v) => v * avg)), { cs: [0].concat(x.cs.map((v) => v * avg)), draft: [y1, round, no, team], spread, gk: round === 1 ? 0.04 : 0.11 });
  }
  // some NHL talent was never drafted (about 8%): thirty older signings a summer, spread over the league at random
  function undrafted(g, y1) {
    return [...Array(30).keys()].map((i) => {
      const seed = `udfa|${g.seed}|${y1}|${i}`, s = slotSeries(110).s, tot = s.slice(4).reduce((a, v) => a + v, 0);
      return madePlayer(seed, -(y1 * 1000 + 301 + i), D.teams[hash32(seed) % D.teams.length].team, 20.9, [0].concat(s.slice(4).map((v) => v * 5.7 / tot)), { spread: 1 });
    });
  }
  /* ---- How players develop ----
     The projections are averages. Measured on 10,069 player-seasons since 2010, a
     regular's projection moves by about 0.7 to 1 point share a season from one year
     to the next, up as often as down, and by less for depth players. Draftees are far
     less certain: the spread of ten-season totals by pick (drafts 2005-15) fits a
     gamma curve closely, from 0.56 of the average at the top to 4 times it late, and
     most of it is settled by 23. Each summer every player's outlook is multiplied by
     a random factor that averages 1 and has that spread. */
  function gammaDraw(shape, rnd) {                // average `shape`
    if (shape < 1) return gammaDraw(shape + 1, rnd) * Math.pow(Math.max(1e-12, rnd()), 1 / shape);
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), v = Math.pow(1 + c * x, 3);
      if (v > 0 && Math.log(Math.max(1e-12, rnd())) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
    }
  }
  const spreadOf = (total) => Math.min(6, 5.75 * Math.pow(Math.max(total, 0.5), -0.57));                               // draftees' ten-season totals: standard deviation over average
  const SETTLES = [[19, 0.12], [20, 0.14], [21, 0.18], [22, 0.18], [23, 0.15], [99, 0.12]];                              // share of that uncertainty settled in the year he reaches each age
  function develop(p, s, age, seed) {
    const v = ((s[0] || 0) + (s[1] || 0) + (s[2] || 0)) / 3;
    if (!(v > 0.004)) return 1;
    let cv;
    if (p.cgp < 82 && age < 25) cv = Math.sqrt(Math.pow(1 + Math.pow(spreadOf(s.slice(0, 10).reduce((a, x) => a + x, 0)) * (p.spread || 1), 2), SETTLES.find(([a]) => age < a)[1]) - 1);
    else cv = Math.min(1.05, (age < 23 ? 0.72 : age < 26 ? 0.62 : 0.53) * Math.sqrt(v + 0.05)) / v;
    const rnd = mulberry32(hash32(`dev|${seed}|${p.id}`)); rnd();
    return Math.min(gammaDraw(1 / (cv * cv), rnd) * cv * cv, Math.max(1, 15 / Math.max(...s)));         // nobody projects past about 15 a season (the best today: 14)
  }
  // chance that a gamma-spread total beats x (for the odds shown at the draft)
  function beats(x, mean, cv) {
    const a = 1 / (cv * cv), z = x / (mean * cv * cv);
    let sum = 1 / a, term = sum;
    for (let n = 1; n < 400; n++) { term *= z / (a + n); sum += term; if (term < sum * 1e-9) break; }
    const lg = (q) => { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953]; let ser = 1.000000000190015, yy = q; const tmp = q + 5.5 - (q + 0.5) * Math.log(q + 5.5); c.forEach((k) => { yy += 1; ser += k / yy; }); return -tmp + Math.log(2.5066282746310005 * ser / q); };
    return Math.max(0, Math.min(1, 1 - sum * Math.exp(-z + a * Math.log(z) - lg(a))));
  }
  // a team's cap charge next season: everyone past 23 players goes to the minors, cheapest first, which takes
  // each one's cap hit off up to the league minimum + $375k
  const capOf = (x, S) => x.keep + x.ros.reduce((a, r) => a + r.hit, 0) - x.ros.map((r) => r.hit).sort((a, b) => a - b).slice(0, Math.max(0, x.ros.length - 23)).reduce((a, h) => a + Math.min(h, S.minN + 0.375), 0);
  // a team's strength next season: its best 13 forwards, 7 defencemen and 2 goalies (spares don't play; an empty spot is a call-up, worth about zero)
  const LINEUP = { F: 13, D: 7, G: 2 };
  const lineupOf = (ros, S) => Object.keys(LINEUP).flatMap((gr) => ros.filter((r) => r.p.grp === gr).sort((a, b) => S.next(b.p) - S.next(a.p)).slice(0, LINEUP[gr]));
  const strengthOf = (ros, S) => lineupOf(ros, S).reduce((a, r) => a + S.next(r.p), 0);
  const worth3 = (p) => ((p.s[1] || 0) + (p.s[2] || 0) + (p.s[3] || 0)) / 3;        // projected value a season over the next three

  /* ---- Free agency: a market that bids ----
     Every team has its own private idea of what a player is worth: around the
     going rate for his projected value, more if he'd take a top job on their
     roster, less if they only need a spare, and never past their cap room. The
     going rate starts from the site's fair price and is set so prices land where
     168 real summer deals since 2023 by skaters 27 and older did (value taken on
     signing day): depth players at about fair, stars about 15% under it. Teams outbid each other
     until one is left, so the price lands where the second-highest bidder stops.
     With one bidder he takes his ask; with none, the ask falls every day. You see
     the top offer each day, can beat it, and the other teams can come back. */
  const MKT_DAYS = ["June 30", "July 1", "July 2", "July 3", "July 5", "July 8", "July 15", "August 1", "September 10"];
  const MKT = { rate: 0.98, sd: 0.38, open: 0.88, drop: 0.9, sign: 0.9, bump: 1.02, wars: 3, fit: 0.45, upgrade: 0.2, spare: 0.3, later: 0.05, star: 0.2 };
  const FA_TARGET = { F: 13, D: 7, G: 2 }, FA_JOB = { F: 9, D: 4, G: 1 }, FA_LAST = { F: 13, D: 7, G: 2 };
  // few teams call on a depth player, so he signs under what each would pay; stars draw everyone and get bid up. This tilt makes both land where real deals do.
  const depthCut = (p) => (PL.meta.contracts && PL.meta.contracts.form ? 1.2 - 0.35 * Math.min(1.2, Math.max(0, worth3(p) - 1)) : Math.min(0.98, 0.46 + 1.2 * Math.max(0, worth3(p))));      // games saved before the fair price was fixed need the old correction
  const goingRate = (p, S) => Math.min(0.2 * S.capN, Math.max(S.minN, S.ask0(p) * depthCut(p)));
  // contract length real free agents get, by cap hit and age (least squares on the same deals, R2 0.53)
  const termFor = (aav, age, S) => { const l = Math.log(Math.max(aav, S.minN) / S.minN); return Math.min(6, Math.max(1, Math.round(1.35 + 1.79 * l - 0.1 * Math.max(0, age - 30) - 0.17 * l * Math.max(0, age - 32)))); };
  const normal = (seed) => { const r = mulberry32(seed); r(); return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); };
  // how a player weighs an offer, as a cap hit: a little more for term up to what he wants, a little for a winner, a little for staying
  function offerScore(S, M, p, a, aav, y) {
    const want = M.yrs[p.id], k = 1 + Math.max(-0.12, Math.min(0.05, 0.025 * (y - want)));
    return aav * k * M.pull[a] * ((S.W.teamOf[p.id] || p.team) === a ? 1.03 : 1);
  }
  const aavToBeat = (S, M, p, a, y, score) => score / (offerScore(S, M, p, a, 1, y));
  function mktOpen(g, S) {
    const str = Object.entries(S.T).map(([a, x]) => [a, strengthOf(x.ros, S)]).sort((x, y) => y[1] - x[1]), pull = {}, yrs = {}, ask = {};
    str.forEach(([a], i) => { pull[a] = i < 8 ? 1.03 : i >= 24 ? 0.97 : 1; });
    S.market.forEach((p) => { const b = goingRate(p, S); ask[p.id] = Math.max(S.minN, Math.min(0.2 * S.capN, b * MKT.open)); yrs[p.id] = termFor(b, ageNext(p), S); });
    const M = { seed: 1 + Math.floor(Math.random() * 1e9), day: 0, ids: S.market.map((p) => p.id), pull, yrs, ask, best: {}, n: {}, my: {}, war: {}, hot: {}, log: [], done: false };
    mktBids(S, M);
    return M;
  }
  // rosters and cap so far: the summer's base plus everyone signed
  function mktTeams(S, M) {
    const T = {};
    Object.entries(S.T).forEach(([a, x]) => { T[a] = { ros: x.ros.slice(), keep: x.keep }; });
    M.log.forEach((x) => { const p = PBY[x.p]; if (p) T[x.t].ros.push({ p, hit: x.aav }); });
    Object.values(T).forEach((x) => { x.cap = capOf(x, S); x.cnt = { F: 0, D: 0, G: 0 }; x.jobs = { F: [], D: [], G: [] }; x.ros.forEach((r) => { x.cnt[r.p.grp] += 1; x.jobs[r.p.grp].push(S.next(r.p)); }); Object.values(x.jobs).forEach((l) => l.sort((a, b) => b - a)); x.hold = 0; x.lead = { F: 0, D: 0, G: 0 }; });
    return T;
  }
  const mktLeft = (M) => { const gone = new Set(M.log.map((x) => x.p)); return M.ids.filter((id) => !gone.has(id) && PBY[id]).map((id) => PBY[id]); };
  // one round of bidding on everyone still available; fills M.best, M.n (teams willing to pay his ask) and M.hot (you were outbid this round)
  function mktBids(S, M) {
    const T = mktTeams(S, M), left = mktLeft(M).sort((a, b) => worth3(b) - worth3(a) || S.next(b) - S.next(a)), best = {}, n = {};
    M.hot = {};
    for (const p of left) {
      const base = goingRate(p, S), ask = M.ask[p.id], c = [], sd = Math.max(0.1, MKT.sd - 0.09 * Math.max(0, worth3(p) - 1.5));      // teams agree more about stars
      for (const [a, x] of Object.entries(T)) {
        if (a === S.t) continue;
        const gr = p.grp, open = FA_TARGET[gr] - x.cnt[gr] - x.lead[gr], job = (k) => { const v = x.jobs[gr][k - 1 - x.lead[gr]]; return v != null ? v : -3; }, gain = S.next(p) - job(FA_JOB[gr]);
        // a top job to fill, a hole to fill, an upgrade on someone they have, or a better spare than their last man (for cheap)
        const [f, fit] = open > 0 ? [gain > 0 ? 1.04 : 0.92, MKT.fit] : gain > (gr === "G" ? 4 : 1.5) ? [0.94, MKT.upgrade] : S.next(p) > job(FA_LAST[gr]) + 0.5 ? [0.6, MKT.spare] : [0, 0];
        // not every team with a need calls on every player; everyone calls on a star, and the longer a player is out there, the more do
        if (!f || hash32(`fit|${M.seed}|${p.id}|${a}`) / 4294967296 > fit + MKT.star * Math.max(0, worth3(p) - 2) + MKT.later * M.day) continue;
        const spots = Math.max(0, Object.keys(FA_TARGET).reduce((acc, k) => acc + Math.max(0, FA_TARGET[k] - x.cnt[k] - x.lead[k]), 0) - 1);
        const room = S.capN - x.cap - x.hold - spots * S.minN, late = S.y1 > 2027, flush = late ? 1 + 0.2 * Math.min(1, Math.max(0, room / S.capN - 0.1) / 0.2) : 1;        // in later summers, teams with lots of room pay up to 20% more (there's a salary floor, too), but nobody goes past 1.5 times the fair price
        const w = Math.min(room, 0.2 * S.capN, late ? 1.5 * S.ask0(p) : 99, Math.max(open > 0 ? S.minN : 0, base * f * flush * Math.exp(sd * normal(hash32(`${M.seed}|${p.id}|${a}`)))));
        if (w >= S.minN - 1e-9) c.push({ a, w, s: offerScore(S, M, p, a, w, M.yrs[p.id]) });
      }
      c.sort((x, y) => y.s - x.s);
      const prev = M.best[p.id], my = M.my[p.id], mine = my ? offerScore(S, M, p, S.t, my.aav, my.y) : 0, inn = c.filter((x) => x.s >= ask - 1e-9);
      n[p.id] = inn.length;
      const top = inn[0];
      let price = Math.max(ask, inn[1] ? inn[1].s : 0);
      if (top && mine >= price / MKT.bump) price = mine * MKT.bump;
      if (top && top.s >= price - 1e-9) {
        // the cap hit that gives him that score, to the nearest $25k
        const aav = Math.min(top.w, Math.ceil(aavToBeat(S, M, p, top.a, M.yrs[p.id], price) * 40 - 1e-6) / 40);
        best[p.id] = { t: top.a, aav: Math.max(S.minN, aav), y: M.yrs[p.id], s: offerScore(S, M, p, top.a, Math.max(S.minN, aav), M.yrs[p.id]) };
        T[top.a].hold += aav; T[top.a].lead[p.grp] += 1;
        if (my && mine >= ask - 1e-9) M.hot[p.id] = 1;
        else if (my && prev && prev.t === S.t) M.hot[p.id] = 1;
      } else if (my && mine >= ask * 0.999) best[p.id] = { t: S.t, aav: my.aav, y: my.y, s: mine };
    }
    M.best = best; M.n = n;
  }
  // one day: your offers go in, the other teams answer, players sign, asks move
  function mktDay(g, S, M) {
    if (M.done) return;
    M.day += 1;
    const r = mulberry32(M.seed + 31 * M.day), lastDay = M.day >= MKT_DAYS.length - 1;
    mktBids(S, M);
    const room = () => S.capN - mktTeams(S, M)[S.t].cap;
    for (const p of mktLeft(M).sort((a, b) => worth3(b) - worth3(a))) {
      const b = M.best[p.id], u = r();
      if (!b) { M.ask[p.id] = Math.max(S.minN, M.ask[p.id] * MKT.drop); continue; }
      if (b.t === S.t) {
        if (b.aav > room() + 1e-9) { delete M.my[p.id]; delete M.best[p.id]; continue; }       // you spent the room on someone else today
        M.log.push({ p: p.id, t: b.t, aav: b.aav, y: b.y, d: M.day }); delete M.my[p.id]; continue;
      }
      M.ask[p.id] = b.s;
      if (M.hot[p.id] && !lastDay && (M.war[p.id] || 0) < MKT.wars) { M.war[p.id] = (M.war[p.id] || 0) + 1; continue; }        // he gives you a day to answer
      if (lastDay || u < MKT.sign) { M.log.push({ p: p.id, t: b.t, aav: b.aav, y: b.y, d: M.day }); delete M.my[p.id]; }
    }
    M.done = lastDay || !mktLeft(M).length;
    if (!M.done) { 
      const hot = M.hot;
      mktBids(S, M);
      M.hot = {};
      Object.keys(hot).forEach((id) => {                // still outbid tonight? If the team that beat you has spent its room since, your offer is back in front
        const b = M.best[id], my = M.my[id];
        if (b && b.t !== S.t) M.hot[id] = 1;
        else if (!b && my) { const sc = offerScore(S, M, PBY[id], S.t, my.aav, my.y); M.ask[id] = Math.min(M.ask[id], sc); M.best[id] = { t: S.t, aav: my.aav, y: my.y, s: sc }; }
      });
    }         // what the board looks like tonight
  }
  // after the market: teams over the cap shed a contract (and in games from before prospects could join, first-rounders count as rookies)
  function campOf(S, M) {
    const T = mktTeams(S, M), s = {}, notes = [], others = Object.keys(T).filter((a) => a !== S.t), room = (a) => S.capN - T[a].cap;
    others.forEach((a) => {
      for (let i = 0; i < 8 && room(a) < 0; i++) {
        const taker = (x) => others.filter((b) => b !== a && room(b) >= x.hit).sort((b, c) => room(c) - room(b))[0];
        const list = T[a].ros.filter((x) => x.hit >= -room(a) || x.hit > 3).sort((x, y) => x.p.value - y.p.value), out = list.find(taker) || T[a].ros.slice().sort((x, y) => x.p.value - y.p.value).find((x) => x.hit > S.minN + 0.375 && taker(x));
        const dest = out && taker(out);
        if (!dest) return;
        T[a].ros = T[a].ros.filter((x) => x !== out); T[dest].ros.push(out); T[a].cap = capOf(T[a], S); T[dest].cap = capOf(T[dest], S);
        notes.push(`${esc(team(a).name)} sent ${esc(out.p.name)} (${money(out.hit)}) to ${esc(team(dest).name)} to get under the cap`);
      }
    });
    if (S.full && M.ids) {
      // still over with nobody to take a contract: the least valuable ones are bought out
      const left = mktLeft(M).sort((a, b) => S.next(b) - S.next(a)), drop = (a) => { const out = T[a].ros.filter((x) => x.hit > S.minN + 0.375).sort((x, y) => x.p.value - y.p.value)[0]; if (!out) return; T[a].ros = T[a].ros.filter((x) => x !== out); T[a].cap = capOf(T[a], S); notes.push(`${esc(team(a).name)} bought out ${esc(out.p.name)} (${money(out.hit)})`); };
      others.forEach((a) => { for (let i = 0; i < 12 && room(a) < -1e-6; i++) drop(a); });
      // holes get filled from whoever is still unsigned, on one-year minimum deals, or with the best of the team's own prospects; goalies first
      others.forEach((a) => { if (T[a].ros.filter((x) => x.p.grp === "G").length < 2 && room(a) < 2 * S.minN) drop(a); });
      for (const gr of ["G", "D", "F"]) for (let k = 0; k < LINEUP[gr]; k++) others.forEach((a) => {
        if (T[a].ros.filter((x) => x.p.grp === gr).length > k || room(a) < S.minN) return;
        const on = new Set(T[a].ros.map((x) => x.p)), own = (S.sys[a] || []).filter((p) => p.grp === gr && !on.has(p)).sort((x, y) => S.next(y) - S.next(x))[0], j = left.findIndex((p) => p.grp === gr);
        if (j >= 0 && (!own || S.next(left[j]) >= S.next(own))) T[a].ros.push({ p: left.splice(j, 1)[0], hit: S.minN, y: 1 });
        else if (own) { const e = elcDeal(own, S.y1); T[a].ros.push({ p: own, hit: e.aav, y: e.y, rook: 1 }); }
        else return;
        T[a].cap = capOf(T[a], S);
      });
    }
    Object.entries(T).forEach(([a, x]) => { s[a] = strengthOf(x.ros, S); });
    // a first-rounder's expected point shares in his first season, in goals per 82 (about 1.6 goals per point share in the team model)
    const rookieRp = (slot) => { const tm = D.timing, ti = Math.max(0, tm.tiers.findIndex(([x, y]) => slot >= x && slot <= y)), c = (D.curve[slot - 1] || D.curve[D.curve.length - 1]).career; return 1.6 * c * (tm.season_games / 82) * tm.shares[ti][0]; };
    let rook = S.full ? S.rooks.reduce((a, r) => a + S.next(r.p), 0) : 0;
    if (!S.full) Object.entries(S.own).forEach(([orig, v]) => { const sl = S.R.detail.slot[S.R.names.indexOf(orig)]; if (!sl || s[v.owner] == null) return; s[v.owner] += rookieRp(sl); if (v.owner === S.t) rook += rookieRp(sl); });
    return { T, s, notes, rook, rank: Object.values(s).filter((x) => x > s[S.t]).length + 1 };
  }
  /* ================= The next season =================
     Once free agency closes, the whole data set moves forward a year: everyone is
     a year older and develops (see develop), contracts and values start from the
     new season, summer signings and re-signings count, the draft class joins its
     teams' systems, a new year of picks appears, and an 84-game calendar in the
     league's format (4 games against each division rival, 3 against the rest of the
     conference, 2 against the other one) starts from zero. The same trade engine,
     offers, stops and trade builder then run on it, so every season is a full one. */
  function seasonDates(y) {                       // dates follow 2026-27: the last Tuesday of September to early April, deadline 40 days before the end
    const e = new Date(Date.UTC(y, 8, 30)); e.setUTCDate(30 - ((e.getUTCDay() + 5) % 7));
    const iso = (d) => d.toISOString().slice(0, 10), xmas = Math.round((Date.UTC(y, 11, 24) - e) / 864e5);
    return { start: iso(e), days: 193, deadline: iso(new Date(+e + 153 * 864e5)), off: [57, 58, xmas - 1, xmas, xmas + 1, 129, 130, 131, 132] };       // no games around Thanksgiving, Christmas and the winter break
  }
  function calendar(y) {
    const Y = seasonDates(y), rnd = mulberry32(y * 10000 + 928), T = D.teams, games = [], busy = {}, days = [];
    T.forEach((t) => { busy[t.team] = new Set(); });
    for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) {
      const a = T[i].team, b = T[j].team, n = T[i].conf !== T[j].conf ? 2 : T[i].div !== T[j].div ? 3 : 4;
      for (let k = 0; k < n; k++) games.push((k + (n === 3 ? i + j + y - 2027 : 0)) % 2 ? [a, b] : [b, a]);
    }
    for (let i = games.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [games[i], games[j]] = [games[j], games[i]]; }
    const off = new Set(Y.off), open = [...Array(Y.days).keys()].filter((d) => !off.has(d)), load = {};
    for (const [h, a] of games) {
      let best = null;
      for (let tries = 0; tries < 60; tries++) {
        const d = open[Math.floor(rnd() * open.length)];
        if (busy[h].has(d) || busy[a].has(d)) continue;
        const tight = [h, a].reduce((x, t) => x + (busy[t].has(d - 1) ? 1 : 0) + (busy[t].has(d + 1) ? 1 : 0), 0) + (load[d] || 0) / 8;
        if (!best || tight < best[0]) best = [tight, d];
        if (tight < 0.9) break;
      }
      const d = best ? best[1] : open.find((x) => !busy[h].has(x) && !busy[a].has(x));
      busy[h].add(d); busy[a].add(d); load[d] = (load[d] || 0) + 1; days.push(d);
    }
    return { games, days, day0: Y.start, deadline: Y.deadline, rw: Object.fromEntries(T.map((t) => [t.team, 0])) };
  }
  const TRIM = ["num", "ps", "ps_last", "gp_last", "cps", "total", "basis", "g", "a", "pts", "pm", "pim", "sog", "ppp", "toi", "cg", "ca", "cp", "hit", "blk", "gv", "tk", "ppt", "pkt", "sg", "sa", "csg", "csa", "xoff", "xdef", "xmin", "xm82", "sqv", "csrc", "curl", "kept", "wiki", "extv", "surplus", "cgrade", "bo", "wv", "p82", "rank"];      // this season's stats and sources mean nothing a year on
  function nextWorld(S, M, C) {
    const W = S.W, d = S.R.detail, names = S.R.names, y1 = S.y1, kc = PL.meta.contracts || {}, k = kc.k_share || 0.023, now = nowOf(), older = YR() === 2026 ? 0.85 : 1, at = {}, deal = {}, retired = [];
    const disc = (v) => v.reduce((a, x, n) => a + (x || 0) * Math.pow(0.9, n), 0), kf = kc.keep_fit, stayW = (v) => (kf ? Math.min(0.9, Math.max(0.3, 1 / (1 + Math.exp(-(kf.a + kf.b10 * v / 10))))) : 0.5);
    // the lineup and one spare make the 23-man roster; the rest start in the minors
    Object.entries(C.T).forEach(([a, x]) => { const up = new Set(lineupOf(x.ros, S)), more = x.ros.filter((r) => !up.has(r)).sort((p, q) => S.next(q.p) - S.next(p.p)); more.slice(0, Math.max(0, 23 - up.size)).forEach((r) => up.add(r)); x.ros.forEach((r) => { at[r.p.id] = { t: a, hit: r.hit, up: up.has(r), y: r.y || 0, rook: !!r.rook }; }); });
    M.log.forEach((x) => { deal[x.p] = { aav: x.aav, y: x.y }; });
    const players = [];
    PL.players.concat(S.draft.map((x) => x.p), S.udfa).forEach((p) => {
      const here = at[p.id], sg = W.signed[p.id], age = Math.round((p.age + older) * 10) / 10, s0 = p.s.slice(1), soon = ((s0[0] || 0) + (s0[1] || 0) + (s0[2] || 0)) / 3;
      const kid = !here && !sg && p.status !== "roster" && p.status !== "fa" && !p.farm && p.cgp < 82 && age < 25 && !(age >= 22 && soon < 0.08);
      if (!here && !kid) { if (p.cgp >= 600 && age >= 33) retired.push(p); return; }                              // no contract: retired, or playing in another league
      const f = develop(p, s0, age, M.seed), s = s0.length ? s0.map((v) => v * f) : [0], q = { ...p };
      TRIM.forEach((x) => delete q[x]);
      Object.assign(q, { team: here ? here.t : W.teamOf[p.id] || p.team, status: here && here.up ? "roster" : here ? "other" : "prospect", farm: !!here && !here.up, age, gp: here && here.up ? 82 : 0, cgp: p.cgp + (here ? (here.up ? 60 : 20) : 0), s, pvalue: disc(s), dv: Math.round(soon * (f - 1) * 100) / 100, next_aav: null, rp: null });
      const fair = (n) => fairPctAt({ s: [0].concat(s), grp: p.grp, age }, n + 1);
      if (here) {
        q.rp = Math.max(-4, S.next(p) + RP1[p.grp] * (s[0] - (s0[0] || 0)));
        let nd = deal[p.id];
        if (!nd && sg) nd = { aav: sg.aav, y: sg.y - 1 };
        if (!nd && here.y) nd = { aav: here.hit, y: here.y, elc: here.rook };
        if (!nd && p.exp === y1 && !p.ext) { const aav = S.stayAsk(p); nd = { aav, y: termFor(aav, ageNext(p), S) }; }                          // re-signed this summer
        if (nd) Object.assign(q, { aav: nd.aav, aav_est: false, elc: !!nd.elc, yl: nd.y, exp: y1 + nd.y, ext: null, fa: nd.elc ? "RFA" : null });
        else if (p.ext && p.exp <= y1) Object.assign(q, { aav: p.ext[0] != null ? p.ext[0] : here.hit, aav_est: p.ext[0] == null, elc: false, yl: p.ext[1], exp: p.ext[2], ext: null, fa: null });
        else if (!p.exp) Object.assign(q, { aav: here.hit, aav_est: true, yl: 1, exp: y1 + 1, fa: null });         // length not found: taken to end a year from now
        else Object.assign(q, { yl: Math.max(1, p.yl - 1), aav: here.hit });
        if (!q.fa) q.fa = p.age + (q.exp - now) >= 27 ? "UFA" : "RFA";
        // what the contract saves or costs each season, at his new outlook (entry-level deals never cost value: he can be sent down)
        const hits = new Array(q.yl).fill(q.aav).concat(q.ext ? new Array(q.ext[1]).fill(q.ext[0]) : []);
        q.cs = hits.map((h, n) => { if (h == null || (n < q.yl && q.aav_est)) return 0; const v = (fair(n) - h / capIn(y1 + n)) / k; return q.elc && n < q.yl ? Math.max(0, v) : v; });
        q.ctlf = q.fa === "UFA" ? hits.length : Math.max(hits.length, Math.ceil(27.5 - age));
        q.fair = fair(0) * capIn(y1);
        if (q.exp === y1 + 1 && !q.ext) q.next_aav = fair(1) * capIn(y1 + 1);
      } else { q.ctlf = Math.max(0, Math.ceil(27.5 - age)); q.cs = (p.cs || []).slice(1).map((v) => Math.max(0, v) * f); }
      q.ctlw = stayW(q.pvalue);
      let v = 0; for (let n = 0; n < Math.max(s.length, q.cs.length); n++) v += Math.pow(0.9, n) * ((s[n] || 0) * (n >= q.ctlf ? q.ctlw : 1) + (q.cs[n] || 0));
      q.value = v; q.cval = v - q.pvalue;
      players.push(q);
    });
    // picks: next June's draft is now the coming one, and every team gets its own picks a year further out
    const top = {}; D.picks.forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    const held = Object.values(top).map((r) => ({ ...r, owner: W.pickOwner[pickKey(r)] || r.owner, prob: 1, note: "" }));
    const picks = held.filter((r) => r.year > y1).map((r) => ({ ...r, value: r.value / 0.9 })), avg = {};
    picks.filter((r) => r.year === y1 + 2).forEach((r) => { const a = avg[r.round] = avg[r.round] || [0, 0, 0]; a[0] += r.value * 0.9; a[1] += r.avg_overall; a[2] += 1; });
    D.teams.forEach((x) => { for (let r = 1; r <= 7; r++) { const a = avg[r]; if (a) picks.push({ year: y1 + 3, round: r, original: x.team, owner: x.team, prob: 1, value: a[0] / a[2], avg_overall: a[1] / a[2], traded: false, note: "" }); } });
    // salary your team or others still owe on players traded with money kept, after next season
    const owed = {}, owe = (a, y, v) => { (owed[a] = owed[a] || {})[y] = (owed[a][y] || 0) + v; };
    Object.entries(D.owed || {}).forEach(([a, o]) => Object.entries(o).forEach(([y, v]) => { if (+y > y1) owe(a, y, v); }));
    Object.entries(W.retained).forEach(([id, r]) => { const p = PBY[id]; for (let y = y1 + 1; p && y < p.exp; y++) owe(r.by, y, p.aav * r.pct / 100); });
    let gf = 0, gp = 0; D.teams.forEach((x) => { gf += x.gf; gp += x.gp; });
    const str = Object.fromEntries(D.teams.map((x) => [x.team, 0])), by = {};
    players.forEach((q) => { if (q.status !== "prospect") (by[q.team + q.grp] = by[q.team + q.grp] || []).push(q.rp); });
    D.teams.forEach((x) => Object.keys(LINEUP).forEach((gr) => { str[x.team] += (by[x.team + gr] || []).sort((a, b) => b - a).slice(0, LINEUP[gr]).reduce((a, v) => a + v, 0); }));
    const mean = Object.values(str).reduce((a, v) => a + v, 0) / names.length;
    // real teams spend nearly all of the cap: when the league as a whole has left room unused, next summer's prices rise
    const paid = Object.values(C.T).reduce((a, x) => a + x.cap, 0) / names.length / S.capN, heat = Math.min(1.25, Math.max(1, (D.heat || 1) + 0.6 * (0.94 - paid)));
    const d2 = { ...D, year: y1, heat, lgGoals: D.lgGoals || gf / Math.max(1, gp), picks, timing: { ...D.timing, first_draft: y1 + 1 }, sim: calendar(y1), dead: {}, owed, retired: retired.sort((a, b) => b.cgp - a.cgp).map((p) => p.name), capRoom: Object.fromEntries(Object.entries(C.T).map(([a, x]) => [a, S.capN - x.cap])),
      teams: D.teams.map((x) => ({ ...x, gp: 0, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0 })) };
    const tst = Object.fromEntries(Object.entries(str).map(([a, v]) => [a, { roster_gd82: v - mean }]));
    const pl2 = { meta: { ...PL.meta, season_share_played: 0 }, players };
    // preseason: playoff odds, and what each team's next picks are worth from where it should finish
    const pre = within(bundle(d2, pl2, tst, null), () => seasonSim(teamRatings({}), 1500, M.seed + y1 + 1, { hist: true }));
    d2.teams.forEach((x, i) => { x.playoff_prob = pre.made[i]; });
    picks.filter((r) => r.year === y1 + 1).forEach((r) => {
      const h = pre.hist[names.indexOf(r.original)], val = (no) => D.curve[Math.min(224, Math.max(1, no)) - 1].trade[0];
      r.avg_overall = 32 * (r.round - 1) + h.reduce((a, p, n) => a + p * (n + 1), 0);
      r.value = h.reduce((a, p, n) => a + p * val(32 * (r.round - 1) + n + 1), 0);
    });
    return { D: d2, PL: pl2, TST: tst };
  }
  /* Later seasons are kept in g.more, each with the same shape as the first (moves, stops,
     offers, summer), so the same code plays it. n = 1 is 2026-27. */
  const seasonsOf = (g) => {
    (g.more || []).forEach((x, i) => Object.entries({ team: g.team, fz: g.fz, root: g, n: i + 2, pre: i ? `s${i + 2}-` : "n" }).forEach(([k, value]) => Object.defineProperty(x, k, { value, configurable: true, enumerable: false })));
    return [g].concat(g.more || []);
  };
  const activeSeason = (g) => { const a = seasonsOf(g); return a[a.length - 1]; };
  const bKey = (n) => (n === 2 ? "next" : "s" + n);
  function openSeason(g, n) {                        // build (or rebuild) season n's data from the summer before it, inside the frozen copy
    if (n < 2 || !FZ || FZ.id !== g.fz || FZ.bs[n]) return;
    openSeason(g, n - 1);
    const X = seasonsOf(g)[n - 2], w = within(gmData(X), () => { const S = summerOf(X, gmNow(X).run); return nextWorld(S, X.mkt, campOf(S, X.mkt)); });
    FZ.bs[n] = bundle(w.D, w.PL, w.TST, null);
    const rec = { id: FZ.id, ...w };
    idb("readwrite", (s) => s.put(rec, bKey(n)));
  }

  const ROUND_TXT = ["Missed the playoffs", "Lost in round 1", "Lost in round 2", "Lost in the conference final", "Lost in the Stanley Cup Final", "Won the Stanley Cup!"];
  const sgn = (v) => (v > 0 ? "+" : "") + fmt1(v);
  let mktView = { grp: "all", all: false };
  function renderGM() {
    setTab("gm");
    const g = gmLoad(), live = D.generated_utc;
    if ((g.fz && !gmData(g)) || (!g.fz && (g.seed || g.moves.length))) { g.lost = !!g.fz; fzTake(g); gmSave(g); }       // no frozen copy (cleared by the browser, or a save from before there was one)
    const all = seasonsOf(g), A = all[all.length - 1], P = all.length > 1 ? all[all.length - 2] : null;
    openSeason(g, all.length);
    if (P && P.root && P.n === 2) openSeason(g, 2);                    // the season before is kept too, so you can go back to its summer
    const top = within(gmData(A), () => seasonCards(A)), sum = within(gmData(A), () => summerHtml(A)), rec = P && (!P.root || gmData(P)) ? within(gmData(P), () => recordOf(P)) : "";
    if (P && !(g.hist || []).length && rec) g.hist = [within(gmData(P), () => lineOf(P))];                // games from before the record was kept
    within(gmData(A), () => renderGMIn(g, A, P, live, top, sum, rec));
  }
  const gmLabel = () => seasonLabel(YR());
  const stopTitle = (i) => { const days = stopDays(); return i === 0 ? (YR() === 2026 ? "Today" : "Opening day, " + dayText(gmDate(0), true)) : deadlineDay() === days[i - 1] ? "Deadline day, " + dayText(gmDate(days[i - 1]), true) : dayText(gmDate(days[i - 1]), true); };
  const stopName = (i) => { const days = stopDays(); return deadlineDay() === days[i - 1] ? `deadline day (${dayText(gmDate(days[i - 1]), true)})` : dayText(gmDate(days[i - 1]), true); };
  function moveList(G, pos, over, locked) {
    if (!G.moves.length) return `<p class="small muted">No moves yet.</p>`;
    const txt = (m) => `${m.at ? `<b>${dayText(gmDate(stopDays()[m.at - 1]))}:</b> ` : ""}${m.type === "trade" ? `Trade: ${esc(team(m.a).name)} send ${m.ga.map((c) => codeText(c, m.a, m.ret)).join(", ") || "nothing"}; ${esc(team(m.b).name)} send ${m.gb.map((c) => codeText(c, m.b, m.ret)).join(", ") || "nothing"}`
      : `Sign ${esc((PBY[m.p] || {}).name || "")} to ${esc(team(m.t).name)}: ${money(m.aav)} × ${m.y}`}`;
    return `<ul class="alist">${G.moves.map((m, i) => `<li>${txt(m)}${!locked && !over && (m.at || 0) === pos ? ` <button class="linkbtn" data-undo="${i}">undo</button>` : ""}</li>`).join("")}</ul>`;
  }
  // the cards for one season: a stop (standings so far, offers, buttons) or its result
  function seasonCards(G, locked) {
    const t = G.team, segs = stopDays().length + 1;
    if (!t) return { html: "", moves: "", started: false };
    if (G.pos > segs) { G.pos = segs; gmSave(G); }
    const { pos, run, W, over } = gmNow(G), y1 = !G.root;
    const li = (ms) => `<ul class="alist small">${ms.map((m) => `<li>${aiText(m)}</li>`).join("")}</ul>`;
    const leagueTrades = (title) => {
      if (!run || !run.moves.length) return "";
      const ms = run.moves, big = ms.slice().sort((x, y) => y.size - x.size).slice(0, 6).sort((x, y) => x.date - y.date);
      return `<div class="card"><h2 style="margin-top:0">Trades around the league</h2>
        <p class="small">The other teams have made <b>${ms.length} trade${ms.length === 1 ? "" : "s"}</b> with each other ${title}${ms.length > 6 ? ". The biggest:" : ":"}</p>${li(big)}
        ${ms.length > 6 ? `<details class="tableview"><summary>All ${ms.length} trades by date</summary>${li(ms)}</details>` : ""}
        ${over ? `<p class="small muted">Teams buy or sell by where they stand on that date in your season, at the pace of the last five real seasons. Each trade grades as fair or better for both teams and fits the cap${y1 ? ` (a team the site estimates at or over the cap is given ${money(MIN_ROOM)} of room, since no real team can be over)` : ""}. No-trade clauses aren't public data, so they aren't checked.</p>` : ""}</div>`;
    };
    const divTable = (cols, cell) => {
      const div = team(t).div, rows = D.teams.map((x, k) => ({ a: x.team, k })).filter((x) => team(x.a).div === div).sort((x, y) => run.pts[y.k] - run.pts[x.k]);
      return `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">${esc(DIV[div] || div)} Division</th>${cols.map(([l, tt, cl]) => `<th class="${cl || ""}" ${tt ? `title="${tt}"` : ""}>${l}</th>`).join("")}</tr></thead><tbody>${rows.map((x) => `<tr${x.a === t ? ' class="rk-top"' : ""}><td class="l">${esc(team(x.a).name)}</td>${cell(x).map((c, k) => `<td class="num ${cols[k][2] || ""}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    };
    const tradesCell = (x) => (x.a === t ? "you" : run.moves.some((m) => m.a === x.a || m.b === x.a) ? plus1(run.delta[x.a]) : "–");
    const room = teamCap(t).space - (W.capDelta[t] || 0), i = D.teams.findIndex((x) => x.team === t);
    const line = `<p class="small">Your moves${y1 ? "" : " this season"}: roster strength ${W.delta[t] ? `${sgn(W.delta[t])} goals per 82` : "unchanged"} · ${y1 ? "est. " : ""}cap room this season ${money(room)}${room < 0 ? (y1 ? ` <span class="muted">(over, but the site's estimate runs high until every cap hit is confirmed; offers assume you have up to ${money(MIN_ROOM)} to work with)</span>` : " ⚠ over the cap") : ""}</p>`;
    let html = "";
    if (!over) {
      const odds = run ? run.odds[t] : team(t).playoff_prob, o = offersAt(G, pos), btn = (h, x) => `<a class="more" style="text-decoration:none;display:inline-block" href="${h}">${x}</a>`;
      html = `<div class="card" id="stage"><h2 style="margin-top:0">${stopTitle(pos)}</h2>
        <p><b>${esc(team(t).name)}: ${run || y1 ? `${run ? run.pts[i] : team(t).pts} points in ${run ? run.gp[i] : team(t).gp} games, ` : ""}${pctSmart(odds)} to make the playoffs</b></p>
        ${run ? divTable([["GP", "", "hide-sm"], ["Pts"], ["Playoffs"], ["Trades", "Change in roster strength from trades other teams made (goals per 82)"]], (x) => [run.gp[x.k], run.pts[x.k], pctSmart(run.odds[x.a]), tradesCell(x)]) : ""}
        ${line}
        <p style="margin-bottom:0">${btn("#/gmtrade", "Build a trade")} ${pos === 0 && y1 ? btn("#/fa", "Sign a free agent") : ""}</p></div>${!y1 && pos === 0 && !locked ? newsCard(t) : ""}${y1 && pos === 0 ? "" : rosterCard(W, t)}`;
      html += offersCard(G, o, W, pos) + leagueTrades("so far");
      html += `<p><button class="btn" id="next">${pos < segs - 1 ? `Play to ${stopName(pos + 1)}` : y1 ? "Play the rest of the season" : "Play to the end of the season"}</button> ${pos < segs - 1 ? `<button class="more" id="through">Play straight to the end</button>` : ""}</p>`;
    } else {
      const R = run.R, d = R.detail, n = i, draft = YR() + 1;
      const own = D.picks.filter((r) => r.year === draft && r.round === 1).reduce((acc, r) => { const o = W.pickOwner[pickKey(r)] || r.owner; if (!acc[r.original] || r.prob > acc[r.original].prob) acc[r.original] = { owner: o, prob: r.prob }; return acc; }, {});
      const mine = Object.entries(own).filter(([, v]) => v.owner === t).map(([orig]) => ({ orig, slot: d.slot[R.names.indexOf(orig)] })).sort((x, y) => x.slot - y.slot);
      const lw = d.lotteryWinners.map(([k, sl, seed]) => `${esc(team(R.names[k]).name)} won pick #${sl}${seed > sl ? ` (from ${ordinal(seed)}-worst)` : ""}`).join("; ");
      html = `<div class="card" ${locked ? "" : 'id="stage"'}><h2 style="margin-top:0">Your ${gmLabel()} season</h2>
        <p><b>${esc(team(t).name)}: ${Math.round(d.pts[n])} points, ${d.made.includes(n) ? ROUND_TXT[d.outRound[n]] : ROUND_TXT[0]}</b></p>
        ${divTable([["Pts"], ["Result"], ["Trades", "Change in roster strength from trades other teams made during the season (goals per 82)"]], (x) => [Math.round(d.pts[x.k]), d.made.includes(x.k) ? ["", "R1", "R2", "Conf. final", "Final", "Champion"][d.outRound[x.k]] : "–", tradesCell(x)])}
        <p class="small muted">Trades = change in roster strength from the trades that team made during the season, in goals per 82 games.</p>
        <p class="small"><b>Stanley Cup:</b> ${esc(team(R.names[Object.keys(d.outRound).find((k) => d.outRound[k] === 5)]).name)}. <b>${draft} lottery:</b> ${lw || "no movement"}.</p>
        <p class="small"><b>Your ${draft} first-round pick${mine.length === 1 ? "" : "s"}:</b> ${mine.length ? mine.map((x) => `#${x.slot}${x.orig !== t ? ` (from ${esc(x.orig)})` : ""}, worth about ${fmt1((D.curve[x.slot - 1] || D.curve[D.curve.length - 1]).trade[0])}`).join("; ") : "none (traded away)"}.</p>
        ${line}
        <p class="small muted">Odds over ${R.n.toLocaleString()} seasons with everyone's trades: playoffs ${pctSmart(R.made[n])}, Cup ${pctSmart(R.champ[n])}, #1 pick ${pctSmart(R.first[n])}, average points ${fmt1(R.pts[n])}, average draft slot ${fmt1(R.slot[n])}.</p>
        ${locked ? "" : `<p style="margin-bottom:0"><button class="more" id="again">${y1 ? "Play the season again" : `Play ${gmLabel()} again`}</button></p>`}</div>`;
      html += leagueTrades(`before the ${dayText(new Date(D.sim.deadline + "T12:00:00Z"), true)} deadline`);
    }
    return { html, moves: moveList(G, pos, over, locked), over, started: pos > 0 || G.moves.length > 0 };
  }
  // what comes after the season being played: its summer
  function summerHtml(X) {
    if (!X.team) return "";
    const { run, over } = gmNow(X);
    return over ? summerCards(X, summerOf(X, run), X.mkt) : "";
  }
  // the season before, folded up
  function recordOf(X) {
    const { run, over } = gmNow(X);
    if (!over || !X.mkt) return "";
    const c = seasonCards(X, true);
    return `<details class="card"><summary>${gmLabel()} season and summer</summary><div style="margin-top:12px"><h3>Your moves that season</h3>${c.moves}${c.html}${summerCards(X, summerOf(X, run), X.mkt, true)}</div></details>`;
  }
  // one line of your record for a finished season
  function lineOf(X) {
    const { run, over } = gmNow(X);
    if (!over) return null;
    const d = run.R.detail, i = run.R.names.indexOf(X.team);
    return { y: YR(), pts: Math.round(d.pts[i]), r: d.made.includes(i) ? d.outRound[i] : 0, cup: run.R.names[Object.keys(d.outRound).find((k) => d.outRound[k] === 5)], rank: d.pts.filter((v) => v > d.pts[i]).length + 1 };
  }
  function historyCard(hist) {
    if (hist.length < 2) return "";
    const cups = hist.filter((h) => h.r === 5).length, po = hist.filter((h) => h.r > 0).length;
    return `<div class="card"><h2 style="margin-top:0">Your record</h2><p class="small"><b>${hist.length} seasons:</b> ${po} playoff appearance${po === 1 ? "" : "s"}, ${cups} Stanley Cup${cups === 1 ? "" : "s"}.</p>
      <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Season</th><th>Pts</th><th title="Place in the league standings">League</th><th class="l">Result</th><th class="l hide-sm">Stanley Cup</th></tr></thead><tbody>${hist.slice().reverse().map((h) => `<tr><td class="l">${seasonLabel(h.y)}</td><td class="num">${h.pts}</td><td class="num">${ordinal(h.rank)}</td><td class="l">${ROUND_TXT[h.r]}</td><td class="l hide-sm">${esc(team(h.cup).name)}</td></tr>`).join("")}</tbody></table></div></div>`;
  }
  const nameOf = (p) => (p.id > 0 ? `<a href="#/player/${p.id}">${esc(p.name)}</a>` : esc(p.name));
  // opening day: who got better or worse since last season, who joined, who left the game
  function newsCard(t) {
    const moved = PL.players.filter((p) => p.dv != null && p.status !== "prospect").sort((a, b) => b.dv - a.dv), mine = moved.filter((p) => p.team === t && Math.abs(p.dv) >= 0.3);
    if (!moved.length) return "";
    const it = (p, tm) => `<li>${nameOf(p)} <span class="muted small">${POS[p.pos] || p.pos}, ${Math.floor(p.age)}${tm ? `, ${esc(p.team)}` : ""} · ${p.dv > 0 ? "up" : "down"} ${fmt1(Math.abs(p.dv))} to ${fmt1(((p.s[0] || 0) + (p.s[1] || 0) + (p.s[2] || 0)) / 3)} a season</span></li>`, ul = (l, tm) => `<ul class="alist small">${l.map((p) => it(p, tm)).join("")}</ul>`;
    const kids = PL.players.filter((p) => p.status === "prospect" && p.team === t && p.dv != null && p.value >= 1).sort((a, b) => b.value - a.value).slice(0, 5);
    const ret = D.retired || [];
    return `<div class="card"><h2 style="margin-top:0">What changed since last season</h2>
      <p class="small">Players don't follow their projections exactly: some take a step, some fade. Value is projected point shares above a call-up.</p>
      ${mine.length ? `<h3>Your players</h3>${ul(mine.length > 8 ? mine.slice(0, 4).concat(mine.slice(-4)) : mine)}` : ""}
      ${kids.length ? `<h3>Your top prospects</h3><ul class="alist small">${kids.map((p) => `<li>${nameOf(p)} <span class="muted small">${POS[p.pos] || p.pos}, ${Math.floor(p.age)} · value ${fmt1(p.value)}${p.dv >= 0.05 ? " · rising" : p.dv <= -0.05 ? " · slipping" : ""}</span></li>`).join("")}</ul>` : ""}
      <details class="tableview"><summary>Around the league</summary><h3>Biggest steps forward</h3>${ul(moved.slice(0, 5), 1)}<h3>Biggest steps back</h3>${ul(moved.slice(-5).reverse(), 1)}${ret.length ? `<p class="small"><b>No longer in the NHL:</b> ${ret.slice(0, 15).map(esc).join(", ")}${ret.length > 15 ? ` and ${ret.length - 15} other veterans` : ""}.</p>` : ""}</details></div>`;
  }
  // your team in this game: the site's own team page shows the real one
  function rosterCard(W, t) {
    const at = (p) => (W.teamOf[p.id] || p.team) === t, on = PL.players.filter((p) => at(p) && (p.status === "roster" || p.farm || W.signed[p.id])), kids = PL.players.filter((p) => at(p) && p.status === "prospect" && p.value >= 0.5).sort((a, b) => b.value - a.value);
    const hit = (p) => (W.signed[p.id] ? W.signed[p.id].aav : p.aav != null ? p.aav * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)) : p.fair), ORD = { F: 0, D: 1, G: 2 };
    const row = (p) => `<tr><td class="l">${nameOf(p)}${p.farm ? ` <span class="muted small">(minors)</span>` : ""}</td><td class="num">${Math.floor(p.age)}</td><td class="num">${money(hit(p))}${p.aav_est ? "*" : ""}</td><td class="num">${W.signed[p.id] ? YR() + W.signed[p.id].y : p.ext ? p.ext[2] : p.exp || "–"}</td><td class="num"><b>${fmt1(p.value)}</b></td></tr>`;
    on.sort((a, b) => ORD[a.grp] - ORD[b.grp] || b.value - a.value);
    return `<details class="card"><summary>Your roster and prospects</summary><div class="tablewrap" style="margin-top:10px"><table data-noenh><thead><tr><th class="l">Player</th><th>Age</th><th>Cap hit</th><th title="Summer his contract ends">Until</th><th title="Trade value">Value</th></tr></thead><tbody>${[["F", "Forwards"], ["D", "Defence"], ["G", "Goalies"]].map(([gr, l]) => `<tr><td class="l" colspan="5"><b>${l}</b></td></tr>${on.filter((p) => p.grp === gr).map(row).join("")}`).join("")}</tbody></table></div>
      ${kids.length ? `<h3>Prospects</h3><div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th>Pos</th><th>Age</th><th class="l">Drafted</th><th title="Trade value">Value</th></tr></thead><tbody>${kids.slice(0, 15).map((p) => `<tr><td class="l">${nameOf(p)}</td><td>${POS[p.pos] || p.pos}</td><td class="num">${Math.floor(p.age)}</td><td class="l">${p.draft ? `${p.draft[0]}, #${p.draft[2]}` : "–"}</td><td class="num"><b>${fmt1(p.value)}</b></td></tr>`).join("")}</tbody></table></div>` : ""}</details>`;
  }
  // the draft, held after the lottery: pick one of three prospects at each of your picks
  function draftCard(X, S, locked, old) {
    if (!S.draft.length) return "";
    const t = S.t, mine = S.draft.filter((x) => x.team === t), odds = (x) => { const p = x.p, m = p.s.slice(1, 11).reduce((a, v) => a + v, 0), cv = spreadOf(m) * (p.spread || 1); return [beats(10, m, cv), beats(50, m, cv), beats(90, m, cv)]; };
    const say = (x) => { const [a, b, c] = odds(x); return `${POS[x.p.pos] || x.p.pos} · ${pctSmart(a)} regular, ${pctSmart(b)} star${x.no <= 32 ? `, ${pctSmart(c)} superstar` : ""}`; };
    const pick = (x) => `<div class="fa" style="display:block"><b>#${x.no}</b> <span class="muted small">round ${x.round}${x.orig !== t ? `, from ${esc(x.orig)}` : ""}</span>${locked || x.round > 3 ? `<div class="small">${esc(x.p.name)}, ${say(x)}</div>` : PICK_KINDS.map(([l], k) => { const q = { p: prospectAt(X, S.y1, x.no, x.round, t, k) }; return `<label class="small" style="display:block;margin-top:6px;cursor:pointer"><input type="radio" name="dr${x.no}" data-dr="${x.no}" value="${k}" ${k === x.kind ? "checked" : ""}> <b>${l}:</b> ${esc(q.p.name)}, ${say(q)}</label>`; }).join("")}</div>`;
    const first = S.draft.slice(0, 10);
    return `<div class="card" ${old ? "" : 'id="draft"'}><h2 style="margin-top:0">The ${S.y1} draft</h2>
      ${mine.length ? `<p class="small">${locked ? "Your picks:" : "Your picks. At each one in the first three rounds you can choose: the best available, a boom-or-bust prospect (same average, wider spread) or a safer one."}</p>${mine.map(pick).join("")}<div style="border-top:1px solid var(--line);height:8px"></div>` : `<p class="small">You had no picks in this draft.</p>`}
      <details class="tableview"><summary>The top ten</summary><ol class="small">${first.map((x) => `<li>${esc(team(x.team).name)}: ${esc(x.p.name)}, ${POS[x.p.pos] || x.p.pos}</li>`).join("")}</ol></details>
      <p class="small muted">Draftees are made up: names and positions are random, and their chances come from how real picks at each slot turned out. Over ten seasons, a regular gives 10+ point shares above a call-up, a star 50+ and a superstar 90+. Most need two to four years.</p></div>`;
  }
  function renderGMIn(g, A, P, live, top, sum, rec) {
    const t = g.team, started = g.pos > 0 || g.moves.length > 0, teams = D.teams.slice().sort((x, y) => cmp(x.name, y.name)), when = (ts) => new Date(ts).toLocaleDateString([], { month: "long", day: "numeric" });
    const fresh = g.fz && FZ && live > FZ.when;
    app.innerHTML = `<h1>GM mode</h1>
      <p class="lede">Run a team. Make trades, answer offers from other teams, and play to the trade deadline and through the playoffs while the other 31 teams buy, sell and swap. Then draft, re-sign your players, bid for free agents, and do it all again next season, for as many seasons as you like. Your game is saved in this browser.</p>
      <div class="card"><label class="small muted" for="gmt">Your team</label>
        <select class="search wide" id="gmt" ${started ? "disabled" : ""}><option value="">Choose a team</option>${teams.map((x) => `<option value="${x.team}" ${x.team === t ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        ${started ? `<p class="small muted" style="margin:8px 0 0">${g.lost && !(FZ && FZ.unsaved) ? "This browser had cleared your game's saved data, so it now runs on today's. " : ""}This game runs on the site's data from ${when(FZ && g.fz ? FZ.when : live)}${FZ && FZ.unsaved ? ". This browser won't store a copy of it (private browsing does this), so the game can change when the site updates" : fresh ? ". Newer data won't change it" : " and won't change when the site updates"}. ${fresh ? `<button class="linkbtn" id="rebase">Restart this season on today's data</button>` : ""} <button class="linkbtn" id="gmreset">Start over</button></p>` : ""}
        ${t ? `<h3>Your moves${A.root ? ` in ${gmLabel()}` : ""}</h3>${top.moves}` : ""}</div>
      ${top.html}${sum}${historyCard((g.hist || []).concat(A.root && top.over ? [lineOf(A)] : []))}${rec}`;
    const actx = (f) => within(gmData(A), f), sv = (f) => { actx(() => f(A)); gmSave(g); renderGM(); }, on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; };
    const show = () => { const el = document.getElementById("stage") || document.getElementById("market"); if (el) { el.scrollIntoView(); window.scrollBy(0, -100); } };
    const segs = actx(() => stopDays().length + 1), pos = Math.min(A.pos, segs);
    const play = (to) => { if (!A.seed) A.seed = 1 + Math.floor(Math.random() * 1e9); if (!g.fz) fzTake(g); seasonsOf(g); A.pos = to; actx(() => { leagueRun(A, to, to < segs); if (to < segs) offersAt(A, to); }); gmSave(g); renderGM(); show(); };
    const early = (G) => G.moves.filter((m) => (m.at || 0) === 0), dropRuns = (p) => { if (FZ) { Object.keys(FZ.runs).forEach((k) => { if (p == null || k.startsWith(p)) delete FZ.runs[k]; }); fzRuns(); } };
    const wipeSummer = (X) => Object.assign(X, { resign: {}, mkt: null, played28: null, shed: [], dr: {} });
    const wipe = () => { Object.assign(g, { pos: 0, seed: null, more: [], hist: [], gen: 3, off: g.off[0] ? { 0: g.off[0] } : {} }); wipeSummer(g); if (FZ) FZ.bs = {}; dropRuns(); };
    document.getElementById("gmt").onchange = (e) => { g.team = e.target.value; gmSave(g); renderGM(); };
    on("next", () => play(pos + 1));
    on("through", () => play(segs));
    on("again", () => {
      if (A.root) { A.moves = early(A); Object.assign(A, { pos: 0, seed: null, off: A.off[0] ? { 0: A.off[0] } : {} }); wipeSummer(A); dropRuns(A.pre); }
      else { g.moves = early(g); wipe(); }
      gmSave(g); renderGM(); show();
    });
    on("gmreset", () => { const n = gmNew(); n.team = t; FZ = null; gmSave(n); renderGM(); window.scrollTo(0, 0); });
    on("rebase", () => {                                    // today's data: keep the moves from before the season that are still possible
      const ms = early(g); wipe(); g.off = {}; g.fz = null; g.lost = false; FZ = null; g.moves = [];
      const gone = ms.filter((m) => { const W2 = gmWorld({ moves: g.moves }), ok = m.type === "sign" ? PBY[m.p] && PBY[m.p].status === "fa" : m.ga.every((c) => holds(W2, m.a, c)) && m.gb.every((c) => holds(W2, m.b, c)); if (ok) g.moves.push({ ...m, oid: undefined }); return !ok; });
      if (g.moves.length) fzTake(g);
      gmSave(g); renderGM();
      if (gone.length) alertBox(`${gone.length} of your moves ${gone.length === 1 ? "isn't" : "aren't"} possible any more with today's rosters, so ${gone.length === 1 ? "it was" : "they were"} dropped.`);
    });
    app.querySelectorAll("[data-undo]").forEach((b) => b.onclick = () => { const [m] = A.moves.splice(+b.dataset.undo, 1), list = A.off[pos] && A.off[pos].list, o = m.oid && list && list.find((z) => z.id === m.oid); if (o) o.st = "open"; gmSave(g); renderGM(); });
    app.querySelectorAll("[data-offer]").forEach((b) => b.onclick = () => {
      const o = A.off[pos].list.find((z) => z.id === b.dataset.offer), act = b.dataset.act;
      if (act === "no") o.st = "no";
      else if (act === "more") { o.asked = true; if (o.walk) o.st = "gone"; else if (o.alt) { Object.assign(o, o.alt); o.alt = null; o.up = true; } else o.final = true; }
      else if (act === "yes") { if (!g.fz) fzTake(g); A.moves.push({ type: "trade", a: t, b: o.from, ga: o.give, gb: o.get, ret: o.ret, at: pos, oid: o.id }); o.st = "yes"; }
      gmSave(g); renderGM();
    });
    on("year2", () => {                                     // on to the next season; only the last two seasons' data is kept
      const n = g.more.length + 2;
      g.hist = (g.hist || []).slice(0, n - 2).concat(actx(() => lineOf(A)));
      g.more.push({ moves: [], pos: 0, seed: null, off: {}, born: Date.now(), resign: {}, mkt: null, shed: [], dr: {} });
      g.played28 = null;
      if (FZ) { delete FZ.bs[n]; openSeason(g, n); const old = n - 2; if (old >= 2) { const pre = seasonsOf(g)[old - 1].pre; delete FZ.bs[old]; idb("readwrite", (s) => s.delete(bKey(old))); dropRuns(pre); } }
      gmSave(g); renderGM(); show();
    });
    on("redo2", () => { const pre = A.pre, n = A.n; g.more.pop(); g.hist = (g.hist || []).slice(0, n - 2); if (FZ) { delete FZ.bs[n]; dropRuns(pre); } gmSave(g); renderGM(); const el = document.getElementById("market"); if (el) el.scrollIntoView(); });
    if (top.over) wireSummer(A, sv, actx, show);
  }

  // an offer's pieces, with what you'd want to know about each
  const pieceText = (c, from, ret) => {
    const v = assetVal(c).bal;
    if (c[0] === "k") return `<li>${codeText(c, from)} <span class="muted small">· value ${fmt1(v)}</span></li>`;
    const p = PBY[+c.slice(1)], pct = (ret || {})[c] || 0;
    if (p.pick) return `<li>${codeText(c, from)} <span class="muted small">· value ${fmt1(v)}</span></li>`;
    return `<li>${codeText(c, from, ret)} <span class="muted small">· ${POS[p.pos] || p.pos}, ${Math.floor(p.age)} · value ${fmt1(v)}${p.aav != null && p.status === "roster" ? ` · ${money(p.aav * (1 - pct / 100))}${p.aav_est ? "*" : ""}${p.exp ? ` through ${p.ext ? p.ext[2] : p.exp}` : ""}` : ""}</span></li>`;
  };
  function offersCard(g, list, W, pos) {
    const t = g.team, ok = (o) => o.give.every((c) => holds(W, t, c)) && o.get.every((c) => holds(W, o.from, c));
    const open = list.filter((o) => o.st === "open" && ok(o)), other = list.filter((o) => o.st !== "open" || !ok(o));
    const letter = (r) => GRADES.find(([x]) => r >= x);
    const rp = (cs) => cs.reduce((a, c) => { const p = c[0] === "p" ? PBY[+c.slice(1)] : null; return a + (p && p.status === "roster" ? rpOf(p) : 0); }, 0);
    const cap = (cs, ret) => cs.reduce((a, c) => { const p = c[0] === "p" ? PBY[+c.slice(1)] : null; return a + (p && p.status === "roster" ? (p.aav || 0) * (1 - (ret[c] || 0) / 100) : 0); }, 0);
    const link = (o) => `#/gmtrade?a=${t}&b=${o.from}&ma=${o.modes[0]}&mb=${o.modes[1]}&ga=${o.give.join(".")}&gb=${o.get.join(".")}${Object.keys(o.ret).length ? `&ret=${Object.entries(o.ret).map(([c, r]) => `${c}~${r}`).join(".")}` : ""}`;
    const card = (o) => {
      const [, l1, w1] = letter(o.r[0]), [, l2] = letter(o.r[1]), dr = rp(o.get) - rp(o.give), dc = cap(o.get, o.ret) - cap(o.give, o.ret);
      return `<div class="offer"><div class="gcard" style="margin:0 0 4px"><div class="grade g${l1.replace("+", "p")}">${l1}</div><div><b>${esc(team(o.from).name)}</b><br><span class="small muted">${w1} for you (${MODES[o.modes[0]].label.toLowerCase()}) · ${l2} for them (${MODES[o.modes[1]].label.toLowerCase()})</span></div></div>
        <div class="small"><b>You get</b><ul class="alist small">${o.get.map((c) => pieceText(c, o.from, o.ret)).join("")}</ul><b>You give</b><ul class="alist small">${o.give.map((c) => pieceText(c, t, o.ret)).join("") || "<li>nothing</li>"}</ul></div>
        <div class="small muted" style="margin:4px 0 6px">This season: roster strength ${sgn(dr)} goals per 82 · cap ${dc > 0 ? "+" : ""}${money(dc)}</div>
        ${o.up ? `<div class="small" style="margin-bottom:6px"><b>They improved it.</b> This is their best offer.</div>` : o.final ? `<div class="small" style="margin-bottom:6px"><b>They said no to more.</b> The offer still stands.</div>` : ""}
        <button class="btn" data-offer="${o.id}" data-act="yes">Accept</button> ${o.asked ? "" : `<button class="more" data-offer="${o.id}" data-act="more">Ask for more</button>`} <button class="more" data-offer="${o.id}" data-act="no">Decline</button> <a class="small" style="margin-left:6px" href="${link(o)}">Change it yourself</a></div>`;
    };
    const past = other.map((o) => `${esc(team(o.from).name)}: ${o.st === "yes" ? "accepted" : o.st === "no" ? "declined" : o.st === "gone" ? "they walked away when you asked for more" : "no longer possible after your other moves"}`);
    return `<div class="card"><h2 style="margin-top:0">Offers to you</h2>
      ${open.length ? open.map(card).join("") : `<p class="small muted">${list.length ? "No offers left." : "Nobody has called."} ${pos < stopDays().length ? "More calls come at the next stop." : "The season plays out from here."}</p>`}
      ${past.length ? `<p class="small muted">${past.join(" · ")}</p>` : ""}
      ${open.length ? `<p class="small muted">Teams open with a package that suits them. Asking for more gets you their best offer if they have one, but one time in four they walk away. Offers last until you play on.</p>` : ""}</div>`;
  }

  function summerCards(g, S, M, ro) {
    const nx = seasonLabel(S.y1);
    const C = campOf(S, M || { log: [] }), t = S.t, left = S.capN - C.T[t].cap, undecided = S.mineExp.filter((p) => !g.resign[p.id] && !S.test.has(p.id)).length;
    const capLine = `<p class="small"><b>${nx} cap:</b> ${money(C.T[t].cap)} committed of ${money(S.capN)} (${C.T[t].ros.length} players${S.rookies ? ` and ${S.rookies} first-round pick${S.rookies === 1 ? "" : "s"} at the entry-level maximum` : ""}) → room <b>${money(left)}</b>${left < 0 ? " ⚠ over" : ""}</p>
      ${(() => { const n = (k) => C.T[t].ros.filter((r) => r.p.grp === k).length, f = n("F"), d = n("D"), gk = n("G"); return `<p class="small"><b>Under contract:</b> ${f} forwards, ${d} defencemen, ${gk} goalie${gk === 1 ? "" : "s"}.${f < 13 || d < 7 || gk < 2 ? " A full team is 13, 7 and 2; call-ups, worth about zero, fill the gaps." : ""}</p>`; })()}
      <p class="small"><b>Next season's roster strength:</b> ${sgn(C.s[t] - Object.values(C.s).reduce((a, v) => a + v, 0) / D.teams.length)} goals per 82 against the average team, ${ordinal(C.rank)} of 32${M ? "" : " before free agency"}.${!S.full && C.rook ? ` Includes your ${S.y1} first-round rookie${S.rookies > 1 ? "s" : ""}: about +${fmt1(C.rook)} in year one.` : ""} Based on projections; players will beat or miss theirs.</p>
      ${S.rooks.length ? `<p class="small"><b>Ready from your system:</b> ${S.rooks.map((r) => `${nameOf(r.p)} (${POS[r.p.pos] || r.p.pos}, ${money(r.hit)}${r.y ? ` × ${r.y}` : ""})`).join(", ")}. They count above.</p>` : ""}`;
    const shed = (g.shed || []).filter((x) => PBY[x.p]), under = new Set(M ? M.log.map((x) => x.p) : []);
    const heavy = C.T[t].ros.filter((r) => r.hit >= 1.5 && !under.has(r.p.id) && g.resign[r.p.id] !== "keep").sort((a, b) => a.p.value - b.p.value).slice(0, 10);
    const shedHtml = g.played28 || ro ? "" : `${shed.length ? `<p class="small"><b>Sent away for cap room:</b> ${shed.map((x) => `${esc(PBY[x.p].name)} to ${esc(team(x.to).name)} <button class="linkbtn" data-unshed="${x.p}">undo</button>`).join(" · ")}</p>` : ""}
      ${shed.length < 3 && heavy.length ? `<details class="tableview" ${left < 0 ? "open" : ""}><summary>Clear cap room</summary><p class="small">Send a contract to the team with the most room and get nothing back, the way other teams get under the cap: up to three. Least valuable first.</p>${heavy.map((r) => `<div class="fa"><div class="faname small">${nameOf(r.p)} <span class="muted">${money(r.hit)} in ${nx} · trade value ${fmt1(r.p.value)}</span></div><button class="linkbtn" data-shed="${r.p.id}">Send away</button></div>`).join("")}</details>` : ""}`;
    let html = `${draftCard(g, S, !!M || ro, ro)}<div class="card"><h2 style="margin-top:0">Offseason: your expiring contracts</h2>
      ${S.done.some((x) => x.a === t) ? `<p class="small"><b>Retiring:</b> ${S.done.filter((x) => x.a === t).map((x) => nameOf(x.p)).join(", ")}.</p>` : ""}
      ${S.mineExp.length ? `<p class="small">Re-signing costs his projected next cap hit. Restricted free agents (RFA) can be kept with a qualifying offer; unrestricted ones (UFA) can walk. ${M ? "Free agency is open, so these are final." : "Anyone you don't re-sign goes to market, where you can still bid on him."}</p>
      ${S.mineExp.slice().sort((a, b) => (b.s[1] || 0) - (a.s[1] || 0)).map((p) => `<div class="fa"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${POS[p.pos] || p.pos}, ${Math.floor(ageNext(p))} · ${esc(p.fa || "")} · value ${fmt1(p.s[1] || 0)}</span><div class="small">${S.test.has(p.id) ? "Wants to hear other offers first: you can bid on him when free agency opens" : `Re-signs for <b>${money(S.stayAsk(p))}</b>`}</div></div>
        <div class="fabid">${S.test.has(p.id) ? `<span class="small">${M ? "Tested the market" : "Going to market"}</span>` : M ? `<span class="small">${g.resign[p.id] === "keep" ? "Re-signed" : "Let go"}</span>` : `<select class="retsel" data-rs="${p.id}" aria-label="Decision on ${esc(p.name)}"><option value="">Undecided</option><option value="keep" ${g.resign[p.id] === "keep" ? "selected" : ""}>Re-sign</option><option value="let" ${g.resign[p.id] === "let" ? "selected" : ""}>Let go</option></select>`}</div></div>`).join("")}<div style="border-top:1px solid var(--line);height:8px"></div>` : `<p class="small muted">No contracts end this summer.</p>`}
      ${capLine}
      ${shedHtml}
      ${M ? "" : `<p style="margin-bottom:0"><button class="btn" id="openfa">Open free agency</button>${undecided ? ` <span class="small muted">${undecided} undecided will count as let go</span>` : ""}</p>`}</div>`;
    if (!M) return html;
    if (ro) return html + `<div class="card"><h2 style="margin-top:0">Free agency</h2>${(() => { const me = M.log.filter((x) => x.t === t); return me.length ? `<p class="small"><b>You signed:</b> ${me.map((x) => `${esc(PBY[x.p].name)} (${money(x.aav)} × ${x.y})`).join(", ")}</p>` : `<p class="small">You didn't sign anyone.</p>`; })()}
      <p class="small">${M.log.length} players signed around the league.</p><p style="margin-bottom:0"><button class="more" id="redo2">Go back to the summer</button> <span class="small muted">This drops your ${nx} season.</span></p></div>`;
    const day = MKT_DAYS[M.day], signedMine = M.log.filter((x) => x.t === t), bidSum = Object.values(M.my).reduce((a, b) => a + b.aav, 0);
    const offers = mktLeft(M).sort((a, b) => worth3(b) - worth3(a)), grpOk = (p) => mktView.grp === "all" || p.grp === mktView.grp, shown = offers.filter((p) => grpOk(p) || M.my[p.id]);
    const list = mktView.all ? shown : shown.filter((p, i) => i < 20 || M.my[p.id] || M.hot[p.id]);
    const row = (p) => {
      const b = M.best[p.id], my = M.my[p.id], y = M.yrs[p.id], need = beatAt(S, M, p, y), n = M.n[p.id] || 0;
      const out = M.hot[p.id] && b && b.t !== t, state = b && b.t === t ? `<b>Your offer leads.</b>` : out ? `<b>Outbid by ${esc(team(b.t).name)}: ${money(b.aav)} × ${b.y}</b>${my ? ` (you offered ${money(my.aav)} × ${my.y}${my.aav >= b.aav ? "; he'd take a little less there" : ""})` : ""}. He'll wait a day for your answer.` : b ? `Top offer <b>${money(b.aav)} × ${b.y}</b>, ${esc(team(b.t).name)}${n > 1 ? ` · ${n} teams in` : ""}` : M.done ? `Unsigned. Would take <b>${money(lateAsk(S, M, p))} × 1</b>` : `No offers. Asks <b>${money(aavToBeat(S, M, p, t, y, M.ask[p.id]))}</b>${my ? ". Your offer is below that; he's waiting" : ""}`;
      return `<div class="fa"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${POS[p.pos] || p.pos}, ${Math.floor(ageNext(p))} · ${esc(S.W.teamOf[p.id] || p.team)} · value ${fmt1(p.s[1] || 0)} · fair ${money(S.ask0(p))} · wants ${y} year${y === 1 ? "" : "s"}</span><div class="small">${state}</div></div>
        ${M.done ? `<div class="fabid"><button class="linkbtn" data-late="${p.id}" ${left < lateAsk(S, M, p) - 1e-9 ? "disabled" : ""}>Sign him</button></div>` : `<div class="fabid">${my && !out ? `<span class="small">Your offer: <b>${money(my.aav)} × ${my.y}</b></span> <button class="linkbtn" data-unbid="${p.id}">withdraw</button>` : `<input class="retsel" type="number" inputmode="decimal" step="0.05" value="${need.toFixed(2)}" data-faaav="${p.id}" aria-label="Cap hit in $M for ${esc(p.name)}"><select class="retsel" data-fay="${p.id}" aria-label="Years for ${esc(p.name)}">${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}" ${k === y ? "selected" : ""}>${k} yr${k === 1 ? "" : "s"}</option>`).join("")}</select><button class="linkbtn" data-bid="${p.id}">${my ? "Raise" : "Offer"}</button>${my ? `<button class="linkbtn" data-unbid="${p.id}">Drop out</button>` : ""}`}</div>`}</div>`;
    };
    const log = (xs) => `<ul class="alist small">${xs.map((x) => { const p = PBY[x.p]; return `<li>${nameOf(p)} to ${x.t === t ? "<b>you</b>" : esc(team(x.t).name)}: ${money(x.aav)} × ${x.y}</li>`; }).join("")}</ul>`;
    const today = M.log.filter((x) => x.d === M.day).sort((a, b) => b.aav - a.aav);
    html += `<div class="card" id="market"><h2 style="margin-top:0">Free agency: ${M.done ? "closed" : day}</h2>
      ${M.day === 0 ? `<p class="small">${M.ids.length} players reached the market: everyone their teams didn't re-sign, plus anyone you let go. Teams are calling around tonight, and the first deals can be signed July 1. Make your offers, then go to the next day: the other teams answer, and a player signs when nobody tops his best offer.</p>` : today.length ? `<p class="small"><b>${today.length} signing${today.length === 1 ? "" : "s"}${M.done ? " since the last day" : " today"}</b>${today.length > 6 ? ", the biggest:" : ":"}</p>${log(today.slice(0, 6))}` : `<p class="small">${M.done ? "The market has closed." : "No signings today."}</p>`}
      ${M.done && list.length ? `<p class="small">Players still out there will come to camp on a one-year deal.</p>` : ""}
      ${signedMine.length ? `<p class="small"><b>You signed:</b> ${signedMine.map((x) => `${esc(PBY[x.p].name)} (${money(x.aav)} × ${x.y})${x.late ? ` <button class="linkbtn" data-unlate="${x.p}">undo</button>` : ""}`).join(", ")}</p>` : ""}
      ${M.done ? "" : `<p><button class="btn" id="mktnext">Go to ${MKT_DAYS[M.day + 1]}</button> <button class="more" id="mktend">Finish the summer</button></p>
      <p class="small">Room left: <b>${money(left - bidSum)}</b>${bidSum ? ` after your standing offers (${money(bidSum)})` : ""}. Offers: ${money(S.minN)} to ${money(0.2 * S.capN)} a season, up to 6 years.</p>`}
      <div class="controls"><div class="seg" role="group" aria-label="Position">${[["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]].map(([v, l]) => `<button data-mgrp="${v}" aria-pressed="${mktView.grp === v}">${l}</button>`).join("")}</div></div>
      ${list.length ? list.map(row).join("") : `<p class="small muted">Nobody left${mktView.grp === "all" ? "" : " at that position"}.</p>`}
      ${shown.length > list.length ? `<p><button class="more" id="mktall">Show all ${shown.length}</button></p>` : ""}
      ${M.log.length ? `<details class="tableview"><summary>All ${M.log.length} signings this summer</summary>${M.log.slice().sort((a, b) => b.d - a.d || b.aav - a.aav).reduce((acc, x) => { const z = acc[acc.length - 1]; if (z && z[0].d === x.d) z.push(x); else acc.push([x]); return acc; }, []).map((xs) => `<div class="small" style="margin-top:8px"><b>${MKT_DAYS[xs[0].d]}</b></div>${log(xs)}`).join("")}</details>` : ""}
      <p class="small muted">More bidders push a price up; a player nobody calls lowers his ask about 10% at each step. He weighs money first, then term up to what he wants (about 2.5% a year), and up to 3% each for a winning team and for staying put. The amount in the box is what it takes to lead tonight. Value = projected point shares above a call-up in ${nx}.</p></div>`;
    const sev = C.notes.length ? `<details class="tableview"><summary>Cap moves by other teams (${C.notes.length})</summary><ul class="alist small">${C.notes.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : "";
    html += `<div class="card"><h2 style="margin-top:0">${nx}</h2>${M.done ? capLine : `<p class="small">Finish the summer first: free agents are still signing.</p>`}${M.done ? sev : ""}
      ${M.done ? `<p style="margin-bottom:0"><button class="btn" id="year2" ${left < 0 ? "disabled" : ""}>Start the ${nx} season</button>${left < 0 ? ` <span class="small">You're over the cap: clear some room above, or <button class="linkbtn" id="redo">redo the summer</button></span>` : ` <button class="more" id="redo">Redo the summer</button>`}</p>` : `<p style="margin-bottom:0"><button class="more" id="redo">Redo the summer</button></p>`}</div>`;
    if (M.done && g.played28 && !g.root) {                              // a 2027-28 season simulated before it could be played
      const key = JSON.stringify([g.played28, M.seed, M.log.length, g.resign, g.shed || []]), store = FZ && FZ.id === g.fz ? FZ.runs : {};
      if (!store.next || store.next.key !== key) { store.next = { key, R: seasonSim(ratingsFrom(C.s), 2000, g.played28, { games: fullSchedule(), fresh: true }) }; fzRuns(); }
      html += seasonView(store.next.R, t, "Your 2027–28 season", 2028, S.W).html;
    }
    return html;
  }
  // the cap hit (rounded up to $50k) that would lead for a player tonight at a given term
  function beatAt(S, M, p, y) {
    const b = M.best[p.id], score = b && b.t !== S.t ? b.s * (MKT.bump + 0.001) : M.ask[p.id];
    return Math.min(Math.floor(0.2 * S.capN * 20) / 20, Math.max(S.minN, Math.ceil(aavToBeat(S, M, p, S.t, y, score) * 20 - 1e-6) / 20));
  }
  // what a player still unsigned in September takes for one season
  const lateAsk = (S, M, p) => Math.max(S.minN, Math.ceil(M.ask[p.id] * 20 - 1e-6) / 20);
  function wireSummer(g, sv, ctx, show) {
    const on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; }, S = () => summerOf(g, gmNow(g).run);
    const toMarket = () => { const el = document.getElementById("market"); if (el) { el.scrollIntoView(); window.scrollBy(0, -100); } };
    app.querySelectorAll("[data-rs]").forEach((el) => el.onchange = () => sv((x) => { if (el.value) x.resign[el.dataset.rs] = el.value; else delete x.resign[el.dataset.rs]; x.played28 = null; }));
    app.querySelectorAll("[data-shed]").forEach((b) => b.onclick = () => {
      const id = +b.dataset.shed, to = ctx(() => { const s = S(), T = mktTeams(s, g.mkt || { log: [] }), r = T[s.t].ros.find((x) => x.p.id === id); return r && Object.keys(T).filter((a) => a !== s.t && s.capN - T[a].cap >= r.hit).sort((a, c) => T[a].cap - T[c].cap)[0]; });
      if (!to) { alertBox("No team has the room to take that contract."); return; }
      sv((x) => { x.shed = (x.shed || []).concat({ p: id, to }); x.played28 = null; });
    });
    app.querySelectorAll("[data-unshed]").forEach((b) => b.onclick = () => sv((x) => { x.shed = x.shed.filter((z) => z.p !== +b.dataset.unshed); x.played28 = null; }));
    app.querySelectorAll("[data-dr]").forEach((el) => el.onchange = () => sv((x) => { x.dr = { ...(x.dr || {}), [el.dataset.dr]: +el.value }; }));
    on("openfa", () => { sv((x) => { x.played28 = null; x.mkt = mktOpen(x, S()); }); toMarket(); });
    on("mktnext", () => { sv((x) => mktDay(x, S(), x.mkt)); toMarket(); });
    on("mktend", () => { sv((x) => { const s = S(); while (!x.mkt.done) mktDay(x, s, x.mkt); }); toMarket(); });
    app.querySelectorAll("[data-late]").forEach((b) => b.onclick = () => { sv((x) => { const s = S(), p = PBY[+b.dataset.late]; x.mkt.log.push({ p: p.id, t: s.t, aav: lateAsk(s, x.mkt, p), y: 1, d: x.mkt.day, late: 1 }); x.played28 = null; }); toMarket(); });
    app.querySelectorAll("[data-unlate]").forEach((b) => b.onclick = () => { sv((x) => { x.mkt.log = x.mkt.log.filter((z) => z.p !== +b.dataset.unlate); x.played28 = null; }); toMarket(); });
    on("redo", () => sv((x) => { x.mkt = null; x.played28 = null; x.shed = []; }));
    on("mktall", () => { mktView.all = true; renderGM(); });
    app.querySelectorAll("[data-mgrp]").forEach((b) => b.onclick = () => { mktView.grp = b.dataset.mgrp; mktView.all = false; renderGM(); });
    app.querySelectorAll("[data-unbid]").forEach((b) => b.onclick = () => sv((x) => { delete x.mkt.my[b.dataset.unbid]; delete x.mkt.hot[b.dataset.unbid]; }));
    app.querySelectorAll("[data-fay]").forEach((el) => el.onchange = () => ctx(() => { app.querySelector(`[data-faaav="${el.dataset.fay}"]`).value = beatAt(S(), g.mkt, PBY[+el.dataset.fay], +el.value).toFixed(2); }));
    app.querySelectorAll("[data-bid]").forEach((b) => b.onclick = () => {
      const id = +b.dataset.bid, aav = Math.round(+app.querySelector(`[data-faaav="${id}"]`).value * 1000) / 1000, y = +app.querySelector(`[data-fay="${id}"]`).value;
      const why = ctx(() => {
        const s = S(), M = g.mkt, left = s.capN - mktTeams(s, M)[s.t].cap - Object.entries(M.my).reduce((a, [k, o]) => a + (+k === id ? 0 : o.aav), 0);
        if (!(aav >= s.minN - 1e-9) || aav > 0.2 * s.capN + 1e-9) return `An offer has to be between ${money(s.minN)} and ${money(0.2 * s.capN)}.`;
        if (left < s.minN) return "You're out of cap room. Withdraw an offer, or clear room under your expiring contracts.";
        if (aav > left + 1e-9) return `You have ${money(left)} of room left${Object.keys(M.my).length ? " after your other offers" : ""}.`;
        return "";
      });
      if (why) { alertBox(why); return; }
      sv((x) => { x.mkt.my[id] = { aav, y }; delete x.mkt.hot[id]; });
    });
  }

  function renderInsights() {
    setTab("insights");
    const m = PL.meta, link = (id) => { const p = PBY[id]; return p ? `<a href="#/player/${id}">${esc(p.name)}</a> <span class="muted small">${esc(p.team || "")}</span>` : ""; };
    const pt = m.perfect_team;
    const unitRow = (ids) => ids.map((id) => { const p = PBY[id]; return `<tr><td class="l">${link(id)}</td><td class="num">${money(p.aav)}</td><td class="num">${p.rp > 0 ? "+" : ""}${fmt1(p.rp)}</td></tr>`; }).join("");
    const perfect = pt ? `<h2>The best team that fits under the cap</h2>
      <p class="small">The 12 forwards, 6 defencemen and 2 goalies with the most expected goal impact this season (goals per 82 games, the "roster strength" used for playoff odds) whose cap hits add up to no more than ${money(pt.cap)}, keeping 3 more roster spots at the league minimum. Only players with a confirmed cap hit are eligible (${pt.pool} players). Cap used: <b>${money(pt.cap_used)}</b>. Expected impact: <b>+${fmt1(pt.rp_sum)}</b> goals per 82 from these 20 players (backup goalie counted 40%).</p>
      <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th>Cap hit</th><th title="Expected goal impact this season, goals per 82">Impact</th></tr></thead>
      <tbody><tr><td class="l" colspan="3"><b>Forwards</b></td></tr>${unitRow(pt.F)}<tr><td class="l" colspan="3"><b>Defence</b></td></tr>${unitRow(pt.D)}<tr><td class="l" colspan="3"><b>Goalies</b> (starter, then backup)</td></tr>${unitRow(pt.G)}</tbody></table></div>` : "";
    const gapTable = (rows, grp) => `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th title="Rank in points per 82 games over this season and last">Points rank</th><th title="Rank in expected goal impact this season">Impact rank</th></tr></thead><tbody>
      ${rows.map(([id, a, v]) => `<tr><td class="l">${link(id)}</td><td class="num">${ordinal(a)}</td><td class="num">${ordinal(v)}</td></tr>`).join("")}</tbody></table></div>`;
    const bs = m.box_score || {};
    const gaps = ["F", "D"].filter((g) => bs[g]).map((g) => `<h3>${g === "F" ? "Forwards" : "Defencemen"} (${bs[g].n} regulars)</h3>
      <div class="grid2"><div><h4>Overrated by the box score</h4>${gapTable(bs[g].over, g)}</div><div><h4>Underrated by the box score</h4>${gapTable(bs[g].under, g)}</div></div>`).join("");
    const bo = PL.players.filter((p) => p.bo && p.bo[2] > 0 && p.status === "roster").sort((a, b) => b.bo[2] - a.bo[2]).slice(0, 15);
    const buy = bo.length ? `<h2>Buyout candidates (summer 2027)</h2>
      <p class="small">Contracts where buying the player out after this season is worth more than keeping him: the buyout's cap charges cost less in value than what he's expected to give on that contract. A buyout costs two-thirds of the remaining salary (one-third under age 26), spread over twice the remaining years. Assumes the salary is flat at the cap hit; signing bonuses and actual salary by year can change the real figures.</p>
      <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th>Cap hit</th><th>Buyout charge</th><th>Saves now</th><th title="Trade value gained by buying him out instead of keeping him">Gain</th></tr></thead><tbody>
      ${bo.map((p) => `<tr><td class="l">${link(p.id)}</td><td class="num">${money(p.aav)}</td><td class="num">${money(p.bo[0])} × ${p.bo[1]}</td><td class="num">${money(p.bo[3])}/yr</td><td class="num">+${fmt1(p.bo[2])}</td></tr>`).join("")}</tbody></table></div>` : "";
    app.innerHTML = `<h1>Insights</h1>
      <p class="lede">Where the numbers disagree with the box score and the market, the best team money can buy under the cap, and contracts worth buying out.</p>
      ${perfect}
      <h2>Overrated and underrated by the box score</h2>
      <p class="small">Points per 82 games over this season and last against expected goal impact this season (the site's player projections plus 5-on-5 shot quality, the same numbers used for playoff odds). Overrated: scores like a top player, but his team doesn't do better with him than his points suggest (often power-play points or poor defence). Underrated: few points, but his team outscores opponents with him. Lists show players near the top of one ranking.</p>
      ${gaps}
      ${buy}`;
  }

  function renderFA() {
    setTab("fa");
    const s = faState;
    const grpOk = (p) => (s.grp === "all" ? true : p.grp === s.grp);
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-${key}="${v}" aria-pressed="${s[key] === v}">${l}</button>`).join("")}</div>`;
    let body;
    if (s.kind === "now") {
      const list = PL.players.filter((p) => p.status === "fa" && grpOk(p)).sort((a, b) => b.value - a.value);
      body = `<p class="small muted" style="margin:0 0 6px">${list.length} unsigned players who played in the NHL last season and aren't playing anywhere else this season. Value = what he'd add if signed today. Fair cap hit ≈ what his projected value would cost.</p>
      <div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th>Value</th><th>Age</th><th class="l">Last NHL team</th><th>GP 25–26</th><th>PS 25–26</th><th title="Projected point shares above replacement in 2027–28">Next yr</th><th>Fair cap hit</th></tr></thead><tbody>
      ${list.map((p) => `<tr class="click" data-player="${p.id}"><td class="l sticky1"><div class="teamcell"><b>${esc(p.name)}</b><span>${POS[p.pos] || p.pos}</span></div></td><td class="num"><b>${fmt1(p.value)}</b></td><td class="num">${fmt1(p.age)}</td><td class="l">${esc(p.last_team || "–")}</td><td class="num">${p.gp_last}</td><td class="num">${fmt1(p.ps_last)}</td><td class="num">${fmt1(nextYr(p))}</td><td class="num">${money(p.fair)}</td></tr>`).join("") || `<tr><td class="l muted" colspan="8">No unsigned players found right now.</td></tr>`}
      </tbody></table></div>`;
    } else {
      const list = PL.players.filter((p) => p.exp === 2027 && !p.ext && p.status !== "fa" && grpOk(p) && (s.type === "all" || p.fa === s.type));
      const set = s.grp === "G" ? "g" : "sk";
      if (!COLS[set].some((c) => c.k === faSort.k) && !["name", "next_aav", "fa"].includes(faSort.k)) { faSort.k = "value"; faSort.dir = -1; }
      body = `<p class="small muted" style="margin:0 0 6px">${list.length} players whose contracts end next summer with no extension yet. Next = the cap hit his projected value would earn on the 2027–28 cap ($${(PL.meta.contracts ? PL.meta.contracts.cap["2027"] : 113.5).toFixed(1)}M). RFAs (restricted) usually sign for less and their team can match offers; UFAs can sign anywhere.</p>
      ${playerTable(list, faSort, { rank: true, team: true, set, n: 300, extra: [{ k: "next_aav", l: "Next", f: (v) => money(v), t: "Projected next cap hit" }, { k: "fa", l: "Type", f: (v) => v || "–", t: "UFA = unrestricted, RFA = restricted" }] })}`;
    }
    app.innerHTML = `
      <h1>Free agents</h1>
      <p class="lede">Who teams could sign right now, and who can become a free agent next summer, ranked by trade value. CBA limits on any new deal: up to ${(PL.meta.max_term || {})["re-sign"] || 7} years to re-sign with his own team, ${(PL.meta.max_term || {})["free agent"] || 6} years with a new one; cap hit between the league minimum (${money(0.85)} this season) and ${Math.round((PL.meta.max_share || 0.2) * 100)}% of the cap (${money((PL.meta.max_share || 0.2) * 104)}). Projected pay stays within those limits.</p>
      <div class="controls">
        ${seg("kind", [["now", "Unsigned now"], ["2027", "Free agents 2027"]])}
        ${seg("grp", [["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]])}
        ${s.kind === "2027" ? seg("type", [["all", "UFA + RFA"], ["UFA", "UFA"], ["RFA", "RFA"]]) : ""}
      </div>
      ${body}`;
    app.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => { s.kind = b.dataset.kind; renderFA(); });
    app.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.grp = b.dataset.grp; renderFA(); });
    app.querySelectorAll("[data-type]").forEach((b) => b.onclick = () => { s.type = b.dataset.type; renderFA(); });
    wireTable(faSort, renderFA);
    window.scrollTo(0, 0);
  }

  function renderMethod() {
    setTab("method");
    const st = D.settings;
    app.innerHTML = `<div class="method">
      <h1>How it works</h1>
      <h2>The unit: trade value</h2>
      <p>Everything is measured in <b>point shares</b>, Hockey-Reference's estimate of how many standings points a player adds. Trade value counts only point shares <b>above replacement</b>: what a player adds beyond a call-up from the minors playing the same games. Replacement level is what players called up for 5–20 games actually earn: about ${PL.meta.replacement.F} point shares per 82 games for forwards, ${PL.meta.replacement.D} for defencemen and ${PL.meta.replacement.G} for goalies. A player's or pick's trade value is the point shares above replacement it is expected to add from today on, with each later season counted 10% less than the one before (this season counts in full). Players and picks use the same rule, so they can be compared and added up.</p>
      <h2>1. Point shares</h2>
      <p>The site computes point shares for every NHL player-season since 2000–01 from the NHL's own stats, following Hockey-Reference's published method. Checked against Hockey-Reference's career totals for 1,475 retired players, the two match closely (correlation 0.9997 or better for forwards, defencemen and goalies). Goalies are handled differently, because point shares give them only 2 of 7 shares of the credit for goals prevented and pay them mostly for games played. A goalie's value is <b>goals saved above a call-up goalie</b> (shots faced × how much better his save % is than a call-up's), converted to standings points at the league's goals per point.</p>
      <h2>2. Player values</h2>
      <p>Each NHL player's future seasons are projected from his last three seasons (this one included, weighted by games so far; recent seasons count more) and his age, fit on every NHL player-season from 2002–03 to 2024–25. It predicts what really happened next, including injuries, decline and players leaving the NHL. On seasons it wasn't fit on, projected 10-year totals correlated about 0.79 with what skaters actually produced (about 0.56 for goalies).</p>
      <p><b>Goalies</b> are projected in two parts. <b>Quality:</b> save % above league average over his last four seasons (recent ones weigh more), pulled toward average by the amount that best predicted the next season's save % for every goalie since 2000. Then it's adjusted for age, since goalies slip a little each year after about 30. <b>Workload:</b> shots he'll face each future season, from his recent shots, quality and age (zero once he's out of the NHL). Goalie save % is the hardest number in hockey to predict, so goalie values are less certain than skaters'. Young starters rank high because they have many seasons ahead.</p>
      <p><b>Prospects</b> (fewer than 82 NHL games) are valued by what past prospects like them went on to do: drafted skaters from 2005–2019, matched on draft slot, age, league and points per game in that league each season after their draft. League strength is learned from the data (a point per game in the NCAA is worth more than one in the OHL, for example). On drafts the model wasn't fit on, it predicted NHL results better than draft slot alone (correlation about 0.65 vs 0.44 for forwards, 0.52 vs 0.39 for defencemen). Goalie prospects, and skaters without a usable season, are valued from draft slot. Young players with some NHL games get a mix, weighted by games played.</p>
      <h2>3. Pick values</h2>
      <p>Each overall pick has a career value: the same log-quadratic curve as "When Losing Pays", re-fit counting only point shares above replacement on drafts 2000–2016. Careers still under way count what the player has produced so far, scaled up by the share of a career past draftees from his pick range produced in that many seasons. (Fit on 2000–2009 alone, the curve undershot what later picks from the 2005–2016 drafts actually produced in their first ten seasons by about a third; first overall picks matched it: 73 point shares above replacement in ten seasons against 64 expected, well within the spread of a 12-player sample.) Its trade value spreads that career over the seasons after the draft the way past careers unfolded, then applies the 10%-per-season discount. It also counts the entry-level deal the pick will sign: a drafted player's first pro seasons come at the entry-level maximum, which is worth as much as any other cheap contract (see Contracts in trade value). A 2027 #1 pick is worth about ${fmt1(D.curve[0].trade[0])} in trade value; a 2027 #32 pick about ${fmt1(D.curve[31].trade[0])}.</p>
      <p>Pick numbers aren't known until the season ends, so the rest of the season is simulated ${D.sims.toLocaleString()} times (${st.remaining_games} games remain). Each team's strength is its share of goals this season, pulled toward what its current roster is expected to do${st.roster_prior ? ` as if it had also played ${Math.round(st.k_roster)} games at that level` : ` (league average, ${st.k_regress} games)`}. The roster's level is its expected goal differential per 82 games from each player's projection made before this season plus his 5-on-5 shot quality, weighted the way the team backtest found (see Defense and shot quality). How many games it's worth comes from the same test: the roster estimate's error compared with the luck in an 82-game goal differential (the standard 35 games of .500 for goal share alone). So a trade changes a team's strength, and a hot or cold start counts, but not for everything. Teams with no roster estimate fall back to league average over ${st.k_regress} games. Home teams get a small edge and about ${Math.round(st.p_ot * 100)}% of games go to overtime. Each simulated season sets the playoff field, plays the playoffs and draws the 2027 lottery under the current rules: two drawings, the worst team's 18.5% odds, a 10-spot limit on moving up, and no team moving up by lottery more than twice in five years. Rounds 2–7 follow reverse standings. For 2028 and 2029, each season's ranking is a noisy copy of the year before (correlation ${st.rho}), then its own lottery.</p>
      <h2>4. Trade grades and team types</h2>
      <p>A trade is graded for each team by comparing the value it gets with the value it gives. Teams value time differently, so each side uses a team type:</p>
      <ul>${Object.values(MODES).map((m) => `<li><b>${m.label}:</b> ${m.desc}.</li>`).join("")}</ul>
      <p>The site picks a type from playoff odds (win now above 60%, rebuilding below 25%, balanced otherwise), and you can change it in the trade builder. <b>Quality over quantity:</b> on each side the best piece counts in full, the 2nd 80%, the 3rd 65%, the 4th 55% and the rest about half, so several small pieces can't add up to a star. A grade is the difference divided by the bigger side plus 10 (the extra 10 keeps small trades from swinging to extreme grades): within ±5% is Fair (B), then Slight win/loss (B+/C) at 5%, Win/Loss (A/D) at 15%, and Big win/loss (A+/F) at 30%.</p>
      <h2>5. Contracts and the cap</h2>
      <p>Every cap hit comes from one of five places, best first, and each player's page says which: (1) <b>checked by hand</b> (✓) against the team's announcement or a major outlet; (2) <b>team cap pages</b> at <a href="https://thestanleycap.com" target="_blank" rel="noopener">The Stanley Cap</a>, which also show salary another team keeps and buyouts (17 teams read so far, the rest to follow); (3) the <b>team's own announcement</b>, found through the signings table in Wikipedia's team-season article, which also gives the term and whether the deal starts next season; (4) the player's <b>Wikipedia article</b> (linked to his NHL id through Wikidata), from the sentence describing his latest contract; (5) when only the term is known, an <b>estimate</b> (marked *) from his value. Entry-level deals with no figure stated use the entry-level maximum for the year signed (also marked *). A weekly check re-reads all sources, compares them, and adds more hand-checked contracts. Still not modeled: bonuses, injured reserve and buried contracts, so team cap space is an estimate.</p>
      <p><b>Cap flexibility.</b> Team pages and the Teams table show cap space this season and room under next season's cap. Space is not added to team value: a player's value already counts everything he's expected to produce, and space only turns into value when it's used (signing a free agent below his fair price, or taking a bad contract in exchange for picks). The trade builder checks that each side can fit the incoming cap hits.</p>
      <p><b>Contracts in trade value.</b> A player's trade value is his on-ice value plus what his contract and term do to it. For each season of his deal (and any extension already signed), the gap between his fair cap hit and his actual cap hit is turned into value at the market price of a point share above replacement: about $${PL.meta.contracts && PL.meta.contracts.price ? PL.meta.contracts.price.toFixed(2) : "2.75"}M at this season's cap, growing with the cap. So a star on an entry-level deal is worth more than his play alone, and an overpaid veteran less. Seasons after a player can leave as an unrestricted free agent (when his deal ends at 27 or older, or when he reaches 27 if he's restricted) count only as much as the chance he re-signs. That chance is measured, not assumed: of ${PL.meta.contracts && PL.meta.contracts.keep_fit ? PL.meta.contracts.keep_fit.n : "about 230"} veteran contracts signed since 2023, how many were with the team the player was already on, fit against how good he is. Depth players re-sign about 40% of the time, players worth 20 about 70%, stars about 85–90% (capped at 90%). Draft picks use the production-weighted average for players at that age (${PL.meta.contracts && PL.meta.contracts.pick_keep ? Math.round(PL.meta.contracts.pick_keep * 100) : 71}%), from about nine seasons after the draft. <b>Entry-level deals</b> for draft picks and unsigned prospects: past draftees (2005–10 drafts) show when an entry-level deal starts (the first pro season after the draft, since deals of teenagers who stay in junior slide), how long it runs (three seasons if he signs at 21 or younger, two at 22–23, one at 24) and what it saves: in those seasons his play is worth about ${(() => { const e = PL.meta.contracts && PL.meta.contracts.elc; return e ? Math.round(Math.min(...e.ratio) * 100) + "–" + Math.round(Math.max(...e.ratio) * 100) : "46–52"; })()}% more to his team than his play alone, because he's paid the entry-level maximum instead of the young-player market rate ($${PL.meta.contracts && PL.meta.contracts.elc ? PL.meta.contracts.elc.terms.elc_max.toFixed(3) : "1.075"}M in 2027–28: the league minimum plus $175k). A player sent down stops counting against the cap, so an entry-level deal never costs value. Picks get this added season by season (about ${(() => { const e = PL.meta.contracts && PL.meta.contracts.elc; return e ? Math.round(Math.min(...e.share_of_career) * 100) + "–" + Math.round(Math.max(...e.share_of_career) * 100) : "4–8"; })()}% of a career, but early, so it matters more after discounting), unsigned prospects over the seasons their deal will likely cover; signed players use their actual deal. A bad enough contract makes a player's value negative: trading him away then grades as a win, and the trade finder shows what his team would have to add to move him, among teams with the cap room. An unknown cap hit adds nothing either way, and an unknown contract length is assumed to have two seasons left. The On-ice column shows value before contracts.</p>
      <p><b>Defense and shot quality (in values).</b> Point shares see offense well and defense poorly, so the site also rates every skater's 5-on-5 impact on shot quality. An expected-goals model gives every unblocked shot since 2014–15 a goal probability from distance, angle, shot type, rebounds, rush chances and strength (tested on a season it wasn't fit on: AUC ${PL.meta.shot_quality && PL.meta.shot_quality.xg_check ? PL.meta.shot_quality.xg_check.auc : 0.74}). Then a regression splits each stretch of 5-on-5 play's expected goals between the ten skaters on the ice, so no one is credited for linemates or blamed for opponents. Its strength was chosen by how well ratings carry over for players who changed teams, because for them a team that stayed the same can't make a rating look repeatable.</p>
      <p>How much these ratings count comes from a test of the site's own projections. For every season from 2016–17 on, the projection model was refit using only earlier seasons, and each team's goal differential one, two, three and four seasons ahead was predicted from its players' projections, with and without their shot-quality ratings. ${(() => { const v = sqVerdict(); if (!v) return ""; const h = (k) => v.test[k] ? `${Math.round(v.test[k].cv_r2.projection * 100)}% → ${Math.round(v.test[k].cv_r2["projection+off+def"] * 100)}%` : "–"; return `Share of the differences between teams explained, projections alone → with shot quality: next season ${h("1")}, two seasons ahead ${h("2")}, three ${h("3")}, four ${h("4")} (each season predicted by a fit on the others; next season's gain holds in ${Math.round(v.both * 100)}% of resamples). With the ratings in, the projection keeps ${Math.round(v.keep * 100)}% of its weight, each expected goal a player adds is worth ${v.wo.toFixed(2)} point shares and each he prevents ${v.wd.toFixed(2)}. So every season of a skater's value is ${Math.round(v.keep * 100)}% of his point-share projection, plus his ratings times his 5-on-5 minutes at those weights, plus a fixed amount per minute played, set so the total across the league doesn't change: value moves between players without changing the scale against picks and prospects. Future seasons use the chance a player his age is still playing. Goalies and prospect-model value aren't changed. The biggest movers are defense-first players (up) and young forwards whose on-ice shot results trail their scoring (down). ${(() => { const t1 = v.test["1"], t4 = v.test["4"], ac = PL.meta.shot_quality.blend.aging_curve; if (!t1 || !t1.aged_ratings || !ac) return ""; return `Young players were checked two ways. Their projections don't earn more weight than anyone else's once shot quality is in (${t1.keep_by_age ? Math.round(t1.keep_by_age.young[0] * 100) + "% for players under 24 vs " + Math.round(t1.keep_by_age.older[0] * 100) + "% for the rest, next season" : "about the same"}). And moving each player's ratings along an age curve (at 21 they improve by about ${ac["21"][0].toFixed(3)} expected goals per 60 a season on offense and ${ac["21"][1].toFixed(3)} on defense, at 29 they fall by about ${Math.abs(ac["29"][0]).toFixed(3)} and ${Math.abs(ac["29"][1]).toFixed(3)}) didn't predict better: next season it helped in only ${Math.round(t1.aged_ratings.share_better * 100)}% of resamples${t4 && t4.aged_ratings ? `, and four seasons ahead it did worse (${Math.round(t4.aged_ratings.share_better * 100)}%)` : ""}. So ratings aren't aged forward.`; })()}`; })()} The test re-runs weekly.</p>
      <p><b>Free agents.</b> "Unsigned now" lists players who played in the NHL last season, have no NHL contract and aren't playing elsewhere this season; anyone whose Wikipedia article says he retired or signed overseas is left out. Their value is what they'd add if signed today. "Free agents 2027" lists contracts that end next summer without an extension.</p>
      <p><b>Fair cap hit</b> comes from what the market paid: ${PL.meta.contracts ? PL.meta.contracts.n : 426} deals signed since 2023 (entry-level deals left out), each set against what the player was projected to be worth over the next three seasons <b>on the day he signed</b>. Using today's projection instead would make faded veterans on old deals look like proof that a player worth nothing costs $2 million. The price starts at the league minimum and grows with value; goalies cost less than skaters for the same value${PL.meta.contracts && PL.meta.contracts.fit_test ? `. On deals left out of the fit it misses by $${PL.meta.contracts.fit_test.mae.toFixed(2)}M on average and explains ${Math.round(PL.meta.contracts.fit_test.spread * 100)}% of the differences in pay` : ""}. Real prices vary a lot for similar players, so treat it as the middle of a range. <b>Surplus</b> is fair minus actual over the rest of the contract (later seasons count 10% less each), and the contract grade is that surplus as a share of what's left on the deal. Players whose deals end next summer get a <b>projected next contract</b> on the 2027–28 cap of $113.5M. Cap limits: $104M in 2026–27 and $113.5M in 2027–28, as set by the league and players' association, and $127.5M projected for 2028–29.</p>
      <h2>6. Faceoffs, hits, special-teams time and shootouts</h2>
      <p>These stats come straight from the NHL's feed and are shown with ranks, but <b>none of them are added to trade value</b>. What a faceoff win or a takeaway leads to already shows up, at least in part, in goals and in the on-ice shot results behind the Off xG and Def xG ratings, so adding them would count the same thing twice.</p>
      <p><b>Estimated goals from faceoffs</b> puts draws on the goal scale. Schuckers, Pasquali and Curro (<a href="https://www.statsportsconsulting.com/wp-content/uploads/FaceoffAnalysis12-12.pdf" target="_blank" rel="noopener">2012</a>) followed the 20 seconds after 211,372 NHL faceoffs and found that it takes about 102 more wins than losses to gain one goal at even strength, and about 41 when either team is on the power play (76.5 over all draws). So a player's estimate is his wins minus losses at even strength divided by 101.6, plus his wins minus losses on special teams divided by 40.9. It's small: the best centres gain a few goals a season, and a team that won 60% of its draws instead of 50% would gain about 12. It treats every win the same, so it misses where on the ice the draw was and whether it was won cleanly.</p>
      <p><b>Hits, blocks, takeaways and giveaways</b> are judged by each rink's scorers, and some rinks count more generously than others, so compare teammates more confidently than players on different teams. Giveaways pile up for players who have the puck a lot. <b>Shootouts</b> decide standings points but come down to a handful of attempts, so one season's record says little about skill; career numbers are shown too.</p>
      <h2>7. GM mode</h2>
      <p><b>Your game is frozen.</b> From your first move, a game runs on a copy of the site's data saved in your browser, along with every result, so it doesn't change when the site updates.</p>
      <p><b>The other teams' trades.</b> The games go in date order, with a stop in late January and another on deadline day, and the other 31 teams trade with each other along the way. <b>How many and when</b> comes from the 11 weeks before the last five trade deadlines (2022–2026, from Wikipedia's transaction lists): about 46 trades a season that involve a player with 25 or more NHL games, 40% of them on deadline day and about three quarters in the final week. <b>What kind:</b> 77% of those sent a regular one way for picks, prospects or spare parts, and 23% swapped regulars, so the simulated league does the same. Over 120 test seasons it averaged 46 trades, a quarter of them swaps, with ages, positions and the share of deals with retained salary close to the real ones.</p>
      <p><b>Who buys and sells</b> depends on each team's playoff odds on that date in your season: above 60% buys, below 25% sells, in between can do either. Sellers mostly move players whose contracts end this summer. Buyers look for someone better than the player whose job he'd take. Every trade has to grade as fair or better for both teams with the site's own values and team types, be close to even in standard value, and follow the cap, the 50% and three-contract retention limits, and the rule against retaining on the same contract again within 75 days (no one is traded twice). A team doesn't trade a player it drafted who has played 700 or more NHL games, and gives up at most two first-round picks a season, both in one deal only for a top-of-the-lineup player. A cornerstone under 25 is never sold for picks or a veteran, only now and then swapped for another young player. The trades change both teams' strength for the games that are left, the playoffs, next season's rosters and cap, and who picks in the draft.</p>
      <p><b>Offers to you</b> come from the same trade engine, with your team on one side. Out of the race, you mostly get calls about your veterans; in it, sellers offer you theirs; in between, some of each, plus swaps. A team opens with the package it likes best that still grades close to fair for you. Asking for more gets its best offer, if it has one, but one time in four it walks away.</p>
      <p><b>Free agency</b> is an auction. Each team has its own private idea of what a player is worth: around the going rate for his projected value, more if he'd take a top job on its roster, less if it only needs a spare, and never past its cap room. Teams outbid each other until one is left, so the price lands where the second-highest bidder stops. With one bidder, a player takes his ask; with none, the ask falls about 10% at each step. The going rate is set so prices land where 168 real summer deals since 2023 did (skaters 27 and older, value taken on the day they signed): depth players and regulars at about the site's fair cap hit, stars about 15% under it. Your own unrestricted free agents re-sign at that same market price, restricted ones at the fair price. Players still unsigned in September will take a one-year deal. About 6 in 10 of the players who sign do it on July 1. Contract lengths follow 184 such deals, by cap hit and age. Players whose contract length the site hasn't found yet are taken to be signed through 2027–28.</p>
      <p><b>Every season after this one</b> starts from your summer. Everyone is a year older, contracts move on a year, and summer signings, re-signings and cap moves count. The schedule is an 84-game one in the league's format (four games against each division rival, three against the rest of the conference, two against the other). A team's strength is its best 13 forwards, 7 defencemen and 2 goalies. The other teams trade as in the first season, with stops for your own moves and offers around Thanksgiving, in late January and on deadline day. You can play as many seasons as you like, and go back to the last summer if you change your mind. Once the first season is over, free agents can only be signed in the summer.</p>
      <p><b>How players develop.</b> A projection is an average, so each summer every player's outlook moves by a random amount that averages zero. The size comes from 10,069 real player-seasons since 2010: a regular's projection typically moves 0.7 to 1 point share a season from one year to the next, as often up as down, and less for depth players. From 33 on, a player whose contract is up may retire: often if he's near a call-up's level, rarely if he's still a star.</p>
      <p><b>The draft.</b> The real players in future drafts aren't known, so draftees have made-up names. Each is worth what players picked in that slot went on to give, and how he turns out follows the spread of real results: in the 2005–15 drafts, ten-season totals varied by about half the average for top-three picks, twice the average in the second round and four times late. Most of that is settled by age 23. At each of your picks in the first three rounds you choose between the best available, a boom-or-bust prospect (same average, wider spread) and a safer one (slightly lower average, narrower spread). Prospects join the team on an entry-level deal once they project as NHL regulars. In test games of 12 to 18 seasons the league kept its balance: total talent slipped about 8% over the first four years and then held, with a few fewer stars than today, while the average age (28) and the spread in the standings stayed level.</p>
      <p><b>Money in later seasons.</b> The cap and the league minimum grow 5% a year after 2029–30. When the league as a whole leaves cap room unused, asking prices rise the next summer, and teams with a lot of room bid up to 20% more, though never past one and a half times a player's fair price. In test games teams together spent 89% to 95% of the cap. Some of your own unrestricted free agents want to hear other offers before they re-sign; the better the player, the rarer that is.</p>
      <h2>8. Who owns each pick</h2>
      <p>Traded picks are moved to their current owner using public trade records as of ${new Date(D.ownership_as_of + "T12:00:00Z").toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}. Conditional picks are settled inside each simulated season. Conditions modeled:</p>
      <ul>${D.conditions.map((c) => `<li class="small">${esc(c)}</li>`).join("")}</ul>
      <h2>Limits</h2>
      <ul>
        <li>Trade value counts a player's whole expected future, not just the years his team controls him, and doesn't subtract salary; use the contract grade and fair cap hit for cost. Contract data comes from Wikipedia and can lag or miss recent signings.</li>
        <li>Point shares reward offence and ice time. They rate high-scoring defencemen very well and can miss defensive value that doesn't show up in goals against or plus-minus. Skaters' defensive credit still includes some of their goalie's work (Hockey-Reference's method).</li>
        <li>Prospect values use points per game, not shots, size or scouting reports, and treat each league's scoring the same way for every player in it.</li>
        <li>Team strength uses rosters as they are now (injured players included) and this season's goals. Pick ownership is compiled by hand; rounds 2–7 may miss very recent trades.</li>
      </ul>
      <p class="small muted">Standings as of ${new Date(D.standings_as_of).toLocaleString()}. Pick model run ${D.generated_utc}; player model run ${PL.meta.generated_utc}.</p>
    </div>`;
  }

  /* ---------------- Router ---------------- */
  /* Any table without its own sorting sorts when a header is tapped, and
     abbreviated headers show their full meaning on hover plus a key below. */
  const ABBR = {
    GP: "Games played", G: "Goals", A: "Assists", P: "Points", "+/-": "Plus-minus: goals for minus goals against while he's on the ice (not counting power-play goals for)",
    PIM: "Penalty minutes", SOG: "Shots on goal", PPP: "Power-play points", TOI: "Average time on ice per game (minutes:seconds)",
    PS: "Point shares: standings points a player created (Hockey-Reference's method)", W: "Wins", L: "Losses in regulation", OTL: "Overtime and shootout losses",
    "SV%": "Save percentage", GAA: "Goals-against average (per 60 minutes)", SO: "Shutouts", "Car GP": "Career games played", "Car P": "Career points",
    "Car PS": "Career point shares (since 2000–01)", "Car W": "Career wins", Yrs: "Seasons left on his contract, this one included",
    "Next yr": "Projected point shares above replacement in 2027–28", Fair: "Fair cap hit: what his projected value would cost on today's market",
    Surplus: "Fair cap hit minus actual cap hit over the rest of the deal, $M (later seasons count less)", "Cap hit": "Cap hit (average annual value of his contract)",
    Value: "Trade value: expected point shares above a call-up from today on, counting his contract and term", "On-ice": "On-ice value: what he's expected to produce, before his contract",
    Contract: "What his contract and term add to or take from his trade value", Next: "Projected cap hit on his next contract", Type: "UFA = unrestricted free agent (can sign anywhere); RFA = restricted (his team can match offers)",
    Pts: "Standings points", GF: "Goals for", GA: "Goals against", "Proj pts": "Projected standings points at season's end", "Playoff %": "Chance of making the playoffs",
    "Quality": "Projected save % above league average, in goals per 1,000 shots", "Proj shots": "Projected shots faced in 2027–28", Expires: "Summer his contract ends, and whether he'd be a UFA or RFA",
    "Picks 27–29": "Value of the team's 2027–2029 draft picks", "Cap space": "This season's cap minus the 23 most-used players' cap hits (estimate)",
    "Space 27–28": "Next season's cap minus deals already signed for it", Roster: "Value of players on the NHL roster", Prospects: "Value of prospects and unsigned draft picks",
    Other: "Value of players in the minors or on injured reserve", Total: "Roster + prospects + other + picks", "Last NHL team": "Team he last played for in the NHL",
    "GP 25–26": "Games played last season", Diff: "Goal differential: goals for minus goals against", "PP%": "Power-play percentage: power-play goals per power-play opportunity",
    "PK%": "Penalty-kill percentage: share of opponents' power plays killed off", "Proj. pts": "Projected standings points at season's end", Playoffs: "Chance of making the playoffs",
    "#1 pick": "Chance of winning the first overall pick (lottery included)", "Top 3": "Chance of a top-3 pick (lottery included)", "Avg. pick": "Average 2027 draft slot across the simulations",
    "Off xG": "Offensive impact at 5-on-5: expected goals for per 60 minutes above average, adjusted for linemates and opponents (last 3 seasons). Counted in value.",
    "Def xG": "Defensive impact at 5-on-5: expected goals against prevented per 60 minutes, adjusted for linemates and opponents (last 3 seasons). Counted in value.",
    "PP TOI": "Power-play ice time per game (minutes:seconds)", "PK TOI": "Penalty-kill (shorthanded) ice time per game (minutes:seconds)",
    Hits: "Hits this season", Blocks: "Opponents' shots he blocked", TK: "Takeaways: took the puck from an opponent", GV: "Giveaways: lost the puck to an opponent by his own play (players who carry the puck most have the most)",
    FOW: "Faceoffs won", FO: "Faceoffs taken", "FO%": "Share of faceoffs won",
    "FO goals": "Estimated goals gained or lost on faceoffs this season: wins minus losses, at 101.6 extra wins per goal at even strength and 40.9 on power plays and penalty kills (Schuckers, Pasquali and Curro's study of 211,372 NHL faceoffs). Not added to value.",
    "SO G": "Shootout goals (they don't count in a player's season goals)", "SO Att": "Shootout attempts", "SO%": "Share of shootout attempts scored. Mostly luck over one season.",
    "Car SO G": "Career shootout goals", "Car SO%": "Share of career shootout attempts scored (ranked from 10 attempts)",
    "SO W": "Shootout wins", "SO L": "Shootout losses", "SO saves": "Shootout attempts stopped", "SO shots": "Shootout attempts faced", "SO SV%": "Share of shootout attempts stopped. Mostly luck over one season.",
    "Car SO W": "Career shootout wins", "Car SO L": "Career shootout losses", "Car SO SV%": "Share of career shootout attempts stopped (ranked from 30 shots)",
    "Pts%": "Share of available standings points won", "GF/GP": "Goals for per game", "GA/GP": "Goals against per game", "SF/GP": "Shots on goal for per game", "SA/GP": "Shots on goal against per game",
    "PP/GP": "Power plays per game", "SH/GP": "Times shorthanded per game", "Hits/GP": "Hits per game", "Blocks/GP": "Opponents' shots blocked per game", "TK/GP": "Takeaways per game", "GV/GP": "Giveaways per game",
    "SQ adj": "How much 5-on-5 shot quality changed his on-ice value compared with point shares alone", "PS 25–26": "Point shares last season", "Fair cap hit": "What his projected value would cost on today's market",
  };
  const cellKey = (td) => {
    const t = (td.textContent || "").trim().replace(/[−–]/g, "-").replace(/[$,%*+]/g, "").replace(/M$/, "");
    if (t === "" || t === "-") return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : (td.textContent || "").trim().toLowerCase();
  };
  function enhanceTables() {
    app.querySelectorAll("table:not([data-enh]):not([data-noenh])").forEach((tbl) => {
      tbl.dataset.enh = "1";
      const ths = Array.from(tbl.querySelectorAll("thead th"));
      const used = [];
      ths.forEach((th) => {
        const key = th.textContent.replace(/[↓↑]/g, "").trim();
        if (ABBR[key]) { if (!th.title) th.title = ABBR[key]; th.classList.add("abbr"); used.push(key); }
      });
      const own = tbl.querySelector("th[data-sk], th[data-sort]");
      const body = tbl.tBodies[0];
      if (!own && body && body.rows.length > 1) {
        ths.forEach((th, ci) => {
          th.classList.add("sortable");
          th.onclick = () => {
            const dir = th.dataset.dir === "-1" ? 1 : -1;
            ths.forEach((h) => { delete h.dataset.dir; h.textContent = h.textContent.replace(/ [↓↑]$/, ""); });
            th.dataset.dir = String(dir);
            th.textContent += dir < 0 ? " ↓" : " ↑";
            const rows = Array.from(body.rows).filter((r) => r.cells.length === ths.length);
            rows.sort((a, b) => {
              const x = cellKey(a.cells[ci]), y = cellKey(b.cells[ci]);
              if (x == null && y == null) return 0;
              if (x == null) return 1;
              if (y == null) return -1;
              return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * (dir < 0 ? -1 : 1);
            });
            rows.forEach((r) => body.appendChild(r));
          };
        });
      }
      if (used.length) {
        const wrap = tbl.closest(".tablewrap") || tbl;
        if (!(wrap.nextElementSibling && wrap.nextElementSibling.classList.contains("colkey"))) {
          const d = document.createElement("details");
          d.className = "tableview colkey small";
          d.innerHTML = `<summary>What the columns mean</summary><dl>${[...new Set(used)].map((k) => `<dt>${esc(k)}</dt><dd>${esc(ABBR[k])}</dd>`).join("")}</dl>`;
          wrap.after(d);
        }
      }
    });
  }
  let enhT = null;
  new MutationObserver(() => { cancelAnimationFrame(enhT); enhT = requestAnimationFrame(enhanceTables); }).observe(app, { childList: true, subtree: true });

  function route() {
    hideTip();
    const h = location.hash || "#/";
    let m;
    if ((m = h.match(/^#\/team\/([A-Z]{3})/))) renderTeam(m[1]);
    else if ((m = h.match(/^#\/player\/(\d+)/))) renderPlayer(+m[1]);
    else if (h.startsWith("#/players")) renderPlayers();
    else if (h.startsWith("#/fa")) renderFA();
    else if (h.startsWith("#/insights")) renderInsights();
    else if (h.startsWith("#/sign")) renderSign();
    else if (h.startsWith("#/gmtrade")) renderTrade();
    else if (h.startsWith("#/gm")) renderGM();
    else if (h.startsWith("#/trades")) renderRealTrades();
    else if (h.startsWith("#/finder")) { if (!h.includes("?")) FS = { q: FS.q, target: null, owner: null, by: "all" }; renderFinder(); }
    else if (h.startsWith("#/trade")) renderTrade();
    else if (h.startsWith("#/standings")) renderStandings();
    else if (h.startsWith("#/chart")) renderChart();
    else if (h.startsWith("#/method")) renderMethod();
    else renderBoard();
  }

  Promise.all([
    fetch("data/picks.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/players.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/trades.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => []),
    fetch("data/lines.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null),
    fetch("data/teams.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null),
  ]).then(([d, pl, tr, ln, ts]) => {
    D = d; PL = pl; TR = tr; LN = ln; TST = ts && ts.teams ? ts.teams : null;
    buildPickFactors();
    PBY = Object.fromEntries(pl.players.map((p) => [p.id, p]));
    const when = new Date(d.standings_as_of);
    document.getElementById("updated").textContent = "Updated " + when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    window.addEventListener("hashchange", route);
    document.addEventListener("scroll", hideTip, { passive: true });
    let lastW = window.innerWidth, rt = null;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40) { lastW = window.innerWidth; route(); } }, 200); });
    return Promise.race([fzOpen(), new Promise((res) => setTimeout(res, 3000))]).then(route);
  }).catch(() => { app.innerHTML = "<p>Couldn't load the data. Try refreshing.</p>"; });
})();
