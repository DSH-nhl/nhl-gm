/* NHL GM tools — front end. Reads data/picks.json (pipeline/picks.py) and
   data/players.json (pipeline/players.py). All values are trade value in
   point shares: what a player or pick is expected to add from now on, with
   each later season counted 10% less. */
(function () {
  "use strict";
  const RV_NOW = 22;                                            // the rule version new games start on (running games move to it each summer)
  const BUILD = "202612260310";                                 // set by tools/stamp.py; version.json holds the newest one
  const app = document.getElementById("app");
  const tip = document.getElementById("tip");
  let D = null, PL = null, PBY = null, TR = [], LN = null, TST = null, DR = null, TLK = null;
  let boardSort = { key: "total", dir: -1 };
  let standSort = { key: "proj_pts", dir: -1 };
  let plState = { grp: "all", team: "all", status: "all", view: "main", q: "", sty: "", n: 100, sort: "value", dir: -1 };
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
  // LW, C/RW, LD, LD/RD...: his listed position and the others he plays (players.py says how they're found)
  const posOf = (p) => (p.pos === "D" ? (p.hand ? ((p.alt || "").includes("D") ? "LD/RD" : p.hand === "L" ? "LD" : "RD") : "D") : [p.pos, ...(p.grp === "F" || p.pos === "C" ? (p.alt || "") : "")].map((x) => POS[x] || x).join("/"));
  const plays = (p, k) => (k === "all" ? true : k === "F" || k === "D" || k === "G" ? (p.grp || (p.pos === "D" || p.pos === "G" ? p.pos : "F")) === k : k === "LD" || k === "RD" ? p.pos === "D" && (!p.hand || p.hand === k[0] || (p.alt || "").includes("D")) : p.pos !== "D" && p.pos !== "G" && (p.pos === k[0] || (p.alt || "").includes(k[0])));
  // goalies' projected point shares count GOALIE_CREDIT (players.py) next to a skater's, measured on team results;
  // fair cap hits stay on what the market pays for the unscaled projection. Older data and saved games: 1.
  const GC = () => (PL && PL.meta && PL.meta.goalie_credit) || 1, crOf = (p) => (p.grp === "G" ? (p.gc != null ? p.gc : GC()) : 1);
  /* What kind of player he is, from his NHL numbers this season against the league's other forwards or
     defencemen (15+ games): scoring and goal share per 60 minutes, hits and blocks per 60, power-play and
     penalty-kill minutes, the defensive part of his on-ice rating, faceoffs. A label and the numbers behind it. */
  let STY = null;
  /* A skater's type. From his real NHL season when he has 10+ games in it (kept for later seasons of a GM game in
     p.sty, since those seasons' bundles don't carry real games); otherwise projected (projSty). Goalies have none. */
  function styleOf(p) {
    if (!p || p.grp === "G" || p.grp == null) return null;
    if (p.sty) return p.sty.y && p.sty.y !== YR() ? { ...p.sty, why: `${p.sty.why} (his real ${seasonLabel(p.sty.y)} NHL season)` } : p.sty;
    if (p.sty !== 0 && (YR() === 2026 || p.sty === undefined)) { const r = realSty(p); if (r) return r; }      // later seasons begun before Dec 24, 2026 keep the old reading
    return projSty(p);
  }
  /* Projected type, for a man without 10 NHL games this season (a prospect, a call-up, a man hurt most of the year,
     or a youngster your game has made a regular; David, Dec 24): how much he scores (NHL players: his goals and
     assists per 82 now; prospects: at his best, from his outlook), ranked against NHL regulars at his position; his
     goal share in his latest league (else his projection's); and his size. Hits and blocks aren't known for him. */
  let PSTY = null;
  function projSty(p) {
    if (!p || !p.s || p.grp == null || p.grp === "G") return null;
    if (!PSTY || PSTY.PL !== PL) { const by = { F: [], D: [] }; PL.players.forEach((q) => { if (q.status === "roster" && !q.farm && by[q.grp] && q.s) { const r = rateOf(q); by[q.grp].push(r.g + r.a); } }); by.F.sort((a, b) => a - b); by.D.sort((a, b) => a - b); PSTY = { PL, ...by }; }
    const pro = p.status === "prospect" || (p.cgp || 0) < 40, r = rateOf(p), pts = pro ? Math.max(r.g + r.a, grow(p, Math.max(0, ...p.s.slice(1, 11)))) : r.g + r.a, l = PSTY[p.grp]; if (!l || !l.length || !(pts > 0)) return null;
    let lo = 0; while (lo < l.length && l[lo] < pts) lo += 1; const pr = lo / l.length, top = `top ${Math.max(1, Math.round((1 - pr) * 100))}%`;
    const hs = (p.hs || []).slice(-1)[0], ms = (p.ms || []).slice(-1)[0], ln = hs && hs[2] >= 20 ? [hs[2], hs[3], hs[4], "the NHL, in your game"] : ms && ms[2] >= 10 && ms[3] != null ? [ms[2], ms[3], ms[4], String(ms[1] || "").split(",")[0]] : p.ml && p.ml[2] >= 10 && p.grp !== "G" ? [p.ml[2], p.ml[3], p.ml[4], p.ml[0]] : p.cgp >= 40 && p.cg != null ? [p.cgp, p.cg, p.ca, "the NHL"] : null;
    const gs = ln && ln[1] + ln[2] >= 8 ? ln[1] / (ln[1] + ln[2]) : r.g / Math.max(0.1, r.g + r.a), ht = p.ht || 0, src = ln && ln[1] + ln[2] >= 8 ? `; ${Math.round(gs * 100)}% of his points were goals (${ln[1]}-${ln[2]} in ${ln[0]} games in ${esc(ln[3])})` : "";
    const how = pro ? `about ${Math.round(pts)} points per 82 at his best, from his outlook (${top} of NHL ${p.grp === "D" ? "defencemen" : "forwards"})` : `about ${Math.round(r.g)} goals and ${Math.round(r.a)} assists per 82 now (${top} of NHL ${p.grp === "D" ? "defencemen" : "forwards"})`;
    let t;
    if (p.grp === "F") t = gs >= 0.5 && pr >= 0.55 ? "Sniper" : gs <= 0.38 && pr >= 0.55 ? "Playmaker" : ht >= 75 && pr >= 0.4 ? "Power forward" : pr >= 0.6 ? "Scoring forward" : (p.pkt || 0) >= 1.2 ? "Defensive forward" : ht >= 74 ? "Energy forward" : "Depth forward";
    else t = pr >= 0.7 ? "Offensive defenceman" : pr >= 0.4 ? "Two-way defenceman" : ht >= 74 ? "Stay-at-home defenceman" : "Depth defenceman";
    return { t, why: `projected: ${how}${src}${ht ? `, ${htText(p)}` : ""}`, tags: [], proj: 1 };
  }
  function realSty(p) {
    if (!p || p.grp === "G" || !(p.gp >= 10) || !p.toi) return null;
    if (!STY || STY.PL !== PL) { const by = { F: [], D: [] }; PL.players.forEach((q) => { if (q.gp >= 15 && q.toi && by[q.grp]) by[q.grp].push(q); }); const rk = (l, f) => { const v = l.map(f).sort((a, b) => a - b); return (x) => { let lo = 0, hi = v.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v[m] < x) lo = m + 1; else hi = m; } return v.length ? lo / v.length : 0.5; }; }; STY = { PL, F: {}, D: {} }; ["F", "D"].forEach((g) => { const l = by[g]; STY[g] = { p60: rk(l, (q) => (q.g + q.a) / q.gp / q.toi * 60), g60: rk(l, (q) => q.g / q.gp / q.toi * 60), a60: rk(l, (q) => q.a / q.gp / q.toi * 60), h60: rk(l, (q) => (q.hit || 0) / q.gp / q.toi * 60), b60: rk(l, (q) => (q.blk || 0) / q.gp / q.toi * 60), xd: rk(l, (q) => q.xdef || 0) }; }); }
    const R = STY[p.grp]; if (!R) return null;
    const per = p.gp * p.toi / 60, x = { p60: R.p60((p.g + p.a) / per), g60: R.g60(p.g / per), a60: R.a60(p.a / per), h60: R.h60((p.hit || 0) / per), b60: R.b60((p.blk || 0) / per), xd: R.xd(p.xdef || 0) }, gs = p.g + p.a ? p.g / (p.g + p.a) : 0, pk = p.pkt || 0, pp = p.ppt || 0;
    const top = (v) => `top ${Math.max(1, Math.round((1 - v) * 100))}%`;
    let t, why;
    if (p.grp === "F") {
      if (x.xd >= 0.7 && x.p60 >= 0.5 && pk >= 1.2) { t = "Two-way forward"; why = `scores well (${top(x.p60)} of forwards in points per 60) and kills penalties, with a strong defensive rating (${top(x.xd)})`; }
      else if (gs >= 0.5 && x.g60 >= 0.7) { t = "Sniper"; why = `${Math.round(gs * 100)}% of his points are goals, ${top(x.g60)} of forwards in goals per 60`; }
      else if (gs <= 0.38 && x.a60 >= 0.7) { t = "Playmaker"; why = `${Math.round((1 - gs) * 100)}% of his points are assists, ${top(x.a60)} of forwards in assists per 60`; }
      else if (x.h60 >= 0.75 && x.g60 >= 0.55) { t = "Power forward"; why = `scores (${top(x.g60)} in goals per 60) and hits (${top(x.h60)} in hits per 60)`; }
      else if (x.h60 >= 0.7 && x.p60 < 0.4) { t = "Energy forward"; why = `hits a lot (${top(x.h60)} of forwards per 60) without many points`; }
      else if (pk >= 1.5 && x.xd >= 0.6) { t = "Defensive forward"; why = `${pk.toFixed(1)} penalty-kill minutes a game and a good defensive rating (${top(x.xd)})`; }
      else if (x.p60 >= 0.7) { t = "Scoring forward"; why = `${top(x.p60)} of forwards in points per 60`; }
      else { t = "Depth forward"; why = `${top(x.p60)} of forwards in points per 60`; }
    } else {
      if (x.p60 >= 0.75 || pp >= 2) { t = "Offensive defenceman"; why = `${top(x.p60)} of defencemen in points per 60${pp >= 1 ? `, ${pp.toFixed(1)} power-play minutes a game` : ""}`; }
      else if (pk >= 2 && (x.b60 >= 0.6 || x.xd >= 0.7)) { t = "Shutdown defenceman"; why = `${pk.toFixed(1)} penalty-kill minutes a game, ${top(x.b60)} in blocks per 60`; }
      else if (x.h60 >= 0.75) { t = "Physical defenceman"; why = `${top(x.h60)} of defencemen in hits per 60`; }
      else if (x.p60 >= 0.5 && x.xd >= 0.5) { t = "Two-way defenceman"; why = `above the middle in both points per 60 (${top(x.p60)}) and the defensive rating (${top(x.xd)})`; }
      else if (x.xd >= 0.5) { t = "Stay-at-home defenceman"; why = `few points but a solid defensive rating (${top(x.xd)})`; }
      else { t = "Depth defenceman"; why = `${top(x.p60)} of defencemen in points per 60`; }
    }
    const tags = []; if (p.fot >= 300) { const f = p.fow / p.fot; if (f >= 0.55) tags.push(`wins faceoffs (${Math.round(f * 100)}%)`); else if (f <= 0.45) tags.push(`loses more faceoffs than he wins (${Math.round(f * 100)}%)`); }
    return { t, why, tags };
  }  /* Short type codes for lists (the style EA's NHL games use): PLY playmaker, SNP sniper, PWF power forward, TWF two-way
     forward, GRN energy/grinder, DFF defensive forward, SCR scoring forward, OFD offensive D, DFD shutdown D, PHD
     physical D, TWD two-way D, SAH stay-at-home D, DEP depth. From the same rates as styleOf (10+ games). */
  const STYC = { "Two-way forward": "TWF", Sniper: "SNP", Playmaker: "PLY", "Power forward": "PWF", "Energy forward": "GRN", "Defensive forward": "DFF", "Scoring forward": "SCR", "Depth forward": "DEP", "Offensive defenceman": "OFD", "Shutdown defenceman": "DFD", "Physical defenceman": "PHD", "Two-way defenceman": "TWD", "Stay-at-home defenceman": "SAH", "Depth defenceman": "DEP" };
  /* Traits (David, Dec 24: "poor faceoffs, elite in faceoffs, poor defender"): what stands out in a player's real NHL
     season against the league's regulars at his position (15+ games). Skaters, 10+ games: faceoffs (300+ taken: 57%+
     elite, 54%+ good, 45% or less poor); the defensive part of his on-ice rating (top or bottom 10%); hits, blocks,
     goals, assists and shots per 60 (top 10%); power-play minutes (2.8+ a game) and penalty-kill minutes (2.0+);
     penalty minutes per 60 (top 10%: takes penalties); ice time (top 10%). Goalies, 10+ games: save % among goalies
     with 15+ (top or bottom 15%), and 60%+ of his team's games. Later seasons of a GM game keep his last real
     season's traits (p.trt). Each: { t: label, g: 1 good / -1 bad / 0, why }. */
  let TRC = null;
  function realTraits(p) {
    if (!p || p.grp == null || !(p.gp >= 10)) return [];
    if (!TRC || TRC.PL !== PL) {
      const rk = (l) => { const v = l.slice().sort((a, b) => a - b); return (x) => { let lo = 0, hi = v.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v[m] < x) lo = m + 1; else hi = m; } return v.length ? lo / v.length : 0.5; }; }, by = { F: [], D: [], G: [] };
      PL.players.forEach((q) => { if (q.gp >= 15 && by[q.grp] && (q.grp === "G" || q.toi)) by[q.grp].push(q); });
      const per = (q, k) => (q[k] || 0) / Math.max(1, q.gp * q.toi / 60), f = (g, fn) => rk(by[g].map(fn));
      TRC = { PL, per };
      ["F", "D"].forEach((g) => { TRC[g] = { xd: f(g, (q) => q.xdef || 0), h: f(g, (q) => per(q, "hit")), b: f(g, (q) => per(q, "blk")), gl: f(g, (q) => per(q, "g")), as: f(g, (q) => per(q, "a")), sh: f(g, (q) => per(q, "sog")), pim: f(g, (q) => per(q, "pim")), toi: f(g, (q) => q.toi) }; });
      TRC.G = { sv: f("G", (q) => q.sv || 0) };
      const st = PL.players.filter((q) => q.st), ppr = st.filter((q) => q.st[0] >= 60), pkr = st.filter((q) => q.st[2] >= 60), pp6 = PL.players.filter((q) => q.grp !== "G" && q.ppt && q.gp && q.ppt * q.gp >= 40);
      TRC.st = { pp: rk(ppr.map((q) => q.st[1])), pk: rk(pkr.map((q) => q.st[3])), pts: rk(pp6.map((q) => (q.ppp || 0) / (q.ppt * q.gp / 60))) };
    }
    const out = [], top = (v) => `top ${Math.max(1, Math.round((1 - v) * 100))}%`, bot = (v) => `bottom ${Math.max(1, Math.round(v * 100))}%`, grp = p.grp === "D" ? "defencemen" : p.grp === "G" ? "goalies" : "forwards";
    if (p.grp === "G") {
      const r = TRC.G.sv(p.sv || 0); if (p.gp >= 15 && r >= 0.85) out.push({ t: "Elite save %", g: 1, why: `${sv3x(p.sv)}, ${top(r)} of goalies` }); else if (p.gp >= 15 && r <= 0.15) out.push({ t: "Struggling save %", g: -1, why: `${sv3x(p.sv)}, ${bot(r)} of goalies` });
      const tg = team(p.team); if (tg && tg.gp && p.gp / tg.gp >= 0.6) out.push({ t: "Workhorse", g: 1, why: `${p.gp} of his team's ${tg.gp} games` });
      return out;
    }
    if (!p.toi) return out;
    const R = TRC[p.grp], per = (k) => TRC.per(p, k);
    if (p.fot >= 300) { const f = p.fow / p.fot; if (f >= 0.57) out.push({ t: "Elite on faceoffs", g: 1, why: `${pct(f, 1)} of ${p.fot}` }); else if (f >= 0.54) out.push({ t: "Good on faceoffs", g: 1, why: `${pct(f, 1)} of ${p.fot}` }); else if (f <= 0.45) out.push({ t: "Poor on faceoffs", g: -1, why: `${pct(f, 1)} of ${p.fot}` }); }
    const xd = R.xd(p.xdef || 0); if (xd >= 0.9) out.push({ t: "Elite defender", g: 1, why: `defensive rating ${top(xd)} of ${grp}` }); else if (xd <= 0.1) out.push({ t: "Poor defender", g: -1, why: `defensive rating ${bot(xd)} of ${grp}` });
    const add = (v, t, why, g) => { if (v >= 0.9) out.push({ t, g, why: `${why}, ${top(v)} of ${grp}` }); };
    add(R.gl(per("g")), "Finisher", "goals per 60", 1); add(R.as(per("a")), "Passer", "assists per 60", 1); add(R.sh(per("sog")), "Shoots a lot", "shots per 60", 1);
    add(R.h(per("hit")), "Big hitter", "hits per 60", 0); add(R.b(per("blk")), "Shot blocker", "blocks per 60", 0); add(R.toi(p.toi), "Big minutes", "ice time", 1);
    // special teams: what happens with him on the ice (last three seasons, against his team without him; p.st) and his own power-play scoring; time alone if neither stands out
    const S3 = TRC.st, st = p.st, three = (m) => `${m} minutes over the last three seasons`, ppMin = (p.ppt || 0) * p.gp;
    let ppq = null, pkq = null;
    if (st && st[0] >= 60) { const r = S3.pp(st[1]); if (r >= 0.85) ppq = { t: "Power-play driver", g: 1, why: `${sgn(st[1])} expected goals per 60 on the power play over his team without him, ${top(r)} (${three(st[0])})` }; else if (r <= 0.15 && st[0] >= 100) ppq = { t: "Power play slows with him", g: -1, why: `${sgn(st[1])} expected goals per 60 on the power play against his team without him, ${bot(r)} (${three(st[0])})` }; }
    if (ppMin >= 40) { const r = S3.pts((p.ppp || 0) / (ppMin / 60)); if (r >= 0.9) out.push({ t: "Power-play scorer", g: 1, why: `${p.ppp || 0} power-play points in ${Math.round(ppMin)} minutes, ${top(r)} per 60` }); }
    if (st && st[2] >= 60) { const r = S3.pk(st[3]); if (r >= 0.85) pkq = { t: "Strong penalty killer", g: 1, why: `${(st[3] >= 0 ? "" : "−") + Math.abs(st[3]).toFixed(2)} fewer expected goals against per 60 short-handed than his team without him, allowing for how much he's used, ${top(r)} (${three(st[2])})` }; else if (r <= 0.15 && st[2] >= 100) pkq = { t: "Weak penalty killer", g: -1, why: `${Math.abs(st[3]).toFixed(2)} more expected goals against per 60 short-handed than his team without him, allowing for how much he's used, ${bot(r)} (${three(st[2])})` }; }
    if (ppq) out.push(ppq); else if ((p.ppt || 0) >= 2.8) out.push({ t: p.grp === "D" ? "Power-play quarterback" : "Power-play regular", g: 0, why: `${mmss(p.ppt)} a game on the power play` });
    if (pkq) out.push(pkq); else if ((p.pkt || 0) >= 2.0) out.push({ t: "Penalty killer", g: 0, why: `${mmss(p.pkt)} a game short-handed` });
    const pm = R.pim(per("pim")); if (pm >= 0.9) out.push({ t: "Takes penalties", g: -1, why: `penalty minutes per 60, ${top(pm)} of ${grp}` });
    return out;
  }
  const traitsOf = (p) => (!p ? [] : p.trt !== undefined ? p.trt || [] : YR() === 2026 ? realTraits(p) : []);
  const traitText = (l) => l.map((x) => `<span class="trait ${x.g > 0 ? "good" : x.g < 0 ? "bad" : ""}" title="${esc(x.why)}">${esc(x.t)}</span>`).join(" · ");
  // a menu of types for searching (David, Dec 24), forwards then defencemen; "F" / "D" = any type of that group
  const STY_F = ["Sniper", "Playmaker", "Power forward", "Two-way forward", "Scoring forward", "Defensive forward", "Energy forward", "Depth forward"], STY_D = ["Offensive defenceman", "Two-way defenceman", "Shutdown defenceman", "Stay-at-home defenceman", "Physical defenceman", "Depth defenceman"];
  const styOpts = (v, lab) => `<option value="" ${!v ? "selected" : ""}>${lab || "Any type"}</option><optgroup label="Forwards">${STY_F.map((t) => `<option value="${t}" ${v === t ? "selected" : ""}>${STYC[t]} · ${t}</option>`).join("")}</optgroup><optgroup label="Defencemen">${STY_D.map((t) => `<option value="${t}" ${v === t ? "selected" : ""}>${STYC[t] === "DEP" ? "DEP" : STYC[t]} · ${t}</option>`).join("")}</optgroup>`;
  const styMatch = (p, t, real) => { if (!t) return true; const st = styleOf(p); return !!st && st.t === t && !(real && st.proj); };
  const tagOf = (p) => { const st = styleOf(p); return st && STYC[st.t] ? ` <abbr class="ptag${st.proj ? " proj" : ""}" title="${esc(st.proj ? `${st.t} (projected)` : st.t)}">${STYC[st.t]}</abbr>` : ""; };
  // where a player would slot in your dressed lineup today, by his rating now (goals per 82 over a call-up)
  function fitNow(c, p) {
    try {
      if (!c || !c.W || !c.A || !p || p.grp == null || c.phase !== "season") return "";
      const N = linesNow(c.A, c.W, c.pos), on = (p.grp === "G" ? N.L.G : p.grp === "D" ? N.L.D.flat() : N.L.F.flat()).filter(Boolean).map((id) => PBY[id]).filter((q) => q && q.id !== p.id);
      const me = rpLive(p), k = on.filter((q) => rpLive(q) > me).length + 1;
      const where = p.grp === "G" ? (k === 1 ? "your starter" : k === 2 ? "your backup" : "your third goalie") : p.grp === "D" ? (k <= 6 ? `your ${ordinal(Math.ceil(k / 2))} pair` : "your 7th D, out of the lineup") : k <= 12 ? `your ${ordinal(Math.ceil(k / 3))} line` : "your 13th forward, out of the lineup";
      return `${sgn(me)} goals per 82 now, ${where}`;
    } catch (e) { return ""; }
  }
  // after a trade: where each man you got goes
  function whereNew(ids) {
    const l = ids.map((id) => PBY[id]).filter(Boolean).map((p) => `${p.name} ${p.status === "roster" && !p.farm ? "joins your NHL roster (put him in your lines under My team)" : p.farm || (p.status === "other" && p.aav != null) ? "goes to your AHL team (My team → Players, In the minors)" : `joins your prospects (My team → Prospects, picks)`}`);
    return l.length ? l.join(". ") + "." : "";
  }

  const htText = (p) => (p.ht ? `${Math.floor(p.ht / 12)}′${p.ht % 12}″` : ""), CTRY = { CAN: "Canada", USA: "United States", SWE: "Sweden", FIN: "Finland", RUS: "Russia", CZE: "Czechia", SVK: "Slovakia", CHE: "Switzerland", DEU: "Germany", AUT: "Austria", LVA: "Latvia", DNK: "Denmark", NOR: "Norway", BLR: "Belarus", FRA: "France", SVN: "Slovenia", GBR: "Great Britain", KAZ: "Kazakhstan", UKR: "Ukraine", AUS: "Australia", NLD: "Netherlands", ITA: "Italy", POL: "Poland", JPN: "Japan", KOR: "South Korea", CHN: "China", HUN: "Hungary", EST: "Estonia", LTU: "Lithuania" };
  function profileCard(p) {
    const st = styleOf(p), bits = [htText(p) && `<b>${htText(p)}</b>`, p.wt && `<b>${p.wt} lb</b>`, p.hand && handText(p), p.bc && `born in ${esc(CTRY[p.bc] || p.bc)}`].filter(Boolean);
    if (!bits.length && !st && !traitsOf(p).length) return "";
    const size = p.ht ? (p.ht >= 76 ? " A big frame for the NHL." : p.ht <= 70 ? " Smaller than most NHL players." : "") : "";
    return `<div class="card small"><b>Profile:</b> ${bits.join(" · ") || "size not known"}.${size}${st ? `<br><b>${st.proj ? "Projected type: " : ""}${st.t}</b>: ${st.why}${st.tags.length ? `; ${st.tags.join(", ")}` : ""}.${st.proj ? ` <span class="muted">Projected because he doesn't have 10 NHL games this season; hits and blocks aren't known for him.</span>` : ""}` : ""}${traitsOf(p).length ? `<br><b>Traits:</b> ${traitsOf(p).map((x) => `<span class="trait ${x.g > 0 ? "good" : x.g < 0 ? "bad" : ""}">${esc(x.t)}</span> <span class="muted">(${esc(x.why)})</span>`).join(" · ")}${p.trt !== undefined && YR() > 2026 ? ` <span class="muted">(from his last real NHL season)</span>` : ""}.` : ""}</div>`;
  }
  const handText = (p) => (!p.hand ? "" : p.pos === "G" ? `catches ${p.hand === "L" ? "left" : "right"}` : `shoots ${p.hand === "L" ? "left" : "right"}`);
  const POS_KEYS = [["all", "All"], ["F", "F"], ["L", "LW"], ["C", "C"], ["R", "RW"], ["D", "D"], ["LD", "LD"], ["RD", "RD"], ["G", "G"]];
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
  let MYDIR = null;                               // [team, direction]: your own choice, while your game looks for trades
  const autoMode = (abbr) => { const t = team(abbr); if (MYDIR && MYDIR[0] === abbr) return MYDIR[1]; return !t ? "bal" : t.playoff_prob >= 0.6 ? "win" : t.playoff_prob <= 0.25 ? "reb" : "bal"; };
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
  let SITE_D = null;                  // the site's own data (GM games run on frozen copies)
  function buildPickFactors() {
    const tm = D.timing, scale = tm.season_games / 82;
    PF = {};
    for (const mode of Object.keys(MODES)) {
      PF[mode] = {};
      for (const y of [0, 1, 2, 3].map((i) => tm.first_draft + i)) {     // four drafts ahead: just before a draft, GM mode holds that one and the next three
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
    D.picks.filter((r) => r.owner === abbr && (D.gm == null || r.prob >= 0.995)).forEach((r) => { (g[pickKey(r)] = g[pickKey(r)] || []).push(r); });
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
    return { kind: "p", id: String(p.id), label: p.name, sub: `${posOf(p)} · ${fmt1(p.age)}${p.status === "prospect" ? " · prospect" : p.status === "other" ? (p.hurt ? " · minors" : " · minors/injured") : ""}${p.hurt ? ` · hurt, ${p.hurt}` : ""}${p.aav != null ? ` · ${money(p.aav)}${p.aav_est ? "*" : ""}${p.exp ? ` through ${p.exp}` : ""}${p.ext ? `, then ${money(p.ext[0])} through ${p.ext[2]}` : ""}` : ""}`, val: (mode) => pVal(p, mode) };
  }
  function teamAssets(abbr) {
    const pl = PL.players.filter((p) => p.team === abbr).sort((a, b) => b.value - a.value).map(playerAsset);
    return pl.concat(teamPickAssets(abbr));
  }
  /* Quality over quantity: on each side the best piece counts in full, the
     2nd 80%, the 3rd 65%, the 4th 45%, the 5th 25%, the 6th 10% and the rest
     nothing: every pick and player takes one of 50 contracts and a roster spot,
     so a pile of small pieces can't add up to a regular. */
  const QW = [1, 0.8, 0.65, 0.45, 0.25, 0.1];
  const packageValue = (vals) => {
    // bad contracts (negative value) count in full: taking one on is a real cost
    const pos = vals.filter((v) => v > 0).sort((a, b) => b - a), neg = vals.filter((v) => v <= 0);
    return pos.reduce((acc, v, i) => acc + v * (QW[i] || 0), 0) + neg.reduce((a, v) => a + v, 0);
  };
  /* Would the other team really do it? More than the grade: no more than five pieces or
     three picks a side (four for a star), nobody for free, a franchise player only for a
     clear win, enough goalies, defencemen and forwards left to ice a team, and the cap. */
  function dealProblems(o) {                        // o: { them, gives, gets (their codes), vg, vt (values in their mode), after, before, summer }
    const out = [], nm = tname(o.them), P = (cs) => cs.filter((c) => c[0] === "p").map((c) => PBY[+c.slice(1)]).filter(Boolean), K = (cs) => cs.filter((c) => c[0] === "k").length, star = Math.max(0, ...o.gives.concat(o.gets).map((c) => assetVal(c).bal)) >= 25;
    if (!o.gives.length || !o.gets.length) { if (!o.gets.length || o.vt < -0.3) out.push(o.gets.length ? `${nm} want something back for taking that on.` : `${nm} want something back.`); }
    if (Math.max(o.gives.length, o.gets.length) > 5) out.push("Too many pieces: real trades rarely have more than four or five on a side.");
    if (Math.max(K(o.gives), K(o.gets)) > (star ? 4 : 3)) out.push(`Too many picks: ${K(o.gives) > K(o.gets) ? `${nm} won't hand over half a draft` : "they don't have the contracts to use that many"}${star ? "" : " for this kind of player"}.`);
    if (!star && Math.max(...[o.gives, o.gets].map((cs) => cs.filter((c) => c[0] === "k" && c.split("-")[1] === "1").length)) > 2) out.push("Three first-round picks is what stars cost, not this kind of player.");
    const ros = PL.players.filter((p) => p.team === o.them && (p.status === "roster" || p.status === "other")), big = P(o.gives).filter((p) => p.age < 31 && ros.filter((q) => q.value > p.value).length === 0 && p.value >= 20)[0];
    const sale = BLK.D === D ? P(o.gives).reduce((a, p) => a + (BLK.m.has(p.id) ? 0.08 * Math.max(0, assetVal("p" + p.id).bal) : 0), 0) : 0, short = o.vg - o.vt, slack = Math.max(0.25, 0.04 * Math.abs(o.vg)) + sale;
    if (big && !(BLK.D === D && BLK.m.has(big.id)) && o.vt < 1.12 * o.vg) out.push(`${big.name} is their best player. They'd only move him for a clear win.`);
    else if (short > slack) out.push(`It's a loss for them: they'd want about ${fmt1(short)} more in value.`);
    const left = (g) => ros.filter((p) => p.grp === g && !o.gives.includes("p" + p.id)).length + P(o.gets).filter((p) => p.grp === g).length, lost = (g) => P(o.gives).some((p) => p.grp === g), had = (g) => ros.filter((p) => p.grp === g).length;
    if (lost("G") && left("G") < 2 && left("G") < had("G")) out.push(`${nm} would be left with ${left("G") ? "one goalie" : "no goalie"}. Send one back.`);
    if (lost("D") && left("D") < 6) out.push(`${nm} would be short of defencemen.`);
    if (lost("F") && left("F") < 12) out.push(`${nm} would be short of forwards.`);
    if (o.after < -1e-6 && o.after < o.before - 1e-6) out.push(`${nm} would be ${money(-o.after)} over the cap. Take salary back, or keep part of it.`);
    if (D.rv >= 19 && D !== SITE_D && !o.summer && PL.meta.contracts && o.after > o.before + 1e-6) {      // rule 19: nobody goes under the salary floor during the season
      const cap = capIn(YR()), fl = floorIn(YR()), start = cap - teamCap(o.them).space, pay = cap - o.after;
      if (pay < Math.min(fl, start) - (start < fl ? 0.25 : 0.005)) out.push(`${nm} would be ${money(fl - pay)} under the salary floor of ${money(fl)}. Send salary back to them.`);
    }
    return out;
  }
  let BLK = { D: null, m: new Map() };              // the other teams' trade blocks for the data on screen (see blockOf)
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
    const el = document.querySelector(".tabs a.on"), bar = el && el.parentElement;
    if (bar) bar.scrollLeft = Math.max(0, el.offsetLeft - (bar.clientWidth - el.offsetWidth) / 2);      // keep the open tab in view on a phone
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
            <td class="l"><div class="teamcell"><b>${esc(r.t.name)}</b><span>${r.t.w}-${r.t.l}-${r.t.otl} · ${r.t.pts} pts · ${dirTag(dirOf(r.t.team, r.t.playoff_prob))}</span></div></td>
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
  // the summer his contract ends, UFA or RFA then, and how old he'll be on June 30 of that year (UFA at 27)
  const expCell = (p) => { if (!p.exp) return "–"; const fa = FA12() && (p.fa || p.status === "roster") ? faNow(p) : p.fa || "", a = Math.floor(p.age + (p.exp + 0.5 - nowOf())); return `<span title="${fa ? `${fa === "UFA" ? "Unrestricted" : "Restricted"} free agent in the summer of ${p.exp}, at ${a}` : ""}">${p.exp} ${fa}${fa ? ` <span class="muted">(${a})</span>` : ""}</span>`; };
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
        <td class="l sticky1"><div class="teamcell"><b>${esc(p.name)}${tagOf(p)}</b><span>${opts.rank ? (c.k === "name" ? (p.rank ? "#" + p.rank + " · " : "") : (rk.has(p.id) ? `<b title="Rank in the sorted column among the players shown">#${rk.get(p.id)}</b> · ` : "")) : ""}${posOf(p)}${opts.team ? " · " + (p.team || "–") : ""}${p.status === "prospect" ? " · prospect" : p.status === "other" ? " · minors/IR" : ""}</span></div></td>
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
    const rk = (kind, i, ids) => { const all = slotAll(kind, i), v = unit(ids), r = all.filter((x) => x > v).length + 1; return `<small class="lrank ${r <= 5 ? "rk-top" : ""}" title="${ordinal(r)}-best of the ${all.length} ${slotName[kind][i] || "units"} by expected goal impact this season (${v > 0 ? "+" : ""}${fmt1(v)} goals per 82)">${ordinal(r)} of ${all.length}</small>`; };
    const row = (label, ids, kind, i) => `<div class="lrow"><div class="ltag">${label}</div><div class="lcells c${ids.length}">${ids.map(cell).join("")}</div><div class="lval num">${fmt1(ids.reduce((a, id) => a + val(id), 0))}${rk(kind, i, ids)}</div></div>`;
    const totalOf = (T) => T.F.reduce((a, l) => a + unit(l), 0) + T.D.reduce((a, l) => a + unit(l), 0) + (T.G ? rpv(T.G) : 0);
    const totals = Object.values(LN.teams).map(totalOf), myTot = totalOf(L), totRank = totals.filter((x) => x > myTot).length + 1;
    const lastG = L.games[0];
    return `<h2>Projected lineup</h2>
      <div class="card lineup">
        <div class="small muted" style="margin-bottom:8px">From who played together at 5-on-5 in the last ${L.games.length} games (most recent ${new Date(lastG.date + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric" })} vs ${lastG.opp}). Players who didn't dress last game are left out.</div>
        <div class="small" style="margin-bottom:8px"><b>Whole lineup: ${ordinal(totRank)} of ${totals.length}</b> by expected goal impact this season. On the right of each line: its total trade value, and how it ranks against the same line on all 32 teams. ${((r) => `“${ordinal(r)} of ${totals.length}” beside L1 means it's the ${ordinal(r)}-best first line in the NHL.`)(slotAll("F", 0).filter((x) => x > unit(L.F[0] || [])).length + 1)}</div>
        <div class="lrow lhead"><div class="ltag"></div><div class="small muted">Players</div><div class="lval small muted">Value<br>Rank</div></div>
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
      .sort((a, b) => b.gp - a.gp || (D.start && YR() === 2026 ? (b.op || 0) - (a.op || 0) || (b.aav || 0) - (a.aav || 0) : 0) || b.value - a.value).slice(0, 23);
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
        ${((d) => `<div class="stat"><div class="k">Direction</div><div class="v" style="font-size:18px">${esc(d.label)}</div><div class="s">${d.why}. Trade grades use ${MODES[autoMode(abbr)].label.toLowerCase()}.</div></div>`)(dirOf(abbr, t.playoff_prob))}
        <div class="stat"><div class="k">Pick value, 2027–29</div><div class="v">${fmt1(picksV)}</div><div class="s">own 2027 1st: avg. pick ${fmt1(t.exp_slot_2027)}</div></div>
      </div>
      ${teamAbout(abbr)}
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
      (!s.q || p.name.toLowerCase().includes(s.q.toLowerCase())) && styMatch(p, s.sty));
    const more2 = s.view === "more";
    const set = (s.grp === "G" ? "g" : "sk") + (more2 ? "2" : "");
    if (!COLS[set].some((c) => c.k === plSort.k) && plSort.k !== "name") { plSort.k = "value"; plSort.dir = -1; }
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-${key}="${v}" aria-pressed="${s[key] === v}">${l}</button>`).join("")}</div>`;
    const teamsSorted = D.teams.slice().sort((a, b) => cmp(a.name, b.name));
    app.innerHTML = `
      <h1>Players</h1>
      <p class="lede">Every NHL player and prospect with this season's stats, career totals and trade value (point shares above a call-up's level that he is expected to add from today on, each later season counted 10% less). Tap any column to sort; tap a player for his page. <a href="#/compare">Compare players side by side</a>.</p>
      <div class="controls">
        ${seg("grp", [["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]])}
        ${seg("status", [["all", "All"], ["roster", "NHL roster"], ["prospect", "Prospects"], ["other", "Minors/IR"], ["fa", "Free agents 2027"]])}
        ${seg("view", [["main", "Main stats"], ["more", s.grp === "G" ? "Shootouts" : "Faceoffs, hits, PP/PK, shootouts"]])}
        <select class="search" id="teamsel" aria-label="Team"><option value="all">All teams</option>${teamsSorted.map((t) => `<option value="${t.team}" ${s.team === t.team ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <select class="search" id="stysel" aria-label="Player type">${styOpts(s.sty)}</select>
        <input class="search" id="q" type="search" placeholder="Search player" value="${esc(s.q)}" aria-label="Search player">
      </div>${s.sty ? `<p class="small muted" style="margin:0 0 6px">${esc(s.sty)}: from this season's NHL numbers (10+ games); players with fewer get a projected type from their scoring and size. See Method.</p>` : ""}
      <p class="small muted" style="margin:0 0 6px">${list.length} players · swipe the table sideways for more stats</p>
      ${s.status === "fa" ? `<p class="small muted" style="margin:0 0 6px">Contracts that end next summer. "Next" is the cap hit his projected value would earn on the 2027–28 cap ($${(PL.meta.contracts ? PL.meta.contracts.cap["2027"] : 113.5).toFixed(1)}M). RFAs usually sign for less than that.</p>` : ""}
      ${playerTable(list, plSort, { rank: true, team: true, set, n: s.n, extra: s.status === "fa" && !more2 ? [{ k: "next_aav", l: "Next", f: (v) => money(v), t: "Projected next cap hit" }] : null })}
      ${list.length > s.n ? `<p><button class="more" id="more">Show more (${list.length - s.n} left)</button></p>` : ""}
      ${more2 ? `<p class="small muted">${statNote()} FO goals = estimated goals gained or lost on faceoffs; shootout goals don't count in a player's season goals.</p>` : ""}<p class="small muted">Stats are this regular season unless marked Car (career). PS = point shares (Hockey-Reference's method). Next yr = projected point shares above replacement in 2027–28. Contracts: checked by hand for the top players, otherwise from the team announcements Wikipedia cites or Wikipedia itself; * = cap hit not found, so estimated. Each player's page names the source. Fair = the cap hit his projected value would earn on today's market. Surplus = fair minus actual over the rest of the deal.</p>`;
    app.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.grp = b.dataset.grp; s.n = 100; renderPlayers(); });
    app.querySelectorAll("[data-status]").forEach((b) => b.onclick = () => { s.status = b.dataset.status; s.n = 100; renderPlayers(); });
    app.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { s.view = b.dataset.view; renderPlayers(); });
    app.querySelector("#teamsel").onchange = (e) => { s.team = e.target.value; s.n = 100; renderPlayers(); };
    app.querySelector("#stysel").onchange = (e) => { s.sty = e.target.value; if (s.sty && s.grp === "G") s.grp = "all"; s.n = 100; renderPlayers(); };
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

  /* ---- Trade protection (David, Dec 24) ----
     NMC: no-movement (he must agree to any trade, and to waivers or the minors); NTC: no-trade (any trade); M-NTC:
     modified no-trade (he names a list of teams he can't be sent to). Under the CBA a player can only have one in
     seasons when he could be an unrestricted free agent: 27 by July 1, or seven accrued seasons (PuckPedia; about 455
     NHL games here). Real clauses come from the contract sentences the site reads on Wikipedia (p.cl, p.clx, with the
     summer the deal ends). In 2026–27 about 312 players have some protection, 111 of them an NMC (Deseret News, Aug
     2026). GM mode draws one for everyone else so the league has about that many, from his cap hit alone (fit to
     those totals on this season's contracts: about 25% at $1M, 48% at $3M, 71% at $5M, 92% at $8M); an NMC is likelier
     the bigger the deal (about 9% of clauses at $2M, 25% at $5M, 65% at $9M), otherwise a full NTC 30% of the time and
     a list of 5 to 16 teams the rest. Teams on a modified list are made up for your game when the real list isn't known. */
  let CLX = null;                                 // the GM game being played (for drawn clauses in the trade engine)
  let CLR = null;
  const clRead = () => { if (!CLR || CLR.PL !== PL) CLR = { PL, v: PL.players.some((q) => q.clsrc === "capsheet") }; return CLR.v; };      // this data has the team pages' clauses: a real deal without one has none
  const clEligible = (p, add) => ageNext(p) + (add || 0) - 1 >= 27 || (p.cgp || 0) >= 455;
  const clauseP = (p) => 1 / (1 + Math.exp(-(-1.6 + 0.5 * (p.aav || 0)))), nmcP = (p) => 1 / (1 + Math.exp(-(-3.2 + 0.43 * (p.aav || 0))));
  const CL_NAME = { NMC: "No-movement clause", NTC: "No-trade clause", "M-NTC": "Modified no-trade clause" };
  function clauseOf(p, X) {                       // { k, n, real, on: in effect this season, list: teams he can block (M-NTC, GM) } or null; X: a GM game (draws for unknown deals)
    if (!p || p.aav == null || !p.exp || p.exp <= YR() || p.status === "prospect" || p.status === "fa" || p.elc) return null;
    let k = null, n = null, real = 0, mine = null;
    if (p.ucl && p.ucl[4] === p.exp) { if (!p.ucl[0]) return null; [k, n, mine] = [p.ucl[0], p.ucl[1], p.ucl]; }       // the clause you gave him in contract talks
    else if (p.cl && p.cl[2] === p.exp) [k, n, real] = [p.cl[0], p.cl[1], 1];
    else if (p.clx && p.clx[2] === p.exp) [k, n, real] = [p.clx[0], p.clx[1], 1];
    else if (X) {
      if (clRead() && (p.exp0 === undefined || p.exp0 === p.exp)) return null;      // the real deal, and the team pages list no clause for it
      const key = `${(X.root || X).fz || X.seed || 1}|${p.id}|${p.exp}`, u = hash32(`cl|${key}`) / 4294967296; if (u >= clauseP(p)) return null;
      const v = hash32(`clk|${key}`) / 4294967296; k = v < nmcP(p) ? "NMC" : v < nmcP(p) + (1 - nmcP(p)) * 0.3 ? "NTC" : "M-NTC";
    } else return null;
    const o = { k, n, real, on: mine ? YR() >= mine[2] && YR() <= mine[3] : clEligible(p), mine };
    if (k === "M-NTC" && X) {
      const key = `${(X.root || X).fz || X.seed || 1}|${p.id}|${p.exp}`, m = n || [5, 8, 10, 12, 15, 16][hash32(`cln|${key}`) % 6], tm = (X.W && X.W.teamOf && X.W.teamOf[p.id]) || p.team;
      o.n = m; o.list = D.teams.map((x) => x.team).filter((a) => a !== tm).map((a) => [hash32(`cll|${key}|${a}`), a]).sort((x, y) => x[0] - y[0]).slice(0, m).map((x) => x[1]); o.made = 1;
    }
    return o;
  }
  // clauses in contract talks (games from rule 16 on). What one is worth to a player, as a share of his pay in each season
  // it covers: Jeff Carter took $3.125M a season instead of about $3.5M (11%) for a full no-move clause (Daily Faceoff), and
  // Tyler Johnson said his no-trade clause was worth $500,000 to $750,000 a season on his $5M deal (10-15%; Deseret News,
  // 2026). So: NMC 11%, full NTC 9%, a list of n teams 9% x sqrt(n/31) (the first teams on a list matter most), times how
  // much this player cares (0.75-1.25; more at 31 and up, less under 26). Market prices already include the clauses
  // players on deals like his usually get, so a deal with none costs that much more. Only seasons when he could be an
  // unrestricted free agent can be covered (CBA). z = [kind or null, teams on the list, first season, last season] as
  // season numbers in the new deal (1 = next season); stored on the deal as start years.
  const CL_D = (k, n) => (k === "NMC" ? 0.11 : k === "NTC" ? 0.09 : k === "M-NTC" ? 0.09 * Math.sqrt(Math.min(31, n || 10) / 31) : 0);
  const CL_NS = [5, 8, 10, 12, 15, 16], CL_MD = CL_NS.reduce((a, n) => a + CL_D("M-NTC", n), 0) / CL_NS.length, CL_NONE = [null, null, 0, 0];
  const clPa = (a) => 1 / (1 + Math.exp(-(-1.6 + 0.5 * a))), nmcPa = (a) => 1 / (1 + Math.exp(-(-3.2 + 0.43 * a)));
  const CL_NO = `<div class="small muted">No clause is possible on this deal: a player can only have one in seasons when he could be an unrestricted free agent (27 by July 1, or seven seasons).</div>`;
  const CL_OPTS = [["none", "No clause"], ["M5", "Modified NTC: 5 teams"], ["M8", "Modified NTC: 8 teams"], ["M10", "Modified NTC: 10 teams"], ["M15", "Modified NTC: 15 teams"], ["NTC", "Full no-trade clause"], ["NMC", "No-movement clause"]];
  const clCode = (z) => (!z || !z[0] ? "none" : z[0] === "M-NTC" ? "M" + (z[1] || 10) : z[0]);
  const clFromCode = (k, f, t) => (k === "none" || !k ? CL_NONE : k[0] === "M" && k !== "NMC" ? ["M-NTC", +k.slice(1), f, t] : [k, null, f, t]);
  const clShort = (z) => (!z || !z[0] ? "no clause" : z[0] === "M-NTC" ? `a ${z[1]}-team no-trade list` : z[0] === "NTC" ? "a full no-trade clause" : "a no-movement clause");
  const clSpan = (a, b) => (a === b ? seasonLabel(a) : `${seasonLabel(a)} to ${seasonLabel(b)}`);
  const clWords = (cl) => (!cl ? "" : !cl[0] ? "no clause" : `${clShort(cl)}, ${clSpan(cl[2], cl[3])}`);       // a signed deal's clause (start years)
  function clTalk(X, p, base, maxY, want) {       // null: no clause choices (games begun before rule 16)
    if (!X || !(D.rv >= 16)) return null;
    const ok = [...Array(maxY).keys()].map((i) => clEligible(p, i + 1)), first = ok.indexOf(true) + 1; if (!first) return { none: 1 };
    const age = ageNext(p), care = (0.75 + 0.5 * talkU(X, p, "clv")) * (age >= 31 ? 1.15 : age < 26 ? 0.85 : 1);
    const cov = (z, y) => { if (!z || !z[0]) return 0; let n = 0; for (let i = Math.max(1, z[2]); i <= Math.min(y, z[3]); i++) if (ok[i - 1]) n++; return n; };
    const nm = nmcPa(base), typ = clPa(base) * (nm * CL_D("NMC") + (1 - nm) * (0.3 * CL_D("NTC") + 0.7 * CL_MD));      // what players on deals like his usually get, as a share of pay
    const worth = (z) => care * CL_D(z && z[0], z && z[1]);
    const m = (y, z) => 1 + (typ * ok.slice(0, y).filter(Boolean).length - worth(z) * cov(z, y)) / y;
    const u = talkU(X, p, "clk"), wk = talkU(X, p, "clw") < clPa(base) && first <= want ? (u < nm ? "NMC" : u < nm + (1 - nm) * 0.3 ? "NTC" : "M-NTC") : null;
    const w = wk ? [wk, wk === "M-NTC" ? [5, 8, 10, 15][hash32(`clwn|${X.seed}|${p.id}`) % 4] : null, first, 99] : CL_NONE;
    const fix = (z, y) => (!z || !z[0] || Math.max(z[2], first) > y ? CL_NONE : [z[0], z[1], Math.max(z[2], first), Math.max(Math.max(z[2], first), Math.min(z[3], y))]);
    return { ok, first, care, cov, m, w, worth, fix, years: (z, y) => { const f = fix(z, y); return f[0] ? [f[0], f[1], YR() + f[2], YR() + f[3]] : CL_NONE; } };
  }
  // rule 17: what a clause takes off his trade value in GM mode. His team gives up the freedom to move him (and with an NMC
  // to send him down), and what that's worth is set to what he gave up for it: the same shares of his cap hit as in contract
  // talks (NMC 11%, NTC 9%, a list 9% x sqrt(n/31)), for each season it covers from now to the end of his deal, weighted like
  // the rest of his value for each kind of team; this season counts half (part of it is gone, and the deadline ends it).
  function clCost(p, mode) {
    if (!p || p.aav == null || !p.exp) return 0;
    const k = (PL.meta.contracts || {}).k_share || 0.023, add = (d, i) => MODES[mode].w(i) * (i === 0 ? 0.5 : 1) * d / capIn(YR() + i) / k; let a = 0;
    const c = clauseOf(p, CLX);
    if (c) { const d = CL_D(c.k, c.n || 10) * p.aav; for (let i = 0; YR() + i < p.exp; i++) if (c.mine ? YR() + i >= c.mine[2] && YR() + i <= c.mine[3] : c.on || clEligible(p, i)) a += add(d, i); }
    const e = p.exg && p.ext && p.ext[3];          // an extension you signed, with its own clause
    if (e && e[0] && p.ext[0] != null) { const d = CL_D(e[0], e[1] || 10) * p.ext[0]; for (let i = Math.max(0, p.exp - YR()); YR() + i < p.ext[2]; i++) if (YR() + i >= e[2] && YR() + i <= e[3]) a += add(d, i); }
    return a;
  }
  const ntOf = (p) => D.rv >= 18 && p && p.ntu > YR();          // matched an offer sheet: no trades for a year (rule 18)
  function clauseBlock(X, codes, dest, sum) {    // why a trade can't happen, or ""
    for (const c of codes) { if (c[0] !== "p") continue; const p = PBY[+c.slice(1)]; if (!p) continue; if (ntOf(p)) return `${p.name}'s team matched an offer sheet for him, so he can't be traded until the summer of ${p.ntu}.`; const r = clauseOk(X, p, dest); if (!r.ok) return `${p.name} has a ${CL_NAME[r.c.k].toLowerCase()}${r.c.k === "M-NTC" ? `, ${tname(dest)} are on his list,` : ""} and he won't agree to go to ${tname(dest)}.`; }
    return "";
  }
  const clauseFree = (X, codes, dest) => codes.every((c) => c[0] !== "p" || !PBY[+c.slice(1)] || (!ntOf(PBY[+c.slice(1)]) && clauseOk(X, PBY[+c.slice(1)], dest).ok));
  // would he agree to go to `dest`? With no clause in effect, yes; a modified list only matters for its teams. A contender
  // is the likeliest yes, a rebuilding team the least (players use their clauses to pick winners). One answer per season.
  function clauseOk(X, p, dest) {
    const c = clauseOf(p, X); if (!c || !c.on) return { ok: true, c };
    if (c.k === "M-NTC" && c.list && !c.list.includes(dest)) return { ok: true, c };
    const m = modeAt(team(dest) ? team(dest).playoff_prob : 0.5), q = (c.k === "M-NTC" ? 0.6 : 1) * { win: 0.55, bal: 0.3, reb: 0.12 }[m];
    return { ok: hash32(`clok|${(X.root || X).fz || X.seed || 1}|${YR()}|${p.id}|${dest}`) / 4294967296 < q, c, ask: 1 };
  }
  const clauseTag = (p, X) => { const c = clauseOf(p, X); return c && c.on ? ` <abbr class="cltag" title="${CL_NAME[c.k]}${c.real ? "" : c.mine ? " (in the deal you offered him)" : " (made up for your game)"}">${c.k}</abbr>` : ""; };
  const clCut = (p, X) => { if (!X || !(D.rv >= 17) || D === SITE_D) return ""; const v = clCost(p, "bal"); return v >= 0.05 ? `Teams take about ${fmt1(v)} off his trade value for it (trades count him at ${fmt1(p.value - v)}). ` : ""; };
  const clExt = (p, X) => (X && p.exg && p.ext && p.ext[3] ? `<div class="small" style="margin-top:4px"><b>His extension</b> (from ${seasonLabel(p.exp)}): ${clWords(p.ext[3])}.</div>` : "");
  function clauseLine(p, X) {                     // on his page
    const c = clauseOf(p, X);
    if (c) return `<div class="small" style="margin-top:6px"><b>Trade protection:</b> ${CL_NAME[c.k]}${c.k === "M-NTC" && c.n ? ` (${c.n} teams he can block${c.list ? `: ${c.list.map(esc).join(", ")}` : ""})` : ""}${c.mine ? `, ${clSpan(c.mine[2], c.mine[3])}${c.on ? "" : YR() < c.mine[2] ? " (not in effect yet)" : " (no longer in effect)"}` : c.on ? "" : `, in effect once he could be an unrestricted free agent`}. ${c.k === "NMC" ? "He has to agree to any trade, and to waivers or a move to the minors." : c.k === "NTC" ? "He has to agree to any trade." : "He has to agree to a trade to a team on his list."} ${clCut(p, X)}${c.real ? `<span class="muted">${p.clsrc === "capsheet" && p.clurl ? `From <a href="${esc(p.clurl)}" target="_blank" rel="noopener">The Stanley Cap's team page</a> (read December 24, 2026).` : p.cl && p.cl[2] === p.exp && p.clt ? `From his Wikipedia article: “${esc(p.clt)}”` : "From his Wikipedia article."}</span>` : c.mine ? `<span class="muted">It's in the deal you offered him${c.list ? "; the teams on his list are made up" : ""}.</span>` : `<span class="muted">Made up for your game: the real clause isn't in the sources the site reads, so it's drawn so the league has about as many as the real one.</span>`}</div>${clExt(p, X)}`;
    if (X) return clExt(p, X) ? `<b>Trade protection:</b> none now.${clExt(p, X)}${clCut(p, X) ? `<div class="small">${clCut(p, X)}</div>` : ""}` : "";
    if (p.aav == null || !p.exp || p.elc || p.status === "prospect") return "";
    return `<div class="small muted" style="margin-top:6px"><b>Trade protection:</b> none stated in the sources the site reads. ${clEligible(p) ? `About ${Math.round(clauseP(p) * 100)}% of players on a contract like his have some (an estimate: 312 players had some in 2026–27, 111 a no-movement clause).` : "He can't have one yet: clauses only apply in seasons when a player could be an unrestricted free agent (27 by July 1, or seven seasons)."}</div>`;
  }
  function contractCard(p) {
    if (p.aav == null && p.fair == null) return "";
    if (p.aav == null) return `<div class="card small">${p.status === "fa" ? "Not under contract." : "No current contract found."}${p.elcb ? ` His expected entry-level deal adds <b>${fmt1(p.elcb)}</b> to his trade value (cheap seasons once he turns pro; see Method).` : ""} Fair cap hit for his projected value: <b>${money(p.fair)}</b>${p.status === "fa" ? " (roughly what a team signing him today would pay)" : ""}.${p.fa_note ? `<div class="muted" style="margin-top:4px">From his Wikipedia article: “${esc(p.fa_note)}”</div>` : ""}</div>`;
    const end = p.exp ? `${p.exp - 1}–${String(p.exp).slice(2)}` : "?";
    return `<div class="card"><div class="small muted">Contract</div>
      <div style="font-size:18px;font-weight:700;margin:2px 0">${money(p.aav)}${p.aav_est ? "*" : ""} cap hit${p.elc ? " (entry-level)" : ""}</div>
      <div class="small">Through ${end} (${p.yl} season${p.yl === 1 ? "" : "s"} left, this one included), then ${p.fa || "free agent"}.${p.ext ? ` Already extended: ${money(p.ext[0])} for ${p.ext[1]} more season${p.ext[1] === 1 ? "" : "s"} (to ${p.ext[2]}).` : ""}</div>
      <div class="small" style="margin-top:4px">Fair cap hit today: <b>${money(p.fair)}</b>${p.cgrade ? ` · Contract grade <b>${p.cgrade}</b> (surplus ${p.surplus > 0 ? "+" : ""}${p.surplus.toFixed(1)}M over the deal)` : ""}${p.next_aav && !p.ext ? ` · Projected next contract: <b>${money(p.next_aav)}</b>` : ""}</div>
      <div class="small muted" style="margin-top:4px">${contractSource(p)}</div>${clauseLine(p, null)}
      ${p.wv ? `<div class="small" style="margin-top:6px"><b>Waivers:</b> ${p.wv[0] ? "exempt (can be sent to the minors without waivers)" : "must clear waivers to be sent to the minors"} · first contract at age ${p.wv[1]}: exempt for ${p.wv[5]} season${p.wv[5] === 1 ? "" : "s"}${p.wv[3] ? ` or ${p.wv[3]} NHL games` : ""}, whichever comes first; ${p.wv[4]} season${p.wv[4] === 1 ? "" : "s"} and ${p.wv[2]} NHL games so far (estimate; doesn't track the 30-day rule after clearing).</div>` : ""}
      ${p.cs ? `<div class="small" style="margin-top:10px"><b>What the contract does to his trade value, by season</b> (above zero: he's paid less than his play is worth that season; below: more)</div><div class="chart">${contractChart(p)}</div>` : ""}
      ${p.ctlf != null && p.pvalue != null ? `<div class="small muted">${p.ctlf <= 0 ? `He can already leave as a free agent, so every season counts ${Math.round((p.ctlw || 0.5) * 100)}%, the chance a player of his value re-signs.` : `His team controls him through ${seasonLabel(2025 + p.ctlf)}${p.exp && 2025 + p.ctlf >= p.exp ? " (restricted free agency after this deal)" : ""}; after that he can leave as a UFA, so later seasons count ${Math.round((p.ctlw || 0.5) * 100)}%, the chance a player of his value re-signs.`}</div>` : ""}</div>`;
  }

  /* ---- Career tables ----
     data/careers.json (pipeline/careers.py) has every finished season of every player, the playoffs beside the regular
     season: [start year, team, games, goals, assists, plus-minus, then the same again for the playoffs], goalies
     [.., games, wins, losses, overtime losses, goals against, shots against, shutouts, ..]. Loaded when first needed. */
  let CAR = null, CARP = null;
  const loadCareers = () => (CARP = CARP || fetch("data/careers.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((x) => { CAR = x || { players: {} }; return CAR; }).catch(() => { CARP = null; return null; }));
  const sv3 = (ga, sa) => (sa ? (1 - ga / sa).toFixed(3).replace(/^0/, "") : "–");
  function careerReal(id, g, key = "n") {           // the rows of the file, ready to show
    const l = CAR && CAR.players[id] && CAR.players[id][key]; if (!l) return [];
    const w = g ? 7 : 4, cut = (r, i) => { const x = r.slice(i, i + w); return x.length < w || !x[0] ? null : x; }, sp = key === "n" ? subRows(id, g) : {};
    return l.map((r) => ({ y: r[0], t: r[1], rs: cut(r, 2), po: cut(r, 2 + w) })).filter((r) => r.rs || r.po).flatMap((r) => [r].concat(sp[r.y] || []));
  }
  // a traded player's seasons team by team (careers.json "s"): { year: [rows] }, shown under the season and left out of totals
  function subRows(id, g) {
    const l = CAR && CAR.players[id] && CAR.players[id].s, out = {}; if (!l) return out;
    l.forEach((r) => { (out[r[0]] = out[r[0]] || []).push({ y: r[0], t: r[1], rs: r.slice(2, 2 + (g ? 7 : 4)), po: null, sub: 1 }); });
    return out;
  }
  function careerTable(rows, g, total) {            // rows: { y, t, rs, po }, the playoffs on a line of their own under each season; goalies' lines may come with a save percentage already worked out (sv)
    if (!rows.length) return "";
    const n = (v) => (v == null ? "–" : v), f = (x, po) => (!x ? `<td class="num muted">–</td>${`<td></td>`.repeat(g ? 3 : 4)}` : g ? `<td class="num">${x[0]}</td><td class="num">${x[2] == null ? `${x[1]} W` : `${x[1]}-${x[2]}${po ? "" : `-${x[3] || 0}`}`}</td><td class="num"><b>${x.sv != null ? x.sv : sv3(x[4], x[5])}</b></td><td class="num">${n(x[6])}</td>` : `<td class="num">${x[0]}</td><td class="num">${n(x[1])}</td><td class="num">${n(x[2])}</td><td class="num"><b>${x[1] + x[2]}</b></td><td class="num">${x[3] == null ? "–" : signed(x[3])}</td>`);
    const main = rows.filter((r) => !r.sub), add = (k) => { const l = main.map((r) => r[k]).filter(Boolean); if (!l.length) return null; const o = []; for (let i = 0; i < (g ? 7 : 4); i++) o[i] = l.some((x) => x[i] != null) ? l.reduce((a, x) => a + (x[i] || 0), 0) : null; if (l.some((x) => x.sv != null)) { const z = l.reduce((a, x) => [a[0] + x[0], a[1] + x[0] * (x.sv != null ? +x.sv || 0 : x[5] ? 1 - x[4] / x[5] : 0)], [0, 0]); o.sv = (z[1] / z[0]).toFixed(3).replace(/^0/, ""); } return o; };
    const line = (a, b, r, cls) => `<tr${cls}><td class="l sticky1"><div class="teamcell"><b>${a}</b><span>${b}</span></div></td>${f(r.rs)}</tr>${r.po ? `<tr class="po"><td class="l sticky1">Playoffs</td>${f(r.po, 1)}</tr>` : ""}`;
    return `<div class="tablewrap stats career${g ? " gl" : ""}"><table data-noenh><thead><tr><th class="l sticky1">Season</th>${g ? `<th>GP</th><th>Record</th><th>Sv%</th><th>SO</th>` : `<th>GP</th><th>G</th><th>A</th><th>Pts</th><th>+/−</th>`}</tr></thead><tbody>${rows.map((r) => (r.sub ? line(`<span class="muted">· ${esc(r.t || "")}</span>`, "", r, ` class="sub"`) : line(seasonLabel(r.y), esc(r.t || ""), r, ""))).join("")}${total && main.length > 1 ? line("Career", `${main.length} seasons`, { rs: add("rs"), po: add("po") }, ` class="tot"`) : ""}</tbody></table></div>${rows.some((r) => r.sub) ? `<p class="small muted" style="margin:4px 0 0">· rows: the same season team by team, after a trade.</p>` : ""}`;
  }
  function careerCard(p, now, title = "Career", more = []) {  // now: seasons the file doesn't have (this one, and those of your game); more: league seasons from your game
    const g = p.grp === "G", rows = careerReal(p.id, g).concat(now), o = careerReal(p.id, g, "o").filter((r) => !more.some((m) => m.y === r.y)).concat(more); if (!rows.length && !o.length) return "";
    return `<div class="card"><h2 style="margin-top:0">${title}</h2>${careerTable(rows, g, true)}${o.length ? `${rows.length ? "<h3>Other leagues</h3>" : ""}${careerTable(o, g, false)}` : ""}</div>`;
  }
  function putCareer(p, now, more = []) { const fill = () => { const el = document.getElementById("career"); if (el && +el.dataset.id === p.id) el.innerHTML = careerCard(p, now, "Career", more); }; if (CAR) fill(); else loadCareers().then((x) => { if (x) fill(); else { const el = document.getElementById("career"); if (el && (now.length || more.length)) el.innerHTML = careerCard(p, now, "Career", more); } }); }
  // this season's real line so far
  function realNow(p) {
    if (!p.gp) return []; const x = p.grp === "G" ? [p.gp, p.w, p.l, p.otl, null, null, p.so != null ? p.so : null] : [p.gp, p.g || 0, p.a || 0, p.pm]; if (p.grp === "G") x.sv = p.sv != null ? p.sv.toFixed(3).replace(/^0/, "") : "–";
    const sp = subRows(p.id, p.grp === "G")[2026] || [];
    return [{ y: 2026, t: sp.length ? `${sp.map((r) => r.t).join("/")}, so far` : `${p.team}, so far`, rs: x, po: null }].concat(sp);
  }

  /* ---------------- What's going well, and what isn't ----------------
     Plain-English notes built only from a player's numbers and the site's projections. Each note has a side
     (1 good, -1 bad, 0 luck) and a strength, and pages show the few that stand out most. Used on player pages and
     behind the Insights lists. */
  let SIG = null;
  function sigCtx() {                                   // league context, built once per data set
    if (SIG && SIG.pl === PL) return SIG;
    const tg = teamGames(), q = Math.max(10, Math.ceil(tg * 0.3));
    const regs = (g) => PL.players.filter((x) => x.grp === g && x.gp >= q && x.status !== "prospect");
    const pop = { F: regs("F"), D: regs("D"), G: regs("G") }, sum = (l, k) => l.reduce((a, x) => a + (x[k] || 0), 0);
    const sh = { F: sum(pop.F, "g") / Math.max(1, sum(pop.F, "sog")), D: sum(pop.D, "g") / Math.max(1, sum(pop.D, "sog")) };
    const ppShare = { F: sum(pop.F, "ppp") / Math.max(1, sum(pop.F, "pts")), D: sum(pop.D, "ppp") / Math.max(1, sum(pop.D, "pts")) };
    const gw = sum(pop.G, "gp"), lgSv = pop.G.reduce((a, x) => a + (x.sv || 0) * x.gp, 0) / Math.max(1, gw);
    const gxl = PL.players.filter((x) => x.grp === "G" && x.xga && x.xga[2] >= 150), xps = gxl.reduce((a, x) => a + x.xga[0], 0) / Math.max(1, gxl.reduce((a, x) => a + x.xga[2], 0));
    const two = { F: PL.players.filter((x) => x.grp === "F" && x.p82 != null && x.rp != null && x.status === "roster"), D: PL.players.filter((x) => x.grp === "D" && x.p82 != null && x.rp != null && x.status === "roster") };
    const rk = (l, k) => { const m = new Map(); l.slice().sort((a, b) => b[k] - a[k]).forEach((x, i) => m.set(x.id, i + 1)); return m; };
    SIG = { pl: PL, tg, q, pop, sh, ppShare, lgSv, xps, two, p82r: { F: rk(two.F, "p82"), D: rk(two.D, "p82") }, rpr: { F: rk(two.F, "rp"), D: rk(two.D, "rp") } };
    return SIG;
  }
  const sv3x = (v) => v.toFixed(3).replace(/^0/, "");
  // goals he's scored against what his shots usually bring (career rate before this season, pulled toward the league's
  // rate as if he'd taken 300 more shots at it): [goals expected, his usual %] or null
  function shotLuck(p) {
    if (p.grp === "G" || p.csog == null || !(p.sog >= 30)) return null;
    const C = sigCtx(), priorS = Math.max(0, p.csog - p.sog), priorG = Math.max(0, (p.cg || 0) - (p.g || 0)), usual = (priorG + C.sh[p.grp] * 300) / (priorS + 300);
    return [p.sog * usual, usual];
  }
  function signalsOf(p) {
    const C = sigCtx(), out = [], add = (side, st, k, t) => out.push({ side, s: st, k, t });
    const G = p.grp === "G", grpN = { F: "forwards", D: "defensemen", G: "goalies" }[p.grp], one = { F: "forward", D: "defenseman", G: "goalie" }[p.grp];
    const tm = D.teams.find((x) => x.team === p.team), tgp = tm ? tm.gp : C.tg, n0 = (v) => Math.round(v), sgn2 = (v) => (v > 0 ? "+" : "") + v.toFixed(2);
    const aN = (n) => { const v = Math.round(n); return v === 8 || v === 11 || v === 18 || (v >= 80 && v <= 89) || (v >= 800 && v <= 899) ? "an" : "a"; }, gl = (v) => `${Math.abs(v) < 0.05 ? "0.0" : Math.abs(v).toFixed(1)} goal${Math.abs(v) >= 0.95 && Math.abs(v) < 1.05 ? "" : "s"}`;
    const live = p.status !== "other" && p.status !== "fa", nhl = PL.players.filter((x) => x.status !== "other" && x.status !== "fa").length;
    // value and contract
    if (live && p.rank && p.rank <= 40) add(1, 3 - p.rank / 40, "value", `One of the most valuable players in the league: ${ordinal(p.rank)} of ${nhl.toLocaleString()} in trade value (${fmt1(p.value)}).`);
    else if (live && p.value > 0) { const r = PL.players.filter((x) => x.grp === p.grp && x.status !== "other" && x.status !== "fa" && x.value > p.value).length + 1; if (r <= (G ? 5 : p.grp === "D" ? 12 : 25)) add(1, 2.2, "value", `The ${r === 1 ? "" : ordinal(r) + " "}most valuable ${one} in the NHL (trade value ${fmt1(p.value)}).`); }
    if (p.value < 0 && p.status === "roster") add(-1, 2.6, "value", `His contract costs more than his play is worth: trade value ${fmt1(p.value)} (${fmt1(p.pvalue)} for his play, ${fmt1(p.cval)} for the contract).`);
    if (p.cgrade && !p.elc && p.aav != null && p.fair != null && p.yl && p.exp) {
      const thru = `${p.exp - 1}–${String(p.exp).slice(2)}`;
      if (p.cgrade === "A+" || p.cgrade === "A") add(1, p.cgrade === "A+" ? 2 : 1.6, "contract", `A good contract: ${money(p.aav)} a season through ${thru}, while his projected play would cost about ${money(p.fair)} on the open market.`);
      else if (p.cgrade === "D" || p.cgrade === "F") add(-1, p.cgrade === "F" ? 2 : 1.6, "contract", `Paid ${money(p.aav)} a season through ${thru}; his projected play would cost about ${money(p.fair)} on the open market.`);
    }
    // where he's headed (projected value a season, point shares above a call-up)
    const s1 = p.s[1] || 0, s3 = p.s[3] || 0, fut = p.s.slice(1, 8), pk = fut.length ? Math.max(...fut) : 0, pkAt = fut.indexOf(pk) + 1;
    if (p.age <= 24 && s1 > 0.3 && pk > s1 * 1.1 && pkAt > 1) add(1, 1.4, "age", `Still improving: at ${Math.floor(p.age)}, his projected value rises from ${fmt1(s1)} next season to about ${fmt1(pk)} in ${seasonLabel(2026 + pkAt)}.`);
    if (p.age >= 31 && s1 > 0.3 && s3 < s1 * 0.8) add(-1, 1.3, "age", `At ${Math.floor(p.age)}, the projections expect him to slip: a value of ${fmt1(s1)} next season, ${s3 < 0.05 ? "and little or nothing after that" : `${fmt1(s3)} two seasons later`}.`);
    if (live && p.status === "roster" && tgp >= 15 && p.gp < tgp * (G ? 0.3 : 0.7) && p.cgp >= 82) add(-1, 1 + (1 - p.gp / tgp), "gp", `Has played ${p.gp} of his team's ${tgp} games this season.`);
    if (!G) {
      if (p.gp >= C.q) {
        const pace = (x) => (x.pts || 0) / x.gp * 82, mine = pace(p), l = C.pop[p.grp], r = l.filter((x) => pace(x) > mine).length + 1;
        const lastPts = p.p82 != null && p.gp_last >= 20 ? p.p82 * (p.gp + p.gp_last) / 82 - (p.pts || 0) : null, lastPace = lastPts != null ? lastPts / p.gp_last * 82 : null;
        if (r <= Math.max(5, l.length * 0.08)) add(1, 2.5 - r / l.length * 5, "pts", `Scoring at ${aN(mine)} ${n0(mine)}-point pace over 82 games (${p.g} goals, ${p.a} assists in ${p.gp}), ${ordinal(r)} among ${grpN} who play regularly.`);
        if (lastPace != null && lastPace >= (p.grp === "D" ? 25 : 35) && mine < lastPace * 0.72) add(-1, 1.5 + (1 - mine / lastPace), "pts", `Scoring is down: ${aN(mine)} ${n0(mine)}-point pace over 82 games, against ${n0(lastPace)} last season.`);
        else if (lastPace != null && mine >= (p.grp === "D" ? 30 : 45) && mine > lastPace * 1.3) add(1, 1.3 + Math.min(1, mine / lastPace - 1.3), "pts", `Scoring is up: ${aN(mine)} ${n0(mine)}-point pace over 82 games, against ${n0(lastPace)} last season.`);
        if (p.pts >= 15 && p.ppp / p.pts >= 0.45) add(-1, 1.1 + (p.ppp / p.pts - 0.45) * 2, "pp", `${p.ppp} of his ${p.pts} points have come on the power play (for ${grpN} who play regularly it's about ${pct(C.ppShare[p.grp])}), so he scores much less at even strength.`);
        else if (p.pts >= 20 && p.ppp / p.pts <= 0.12) add(1, 0.9, "pp", `Nearly all his scoring comes at even strength: ${p.pts - p.ppp} of his ${p.pts} points.`);
        if (p.toi != null) {
          const lt = l.filter((x) => x.toi != null), rt = lt.filter((x) => x.toi > p.toi).length + 1;
          if (rt <= lt.length * 0.08) add(1, 1.2, "toi", `Trusted with big minutes: ${mmss(p.toi)} a game, ${ordinal(rt)} among ${grpN}.`);
          if (p.pkt >= 1.6) { const r2 = lt.filter((x) => (x.pkt || 0) > p.pkt).length + 1; if (r2 <= lt.length * 0.08) add(1, 0.9, "pk", `Kills penalties: ${mmss(p.pkt)} a game short-handed, ${ordinal(r2)} among ${grpN}.`); }
        }
      }
      const lk = shotLuck(p);
      if (lk) {
        const [ex, usual] = lk, d = p.g - ex, sh = p.g / p.sog;
        if (d >= 3.5 && sh >= usual + 0.035) add(0, d, "luck", `He's scored on ${pct(sh, 1)} of his shots this season, against his usual ${pct(usual, 1)}: ${p.g} goals where his ${p.sog} shots would usually bring about ${n0(ex)}. Shooting that hot rarely lasts.`);
        else if (d <= -3.5 && sh <= usual - 0.03) add(0, -d, "luck", `He's scored on ${pct(sh, 1)} of his shots this season, against his usual ${pct(usual, 1)}: about ${n0(-d)} goals short of what his ${p.sog} shots would usually bring. Those tend to come back.`);
      }
      if (p.xmin >= 1500 && p.xoff != null) {
        const regs = PL.players.filter((x) => x.xmin >= 1500 && x.grp === p.grp && x.xoff != null), n = regs.length, ro = regs.filter((x) => x.xoff > p.xoff).length + 1, rd = regs.filter((x) => x.xdef > p.xdef).length + 1;
        if (ro <= n * 0.12 && p.xoff > 0) add(1, 2 - ro / n * 6, "xoff", `His team creates more chances with him on the ice: ${sgn2(p.xoff)} expected goals per 60 minutes at 5-on-5, ${ordinal(ro)} of ${n} ${grpN} (after accounting for linemates and opponents).`);
        else if (ro > n * 0.88 && p.xoff < 0) add(-1, 1.6 - (n - ro) / n * 6, "xoff", `His team creates fewer chances with him on the ice: ${sgn2(p.xoff)} expected goals per 60 minutes at 5-on-5, ${ordinal(ro)} of ${n} ${grpN}.`);
        if (rd <= n * 0.12 && p.xdef > 0) add(1, 2 - rd / n * 6, "xdef", `Strong without the puck: ${p.xdef.toFixed(2)} fewer expected goals against per 60 minutes at 5-on-5 with him on the ice, ${ordinal(rd)} of ${n} ${grpN}.`);
        else if (rd > n * 0.88 && p.xdef < 0) add(-1, 1.6 - (n - rd) / n * 6, "xdef", `Chances against go up when he's on the ice: ${Math.abs(p.xdef).toFixed(2)} more expected goals against per 60 minutes at 5-on-5, ${ordinal(rd)} of ${n} ${grpN}.`);
      }
      if (C.p82r[p.grp] && C.p82r[p.grp].has(p.id)) {
        const a = C.p82r[p.grp].get(p.id), v = C.rpr[p.grp].get(p.id), n = C.two[p.grp].length;
        if (a <= 120 && v - a >= Math.max(70, n * 0.3)) add(-1, 1.5 + (v - a) / n, "box", `His points flatter him: ${ordinal(a)} of ${n} ${grpN} in points per 82 games over this season and last, but ${ordinal(v)} in what his team is expected to gain with him in the lineup.`);
        if (v <= 120 && a - v >= Math.max(70, n * 0.3)) add(1, 1.5 + (a - v) / n, "box", `Does more than his points show: ${ordinal(a)} of ${n} ${grpN} in points per 82 games over this season and last, but ${ordinal(v)} in what his team is expected to gain with him in the lineup.`);
      }
      if (p.fot >= foQual() && p.fop != null) {
        if (p.fop >= 0.55) add(1, 0.8 + (p.fop - 0.55) * 10, "fo", `Wins faceoffs: ${pct(p.fop, 1)} of ${p.fot}, worth about ${gl(p.fog)} this season.`);
        else if (p.fop <= 0.45) add(-1, 0.8 + (0.45 - p.fop) * 10, "fo", `Loses more faceoffs than he wins: ${pct(p.fop, 1)} of ${p.fot}, costing about ${gl(p.fog)} this season.`);
      }
    } else if (p.gp >= 8) {
      const rec = `${p.w}-${p.l}-${p.otl}`, wp = (p.w + 0.5 * (p.otl || 0)) / p.gp;
      if (p.xga && p.xga[2] >= 150) {
        const d = p.xga[0] - p.xga[1], hard = C.xps > 0 ? p.xga[0] / p.xga[2] / C.xps : 1;
        if (d >= 4) add(1, 1.8 + d / 10, "gsax", `Has stopped about ${n0(d)} more goals than an average goalie would have on the same shots: ${p.xga[1]} allowed, about ${n0(p.xga[0])} expected from where and how they were shot.`);
        else if (d <= -4) add(-1, 1.8 - d / 10, "gsax", `Has allowed about ${n0(-d)} more goals than an average goalie would have on the same shots: ${p.xga[1]} allowed, about ${n0(p.xga[0])} expected from where and how they were shot.`);
        if (hard >= 1.08) add(1, 0.8, "shots", `Faces harder shots than most: ${pct(hard - 1)} more expected goals per shot than the league average, which drags his save % down.`);
        else if (hard <= 0.92) add(-1, 0.7, "shots", `Gets help from the team in front of him: ${pct(1 - hard)} fewer expected goals per shot than the league average, which lifts his save %.`);
        if (wp >= 0.62 && d <= 0) add(-1, 1.4, "rec", `His record (${rec}) owes more to the team in front of him than to his saves.`);
        if (wp <= 0.45 && d >= 4) add(1, 1.2, "rec", `His record (${rec}) undersells him: the saves are there, the goals and defence in front of him aren't.`);
      } else if (p.sv != null) {
        const dv = p.sv - C.lgSv;
        if (dv >= 0.008) add(1, 1.5 + dv * 50, "sv", `A ${sv3x(p.sv)} save % this season, against a league average of ${sv3x(C.lgSv)}.`);
        else if (dv <= -0.008) add(-1, 1.5 - dv * 50, "sv", `A ${sv3x(p.sv)} save % this season, against a league average of ${sv3x(C.lgSv)}.`);
      }
      if (tm && p.gp >= tm.gp * 0.6) add(1, 0.5, "start", `His team's starter: ${p.gp} of ${tm.gp} games.`);
      if (p.sv != null && p.gt != null && p.gp >= 12) {
        const ex = C.lgSv + p.gt / 1000, dd = p.sv - ex;
        if (dd >= 0.012) add(0, dd * 300, "luck", `His ${sv3x(p.sv)} save % is well above the ${sv3x(ex)} his last four seasons point to; some of that will likely fade.`);
        else if (dd <= -0.012) add(0, -dd * 300, "luck", `His ${sv3x(p.sv)} save % is well below the ${sv3x(ex)} his last four seasons point to; expect it to come back up.`);
      }
    }
    if (G && p.gt != null && p.gsh >= 700) {
      const l = PL.players.filter((x) => x.grp === "G" && x.gt != null && x.gsh >= 700), r = l.filter((x) => x.gt > p.gt).length + 1;
      if (r <= 6) add(1, 1.3, "gt", `The model rates his saving among the best: ${p.gt > 0 ? "+" : ""}${p.gt.toFixed(1)} goals per 1,000 shots above average, ${ordinal(r)} of ${l.length} goalies with a starter's workload.`);
      else if (r > l.length - 5) add(-1, 1.2, "gt", `The model rates his saving near the bottom: ${p.gt > 0 ? "+" : ""}${p.gt.toFixed(1)} goals per 1,000 shots against average, ${ordinal(r)} of ${l.length} goalies with a starter's workload.`);
    }
    return out;
  }
  function aboutCard(p) {
    const L = signalsOf(p), top = (side, n) => L.filter((x) => x.side === side).sort((a, b) => b.s - a.s).slice(0, n);
    const up = top(1, 3), dn = top(-1, 3), lk = top(0, 1), one = { F: "forward", D: "defenseman", G: "goalie" }[p.grp];
    if (!up.length && !dn.length && !lk.length) return "";
    const para = (h, l, none) => `<p><b>${h}</b> ${l.length ? l.map((x) => x.t).join(" ") : `<span class="muted">${none}</span>`}</p>`;
    return `<h2>What's going well, and what isn't</h2><div class="card small about">${para("Going well.", up, `Nothing stands out above the usual for a ${one}.`)}${para("Not going well.", dn, "Nothing stands out on the downside.")}${lk.length ? para("Luck.", lk, "") : ""}<p class="muted" style="margin:0">Written from his numbers this season and the site's projections, not from scouting. The strongest few of each are shown.</p></div>`;
  }
  /* The same kind of notes for a team: its record and how it has played (share of the expected goals at 5-on-5,
     from where and how every shot came), scoring and keeping goals out, special teams, goaltending against the shots
     faced, shots, faceoffs, luck (points against what its goal differential usually earns, shooting % plus save %),
     the roster's strength from player projections, its best players, the prospect pool and the cap. Each note is
     ranked against the other 31 teams; the page shows the ones that stand out most. */
  function teamSignals(abbr) {
    const out = [], add = (side, st, t) => out.push({ side, s: st, t }), T = TST && TST[abbr], t = team(abbr);
    if (!T || !t || T.gp < 8) return out;
    const all = D.teams.map((x) => ({ a: x.team, x: TST[x.team] })).filter((r) => r.x && r.x.gp >= 8), n = all.length;
    const rk = (f, desc = true) => { const v = f(T); if (v == null || Number.isNaN(v)) return null; return all.filter((r) => { const w = f(r.x); return w != null && (desc ? w > v : w < v); }).length + 1; };
    const ord = (r) => ordinal(r), top = (r) => r != null && r <= 5, bot = (r) => r != null && r > n - 5, gp = T.gp;
    const x5 = (z) => (z.xg && z.xg[0] + z.xg[1] > 0 ? z.xg[0] / (z.xg[0] + z.xg[1]) : null), sh = (z) => (z.sfpg ? z.gf / (z.sfpg * z.gp) : null), sv = (z) => (z.sapg ? 1 - z.ga / (z.sapg * z.gp) : null);
    const ptR = rk((z) => z.ptpct), xR = rk(x5);
    if (top(ptR)) add(1, 2.6 - ptR * 0.2, `One of the league's best records: ${t.w}-${t.l}-${t.otl}, ${pct(T.ptpct, 1)} of the points available, ${ord(ptR)} of ${n}.`);
    if (bot(ptR)) add(-1, 2.6 - (n - ptR) * 0.2, `Near the bottom of the standings: ${t.w}-${t.l}-${t.otl}, ${pct(T.ptpct, 1)} of the points available, ${ord(ptR)} of ${n}.`);
    if (xR != null) {
      const v = x5(T);
      if (xR <= 6) add(1, 2.4 - xR * 0.15, `They control play: ${pct(v, 1)} of the expected goals at 5-on-5 (where and how the shots come from, both ways), ${ord(xR)} in the league.`);
      else if (xR > n - 6) add(-1, 2.4 - (n - xR) * 0.15, `They get outplayed at 5-on-5: ${pct(v, 1)} of the expected goals, ${ord(xR)} in the league.`);
      if (ptR != null && xR - ptR >= 8 && ptR <= 20) add(0, 1.2 + (xR - ptR) / 10, `Their record (${ord(ptR)} in points percentage) is better than their play (${ord(xR)} in expected-goal share): wins like that are hard to keep up.`);
      if (ptR != null && ptR - xR >= 8 && xR <= 20) add(0, 1.2 + (ptR - xR) / 10, `They've played better than their record shows: ${ord(xR)} in expected-goal share, ${ord(ptR)} in points percentage. Results usually catch up.`);
    }
    const gfR = rk((z) => z.gfpg), gaR = rk((z) => z.gapg, false);
    if (top(gfR)) add(1, 1.8 - gfR * 0.1, `They score: ${T.gfpg.toFixed(2)} goals a game, ${ord(gfR)} in the league.`); else if (bot(gfR)) add(-1, 1.8 - (n - gfR) * 0.1, `Goals are hard to come by: ${T.gfpg.toFixed(2)} a game, ${ord(gfR)} in the league.`);
    if (top(gaR)) add(1, 1.8 - gaR * 0.1, `Hard to score on: ${T.gapg.toFixed(2)} goals against a game, ${ord(gaR)} fewest.`); else if (bot(gaR)) add(-1, 1.8 - (n - gaR) * 0.1, `They give up ${T.gapg.toFixed(2)} goals a game, ${ord(gaR)} fewest of ${n}.`);
    const ppR = rk((z) => z.pp), pkR = rk((z) => z.pk);
    if (top(ppR)) add(1, 1.4 - ppR * 0.08, `A dangerous power play: ${pct(T.pp, 1)}, ${ord(ppR)} in the league.`); else if (bot(ppR)) add(-1, 1.4 - (n - ppR) * 0.08, `The power play struggles: ${pct(T.pp, 1)}, ${ord(ppR)} in the league.`);
    if (top(pkR)) add(1, 1.3 - pkR * 0.08, `A strong penalty kill: ${pct(T.pk, 1)}, ${ord(pkR)} in the league.`); else if (bot(pkR)) add(-1, 1.3 - (n - pkR) * 0.08, `The penalty kill leaks: ${pct(T.pk, 1)}, ${ord(pkR)} in the league.`);
    if (T.xg && T.xg[3] > 20) {
      const d = T.xg[3] - T.xg[5], gR = rk((z) => (z.xg && z.xg[3] > 20 ? z.xg[3] - z.xg[5] : null));
      if (d >= 6) add(1, 1.6 + d / 15, `Their goalies have stopped about ${Math.round(d)} more goals than average goaltending would have on the same shots (${ord(gR)} in the league).`);
      else if (d <= -6) add(-1, 1.6 - d / 15, `Their goaltending has let in about ${Math.round(-d)} more goals than average on the same shots (${ord(gR)} in the league).`);
    }
    const sfR = rk((z) => z.sfpg), saR = rk((z) => z.sapg, false);
    if (top(sfR)) add(1, 0.9, `They put pucks on net: ${T.sfpg.toFixed(1)} shots a game, ${ord(sfR)} most.`); else if (bot(sfR)) add(-1, 0.9, `Few shots: ${T.sfpg.toFixed(1)} a game, ${ord(sfR)} in the league.`);
    if (top(saR)) add(1, 0.9, `They keep shots away: ${T.sapg.toFixed(1)} against a game, ${ord(saR)} fewest.`); else if (bot(saR)) add(-1, 0.9, `They give up a lot of shots: ${T.sapg.toFixed(1)} a game, ${ord(saR)} fewest of ${n}.`);
    const foR = rk((z) => z.fo); if (foR === 1 || foR <= 3) add(1, 0.6, `They win the draw: ${pct(T.fo, 1)} of faceoffs, ${ord(foR)} in the league.`); else if (foR > n - 3) add(-1, 0.6, `They lose the draw: ${pct(T.fo, 1)} of faceoffs, ${ord(foR)} in the league.`);
    if (T.xpts != null) { const l = T.pts - T.xpts; if (Math.abs(l) >= 3.5) add(0, Math.abs(l) / 2.5, `They have ${Math.abs(Math.round(l))} points ${l > 0 ? "more" : "fewer"} than teams with their goal differential (${T.gd > 0 ? "+" : ""}${T.gd}) usually have after ${gp} games${l > 0 ? ": close games have gone their way" : ": close games have gone against them"}.`); }
    const a = sh(T), b = sv(T); if (a != null && b != null) { const lsh = all.reduce((q, r) => q + r.x.gf, 0) / Math.max(1, all.reduce((q, r) => q + (r.x.sfpg || 0) * r.x.gp, 0)), pdo = (a + b) * 100; if (Math.abs(pdo - 100) >= 1.6) add(0, Math.abs(pdo - 100) / 1.2, `Their shooting (${pct(a, 1)}) and save % (${sv3x(b)}) add up to ${pdo.toFixed(1)}; the league average is 100, and teams far from it tend to drift back.`); }
    if (T.roster_gd82 != null) { const r = rk((z) => z.roster_gd82); if (r <= 5) add(1, 1.5 - r * 0.1, `On paper the roster is one of the best: ${ord(r)} in projected goal differential per 82 games (${T.roster_gd82 > 0 ? "+" : ""}${Math.round(T.roster_gd82)}).`); else if (r > n - 5) add(-1, 1.5 - (n - r) * 0.1, `On paper the roster is thin: ${ord(r)} in projected goal differential per 82 games (${Math.round(T.roster_gd82)}).`); }
    const tp = teamPlayers(abbr), best = tp.ros.slice().sort((x, y) => (y.rp || 0) - (x.rp || 0)).slice(0, 2).filter((x) => x.rp > 8);
    if (best.length) add(1, 1 + best[0].rp / 20, `Led by ${best.map((x) => `<a href="#/player/${x.id}">${esc(x.name)}</a> (${x.pts != null && x.grp !== "G" ? `${x.pts} points in ${x.gp} games` : x.grp === "G" && x.sv ? `${sv3x(x.sv)} save %` : "the team's best"})`).join(" and ")}.`);
    const pvR = D.teams.map((x) => teamPlayers(x.team).pv).filter((v) => v > tp.pv).length + 1;
    if (pvR <= 5) add(1, 1, `One of the deepest prospect pools: ${ord(pvR)} in prospect value (${fmt1(tp.pv)}).`); else if (pvR > n - 4) add(-1, 0.9, `A thin prospect pool: ${ord(pvR)} in prospect value (${fmt1(tp.pv)}).`);
    if (PL.meta.contracts) { const c = teamCap(abbr); if (c.space < 0.5) add(-1, 0.8, `Little room under the cap: about ${money(Math.max(0, c.space))} this season.`); else if (c.space >= 8) add(1, 0.6, `Room to add: about ${money(c.space)} under the cap.`); }
    return out;
  }
  /* A team's direction (David, Dec 24), for every team on every tab: the same three as GM mode's teams act on (win now
     from 60% playoff odds, rebuilding at 25% or less: modeAt), with what's behind it: the age of its core (its 12 most
     valuable NHL players, weighted by value) against the league's, and its prospects and picks against the other
     teams'. o: playoff odds (this season's, or your game's). */
  let DIRC = null;
  function dirOf(abbr, o) {
    if (!DIRC || DIRC.PL !== PL) { const core = {}, fut = {}; D.teams.forEach((x) => { const tp = teamPlayers(x.team), l = tp.ros.slice().sort((a, b) => b.value - a.value).slice(0, 12), w = l.reduce((a2, p) => a2 + Math.max(0.1, p.value), 0); core[x.team] = l.reduce((a2, p) => a2 + p.age * Math.max(0.1, p.value), 0) / Math.max(0.1, w); fut[x.team] = tp.pv + pickTotal(x); }); const ages = Object.values(core); DIRC = { PL, core, fut, avg: ages.reduce((a2, v) => a2 + v, 0) / ages.length }; }
    const k = modeAt(o), age = DIRC.core[abbr] || DIRC.avg, old = age - DIRC.avg, fr = rankIn(Object.values(DIRC.fut), DIRC.fut[abbr] || 0), ar = rankIn(Object.values(DIRC.core), age);
    const label = k === "win" ? (o >= 0.9 ? "Contender" : "Win now") : k === "reb" ? (fr <= 5 && old <= 0 ? "Rebuilding, on the way up" : old >= 1 ? "Rebuilding, aging roster" : "Rebuilding") : old >= 1 && o < 0.45 ? "Retooling" : "In between";
    const note = k === "win" && old >= 1.2 ? "the window may be closing: an old core" : k === "win" && old <= -1 ? "a young core" : "";
    return { k, label, why: `${pct(o)} playoff odds · core ${age.toFixed(1)} years old (${ordinal(ar)} oldest) · prospects and picks ${ordinal(fr)}${note ? ` · ${note}` : ""}` };
  }
  const dirTag = (d) => `<span class="dtag ${d.k}">${esc(d.label)}</span>`;
  function teamAbout(abbr) {
    const L = teamSignals(abbr), pick = (side, k) => L.filter((x) => x.side === side).sort((a, b) => b.s - a.s).slice(0, k);
    const up = pick(1, 4), dn = pick(-1, 4), lk = pick(0, 2);
    if (!up.length && !dn.length && !lk.length) return "";
    const para = (h, l, none) => `<p><b>${h}</b> ${l.length ? l.map((x) => x.t).join(" ") : `<span class="muted">${none}</span>`}</p>`;
    return `<h2>What's going well, and what isn't</h2><div class="card small about">${para("Going well.", up, "Nothing stands out above the league's usual.")}${para("Not going well.", dn, "Nothing stands out on the downside.")}${lk.length ? para("Luck.", lk, "") : ""}<p class="muted" style="margin-bottom:0">Written from the numbers: each is ranked against the other teams. The method is on the Method page.</p></div>`;
  }
  // a short reason for a player in one of the Insights lists (dir: -1 flattered, 1 underrated, 0 luck)
  function whyText(p, dir) {
    const L = signalsOf(p), lead = L.find((x) => x.k === (dir === 0 ? "luck" : p.grp === "G" ? "gsax" : "box") && (dir === 0 || x.side === dir));
    const rest = L.filter((x) => x !== lead && !["value", "contract", "age", "start", "gt"].includes(x.k) && (dir === 0 ? x.side !== 0 : x.side === dir || (x.side === 0 && x.k === "luck"))).sort((a, b) => b.s - a.s).slice(0, 2);
    return [lead].concat(rest).filter(Boolean).map((x) => x.t).join(" ") || "Nothing else in his numbers stands out beyond the ranks shown.";
  }

  /* ---- Compare players: up to four side by side (the most asked-for feature in ZenGM's games). The list is kept in
     the browser, one for the real tabs and one for GM mode; the best number in each row is in bold. ---- */
  const CMP_KEY = (gm) => (gm ? "nhl-cmp-gm" : "nhl-cmp");
  const cmpGet = (gm) => { try { return (JSON.parse(localStorage.getItem(CMP_KEY(gm)) || "[]") || []).map(Number).filter((x) => PBY[x]).slice(-4); } catch (e) { return []; } };
  const cmpSet = (gm, l) => { try { localStorage.setItem(CMP_KEY(gm), JSON.stringify([...new Set(l)].slice(-4))); } catch (e) {} };
  const cmpBtn = (p, gm) => `<button class="more" data-cmp="${p.id}" data-cmpgm="${gm ? 1 : 0}">Compare with others</button>`;
  const wireCmpBtns = () => app.querySelectorAll("[data-cmp]").forEach((b) => { b.onclick = () => { const gm = b.dataset.cmpgm === "1", id = +b.dataset.cmp; cmpSet(gm, cmpGet(gm).filter((x) => x !== id).concat(id)); location.hash = gm ? "#/gm/compare" : "#/compare"; }; });
  // rows: [label, (p) => [shown html, number for "best", higher is better?]]
  function cmpRows(X) {                            // X: { A, W, z, t } in GM mode, null on the real tabs
    const st = (p) => (X ? X.z && X.z.S[p.id] : null), tm = (p) => (X ? X.W.teamOf[p.id] || p.team : p.team), aavOf = (p) => (X && X.W.signed[p.id] ? X.W.signed[p.id].aav : p.aav);
    const line = (p) => { if (X) { const q = st(p); if (!q || !q.gp) return ["–"]; return p.grp === "G" ? [`${q.w}-${q.l}-${q.otl} · ${svOf(q)}`, q.sa ? 1 - q.ga / q.sa : null] : [`${q.g} G, ${q.a} A, ${q.g + q.a} P in ${q.gp}`, (q.g + q.a) / q.gp * 82]; }
      if (!p.gp) return ["–"]; return p.grp === "G" ? [`${p.w}-${p.l}-${p.otl} · ${p.sv != null ? p.sv.toFixed(3).replace(/^0/, "") : "–"}`, p.sv] : [`${p.g} G, ${p.a} A, ${p.pts} P in ${p.gp}`, p.pts / p.gp * 82]; };
    const proj = (p) => `<div class="cmpbars">${[0, 1, 2, 3, 4].map((n) => { const v = p.s[n] || 0; return `<span title="${seasonLabel(YR() + n)}: ${fmt1(v)}"><i style="height:${Math.max(2, Math.min(100, v / 15 * 100))}%"></i></span>`; }).join("")}</div><span class="muted">${[0, 1, 2, 3, 4].map((n) => fmt1(p.s[n] || 0)).join(" · ")}</span>`;
    const clause = (p) => { const c = clauseOf(p, X ? X.A : null); return c ? `${c.k}${c.k === "M-NTC" && c.n ? ` (${c.n})` : ""}${c.on ? "" : " (later)"}` : "none"; };
    return [
      ["Team", (p) => [`${tm(p) ? esc(tm(p)) : "unsigned"}${p.status === "prospect" ? " (prospect)" : p.farm || p.status === "other" ? " (minors)" : ""}`]],
      ["Position, age", (p) => [`${posOf(p)}, ${Math.floor(p.age)}`]],
      ["Type", (p) => [p.grp === "G" ? "goalie" : (tagOf(p) || "").trim() || "–"]],
      ["Trade value", (p) => { const v = X && D.rv >= 17 && D !== SITE_D ? p.value - clCost(p, "bal") : p.value; return [`<b>${fmt1(v)}</b>`, v, 1]; }],
      ["On the ice", (p) => (X ? [`${sgn(rpLive(p))} goals per 82`, rpLive(p), 1] : p.pvalue != null ? [`${fmt1(p.pvalue)} on-ice value`, p.pvalue, 1] : ["–"])],
      ["This season", (p) => { const [h, v] = line(p); return [h, v, 1]; }],
      ["Next five seasons", (p) => [proj(p), p.s.slice(0, 5).reduce((a, v, n) => a + (v || 0) * Math.pow(0.9, n), 0), 1]],
      ["Cap hit", (p) => { const a = aavOf(p); return a == null ? ["–"] : [`${money(a)}${p.elc ? " (entry-level)" : ""}${p.exp ? `, through ${p.exp - 1}–${String(p.exp).slice(2)}` : ""}`]; }],
      ["Fair cap hit", (p) => (p.fair != null ? [money(p.fair)] : ["–"])],
      ...(X ? [] : [["Contract grade", (p) => [p.cgrade || "–"]]]),
      ["Then", (p) => [p.exp ? p.fa || "free agent" : "–"]],
      ["Trade protection", (p) => [clause(p)]],
      ["Traits", (p) => [traitText(traitsOf(p)) || "–"]],
    ];
  }
  function cmpHtml(ids, X, base, quick) {           // quick: players to add with one tap (your watch list in GM mode)
    const ps = ids.map((id) => PBY[id]).filter(Boolean), rows = cmpRows(X), link = (p) => (X ? gmp(p) : `<a href="#/player/${p.id}">${esc(p.name)}</a>`);
    const opts = PL.players.filter((p) => p.status !== "other" || p.cgp > 0).slice().sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 1200).map((p) => `<option value="${esc(`${p.name} (${(X ? X.W.teamOf[p.id] : null) || p.team || "FA"})`)}"></option>`).join("");
    const body = ps.length ? `<div class="tablewrap"><table class="cmp"><thead><tr><th class="l sticky1"></th>${ps.map((p) => `<th class="l">${link(p)} <button class="linkbtn" data-cmpx="${p.id}" aria-label="Remove ${esc(p.name)}">✕</button></th>`).join("")}</tr></thead><tbody>${rows.map(([l, f]) => { const cells = ps.map(f), nums = cells.map((x) => (x[2] && x[1] != null && isFinite(x[1]) ? x[1] : null)), grp = (i) => (l === "This season" || l === "On the ice" ? ps[i].grp === "G" : 0), best = (i) => { const o = nums.filter((v, j) => v != null && grp(j) === grp(i)); return o.length > 1 && nums[i] === Math.max(...o); }; return `<tr><td class="l sticky1"><b>${l}</b></td>${cells.map((x, i) => `<td class="l${nums[i] != null && best(i) ? " cmpbest" : ""}">${x[0]}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>` : `<p class="small">Add a player below, or tap "Compare with others" on any player's page.</p>`;
    return `${base}<h1>Compare players</h1><p class="lede">Up to four players side by side${X ? " in your game" : ""}. The best of them in each row is highlighted. "Next five seasons" is projected point shares above a call-up, by season.</p>
      ${body}<div class="controls" style="margin-top:10px"><input class="search" list="cmpl" id="cmpadd" placeholder="Add a player: type a name" aria-label="Add a player to compare"><datalist id="cmpl">${opts}</datalist>${ps.length ? ` <button class="more" id="cmpclr">Clear</button>` : ""}</div>${quick && quick.length ? `<p class="small" style="margin:6px 0 0">From your watch list: ${quick.filter((p) => !ids.includes(p.id)).map((p) => `<button class="chipbtn" data-cmpw="${p.id}">${esc(p.name)}</button>`).join(" ") || "all added"}</p>` : ""}`;
  }
  function wireCmp(gm, X) {
    const add = document.getElementById("cmpadd"), names = new Map(PL.players.map((p) => [`${p.name} (${(X ? X.W.teamOf[p.id] : null) || p.team || "FA"})`, p.id]));
    const redraw = () => (gm ? renderGM() : renderCompare());
    if (add) add.onchange = () => { const id = names.get(add.value) || (PL.players.find((p) => p.name.toLowerCase() === add.value.trim().toLowerCase()) || {}).id; if (id) { cmpSet(gm, cmpGet(gm).filter((x) => x !== id).concat(id)); redraw(); } };
    app.querySelectorAll("[data-cmpx]").forEach((b) => { b.onclick = () => { cmpSet(gm, cmpGet(gm).filter((x) => x !== +b.dataset.cmpx)); redraw(); }; });
    const clr = document.getElementById("cmpclr"); if (clr) clr.onclick = () => { cmpSet(gm, []); redraw(); };
    app.querySelectorAll("[data-cmpw]").forEach((b) => { b.onclick = () => { cmpSet(gm, cmpGet(gm).concat(+b.dataset.cmpw)); redraw(); }; });
  }
  /* Most similar players right now (like the similarity scores on Hockey-Reference): same position group, closest by
     age, trade value, next season's projection and scoring rate (or save % for goalies), each measured in its spread
     across the league; a different player type adds a little distance. */
  let SIMC = null;
  function similarOf(p, n = 3) {
    if (!p || p.grp == null || !p.s) return [];
    if (!SIMC || SIMC.PL !== PL) SIMC = { PL, sd: {} };
    const pool = PL.players.filter((q) => q.grp === p.grp && q.id !== p.id && (q.status === "roster" || q.status === "other") && (q.cgp || 0) >= 40 && q.s && q.value != null);
    const rate = (q) => (q.grp === "G" ? (q.sv != null && q.gp >= 5 ? q.sv : 0.9) : q.gp >= 10 ? (q.pts || 0) / q.gp * 82 : (q.cgp ? (q.cp || 0) / q.cgp * 82 : 0)), f = (q) => [q.age, q.value, q.s[1] || 0, rate(q)];
    const key = p.grp; if (!SIMC.sd[key]) { const xs = pool.map(f); SIMC.sd[key] = [0, 1, 2, 3].map((k) => { const m = xs.reduce((a, x) => a + x[k], 0) / Math.max(1, xs.length); return Math.max(1e-6, Math.sqrt(xs.reduce((a, x) => a + (x[k] - m) ** 2, 0) / Math.max(1, xs.length))); }); }
    const sd = SIMC.sd[key], fp = f(p), w = [1.2, 1.5, 1, p.grp === "G" ? 0.6 : 1], st = styleOf(p);
    return pool.map((q) => { const fq = f(q); let d = fq.reduce((a, v, k) => a + w[k] * ((v - fp[k]) / sd[k]) ** 2, 0); const sq = styleOf(q); if (st && sq && st.t !== sq.t) d += 0.35; return [d, q]; }).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
  }
  function similarCard(p, gm, tm) {
    const l = similarOf(p); if (!l.length) return "";
    const link = (q) => (gm ? gmp(q) : `<a href="#/player/${q.id}">${esc(q.name)}</a>`);
    return `<div class="card small"><b>Most similar players right now:</b> ${l.map((q) => `${link(q)}${tagOf(q)} <span class="muted">(${esc((tm ? tm(q) : q.team) || "FA")}, ${Math.floor(q.age)}, value ${fmt1(q.value)})</span>`).join(", ")}. <a href="${gm ? "#/gm/compare" : "#/compare"}" data-simcmp="${[p.id].concat(l.map((q) => q.id)).join(",")}" data-simgm="${gm ? 1 : 0}">Compare all four</a><div class="muted" style="margin-top:4px">Closest by age, trade value, next season's projection and ${p.grp === "G" ? "save percentage" : "scoring rate"}.</div></div>`;
  }
  const wireSim = () => app.querySelectorAll("[data-simcmp]").forEach((a) => { a.onclick = () => { cmpSet(a.dataset.simgm === "1", a.dataset.simcmp.split(",").map(Number)); }; });
  function renderCompare() {
    setTab("players");
    const q = (location.hash.split("?")[1] || "").match(/p=([\d,]+)/); if (q) { cmpSet(false, q[1].split(",").map(Number)); history.replaceState(null, "", "#/compare"); }
    app.innerHTML = cmpHtml(cmpGet(false), null, `<a class="back" href="javascript:history.back()">← Back</a>`); wireCmp(false, null);
  }
  function gmCompare(c) {
    const X = { A: c.A, W: c.W, z: c.z, t: c.t };
    return { html: cmpHtml(cmpGet(true), X, `<a class="back" href="javascript:history.back()">← Back</a>`, (c.g.watch || []).map((id) => PBY[id]).filter(Boolean)), wire: () => wireCmp(true, X) };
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
      <p class="lede">${posOf(p)}${p.hand ? `, ${handText(p)}` : ""} · age ${fmt1(p.age)} · ${p.status === "fa" ? `<b>Unsigned free agent</b> (last played for ${esc(p.last_team || "?")} in ${seasonLabel(Math.floor((p.last_season || 20252026) / 10000))})` : `<a href="#/team/${p.team}">${esc(t ? t.name : p.team)}</a>`}${p.status === "prospect" ? " (prospect)" : ""} · Drafted: ${dr}</p>
      <div class="stats">
        <div class="stat"><div class="k">Trade value</div><div class="v">${fmt1(p.value)}</div><div class="s">${p.pvalue != null ? `on-ice ${fmt1(p.pvalue)}${p.sqv != null ? ` (${sqLine(p)})` : ""}, contract & term ${p.cval > 0 ? "+" : ""}${fmt1(p.cval)} · ` : ""}${p.rank ? `${ordinal(p.rank)} of ${PL.players.filter((x) => x.status !== "other" && x.status !== "fa").length} in the NHL` : p.status === "fa" ? "if signed now" : "not ranked (minors/injured)"}</div></div>
        <div class="stat"><div class="k">Equal to</div><div class="v" style="font-size:16px;line-height:1.3">${pickEquiv(p.value)}</div><div class="s">in trade value</div></div>
        <div class="stat"><div class="k">This season</div><div class="v">${fmt1(p.ps)}</div><div class="s">point shares in ${p.gp} GP${p.grp !== "G" && p.gp ? ` · ${p.g}G ${p.a}A ${p.pts}P · ${signed(p.pm)} · ${mmss(p.toi)} TOI` : p.grp === "G" && p.gp ? ` · ${p.w}-${p.l}-${p.otl} · ${p.sv != null ? p.sv.toFixed(3).replace(/^0/, "") : "–"} · ${p.gaa != null ? p.gaa.toFixed(2) : "–"} GAA` : ""}</div></div>
        <div class="stat"><div class="k">Last season</div><div class="v">${fmt1(p.ps_last)}</div><div class="s">point shares in ${p.gp_last} GP</div></div>
        <div class="stat"><div class="k">Career (NHL)</div><div class="v">${fmt1(p.cps)}</div><div class="s">point shares · ${p.cgp} GP${p.grp !== "G" ? ` · ${p.cg}G ${p.ca}A ${p.cp}P` : ` · ${p.cw} wins`}</div></div>
        <div class="stat"><div class="k">Rest of career</div><div class="v">${fmt1(p.total)}</div><div class="s">expected point shares above replacement, no discount</div></div>
      </div>
      ${profileCard(p)}
      <div class="card">
        <div class="muted small">Projected point shares above replacement by season (84-game seasons)</div>
        <div class="chart">${projChart(p)}</div>
        <details class="tableview"><summary>Show as table</summary>
          <div class="tablewrap"><table><thead><tr><th class="l">Season</th><th>Projected PS</th></tr></thead><tbody>
          ${[0, 1, 2, 3, 4, 5].map((i) => `<tr><td class="l">${i === 0 ? "Rest of 2026–27" : seasonLabel(2026 + i)}</td><td class="num">${fmt1(p.s[i] || 0)}</td></tr>`).join("")}
          </tbody></table></div></details>
      </div>
      ${p.grp === "G" && p.gt != null ? `<div class="card small">Goalie value = shots he'll face × saves above a call-up goalie. His projected save % is <b>${p.gt > 0 ? "+" : ""}${p.gt.toFixed(1)}</b> goals per 1,000 shots above league average (a call-up is about −${p.grep.toFixed(1)}), and he projects to face about <b>${p.gsh.toLocaleString()}</b> shots in 2027–28. Save % is pulled toward average because it swings a lot from season to season, and older goalies are projected to slip a little each year.${GC() < 1 ? ` Goalies' projected point shares then count ${GC()} next to a skater's: tested on 18 seasons of team results, a goalie's projection predicts only about that share of what a skater's does (see Method). His fair cap hit is still what teams pay for goalies like him.` : ""}${p.xga && p.xga[2] >= 50 ? ` This season: ${p.xga[1]} goals allowed on ${p.xga[2].toLocaleString()} unblocked shots, about ${Math.round(p.xga[0])} expected from where and how they were shot (${p.xga[0] - p.xga[1] >= 0 ? "+" : "−"}${Math.abs(p.xga[0] - p.xga[1]).toFixed(1)} saved above expected).` : ""}</div>` : ""}
      ${playerRanks(p)}
      <div id="career" data-id="${p.id}"></div>
      ${shotCard(p)}
      ${contractCard(p)}
      <h2>Value to different teams</h2>
      <div class="stats">
        ${Object.entries(MODES).map(([k, m]) => `<div class="stat"><div class="k">${m.label}</div><div class="v">${fmt1(pVal(p, k))}</div><div class="s">${k === "bal" ? "standard value" : k === "win" ? "this season and next count most" : "future counts most"}</div></div>`).join("")}
      </div>
      ${p.status === "fa" ? `<p><a class="btn" href="#/sign?p=${p.id}">Try a contract for him</a> <a class="btn" href="#/fa">All free agents</a> ${cmpBtn(p, false)}</p>` : `<p><a class="btn" href="#/trade?a=${p.team}&ga=p${p.id}">Put ${esc(p.name)} in a trade</a> <a class="btn" href="#/finder?t=p${p.id}&o=${p.team}">Find fair trades for him</a> ${cmpBtn(p, false)}</p>`}
      ${aboutCard(p)}${similarCard(p, false)}
      <p class="small muted">Based on ${basis}. Projections include the chance he gets hurt, plays less or leaves the NHL, so they fall off with age. Seasons beyond 2031–32 are counted in the value but not shown.</p>`;
    putCareer(p, realNow(p)); wireCmpBtns(); wireSim(); window.scrollTo(0, 0);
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
  const MID = () => YR() === 2026 && !D.start;      // part of the season has really been played (false for a game begun on opening night)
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
      s += `<g class="axis"><text x="${cx}" y="${H - 10}" text-anchor="middle">${n === 0 && MID() ? (W < 500 ? "Rest" : "Rest 26–27") : (W < 500 ? "'" + String(YR() - 2000 + n) : String(YR() - 2000 + n) + "–" + String(YR() - 1999 + n))}</text></g>`;
    }
    s += "</svg>";
    const key = (col, name, arr) => `<span style="display:inline-flex;align-items:center;gap:6px;margin-right:14px"><i style="width:12px;height:12px;border-radius:3px;background:${col};display:inline-block"></i>${esc(name)} gets (${fmt1(arr.reduce((a, b) => a + b, 0))} total)</span>`;
    return `<div class="small" style="margin:4px 0 6px">${key("var(--s1)", team(TS.a).name, getsA)}${key("var(--s2)", team(TS.b).name, getsB)}</div><div class="chart">${s}</div>
      <details class="tableview"><summary>Show as table</summary><div class="tablewrap"><table><thead><tr><th class="l">Season</th><th>${esc(TS.a)} gets</th><th>${esc(TS.b)} gets</th></tr></thead><tbody>
      ${getsA.map((v, n) => `<tr><td class="l">${n === 0 && MID() ? "Rest of 2026–27" : seasonLabel(YR() + n)}</td><td class="num">${fmt1(v)}</td><td class="num">${fmt1(getsB[n])}</td></tr>`).join("")}</tbody></table></div></details>`;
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
    const root = gmLoad(); if (root.team) gmv.open = 1; if (root.start && !gmData(root)) { location.hash = "#/gm"; return; } openSeason(root, root.more.length + 1);
    const g = activeSeason(root), over = g.team && within(gmData(g), () => gmNow(g).over);
    if (!g.team || (over && hidden(g))) { location.hash = "#/gm"; return; }
    let c = null;
    within(gmData(g), () => {
      const n = gmNow(g); c = { g: root, A: g, t: g.team, ...n, segs: stopDays().length + 1, phase: over ? "summer" : "season" }; c.z = statsOf(g, n.run); c.me = c.z && c.z.T[c.t]; c.room = roomWith(teamCap(c.t).space - (n.W.capDelta[c.t] || 0), over ? 0 : reliefOf(g, n.W, c.t, n.pos)); c.head = gmHead(c, "trades");
      c.mode = myMode(root, n.run ? (over ? n.run.R.made[D.teams.findIndex((x) => x.team === c.t)] : n.run.odds[c.t]) : team(c.t).playoff_prob);
      within(over ? summerBundle(g) : gmBundle(g), () => renderTradeIn(g, c));
    });
  }
  function renderTradeIn(gm, gc) {
    setTab(gm ? "gm" : "trade"); if (gm) document.body.classList.add("ingame");
    const hasQ = location.hash.includes("?");
    if (TS && !!TS.gm !== !!gm) { const x = TS; TS = TSO; TSO = x; }
    if (!TS) TS = tradeFromHash();
    else if (hasQ) { const fresh = tradeFromHash(); if (fresh.a !== TS.a || fresh.b !== TS.b || fresh.ga.join() !== TS.ga.join() || fresh.gb.join() !== TS.gb.join() || fresh.ma !== TS.ma || fresh.mb !== TS.mb) TS = fresh; }
    TS.gm = !!gm;
    if (gm && TS.a !== gm.team) Object.assign(TS, { a: gm.team, ga: [], ma: gc.mode, b: TS.b === gm.team ? null : TS.b });
    if (gm) [["a", "ga"], ["b", "gb"]].forEach(([k, gk]) => { if (TS[k]) TS[gk] = TS[gk].filter((c) => assetById(TS[k], c)); });       // pieces that have since moved drop out
    if (gm || !hasQ) setTradeHash();          // plain tab link: keep the trade in progress
    const teamsSorted = D.teams.slice().sort((x, y) => cmp(x.name, y.name)), modeOf = Object.fromEntries(D.teams.map((x) => [x.team, autoMode(x.team)]));
    if (gm && TS.b && TS.mb !== modeOf[TS.b]) { TS.mb = modeOf[TS.b]; setTradeHash(); }                     // in your game the other team picks its own direction
    // cap room this season and the next two: cap less everyone signed, buyouts and salary kept
    const hitIn = (p, y) => (y === YR() ? p.aav || 0 : p.exp && y < p.exp ? p.aav || 0 : p.ext && y >= p.exp && y < p.ext[2] ? p.ext[0] || 0 : 0);
    const roomOf = {}, capBox = (key) => {
      if (!PL.meta.contracts) return "";
      const me = TS[key], gives = TS["g" + key], gets = TS[key === "a" ? "gb" : "ga"], pl = (cs) => cs.filter((c) => c[0] === "p").map((c) => [PBY[+c.slice(1)], (TS.ret || {})[c] || 0]).filter(([p]) => p), yrs = [0, 1, 2].map((n) => YR() + n);
      const kept = (y) => (gm && gc.phase !== "summer" ? Object.entries(gc.W.retained).reduce((a, [id, r]) => { const p = PBY[id]; return a + (r.by === me && p && p.exp > y ? p.aav / (1 - r.pct / 100) * r.pct / 100 : 0); }, 0) : 0);
      const now = yrs.map((y, n) => (n === 0 ? teamCap(me).space : capIn(y) - PL.players.filter((p) => p.team === me && (p.status === "roster" || p.status === "other")).reduce((a, p) => a + hitIn(p, y), 0) - deadIn(me, y) - (((D.owed || {})[me] || {})[y] || 0) - kept(y)));
      const out = yrs.map((y) => pl(gives).reduce((a, [p, r]) => a + hitIn(p, y) * (1 - r / 100), 0)), inn = yrs.map((y) => pl(gets).reduce((a, [p, r]) => a + hitIn(p, y) * (1 - r / 100), 0)), after = now.map((v, n) => v + out[n] - inn[n]), moving = gives.length || TS[key === "a" ? "gb" : "ga"].length;
      roomOf[key] = [now[0], after[0]];
      const td = (v, b) => `<td class="num${v < 0 ? " loss" : ""}">${b ? "<b>" : ""}${money(v)}${b ? "</b>" : ""}</td>`;
      return `<div class="capbox"><table data-noenh><thead><tr><th class="l">Cap room</th>${yrs.map((y) => `<th>${seasonLabel(y).slice(2)}</th>`).join("")}</tr></thead><tbody><tr><td class="l">${moving ? "Now" : "Today"}</td>${now.map((v) => td(v)).join("")}</tr>${moving ? `<tr><td class="l">Salary out</td>${out.map((v) => `<td class="num">${v ? "+" + money(v) : "–"}</td>`).join("")}</tr><tr><td class="l">Salary in</td>${inn.map((v) => `<td class="num">${v ? "−" + money(v) : "–"}</td>`).join("")}</tr><tr><td class="l"><b>After</b></td>${after.map((v) => td(v, 1)).join("")}</tr>` : ""}</tbody></table>${moving && after[0] < 0 ? `<div class="small loss"><b>${money(-after[0])} over the cap this season.</b></div>` : ""}</div>`;
    };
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
        <label class="small muted" for="sel${key}">${gm ? (key === "a" ? "You" : "Trading with") : key === "a" ? "Team 1" : "Team 2"}</label>
        <select class="search wide" id="sel${key}" data-team="${key}" ${gm && key === "a" ? "disabled" : ""}><option value="">Choose a team</option>${opts}</select>
        ${abbr ? `${gm && key === "b" ? `<div class="small">They're trading as a <b>${{ win: "win-now", bal: "balanced", reb: "rebuilding" }[mode]}</b> team: ${gc.phase === "summer" ? "by the strength of next season's roster" : `${pctSmart(team(abbr).playoff_prob)} to make the playoffs`}.</div>` : `${gm ? `<div class="small muted" style="margin-bottom:4px">Your direction</div>` : ""}<div class="seg modeseg" role="group" aria-label="Team type">${Object.entries(MODES).map(([k, m]) => `<button data-mode="${key}" data-m="${k}" aria-pressed="${mode === k}">${m.short}</button>`).join("")}</div>`}
        ${capBox(key)}
        <div class="small muted" style="margin:6px 0 8px">${esc(team(abbr).name)} sends:</div>
        <div class="chips">${assets.map((x) => `<span class="chip"><span><b>${x.kind === "p" && PBY[+x.id] ? `<a href="${gm ? "#/gm/p/" : "#/player/"}${x.id}">${esc(x.label)}</a>` : esc(x.label)}</b>${x.kind === "p" && PBY[+x.id] ? tagOf(PBY[+x.id]) + (gm && D.rv >= 16 && gc.A ? clauseTag(PBY[+x.id], gc.A) : "") : ""}<small>${esc(x.sub)} · ${fmt1(x.val("bal"))}${gm && key === "b" && x.kind === "p" && PBY[+x.id] && fitNow(gc, PBY[+x.id]) ? ` · for you: ${fitNow(gc, PBY[+x.id])}` : ""}</small></span>${x.kind === "p" && PBY[+x.id].aav != null && PBY[+x.id].yl ? `<select class="retsel" data-ret="${x.kind + x.id}" aria-label="Salary retained by ${esc(team(abbr).name)}" title="Share of his cap hit ${esc(team(abbr).name)} keeps paying"><option value="0">No retention</option>${[25, 50].map((r) => `<option value="${r}" ${x.ret === r ? "selected" : ""}>Retain ${r}%</option>`).join("")}</select>` : ""}<button aria-label="Remove ${esc(x.label)}" data-rm="${key}" data-code="${x.kind + x.id}">×</button></span>`).join("") || `<span class="muted small">Nothing yet.</span>`}</div>
        ${TS.open === key ? picker : `<button class="more" data-open="${key}">+ Add player or pick</button>`}` : ""}
      </div>`;
    };
    if (TS.a) capBox("a"); if (TS.b) capBox("b");
    let result = "";
    if (TS.a && TS.b && (TS.ga.length || TS.gb.length)) {
      const res = (me, them) => {
        const mode = TS["m" + me];
        const gives = sideSum(TS[me], TS["g" + me], mode), gets = sideSum(TS[them], TS["g" + them], mode);
        return { gives, gets, g: grade(gets, gives), mode };
      };
      const ra = res("a", "b"), rb = res("b", "a");
      const summer = gm && gc.phase === "summer", no = gm ? dealProblems({ them: TS.b, gives: TS.gb, gets: TS.ga, vg: rb.gives, vt: rb.gets, before: (roomOf.b || [0])[0], after: (roomOf.b || [0, 0])[1], summer }) : [], mineOver = gm && roomOf.a && roomOf.a[1] < -1e-6 && roomOf.a[1] < roomOf.a[0] - 1e-6 && !(summer && roomOf.a[1] > -0.1 * capIn(YR()));
      if (mineOver) no.push(`You'd be ${money(-roomOf.a[1])} over the cap${summer ? ", past the 10% the league allows in the summer" : ""}.`);
      if (gm && D.rv >= 16 && gc.A) { const w = clauseBlock(gc.A, TS.ga, TS.b) || clauseBlock(gc.A, TS.gb, TS.a); if (w) no.push(w); }
      // protected players who'd agree to this move, said out loud so it doesn't look like the clause was ignored (David, Dec 24: Hronek's NMC)
      const waive = gm && D.rv >= 16 && gc.A ? [[TS.ga, TS.b], [TS.gb, TS.a]].flatMap(([cs, dest]) => cs.filter((x) => x[0] === "p" && PBY[+x.slice(1)]).map((x) => { const p = PBY[+x.slice(1)], r = clauseOk(gc.A, p, dest); return r.ok && r.c && r.c.on ? `${esc(p.name)} has a ${CL_NAME[r.c.k].toLowerCase()}${r.ask ? ` and agrees to go to ${esc(tname(dest))} (players say yes to contenders more often than to rebuilding teams; one answer a season for each team)` : `, but ${esc(tname(dest))} aren't on his list`}.` : ""; })).filter(Boolean) : [];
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
        ${cbaChecks()}
        ${gm ? `<div class="small" style="margin-top:10px"><b>Would ${esc(team(TS.b).name)} do it?</b> ${no.length ? `No.</div><ul class="alist small nodeal">${no.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "Yes, it makes sense for them.</div>"}` : ""}
        ${gm ? "" : tradeOdds()}
        ${gm ? (() => { const none = gmWorld({ moves: [] }), after = gmWorld({ moves: [{ type: "trade", a: TS.a, b: TS.b, ga: TS.ga, gb: TS.gb, ret: TS.ret || {} }] }), x = { ...gc, A: gc.phase === "summer" ? { team: gc.t } : gc.A, pos: gc.phase === "summer" ? 0 : gc.pos }; return `<h3>Lines before and after</h3>${beforeAfter(x, TS.a, none, after)}${beforeAfter(x, TS.b, none, after)}`; })() : ""}
        ${even}
        <h3 style="margin:16px 0 2px">What each team gets, season by season</h3>
        <div class="small muted">Expected point shares above replacement each season, with contracts and free-agency risk counted (before the quality-over-quantity adjustment). A win-now team weights the left side most; a rebuilding team, the right.</div>
        ${tradeChart()}
        ${waive.length ? `<p class="small muted" style="margin:10px 0 0">${waive.join(" ")}</p>` : ""}${((n) => (n != null && n < 18 ? `<p class="small" style="margin:8px 0 0"><b class="loss">You'd have ${n} skaters on your NHL roster.</b> A team dresses 18, so you'd have to call up ${18 - n} (or sign free agents) before you play on.</p>` : ""))(gm && gc.W && gc.phase === "season" ? (() => { const W = gc.W, sk = (p) => p && p.grp && p.grp !== "G" && p.status === "roster" && !isFarm(W, p), mine = PL.players.filter((p) => (W.teamOf[p.id] || p.team) === TS.a && sk(p)).length, out = TS.ga.filter((x) => x[0] === "p" && sk(PBY[+x.slice(1)])).length, inn = TS.gb.filter((x) => x[0] === "p" && sk(PBY[+x.slice(1)])).length; return mine - out + inn; })() : null)}
        <p style="margin:12px 0 0">${gm ? `<button class="btn" id="togm" ${no.length ? "disabled" : ""}>${no.length ? "They'd say no" : "Make this trade"}</button>${!no.length && ra.g.r < -0.15 ? ` <span class="small loss">It's a ${ra.g.r < -0.3 ? "big " : ""}loss for you.</span>` : ""}` : `<button class="more" id="share">Copy link to this trade</button>`} <span class="small muted" id="shared"></span></p>
      </div>`;
    }
    app.innerHTML = `
      ${gm ? gc.head : ""}
      <h1>${gm && gc.phase === "summer" ? `Build a trade for ${gmLabel()}` : "Build a trade"}</h1>
      ${gm ? `<p class="lede">${gc.phase === "summer" ? "Rosters, cap hits and picks are as they stand this summer, values from next season on. " : ""}Pick a team and what each side sends. They say yes when it makes sense for them, and tell you why when it doesn't.</p>` : `<p class="lede">Pick two teams and what each one sends. Each team's side is graded with its own team type: a contender counts this season and next the most, a rebuilding team counts the future most, so both teams can come out ahead. Cap hits come from team announcements, reports and Wikipedia, and some are estimated, so the cap check is a guide, not the league's official number. A team can keep up to 50% of a traded player's cap hit (retained salary): the receiving team gets a cheaper contract and the sending team keeps paying, so the player is worth more in the trade by what that money buys. The CBA check covers retention limits and the 23-man roster, and the result shows how each team's playoff chances change this season.</p>`}
      <div class="tgrid">${side("a")}${side("b")}</div>
      ${result}
      <p class="small muted">Quality over quantity: on each side the best piece counts in full, the 2nd 80%, the 3rd 65%, the 4th 45%, the 5th 25%, the 6th 10% and the rest nothing, so a pile of small pieces can't add up to a star. Grades compare what a team gets with what it gives, in its own team-type value, as a share of the bigger side plus 10: within ±5% is Fair (B); +5% Slight win (B+), +15% Win (A), +30% Big win (A+), and the same steps down to F.</p>`;

    app.querySelectorAll("select[data-team]").forEach((el) => el.onchange = () => {
      const k = el.dataset.team; TS[k] = el.value || null; TS["g" + k] = []; TS["m" + k] = TS[k] ? modeOf[TS[k]] : "bal"; TS.open = null; setTradeHash(); renderTrade();
    });
    app.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => { TS["m" + b.dataset.mode] = b.dataset.m; setTradeHash(); renderTrade(); });
    app.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => { TS.open = b.dataset.open; TS.q = ""; renderTrade(); const i = app.querySelector("#pq"); if (i) i.focus(); });
    app.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => { TS.open = null; renderTrade(); });
    app.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => { const k = b.dataset.add; TS["g" + k].push(b.dataset.code); setTradeHash(); renderTrade(); });
    const tg = document.getElementById("togm");
    if (tg) tg.onclick = () => { const wn = whereNew(TS.gb.filter((x) => x[0] === "p").map((x) => +x.slice(1))); if (gmAdd({ type: "trade", a: TS.a, b: TS.b, ga: TS.ga.slice(), gb: TS.gb.slice(), ret: { ...(TS.ret || {}) }, mode: TS.ma })) { if (wn) setTimeout(() => alertBox(`Done. ${wn}`), 300); if (TS.gm) { TS.ga = []; TS.gb = []; TS.ret = {}; } location.hash = gc.phase === "summer" ? "#/gm" : "#/gm/trades"; } };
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
  let FS = { q: "", target: null, owner: null, by: "all", want: "mix3" };
  // what you can ask for in the Trade finder: [key, label, findPackages want, your team type (null: your own)]
  const FWANT = [["mix3", "Show me every kind of offer", null, null], ["now", "Help now (a win-now return)", "now", "win"], ["young", "Build for later (picks, prospects, players under 24)", "young", "reb"], ["players", "Players only", "players", null], ["later", "Picks and prospects only", "later", null], ["C", "A center", "C", null], ["W", "A winger", "W", null], ["D", "A defenseman", "D", null], ["G", "A goalie", "G", null]];
  function allTargets() {
    const out = [];
    PL.players.forEach((p) => { if (p.team) out.push({ code: "p" + p.id, owner: p.team, label: p.name, sub: `${posOf(p)} · ${fmt1(p.age)} · ${p.team}`, v: p.value }); });
    D.teams.forEach((t) => teamPickAssets(t.team).forEach((x) => out.push({ code: "k" + x.id, owner: t.team, label: `${t.team} owns ${x.label}`, sub: x.sub, v: x.val("bal") })));
    return out;
  }
  // several pieces sold together count as one package (quality over quantity, like everywhere)
  function bundleAsset(owner, codes) {
    const l = codes.map((c) => assetById(owner, c)); if (!l.length || l.some((x) => !x)) return null; if (l.length === 1) return { ...l[0], list: l };
    return { kind: "m", id: codes.join("."), label: l.map((x) => x.label).join(" + "), list: l, val: (m) => packageValue(l.map((x) => x.val(m))) };
  }
  // ok: an extra test on (team, pieces), used inside GM mode. want: what has to come back: "now" (a player for the lineup),
  // "later" (only picks and prospects), "players" (only roster players), "young" (picks, prospects and roster players
  // under 24), "mix" (a roster player plus a pick or prospect) or a position. mo: the owner's team type, if not his own.
  function findPackages(code, owner, by, ok, want = "any", mo) {
    const X = bundleAsset(owner, [].concat(code)), isNow = (a) => a.kind === "p" && PBY[+a.id] && PBY[+a.id].status === "roster", young = (a) => !isNow(a) || PBY[+a.id].age < 24;
    const fit = ["any", "later", "players", "young", "mix"].includes(want) ? null : want === "now" ? isNow : (a) => isNow(a) && plays(PBY[+a.id], want);
    if (!X) return [];
    const mO = mo || autoMode(owner);
    const vxO = X.val(mO);
    const res = [];
    if (X.val("bal") < 0) return capDumps(X, owner, by, mO);
    const teamsToTry = by === "all" ? D.teams.map((t) => t.team).filter((t) => t !== owner) : [by];
    for (const T of teamsToTry) {
      const mT = autoMode(T), vxT = X.val(mT);
      const pool = ((l) => (fit ? l.filter(fit).slice(0, 16).concat(l.slice(0, 35)).filter((a, i, z) => z.indexOf(a) === i) : want === "mix" ? l.filter(isNow).slice(0, 18).concat(l.filter((a) => !isNow(a)).slice(0, 18)) : l.slice(0, 35)))(teamAssets(T).filter((a) => a.val("bal") >= 0.3 && (want !== "later" || !isNow(a)) && (want !== "players" || isNow(a)) && (want !== "young" || young(a))).sort((a, b) => b.val("bal") - a.val("bal")))
        .map((a) => ({ a, o: a.val(mO), t: a.val(mT), b: a.val("bal"), f: !fit || fit(a) }));
      const n = pool.length;
      const cands = [];
      const consider = (idx) => {
        if (fit && !idx.some((i) => pool[i].f)) return;
        if (want === "mix" && !(idx.some((i) => isNow(pool[i].a)) && idx.some((i) => !isNow(pool[i].a)))) return;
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
      let tries = 0;
      for (const c of cands) {
        const top = pool[c.idx[0]].a.id;
        if (seen.has(top)) continue;
        if (ok && (++tries > 60 || !ok(T, c.idx.map((i) => pool[i].a)))) { if (tries > 60) break; continue; }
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
    const gone = new Set(X.list.map((a) => a.kind + a.id)), hit = X.list.reduce((t, a) => t + (a.kind === "p" && PBY[+a.id] && PBY[+a.id].aav != null ? PBY[+a.id].aav * (1 - (a.ret || 0) / 100) : 0), 0);
    const own = teamAssets(owner).filter((a) => !gone.has(a.kind + a.id) && a.val("bal") >= 0.3)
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
    return { X, mO, hit, dump: true, list: res.sort((a, b) => a.score - b.score).slice(0, by === "all" ? 12 : 6) };
  }

  // a team's pieces as options for a menu, by kind
  function pieceOpts(l, skip) {
    const on = new Set(skip), o = (a) => `<option value="${a.kind + a.id}">${esc(a.label)} (${a.kind === "p" ? `${posOf(PBY[+a.id])}, ${Math.floor(PBY[+a.id].age)}${PBY[+a.id].aav != null && PBY[+a.id].status !== "prospect" ? `, ${money(PBY[+a.id].aav)}` : ""}, ` : ""}value ${fmt1(a.val("bal"))})</option>`, left = l.filter((a) => !on.has(a.kind + a.id)), P = (a) => a.kind === "p" && PBY[+a.id];
    return [["Players", left.filter((a) => P(a) && P(a).status !== "prospect" && P(a).status !== "fa" && (P(a).status === "roster" || P(a).value >= 0.3))], ["Draft picks", left.filter((a) => a.kind === "k")], ["Prospects", left.filter((a) => P(a) && P(a).status === "prospect" && P(a).value >= 0.2).slice(0, 40)]].map(([t, x]) => (x.length ? `<optgroup label="${t}">${x.map(o).join("")}</optgroup>` : "")).join("");
  }
  function renderFinder() {
    setTab("finder");
    const q0 = parseQuery(location.hash);
    if (q0.t && q0.o && (q0.t !== FS.target || q0.o !== FS.owner)) { FS.target = q0.t; FS.owner = q0.o; FS.by = q0.by || "all"; }
    if (q0.w && FWANT.some(([k]) => k === q0.w)) FS.want = q0.w;
    let body = "";
    if (!FS.target) {
      const q = FS.q.toLowerCase();
      const list = q.length >= 2 ? allTargets().filter((x) => x.label.toLowerCase().includes(q)).sort((a, b) => b.v - a.v).slice(0, 25) : [];
      body = `<div class="card"><input class="search" style="width:100%" id="fq" type="search" placeholder="Type a player's name, or a team abbreviation for its picks (e.g. CHI)" value="${esc(FS.q)}" aria-label="Find a player or pick">
        <div class="plist">${list.map((x) => `<button class="pitem" data-tgt="${x.code}" data-own="${x.owner}"><span><b>${esc(x.label)}</b><small>${esc(x.sub)}</small></span><span class="num">${fmt1(x.v)}</span></button>`).join("") || `<p class="muted small">${q.length >= 2 ? "Nothing matches." : "Start typing to search."}</p>`}</div></div>`;
    } else {
      const codes = FS.target.split(".").filter(Boolean), W = FWANT.find(([k]) => k === FS.want) || FWANT[0], many = codes.length > 1;
      const runW = (w, mo) => { if (w === "W") { const a = findPackages(codes, FS.owner, FS.by, null, "L", mo), b = findPackages(codes, FS.owner, FS.by, null, "R", mo); if (!a.X || a.dump) return a; const seen = new Set(); return { ...a, list: a.list.concat(b.list).sort((x, y) => x.score - y.score).filter((c) => { const k = c.T + c.assets.map((z) => z.kind + z.id).join("."); if (seen.has(k)) return false; seen.add(k); return true; }) }; } return findPackages(codes, FS.owner, FS.by, null, w, mo); };
      const groups = W[0] === "mix3" ? [["A player back", "players"], ["Picks and prospects back", "later"], ["A player plus picks or prospects", "mix"]].map(([h, w]) => ({ h, r: runW(w) })) : [{ h: "", r: runW(W[2], W[3]) }];
      const r = groups[0].r, per = W[0] === "mix3" ? (FS.by === "all" ? 4 : 3) : FS.by === "all" ? 12 : 6;
      const teamsSorted = D.teams.slice().sort((a, b) => cmp(a.name, b.name)).filter((t) => t.team !== FS.owner);
      if (!r.X) body = `<p>That asset isn't available any more.</p>`;
      else body = `
        <div class="card">
          <div class="small muted">Find fair trades for</div>
          <div style="font-size:18px;font-weight:700;margin:2px 0">${esc(r.X.label)} <span class="muted small">(${esc(tname(FS.owner))} · value ${fmt1(r.X.val("bal"))}${many ? " together" : ""})</span></div>
          ${many ? `<div class="chips2">${r.X.list.map((a) => `<button class="chipbtn" data-fdrop="${a.kind + a.id}" aria-label="Remove ${esc(a.label)}">${esc(a.label)} ×</button>`).join(" ")}</div>` : ""}
          ${codes.length < 5 ? `<div style="margin-top:8px"><select class="search wide" id="fadd" aria-label="Add another piece"><option value="">Add another piece to the package…</option>${pieceOpts(teamAssets(FS.owner), codes)}</select></div>` : ""}
          <div class="controls" style="margin:8px 0 0">
            <select class="search" id="fwant" aria-label="What you want back">${FWANT.map(([k, l]) => `<option value="${k}" ${FS.want === k ? "selected" : ""}>${l}</option>`).join("")}</select>
            <select class="search" id="fby" aria-label="Trade partner"><option value="all">Best offer from each team</option>${teamsSorted.map((t) => `<option value="${t.team}" ${FS.by === t.team ? "selected" : ""}>Offers from ${esc(t.name)}</option>`).join("")}</select>
            <button class="linkbtn" id="fnew">Pick someone else</button>
          </div>
        </div>
        ${r.dump ? `<p class="small">${many ? "Together they're" : "His contract is"} worth less than nothing in trade value (${fmt1(r.X.val("bal"))}), so ${esc(tname(FS.owner))} would have to add something to move ${many ? "them" : "him"}. These are the smallest add-ons that make it fair, from teams with the cap room to fit ${money(r.hit)}.</p>` + (r.list.length ? r.list.map((c) => {
          const gO = grade(0, packageValue([r.X.val(r.mO)].concat(c.assets.map((a) => a.val(r.mO))))), gT = grade(packageValue([r.X.val(c.mT)].concat(c.assets.map((a) => a.val(c.mT)))), 0);
          const link = `#/trade?a=${FS.owner}&b=${c.T}&ma=${r.mO}&mb=${c.mT}&ga=${[FS.target].concat(c.assets.map((a) => a.kind + a.id)).join(".")}`;
          return `<div class="card">
            <div class="small muted">${esc(tname(c.T))} (${MODES[c.mT].label}) takes ${many ? "them" : "him"} if ${esc(tname(FS.owner))} adds</div>
            <ul class="alist" style="margin:4px 0 8px">${c.assets.map((a) => `<li><b>${a.kind === "p" && PBY[+a.id] ? `<a href="#/player/${a.id}">${esc(a.label)}</a>` : esc(a.label)}</b> <span class="muted small">${esc(a.sub)} · ${fmt1(a.val("bal"))}</span></li>`).join("")}</ul>
            <div class="small">Grades: ${esc(tname(FS.owner))} <b>${gO.letter}</b> (${gO.word}) · ${esc(tname(c.T))} <b>${gT.letter}</b> (${gT.word})</div>
            <p style="margin:8px 0 0"><a class="linkbtn" href="${link}">Open in trade builder</a></p></div>`;
        }).join("") : `<p class="muted">No team with enough cap room would do it for an add-on of two pieces or fewer.</p>`) : groups.map(({ h, r: g }) => `${h ? `<h3 style="margin:14px 0 4px">${h}</h3>` : ""}${g.list.length ? g.list.slice(0, per).map((c) => {
          const gO = grade(packageValue(c.assets.map((a) => a.val(g.mO))), g.X.val(g.mO)), gT = grade(g.X.val(c.mT), packageValue(c.assets.map((a) => a.val(c.mT))));
          const link = `#/trade?a=${FS.owner}&b=${c.T}&ma=${g.mO}&mb=${c.mT}&ga=${FS.target}&gb=${c.assets.map((a) => a.kind + a.id).join(".")}`;
          return `<div class="card">
            <div class="small muted">${esc(tname(c.T))} (${MODES[c.mT].label}) sends</div>
            <ul class="alist" style="margin:4px 0 8px">${c.assets.map((a) => `<li><b>${a.kind === "p" && PBY[+a.id] ? `<a href="#/player/${a.id}">${esc(a.label)}</a>` : esc(a.label)}</b> <span class="muted small">${esc(a.sub)} · ${fmt1(a.val("bal"))}</span></li>`).join("")}</ul>
            <div class="small">Grades: ${esc(tname(FS.owner))} <b>${gO.letter}</b> (${gO.word}${g.mO !== autoMode(FS.owner) ? `, as a ${MODES[g.mO].label.toLowerCase()} team` : ""}) · ${esc(tname(c.T))} <b>${gT.letter}</b> (${gT.word})</div>
            <p style="margin:8px 0 0"><a class="linkbtn" href="${link}">Open in trade builder</a></p></div>`;
        }).join("") : `<p class="muted small">No fair package of this kind${FS.by === "all" ? "" : " from that team"} with up to three pieces.</p>`}`).join("")}`;
    }
    app.innerHTML = `
      <h1>Trade finder</h1>
      <p class="lede">Pick any player, prospect or pick, or put several from one team together, and the finder looks for packages of up to three pieces from other teams that both sides would grade as at least fair, using each team's team type and the quality-over-quantity rule. Say what you want back: players, picks and prospects, a mix, help now, or a rebuild (then the grades use that team type for your side).</p>
      ${body}`;
    const fq = app.querySelector("#fq");
    if (fq) { fq.oninput = () => { FS.q = fq.value; clearTimeout(fq._t); fq._t = setTimeout(() => { renderFinder(); const n = app.querySelector("#fq"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); }; if (!FS.q) fq.focus(); }
    app.querySelectorAll("[data-tgt]").forEach((b) => b.onclick = () => { location.hash = `#/finder?t=${b.dataset.tgt}&o=${b.dataset.own}`; });
    const fq2 = () => `&by=${FS.by}${FS.want !== "mix3" ? `&w=${FS.want}` : ""}`;
    const fgo = (l) => { location.hash = l.length ? `#/finder?t=${l.join(".")}&o=${FS.owner}${fq2()}` : "#/finder"; }, fadd = app.querySelector("#fadd"); if (fadd) fadd.onchange = () => { if (fadd.value) fgo(FS.target.split(".").concat(fadd.value)); };
    app.querySelectorAll("[data-fdrop]").forEach((b) => b.onclick = () => fgo(FS.target.split(".").filter((x) => x !== b.dataset.fdrop)));
    const fby = app.querySelector("#fby");
    if (fby) fby.onchange = () => { FS.by = fby.value; history.replaceState(null, "", `#/finder?t=${FS.target}&o=${FS.owner}${fq2()}`); renderFinder(); };
    const fw = app.querySelector("#fwant");
    if (fw) fw.onchange = () => { FS.want = fw.value; history.replaceState(null, "", `#/finder?t=${FS.target}&o=${FS.owner}${fq2()}`); renderFinder(); };
    const fnew = app.querySelector("#fnew");
    if (fnew) fnew.onclick = () => { FS = { q: "", target: null, owner: null, by: "all", want: FS.want }; history.replaceState(null, "", "#/finder"); renderFinder(); };
  }

  /* ---------------- Real trades ---------------- */
  function realSide(tr, abbr, mode) {
    const side = tr.sides[abbr];
    const items = [];
    side.players.forEach((id) => { const p = PBY[id]; items.push({ label: p ? p.name : "Player " + id, sub: p ? `${posOf(p)} · ${fmt1(p.age)}` : "not valued", v: p ? pVal(p, mode) : 0, vb: p ? p.value : 0, link: p ? "#/player/" + id : null }); });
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
    const yP = y(c[0].value), yC = y(c[0].career), gap = Math.max(0, 14 - Math.abs(yC - yP)) / 2, up = yP <= yC ? -1 : 1;      // keep the two labels apart when the lines start close together
    s += `<text x="${x(1) + 10}" y="${yP + 4 + up * gap}" font-size="11.5" fill="var(--ink)">Paper: ${fmt1(c[0].value)}</text>`;
    s += `<text x="${x(1) + 10}" y="${yC + 4 - up * gap}" font-size="11.5" fill="var(--ink)">Above replacement: ${fmt1(c[0].career)}</text>`;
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
  const floorIn = (y) => (y <= 2026 ? 76.9 : y === 2027 ? 83.9 : Math.round(capIn(y) * 0.7392 * 10) / 10);
  const LG_AVG = (y) => (y <= 2026 ? 3.973228 : 3.973228 * capIn(y) / 104);       // last season's average salary: the most a returning LTIR player frees
  const minIn = (y) => ({ 2025: 0.775, 2026: 0.85, 2027: 0.9, 2028: 0.95, 2029: 1.0 }[y] || 1.0 * Math.pow(1.05, y - 2029));
  // fair cap hit as a share of the cap, n seasons from now (players.py fair_share: the league minimum plus an amount that grows with value)
  function fairPctAt(p, n) {
    const c = PL.meta.contracts, b = c.coef, s = p.s.concat(new Array(30).fill(0)), proj = Math.max(0, (s[n + 1] + s[n + 2] + s[n + 3]) / 3) / crOf(p), low = minIn(YR() + n) / capIn(YR() + n);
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
        <p class="small"><b>Value of the deal:</b> on-ice ${fmt1(onice)} + contract ${sur > 0 ? "+" : ""}${fmt1(sur)} = <b>${fmt1(onice + sur)}</b> (point shares above a call-up, each later season counted 10% less, as everywhere on the site).</p>
        <p class="small"><b>Cap room after signing:</b> ${money(room)}${room < 0 ? " ⚠ over the cap: the team would have to clear space first" : ""} (estimated, from known and estimated cap hits).</p>
        ${odds}
        <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Season</th><th>Fair cap hit</th><th>On-ice value</th><th>Contract value</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>
      </div>`;
    }
    app.innerHTML = `<p><a href="#/player/${p.id}">← ${esc(p.name)}</a></p>
      <h1>Sign ${esc(p.name)}</h1>
      <p class="lede">Offer a contract and see what it does to the team. Fair cap hit today: <b>${money(p.fair)}</b>${p.next_aav ? `; projected next contract ${money(p.next_aav)}` : ""}. Last NHL team: ${esc(p.last_team || "–")}.</p>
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
  const gmNew = () => ({ v: 2, team: "", moves: [], pos: 0, seed: null, off: {}, resign: {}, mkt: null, played28: null, dr: {}, more: [], hist: [], gen: 3, b: 2, fz: null });
  function gmLoad() {
    try {
      let raw = gmMem;                                                // storage blocked: the game lives as long as the page
      try { raw = localStorage.getItem(GM_KEY) || raw; } catch (e) { /* storage off */ }
      const g = JSON.parse(raw || "null");
      if (g && g.v === 2) { if (!g.more) { g.more = g.y2 ? [{ resign: {}, mkt: null, shed: [], dr: {}, ...g.y2 }] : []; g.hist = []; delete g.y2; } if (!g.fz && !g.moves.length && !g.pos) g.b = 2; return g; }
      if (g && g.moves) return { ...gmNew(), team: g.team || "", moves: g.moves.map((m) => ({ ...m, at: 0 })), seed: g.played || null, pos: g.played ? 9 : 0, resign: g.resign || {} };   // saves from before stops and bidding
    } catch (e) { /* storage off */ }
    return gmNew();
  }
  let gmMem = null;
  /* Other saved games. The one being played is under GM_KEY; the rest wait in SAVES_KEY.
     Each game's data and results sit in IndexedDB under its own id. */
  const SAVES_KEY = "nhlgm-saves", MAX_SAVES = 8;
  let gmMemS = null;
  const savesLoad = () => { if (gmMemS) return gmMemS.map((x) => JSON.parse(x)); try { const l = JSON.parse(localStorage.getItem(SAVES_KEY) || "[]"); return Array.isArray(l) ? l.filter((x) => x && x.v === 2 && x.team) : []; } catch (e) { return []; } };
  const savesPut = (l) => { try { localStorage.setItem(SAVES_KEY, JSON.stringify(l)); gmMemS = null; } catch (e) { gmMemS = l.map((x) => JSON.stringify(x)); } };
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
  const keyOf = (id, name) => `${id}/${name}`, fzAll = (id) => IDBKeyRange.bound(`${id}/`, `${id}/~`);
  async function fzOpen() {
    const g = gmLoad(), id = g.fz;
    if (!id) return;
    const get = async (name) => { let x = await idb("readonly", (s) => s.get(keyOf(id, name))); if (!x) { x = await idb("readonly", (s) => s.get(name)); if (x && x.id === id) { const rec = x; idb("readwrite", (s) => { s.delete(name); return s.put(rec, keyOf(id, name)); }); } else x = null; } return x; };      // games from before there were several keep their data without the id
    const x = await get("data"), r = await get("runs");
    FZ = x ? { id, when: x.when, b: bundle(x.D, x.PL, x.TST, x.LN || null), bs: {}, runs: r ? r.runs : {} } : null;
    const live = PBY, rights = (b) => b && b.PL.players.forEach((p) => { if (p.status === "prospect" && p.aav == null && p.rt == null && live[p.id] && live[p.id].rt != null) { p.rt = live[p.id].rt; if (live[p.id].rc) p.rc = 1; } }); rights(FZ && FZ.b);
    const last = g.more.length + 1;
    for (const n of [last - 1, last]) {
      const y = FZ && n > 1 ? await get(bKey(n)) : null;
      if (y) { FZ.bs[n] = bundle(y.D, y.PL, y.TST, null); rights(FZ.bs[n]); }
    }
  }
  function fzTake(g, src) {                       // freeze the site's data as it is now (call with the live data in place), or the opening-night data
    const z = src ? { ...src } : { D, PL, TST, LN, when: D.generated_utc };
    g.fz = "g" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    const d = { ...z.D, stops: g.b === 2 ? z.D.stops : null }; z.PL = { ...z.PL, players: z.PL.players.map((p) => ({ ...p })) };            // its own copy; a game from before the monthly stops keeps its own
    FZ = { id: g.fz, when: z.when, b: bundle(d, z.PL, z.TST, z.LN), bs: {}, runs: {} };
    const rec = { id: FZ.id, when: FZ.when, D: d, PL: z.PL, TST: z.TST, LN: z.LN };
    const mine = FZ;
    idb("readwrite", (s) => s.put(rec, keyOf(mine.id, "data"))).then((r) => { if (r === null) { mine.unsaved = true; if (FZ === mine && /^#\/gm(\?|$)/.test(location.hash)) renderGM(); } });
    fzRuns();
  }
  const fzRuns = () => { if (FZ) { const rec = { id: FZ.id, runs: FZ.runs }; idb("readwrite", (s) => s.put(rec, keyOf(rec.id, "runs"))); } };
  // the league on opening night of 2026-27 (pipeline/season_start.py): that day's rosters, contracts and picks, and forecasts made before the season
  let STARTD = null;
  function loadStart() {
    return (STARTD = STARTD || Promise.all(["picks", "players", "teams", "lines"].map((n) => fetch(`data/start/${n}.json`, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(n); return r.json(); }))).then(([d, pl, ts, ln]) => { d.stops = STOPS; d.rv = RV_NOW; d.start = 1; if (D.cls) d.cls = D.cls; if (!d.rules && D.rules) d.rules = D.rules; return { D: d, PL: pl, TST: ts.teams, LN: ln, when: d.standings_as_of }; }).catch((e) => { STARTD = null; throw e; }));
  }
  const gmData = (g) => { const b = g.fz && FZ && FZ.id === g.fz ? (g.root ? FZ.bs[g.n] : FZ.b) : null; if (b && b.D) { b.D.xs = g.xs && g.xs.length ? g.xs : null; b.D.fa12 = !!g.fa12; } return b; };

  // league after a list of moves: player -> team, signings, cap changes, pick owners, roster-strength changes
  function gmWorld(g) {
    const teamOf = {}, signed = {}, capDelta = {}, delta = {}, pickOwner = {}, retained = {}, up = {}, down = {};
    const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    for (const m of g.moves) {
      if (m.type === "trade") {
        for (const [from, to, codes] of [[m.a, m.b, m.ga], [m.b, m.a, m.gb]]) {
          for (const c of codes) {
            if (c[0] === "p") {
              const p = PBY[+c.slice(1)]; if (!p) continue;
              const r = (m.ret || {})[c] || 0, hit = p.aav != null ? p.aav * (1 - r / 100) : 0;
              if (m.waiv && down[p.id]) { const dm = down[p.id]; add(capDelta, dm.t, -dm.aav); if (!p.farm) add(delta, dm.t, Math.max(0, p.rp || 0)); delete down[p.id]; }      // claimed off waivers after being sent down (rule 21)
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
        if (m.el) { if (p.rp == null) p.rp = kidRp(p); if (!p.fa) p.fa = "RFA"; }                         // a prospect on his entry-level deal
        teamOf[p.id] = m.t; signed[p.id] = m; add(capDelta, m.t, m.aav);
        if (p.rp != null) add(delta, m.t, D.rv >= 4 ? Math.max(0, p.rp) : p.rp);
      } else if (m.type === "ext") { const p = PBY[m.p]; if (p && !p.ext) { p.ext = m.cl ? [m.aav, m.y, p.exp + m.y, m.cl] : [m.aav, m.y, p.exp + m.y]; p.exg = 1; } }        // extended during the season: starts next summer
      else if (m.type === "up") { const p = PBY[m.p]; if (!p) continue; if (p.rp == null) p.rp = kidRp(p); up[p.id] = m; delete down[p.id]; add(capDelta, m.t, m.aav); if (!p.farm) add(delta, m.t, Math.max(0, p.rp)); }
      else if (m.type === "down") { const p = PBY[m.p]; if (!p) continue; down[p.id] = m; delete up[p.id]; add(capDelta, m.t, m.aav); if (!p.farm) add(delta, m.t, -Math.max(0, p.rp || 0)); }
    }
    return { teamOf, signed, capDelta, delta, pickOwner, retained, up, down };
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
  const kidRp = (p) => Math.round(Math.max(-4, RP0[p.grp] * crOf(p) + RP1[p.grp] * 0.8 * (p.s[1] || 0)) * 100) / 100;             // what a man who hasn't played here yet would give now
  const onTeam = (W, p) => (p.status === "roster" && !(W.down && W.down[p.id])) || !!W.signed[p.id] || !!p.farm || !!(W.up && W.up[p.id]);
  const modeAt = (o) => (o >= 0.6 ? "win" : o <= 0.25 ? "reb" : "bal");
  const gradeR = (gets, gives) => (gets - gives) / (Math.max(Math.abs(gets), Math.abs(gives)) + 10);
  // AV: every asset's value by team type (doesn't depend on who owns it)
  function assetVal(code) {
    if (!AV || AV.d !== D) AV = { d: D, v: {}, rows: {} };
    if (!AV.n) { AV.n = 1; D.picks.forEach((r) => { if (r.prob >= 0.995) AV.rows["k" + pickKey(r)] = r; }); }
    if (AV.v[code]) return AV.v[code];
    const p = code[0] === "p" ? PBY[+code.slice(1)] : null, cut = !!p && D.rv >= 17 && D !== SITE_D;          // rule 17: in GM mode a clause lowers what teams give or take for him
    const v = Object.fromEntries(Object.keys(MODES).map((m) => [m, p ? pVal(p, m) - (cut ? clCost(p, m) : 0) : AV.rows[code] ? rowVal(AV.rows[code], m) : 0]));
    if (!cut || CLX) AV.v[code] = v;              // (drawn clauses need the game: don't keep a value worked out without it)
    return v;
  }
  const retVal = (p, pct, mode) => retainedSeasons(p, pct).reduce((a, v, n) => a + MODES[mode].w(n) * v, 0);
  const seasonsAfter = (p) => (p.exp ? Math.max(0, p.exp - YR() - 1) + (p.ext ? p.ext[1] : 0) : null);       // 0 = deal ends this summer
  // the site's cap figures run high until every cap hit is confirmed (injured players and estimates are counted),
  // and no real team can be over, so a team shown with less than this is taken to have this much room
  const MIN_ROOM = 2.5;
  // long-time faces of a franchise (drafted by the team, 700+ NHL games) aren't moved, and usually can veto a trade
  const starsOf = (X) => X.ros.slice().sort((a, b) => b.pvalue - a.pvalue).slice(0, 3);          // a team's three best players by on-ice value
  const home = (p, a) => !!p.draft && (p.draft[3] === a || (a === "UTA" && p.draft[3] === "ARI"));                        // his first team (Arizona's players and picks went to Utah)
  const icon = (p, a) => !!(p.draft && (D.rv >= 5 ? home(p, a) : p.draft[3] === a) && p.cgp >= 700);
  // a regular by this season's games or, before anyone has played, by last season's. (Opening-night games
  // begun before this was fixed had no trades or calls at all; in those it counts from L.from on.)
  const played10 = (L, p) => p.gp >= 10 || (!!D.start && YR() === 2026 && (L.day || 0) >= (L.from || 0) && (p.gp_last >= 10 || p.cgp >= 40));
  const kid = (p) => p.age < 25 && p.value >= 12;                                                     // a young cornerstone: never sold for futures or a veteran, only (rarely) for another kid
  function leagueState(W, mine, rnd) {
    const T = {}, avail = {};
    D.teams.forEach((x) => { T[x.team] = { ros: [], fut: [], space: Math.max(D.capRoom ? 0 : MIN_ROOM, PL.meta.contracts ? teamCap(x.team).space - (W.capDelta[x.team] || 0) : 0), retN: 0, retAmt: 0, n: 0, firsts: 0 }; });
    if (D.rv >= 19 && PL.meta.contracts) D.teams.forEach((x) => { if (x.team === mine) return; const z = T[x.team], p0 = capIn(YR()) - teamCap(x.team).space; z.pay0 = p0; z.pay = p0 + (W.capDelta[x.team] || 0); });      // payrolls, for the salary floor
    PL.players.forEach((p) => { if (p.status === "roster") avail[p.id] = rnd(); });        // each season a different set of players is on the block
    if (D.rv >= 18) PL.players.forEach((p) => { if (avail[p.id] != null && ntOf(p)) avail[p.id] = 1; });
    if (D.rv >= 16 && CLX) PL.players.forEach((p) => { if (avail[p.id] == null) return; const k = clauseOf(p, CLX); if (k && k.on && u21(`clw|${(CLX.root || CLX).fz || 1}|${YR()}|${p.id}`) >= (k.k === "M-NTC" ? 0.75 : 0.3)) avail[p.id] = 1; });      // rule 16: protected men stay put unless they'd waive (one draw a season)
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
  function needFor(X, p, out) {
    const same = X.ros.filter((q) => q.grp === p.grp && !(out && out.has(q.id))).map(rpOf).sort((a, b) => b - a), at = (k) => (same[k - 1] != null ? same[k - 1] : -3);
    if (p.grp === "G") return rpOf(p) - at(1);
    const [k1, k2] = p.grp === "F" ? [9, 13] : [4, 7];
    return Math.max(rpOf(p) - at(k1), 0.3 * (rpOf(p) - at(k2)));
  }
  // a trade can't add more salary than the room left, and (rule 19) can't take a team under the salary floor during the season (or further under,
  // for the few teams the data starts slightly below it)
  const floorOk = (X, add) => X.pay == null || add >= -1e-9 || X.pay + add >= Math.min(floorIn(YR()), X.pay0) - (X.pay0 < floorIn(YR()) ? 0.25 : 0.005);
  const fits = (X, add) => add <= Math.max(0, X.space) + 1e-9 && floorOk(X, add);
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
    const chip = opt.chip || pickW(X.ros, (p) => {
      const left = seasonsAfter(p);
      if (left == null || p.aav == null || !played10(L, p) || p.rp == null || L.moved.has("p" + p.id) || icon(p, S) || kid(p) || (L.now && L.now.has(p.id))) return 0;
      const walk = left === 0 && ufaX(p);                                            // can leave for nothing this summer
      if (!(L.avail[p.id] < (walk ? 0.65 : 0.45))) return 0;
      const term = walk ? 1 : left === 0 ? 0.12 : left === 1 ? 0.15 : left <= 3 ? 0.07 : 0.02;
      const age = p.age < 23 ? 0.02 : p.age < 26 ? 0.3 : p.age < 33 ? 1 : 0.7;
      return term * age * Math.min(3, Math.max(0.15, (p.rp + 2) / 3)) * (left > 0 && top.includes(p) ? 0.05 : 1);
    }, rnd);
    if (!chip) return null;
    const code = "p" + chip.id, after = seasonsAfter(chip), maxKeep = after <= 1 ? 50 : after <= 3 ? 25 : 0;      // nobody keeps paying on a long deal
    const buyers = (opt.buyer ? [opt.buyer] : teams.filter((a) => a !== S && (odds[a] > 0.25 || opt.chip) && !(opt.skip && opt.skip.has(a)))).map((a) => ({ a, need: needFor(T[a], chip, L.out) })).filter((b) => b.need > (chip.grp === "G" ? GC() : 0.3))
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
      if (!deal || !floorOk(X, (deal.back ? deal.back.aav : 0) - hitAt(deal.pct))) continue;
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
        return me < tgt || them < floor || off > 0.22 ? null : them - 0.3 * off - 0.015 * fut.length - 0.02 * fut.filter((c) => c[0] === "p").length;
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
      return T[a].ros.filter((p) => !(L.now && L.now.has(p.id)) && p.grp !== "G" && p.aav != null && p.exp && played10(L, p) && p.rp != null && p.value >= 1.5 && p.value <= 25 && !L.moved.has("p" + p.id) && !top.includes(p) && !icon(p, a) && L.avail[p.id] < 0.6); };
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
        F.space += hit; G.space -= hit; if (F.pay != null) { F.pay -= hit; G.pay += hit; }
        if (pct) { F.retN += 1; F.retAmt += p.aav * pct / 100; }
      }
    }
  }
  /* ---- Playing the season, with stops ----
     leagueRun plays the first `upto` parts of the season in date order, the other
     teams trading along the way and your moves applied at the stop you made them.
     A finished part is stored with the game and never recomputed. */
  const STOPS = [125, 95, 62, 31, 17, 0];         // days before the deadline when the season pauses: about once a month, then deadline day
  const STOP_DAYS = () => D.stops || [95, 31, 0];  // games started before December 17, 2026 keep the three stops they had
  // the stop on deadline day (injury pauses can add stops after it)
  const dlIdx = () => { const sd = stopDays(), i = sd.indexOf(deadlineDay()); return i >= 0 ? i + 1 : sd.length; };
  const deadlineDay = () => (D.sim.days && D.sim.deadline ? Math.round((Date.parse(D.sim.deadline) - Date.parse(D.sim.day0)) / 864e5) : -1);
  // plus the extra stops a game made when one of your players got hurt (rule 9, `D.xs` from the game's `xs`)
  const stopDays = () => { const l = STOP_DAYS().map((b) => deadlineDay() - b).filter((d) => d >= (D.stops ? 5 : 1)); return D.xs && D.xs.length ? [...new Set(l.concat(D.xs))].sort((a, b) => a - b) : l; };
  const gmDate = (n) => new Date(Date.parse(D.sim.day0 + "T12:00:00Z") + n * 864e5);
  const dayText = (d, long) => d.toLocaleDateString([], { month: long ? "long" : "short", day: "numeric", timeZone: "UTC" });
  /* ---- Injuries, if you chose them when you started the game ----
     Fit on games played by established regulars since 2010 (2,877 seasons of players
     with first-line minutes the year before, who sit only when they can't play): they
     miss 12 games in 100. A chance of 1.8% a game of getting hurt, with a lognormal
     length (half are three games or fewer, some run for months), reproduces how those
     games played are spread almost exactly. It's also close to the 1.6% a game the NHL's
     own injury records show (McKay et al. 2014). Players 33 and older, and ones who missed
     time last season, get hurt more; goalies a little less often but for longer.
     Every player's injuries are fixed by the game's seed, whoever he plays for.
     Projections already allow for games missed, so a healthy player counts for a little
     more than his projection and a hurt one for nothing: on average it comes out even. */
  const INJ = { rate: 0.018, mu: 1.2, sd: 1.5, gRate: 0.012, gMu: 1.5 };
  /* From rule version 10 (games started Dec 22, 2026; running games from their next season): fewer, longer skater
     injuries, set to the real counts. NHL Injury Viz for 2024-25 (via RotoWire): 25.6 injuries a team, 206 games
     missed, 8.0 games an injury; the NHL's own injury records for 2006-12 (McKay et al. 2014): 16.3 injuries and
     illnesses per 1,000 player-games, about 25 a team. The old fit counted every game a regular missed (scratches,
     suspensions, trades) as injury, so it drew about 33 a team. On today's rosters these give 24 a team over 82 games
     (about 27 in a game's 84, with call-ups), about 2.7 games lost a team-game in play (three test seasons of the old
     fit: 2.9), and regulars' games played at the 5/10/25/50/75/90th percentiles 45/56/70/79/82/82 (real 45/56/69/78/81/82). */
  const INJ10 = { rate: 0.0125, mu: 1.45, sd: 1.5, gRate: 0.012, gMu: 1.5 };
  const injK = () => (D.rv >= 10 ? INJ10 : INJ);
  const injOn = (X) => !!(X && (X.root || X).inj && X.seed);
  const spanOf = () => { const S = D.sim; if (!S.span) Object.defineProperty(S, "span", { value: { last: Math.max(...(S.days || [0])), per: 2 * S.games.length / 32 }, enumerable: false, configurable: true }); return S.span; };
  const paceOf = () => { const z = spanOf(); return z.per / (z.last + 1); };                             // games a team plays per day
  function riskOf(p) {
    if (p.grp === "G") return injK().gRate;
    const h = YR() === 2026 ? (p.gp_last ? p.gp_last / 82 : null) : ((p.hs || []).find((x) => x[0] === YR() - 1) || [])[2] / 84, reg = p.cgp >= 200 && rpOf(p) > 2;
    return injK().rate * Math.min(1.7, Math.max(0.65, (p.age < 27 ? 0.88 : p.age < 33 ? 1 : 1.3) * (!reg || !(h > 0) ? 1 : h >= 0.95 ? 0.87 : h >= 0.85 ? 1.15 : 1.4)));
  }
  const ncdf = (x) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), q = 0.3989423 * Math.exp(-x * x / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - q : q; };
  const AVL = {};
  function availOf(rate, g, n) {                  // share of the next n games a healthy player can expect to be fit for
    const K = injK(), key = `${rate.toFixed(4)}|${g ? 1 : 0}|${n}|${K.mu}`; if (AVL[key]) return AVL[key];
    const mu = g ? K.gMu : K.mu, still = [0, 1]; for (let k = 2; k <= n; k++) still[k] = 1 - ncdf((Math.log(k - 0.5) - mu) / K.sd);
    const h = []; for (let t = 0; t < n; t++) { let out = 0; for (let x = 0; x < t; x++) out += h[x] * rate * still[t - x]; h.push(1 - out); }
    return (AVL[key] = h.reduce((a, v) => a + v, 0) / n);
  }
  let INJC = { tag: "", m: new Map() };
  function hurtOf(X, p) {                         // his injuries this season: [day hurt, day back, kind]
    const sw = D.rv < 10 && X.ijx != null ? X.ijx : null;      // a game from before the refit: injuries from day X.ijx on use the real counts
    const tag = `${X.seed}|${YR()}|${D.sim.day0}|${D.rv}|${sw}`; if (INJC.tag !== tag) INJC = { tag, m: new Map() };
    const had = INJC.m.get(p.id); if (had) return had;
    const pace = paceOf(), n = Math.round(spanOf().per) + 30;
    const draw = (salt, rate, K0) => { const rnd = mulberry32(hash32(`${salt}|${X.seed}|${YR()}|${p.id}`)), l = []; rnd();
      for (let t = 0; t < n; t++) {
        if (rnd() >= rate) continue;
        const K = K0 || injK(), len = Math.max(1, Math.round(Math.exp((p.grp === "G" ? K.gMu : K.mu) + K.sd * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd())))), u = rnd();
        l.push([Math.floor(t / pace), Math.ceil((t + 1 + len) / pace), len <= 2 && u < 0.12 ? "illness" : u < 0.545 ? "upper body" : "lower body"]);
        t += len;
      }
      return l; };
    let out = draw("hurt", riskOf(p));
    if (sw != null) { const old = out.filter((x) => x[0] < sw), end = old.length ? old[old.length - 1][1] : -1; out = old.concat(draw("hurt10", p.grp === "G" ? INJ10.gRate : riskOf(p) * INJ10.rate / INJ.rate, INJ10).filter((x) => x[0] >= sw && x[0] >= end)); }
    INJC.m.set(p.id, out);
    return out;
  }
  const hurtAt = (X, p, d) => (injOn(X) ? hurtOf(X, p).find((x) => x[0] < d && d < x[1]) || null : null);
  const ROS = new WeakMap();
  function rostersOf(W) {                         // every team's players in a given state of the league
    let r = ROS.get(W); if (r && r.PL === PL) return r.t;
    const t = {}; D.teams.forEach((x) => { t[x.team] = []; });
    PL.players.forEach((p) => { if (onTeam(W, p)) { const a = W.teamOf[p.id] || p.team; if (t[a]) t[a].push(p); } });
    ROS.set(W, { PL, t }); return t;
  }
  function injWorld(X, W) {                       // what injuries do to each team's strength (goals per 82) on any day
    const n = Math.round(spanOf().per), T = {}, ros = rostersOf(W), first = YR() === 2026;
    Object.entries(ros).forEach(([a, l]) => {
      const z = l.filter((p) => p.rp != null && (!first || !p.farm)).map((p) => ({ p, rp: p.rp, v: p.rp / availOf(riskOf(p), p.grp === "G", n), sp: hurtOf(X, p) })).sort((x, y) => y.rp - x.rp), g = z.filter((x) => x.p.grp === "G").slice(0, 2);
      const top = [], more = []; for (const [gr, k] of [["F", 13], ["D", 7]]) { const q = z.filter((x) => x.p.grp === gr); top.push(...(first ? q : q.slice(0, k))); if (!first) more.push(...q.slice(k)); }
      T[a] = { g, top, more };
    });
    const fit = (x, d, known) => !x.sp.some((s) => s[0] < d && d < s[1] && s[0] < known);
    return { wound: (a, d, known = Infinity) => {
      const t = T[a]; let w = 0, gone = 0;
      for (const x of t.top) if (fit(x, d, known)) w += x.v - x.rp; else { w -= x.rp; gone += 1; }
      if (gone) for (const x of t.more) { if (!gone) break; if (x.rp > 0 && fit(x, d, known)) { w += x.rp; gone -= 1; } }
      const [g1, g2] = t.g, b = g2 && fit(g2, d, known);
      if (g1) { if (fit(g1, d, known)) w += g1.v - g1.rp + (g2 ? (b ? g2.v - g2.rp : -g2.rp) : 0); else w += -g1.rp + (g2 ? (b ? Math.min(g1.rp, g2.v * 3) : 0) - g2.rp : 0); }
      return w;
    } };
  }
  // the players out at one of the season's stops (0 = the start); none once the summer has begun
  const stopDay = (pos) => (pos <= 0 ? 0 : pos > stopDays().length ? spanOf().last + 2 : stopDays()[pos - 1]);
  const NOBODY = new Set();
  function outAt(X, pos, more = 0) {              // more: only those out for at least that many days yet
    if (!injOn(X) || pos <= 0 || (pos > stopDays().length && !hidden(X))) return NOBODY;
    const d = stopDay(pos), out = new Set();
    PL.players.forEach((p) => { if (p.status === "roster" || p.farm || p.status === "fa") { const h = hurtAt(X, p, d); if (h && h[1] - d >= more) out.add(p.id); } });
    return out;
  }
  const ltirOk = (h) => h[1] - h[0] >= 24 && (Math.min(h[1], spanOf().last) - h[0]) * 84 / Math.max(150, spanOf().last) >= 10;
  /* What the injury is (David, Dec 22). The kind (upper body, lower body, illness) comes from the injury draw; the
     specific injury is picked from its own seed, so naming them changes nothing in any game. Shares follow NHL injury
     studies: groin/hip/thigh the most common region, then head (concussions), knee (mostly MCL sprains) and shoulder
     (AC-joint separations); hand and foot fractures (blocked shots) take weeks. An injury of two games or less is
     reported the way NHL teams do: "lower body, day-to-day". [name, weight, fewest games, most games] */
  const INJ_KIND = {
    "upper body": [["concussion", 30, 3, 99], ["shoulder separation", 18, 4, 30], ["shoulder surgery", 3, 40, 999], ["broken hand", 9, 12, 40], ["wrist injury", 7, 3, 25], ["back spasms", 9, 3, 12], ["back injury", 4, 10, 60], ["rib injury", 6, 3, 25], ["broken jaw", 3, 12, 40], ["elbow injury", 4, 3, 20], ["oblique strain", 5, 4, 20]],
    "lower body": [["groin strain", 24, 3, 25], ["hip injury", 6, 4, 30], ["hip surgery", 3, 40, 999], ["knee sprain (MCL)", 16, 5, 30], ["torn ACL", 3, 50, 999], ["ankle sprain", 11, 3, 15], ["high ankle sprain", 5, 12, 35], ["broken foot", 6, 12, 40], ["bruised foot", 5, 3, 8], ["hamstring strain", 7, 3, 20], ["thigh bruise", 5, 3, 8], ["Achilles injury", 1, 40, 999]],
  };
  function injName(X, p, h) {
    if (!h) return ""; if (h[2] === "illness") return "illness";
    const games = Math.max(1, Math.round((h[1] - h[0]) * paceOf()));
    if (games <= 2) return `${h[2]}, day-to-day`;
    const l = (INJ_KIND[h[2]] || []).filter((x) => games >= x[2] && games <= x[3]); if (!l.length) return h[2];
    let u = (hash32(`ik|${X.seed}|${YR()}|${p.id}|${h[0]}`) / 4294967296) * l.reduce((a, x) => a + x[1], 0);
    for (const x of l) { u -= x[1]; if (u <= 0) return x[0]; } return l[l.length - 1][0];
  }
  const PO_DAYS = [5, 19, 33, 47];      // each playoff round's day on the injury calendar, after the last regular-season day
  const backText = (h) => { const z = spanOf(); if (h[1] <= z.last) return `out until ${dayText(gmDate(h[1]))}`; const k = PO_DAYS.findIndex((x) => z.last + x >= h[1]); return k < 0 ? "out for the rest of the season, playoffs included" : k === 0 ? "out for the rest of the regular season, back for the playoffs" : `out through ${["the first round", "the second round", "the conference finals"][k - 1]} of the playoffs, back for ${["", "the second round", "the conference finals", "the Final"][k]}`; };
  // a player ruled out for the season and the playoffs comes off the cap in full (long-term injured reserve)
  /* Long-term injured reserve. Games before rule version 8: a man out for the season and the playoffs comes off
     the cap. From version 8 (December 20, 2026), the 2025 CBA as in force: a player out at least 24 days and 10
     games can go on LTIR; if he's out for the season and the playoffs his whole cap hit is relief, if he's
     coming back the team's relief for all such players is at most last season's average salary ($3.97M in
     2026-27). Relief lets a team go over the cap; it doesn't add to room it already had (`roomWith`). */
  function reliefOf(X, W, a, pos) {
    if (!injOn(X) || pos <= 0 || pos > stopDays().length) return 0;
    const d = stopDay(pos), end = spanOf().last + 62, hit = (p) => (W.signed[p.id] ? W.signed[p.id].aav : (p.aav || 0) * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)));
    if (D.rv < 8) return rostersOf(W)[a].reduce((t, p) => { const h = hurtAt(X, p, d); return t + (h && h[1] > end ? hit(p) : 0); }, 0);
    let full = 0, back = 0;
    rostersOf(W)[a].forEach((p) => { if (isFarm(W, p)) return; const h = hurtAt(X, p, d); if (!h || !ltirOk(h)) return; if (h[1] > end) full += hit(p); else back += hit(p); });
    return full + Math.min(back, LG_AVG(YR()));
  }
  const roomWith = (space, rel) => (D.rv < 8 ? space + rel : !rel ? space : space >= 0 ? Math.max(space, rel) : space + rel);
  /* ---- Getting better or worse as the season goes ----
     Games started from December 16, 2026 on (D.rv 4). In goals per 82 games:
     - Every player drifts over the season: young ones up on average, older ones down, with
       a spread of 1.3 (goalies 1.6) by the end of a full season. Fixed by the game's seed.
     - Your own lines count: each trio and pair has a fit (spread 1.6 and 1.1, a little less
       off position) that shows once they've played eight games together. It moves your goal
       difference while they're together, and part of it stays with the players.
     - A player under 24 gains from a bigger role than he's used to and loses sitting out.
     What a player gained beyond the normal drift for his age carries into next summer. */
  const prgOn = (X) => !!(X && X.seed && D.rv >= 4);
  let DRC = { tag: "", m: new Map() };
  /* From D.rv 5 on the moves follow what a player does. At every stop his points since the last
     one are set against what his rate, ice time, linemates and opponents promised (goalies:
     goals against what their team should have allowed). How much of a move that explains is
     what it explains in real seasons (FORM); the rest is play the box score doesn't show.
     Sizes come from how far real players' outlooks move in a year (see develop), the season
     being 193 of its 365 days: 1.2 to 1.6 goals per 82 games for regulars, about 0.5 for
     depth players. The yearly lean by age is the projections' own. */
  const DRIFT5 = [[21, 0.85], [23, 0.42], [25, 0.17], [27, 0], [29, -0.12], [32, -0.34], [35, -0.49], [99, -0.96]];
  const driftMean = (a) => (D.rv >= 5 ? DRIFT5.find(([x]) => a < x)[1] : a < 21 ? 1.4 : a < 23 ? 0.9 : a < 25 ? 0.4 : a < 29 ? 0 : a < 32 ? -0.3 : a < 35 ? -0.8 : -1.3);
  const moveSd = (p) => crOf(p) * RP1[p.grp] * Math.min(1.05, (p.age < 23 ? 0.72 : p.age < 26 ? 0.62 : 0.53) * Math.sqrt(Math.max(0, worth3(p) / crOf(p)) + 0.05)) * 0.727;
  function driftOf(X, p) {
    const tag = `${X.seed}|${YR()}`; if (DRC.tag !== tag) DRC = { tag, m: new Map() };
    let v = DRC.m.get(p.id); if (v != null) return v;
    const r = mulberry32(hash32(`drift|${tag}|${p.id}`)); r(); v = driftMean(p.age) + (p.grp === "G" ? 1.6 : 1.3) * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    DRC.m.set(p.id, v); return v;
  }
  const SEASON_DAYS = 193, segOf = (d) => stopDays().filter((x) => x <= d).length;
  const pgOf = (X, id, seg) => { let v = 0; for (let k = 0; k < seg; k++) v += ((X.pg || {})[k] || {})[id] || 0; return v; };
  const setPf = (X, v) => Object.defineProperty(X, "pf", { value: v, configurable: true, writable: true, enumerable: false });      // steps by part of the season, [from his results, from the rest]; kept with the results, not with the save
  const pfOf = (X, id, seg, k) => { let v = 0; const l = X.pf || []; for (let n = 0; n < seg && n < l.length; n++) { const z = l[n][id]; if (z) v += k != null ? z[k] : z[0] + z[1]; } return v; };
  const segEnd = (d) => segOf(d) + (d > spanOf().last ? 1 : 0);
  const progAt = (X, p, d) => (!prgOn(X) ? 0 : D.rv >= 5 ? driftMean(p.age) * Math.min(d, spanOf().last) / SEASON_DAYS + pfOf(X, p.id, segEnd(d)) + pgOf(X, p.id, segEnd(d)) : driftOf(X, p) * Math.min(d, spanOf().last) / SEASON_DAYS + pgOf(X, p.id, segEnd(d)));
  const progOf = (X, p, pos) => progAt(X, p, stopDay(pos));
  // the part of this season's change that lasts (point shares a season): what his own play moved, and 70% of what his lines did (70% of everything in older games)
  const carryOf = (X, p, pos) => (!prgOn(X) ? 0 : D.rv >= 5 ? (pfOf(X, p.id, segEnd(stopDay(pos))) + 0.7 * pgOf(X, p.id, segEnd(stopDay(pos)))) / RP1[p.grp] : 0.7 * (progOf(X, p, pos) - driftMean(p.age) * Math.min(stopDay(pos), spanOf().last) / SEASON_DAYS) / RP1[p.grp]);
  // one part of the season for everyone who played in it: xp = id -> [points expected, points made, games, expected at his old rate]
  function stepsOf(X, k, xp, W) {
    const at = [0].concat(stopDays()), from = at[k], to = k + 1 < at.length ? at[k + 1] : spanOf().last, sh = Math.sqrt(Math.max(0, to - from) / SEASON_DAYS), out = {}, sum = { F: [0, 0], D: [0, 0], G: [0, 0] };
    Object.entries(xp).forEach(([id, x]) => { const p = PBY[id]; if (p) { sum[p.grp][0] += x[0]; sum[p.grp][1] += x[1]; } });
    const all = Object.values(rostersOf(W)).flat(); if (D.rv >= 19 && YR() === 2026) { const on = new Set(all.map((p) => p.id)); Object.keys(xp).forEach((id) => { if (!on.has(+id) && PBY[id] && PBY[id].grp) all.push(PBY[id]); }); }      // rule 19: the other teams' call-ups move by how they play, like yours
    [all].forEach((l) => l.forEach((p) => {
      const x = xp[p.id], m = moveSd(p) * sh, rho = FORM[p.grp], t = sum[p.grp], ex = x ? x[0] * (t[0] ? t[1] / t[0] : 1) : 0, z = x && ex > 0.5 ? Math.max(-2.5, Math.min(2.5, (p.grp === "G" ? ex - x[1] : x[1] - ex) / Math.sqrt(1.2 * ex + 0.5))) : 0, e = Math.max(-2.5, Math.min(2.5, normal(hash32(`pf|${X.seed}|${YR()}|${k}|${p.id}`))));
      const a = Math.round(m * rho * z * 100) / 100, b = Math.round(m * Math.sqrt(1 - rho * rho) * e * (x ? 1 : 0.6) * 100) / 100; if (a || b) out[p.id] = [a, b];
    }));
    return out;
  }
  /* Rule 15 (David, Dec 24: "do guys do well playing with specific types?"): a small style term in a line's fit, on
     top of the hidden chemistry. The research is thin: Stimson's clustering of NHL forwards (Hockey-Graphs, 2017)
     found lines need someone who can pass, with three balanced forwards above three shooters and a balanced
     forward able to carry two shooters; among 13 elite defence pairs, 10 had one partner with at least twice the
     other's points (Yahoo Sports). So: forwards +0.5 for a shooter (sniper, power forward) with a playmaker, +0.25
     with a balanced passer (scoring or two-way forward), -0.5 for two or more shooters with nobody to pass;
     defence +0.3 for an offensive man with a defensive one (shutdown, stay-at-home, physical), -0.3 for two
     offensive men, who both join the rush. Goals per 82 for the team, like the rest of the fit. */
  function styleFit(ids, kind) {
    const t = ids.map((id) => { const st = PBY[id] && styleOf(PBY[id]); return st ? st.t : ""; });
    if (kind === "D") {
      const off = t.filter((x) => x === "Offensive defenceman").length, def = t.filter((x) => ["Shutdown defenceman", "Stay-at-home defenceman", "Physical defenceman"].includes(x)).length;
      return off === 2 ? { v: -0.3, say: "two offensive defencemen: both join the rush" } : off && def ? { v: 0.3, say: "an offensive defenceman with a defensive partner" } : { v: 0, say: "" };
    }
    const sh = t.filter((x) => x === "Sniper" || x === "Power forward").length, pm = t.filter((x) => x === "Playmaker").length, bal = t.filter((x) => x === "Scoring forward" || x === "Two-way forward").length;
    return sh && pm ? { v: 0.5, say: "a shooter with a playmaker" } : sh >= 2 && !bal ? { v: -0.5, say: "shooters with nobody to set them up" } : sh && bal ? { v: 0.25, say: "a shooter with a forward who can pass" } : { v: 0, say: "" };
  }
  // how a line's men suit each other (hidden until they've played together) and their positions
  function fitOf(X, ids, kind) {
    const l = ids.map((id) => PBY[id]); if (l.some((p) => !p)) return 0;
    const r = mulberry32(hash32(`fit|${(X.root || X).fz}|${ids.slice().sort((a, b) => a - b).join()}`)); r(); const z = Math.max(-1.8, Math.min(1.8, Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())));
    /* Rule 14 (David, Dec 24: "do positions really matter?"): wingers on their off wing lose nothing (studies find
       off-wing forwards score as well or better and defend no worse), a defenceman on his off side still costs a
       little (balanced pairs outshoot same-handed ones), a non-centre at centre costs the most among forwards, and
       a player out of his group costs a lot: a forward on defence 4, a defenceman up front 1.5. */
    if (D.rv >= 14) {
      const sty = D.rv >= 15 ? styleFit(ids, kind).v : 0;
      if (kind === "D") return 1.1 * z + sty - l.reduce((t, p, i) => t + (p.grp !== "D" ? 4 : plays(p, i ? "RD" : "LD") ? 0 : 0.4), 0);
      return 1.6 * z + sty - (plays(l[1], "C") ? 0 : 1.2) - l.reduce((t, p) => t + (p.grp !== "F" ? 1.5 : 0), 0);
    }
    if (kind === "D") return 1.1 * z - (plays(l[0], "LD") ? 0 : 0.4) - (plays(l[1], "RD") ? 0 : 0.4);
    return 1.6 * z - (plays(l[0], "L") ? 0 : 0.3) - (plays(l[1], "C") ? 0 : 1.2) - (plays(l[2], "R") ? 0 : 0.3);
  }
  const lineKey = (ids) => ids.slice().sort((a, b) => a - b).join("-");
  // what playing with these lines from stop k to the next does: the team's goals per 82, and each player's progress
  function segEffect(X, N, k) {
    const L = N.L, share = ((k < stopDays().length ? stopDays()[k] : spanOf().last) - stopDay(k)) / SEASON_DAYS, units = [...L.F.map((l) => [l, "F"]), ...L.D.map((l) => [l, "D"])], pg = {}, m = minutesIn(L); let fit = 0;
    units.forEach(([ids, kind]) => { const f = ids.every(Boolean) ? fitOf(X, ids, kind) : 0; fit += f; ids.forEach((id) => { if (id) pg[id] = (pg[id] || 0) + 0.8 * f / ids.length * share; }); });
    /* Rule 19 (David, Dec 25: "does how much you play a guy affect his progression?"): not any more. The best test,
       Hoey (2024, University of Liverpool working paper 202406), uses teammates' injuries as a natural experiment
       on 734 entry-level contracts (2010-11 to 2018-19): extra NHL ice time raised a rookie's next contract and his
       chance of being kept, but not his scoring afterwards, and NHL and AHL games were worth about the same; the
       author puts the pay gap down to teams learning what they had. Studies that find more ice time goes with
       better careers (Last Word on Sports, 2023: 545 forwards drafted 2005-15) don't separate cause from coaches
       giving minutes to the players who are already better. So minutes and press-box games no longer move a player;
       how he plays still does, and so does how his line fits. */
    if (D.rv < 19) N.ros.forEach((p) => { if (p.grp === "G" || p.age >= 24) { if (p.grp !== "G" && !m[p.id] && !p.farm) pg[p.id] = (pg[p.id] || 0) - 0.4 * share; return; } const x = m[p.id] ? Math.max(-0.8, Math.min(1.2, 0.25 * (m[p.id] - minsOf(p)))) : p.farm ? 0 : -1.2; pg[p.id] = (pg[p.id] || 0) + x * share; });
    Object.keys(pg).forEach((id) => { pg[id] = Math.round(pg[id] * 1000) / 1000; });
    return { fit, pg };
  }
  // every team's drift, and injuries if they're on, as goals per 82 on any day
  function dayWorld(X, W) {
    const J = injOn(X) ? injWorld(X, W) : null; if (!prgOn(X)) return J;
    if (D.rv >= 5) {                                // what's happened by the last stop, and the lean of age since
      const A = {}, B = {}, last = spanOf().last, seg = (X.pf || []).length; Object.entries(rostersOf(W)).forEach(([a, l]) => { const z = l.filter((p) => p.rp != null && (YR() !== 2026 || !p.farm)).sort((x, y) => y.rp - x.rp), top = (g, k) => z.filter((p) => p.grp === g).slice(0, k), gs = top("G", 2), sk = top("F", 13).concat(top("D", 7)), f = (h) => sk.reduce((t, p) => t + h(p), 0) + gs.reduce((t, p, i) => t + h(p) * (i ? 0.3 : 0.7), 0); A[a] = f((p) => pfOf(X, p.id, seg)); B[a] = f((p) => driftMean(p.age)); });
      const mA = Object.values(A).reduce((t, v) => t + v, 0) / 32, mB = Object.values(B).reduce((t, v) => t + v, 0) / 32;
      return { hurt: (a, d) => (J ? J.wound(a, d) : 0), wound: (a, d, known = Infinity) => (J ? J.wound(a, d, known) : 0) + A[a] - mA + (B[a] - mB) * Math.min(d, known, last) / SEASON_DAYS };
    }
    const A = {}, first = YR() === 2026; Object.entries(rostersOf(W)).forEach(([a, l]) => { const z = l.filter((p) => p.rp != null && (!first || !p.farm)).sort((x, y) => y.rp - x.rp), top = (g, k) => z.filter((p) => p.grp === g).slice(0, k), gs = top("G", 2); A[a] = top("F", 13).concat(top("D", 7)).reduce((t, p) => t + driftOf(X, p), 0) + gs.reduce((t, p, i) => t + driftOf(X, p) * (i ? 0.3 : 0.7), 0); });
    const mean = Object.values(A).reduce((t, v) => t + v, 0) / 32, last = spanOf().last;
    return { hurt: (a, d) => (J ? J.wound(a, d) : 0), wound: (a, d, known = Infinity) => (J ? J.wound(a, d, known) : 0) + (A[a] - mean) * Math.min(d, known, last) / SEASON_DAYS };
  }
  let LIVE = null;                                // the game and day whose progress counts in ratings (set while a page is drawn)
  const rpLive = (p) => rpOf(p) + (LIVE ? progAt(LIVE.X, p, LIVE.d) : 0);
  const STATE = new WeakMap();                    // a paused run's league state, for making offers
  function leagueRun(g, upto, need) {              // a look back at an earlier stop mustn't replace how players have moved since
    const was = g.pf, r = runLeague(g, upto, need), last = stopDays().length + 1;
    if (was && Math.min(upto, last) < Math.min(g.pos || 0, last)) setPf(g, was);
    return r;
  }
  function runLeague(g, upto, need) {
    CLX = g;                                       // drawn trade clauses belong to this game
    const mine = g.team, stopsAt = stopDays(), segs = stopsAt.length + 1, end = upto >= segs, fx = g.fx || {}, fxUsed = Object.entries(fx).filter(([k, v]) => +k < upto && v);
    const used = g.moves.filter((m) => (m.at || 0) < upto), key = JSON.stringify([g.seed, mine, upto, used.map((m) => [m.type, m.a, m.b, m.ga, m.gb, m.ret, m.p, m.t, m.aav, m.y, m.at || 0])].concat(fxUsed.length ? [fxUsed] : [], injOn(g) ? ["inj"] : [], prgOn(g) ? ["prg"] : [], end && g.pofx && Object.values(g.pofx).some(Boolean) ? [["po", g.pofx]] : [], end && g.pofg && Object.keys(g.pofg).length ? [["pg", g.pofg]] : [], end && poGL(g) ? ["gl"] : [], g.xs && g.xs.length ? [["xs", g.xs]] : [], end && poSigns(g).length ? [["ps", poSigns(g).map((m) => [m.p, m.at])]] : []));
    const slot = (g.pre || "") + (end ? "end" : upto), store = FZ && FZ.id === g.fz ? FZ.runs : {}, hit = store[slot];
    if (hit && hit.key === key && (!need || STATE.has(hit)) && need !== "log") { if (hit.pf) setPf(g, hit.pf); return hit; }
    const S = D.sim, st = D.settings, names = D.teams.map((t) => t.team), idx = Object.fromEntries(names.map((a, i) => [a, i]));
    const rnd = mulberry32((g.seed ^ 0x5bd1e995) >>> 0), days = S.days || S.games.map(() => 0);
    const games = S.games.map((x, j) => ({ j, h: idx[x[0]], a: idx[x[1]], d: days[j] })).sort((x, y) => x.d - y.d || x.j - y.j);
    const pts = names.map((a) => team(a).pts), rw = names.map((a) => S.rw[a] || 0), gp = names.map((a) => team(a).gp), P = new Float64Array(games.length);
    const at = (i) => used.filter((m) => (m.at || 0) === i), all = at(0), ai = [], dl = deadlineDay();
    const tilt = (d, i) => (fx[i] ? { ...d, [mine]: (d[mine] || 0) + fx[i] } : d);             // your own lines, from each stop on
    let W = gmWorld({ moves: all }), R = teamRatings(tilt(W.delta, 0)), k = 0, seg = 0, log = "";
    const inj = injOn(g) || prgOn(g), edge = (x, d, J, known) => R[x[0]] - R[x[1]] + st.home_edge + slope[x[0]] * J.wound(x[0], d, known) - slope[x[1]] * J.wound(x[1], d, known);
    let J = null, slope = {}, PO = P;
    const ready = () => { if (!inj) return; J = dayWorld(g, W); const R5 = teamRatings(tilt(Object.fromEntries(names.map((a) => [a, (W.delta[a] || 0) + 5])), seg)); names.forEach((a) => { slope[a] = (R5[a] - R[a]) / 5; }); };
    const guess = (d) => { if (!inj) return P; PO = Float64Array.from(P); for (let i = k; i < games.length; i++) PO[games[i].j] = 1 / (1 + Math.exp(-edge(S.games[games[i].j], games[i].d, J, d))); return PO; };       // the odds at a stop know only the injuries so far
    const L = leagueState(W, mine, rnd); L.from = g.tf || 0;
    const sr = prgOn(g) && D.rv >= 5 ? statRun(g, all, () => log) : null; if (sr) setPf(g, sr.pf);
    const rate = () => { ready(); for (let i = k; i < games.length; i++) { const x = S.games[games[i].j]; P[games[i].j] = 1 / (1 + Math.exp(-(R[x[0]] - R[x[1]] + st.home_edge))); } };
    const update = () => { W = gmWorld({ moves: all }); R = teamRatings(tilt(W.delta, seg)); rate(); };
    const playTo = (d) => { for (; k < games.length && games[k].d < d; k++) { const x = games[k]; if (inj) P[x.j] = 1 / (1 + Math.exp(-edge(S.games[x.j], x.d, J))); const hw = rnd() < P[x.j], ot = rnd() < st.p_ot; log += (hw ? 0 : 2) + (ot ? 1 : 0); gp[x.h] += 1; gp[x.a] += 1; if (hw) { pts[x.h] += 2; if (ot) pts[x.a] += 1; else rw[x.h] += 1; } else { pts[x.a] += 2; if (ot) pts[x.h] += 1; else rw[x.a] += 1; } } };
    const poisson = (m) => { let n = 0, q = Math.exp(-m), u = rnd(), c = q; while (u > c && n < 60) { n += 1; q *= m / n; c += q; } return n; };
    const done = (x) => {
      const you = gmWorld({ moves: used }), res = { key, end, log, W, all, moves: ai, pts, rw, gp, delta: Object.fromEntries(names.map((a) => [a, (W.delta[a] || 0) - (you.delta[a] || 0)])), ...x };
      if (sr) { res.pf = sr.pf.slice(); setPf(g, res.pf); SC.set(res, sr.finish()); }
      STATE.set(res, L);
      store[slot] = res;
      fzRuns();
      return res;
    };
    /* From D.rv 6 the other teams keep to the 23-man limit too (a bigger real roster in the first season keeps its
       own size): after a day's trades a team that's over sends its least-used men to the minors, waiver-exempt
       ones first, at the buried-contract cap relief. None after the deadline, when the limit is lifted. */
    const lim = {}, trimAI = (d) => {
      if (D.rv < 6 || d >= dl) return 0;
      const R0 = rostersOf(W), fresh = new Set(all.filter((m) => m.type === "trade" && m.day === d).flatMap((m) => m.ga.concat(m.gb))); let n = 0;
      names.forEach((a) => {
        if (a === mine) return;
        const mx = lim[a] || (lim[a] = YR() === 2026 ? Math.max(23, PL.players.filter((p) => p.team === a && p.status === "roster").length) : 23);
        const act = R0[a].filter((p) => !isFarm(W, p) && !(injOn(g) && hurtAt(g, p, d))); if (act.length <= mx) return;
        const cnt = { F: 0, D: 0, G: 0 }; act.forEach((p) => { cnt[p.grp] += 1; });
        const ex = (p) => p.age < 25 && (p.cgp || 0) < 160, l = act.filter((p) => (p.aav != null || W.signed[p.id]) && !fresh.has("p" + p.id) && !(D.rv >= 16 && ((k) => k && k.on && k.k === "NMC")(clauseOf(p, g)))).sort((x, y) => rpOf(x) - (ex(x) ? 0.3 : 0) - rpOf(y) + (ex(y) ? 0.3 : 0));
        for (let k = act.length - mx; k > 0; ) {
          const p = l.find((q) => cnt[q.grp] > ({ F: 13, D: 7, G: 2 })[q.grp]) || l.find((q) => cnt[q.grp] > ({ F: 12, D: 6, G: 2 })[q.grp]); if (!p) break;
          l.splice(l.indexOf(p), 1); cnt[p.grp] -= 1; k -= 1; n += 1;
          const r = W.retained[p.id], hit = W.signed[p.id] ? W.signed[p.id].aav : (p.aav || 0) * (r ? 1 - r.pct / 100 : 1), off = Math.round(Math.min(hit, minIn(YR()) + 0.375) * 1000) / 1000;
          /* Rule 21: a man who isn't waiver-exempt goes on waivers first, and another team can claim him (the worst by
             points percentage first, as after November 1; the claimer takes his whole cap hit). Same odds as yours:
             3% for a man worth nothing in trade, up to 90% for a valuable one; nobody claims a cap hit over $4.5M. */
          if (D.rv >= 21 && !ex(p) && !W.signed[p.id] && hit <= 4.5 && mix01(`aiw|${g.seed}|${d}|${p.id}`) < Math.max(0.03, Math.min(0.9, 0.08 + 0.1 * Math.max(0, p.value)))) {
            const by = names.filter((b) => b !== a && b !== mine && L.T[b].space >= hit).sort((x, y) => pts[idx[x]] / Math.max(1, gp[idx[x]]) - pts[idx[y]] / Math.max(1, gp[idx[y]]))[0];
            if (by) { const m = { type: "trade", a, b: by, ga: ["p" + p.id], gb: [], ret: {}, main: p }; applyTrade(L, m); const x = { type: "trade", a, b: by, ga: m.ga, gb: [], ret: {}, day: d, date: gmDate(d), main: p.id, size: Math.max(p.value, 0) + 0.3 * Math.abs(rpOf(p)), waiv: 1 }; ai.push(x); all.push(x); continue; }
          }
          all.push({ type: "down", t: a, p: p.id, aav: -off, day: d, ai: 1, ...(jrBound(p) ? { jr: 1 } : {}) }); L.T[a].ros = L.T[a].ros.filter((q) => q !== p); L.T[a].space += off;
        }
      });
      return n;
    };
    rate();
    const xs = (D.xs || []).filter((d) => !TRADE_DAYS.some(([b]) => dl - b === d)), plan = TRADE_DAYS.concat(xs.map((d) => [dl - d, -1])).sort((a, b) => b[0] - a[0]);
    for (const [before, avg] of plan) {
      const d = dl - before;
      if (d < 1) continue;
      playTo(d); L.day = d;
      if (injOn(g)) {                               // who's hurt today, who'll be out three weeks or more, and cap room for men lost for the season
        L.now = new Set(); L.out = new Set(); L.rel = L.rel || {};
        Object.entries(rostersOf(W)).forEach(([a, l]) => { let r = 0; l.forEach((p) => { const h = hurtAt(g, p, d); if (!h) return; L.now.add(p.id); if (h[1] - d >= 21) L.out.add(p.id); if (h[1] > spanOf().last + 62) r += (p.aav || 0) * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)); }); L.T[a].space += r - (L.rel[a] || 0); L.rel[a] = r; });
      }
      if (stopsAt.includes(d)) {
        seg += 1;
        if (sr) { sr.feed(); sr.close(seg); update(); }
        if (seg === upto) return done({ day: d, odds: oddsFrom(pts, rw, games.slice(k), guess(d), mulberry32(g.seed + 977 * upto), 400) });
        const mv = at(seg);
        if (mv.length) { mv.forEach((m) => { if (m.type === "trade") { applyTrade(L, m); if (m.claim) { const dn = all.find((x) => x.type === "down" && x.ai && "p" + x.p === m.gb[0]); if (dn) L.T[m.b].space += dn.aav; } } else if (PBY[m.p] && m.type !== "ext") { if (m.type === "sign") L.T[m.t].ros.push(PBY[m.p]); L.T[m.t].space -= m.aav; } all.push({ ...m, day: d }); }); update(); } else if ((fx[seg] || 0) !== (fx[seg - 1] || 0)) update();
      }
      if (avg < 0) continue;                        // an extra stop for an injury: no trading day, and nothing drawn
      const want = poisson(avg), odds = oddsFrom(pts, rw, games.slice(k), guess(d), rnd, 120);
      let made = 0;
      for (let w = 0; w < want; w++) {
        const swap = rnd() < SWAP_SHARE;
        let m = null;
        for (let tries = 0; !m && tries < 12; tries++) m = swap ? tradeSwap(L, odds, rnd) : tradeForFutures(L, odds, rnd);
        if (!m) continue;
        applyTrade(L, m); made += 1;
        const x = { type: "trade", a: m.a, b: m.b, ga: m.ga, gb: m.gb, ret: m.ret, day: d, date: gmDate(d), main: m.main.id, size: Math.max(m.main.value, 0) + 0.3 * Math.abs(rpOf(m.main)), modes: m.modes, odds: [odds[m.a], odds[m.b]] };
        ai.push(x); all.push(x);
      }
      if (made) update();
      if (trimAI(d)) update();
    }
    playTo(Infinity); if (sr) { sr.feed(); sr.close(segs); ready(); }
    let po = inj ? [5, 19, 33, 47].map((n) => Object.fromEntries(names.map((a) => [a, R[a] + slope[a] * J.wound(a, spanOf().last + n)]))) : null;
    const pf = g.pofx && Object.values(g.pofx).some(Boolean) ? g.pofx : null;
    let gl = null;
    if (poGL(g)) {      // rule 12: your lines' change for each playoff game, against the round's starting value already in po
      const R5g = teamRatings(tilt({ ...W.delta, [mine]: (W.delta[mine] || 0) + 5 }, seg)), slg = (R5g[mine] - R[mine]) / 5, ch = [];
      Object.entries(g.pofx || {}).forEach(([r, v]) => ch.push([+r, 1, v])); Object.entries(g.pofg || {}).forEach(([k, v]) => { const [r, gm] = k.split(".").map(Number); ch.push([r, gm, v]); });
      ch.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      const at = (r, k) => { let v = 0; ch.forEach((x) => { if (x[0] < r || (x[0] === r && x[1] <= k)) v = x[2]; }); return v; }, effR = (r) => { const k2 = pf ? Object.keys(pf).map(Number).filter((x) => x <= r).sort((x, y) => y - x)[0] : undefined; return k2 != null ? pf[k2] : 0; };
      const adj = {}; for (let r = 1; r <= 4; r++) adj[r] = [1, 2, 3, 4, 5, 6, 7].map((k) => slg * (at(r, k) - effR(r)));
      gl = { me: names.indexOf(mine), adj };
    }
    if (pf) { const R5 = teamRatings(tilt({ ...W.delta, [mine]: (W.delta[mine] || 0) + 5 }, seg)), sl = (R5[mine] - R[mine]) / 5; po = [1, 2, 3, 4].map((r, i) => { const b0 = po ? po[i] : { ...R }, k2 = Object.keys(pf).map(Number).filter((x) => x <= r).sort((x, y) => y - x)[0]; return k2 != null ? { ...b0, [mine]: b0[mine] + sl * pf[k2] } : b0; }); }
    return done({ R: seasonSim(R, 4000, g.seed, { P, po, gl, hist: true, first: { pts, rw } }) });
  }

  /* ---- Offers to you ----
     Made by the same trade engine the other teams use with each other, with your
     team on one side: out of the race, they call about your veterans; in it,
     sellers offer you theirs; in between, some of each, plus swaps. The other team
     opens with a package that suits it. "Ask for more" gets its best offer, if it
     has one, but one time in four it walks away. */
  function makeOffers(L, odds, mine, rnd, stage, n, X) {
    const want = n != null ? n : stage === dlIdx() ? 6 : D.stops ? 3 : 4, o = odds[mine], mix = o >= 0.6 ? [0.15, 0.55] : o <= 0.25 ? [0.7, 0.05] : [0.4, 0.35], out = [], from = {}, asked = {};
    const side = (cs, ret, m) => packageValue(cs.map((c) => assetVal(c)[m] + (ret[c] ? retVal(PBY[+c.slice(1)], ret[c], m) : 0)));
    for (let tries = 0; out.length < want && tries < 200; tries++) {
      const u = rnd(), tgt = -0.05 + 0.13 * rnd();
      const x = u < mix[0] ? tradeForFutures(L, odds, rnd, { seller: mine, tgt }) : u < mix[0] + mix[1] ? tradeForFutures(L, odds, rnd, { buyer: mine, tgt }) : tradeSwap(L, odds, rnd, { with: mine, tgt });
      if (!x) continue;
      const me = x.a === mine ? "a" : "b", them = me === "a" ? x.b : x.a, mG = x.modes[me === "a" ? 0 : 1], mT = x.modes[me === "a" ? 1 : 0];
      const view = (ga, gb) => { const give = me === "a" ? ga : gb, get = me === "a" ? gb : ga; return { give, get, r: [gradeR(side(get, x.ret, mG), side(give, x.ret, mG)), gradeR(side(give, x.ret, mT), side(get, x.ret, mT))] }; };
      const v = view(x.ga, x.gb), key = v.give.concat(v.get).sort().join(), tag = "p" + x.main.id;
      if (X && stage > 0 && injOn(X) && v.give.concat(v.get).some((a) => a[0] === "p" && PBY[+a.slice(1)] && hurtAt(X, PBY[+a.slice(1)], stopDay(stage)))) continue;      // nobody offers or asks for a man who's hurt right now (David, Dec 22)
      if (from[them] || (asked[tag] || 0) >= 2 || out.some((y) => y.key === key)) continue;
      from[them] = 1; asked[tag] = (asked[tag] || 0) + 1;
      out.push({ id: `${stage}-${out.length}`, key, from: them, ret: x.ret, main: x.main.id, modes: [mG, mT], ...v, alt: x.alt ? view(x.alt.ga, x.alt.gb) : null, walk: rnd() < 0.25, st: "open", asked: false });
    }
    return out;
  }
  const hash32 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  /* hash32's top bits barely change between strings that differ only at the end, so hash32(k + id) / 2^32 for ids in a
     row (a made-up draft class is -2027001 to -2027256) comes out nearly the same for runs of players: in one test,
     none of 32 draftees came under 0.2 and all came under 0.35 in the next class. mix01 runs it through MurmurHash3's
     finalizer first: spread evenly (6, 7, 8, 4 of 32 under 0.2 in four classes). New draws use it, and rule 20 moves
     the prospect-path draws to it. */
  const mix01 = (s) => { let h = hash32(s); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const pathU = (k) => (D.rv >= 20 ? mix01(k) : hash32(k) / 4294967296);
  // rule 21: the other draws whose key ends with a player's id (measured: neighbours' draws correlated 0.7 to 0.9;
  // keys with something after the id were fine), so retirements, waiver claims, free agents' asks, offer-sheet asks,
  // RFA signing days, contract-talk answers, other teams' trade blocks and clause decisions no longer come in runs
  const u21 = (k) => (D.rv >= 21 ? mix01(k) : hash32(k) / 4294967296);
  // after deadline day: players a team gets can't play for it until next season, so nobody calls and the game closes trading until the summer
  const pastDl = (pos) => pos > dlIdx() && pos <= stopDays().length;
  function offersAt(g, stage) {                   // makes a stop's offers once; they stay as made
    if (!g.team || pastDl(stage)) return []; CLX = g;
    const tag = stage === 0 ? `${g.team}|${D.generated_utc}${g.pre ? "|" + g.born : ""}` : `${g.seed}|${stage}`;
    if (g.off[stage] && g.off[stage].tag === tag) return g.off[stage].list;
    const rnd = mulberry32(hash32(tag));
    let L, odds;
    if (stage === 0) { L = leagueState(gmWorld({ moves: g.moves }), g.team, rnd); L.from = g.tf || 0; odds = Object.fromEntries(D.teams.map((x) => [x.team, x.playoff_prob])); }
    else { const run = leagueRun(g, stage, true); L = STATE.get(run); odds = run.odds; }
    const dir = (g.root || g).dir; if (dir) odds = { ...odds, [g.team]: { win: 0.8, bal: 0.45, reb: 0.1 }[dir] };
    g.off[stage] = { tag, list: makeOffers(L, odds, g.team, rnd, stage, null, g).filter((o) => D.rv < 16 || clauseFree(g, o.give, o.from) && clauseFree(g, o.get, g.team)) };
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
    const g = activeSeason(root);
    if (g.root) openSeason(root, g.n);
    const why = within(gmData(g), () => {
      const { W, over } = gmNow(g);
      if (over && (hidden(g) || m.type !== "trade")) return `Your ${seasonLabel(YR())} season is over.`;
      if (over) return addSummerTrade(g, m) || "ok";
      if (m.type === "trade" && pastDl(gmNow(g).pos)) return "The trade deadline has passed: trading opens again in the summer.";
      if (m.type === "sign") return !PBY[m.p] || PBY[m.p].status !== "fa" || W.signed[m.p] ? "He isn't available in your GM game." : "";
      for (const [a, cs] of [[m.a, m.ga], [m.b, m.gb]]) for (const c of cs) if (!holds(W, a, c)) {
        const p = c[0] === "p" ? PBY[+c.slice(1)] : null, now = p && (W.teamOf[p.id] || p.team);
        return `In your GM game, ${p ? p.name + (now && team(now) ? ` plays for ${team(now).name}` : " isn't available") : `${team(a).name} no longer own that pick`}.`;
      }
      return "";
    });
    if (why === "ok") { gmSave(root); return true; }
    if (why) { alertBox(why); return false; }
    if (!root.fz) fzTake(root);
    within(gmData(g), () => { const n = gmNow(g), odds = n.run ? n.run.odds[g.team] : team(g.team).playoff_prob, x = { ...m, at: n.pos }; if (m.type === "trade") x.gr = tradeGrade(m, g.team, m.mode || myMode(root, odds)); delete x.mode; g.moves.push(x); });
    gmSave(root);
    return true;
  }
  /* The trade builder inside your game: the site's data with your game's rosters,
     picks, cap hits and playoff odds in place of the real ones. */
  let WB = null;
  /* A hurt player is worth less in a trade by the part of this season he'll miss (and of next, for a very long
     absence): nobody pays for games he won't play. Rule version 8 on. */
  function hurtCut(g, q, h, pos) {
    if (!h || !q.s) return q;
    const last = spanOf().last, d = stopDay(pos), miss = Math.max(0, Math.min(1, (Math.min(h[1], last) - d) / Math.max(1, last - d))), x0 = (q.s[0] || 0) * miss, x1 = h[1] > last + 120 ? (q.s[1] || 0) * Math.min(1, (h[1] - last - 120) / 180) : 0, cut = x0 + 0.9 * x1;
    if (cut > 0.01) { q.s = q.s.slice(); q.s[0] = (q.s[0] || 0) - x0; if (q.s.length > 1) q.s[1] -= x1; q.value -= cut; if (q.pvalue != null) q.pvalue -= cut; q.hcut = Math.round(cut * 10) / 10; }
    return q;
  }
  /* This season's draft picks valued from where each team stands in your game (David, Dec 23: a last-place team's
     pick still had its value from the real standings). The run's 4,000 simulated finishes give each team's chance of
     every draft slot; a pick's value is the trade value of each slot (the same curve the site uses) times its chance. */
  // mid-season: each team's chance of each draft slot from its points so far and its pace over the games left (regressed toward the league's 1.12 points a game), the lottery drawn as in the real draft; its own random numbers, so it changes no result
  function slotHistOf(run) {
    if (run._sh) return run._sh;
    const n = D.teams.length, per = spanOf().per, rnd = mulberry32(hash32(`slots|${run.key}`)), N = 2000, H = D.teams.map(() => new Array(32).fill(0)), z = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const mu = D.teams.map((_, i) => { const pts = run.pts[i] || 0, gp = run.gp[i] || 0, rem = Math.max(0, per - gp); return [pts + rem * (pts + 11.2) / (gp + 10), Math.sqrt(rem) * 0.85]; });
    for (let s = 0; s < N; s++) { const f = mu.map(([m, sd]) => m + sd * z()), ord = D.teams.map((_, i) => i).sort((a, b) => f[a] - f[b]), lot = lotteryDraw(rnd); ord.forEach((i, k) => { const sl = k < 16 ? lot[k] : k + 1; if (sl >= 1 && sl <= n) H[i][sl - 1] += 1 / N; }); }
    Object.defineProperty(run, "_sh", { value: H, enumerable: false, configurable: true });
    return H;
  }
  function livePick(run, r) {
    const R = run && run.R, i = D.teams.findIndex((t) => t.team === r.original), h = i < 0 ? null : R && R.hist ? R.hist[R.names.indexOf(r.original)] : run && run.pts && run.gp ? slotHistOf(run)[i] : null;
    if (!h || r.year !== YR() + 1 || !D.curve) return r;
    let v = 0, a = 0; h.forEach((q, n) => { const no = 32 * (r.round - 1) + n + 1, cv = D.curve[Math.min(224, no) - 1]; v += q * (cv ? cv.trade[0] : 0); a += q * no; });
    return { ...r, value: Math.round(v * (r.prob < 0.995 ? r.prob : 1) * 100) / 100, value_if_owned: Math.round(v * 100) / 100, avg_overall: Math.round(a * 10) / 10 };
  }
  function gmBundle(g) {
    const { pos, run, W } = gmNow(g), key = JSON.stringify([g.fz, g.pre || "", g.born || 0, D.generated_utc, pos, run && run.key, g.moves]);
    if (WB && WB.key === key) return WB.b;
    const k = PL.meta.contracts ? PL.meta.contracts.k_share : 0.023, played = PL.meta.season_share_played || 0, dead = {};
    const players = PL.players.map((p) => {
      const sg = W.signed[p.id], r = W.retained[p.id], to = W.teamOf[p.id];
      if (prgOn(g) && pos > 0 && (p.status === "roster" || sg)) {
        const dv = carryOf(g, p, pos); if (Math.abs(dv) >= 0.08) { let v = 0; const s2 = p.s.map((x, n) => { const y = Math.max(0, x + dv * Math.pow(0.9, n)); v += Math.pow(0.9, n) * (y - x) * (n >= (p.ctlf || 0) ? p.ctlw || 0.5 : 1); return y; }); p = { ...p, s: s2, value: p.value + v, pvalue: p.pvalue != null ? p.pvalue + v : undefined }; }
      }
      if (!to) return pos > 0 && injOn(g) && hurtAt(g, p, stopDay(pos)) ? hurtCut(g, { ...p, hurt: backText(hurtAt(g, p, stopDay(pos))) }, hurtAt(g, p, stopDay(pos)), pos) : p;
      const q = { ...p, team: to };
      if (pos > 0 && injOn(g)) { const h = hurtAt(g, p, stopDay(pos)); if (h) q.hurt = backText(h); }
      if (sg && sg.el) Object.assign(q, { status: "roster", aav: sg.aav, aav_est: false, elc: true, yl: sg.y, exp: YR() + sg.y, fa: "RFA" });
      else if (sg) {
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
      if (q.hurt) hurtCut(g, q, hurtAt(g, p, stopDay(pos)), pos);
      return q;
    });
    const top = {};
    D.picks.forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    D.teams.forEach((x) => { const r = reliefOf(g, W, x.team, pos); if (r && !D.capRoom) dead[x.team] = (dead[x.team] || 0) - r; });
    const d = { ...D, dead, gm: pos, capRoom: D.capRoom && Object.fromEntries(Object.entries(D.capRoom).map(([a, v]) => [a, roomWith(v - (W.capDelta[a] || 0), reliefOf(g, W, a, pos))])), teams: D.teams.map((x, i) => (run ? { ...x, playoff_prob: run.odds[x.team], pts: run.pts[i], gp: run.gp[i] } : x)),
      picks: D.picks.filter((r) => !W.pickOwner[pickKey(r)] || top[pickKey(r)] === r).map((r) => { const to = W.pickOwner[pickKey(r)], x = livePick(run, r); return to ? { ...x, owner: to, prob: 1, traded: to !== r.original, value: x.value_if_owned != null ? x.value_if_owned : x.value } : x; }) };      // a traded pick has one owner
    const tst = TST && Object.fromEntries(Object.entries(TST).map(([a, x]) => [a, { ...x, roster_gd82: x.roster_gd82 != null ? x.roster_gd82 + (W.delta[a] || 0) : null }]));
    WB = { key, b: bundle(d, { ...PL, players }, tst, LN) };
    return WB.b;
  }
  /* A player in an old move may not be in this season's data (retired, gone to Europe, or a made-up player from an
     earlier season): find him in any season's data your game has loaded, so the Moves page still names him (David's
     error box, Dec 24: the Moves page crashed on one). */
  let OLDP = { id: null, m: null };
  function anyPlayer(id) {
    if (PBY[id]) return PBY[id];
    const fid = FZ ? FZ.id + ":" + Object.keys(FZ.bs || {}).join(",") : "none";
    if (OLDP.id !== fid) { const m = new Map(); [FZ && FZ.b].concat(Object.values((FZ && FZ.bs) || {})).forEach((b) => b && b.PL && b.PL.players.forEach((q) => { if (!m.has(q.id)) m.set(q.id, q); })); OLDP = { id: fid, m }; }
    return OLDP.m.get(id) || null;
  }
  const codeText = (c, from, ret) => {
    if (c[0] === "p") { const p = anyPlayer(+c.slice(1)); if (!p) return "a player no longer in the league"; const here = !!PBY[p.id]; return `${p.id > 0 && here ? `<a href="#/gm/p/${p.id}">${esc(p.name)}</a>` : esc(p.name)}${p.status === "prospect" ? " (prospect)" : ""}${ret && ret[c] ? ` (${ret[c]}% retained)` : ""}`; }
    const [y, r, o] = c.slice(1).split("-"), now = D.picks.find((x) => x.no && pickKey(x) === c.slice(1));
    if (now) return `the #${now.no} pick this summer`;
    return `${y} ${roundName(+r)}${o === from ? "" : ` (${esc(o)})`}`;
  };
  const aiText = (m) => m.waiv ? `<b>${m.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })}:</b> ${esc(team(m.b).name)} claim ${m.ga.map((c) => codeText(c, m.b, m.ret)).join(", ")} off waivers from ${esc(team(m.a).name)}` : `<b>${m.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })}:</b> ${esc(team(m.a).name)} get ${m.gb.map((c) => codeText(c, m.b, m.ret)).join(", ")} from ${esc(team(m.b).name)} for ${m.ga.map((c) => codeText(c, m.a, m.ret)).join(", ")}`;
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
    let sNow = 0, gs = null;
    const play = (a, b, rd) => { const q = opt.po ? opt.po[rd - 1] : r, gl = opt.gl;
      if (gl && sNow === 0 && (a === gl.me || b === gl.me)) {      // rule 12: your series is played a game at a time, each game with the lines you set before it
        rnd(); const gr = mulberry32(hash32(`pog|${seed}|${rd}`)), opp = a === gl.me ? b : a, base = q[names[gl.me]] - q[names[opp]], seq = []; let w = 0, l = 0;
        for (let k = 0; w < 4 && l < 4; k++) { const won = gr() < 1 / (1 + Math.exp(-(base + ((gl.adj[rd] || [])[k] || 0)))); seq.push(won ? 1 : 0); if (won) w++; else l++; }
        gs[rd] = { me: gl.me, seq }; return w === 4 ? [gl.me, opp] : [opp, gl.me];
      }
      return rnd() < seriesP(1 / (1 + Math.exp(-(q[names[a]] - q[names[b]])))) ? [a, b] : [b, a]; };
    for (let s = 0; s < N; s++) {
      sNow = s; if (s === 0) gs = {};
      const played = s === 0 && opt.first, pts = (played ? opt.first.pts : pts0).slice(), rw = (played ? opt.first.rw : rw0).slice();
      for (let j = 0; j < G && !played; j++) {
        const hw = rnd() < P[j], ot = rnd() < st.p_ot, h = hi[j], a = ai[j];
        if (hw) { pts[h] += 2; if (ot) pts[a] += 1; else rw[h] += 1; } else { pts[a] += 2; if (ot) pts[h] += 1; else rw[a] += 1; }
      }
      const tie = names.map(() => rnd()), key = (i) => pts[i] + rw[i] * 1e-3 + tie[i] * 1e-6, byKey = (x, y) => key(y) - key(x);
      const outRound = {}, divWin = new Set(), field = [], finals = [], br = [];
      for (const divs of Object.values(confs)) {
        const dn = Object.keys(divs).sort(), seeds = {};
        let rest = [];
        for (const d of dn) { const srt = divs[d].slice().sort(byKey); seeds[d] = srt.slice(0, 3); divWin.add(srt[0]); rest = rest.concat(srt.slice(3)); }
        const wc = rest.sort(byKey).slice(0, 2);
        const better = key(seeds[dn[0]][0]) > key(seeds[dn[1]][0]) ? dn[0] : dn[1], other = better === dn[0] ? dn[1] : dn[0];
        dn.forEach((d) => seeds[d].forEach((i) => field.push(i))); wc.forEach((i) => field.push(i));
        const champs = [];
        for (const [d, pairs] of [[better, [[seeds[better][0], wc[1]], [seeds[better][1], seeds[better][2]]]], [other, [[seeds[other][0], wc[0]], [seeds[other][1], seeds[other][2]]]]]) {
          const w = pairs.map(([x, y]) => { const [wi, lo] = play(x, y, 1); outRound[lo] = 1; br.push([1, d, x, y, wi]); return wi; });
          const [w2, l2] = play(w[0], w[1], 2); outRound[l2] = 2; br.push([2, d, w[0], w[1], w2]); champs.push(w2);
        }
        const [cw, cl] = play(champs[0], champs[1], 3); outRound[cl] = 3; br.push([3, "", champs[0], champs[1], cw]); finals.push(cw);
      }
      const [cup, fl] = play(finals[0], finals[1], 4); outRound[fl] = 4; outRound[cup] = 5; br.push([4, "", finals[0], finals[1], cup]);
      const inPO = new Set(field), non = names.map((_, i) => i).filter((i) => !inPO.has(i)).sort((x, y) => key(x) - key(y));
      const lot = lotteryDraw(rnd), slot = {};
      non.forEach((i, k) => { slot[i] = lot[k]; });
      const asc = (x, y) => key(x) - key(y), po = [...inPO];
      const order = po.filter((i) => outRound[i] <= 2 && !divWin.has(i)).sort(asc).concat(po.filter((i) => outRound[i] <= 2 && divWin.has(i)).sort(asc), po.filter((i) => outRound[i] === 3).sort(asc), po.filter((i) => outRound[i] === 4), po.filter((i) => outRound[i] === 5));
      order.forEach((i, k) => { slot[i] = 17 + k; });
      for (let i = 0; i < n; i++) { out.pts[i] += pts[i]; out.slot[i] += slot[i]; if (inPO.has(i)) out.made[i] += 1; if (outRound[i] === 5) out.champ[i] += 1; if (slot[i] === 1) out.first[i] += 1; if (out.hist) out.hist[i][slot[i] - 1] += 1 / N; }
      if (s === 0) out.detail = { br, gs, order: non.slice(), pts: pts.slice(), outRound: { ...outRound }, slot: { ...slot }, made: [...inPO], lotteryWinners: non.filter((i) => slot[i] <= 2).map((i) => [i, slot[i], non.indexOf(i) + 1]) };
    }
    ["made", "pts", "champ", "first", "slot"].forEach((k) => { out[k] = Array.from(out[k], (x) => x / N); });
    out.n = N;
    return out;
  }
  function alertBox(msg) { const el = document.createElement("div"); el.className = "card small"; el.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:50"; el.textContent = msg; el.title = "Tap to close"; el.onclick = () => el.remove(); document.body.appendChild(el); setTimeout(() => el.remove(), Math.max(3500, msg.length * 50)); }      // long messages stay long enough to read

  /* ---- The summer ----
     Who is under contract for next season, who reaches the market, the draft, which
     prospects are ready, and every team's room. y1 is the season being built (the
     first summer builds 2027-28). A contract whose length the site hasn't found yet
     is taken to run through 2027-28 (the same two seasons trade value assumes).
     full: games started before December 16, 2026 keep their first summer as it was
     (no prospects joining, every free agent willing to re-sign). */
  const nowOf = () => (MID() ? 2026.96 : YR() + 0.74);               // the date ages are counted at: mid-December 2026, then opening day
  const ageNext = (p) => p.age + (MID() ? 0.55 : 0.77);              // his age on July 1
  // on-ice strength (goals per 82) of a player with no NHL record yet, from his projected value (fit on today's rosters, r = 0.91-0.94)
  const RP0 = { F: -0.75, D: -1.13, G: 0.41 }, RP1 = { F: 2.16, D: 2.08, G: 1.62 }, READY = { F: 0.65, D: 0.65, G: 1.1 };
  // entry-level deals: three seasons signed at 18-21, two at 22-23, one at 24; the maximum is the league minimum + $175k
  const elcDeal = (p, y1) => ({ aav: minIn(y1) + (p.draft && p.draft[1] === 1 ? 0.175 : p.draft && p.draft[1] <= 3 ? 0.1 : 0.05), y: ageNext(p) < 21.75 ? 3 : ageNext(p) < 23.75 ? 2 : 1 });
  // chance a player whose contract is up calls it a career (from 33 on). Since 2010, about 3 in 10 players 33 and older near a call-up's level were gone a year later, 1 in 12 solid regulars, and hardly any stars
  const quits = (p) => { const a = ageNext(p), v = worth3(p) / crOf(p); return a < 33 ? 0 : Math.min(0.95, (v < 0.3 ? 0.45 : v < 1 ? 0.4 : v < 2 ? 0.15 : 0.05) * (a < 35 ? 0.7 : a < 37 ? 1.1 : a < 39 ? 1.6 : 2.4)); };
  /* Summer moves of yours (g.sm): trades and buyouts. Picks and unsigned prospects
     change hands in the list of owners; players on contracts move between next
     season's rosters in mktTeams, so nothing the other teams had already decided
     changes. */
  /* ---- How long a team keeps a prospect's rights ----
     From the site's data (pipeline/careers.py): four years for players drafted at 18 from 2026 on, three for older
     ones, two or four under the rules before that, until after college for those who go there, and no limit where
     there's no transfer agreement (Russia, Switzerland). Draftees made up in your game follow the new rule.
     null: nothing to sign; 0: no deadline. */
  const draftAge = (p) => ageNext(p) - (YR() + 1 - p.draft[0]);
  const lastYear = (p) => (p.status !== "prospect" || p.aav != null || p.sgd ? null : p.rt != null ? p.rt : p.draft && p.draft[0] >= 2027 ? p.draft[0] + (draftAge(p) < 19.2 ? 4 : 3) : null);       // a real player the data has no deadline for: nothing is enforced
  const signDate = (p, y) => (p.rc ? `mid-August ${y}` : `June 1, ${y}`);
  function rightsOf(X, p) {                        // what to say about one of your prospects
    const y = lastYear(p), soon = y && y <= YR() + 1; if (p.status !== "prospect") return null;
    if ((X.sgn || {})[p.id] || p.sgd) return { ok: 1, short: "signed", say: "Signed to an entry-level deal. It starts when he joins the team." };
    if (y == null) return p.aav != null ? { ok: 1, short: "signed", say: `Signed: ${money(p.aav)}${p.exp ? ` through ${p.exp}` : ""}.` } : null;
    if (!y) return { short: "no deadline", say: `Not signed. There's no deadline to sign him: ${p.ml && p.ml[0] ? `he plays in the ${esc(p.ml[0] === "NL" ? "Swiss National League" : p.ml[0] === "SL" ? "Swiss League" : p.ml[0])}, and ` : ""}players drafted from Russia and Switzerland keep their draft team's rights indefinitely (there's no player transfer agreement with the NHL there).` };
    return { y, soon, short: String(y), say: `Not signed. ${soon ? `<b class="loss">This summer is your last chance:</b> sign him` : "Sign him"} by ${signDate(p, y)}${p.rc ? " (he's in college)" : ""} or you lose his rights.` };
  }
  function summerW(W, sm) {
    if (!sm.length) return W;
    const teamOf = { ...W.teamOf }, pickOwner = { ...W.pickOwner };
    sm.forEach((m) => { if (m.type === "sheet" && m.ok) m.comp.forEach((c) => { pickOwner[c.slice(1)] = m.a; }); if (m.type === "trade") for (const [to, codes] of [[m.b, m.ga], [m.a, m.gb]]) codes.forEach((c) => { if (c[0] === "k") pickOwner[c.slice(1)] = to; else if ((m.rights || []).includes(c)) teamOf[+c.slice(1)] = to; }); });
    return { ...W, teamOf, pickOwner };
  }
  // what a buyout costs against the cap: two thirds of what's left (one third under 26), spread over twice the years
  const buyoutOf = (p, hit, yrs) => ({ hit: hit * (ageNext(p) < 26 ? 1 / 6 : 1 / 3), yrs: 2 * yrs });
  function applySummer(T, S) {
    (S.sm || []).forEach((m) => {
      if (m.type === "buyout") {
        const x = T[S.t], k = x.ros.findIndex((r) => r.p.id === m.p);
        if (k >= 0) x.ros.splice(k, 1);
        x.keep += m.hit;
        return;
      }
      if (m.type === "sheet") {                     // an offer sheet: his team matched it, or he's yours
        const x = T[m.a], k = x.ros.findIndex((r) => r.p.id === m.p), r = k >= 0 ? x.ros.splice(k, 1)[0] : null; if (!r) return;
        T[m.ok ? m.t : m.a].ros.push({ ...r, hit: m.aav, y: m.y, re: 0, qo: 0, moved: 1, ...(m.cl ? { cl: m.cl } : {}), ...(m.ok ? {} : { nt: 1 }) });          // a team that matches takes the whole contract, clause included
        return;
      }
      for (const [from, to, codes] of [[m.a, m.b, m.ga], [m.b, m.a, m.gb]]) codes.forEach((c) => {
        if (c[0] !== "p" || (m.rights || []).includes(c)) return;
        const k = T[from].ros.findIndex((r) => r.p.id === +c.slice(1)), r = k >= 0 ? T[from].ros.splice(k, 1)[0] : null, cut = ((m.ret || {})[c] || 0) / 100;
        if (!r) return;
        if (cut) T[from].keep += r.hit * cut;
        T[to].ros.push({ ...r, hit: r.hit * (1 - cut), cut: 1 - (1 - (r.cut || 0)) * (1 - cut), by: cut ? [[from, r.hit * cut]].concat(r.by || []) : r.by, moved: 1 });
      });
    });
  }
  function summerOf(g, run) {
    const t = g.team, sm = g.sm || [], W = summerW(runW(g, run), sm), d = run.R.detail, names = run.R.names, y1 = YR() + 1, capN = capIn(y1), minN = minIn(y1), played = PL.meta.season_share_played || 0, full = !!(g.root || g.gen >= 3);
    const so = settledOwners(g, run), own = D.picks.filter((r) => r.year === y1 && r.round === 1).reduce((acc, r) => { const o = W.pickOwner[pickKey(r)] || (so && so[pickKey(r)]) || r.owner; if (!acc[r.original] || r.prob > acc[r.original].prob) acc[r.original] = { owner: o, prob: r.prob }; return acc; }, {});
    const mine = Object.entries(own).filter(([, v]) => v.owner === t).map(([orig]) => ({ orig, slot: d.slot[names.indexOf(orig)] })).sort((x, y) => x.slot - y.slot);
      // this season's rookies had no earlier record to rate them on, so they're rated on their forecast
    const next = (p) => { if (full && (p.rp == null || (YR() === 2026 && p.cgp < 82))) return Math.max(RP0[p.grp] * crOf(p) + RP1[p.grp] * (p.s[1] || 0), p.rp || -4);  const cur = (p.s[0] || 0) / Math.max(0.2, 1 - played), f = Math.min(1.6, Math.max(0.3, ((p.s[1] || 0) + 1) / (cur + 1))); return (p.rp || 0) * f; };
    // a traded player's cap hit, less what his old team keeps paying to the end of that contract; plus buyouts and salary already kept on players dealt before the game
    const keepsN = (a) => Object.entries(W.retained).reduce((acc, [id, r]) => { const p = PBY[id]; return acc + (r.by === a && p.exp > y1 ? p.aav * r.pct / 100 : 0); }, full ? deadIn(a, y1) + (((D.owed || {})[a] || {})[y1] || 0) : 0);
    const hitN = (p) => (p.ext && p.exp <= y1 ? p.ext[0] : p.aav != null ? p.aav * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)) : Math.max(minN, 0.93 * (p.fair || minN)));
    const signed = (p) => !!(p.exp > y1 || p.ext || !p.exp), endPos = stopDays().length + 1, kShare = (PL.meta.contracts || {}).k_share || 0.023, ask0 = (p) => Math.min(0.2 * capN, Math.max(D.rv >= 4 ? minN : 0, (p.next_aav || p.fair || minN) * (D.heat || 1) + carryOf(g, p, endPos) * kShare * capN));
    // what he re-signs for: restricted players at the fair price, unrestricted ones at what the open market pays players like him
    const stayAsk = (p) => (ufaX(p) && PL.meta.contracts && PL.meta.contracts.form ? Math.min(0.2 * capN, Math.max(minN, ask0(p) * (1.03 - 0.15 * Math.min(1.2, Math.max(0, worth3(p) - 1))))) : ask0(p));
    const rr = mulberry32((g.seed || 1) + 7), T = {}, market = [], mineExp = [], test = new Set(), quals = new Set(), on = new Set(), done = [];
    D.teams.forEach((x) => { T[x.team] = { ros: [], keep: keepsN(x.team) }; });
    const putN = (a, p, hit, z) => { T[a].ros.push({ p, hit, ...z }); };
    // players in the minors or hurt who are on real NHL contracts
    const farm = (p) => full && p.status === "other" && (p.farm || ((p.exp || p.ext) && (p.cgp >= 82 || p.aav >= 1.5)));
    PL.players.forEach((p) => {
      const sg = W.signed[p.id], a = W.teamOf[p.id] || p.team;
      if (D.rv >= 4 && full && p.status === "fa" && !sg) { on.add(p.id); if (ageNext(p) < 38 && (worth3(p) >= 0.05 || p.cgp >= 100)) market.push(p); return; }           // nobody signed him this season
      if ((p.status !== "roster" && !sg && !farm(p)) || !T[a]) return;
      on.add(p.id);
      // one fixed draw per season: an unrestricted free agent re-signs as often as players of his value do; restricted ones are kept, unless they've shown nothing
      const one = !!(g.board && sg && sg.y <= 1), open = one || (!sg && p.exp === y1 && !p.ext), spare = full && (worth3(p) < 0.12 || p.farm) && ageNext(p) >= 23;
      if (full && open && u21(`quit|${g.seed}|${p.id}`) < quits(p)) { done.push({ p, a }); return; }
      const stays = open ? ((p.fa || "UFA") !== "UFA" ? !spare : rr() < (p.ctlw || 0.5) * (spare ? 0.2 : 1)) : null;
      if (sg && !one) { if (sg.y > 1) putN(a, p, sg.aav); return; }
      if (!one && signed(p)) { putN(a, p, hitN(p)); return; }
      if (a === t) {
        mineExp.push(p);
        // some of your own unrestricted free agents want to hear other offers first (half as often as players of their value leave)
        if (full && !one && ufaX(p) && wantsOut(g, p) && firmNo(g, p)) test.add(p.id);
        const dl = (g.deal || {})[p.id];
        if (g.resign[p.id] === "keep" && !test.has(p.id)) putN(a, p, dl ? dl.aav : stayAsk(p), dl ? (dl.cl ? { y: dl.y, cl: dl.cl } : { y: dl.y }) : null);
        else if (full && !isUfa(p) && g.resign[p.id] !== "let" && (g.rq || !g.mkt)) { const x = stayAsk(p); quals.add(p.id); putN(a, p, Math.max(minN, x * Math.max(0.78, RFYR[0] / RFYR[termFor(x, ageNext(p), { minN }) - 1])), { y: 1, qo: 1 }); }          // restricted and not signed yet: you qualify him, so he's yours for a year at a short deal's price unless another team's offer sheet takes him
        else market.push(p);
      }
      else if (stays) putN(a, p, stayAsk(p), ufaX(p) ? { re: 1 } : full ? { re: 2 } : null);
      else market.push(p);
    });
    // the draft, undrafted signings, and the prospects who are ready: each joins on his entry-level deal (or the contract he already has)
    const draft = draftClass(g, run, W), udfa = undrafted(g, y1), rooks = [], sys = {}, due = [], lost = new Set();
    if (full) PL.players.filter((p) => !on.has(p.id) && (p.status === "prospect" || p.status === "other")).concat(draft.map((x) => x.p), udfa).forEach((p) => {
      const a = W.teamOf[p.id] || p.team;
      if (!T[a] || W.signed[p.id]) return;
      const mineUp = a === t && (g.elc || {})[p.id];                                       // 1: you've signed him for the team, 2: you've left him to develop
      const has = p.aav != null && (p.exp > y1 || p.ext), ask = D.rv >= 9 && a === t && !mineUp && !has;   // rule 9: your unsigned prospects sign only when you put them on the team
      if (a === t && mineUp !== 1 && (run.W.teamOf[p.id] || p.team) === t && lastYear(p) && lastYear(p) <= y1 && !(g.sgn || {})[p.id] && (mineUp === 2 || ask || (p.s[1] || 0) < READY[p.grp])) { due.push(p); if (g.rq) { lost.add(p.id); return; } }          // your rights run out this summer
      if (mineUp === 2 || ask || (!mineUp && (p.s[1] || 0) < READY[p.grp])) { if (ageNext(p) >= 19.5 || a === t) (sys[a] = sys[a] || []).push(p); return; }
      const x = has ? { aav: hitN(p) } : elcDeal(p, y1);
      putN(a, p, x.aav, { rook: 1, y: x.y, pick: mineUp === 1 ? 1 : 0 });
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
    sm.forEach((m) => { if (m.type === "buyout" && PBY[m.p]) market.push(PBY[m.p]); });        // a player you buy out is a free agent (he can't come back for a year)
    return { t, sm, g, run, y1, full, W, R: run.R, own, mine, rookies, rooks, sys, draft, udfa, test, quals, due, lost, done, next, T, market, mineExp, ask0, stayAsk, capN, minN };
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
  /* A made-up player's shooting hand (a goalie's catching hand), from his id: 60% of defencemen and centres shoot left
     (58% of the NHL's defencemen do), 90% of goalies catch left, 78% of wingers play their own side. Drawn on the draft
     board now, so a defenceman shows as LD or RD before he's picked (David, Dec 25), with the same draw as before.
     Rule 20: a made-up defenceman plays both sides (LD/RD) one time in ten if he shoots left, one in 45 if he shoots
     right: in this season's real lines 38 of 380 left-shot defencemen and 6 of 271 right shots were paired with a man of
     their own hand, which the data reads as playing both sides. */
  function handOf(p) {
    const u = mulberry32(hash32("hand|" + p.id)); u(); const v = u(), hand = p.pos === "G" ? (v < 0.9 ? "L" : "R") : p.pos === "D" || p.pos === "C" ? (v < 0.6 ? "L" : "R") : v < 0.78 ? p.pos : p.pos === "L" ? "R" : "L";
    const alt = (p.pos === "L" || p.pos === "R") && hand !== p.pos ? hand : p.pos === "D" && D.rv >= 20 && mix01("both|" + p.id) < (hand === "L" ? 0.1 : 0.022) ? "D" : "";
    return alt ? { hand, alt } : { hand };
  }
  function madePlayer(seed, id, team, age, s, extra) {
    const rnd = mulberry32(hash32(seed)); rnd();
    const u = rnd(), c = FROM.find(([, x]) => u <= x)[0], real = new Set();
    let name = "";
    for (let k = 0; k < 6; k++) { name = `${FIRST[c][Math.floor(rnd() * FIRST[c].length)]} ${LAST[c][Math.floor(rnd() * LAST[c].length)]}`; if (!TAKEN().has(name)) break; }
    const v = rnd(), pos = v < (extra.gk || 0.1) ? "G" : v < 0.43 ? "D" : v < 0.7 ? "C" : v < 0.85 ? "L" : "R";
    return { id, name, made: true, ctry: c, team, status: "prospect", pos, grp: pos === "D" || pos === "G" ? pos : "F", age: age + rnd() * 0.9, gp: 0, cgp: 0, s, cs: [], ctlf: 99, ...extra };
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
  /* Conditional picks (rule version 9). picks.json's `rules` hold the conditions (top-10 protection, the better of
     two picks, a coin flip where the trading team chooses); they settle on your game's own draft order, year by year,
     instead of going to the likeliest owner. known = { year: { slot: { team: first-round pick }, later: { team: place
     in rounds 2-7 } } }. Returns { key: owner } for every pick a rule touches, null where it hasn't settled yet. */
  function ruleOwners(known, seed) {
    const R = D.rules; if (!R || !R.tree) return null;
    const out = { ...R.base }, pend = new Set(), at = (y) => known && known[y];
    const test = (c) => { if (c.top) { const k = at(c.top[0]); return k ? k.slot[c.top[1]] <= c.top[2] : null; } if (c.better) { const k = at(c.better[0]); return k ? k.later[c.better[1]] < k.later[c.better[2]] : null; } if (c.missed) { const k = at(c.missed[0]); return k ? k.later[c.missed[1]] <= 16 : null; } return hash32(`coin|${seed}|${c.rand}`) % 2 === 0; };
    const keysIn = (nodes, f) => nodes.forEach((x) => { if (x.set) f(x.set.slice(0, 3).join("-")); else { keysIn(x.then, f); keysIn(x.else, f); } });
    const walk = (nodes) => nodes.forEach((x) => { if (x.set) { out[x.set.slice(0, 3).join("-")] = x.set[3]; return; } const t = test(x.if); if (t == null) keysIn([x], (k) => pend.add(k)); else walk(t ? x.then : x.else); });
    walk(R.tree); pend.forEach((k) => { out[k] = null; }); return out;
  }
  // this season's draft order in the form ruleOwners wants: first-round slots after the lottery, and rounds 2-7 by the standings
  function knownOf(run) {
    const d = run.R.detail, names = run.R.names, inPO = new Set(d.made), slot = {}, later = {};
    names.forEach((a, i) => { slot[a] = d.slot[i]; });
    names.map((_, i) => i).filter((i) => !inPO.has(i)).sort((x, y) => d.pts[x] - d.pts[y]).forEach((i, n) => { later[names[i]] = n + 1; });
    d.made.forEach((i) => { later[names[i]] = d.slot[i]; });
    return { slot, later };
  }
  const settledOwners = (g, run) => (D.rv >= 9 && D.rules ? ruleOwners({ ...(D.pkn || {}), [YR() + 1]: knownOf(run) }, g.seed) : null);
  // a draftee's draft-year line, as the Draft tab showed it, kept with him (for show)
  const dlOf = (g, p) => { if (p.real) return undefined; const x = msNow(g, p, false, 1); return x && x.gp ? (p.grp === "G" ? [YR(), x.t, x.gp, x.w, x.l, x.otl, null, null, x.so, x.sv != null ? Math.round(x.sv * 1000) : null] : [YR(), x.t, x.gp, x.g, x.a]) : undefined; };
  function draftClass(g, run, W) {
    const y1 = YR() + 1, d = run.R.detail, names = run.R.names, inPO = new Set(d.made), pos = {}, top = {}, key = `${g.seed}|${y1}|${JSON.stringify([g.dr || {}, g.dpk || {}, g.dauto || 0, g.dgo || 0])}|${Object.keys(W.pickOwner).length}|${(g.sm || []).length}`;
    if (run.dc && run.dc.key === key) return run.dc.list;
    names.map((_, i) => i).filter((i) => !inPO.has(i)).sort((x, y) => d.pts[x] - d.pts[y]).forEach((i, n) => { pos[i] = n + 1; });
    d.made.forEach((i) => { pos[i] = d.slot[i]; });                                                                     // rounds 2-7 go by the standings, without the lottery
    D.picks.filter((r) => r.year === y1).forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    const so = settledOwners(g, run), ownerOf = (r) => W.pickOwner[pickKey(r)] || (so && so[pickKey(r)]) || r.owner;
    const order = Object.values(top).map((r) => { const i = names.indexOf(r.original); return { no: r.round === 1 ? d.slot[i] : 32 * (r.round - 1) + pos[i], round: r.round, team: ownerOf(r), orig: r.original }; }).sort((a, b) => a.no - b.no);
    if (g.board) { const x = runDraft(g, y1, order); x.list.clock = x.clock; x.list.left = x.left; x.list.order = order; Object.defineProperty(run, "dc", { value: { key, list: x.list }, configurable: true, enumerable: false }); return x.list; }
    const list = Object.values(top).map((r) => {
      const i = names.indexOf(r.original), no = r.round === 1 ? d.slot[i] : 32 * (r.round - 1) + pos[i], team = ownerOf(r), kind = team === g.team ? +((g.dr || {})[no] || 0) : 0;
      return { no, round: r.round, team, orig: r.original, kind, p: prospectAt(g, y1, no, r.round, team, kind) };
    }).sort((a, b) => a.no - b.no);
    Object.defineProperty(run, "dc", { value: { key, list }, configurable: true, enumerable: false });
    return list;
  }
  /* The draft board (games started or summers opened from December 17, 2026): 256
     made-up prospects ranked by consensus. A prospect is worth what players taken at
     his rank have gone on to give. The other teams draft close to the board, but not
     exactly by it, so some players fall. You're on the clock at each of your picks. */
  const BOARD = 256;
  function boardOf(g, y1) {
    const out = [...Array(BOARD).keys()].map((i) => {
      const rank = i + 1, seed = `board|${g.seed}|${y1}|${rank}`, u = hash32(seed + "|k") / 4294967296, spread = u < 0.22 ? 1.3 : u > 0.78 ? 0.7 : 1, x = slotSeries(Math.min(224, rank));
      const p = madePlayer(seed, -(y1 * 1000 + rank), "", 17.35, [0].concat(x.s), { cs: [0].concat(x.cs), rank, spread, gk: rank <= 32 ? 0.04 : 0.11 }), real = y1 === 2027 && D.cls && D.cls[i];
      if (real) { const pos = { LW: "L", RW: "R" }[real[1]] || (real[1] === "F" ? "C" : real[1]); Object.assign(p, { name: real[0], made: false, real: 1, club: real[2], pos, grp: pos === "D" || pos === "G" ? pos : "F" }); if (real[3]) p.hand = real[3]; }      // a real prospect's hand only when Central Scouting gives it
      else { Object.assign(p, handOf(p)); p.ncm = mix01(`ncaa1|${p.id}`) < colRate(p) ? 1 : 0; }      // a college commitment is known before the draft, so it goes by his rank, not his pick
      return p;
    });
    out.forEach((p) => { if (!p.real && !p.dlg) p.dlg = draftLg(p); });
    const seen = new Set(out.filter((p) => p.real).map((p) => p.name));                 // no two made-up prospects with one name
    out.forEach((p, i) => { if (p.real) return; for (let k = 1; seen.has(p.name) && k < 8; k++) p.name = madePlayer(`board|${g.seed}|${y1}|${i + 1}|n${k}`, 0, "", 17, [0], {}).name; seen.add(p.name); });
    return out;
  }
  function runDraft(g, y1, order) {                 // order: [{ no, round, team, orig }]
    const left = boardOf(g, y1), list = [], my = g.dpk || {};
    if (g.prep && !g.dgo && !g.dauto && !Object.keys(my).length) return { list, left, clock: { start: 1, no: 0, round: 1, orig: "" } };        // the order is set, nobody has picked
    for (const o of order) {
      let k;
      if (o.team === g.team) {
        k = my[o.no] != null ? left.findIndex((p) => p.rank === my[o.no]) : -1;
        if (k < 0 && !g.dauto) return { list, left, clock: o };
        if (k < 0) k = 0;
      } else {
        let best = Infinity;
        for (let i = 0; i < Math.min(14, left.length); i++) { const v = left[i].rank * Math.exp(0.16 * normal(hash32(`need|${g.seed}|${y1}|${o.team}|${left[i].rank}`))); if (v < best) { best = v; k = i; } }
      }
      const p = left.splice(k, 1)[0];
      list.push({ ...o, kind: 0, p: { ...p, team: o.team, draft: [y1, o.round, o.no, o.team], dl: dlOf(g, p) } });
    }
    return { list, left, clock: null };
  }
  function prospectAt(g, y1, no, round, team, kind) {
    const [, avg, spread] = PICK_KINDS[kind], x = slotSeries(no);
    const p = madePlayer(`draft|${g.seed}|${y1}|${no}|${kind}`, -(y1 * 1000 + no), team, 17.35, [0].concat(x.s.map((v) => v * avg)), { cs: [0].concat(x.cs.map((v) => v * avg)), draft: [y1, round, no, team], spread, gk: round === 1 ? 0.04 : 0.11 });
    p.dlg = draftLg(p); Object.assign(p, handOf(p)); return p;
  }
  // some NHL talent was never drafted (about 8%): thirty older signings a summer, spread over the league at random
  function undrafted(g, y1) {
    return [...Array(30).keys()].map((i) => {
      const seed = `udfa|${g.seed}|${y1}|${i}`, s = slotSeries(110).s, tot = s.slice(4).reduce((a, v) => a + v, 0);
      const p = madePlayer(seed, -(y1 * 1000 + 301 + i), D.teams[hash32(seed) % D.teams.length].team, 20.9, [0].concat(s.slice(4).map((v) => v * 5.7 / tot)), { spread: 1 });
      return Object.assign(p, handOf(p));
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
  /* Which way a player goes follows the season he's just had. On 6,549 real seasons since
     2010-11, scoring above or below what his last three years promised goes with the change
     in a player's outlook: correlation 0.78 for forwards, 0.66 for defencemen, 0.82 for
     goalies (save percentage). The size of the moves stays as measured above. */
  const FORM = { F: 0.78, D: 0.66, G: 0.82 };
  function formOf(S) {                            // each player's season against expectations, in standard deviations of his position's
    const z = S.run && S.run.log !== undefined ? statsOf(S.g, S.run) : null, out = {}, grp = { F: [], D: [], G: [] }; if (!z) return out;
    const G = Object.entries(z.S).filter(([id, q]) => PBY[id] && PBY[id].grp === "G" && q.sa), la = G.reduce((a, [, q]) => a + q.ga, 0) / Math.max(1, G.reduce((a, [, q]) => a + q.sa, 0));
    Object.entries(z.S).forEach(([id, q]) => {
      const p = PBY[id]; if (!p) return;
      if (p.grp === "G") { if (q.sa >= 300) { const ex = q.sa * la - 0.6 * (p.rp || 0) * q.gp / 60; grp.G.push({ id, gp: q.gp, x: (ex - q.ga) / Math.sqrt(q.sa * la), got: Math.round(1000 * (1 - q.ga / q.sa)) }); } return; }
      const real = MID() && p.gp > 0 ? p.gp : 0, n = q.gp - real; if (n < 10) return;
      const r = rateOf(p), ex = (r.g + r.a) * n / 82, got = q.g + q.a - (real ? (p.g || 0) + (p.a || 0) : 0);
      grp[p.grp].push({ id, gp: n, x: (got - ex) / Math.sqrt(Math.max(ex, 3)), got: q.g + q.a, ex: Math.round(ex + (q.g + q.a - got)) });
    });
    Object.values(grp).forEach((l) => { if (l.length < 8) return; const m = l.reduce((a, x) => a + x.x, 0) / l.length, sd = Math.sqrt(l.reduce((a, x) => a + (x.x - m) ** 2, 0) / l.length) || 1; l.forEach((x) => { out[x.id] = { z: Math.max(-3, Math.min(3, (x.x - m) / sd)), gp: x.gp, got: x.got, ex: x.ex }; }); });
    if (D.rv >= 5 && prgOn(S.g)) {                  // the summer follows the season's steps, so "expected" is what those steps were measured against: his rate, ice time, linemates and opponents as the season went
      const k = stopDays().length + 1, sh = Math.sqrt(spanOf().last / SEASON_DAYS), xp = z.xp || {}, r = { F: [0, 0], D: [0, 0] }; Object.entries(xp).forEach(([id, x]) => { const p = PBY[id]; if (p && r[p.grp]) { r[p.grp][0] += x[0]; r[p.grp][1] += x[1]; } });
      Object.keys(out).forEach((id) => { const p = PBY[id], x = xp[id]; out[id].zs = Math.max(-3, Math.min(3, pfOf(S.g, +id, k) / (moveSd(p) * sh))); if (x && r[p.grp] && r[p.grp][0]) out[id].ex = Math.round(x[0] * r[p.grp][1] / r[p.grp][0] + (out[id].got - x[1])); });
    }
    return out;
  }
  function develop(p, s, age, seed, form) {
    const v = ((s[0] || 0) + (s[1] || 0) + (s[2] || 0)) / 3 / crOf(p);
    if (!(v > 0.004)) return 1;
    let cv;
    if (p.cgp < 82 && age < 25) cv = Math.sqrt(Math.pow(1 + Math.pow(spreadOf(s.slice(0, 10).reduce((a, x) => a + x, 0) / crOf(p)) * (p.spread || 1), 2), SETTLES.find(([a]) => age < a)[1]) - 1);
    else cv = Math.min(1.05, (age < 23 ? 0.72 : age < 26 ? 0.62 : 0.53) * Math.sqrt(v + 0.05)) / v;
    const rnd = mulberry32(hash32(`dev|${seed}|${p.id}`)); rnd();
    const k = 1 / (cv * cv);
    if (form && D.rv >= 3) {                      // same spread of outcomes, but a good season points to the upper end of it
      const M = 25, l = [...Array(M)].map(() => gammaDraw(k, rnd)).sort((a, b) => a - b), rho = (form.zs != null ? 0.9 : FORM[p.grp]) * Math.sqrt(Math.min(1, form.gp / 60)), e = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      return Math.min(l[Math.min(M - 1, Math.floor(ncdf(rho * (form.zs != null ? form.zs : form.z) + Math.sqrt(1 - rho * rho) * e) * M))] / k, Math.max(1, 15 * crOf(p) / Math.max(...s)));
    }
    return Math.min(gammaDraw(k, rnd) / k, Math.max(1, 15 * crOf(p) / Math.max(...s)));         // nobody projects past about 15 a season (the best today: 14)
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
  /* ---- Contract talks ----
     Each player whose deal is ending has a stand of his own, fixed for the season: some won't
     sign before they've heard other teams, some lean towards leaving but have a price, some want
     to stay and take a little less. How many want out follows how often real players of that
     value leave. His real price sits under what he first asks; every fair try brings him down,
     a low one costs patience, and after three tries he stops talking for now. */
  const RFYR = [0.8, 0.84, 0.9, 0.95, 1, 1.03, 1.05];                // a restricted or young player's price by years: short deals are cheaper, long ones buy years he could have sold
  /* UFA or RFA when a contract ends, by the CBA (David, Dec 23: men over 26 showed as RFA): unrestricted at 27 as of
     June 30 of the year it ends, or with seven accrued seasons (a season of 40+ NHL games; counted here from career
     games, about 65 a season); Group VI: 25 or older with fewer than 80 NHL games (28 for a goalie). Otherwise
     restricted. The old rule counted his age from mid-season without the months to June 30, half a year short. */
  const FA12 = () => D.rv >= 12 || !!D.fa12;
  function faRule(p, exp) {
    const e = exp || p.exp || YR() + 1, age = p.age + (e + 0.5 - nowOf()), yrs = Math.max(0, e - YR() - 0.5), nhl = p.status === "roster" && !p.farm, g = p.grp === "G";
    const past = (p.hs || []).reduce((a, h) => a + (h[0] > 2026 ? h[2] || 0 : h[0] === 2026 ? (h[2] || 0) / 2 : 0), 0);      // seasons played in your game (the real part of 2026–27 is already in his career games)
    const games = (p.cgp || 0) + past + (nhl ? yrs * 65 : yrs * 10);
    if (age >= 27 || games / 65 >= 7) return "UFA";
    if (age >= 25 && games < (g ? 28 : 80)) return "UFA";
    return "RFA";
  }
  // his status when his contract ends: the label on his contract, except that nobody 27 or older on June 30 is restricted (deals your game made before this rule could say RFA)
  const faNow = (p) => { if (!FA12()) return p.fa || "UFA"; if (p.fa === "UFA") return "UFA"; const at = p.exp ? p.age + (p.exp + 0.5 - nowOf()) : null; if (at != null && at >= 27.1) return "UFA"; return p.fa || faRule(p); };
  const ufaX = (p) => (FA12() ? isUfa(p) : p.fa === "UFA");      // the summer's UFA test: the CBA rule from rule 12, the old label before
  const talkU = (X, p, k) => u21(`${k}|${X.seed}|${p.id}`), isUfa = (p) => faNow(p) === "UFA", firmNo = (X, p) => talkU(X, p, "firm") < 0.55;
  const wantsOut = (X, p) => isUfa(p) && talkU(X, p, "test") < 0.5 * (1 - (p.ctlw || 0.5));
  function stanceOf(X, p, t, sea, full) {
    const u = (k) => talkU(X, p, k), ufa = isUfa(p), age = ageNext(p), good = (team(t).playoff_prob || 0) >= 0.6;
    if (sea && age >= 33 && u("quit") < quits(p)) return { k: "quit", say: "He's thinking about retiring and won't decide before the summer." };
    if (full && wantsOut(X, p)) return firmNo(X, p) ? { k: "no", say: `He wants to test the market and won't sign before free agency, at any price.${sea ? "" : " You can bid on him when it opens."}` } : { k: "more", f: 1.12 + 0.13 * u("more"), say: "He's leaning towards leaving, but enough money would change his mind." };
    if (sea && u("wait") < (ufa ? 0.12 : 0.08)) return { k: "wait", say: "His agent will talk after the season, not before." };
    const why = [home(p, t) && `he's been with ${ufa ? "you since he was drafted" : "you from the start"}`, age >= 32 && "he's settled here", good && "he likes where the team is going"].filter(Boolean);
    if (u("home") < 0.2 + (home(p, t) ? 0.15 : 0) + (age >= 32 ? 0.1 : 0) + (good ? 0.08 : 0)) return { k: "home", f: 0.9 + 0.06 * u("home2"), say: `He wants to stay${why.length ? `: ${why[0]}` : ""}. He'd take a little less.` };
    return { k: "fair", f: 0.98 + 0.07 * u("fair"), say: ufa ? "He'll stay for a fair price." : "He'll sign for a fair price. He's restricted, so you keep his rights either way." };
  }
  // talks with one player: S is the summer (nothing during the season). null: nothing to talk about
  function talkOf(c, p, S) {
    const { A, W, t } = c, sea = !S; if (!p) return null;
    let cap, minN, base;
    if (sea) {
      const minors = p.status === "other" && (p.farm || ((p.exp || p.ext) && (p.cgp >= 82 || p.aav >= 1.5)));      // in the minors on an NHL deal: the same men the summer re-signs (David, Dec 24: Hrabal)
      if (c.phase !== "season" || (W.teamOf[p.id] || p.team) !== t || (p.status !== "roster" && !minors) || W.signed[p.id] || p.exp !== YR() + 1) return null;
      if (p.ext) return p.exg ? { done: 1, aav: p.ext[0], y: p.ext[1], r: (A.moves.find((m) => m.type === "ext" && m.p === p.id) || {}).r, cl: p.ext[3] } : null;
      cap = capIn(YR() + 1); minN = minIn(YR() + 1);
      const b = Math.min(0.2 * cap, Math.max(minN, (p.next_aav || p.fair || minN) * (D.heat || 1) + carryOf(A, p, c.pos) * ((PL.meta.contracts || {}).k_share || 0.023) * cap));
      base = isUfa(p) ? b * (1.03 - 0.15 * Math.min(1.2, Math.max(0, worth3(p) - 1))) : b;
    } else {
      if (!S.mineExp.includes(p)) return null;
      cap = S.capN; minN = S.minN; base = S.stayAsk(p);
      const d = (A.deal || {})[p.id]; if (A.resign[p.id] === "keep" && !S.test.has(p.id)) return { done: 1, aav: d ? d.aav : base, y: d ? d.y : termFor(base, ageNext(p), S), r: d ? d.r : null, d: d ? d.d : -1, cl: d ? d.cl : undefined };
      if (A.mkt && !(A.rq && S.quals.has(p.id) && !A.mkt.done)) return null;
    }
    const full = sea || (S.full && !(W.signed[p.id] && A.board)), st = !sea && S.test.has(p.id) ? { k: "no", say: "He wants to test the market and won't sign before free agency, at any price. You can bid on him when it opens." } : stanceOf(A, p, t, sea, full); if (!st.f) return { no: st.say, k: st.k };
    const age = ageNext(p), want = termFor(base, age, { minN }), rf = !isUfa(p) || age < 27, maxY = Math.min(7, want + 3, Math.max(want, 40 - Math.floor(age))), up = (v, q) => Math.max(minN, Math.min(0.2 * cap, Math.ceil(v / q - 1e-6) * q));
    const by = (y) => (rf ? Math.max(0.78, Math.min(1.15, RFYR[y - 1] / RFYR[want - 1])) : 1 / (1 + Math.max(-0.12, Math.min(0.05, 0.025 * (y - want))))), key = sea ? "g" + c.pos : "s" + (A.mkt ? A.mkt.day : ""), t0 = (A.talk || {})[p.id] || {}, tk = { c: t0.c == null ? 1 : t0.c, k: key, n: t0.k === key ? t0.n : 0, off: t0.k === key ? t0.off : 0, last: t0.k === key ? t0.last : null, say: t0.k === key ? t0.say : "" };
    const cl = clTalk(A, p, base, maxY, want), mo = (y, z) => (cl && !cl.none ? cl.m(y, z === undefined ? cl.w : z) : 1);      // z: the clause (his own ask when left out)
    const need = (y, z) => up(base * st.f * by(y) * mo(y, z), 0.025), ask = (y, z) => Math.max(need(y, z), up(base * st.f * by(y) * mo(y, z) * (1 + (0.05 + 0.07 * talkU(A, p, "prem")) * tk.c), 0.05)), adj = seasonAdj(A, p, sea ? c.pos : stopDays().length + 1), gr = (aav, y) => dealOf(p, aav, y, 1, adj);
    return { adj, k: st.k, say: st.say, want, maxY, need, ask, tk, minN, cap, cl, L: (aav, y) => dealLetter(gr(aav, y).r), fair: (y) => { const z = gr(1, y); return z.r + 1; } };
  }
  // an offer in talks: he signs, or says what he thinks of it. Returns 1 when he signs
  function talkOffer(c, p, x, aav, y, z) {
    const tk = x.tk, r = aav / x.need(y, z); if (r >= 1 - 1e-9) return 1;
    const was = x.ask(y, z), nm = lastName(p); tk.n += r < 0.85 ? 2 : 1; tk.last = [aav, y, clCode(z), z ? z[2] : 0, z ? z[3] : 0]; tk.c *= r >= 0.93 ? 0.45 : r >= 0.85 ? 0.75 : 1; if (tk.n >= 3) tk.off = 1;
    c.A.talk = { ...(c.A.talk || {}), [p.id]: tk };
    const now = x.ask(y, z), left = 3 - tk.n;
    tk.say = `${nm} turned down ${money(aav)} × ${y}${x.cl && !x.cl.none ? ` with ${clShort(z)}` : ""}. ${r >= 0.97 ? "That was very close." : r >= 0.93 ? "That was close." : r >= 0.85 ? "He wants more than that." : "He didn't like that one: it was far off."}${now < was - 1e-9 ? ` He came down to ${money(now)}.` : ""}${tk.off ? "" : ` ${left} tr${left === 1 ? "y" : "ies"} left.`}`;
    return 0;
  }
  const normal = (seed) => { const r = mulberry32(seed); r(); return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); };
  // how a player weighs an offer, as a cap hit: a little more for term up to what he wants, a little for a winner, a little for staying
  function offerScore(S, M, p, a, aav, y, z) {   // z: the clause in your offer (season numbers), when you chose one
    const want = M.yrs[p.id], k = 1 + Math.max(-0.12, Math.min(0.05, 0.025 * (y - want))), cm = z && a === S.t ? clMk(S, p, M.yrs[p.id]) : null;
    return aav * k * M.pull[a] * ((S.W.teamOf[p.id] || p.team) === a ? 1.03 : 1) / (cm && !cm.none ? cm.m(y, z) : 1);
  }
  const aavToBeat = (S, M, p, a, y, score, z) => score / (offerScore(S, M, p, a, 1, y, z));
  // the clause choices for a free agent (priced from his going rate) or a restricted player you'd give an offer sheet (from his ask)
  const CLMK = new Map();
  const clMk = (S, p, want, base) => { const b = base || goingRate(p, S), key = `${S.g.seed}|${S.y1}|${p.id}|${Math.round(b * 1000)}|${want}`; if (!CLMK.has(key)) CLMK.set(key, clTalk(S.g, p, b, 7, want)); return CLMK.get(key); };
  const clLog = (S, p, want, z, y, base) => { if (z === undefined) return undefined; const cm = clMk(S, p, want, base); return !cm || cm.none ? (cm ? CL_NONE : undefined) : cm.years(z, y); };      // stored on the deal as start years
  function mktOpen(g, S) {
    const str = Object.entries(mktTeams(S, { log: [] })).map(([a, x]) => [a, strengthOf(x.ros, S)]).sort((x, y) => y[1] - x[1]), pull = {}, yrs = {}, ask = {};
    str.forEach(([a], i) => { pull[a] = i < 8 ? 1.03 : i >= 24 ? 0.97 : 1; });
    S.market.forEach((p) => { const b = goingRate(p, S); ask[p.id] = Math.max(S.minN, Math.min(0.2 * S.capN, b * MKT.open)); yrs[p.id] = termFor(b, ageNext(p), S); });
    const M = { seed: 1 + Math.floor(Math.random() * 1e9), day: 0, ids: S.market.map((p) => p.id), pull, yrs, ask, best: {}, n: {}, my: {}, war: {}, hot: {}, of: {}, log: [], done: false };
    mktBids(S, M);
    return M;
  }
  // rosters and cap so far: the summer's base plus everyone signed
  function mktTeams(S, M) {
    const T = {};
    Object.entries(S.T).forEach(([a, x]) => { T[a] = { ros: x.ros.slice(), keep: x.keep }; });
    M.log.forEach((x) => { const p = PBY[x.p]; if (p) T[x.t].ros.push({ p, hit: x.aav }); });
    applySummer(T, S);
    Object.values(T).forEach((x) => { x.cap = capOf(x, S); x.cnt = { F: 0, D: 0, G: 0 }; x.jobs = { F: [], D: [], G: [] }; x.ros.forEach((r) => { x.cnt[r.p.grp] += 1; x.jobs[r.p.grp].push(S.next(r.p)); }); Object.values(x.jobs).forEach((l) => l.sort((a, b) => b - a)); x.hold = 0; x.lead = { F: 0, D: 0, G: 0 }; });
    return T;
  }
  const mktLeft = (M) => { const gone = new Set(M.log.map((x) => x.p)); return M.ids.filter((id) => !gone.has(id) && PBY[id]).map((id) => PBY[id]); };
  // one round of bidding on everyone still available; fills M.best, M.n (teams willing to pay his ask) and M.hot (you were outbid this round)
  function mktBids(S, M) {
    const T = mktTeams(S, M), left = mktLeft(M).sort((a, b) => worth3(b) - worth3(a) || S.next(b) - S.next(a)), best = {}, n = {}, of = {};
    M.hot = {};
    for (const p of left) {
      const ask = M.ask[p.id], c = [], sd = Math.max(0.1, MKT.sd - 0.09 * Math.max(0, worth3(p) - 1.5));      // teams agree more about stars
      for (const [a, x] of Object.entries(T)) {
        if (a === S.t) continue;
        const i = interest(S, M, x, p);
        // not every team with a need calls on every player; everyone calls on a star, and the longer a player is out there, the more do
        const b0 = M.of && M.best[p.id], stands = b0 && b0.t === a && S.capN - x.cap - x.hold >= b0.aav - 1e-9 ? b0 : null;                  // an offer on the table stands, even if the team has filled the job since
        if (!i || hash32(`fit|${M.seed}|${p.id}|${a}`) / 4294967296 > i.fit + MKT.later * M.day) { if (stands) c.push({ a, w: stands.aav, y: stands.y, s: offerScore(S, M, p, a, stands.aav, stands.y) }); continue; }
        const w0 = Math.min(i.room, i.top, Math.max(i.open ? S.minN : 0, i.mean * Math.exp(sd * normal(hash32(`${M.seed}|${p.id}|${a}`))))), y = M.of ? Math.min(6, Math.max(1, M.yrs[p.id] + [-1, 0, 0, 1][hash32(`yr|${M.seed}|${p.id}|${a}`) % 4])) : M.yrs[p.id], w = stands ? Math.max(w0, stands.aav) : w0;
        if (w >= S.minN - 1e-9) c.push({ a, w, y, s: offerScore(S, M, p, a, w, y) });
      }
      c.sort((x, y) => y.s - x.s);
      const prev = M.best[p.id], tell = () => { const b = best[p.id], l = c.filter((x) => !b || x.a !== b.t).slice(0, 6).map((x) => { const top = b ? Math.min(x.w, aavToBeat(S, M, p, x.a, x.y, b.s)) : x.w; return [x.a, Math.max(S.minN, Math.floor(top * 40 + 1e-6) / 40), x.y]; }); if (l.length) of[p.id] = l; }, my = M.my[p.id], mine = my ? offerScore(S, M, p, S.t, my.aav, my.y, my.cl) : 0, inn = c.filter((x) => x.s >= ask - 1e-9);
      n[p.id] = inn.length;
      const top = inn[0];
      let price = Math.max(ask, inn[1] ? inn[1].s : 0);
      if (top && mine >= price / MKT.bump) price = mine * MKT.bump;
      if (top && top.s >= price - 1e-9) {
        // the cap hit that gives him that score, to the nearest $25k
        const aav = Math.min(top.w, Math.ceil(aavToBeat(S, M, p, top.a, top.y, price) * 40 - 1e-6) / 40);
        best[p.id] = { t: top.a, aav: Math.max(S.minN, aav), y: top.y, s: offerScore(S, M, p, top.a, Math.max(S.minN, aav), top.y) };
        T[top.a].hold += aav; T[top.a].lead[p.grp] += 1;
        if (my && mine >= ask - 1e-9) M.hot[p.id] = 1;
        else if (my && prev && prev.t === S.t) M.hot[p.id] = 1;
      } else if (my && mine >= ask * 0.999) best[p.id] = { t: S.t, aav: my.aav, y: my.y, s: mine, ...(my.cl ? { cl: my.cl } : {}) };
      tell();
    }
    M.best = best; M.n = n;
    if (M.of) M.of = of;
  }
  // what a team would think of a free agent: his job there, how likely it is to call, its average price and the most it can pay
  function interest(S, M, x, p) {
    const gr = p.grp, open = FA_TARGET[gr] - x.cnt[gr] - x.lead[gr], job = (k) => { const v = x.jobs[gr][k - 1 - x.lead[gr]]; return v != null ? v : -3; }, gain = S.next(p) - job(FA_JOB[gr]);
    // a top job to fill, a hole to fill, an upgrade on someone they have, or a better spare than their last man (for cheap)
    const [f, fit] = open > 0 ? [gain > 0 ? 1.04 : 0.92, MKT.fit] : gain > (gr === "G" ? 4 : 1.5) ? [0.94, MKT.upgrade] : S.next(p) > job(FA_LAST[gr]) + 0.5 ? [0.6, MKT.spare] : [0, 0];
    if (!f) return null;
    const spots = Math.max(0, Object.keys(FA_TARGET).reduce((acc, k) => acc + Math.max(0, FA_TARGET[k] - x.cnt[k] - x.lead[k]), 0) - 1);
    // in later summers, teams with lots of room pay up to 20% more (there's a salary floor, too), but nobody goes past 1.5 times the fair price
    const room = S.capN - x.cap - x.hold - spots * S.minN, late = S.y1 > 2027, flush = late ? 1 + 0.2 * Math.min(1, Math.max(0, room / S.capN - 0.1) / 0.2) : 1;
    return { open: open > 0, fit: fit + MKT.star * Math.max(0, worth3(p) - 2), mean: goingRate(p, S) * f * flush, room, top: Math.min(0.2 * S.capN, late ? 1.5 * S.ask0(p) : 99) };
  }
  /* The chance an offer gets him, as it looks from outside. You know what teams have
     offered, not what they'd go to, and more teams may call in the days ahead. So the
     rest of the summer is played out many times for this one player; each time gives
     the offer that would just have been enough. */
  function winScores(S, M, T, p, N = 200) {
    const rnd = mulberry32(hash32(`odds|${p.id}|${M.day}|${Math.round(M.ask[p.id] * 1000)}`)), sd = Math.max(0.1, MKT.sd - 0.09 * Math.max(0, worth3(p) - 1.5)), z = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const b = M.best[p.id], lead = b && b.t !== S.t ? b : null, below = b ? [] : ((M.of || {})[p.id] || []).map(([a, aav, y]) => ({ d: M.day + 1, s: offerScore(S, M, p, a, aav, y) })), seen = new Set(((M.of || {})[p.id] || []).map((o) => o[0])), price = lead ? lead.s : M.ask[p.id], last = MKT_DAYS.length - 1, want = M.yrs[p.id], stick = 1 - (worth3(p) > 2 ? 0.05 : worth3(p) > 0.8 ? 0.3 : 0.5) * Math.max(0.4, 1 - 0.3 * M.day), out = [];
    const teams = Object.keys(T).filter((a) => a !== S.t && !seen.has(a) && !(lead && lead.t === a)).map((a) => ({ a, i: interest(S, M, T[a], p) })).filter((x) => x.i && x.i.room >= S.minN), L = lead && { a: lead.t, i: interest(S, M, { ...T[lead.t] }, p) };
    const worth = (x) => offerScore(S, M, p, x.a, Math.min(x.i.room, x.i.top, Math.max(x.i.open ? S.minN : 0, x.i.mean * Math.exp(sd * z()))), want);
    for (let k = 0; k < N; k++) {
      let best = 0, ask = price, need = Infinity;
      if (lead) { best = price * (1 + 0.04 * rnd()); for (let j = 0; j < 12 && L.i; j++) { const v = worth(L); if (v >= price) { best = v; break; } } }
      const come = below.concat(teams.map((x) => {
        const now = Math.min(0.95, x.i.fit + MKT.later * M.day), u = rnd() * (1 - now);
        const d = M.day + Math.max(1, Math.ceil(u / MKT.later));
        return d <= last ? { d, s: worth(x) } : null;
      }).filter(Boolean));
      come.forEach((x) => { x.out = M.day + 2 + Math.floor(Math.log(1 - rnd()) / Math.log(stick)); });            // teams fill the job with someone else before they get to him
      for (let d = M.day + 1; d <= last; d++) {
        come.forEach((x) => { if (x.d <= d && d < x.out && x.s >= ask - 1e-9) best = Math.max(best, x.s); });
        need = Math.min(need, Math.max(ask * 0.999, best / MKT.bump));
        if (best > 0 ? rnd() < MKT.sign : ask <= S.minN + 1e-9) break;
        if (!best) ask = Math.max(S.minN * 0.97, ask * MKT.drop);
      }
      out.push(need);
    }
    return out.sort((x, y) => x - y);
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
        const cl = clLog(S, p, M.yrs[p.id], b.cl, b.y); M.log.push({ p: p.id, t: b.t, aav: b.aav, y: b.y, d: M.day, ...(cl ? { cl } : {}) }); delete M.my[p.id]; continue;
      }
      M.ask[p.id] = b.s;
      if (M.hot[p.id] && !lastDay && (M.war[p.id] || 0) < MKT.wars) { M.war[p.id] = (M.war[p.id] || 0) + 1; continue; }        // he gives you a day to answer
      if (lastDay || u < MKT.sign) { M.log.push({ p: p.id, t: b.t, aav: b.aav, y: b.y, d: M.day }); delete M.my[p.id]; }
    }
    M.done = lastDay || !mktLeft(M).length;
    sheetsIn(g, S, M);
    if (!M.done) { 
      const hot = M.hot;
      mktBids(S, M);
      M.hot = {};
      Object.keys(hot).forEach((id) => {                // still outbid tonight? If the team that beat you has spent its room since, your offer is back in front
        const b = M.best[id], my = M.my[id];
        if (b && b.t !== S.t) M.hot[id] = 1;
        else if (!b && my) { const sc = offerScore(S, M, PBY[id], S.t, my.aav, my.y, my.cl); M.ask[id] = Math.min(M.ask[id], sc); M.best[id] = { t: S.t, aav: my.aav, y: my.y, s: sc, ...(my.cl ? { cl: my.cl } : {}) }; }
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
      /* Rule 19: a team under next season's salary floor gets there before opening night, as real ones do (there's
         no floor in the summer, but every team has to be at it when the season starts). First it signs the best of
         who's left who'd make its lineup better, one-year deals at the going rate; then it takes on a contract that a
         team near the cap wants to move, one worth little or less than nothing in trade value (the Coyotes did this for years); if it's still short, its one-year signing is
         paid up to the floor, or it signs the best man left for that much. Past 23 players the cheapest go to the
         minors, as always; a team can hold 50 contracts, and these stop at 32. */
      if (D.rv >= 19) {
        const fl = floorIn(S.y1), short = (a) => fl - T[a].cap, job = (a, gr) => { const l = T[a].ros.filter((x) => x.p.grp === gr).map((x) => S.next(x.p)).sort((u, v) => v - u); return l.length >= LINEUP[gr] ? l[LINEUP[gr] - 1] : -9; };
        others.forEach((a) => {
          if (short(a) <= 0.005) return;
          let last = null, ln = -1;
          const say = () => `${esc(team(a).name)} signed ${esc(last.p.name)} (${money(last.hit)} for one year) to reach the salary floor`;
          for (let i = 0; i < 4 && short(a) > 0.005 && T[a].ros.length < 32; i++) {
            const j = left.findIndex((p) => S.next(p) > job(a, p.grp)); if (j < 0) break;
            const p = left.splice(j, 1)[0], hit = Math.min(0.2 * S.capN, Math.max(S.minN, goingRate(p, S)));
            last = { p, hit, y: 1 }; T[a].ros.push(last); T[a].cap = capOf(T[a], S); ln = notes.push(say()) - 1;
          }
          if (short(a) > 0.005 && T[a].ros.length < 32) {
            const give = others.filter((b) => b !== a && room(b) < 0.05 * S.capN).flatMap((b) => T[b].ros.filter((x) => !x.rook && !x.cl && x.hit > S.minN + 0.375 && x.hit <= short(a) + 2 && x.p.value <= 1 && T[b].cap - x.hit >= fl && T[b].ros.filter((z) => z.p.grp === x.p.grp).length > LINEUP[x.p.grp]).map((x) => ({ b, x })));
            const z = give.sort((u, v) => Math.abs(short(a) - u.x.hit) - Math.abs(short(a) - v.x.hit) || u.x.p.value - v.x.p.value)[0];
            if (z) { T[z.b].ros = T[z.b].ros.filter((x) => x !== z.x); T[a].ros.push(z.x); T[a].cap = capOf(T[a], S); T[z.b].cap = capOf(T[z.b], S); notes.push(`${esc(team(a).name)} took on ${esc(z.x.p.name)}'s contract (${money(z.x.hit)}) from ${esc(team(z.b).name)} to reach the salary floor`); }
          }
          if (short(a) > 0.005) {
            if (!last && left.length && T[a].ros.length < 32) { last = { p: left.shift(), hit: S.minN, y: 1 }; T[a].ros.push(last); T[a].cap = capOf(T[a], S); ln = notes.push("") - 1; }
            if (last) { for (let k = 0; k < 3 && short(a) > 0.005 && last.hit < 0.2 * S.capN; k++) { last.hit = Math.min(0.2 * S.capN, last.hit + short(a)); T[a].cap = capOf(T[a], S); } notes[ln] = say(); }
          }
        });
      }
    }
    Object.entries(T).forEach(([a, x]) => { s[a] = strengthOf(x.ros, S); });
    // a first-rounder's expected point shares in his first season, in goals per 82 (about 1.6 goals per point share in the team model)
    const rookieRp = (slot) => { const tm = D.timing, ti = Math.max(0, tm.tiers.findIndex(([x, y]) => slot >= x && slot <= y)), c = (D.curve[slot - 1] || D.curve[D.curve.length - 1]).career; return 1.6 * c * (tm.season_games / 82) * tm.shares[ti][0]; };
    let rook = S.full ? S.rooks.reduce((a, r) => a + S.next(r.p), 0) : 0;
    if (!S.full) Object.entries(S.own).forEach(([orig, v]) => { const sl = S.R.detail.slot[S.R.names.indexOf(orig)]; if (!sl || s[v.owner] == null) return; s[v.owner] += rookieRp(sl); if (v.owner === S.t) rook += rookieRp(sl); });
    return { T, s, notes, rook, rank: Object.values(s).filter((x) => x > s[S.t]).length + 1 };
  }
  /* ================= Lines and statistics =================
     Every game's winner comes from leagueRun. The rest is filled in from it: the
     score (goals fitted to both teams' strength, given who won), who scored and
     set up, the power plays, the goalies. A player's scoring comes from his own
     rate (this season and his career), his ice time and his linemates. Goals per
     82 games follow projected value for players without NHL numbers (fit on this
     season's regulars: R2 0.76 for forwards, 0.63 for defencemen). */
  const PTS82 = { F: [20.5, 8.8, 0.425], D: [15.2, 6.2, 0.228] };                                   // points = a + b x projected value a season; goals' share of them
  const SLOT = { F: [18.5, 16.5, 14, 10.5], D: [23, 20.5, 16.5] };                                  // minutes a game by line and pair
  const grow = (p, v) => (p.grp === "G" ? 1 : PTS82[p.grp][0] + PTS82[p.grp][1] * Math.max(0, v || 0));
  function rateOf(p) {                              // expected goals and assists per 82 games, and his power-play and penalty-killing roles
    if (p.grp === "G") return { g: 0, a: 0, pp: 0, pk: 0 };
    if (p.gx) return { g: p.gx[0], a: p.gx[1], pp: p.gx[2], pk: p.gx[3] };
    const [, , gs] = PTS82[p.grp], pts = grow(p, ((p.s[1] || 0) + (p.s[0] || 0)) / (YR() === 2026 && p.gp ? 1.6 : 2)), h = normal(hash32(`shot|${p.id}`)), share = Math.min(gs + 0.2, Math.max(gs * 0.45, gs + 0.09 * h));
    const r = { g: pts * share, a: pts * (1 - share), pp: Math.round(pts / 2.2) / 10, pk: Math.round((p.grp === "D" ? 1.2 : 0.2) * 10 + 14 * u21(`pk|${p.id}`)) / 10 };
    if (p.gp > 0 && p.g != null) {
      const k = 25, cg = p.cgp >= 40 ? p.cg / p.cgp : r.g / 82, ca = p.cgp >= 40 ? p.ca / p.cgp : r.a / 82;
      r.g = 82 * (p.g + k * cg) / (p.gp + k); r.a = 82 * (p.a + k * ca) / (p.gp + k);
      if (D.rv && p.cgp - p.gp < 82) {              // a hot start by a man with little NHL history counts for less, goals above all
        const m = p.cgp - p.gp, at = (x, cx, v, n) => { const prior = (Math.max(0, cx - x) + 40 * v / 82) / (Math.max(0, m) + 40); return 82 * (x + n * prior) / (p.gp + n); };
        const gk = p.grp === "D" ? 60 : 40, g2 = at(p.g, p.cg || 0, pts * share, gk), a2 = at(p.a, p.ca || 0, pts * (1 - share), 30); r.g = Math.min(r.g, g2); r.a = Math.min(r.a, a2);
      }
      if (p.gp >= 8) { r.pp = p.ppt || 0; r.pk = p.pkt || 0; }
    }
    return r;
  }
  const minsOf = (p) => (YR() === 2026 && p.mins ? p.mins : YR() === 2026 && p.toi && p.gp >= 8 ? p.toi : p.grp === "F" ? Math.max(7, 13.1 + 0.43 * rpOf(p)) : Math.max(11, 17.7 + 0.43 * rpOf(p)));      // how much a coach would play him (real ice time this season; later, by how good he is)
  // who plays for a team in a given state of the league (farm players last, only to fill holes)
  const rosterIn = (W, a) => PL.players.filter((p) => (W.teamOf[p.id] || p.team) === a && onTeam(W, p));
  const trio = (l) => { const l2 = l.slice(), pull = (ok) => { const i = l2.findIndex(ok); return i >= 0 ? l2.splice(i, 1)[0] : null; }, c = pull((p) => p.pos === "C") || null, lw = pull((p) => p.pos === "L"), rw = pull((p) => p.pos === "R"); const out = [lw, c, rw]; for (let i = 0; i < 3; i++) if (!out[i]) out[i] = l2.shift() || null; return out; };
  // a coach's lineup: real lines and pairs stay together while everyone is still there (this season), the rest by ice time and position
  function autoLines(a, ros) {
    const use = (p) => minsOf(p) - (p.farm ? 9 : 0), by = (x, y) => use(y) - use(x) || x.id - y.id, real = YR() === 2026 && LN && LN.teams && LN.teams[a];
    const grp = (g) => ros.filter((p) => p.grp === g).sort(by), avg = (l) => l.filter(Boolean).reduce((t, p) => t + use(p), 0) / 3 + 0.5 * Math.max(0, ...l.filter(Boolean).map(use));      // the line with the top man goes first
    const unit = (dress, n, k, rl, make) => {
      const keep = (rl || []).map((ids) => ids.map((id) => dress.find((p) => p.id === id))).filter((l) => l.length === k && l.every(Boolean)).slice(0, n), on = new Set(keep.flat());
      return keep.concat(make(dress.filter((p) => !on.has(p)), n - keep.length)).sort((x, y) => avg(y) - avg(x));
    };
    const fwd = grp("F").slice(0, 12), F = unit(fwd, 4, 3, real && real.F, (rest, n) => {
      const cs = rest.filter((p) => p.pos === "C").slice(0, n), w = rest.filter((p) => !cs.includes(p)), out = [];
      for (let i = 0; i < n; i++) {
        const take = (pos) => { let j = w.findIndex((p) => p.pos === pos); if (j < 0) j = w.findIndex((p) => p.pos === "C"); if (j < 0 || (w[0] && use(w[0]) - use(w[j]) > 3.5)) j = 0; return w.splice(j, 1)[0] || null; };
        const c = cs[i] || null, l = take("L"), r = take("R"); out.push([l, c || (w.length ? w.splice(w.length - 1, 1)[0] : null), r]);
      }
      return out;
    }).map((l) => trio(l.filter(Boolean)));
    const D6 = grp("D").slice(0, 6), Dp = unit(D6, 3, 2, real && real.D, (rest, n) => [...Array(n).keys()].map((i) => [rest[2 * i] || null, rest[2 * i + 1] || null]));
    const G = ros.filter((p) => p.grp === "G").sort((x, y) => (x.farm ? 1 : 0) - (y.farm ? 1 : 0) || rpOf(y) - rpOf(x)).slice(0, 2);
    return specials({ F: F.map((l) => l.map(idOf)), D: Dp.map((l) => l.map(idOf)), G: [idOf(G[0]), idOf(G[1])] });
  }
  const idOf = (p) => (p ? p.id : null);
  const ppTal = (p) => { const r = rateOf(p); return (r.g + r.a) * (YR() === 2026 && p.gp >= 8 ? 0.55 + 0.45 * Math.min(1, r.pp / 2.4) : 1); };
  function specials(L) {                            // the two power-play and penalty-killing units, from the dressed skaters
    const F = L.F.flat().filter(Boolean).map((id) => PBY[id]), Dm = L.D.flat().filter(Boolean).map((id) => PBY[id]), pick = (l, f, a, b) => l.slice().sort((x, y) => f(y) - f(x)).slice(a, b).map(idOf), pk = (p) => rateOf(p).pk + 0.04 * rpOf(p);
    return { ...L, PP: L.PP || [pick(F, ppTal, 0, 4).concat(pick(Dm, ppTal, 0, 1)), pick(F, ppTal, 4, 8).concat(pick(Dm, ppTal, 1, 2))], PK: L.PK || [pick(F, pk, 0, 2).concat(pick(Dm, pk, 0, 2)), pick(F, pk, 2, 4).concat(pick(Dm, pk, 2, 4))] };
  }
  // your lines, with holes (a player traded away, say) filled by the best man left
  function fixLines(L, ros, auto, hold) {
    const on = new Set(ros.map((p) => p.id)), out = { F: L.F.map((l) => l.map((id) => (on.has(id) ? id : null))), D: L.D.map((l) => l.map((id) => (on.has(id) ? id : null))), G: L.G.map((id) => (on.has(id) ? id : null)) };
    for (const gr of ["F", "D"]) {
      const used = new Set(out[gr].flat()), free = auto[gr].flat().filter((id) => id && !used.has(id)).concat(ros.filter((p) => p.grp === gr && !used.has(p.id) && !auto[gr].flat().includes(p.id)).sort((x, y) => minsOf(y) - minsOf(x)).map(idOf));
      out[gr] = out[gr].map((l) => l.map((id) => id || free.shift() || null));
    }
    const gs = auto.G.concat(ros.filter((p) => p.grp === "G").map(idOf)).filter((id) => id && !out.G.includes(id)); out.G = out.G.map((id) => id || gs.shift() || null);
    const dressed = new Set(out.F.flat().concat(out.D.flat())), fits = (U) => U && U.every((u) => u.every((id) => dressed.has(id)));
    if (!hold) return specials({ ...out, ...(fits(L.PP) ? { PP: L.PP } : {}), ...(fits(L.PK) ? { PK: L.PK } : {}) });
    /* From Dec 22, 2026 (David): your special-teams units stay as you set them. A man who is hurt, scratched or gone
       leaves his spot open; nobody else moves. The page shows it open, and in games the best dressed skater who isn't
       on either unit takes it (a forward for a forward, a defenceman for a defenceman when there is one) until you pick. */
    const sp = specials(out), pk = (p) => rateOf(p).pk + 0.04 * rpOf(p), open = { PP: [], PK: [] }, res = {};
    ["PP", "PK"].forEach((k) => {
      const U = L[k], own = Array.isArray(U) && U.length > 0, size = k === "PP" ? 5 : 4, fill = [];
      const R = [0, 1].map((i) => (own && Array.isArray(U[i]) ? U[i].slice() : sp[k][i].slice())); if (own) R.forEach((u) => { while (u.length < size) u.push(null); });      // a unit you set is five (four short-handed); a missing man is an open spot
      const used = new Set(R.flat().filter((id) => dressed.has(id)));
      R.forEach((u, i) => u.forEach((id, j) => { if (!dressed.has(id)) { if (own) open[k].push([i, j, id || null]); fill.push([i, j, id || null]); u[j] = null; } }));
      const f = k === "PP" ? ppTal : pk, pool = [...dressed].filter((id) => !used.has(id)).map((id) => PBY[id]).filter(Boolean).sort((a, b) => f(b) - f(a));
      fill.forEach(([i, j, was]) => { const g = was && PBY[was] ? PBY[was].grp : k === "PK" ? (j < 2 ? "F" : "D") : null, x = pool.find((p) => !g || p.grp === g) || pool[0]; if (x) { R[i][j] = x.id; pool.splice(pool.indexOf(x), 1); } });
      res[k] = R;
    });
    return { ...out, PP: res.PP, PK: res.PK, open };
  }
  // minutes a game each man plays in a lineup
  function minutesIn(L) { const m = {}; L.F.forEach((l, i) => l.forEach((id) => { if (id) m[id] = SLOT.F[i]; })); L.D.forEach((l, i) => l.forEach((id) => { if (id) m[id] = SLOT.D[i]; })); return m; }
  /* What your lines change, in goals per 82 games against the coach's. A player's
     worth moves with his minutes, less than one for one (more ice time means tougher
     matchups), a scratched player gives nothing, and a weaker power play scores less. */
  function linesEffect(ros, auto, mine) {
    const mA = minutesIn(auto), mM = minutesIn(mine); let d = 0;
    const away = D.rv >= 14 ? new Set(mine.F.flat().filter((id) => id && PBY[id] && PBY[id].grp === "D").concat(mine.D.flat().filter((id) => id && PBY[id] && PBY[id].grp === "F"))) : null;      // rule 14: a man out of his group gains nothing from the extra minutes
    ros.forEach((p) => {
      if (p.grp === "G") { const sh = (L) => (L.G[0] === p.id ? 0.7 : L.G[1] === p.id ? 0.3 : 0), a = sh(auto); d += rpOf(p) * ((sh(mine) - a) / Math.max(0.3, a || 0.3)) * (a ? 1 : 0.5); return; }
      const base = p.grp === "F" ? 10.5 : 16.5, v = rpOf(p), f = (m) => (m ? (v > 0 ? Math.min(1.3, Math.pow(m / (mA[p.id] || base), 0.7)) : m / (mA[p.id] || base)) : 0), fm = f(mM[p.id]);
      d += v * ((away && away.has(p.id) && v > 0 ? Math.min(fm, f(mA[p.id])) : fm) - f(mA[p.id]));
    });
    const tal = (L) => [0.7, 0.3].reduce((t, w, i) => t + w * L.PP[i].reduce((a, id) => a + (id && PBY[id] ? ppTal(PBY[id]) : 10), 0) / 5, 0), a = tal(auto);
    d += 26 * (tal(mine) - a) / Math.max(20, a);
    const kill = (L) => [0.6, 0.4].reduce((t, w, i) => t + w * (L.PK[i] || []).reduce((x, id) => x + (id && PBY[id] ? rpOf(PBY[id]) : -1), 0) / 4, 0);      // your own penalty killers: 1.5 goals per point of rating, about what eight minutes a game of them is worth
    if (mine.PK && auto.PK && D.rv >= 4) d += Math.max(-4, Math.min(2, 0.25 * (kill(mine) - kill(auto))));
    if (D.rv >= 4 && d > 0) d = 4 * (1 - Math.exp(-d / 5));         // the coach knows things the ratings don't: playing strictly by rating gains a little at most
    return Math.round(Math.max(-60, Math.min(12, d)) * 10) / 10;
  }
  // the lines in use from a stop on: the last ones you set, or the coach's
  const setLines = (X, seg) => { const k = Object.keys(X.ln || {}).map(Number).filter((n) => n <= seg).sort((a, b) => b - a)[0]; return k != null ? X.ln[k] : null; };
  /* Each unit (F, D, G, PP, PK) is the coach's, "best" (the strongest by rating, worked out
     again after every trade and injury) or your own. */
  /* Rule 11 (Dec 22, 2026, David): a man back from an injury doesn't go straight back into the lineup; he sits until you
     put him back in (the season pauses the day he's healthy, with a pop-up). Nobody sits while his spot would be empty:
     with fewer than 12 healthy forwards, 6 defencemen or 2 goalies, the best of those waiting play. Games from before
     rule 11: returns after the first stop played with this code (X.bkx). X.bk["id:day back"] = the stop he was put back in. */
  const r11 = (X, seg) => D.rv >= 11 || (X.bkx != null && seg >= X.bkx);
  function benchAt(X, W, d) {
    if (!injOn(X) || d > spanOf().last || !(D.rv >= 11 || X.bkx != null)) return [];
    const from = D.rv >= 11 ? -1 : stopDay(X.bkx), bk = X.bk || {}, ros = rosterIn(W, X.team).filter((p) => !isFarm(W, p)), back = (p, b) => bk[`${p.id}:${b}`] != null && stopDay(bk[`${p.id}:${b}`]) <= d;
    const held = ros.filter((p) => !hurtAt(X, p, d) && hurtOf(X, p).some((x) => x[1] <= d && x[1] > from && !back(p, x[1]))), out = [];
    ["F", "D", "G"].forEach((g) => { let spare = ros.filter((p) => p.grp === g && !hurtAt(X, p, d)).length - { F: 12, D: 6, G: 2 }[g]; held.filter((p) => p.grp === g).sort((a, b) => rpOf(a) - rpOf(b)).forEach((p) => { if (spare > 0) { out.push(p.id); spare--; } }); });
    return out;
  }
  // a pair's left and right: the man who plays the left side goes on the left (David saw coach's and best lines with them swapped)
  const sidePair = (l) => { const [a, b] = l, P = (id) => PBY[id]; if (!a || !b || !P(a) || !P(b)) return l; const k = (x, y) => (plays(P(x), "LD") ? 1 : 0) + (plays(P(y), "RD") ? 1 : 0); return k(b, a) > k(a, b) ? [b, a] : l; };
  function linesNow(X, W, seg, gone, d) {
    const dd = d != null ? d : seg > stopDays().length ? spanOf().last + 1 : stopDay(seg), bench = benchAt(X, W, dd);
    const out0 = gone || outAt(X, seg), out = bench.length ? new Set([...out0, ...bench]) : out0, ros = rosterIn(W, X.team).filter((p) => !out.has(p.id)), auto0 = autoLines(X.team, ros), U = setLines(X, seg);
    const rv11 = r11(X, seg), auto = rv11 ? { ...auto0, D: auto0.D.map(sidePair) } : auto0;
    if (!U || !Object.keys(U).length) return { ros, auto, L: auto, own: false, U: {}, bench };
    const best = ["F", "D", "G"].some((k) => U[k] === "best") ? bestUnits(X, ros, seg) : null, of = (k) => (U[k] === "best" ? (k === "D" && rv11 ? best.D.map(sidePair) : best[k]) : U[k] || auto[k]);
    const hold = D.rv >= 10 || seg >= (X.stx != null ? X.stx : X.pos || 0);      // special teams kept as set (games before rule 10: from the first stop played with this code)
    return { ros, auto, L: fixLines({ F: of("F"), D: of("D"), G: of("G"), PP: U.PP, PK: U.PK }, ros, auto, hold), own: true, U, bench };
  }
  function bestUnits(X, ros, seg) {
    const d = stopDay(seg), v = (p) => rpOf(p) + progAt(X, p, d), by = (g) => ros.filter((p) => p.grp === g).sort((a, b) => v(b) - v(a)), take = (l, f) => { let b = -1; l.forEach((p, i) => { if (b < 0 || f(p) > f(l[b])) b = i; }); return b < 0 ? null : l.splice(b, 1)[0]; };
    const F = by("F"), cs = F.slice().sort((a, b) => (v(b) - (b.pos === "C" ? 0 : 3) - (plays(b, "C") ? 0 : 20)) - (v(a) - (a.pos === "C" ? 0 : 3) - (plays(a, "C") ? 0 : 20))).slice(0, 4), w = F.filter((p) => !cs.includes(p)).slice(0, 8), D6 = by("D").slice(0, 6);
    const trios = cs.map((c) => { const l = take(w, (p) => v(p) - (plays(p, "L") ? 0 : 2)), r = take(w, (p) => v(p) - (plays(p, "R") ? 0 : 2)); return [l, c, r].map(idOf); });
    while (trios.length < 4) trios.push([null, null, null]);
    const pairs = [0, 1, 2].map(() => { const l = take(D6, (p) => v(p) - (plays(p, "LD") ? 0 : 1.5)), r = take(D6, (p) => v(p) - (plays(p, "RD") ? 0 : 1.5)); return [l, r].map(idOf); }), G = by("G").sort((a, b) => (a.farm ? 1 : 0) - (b.farm ? 1 : 0) || v(b) - v(a));
    return { F: trios, D: pairs, G: [idOf(G[0]), idOf(G[1])] };
  }

  const SC = new WeakMap();
  const pois = (m, rnd) => { let n = 0, q = Math.exp(-m), u = rnd(), c = q; while (u > c && n < 40) { n += 1; q *= m / n; c += q; } return n; };
  let PGF = null;                                 // how a player's scoring rate has moved this season
  // one team's scoring weights in a given state of the league
  function squad(a, W, L) {
    const sk = [], at = (id, line, pair) => { const p = PBY[id], r = rateOf(p), ft = L.fit ? (line != null ? L.fit.F[line] : L.fit.D[pair]) || 0 : 0, m = line != null ? SLOT.F[line] : SLOT.D[pair], k = Math.min(1.35, Math.max(0.5, Math.pow(m / Math.max(6, minsOf(p)), 0.8))), u = L.PP[0].includes(id) ? 0 : L.PP[1].includes(id) ? 1 : -1; sk.push({ id, line, pair, m, g: r.g * k * (PGF ? PGF(p) : 1) * (1 + 0.08 * ft), a: r.a * k * (PGF ? PGF(p) : 1) * (1 + 0.08 * ft), u }); };
    L.F.forEach((l, i) => l.forEach((id) => id && at(id, i, null))); L.D.forEach((l, i) => l.forEach((id) => id && at(id, null, i)));
    const ppG = 50, w = (x) => x.g * (x.u === 0 ? 1 : x.u === 1 ? 0.45 : 0.02), tw = sk.reduce((t, x) => t + w(x), 0) || 1, wa = (x) => x.a * (x.u === 0 ? 1 : x.u === 1 ? 0.45 : 0.02), ta = sk.reduce((t, x) => t + wa(x), 0) || 1;
    sk.forEach((x) => { x.pg = w(x); x.pa = wa(x); x.eg = Math.max(0.25 * x.g, x.g - ppG * w(x) / tw); x.ea = Math.max(0.25 * x.a, x.a - 1.75 * ppG * wa(x) / ta); });
    const tg = sk.reduce((t, x) => t + x.g, 0) || 1, tas = sk.reduce((t, x) => t + x.a, 0) || 1; sk.forEach((x) => { x.xp = x.g / tg + 1.68 * x.a / tas; x.was = PGF ? PGF(PBY[x.id]) : 1; });       // his share of the points a goal brings
    return { sk, off: sk.reduce((t, x) => t + x.g, 0) / 82, pp: [0.7, 0.3].reduce((t, q, i) => t + q * L.PP[i].reduce((b, id) => b + (id ? ppTal(PBY[id]) : 10), 0) / 5, 0), G: L.G, L };
  }
  const blank = (p) => (p.grp === "G" ? { gp: 0, w: 0, l: 0, otl: 0, ga: 0, sa: 0, so: 0 } : { gp: 0, g: 0, a: 0, pm: 0, ppp: 0, sog: 0, toi: 0, fow: 0, fot: 0 });
  /* Faceoffs: about 57 a game, taken by each line's centre in proportion to its minutes. A draw between two
     centres goes by their faceoff skill (log5); skill = this season's real record pulled toward 50% as if he'd
     taken 300 more (players without one: 47%, about what young and part-time centres win). Display only: like
     the site's faceoff numbers, it doesn't change results. Its own random numbers, so nothing else moves. */
  const FO_N = 57;
  const foSkill = (p) => (p && p.fot > 0 ? ((p.fow || 0) + 0.5 * 300) / (p.fot + 300) : 0.47);
  function foGame(H, A, rnd, acc, T, h, a) {
    const cen = (Q) => Q.L.F.map((l, i) => [l[1] || l[0] || l[2], SLOT.F[i] / 59.5]).filter(([id]) => id), ch = cen(H), ca = cen(A);
    ch.forEach(([x, sx]) => ca.forEach(([y, sy]) => {
      const n = Math.round(FO_N * sx * sy * 1.04), px = foSkill(PBY[x]), py = foSkill(PBY[y]); if (!n) return;
      const pw = px * (1 - py) / (px * (1 - py) + py * (1 - px)), m = n * pw, w = Math.max(0, Math.min(n, Math.round(m + Math.sqrt(n * pw * (1 - pw)) * normal(Math.floor(rnd() * 4294967296)))));
      const qx = acc.S(x), qy = acc.S(y); qx.fow = (qx.fow || 0) + w; qx.fot = (qx.fot || 0) + n; qy.fow = (qy.fow || 0) + n - w; qy.fot = (qy.fot || 0) + n;
      T[h].fow = (T[h].fow || 0) + w; T[h].fot = (T[h].fot || 0) + n; T[a].fow = (T[a].fow || 0) + n - w; T[a].fot = (T[a].fot || 0) + n;
    }));
  }
  // the box score of one game whose winner is known: res 0 home wins, 1 home wins late, 2 away, 3 away late
  function boxScore(H, A, lh, la, res, rnd, acc, pp) {
    const home = res < 2, ot = res % 2 === 1; let x = 0, y = 0, ok = false;
    for (let i = 0; i < 60 && !ok; i++) { x = pois(lh, rnd); y = pois(la, rnd); ok = ot ? x === y : home ? x > y : y > x; }
    if (!ok) [x, y] = ot ? [2, 2] : home ? [3, 2] : [2, 3];
    const so = ot && rnd() < 0.35;
    if (ot && !so) { if (home) x += 1; else y += 1; }
    const sides = [[H, A, x, lh, pp[0]], [A, H, y, la, pp[1]]], out = { gf: [x + (so && home ? 1 : 0), y + (so && !home ? 1 : 0)], ot, so, pp: [] };
    const line = (T, gr, bad) => { const f = bad && T.L.fit ? T.L.fit[gr] : null, S = f ? SLOT[gr].map((v, i) => v * Math.max(0.5, 1 - 0.1 * (f[i] || 0))) : SLOT[gr], r = rnd() * (f ? S.reduce((x, v) => x + v, 0) : gr === "F" ? 59.5 : 60); let c = 0; for (let i = 0; i < S.length; i++) { c += S[i]; if (r <= c) return i; } return S.length - 1; };
    sides.forEach(([T, O, n, lam, q], side) => {
      const opp = Math.max(1, pois(3, rnd)); let ppg = 0;
      for (let i = 0; i < n; i++) {
        const isPP = rnd() < Math.min(0.55, 3 * q / Math.max(1.6, lam)) && ppg < opp, f = isPP ? "pg" : "eg", s = pickW(T.sk, (z) => z[f], rnd);
        if (!s) continue;
        if (isPP) ppg += 1;
        acc.S(s.id).g += 1; if (acc.p) acc.p(s.id); if (isPP) acc.S(s.id).ppp += 1;
        const near = (z) => (z === s ? 0 : (isPP ? z.pa * (z.u === s.u ? 1 : 0.1) : z.ea * (s.line != null && z.line === s.line ? 2.6 : s.pair != null && z.pair === s.pair ? 1.6 : 1)));
        const as = []; if (rnd() < 0.94) { const z = pickW(T.sk, near, rnd); if (z) as.push(z); } if (as.length && rnd() < 0.79) { const z = pickW(T.sk, (v) => (as.includes(v) ? 0 : near(v)), rnd); if (z) as.push(z); }
        as.forEach((z) => { acc.S(z.id).a += 1; if (acc.p) acc.p(z.id); if (isPP) acc.S(z.id).ppp += 1; });
        if (!isPP) {
          const on = new Set([s, ...as]), fl = s.line != null ? s.line : line(T, "F"), dp = s.pair != null ? s.pair : line(T, "D"), ofl = line(O, "F", 1), odp = line(O, "D", 1);
          T.sk.forEach((z) => { if (on.has(z) || z.line === fl || z.pair === dp) acc.S(z.id).pm += 1; });
          O.sk.forEach((z) => { if (z.line === ofl || z.pair === odp) acc.S(z.id).pm -= 1; });
          if (acc.ln) { if (T.L.me) { acc.ln(T.L.F[fl], 1); acc.ln(T.L.D[dp], 1); } if (O.L.me) { acc.ln(O.L.F[ofl], 0); acc.ln(O.L.D[odp], 0); } }
        }
      }
      out.pp.push([ppg, opp]);
      T.sk.forEach((z) => { const q2 = acc.S(z.id); if (acc.x) acc.x(z.id, lam * z.xp, 0, lam * z.xp / z.was); q2.gp += 1; q2.toi += z.m; });
      if (acc.ln && T.L.me) T.L.F.concat(T.L.D).forEach((l) => acc.ln(l, 2));
    });
    // goalies: the starter plays about seven games in ten
    sides.forEach(([T, O, n, lam], side) => {
      const ga = side ? x : y, shots = Math.max(ga + 8, pois(27.4 * Math.sqrt((side ? lh : la) / 3.1), rnd)), win = side ? !home : home, id = T.G[1] && rnd() < 0.3 ? T.G[1] : T.G[0];
      out[side ? "sh" : "sa"] = shots;
      if (!id) return;
      if (acc.x) { const m = side ? lh : la; acc.x(id, m, ga, m); }
      const g = acc.S(id); g.gp += 1; g.ga += ga; g.sa += shots; if (win) g.w += 1; else if (ot) g.otl += 1; else g.l += 1; if (ga === 0) g.so += 1;
    });
    return out;
  }
  /* Season statistics up to now: real ones to December 2026 in the first season, plus
     every simulated game. Worked out again from the results when needed, never saved. */
  function statsOf(X, run) {
    const kk = run || D, hit = SC.get(kk);
    if (hit && (run || hit.team === X.team)) return hit;
    if (run && !run.log) {                          // a season played before results were kept game by game: play it again and make sure it comes out the same
      const segs = stopDays().length + 1, r2 = run.pts && leagueRun(X, run.end ? segs : +run.key.slice(1).split(",")[2] || 1, "log");
      if (!r2 || r2.pts.join() !== run.pts.join()) { if (FZ) FZ.runs[(X.pre || "") + (run.end ? "end" : "")] = run; SC.set(run, null); return null; }
      return statsOf(X, r2);
    }
    const sr = statRun(X, run ? run.all : null, () => run.log);
    if (!run) { SC.set(kk, sr.out); return sr.out; }
    if (prgOn(X) && D.rv >= 5) setPf(X, sr.pf);
    sr.feed(); sr.close(run.end ? stopDays().length + 1 : segOf(Math.max(0, run.day || 0)));
    const out = sr.finish(); if (prgOn(X) && D.rv >= 5) run.pf = sr.pf;
    SC.set(run, out);
    return out;
  }
  // the box scores of a season, game by game: from a finished run, or alongside one being played (all0 and logOf grow)
  function statRun(X, all0, logOf) {
    const st = D.settings, names = D.teams.map((t) => t.team), T = {}, S = {}, lg = D.lgGoals || D.teams.reduce((a, t) => a + t.gf, 0) / Math.max(1, D.teams.reduce((a, t) => a + t.gp, 0)) || 3.1;
    D.teams.forEach((t) => { const z = YR() === 2026 && TST && TST[t.team], ppo = z && z.ppo ? z.ppo * t.gp : 0, pko = z && z.pko ? z.pko * t.gp : 0; T[t.team] = { gp: t.gp || 0, w: t.w || 0, l: t.l || 0, otl: t.otl || 0, gf: t.gf || 0, ga: t.ga || 0, ppg: ppo ? z.pp * ppo : 0, ppo, pkg: pko ? (1 - z.pk) * pko : 0, pko, sf: z && z.sfpg ? z.sfpg * t.gp : 0, sa: z && z.sapg ? z.sapg * t.gp : 0, fow: (z && z.fow) || 0, fot: (z && z.fot) || 0, res: [] }; });
    if (YR() === 2026) PL.players.forEach((p) => { if (p.gp > 0 && p.status !== "prospect") S[p.id] = p.grp === "G" ? { gp: p.gp, w: p.w || 0, l: p.l || 0, otl: p.otl || 0, ga: (p.gaa || 0) * p.gp, sa: p.sv < 1 ? (p.gaa || 0) * p.gp / Math.max(0.02, 1 - p.sv) : 0, so: p.so || 0 } : { gp: p.gp, g: p.g || 0, a: p.a || 0, pm: p.pm || 0, ppp: p.ppp || 0, sog: p.sog || 0, toi: (p.toi || 0) * p.gp, fow: p.fow || 0, fot: p.fot || 0 }; });
    const out = { T, S, lg, team: X.team, games: [] };
    if (!all0) return { out };
    const LN2 = out.ln = {}, acc = { S: (id) => S[id] || (S[id] = blank(PBY[id])), ln: (ids, k) => { if (!ids || !ids.every(Boolean)) return; const q = LN2[lineKey(ids)] = LN2[lineKey(ids)] || [0, 0, 0]; q[k === 2 ? 0 : k ? 1 : 2] += 1; }, x: prgOn(X) ? (id, ex, act, was) => { const a = seg0[id] || (seg0[id] = [0, 0, 0]); a[0] += ex; a[1] += act; a[2] += 1; const b = XP[id] || (XP[id] = [0, 0, 0]); b[0] += was; b[1] += act; b[2] += 1; } : null, p: prgOn(X) ? (id) => { (seg0[id] || (seg0[id] = [0, 0, 0]))[1] += 1; (XP[id] || (XP[id] = [0, 0, 0]))[1] += 1; } : null }, XP = out.xp = {}, pf = [], days = D.sim.days || D.sim.games.map(() => 0), games = D.sim.games.map((x, j) => ({ j, h: x[0], a: x[1], d: days[j] })).sort((x, y) => x.d - y.d || x.j - y.j);
    const sd = stopDays(); let seg0 = {}, all = [], cuts = [];
    const sync = () => { if (all.length === all0.length && cuts.length) return; all = all0.map((m) => ({ ...m, day: m.day != null ? m.day : m.date ? Math.round((m.date - gmDate(0)) / 864e5) : -1 })); cuts = [...new Set(all.map((m) => m.day).concat(sd))].sort((a, b) => a - b); }; sync();
    let W = null, R = null, Q = {}, at = -2, n = -1, J = null, slope = {}, mo = 1, mp = 1;
    const TM = {}, SPL = out.split = {}, FILL = out.fill = new Set();             // where each man's numbers so far were made: [team, his line when he left it]
    const moved = () => Object.keys(S).forEach((id) => { const p = PBY[id]; if (!p) return; const tm = W.teamOf[id] || p.team; if (TM[id] === undefined) TM[id] = tm; else if (TM[id] !== tm) { (SPL[id] = SPL[id] || []).push([TM[id], { ...S[id] }]); TM[id] = tm; } });
    const inj = injOn(X), dyn = inj || prgOn(X), segAt = (d) => sd.filter((x) => x <= d).length, size = (a) => { Q[a].o = 1 + 0.6 * (Q[a].off / mo - 1); Q[a].q = 0.215 * (0.45 + 0.55 * Q[a].pp / mp); };
    /* Rule 19: the first season's data has no minor leaguers on the other teams' rosters, so a team with men hurt
       dressed fewer than 18 skaters in its box scores. Now it calls up its best healthy players in the minors who are
       on NHL contracts (men it sent down first, then signed prospects and others playing in the AHL), only to fill the
       holes. Results come from team strength, which already counts a hurt man as replaced by a call-up. */
    const fillOn = D.rv >= 19 && YR() === 2026, fillers = fillOn ? (() => { const by = {}; PL.players.forEach((p) => { if (p.grp && p.age >= 18 && p.aav != null && (p.status === "other" || p.status === "prospect") && p.ml && p.ml[0] === "AHL") (by[p.team] = by[p.team] || []).push(p); }); return by; })() : null;
    const aiRos = (a, out, d) => {
      const ros = rosterIn(W, a).filter((p) => !out.has(p.id)); if (!fillOn) return ros;
      const need = { F: 12, D: 6, G: 2 }; ros.forEach((p) => { need[p.grp] -= 1; }); if (need.F <= 0 && need.D <= 0 && need.G <= 0) return ros;
      const hurt = (p) => inj && !!hurtAt(X, p, d), r = (p) => (p.rp != null ? p.rp : kidRp(p));
      const down = PL.players.filter((p) => W.down && W.down[p.id] && W.down[p.id].t === a && !W.signed[p.id] && (W.teamOf[p.id] || p.team) === a && !hurt(p)).sort((x, y) => r(y) - r(x));
      const farm = (fillers[a] || []).filter((p) => (W.teamOf[p.id] || p.team) === a && !onTeam(W, p) && !W.signed[p.id]).sort((x, y) => r(y) - r(x));
      const add = []; ["F", "D", "G"].forEach((g) => { down.concat(farm).filter((p) => p.grp === g).slice(0, Math.max(0, need[g])).forEach((p) => add.push(p)); });
      add.forEach((p) => { FILL.add(p.id); });
      return ros.concat(add);
    };
    const mineL = (L) => ({ ...L, me: 1, fit: prgOn(X) ? { F: L.F.map((l) => (l.every(Boolean) ? fitOf(X, l, "F") : 0)), D: L.D.map((l) => (l.every(Boolean) ? fitOf(X, l, "D") : 0)) } : null });
    const dress = (a, d) => {                       // the lineup on one day, without the injured
      const gone = inj ? rostersOf(W)[a].filter((p) => hurtAt(X, p, d)).map(idOf) : [], bn = a === X.team && inj ? benchAt(X, W, d) : [], sig = gone.join() + (bn.length ? "|" + bn.join() : ""); if (Q[a] && Q[a].sig === sig && Q[a].W === W) return Q[a];
      const out = new Set(gone), q = squad(a, W, a === X.team ? mineL(linesNow(X, W, segAt(d), out, d).L) : autoLines(a, aiRos(a, out, d))); q.sig = sig; q.W = W; q.gone = rostersOf(W)[a].filter((p) => out.has(p.id) && !p.farm).length; Q[a] = q; size(a); return q;
    };
    const state = (d) => {                          // who plays where from day d on
      const day = cuts.filter((c) => c <= d).pop(); if (day === undefined ? at === -1.5 : at === day) return;
      const seg = segAt(d), ms = all.filter((m) => m.day <= d), W2 = gmWorld({ moves: ms }), fx = (X.fx || {})[seg] || 0;
      const seen = W && !(prgOn(X) && sd.includes(day)) ? new Set(all.filter((m) => m.day <= d && m.day > at).flatMap((m) => (m.type === "trade" ? [m.a, m.b] : [m.t])).concat(X.team)) : new Set(names);
      if (W) moved(); W = W2; moved(); R = teamRatings(fx ? { ...W.delta, [X.team]: (W.delta[X.team] || 0) + fx } : W.delta);
      PGF = prgOn(X) ? (p) => Math.max(0.7, Math.min(1.4, 1 + 2.2 * progAt(X, p, Math.max(0, d)) / Math.max(18, rateOf(p).g + rateOf(p).a))) : null;
      if (dyn) { J = dayWorld(X, W); const R5 = teamRatings(Object.fromEntries(names.map((a) => [a, (W.delta[a] || 0) + (a === X.team ? fx : 0) + 5]))); names.forEach((a) => { slope[a] = (R5[a] - R[a]) / 5; }); }
      seen.forEach((a) => { Q[a] = squad(a, W, a === X.team ? mineL(linesNow(X, W, seg, NOBODY).L) : autoLines(a, aiRos(a, NOBODY, Math.max(0, d)))); Q[a].sig = ""; Q[a].W = W; Q[a].gone = 0; });
      at = day === undefined ? -1.5 : day;
      mo = names.reduce((x, a) => x + Q[a].off, 0) / 32; mp = names.reduce((x, a) => x + Q[a].pp, 0) / 32;
      names.forEach(size);
    };
    const close = (k) => { if (!prgOn(X)) return; while (pf.length < k) { if (!W) state(0); pf.push(D.rv >= 5 ? stepsOf(X, pf.length, seg0, W) : {}); seg0 = {}; } };
    const feed = () => { sync(); const log = logOf(); while (n + 1 < games.length && n + 1 < log.length) {
      n += 1; const g = games[n]; close(segAt(g.d));
      state(g.d);
      const wh = dyn ? J.wound(g.h, g.d) : 0, wa = dyn ? J.wound(g.a, g.d) : 0, H = inj ? dress(g.h, g.d) : Q[g.h], A = inj ? dress(g.a, g.d) : Q[g.a], rnd = mulberry32(hash32(`box|${X.seed}|${YR()}|${g.j}`)), x = R[g.h] - R[g.a] + st.home_edge + (dyn ? slope[g.h] * wh - slope[g.a] * wa : 0), rt = Math.exp(x / (st.pyth_exp || 2.05)), tot = lg * (H.o + A.o), lh = tot * rt / (1 + rt), la = tot / (1 + rt), res = +log[n];
      const def = (a) => 0.85 + 0.15 * Math.exp(-R[a] * 1.5), b = boxScore(H, A, lh, la, res, rnd, acc, [H.q * def(g.a), A.q * def(g.h)]);
      foGame(H, A, mulberry32(hash32(`fo|${X.seed}|${YR()}|${g.j}`)), acc, T, g.h, g.a);
      [[g.h, g.a, 0], [g.a, g.h, 1]].forEach(([me, opp, i]) => {
        const t = T[me], won = i ? res >= 2 : res < 2; t.gp += 1; if (won) t.w += 1; else if (b.ot) t.otl += 1; else t.l += 1;
        t.gf += b.gf[i]; t.ga += b.gf[1 - i]; t.ppg += b.pp[i][0]; t.ppo += b.pp[i][1]; t.pkg += b.pp[1 - i][0]; t.pko += b.pp[1 - i][1]; t.sf += i ? b.sa : b.sh; t.sa += i ? b.sh : b.sa;
        if (inj) { t.mgl = (t.mgl || 0) + (i ? A : H).gone; t.hurt = (t.hurt || 0) + (J.hurt || J.wound)(i ? g.a : g.h, g.d) / 82; }
        t.res.push({ d: g.d, opp, home: !i, gf: b.gf[i], ga: b.gf[1 - i], w: won, ot: b.ot, so: b.so });
      });
    } };
    const finish = () => {
    Object.keys(S).forEach((id) => { const p = PBY[id]; if (!p || p.grp === "G") return; const real = YR() === 2026 && p.gp > 0 ? p.gp : 0, z = S[id], more = z.gp - real; if (more > 0) { const r = mulberry32(hash32(`sog|${X.seed}|${YR()}|${id}`)), extra = z.g - (real ? p.g || 0 : 0), m = more * (0.5 + rateOf(p).g / 82 / 0.14); z.sog += Math.max(extra, Math.round(m + Math.sqrt(m) * normal(hash32(`sg|${X.seed}|${id}|${z.gp}`)))); } });
    let WP = null;
    const poDress = (a, d, sg) => {                 // your playoff lines (set between rounds, or between games: sg), without the injured
      const ps = a === X.team ? poSigns(X) : [], WW = ps.length ? WP || (WP = gmWorld({ moves: all.concat(ps) })) : W, seg = sg != null ? sg : sd.length + 1;      // men signed for the playoffs (rule 22) dress from the game they signed before
      const hurt = new Set(inj ? rostersOf(WW)[a].filter((p) => hurtAt(X, p, d)).map(idOf) : []), out2 = new Set([...hurt, ...ps.filter((m) => m.at > seg + 1e-9).map((m) => m.p)]), q = squad(a, WW, mineL(linesNow(X, WW, seg, out2).L));
      q.gone = rostersOf(WW)[a].filter((p) => hurt.has(p.id) && !p.farm).length; q.o = 1 + 0.6 * (q.off / mo - 1); q.q = 0.215 * (0.45 + 0.55 * q.pp / mp); return q;
    };
    Object.assign(out, { W, R, Q, poDress, dress: inj ? dress : (a) => Q[a], adj: (a, d) => (dyn ? R[a] + slope[a] * J.wound(a, d) : R[a]) });
    return out;
    };
    return { feed, close, finish, pf, out };
  }
  // the playoffs game by game: each series already has its winner
  function playoffsOf(X, run) {
    if (run.po) return run.po;
    const br = run.R && run.R.detail.br, names = run.R.names, z = statsOf(X, run);
    if (!br || !z) return null;
    if (!z.Q[names[0]]) return null;
    // stats and your lines' results kept game by game (round r, game g), so they can be shown as far as you've revealed (David, Dec 24)
    const GB = [0, [], [], [], []], LB = [0, [], [], [], []]; let now = null, lnow = null;
    const acc = { S: (id) => now[id] || (now[id] = blank(PBY[id])), ln: (ids, k) => { if (!ids || !ids.every(Boolean)) return; const key = lineKey(ids), q = lnow[key] || (lnow[key] = [0, 0, 0]); q[k === 2 ? 0 : k ? 1 : 2] += 1; } }, C = [1, 4, 10, 20], series = br.map(([r, div, a, b, w], i) => {
      const A = names[a], B = names[b], win = names[w], rnd = mulberry32(hash32(`po|${X.seed}|${YR()}|${i}`)), day = injOn(X) ? spanOf().last + [5, 19, 33, 47][r - 1] : 0, x = z.adj(A, day) - z.adj(B, day), pl = X.pofx && Object.keys(X.pofx).some((k) => +k <= r), dr = (a) => (pl && a === X.team ? z.poDress(a, day) : z.dress(a, day)), QQ = { [A]: dr(A), [B]: dr(B) }, pA = 1 / (1 + Math.exp(-x)), p = win === A ? pA : 1 - pA;
      const pr = [0, 1, 2, 3].map((k) => C[k] * Math.pow(1 - p, k)), u = rnd() * pr.reduce((q, v) => q + v, 0); let k = 0, c = 0; for (; k < 3; k++) { c += pr[k]; if (u <= c) break; }
      let seq = [...Array(3).fill(1), ...Array(k).fill(0)]; for (let j = seq.length - 1; j > 0; j--) { const m = Math.floor(rnd() * (j + 1)); [seq[j], seq[m]] = [seq[m], seq[j]]; } seq.push(1);
      const gsr = run.R.detail.gs && run.R.detail.gs[r], meIn = gsr && (names[gsr.me] === A || names[gsr.me] === B);
      if (meIn) seq = gsr.seq.map((x) => (names[gsr.me] === win ? x : 1 - x));      // your series, as it was played game by game
      const myQ = {}, qOf = (tm, g) => (meIn && tm === X.team ? myQ[g] || (myQ[g] = z.poDress(tm, day, poSeg(r, g + 1))) : QQ[tm]);
      const games = seq.map((won, g) => {
        now = GB[r][g] || (GB[r][g] = {}); lnow = LB[r][g] || (LB[r][g] = {});
        const homeA = [0, 1, 4, 6].includes(g), H = homeA ? A : B, V = homeA ? B : A, hw = (won ? win : win === A ? B : A) === H, edge = homeA ? x : -x, rt = Math.exp((edge + D.settings.home_edge) / 2.05), tot = z.lg * 0.94 * (qOf(H, g).o + qOf(V, g).o), q = boxScore(qOf(H, g), qOf(V, g), tot * rt / (1 + rt), tot / (1 + rt), (hw ? 0 : 2) + (rnd() < 0.2 ? 1 : 0), rnd, acc, [qOf(H, g).q, qOf(V, g).q]);
        foGame(qOf(H, g), qOf(V, g), mulberry32(hash32(`pofo|${X.seed}|${YR()}|${i}|${g}`)), { S: acc.S }, { [H]: {}, [V]: {} }, H, V);
        if (q.so) { q.so = false; }                                        // no shootouts in the playoffs
        return { home: H, away: V, gf: q.gf, ot: q.ot };
      });
      return { r, div, a: A, b: B, w: win, n: [games.filter((g) => (g.gf[0] > g.gf[1] ? g.home : g.away) === A).length, games.filter((g) => (g.gf[0] > g.gf[1] ? g.home : g.away) === B).length], games };
    });
    const merge = (list) => { const S = {}; list.forEach((x) => x && Object.entries(x).forEach(([id, q]) => { const o = S[id]; if (!o) { S[id] = { ...q }; return; } Object.keys(q).forEach((k) => { if (typeof q[k] === "number") o[k] = (o[k] || 0) + q[k]; }); })); return S; };
    const RS = [0, 1, 2, 3, 4].map((r) => (r ? merge(GB[r]) : {})), upTo = [0, 1, 2, 3, 4].map((n) => merge(RS.slice(1, n + 1)));
    const thru = (r, g) => merge(RS.slice(1, r).concat(GB[r].slice(0, g))), lnThru = (r, g) => { const out = {}; [1, 2, 3, 4].forEach((k) => (LB[k] || []).slice(0, k < r ? 7 : k === r ? g : 0).forEach((x) => x && Object.entries(x).forEach(([key, q]) => { const o = out[key] || (out[key] = [0, 0, 0]); o[0] += q[0]; o[1] += q[1]; o[2] += q[2]; }))); return out; };
    Object.defineProperty(run, "po", { value: { series, S: upTo[4], upTo, thru, lnThru }, configurable: true, enumerable: false });
    return run.po;
  }
  // a traded player's season team by team: [[team, line], ...] with lines as in the career tables, or null
  function splitRows(z, id, teamNow, g) {
    const l = z && z.split && z.split[id], q = z && z.S[id]; if (!l || !q) return null;
    const k = g ? ["gp", "w", "l", "otl", "ga", "sa", "so"] : ["gp", "g", "a", "pm"], out = []; let prev = null;
    l.concat([[teamNow, q]]).forEach(([tm, x]) => { const v = k.map((f) => (x[f] || 0) - (prev ? prev[f] || 0 : 0)); prev = x; if (v[0] > 0) out.push([tm, ...v]); });
    return out.length > 1 ? out : null;
  }
  // each player's line for the season, kept on his page in later seasons
  function gameLines(S) {
    const z = S.run && S.run.log !== undefined ? statsOf(S.g, S.run) : null, out = {}, y = YR(), P = z ? playoffsOf(S.g, S.run) : null, PS = P ? P.upTo[4] : {};
    if (z) out.split = {};
    if (z) Object.entries(z.split || {}).forEach(([id]) => { const p = PBY[id]; if (p) { const r = splitRows(z, id, S.run.W.teamOf[p.id] || p.team, p.grp === "G"); if (r) out.split[id] = r; } });
    if (z) Object.entries(z.S).forEach(([id, q]) => { const p = PBY[id]; if (p && q.gp) out[id] = p.grp === "G" ? [y, S.run.W.teamOf[p.id] || p.team, q.gp, q.w, q.sa ? Math.round(1000 * (1 - q.ga / q.sa)) : 0] : [y, S.run.W.teamOf[p.id] || p.team, q.gp, q.g, q.a, q.pm]; if (!out[id]) return; const o = PS[id], g = p.grp === "G"; if (g) out[id].push(o && o.gp ? [o.gp, o.w, o.l, 0, o.ga, o.sa, o.so] : 0, q.l, q.otl, q.so); else if (o && o.gp) out[id].push([o.gp, o.g, o.a, o.pm]); });
    if (z && (D.rv >= 22 || poSigns(S.g).length)) Object.entries(PS).forEach(([id, o]) => { const p = PBY[id]; if (!p || out[id] || !o.gp) return; const tm = (poSigns(S.g).find((m) => m.p === +id) || {}).t || S.run.W.teamOf[p.id] || p.team;      // played only in the playoffs (signed for them, or up from the minors): rule 22 keeps his line
      out[id] = p.grp === "G" ? [y, tm, 0, 0, 0, [o.gp, o.w, o.l, 0, o.ga, o.sa, o.so], 0, 0, 0] : [y, tm, 0, 0, 0, 0, [o.gp, o.g, o.a, o.pm]]; });
    return out;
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
  const goneTo = (S, p) => { const l = D.teams.map((x) => x.team).filter((a) => a !== S.t); return l[hash32(`lost|${S.g.seed}|${p.id}`) % l.length]; };      // where a prospect you didn't sign ends up
  function nextWorld(S, M, C, flat) {                // flat: as things stand this summer, before anyone develops (the summer trade builder)
    const W = S.W, d = S.R.detail, names = S.R.names, y1 = S.y1, kc = PL.meta.contracts || {}, k = kc.k_share || 0.023, now = nowOf(), older = MID() ? (D.rv >= 3 ? 0.78 : 0.85) : 1, at = {}, deal = {}, retired = [];
    // games begun before the goalie weight (December 19, 2026) take it from their next summer: goalies' projections and
    // strength count 0.3, prices stay what the market pays (see GC)
    const gcv = D.rv >= 4 && GC() === 1 ? 0.3 : 1, gcN = GC() * gcv;
    // salary your team or others still owe on players traded with money kept, after next season
    const owed = {}, owe = (a, y, v) => { (owed[a] = owed[a] || {})[y] = (owed[a][y] || 0) + v; };
    const disc = (v) => v.reduce((a, x, n) => a + (x || 0) * Math.pow(0.9, n), 0), kf = kc.keep_fit, stayW = (v) => (kf ? Math.min(0.9, Math.max(0.3, 1 / (1 + Math.exp(-(kf.a + kf.b10 * v / 10))))) : 0.5);
    // the lineup and one spare make the 23-man roster; the rest start in the minors
    Object.entries(C.T).forEach(([a, x]) => { const up = new Set(lineupOf(x.ros, S)), more = x.ros.filter((r) => !up.has(r)).sort((p, q) => S.next(q.p) - S.next(p.p)); more.slice(0, Math.max(0, 23 - up.size)).forEach((r) => up.add(r)); x.ros.forEach((r) => { if (r.pick) up.add(r); }); x.ros.forEach((r) => { at[r.p.id] = { t: a, hit: r.hit, up: up.has(r), y: r.y || 0, rook: !!r.rook, cut: r.cut || 0, by: r.by, cl: r.cl, nt: r.nt }; }); });
    M.log.forEach((x) => { deal[x.p] = x.cl ? { aav: x.aav, y: x.y, cl: x.cl } : { aav: x.aav, y: x.y }; });
    const players = [], out = new Set(flat ? [] : mktLeft(M).filter((p) => ageNext(p) < 38).sort((a, b) => S.next(b) - S.next(a)).slice(0, 30).map((p) => p.id)), drafted = !S.draft.clock, lines = gameLines(S), form = flat ? {} : formOf(S);
    PL.players.concat(S.draft.map((x) => x.p), S.udfa).forEach((p) => {
      const here = at[p.id], sg = W.signed[p.id], loose = !here && !flat && out.has(p.id), age = Math.round((p.age + older) * 10) / 10, s0 = p.s.slice(1), soon = ((s0[0] || 0) + (s0[1] || 0) + (s0[2] || 0)) / 3;
      const kid = !here && !sg && p.status !== "roster" && p.status !== "fa" && !p.farm && p.cgp < 82 && age < 25 && !(age >= 22 && soon < 0.08);
      if (!here && !kid && !loose) { if (p.cgp >= 600 && age >= 33) retired.push(p); return; }                              // no contract: retired, or playing in another league
      const f = flat ? 1 : develop(p, s0, age, M.seed, form[p.id]), keep = !flat && prgOn(S.g) && here ? (D.rv >= 5 ? 0.7 * pgOf(S.g, p.id, stopDays().length + 1) / RP1[p.grp] : carryOf(S.g, p, stopDays().length + 1)) : 0, gk = p.grp === "G" ? gcv : 1, s = s0.length ? s0.map((v, n) => Math.max(0, (v * f + keep * Math.pow(0.9, n)) * gk)) : [0], q = { ...p };
      TRIM.forEach((x) => delete q[x]);
      if (!q.hand) { const h = handOf(p); q.hand = h.hand; if (h.alt) q.alt = h.alt; }
      if (kid && !flat && q.aav == null && !q.sgd) {              // signed by you, or by the teams whose rights were running out; or gone to another team
        const ly = lastYear(p); if (S.lost.has(p.id) || (S.g.sgn || {})[p.id] || (ly && ly <= y1 && (W.teamOf[p.id] || p.team) !== S.t)) q.sgd = 1;
      } else if (kid && flat && (S.g.sgn || {})[p.id]) q.sgd = 1;
      delete q.x19; if (!flat && (S.g.x19 || {})[y1] === p.id && (W.teamOf[p.id] || p.team) === S.t) q.x19 = y1;      // your 19-year-old exception for next season
      if (q.c0 == null) q.c0 = p.cgp - (YR() === 2026 ? p.gp : 0);
      if (!flat && q.exp0 === undefined) q.exp0 = p.exp || 0;      // the summer his real deal ends: a later one was signed in your game
      if (!flat && p.grp !== "G") { const st = p.sty !== undefined ? p.sty : realSty(p); q.sty = st ? { t: st.t, why: st.why, tags: st.tags, y: st.y || YR() } : 0; }
      if (!flat && p.grp != null) { const tr = p.trt !== undefined ? p.trt : YR() === 2026 ? realTraits(p) : []; q.trt = tr.length ? tr : 0; }      // traits from his real season, kept      // his type from real NHL play, kept (later bundles carry no real games)
      const gx = rateOf(p), gain = grow(p, soon * f) / grow(p, soon), hs = (p.hs || []).concat(lines[p.id] ? [lines[p.id]] : []), sp = lines.split && lines.split[p.id];
      Object.assign(q, { gx: [Math.round(gx.g * gain * 10) / 10, Math.round(gx.a * gain * 10) / 10, gx.pp, gx.pk], hs: hs.length ? hs.slice(-8) : undefined, ls: undefined });
      if (sp || p.hsx) { const x = { ...(p.hsx || {}) }; if (sp) x[YR()] = sp; Object.keys(x).map(Number).sort((a, b) => b - a).slice(8).forEach((y) => { delete x[y]; }); q.hsx = x; }
      Object.assign(q, { team: loose ? "" : here ? here.t : W.teamOf[p.id] || p.team, ...(S.lost.has(p.id) ? { team: goneTo(S, p) } : {}), last_team: loose ? W.teamOf[p.id] || p.team : undefined, status: loose ? "fa" : here && here.up ? "roster" : here ? "other" : "prospect", farm: !!here && !here.up, age, gp: here && here.up ? 82 : 0, cgp: p.cgp + (here ? (here.up ? 60 : 20) : 0), s, pvalue: disc(s), dv: Math.round((soon * (f - 1) + keep * 0.9) * 100) / 100, da: MID() ? undefined : Math.round((soon - ((p.s[0] || 0) + (p.s[1] || 0) + (p.s[2] || 0)) / 3) * 100) / 100, fm: form[p.id] ? [form[p.id].got, form[p.id].ex, Math.round(form[p.id].z * 10) / 10] : undefined, next_aav: null, rp: null });
      const fair = (n) => fairPctAt({ s: [0].concat(s), grp: p.grp, age, gc: gcN }, n + 1);
      if (loose) {
        q.rp = Math.max(-4, S.next(p) * gk + RP1[p.grp] * (s[0] - (s0[0] || 0) * gk));
        Object.assign(q, { aav: null, aav_est: false, elc: false, yl: 0, exp: null, ext: null, fa: "UFA", cs: [], ctlf: 1, fair: fair(0) * capIn(y1) });
      } else if (here) {
        q.rp = Math.max(-4, S.next(p) * gk + RP1[p.grp] * (s[0] - (s0[0] || 0) * gk));
        let nd = deal[p.id];
        const sl = !nd && sg && D.rv >= 22 && sg.el && sg.col && slideOk(p) && nhlGp(lines[p.id], p) < 10;      // rule 22: his entry-level deal slides (slideOk)
        if (!nd && sg) { const aav = sg.y > 1 || sl ? sg.aav : S.stayAsk(p); nd = sl ? { aav, y: sg.y, elc: true } : { aav, y: sg.y > 1 ? sg.y - 1 : termFor(aav, ageNext(p), S), elc: !!sg.el && sg.y > 1 }; }
        if (!nd && here.y) nd = { aav: here.hit, y: here.y, elc: here.rook, cl: here.cl };
        if (!nd && p.exp === y1 && !p.ext) { const aav = S.stayAsk(p); nd = { aav, y: termFor(aav, ageNext(p), S) }; }                          // re-signed this summer
        if (nd) Object.assign(q, { aav: nd.aav, aav_est: false, elc: !!nd.elc, yl: nd.y, exp: y1 + nd.y, ext: null, fa: nd.elc ? "RFA" : null, ucl: nd.cl ? [...nd.cl, y1 + nd.y] : undefined });
        else if (p.ext && p.exp <= y1) Object.assign(q, { aav: p.ext[0] != null ? p.ext[0] : here.hit, aav_est: p.ext[0] == null, elc: false, yl: p.ext[1], exp: p.ext[2], ext: null, fa: null, ucl: p.exg && p.ext[3] ? [...p.ext[3], p.ext[2]] : undefined });        // the clause you gave him (ucl: [kind, list, first, last season, the deal's end])
        else if (!p.exp) Object.assign(q, { aav: here.hit, aav_est: true, yl: 1, exp: y1 + 1, fa: null });         // length not found: taken to end a year from now
        else Object.assign(q, { yl: Math.max(1, p.yl - 1), aav: here.hit });
        if (here.cut && q.exp && (nd || (p.ext && p.exp <= y1))) q.aav = q.aav * (1 - here.cut);                     // part of a new deal kept by the team that traded him
        if (here.by) here.by.forEach(([a, v]) => { for (let y = y1 + 1; y < q.exp; y++) owe(a, y, v); });
        q.ntu = here.nt ? y1 + 1 : undefined;                // matched an offer sheet this summer: no trades until next summer
        if (!q.fa) q.fa = FA12() ? faRule(p, q.exp) : p.age + (q.exp - now) >= 27 ? "UFA" : "RFA";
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
      if (!flat) q.vh = (p.vh || (Number.isFinite(p.value) && !(p.draft && p.draft[0] === y1) ? [[YR(), Math.round(p.value * 10) / 10]] : [])).concat([[y1, Math.round(v * 10) / 10]]).slice(-8);
      if (!flat && !lines[p.id] && p.s && (kid || p.farm || p.status === "prospect" || (here && !here.up)) && age < 27 && !(p.draft && p.draft[0] === y1) && !S.udfa.includes(p)) {
        const sg2 = p.aav != null || p.sgd || !!(S.g.sgn || {})[p.id], m = (mTot(p) + s.slice(0, 10).reduce((a, x) => a + (x || 0), 0)) / 2, x = msNow(S.g, p, sg2, 1, m);
        if (x && x.gp) q.ms = (p.ms || []).concat([p.grp === "G" ? [YR(), x.t, x.gp, x.w, x.l, x.otl, x.ga != null ? x.ga : null, x.sa != null ? x.sa : null, x.so, x.sv != null ? Math.round(x.sv * 1000) : null] : [YR(), x.t, x.gp, x.g, x.a]]).slice(-6);
      } else if (p.dl && p.draft && p.draft[0] === y1 && !p.ms) q.ms = [p.dl];          // this summer's draftee: his draft-year season
      if (!flat && p.s && !(p.draft && p.draft[0] === y1 && !p.cgp) && !S.udfa.includes(p)) {      // the summer progression report (David, Dec 24): his rating at the end of last season and now, how his summer went, how his season went
        const nhl = p.rp != null && p.status !== "prospect", r0 = nhl ? rpOf(p) + (prgOn(S.g) ? progAt(S.g, p, spanOf().last) : 0) : kidRp(p), r1 = q.rp != null ? q.rp : kidRp(q), fz = form[p.id];
        q.pr = [Math.round(r0 * 10) / 10, Math.round(r1 * 10) / 10, Math.round(f * 100) / 100, fz ? Math.round((fz.zs != null ? fz.zs : fz.z) * 10) / 10 : null, YR()];
      }
      players.push(q);
    });
    // picks: next June's draft is now the coming one, and every team gets its own picks a year further out
    const top = {}; D.picks.forEach((r) => { const kk = pickKey(r); if (!top[kk] || r.prob > top[kk].prob) top[kk] = r; });
    const pkn = D.rv >= 9 && D.rules ? { ...(D.pkn || {}), [y1]: knownOf(S.run) } : D.pkn, so = D.rv >= 9 && D.rules ? ruleOwners(pkn, S.g.seed) : null;
    const held = so ? Object.values(top).flatMap((r) => { const k = pickKey(r), o = so[k]; if (W.pickOwner[k]) return [{ ...r, owner: W.pickOwner[k], prob: 1, note: "" }]; if (o === null) return D.picks.filter((x) => pickKey(x) === k).map((x) => ({ ...x, cond: 1 })); const w = o && D.picks.find((x) => pickKey(x) === k && x.owner === o); return [{ ...r, owner: o || r.owner, prob: 1, value: w ? w.value_if_owned || w.value : r.value, note: "" }]; })
      : Object.values(top).map((r) => ({ ...r, owner: W.pickOwner[pickKey(r)] || r.owner, prob: 1, note: "" }));
    const picks = held.filter((r) => r.year > y1).map((r) => ({ ...r, value: r.value / 0.9 })), avg = {};
    picks.filter((r) => r.year === y1 + 2).forEach((r) => { const a = avg[r.round] = avg[r.round] || [0, 0, 0]; a[0] += r.value * 0.9; a[1] += r.avg_overall; a[2] += 1; });
    D.teams.forEach((x) => { for (let r = 1; r <= 7; r++) { const a = avg[r]; if (a) picks.push({ year: y1 + 3, round: r, original: x.team, owner: x.team, prob: 1, value: a[0] / a[2], avg_overall: a[1] / a[2], traded: false, note: "" }); } });
    S.sm.forEach((m) => { if (m.type === "buyout") for (let y = y1 + 1; y < y1 + m.yrs; y++) owe(S.t, y, m.hit); });
    Object.entries(D.owed || {}).forEach(([a, o]) => Object.entries(o).forEach(([y, v]) => { if (+y > y1) owe(a, y, v); }));
    Object.entries(W.retained).forEach(([id, r]) => { const p = PBY[id]; for (let y = y1 + 1; p && y < p.exp; y++) owe(r.by, y, p.aav * r.pct / 100); });
    let gf = 0, gp = 0; D.teams.forEach((x) => { gf += x.gf; gp += x.gp; });
    const str = Object.fromEntries(D.teams.map((x) => [x.team, 0])), by = {};
    players.forEach((q) => { if (q.status !== "prospect" && q.status !== "fa") (by[q.team + q.grp] = by[q.team + q.grp] || []).push(q.rp); });
    D.teams.forEach((x) => Object.keys(LINEUP).forEach((gr) => { str[x.team] += (by[x.team + gr] || []).sort((a, b) => b - a).slice(0, LINEUP[gr]).reduce((a, v) => a + v, 0); }));
    const mean = Object.values(str).reduce((a, v) => a + v, 0) / names.length;
    // real teams spend nearly all of the cap: when the league as a whole has left room unused, next summer's prices rise
    const paid = Object.values(C.T).reduce((a, x) => a + x.cap, 0) / names.length / S.capN, heat = Math.min(1.25, Math.max(1, (D.heat || 1) + 0.6 * (0.94 - paid)));
    if (flat && !drafted) {                         // picks still to be made in this summer's draft
      const done = new Set(S.draft.map((x) => `${y1}-${x.round}-${x.orig}`));
      S.draft.order.forEach((o) => { const key = `${y1}-${o.round}-${o.orig}`; if (!done.has(key)) picks.push({ year: y1, round: o.round, original: o.orig, owner: o.team, prob: 1, value: D.curve[Math.min(224, o.no) - 1].trade[0], avg_overall: o.no, traded: o.team !== o.orig, note: "", no: o.no }); });
    }
    const d2 = { ...D, rv: D.rv >= 4 && !flat ? RV_NOW : D.rv, pkn, year: y1, proj: 1, heat, lgGoals: D.lgGoals || gf / Math.max(1, gp), picks, timing: { ...D.timing, first_draft: flat && !drafted ? y1 : y1 + 1 }, sim: flat ? { games: [], days: [], rw: {}, day0: `${y1}-07-01` } : calendar(y1), dead: {}, owed, retired: retired.sort((a, b) => b.cgp - a.cgp).map((p) => p.name), capRoom: Object.fromEntries(Object.entries(C.T).map(([a, x]) => [a, S.capN - x.cap])),
      teams: D.teams.map((x) => ({ ...x, gp: 0, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0 })) };
    const tst = Object.fromEntries(Object.entries(str).map(([a, v]) => [a, { roster_gd82: v - mean }]));
    const pl2 = { meta: { ...PL.meta, season_share_played: 0, ...(gcv !== 1 ? { goalie_credit: gcN } : {}) }, players };
    if (flat) {                                     // no season to simulate: team types from roster strength alone
      const v = Object.values(str), sd = Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / v.length) || 1;
      d2.teams.forEach((x) => { x.playoff_prob = 1 / (1 + Math.exp(-1.5 * (str[x.team] - mean) / sd)); });
      return { D: d2, PL: pl2, TST: tst };
    }
    // preseason: playoff odds, and what each team's next picks are worth from where it should finish
    const pre = within(bundle(d2, pl2, tst, null), () => seasonSim(teamRatings({}), 1500, M.seed + y1 + 1, { hist: true }));
    d2.teams.forEach((x, i) => { x.playoff_prob = pre.made[i]; x.proj_pts = pre.pts[i]; });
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
    w.D.stops = seasonsOf(g)[n - 1].b === 2 ? STOPS : null;
    FZ.bs[n] = bundle(w.D, w.PL, w.TST, null);
    const rec = { id: FZ.id, ...w };
    idb("readwrite", (s) => s.put(rec, keyOf(rec.id, bKey(n))));
  }

  const ROUND_TXT = ["Missed the playoffs", "Lost in round 1", "Lost in round 2", "Lost in the conference final", "Lost in the Stanley Cup Final", "Won the Stanley Cup!"];
  const sgn = (v) => (v > 0 ? "+" : "") + fmt1(v);
  /* ================= Your game: needs, grades and the review ================= */
  const gmp = (p) => `<a href="#/gm/p/${p.id}">${esc(p.name)}</a>`;
  const lastName = (p) => { if (!p) return "Call-up"; const x = p.name.split(" "); return x.length > 1 ? x.slice(1).join(" ") : p.name; };
  const letterOf = (r) => GRADES.find(([x]) => r >= x)[1];
  const badge = (l, cls = "") => `<span class="gr g${l.replace("+", "p")} ${cls}">${l}</span>`;
  const rankIn = (vals, v, low) => vals.filter((x) => (low ? x < v - 1e-9 : x > v + 1e-9)).length + 1;
  const rank32 = (r) => `<span class="rk ${r <= 10 ? "hi" : r >= 22 ? "lo" : ""}">${ordinal(r)}</span>`;
  const myMode = (g, odds) => g.dir || modeAt(odds);                                                   // the direction you chose, or the one your odds suggest

  /* ---- What a team has and lacks ----
     Each part of the lineup is the players' expected goals per 82 games, ranked
     against the same part on the other 31 teams; prospects and picks by trade value. */
  const PARTS = [["top6", "Top two lines", "F"], ["bot6", "Bottom two lines", "F"], ["c", "Top two centres", "F"], ["top4", "Top four defence", "D"], ["pair3", "Third pair", "D"], ["g", "Starting goalie", "G"], ["g2", "Backup goalie", "G"]];
  function partsFrom(L) {
    const r = (id) => (id && PBY[id] ? rpLive(PBY[id]) : 0), sum = (ids) => ids.reduce((a, id) => a + r(id), 0);
    return { top6: sum(L.F[0].concat(L.F[1])), bot6: sum(L.F[2].concat(L.F[3])), c: sum([L.F[0][1], L.F[1][1]]), top4: sum(L.D[0].concat(L.D[1])), pair3: sum(L.D[2]), g: r(L.G[0]), g2: r(L.G[1]) };
  }
  let PT = { key: "" };
  function partsAll(X, W, pos, S) {                 // S: a summer's rosters (next season), instead of the season's
    const key = `${D.generated_utc}|${YR()}|${X.seed}|${pos}|${Object.keys(W.teamOf).length}|${JSON.stringify(W.teamOf).length}|${hash32(JSON.stringify(X.ln || 0))}|${!!S}|${injOn(X) ? 1 : 0}${hidden(X) ? 1 : 0}|${hash32(JSON.stringify(W.pickOwner) + JSON.stringify(W.teamOf))}`;
    if (PT.key === key && PT.D === D) return PT.v;
    const L = {}, parts = {}, pros = {}, picks = {}, age = {};
    const top = {}; D.picks.forEach((r) => { const k = pickKey(r); if (!top[k] || r.prob > top[k].prob) top[k] = r; });
    D.teams.forEach((x) => { picks[x.team] = 0; pros[x.team] = []; });
    const out = outAt(X, pos), long = out.size ? outAt(X, pos, 21) : out;             // lines: whoever's fit today; strengths: a man back within three weeks still counts
    Object.entries(top).forEach(([k, r]) => { const o = W.pickOwner[k] || r.owner; if (picks[o] != null) picks[o] += r.value; });
    PL.players.forEach((p) => { if (p.status === "prospect" && p.value > 0) { const a = W.teamOf[p.id] || p.team; if (pros[a]) pros[a].push(p.value); } });
    D.teams.forEach((x) => {
      const a = x.team, ros = rosterIn(W, a);
      L[a] = a === X.team ? linesNow(X, W, pos, out).L : autoLines(a, ros.filter((p) => !out.has(p.id)));
      parts[a] = partsFrom(out.size === long.size ? L[a] : a === X.team ? linesNow(X, W, pos, long).L : autoLines(a, ros.filter((p) => !long.has(p.id))));
      pros[a] = pros[a].sort((p, q) => q - p).slice(0, 10).reduce((s, v) => s + v, 0);
      const on = ros.filter((p) => !p.farm); age[a] = on.reduce((s, p) => s + p.age, 0) / Math.max(1, on.length);
    });
    const names = D.teams.map((x) => x.team), rank = {};
    names.forEach((a) => { rank[a] = {}; PARTS.forEach(([k]) => { rank[a][k] = rankIn(names.map((b) => parts[b][k]), parts[a][k]); }); rank[a].pros = rankIn(names.map((b) => pros[b]), pros[a]); rank[a].picks = rankIn(names.map((b) => picks[b]), picks[a]); rank[a].age = rankIn(names.map((b) => age[b]), age[a], true); });
    const tot = Object.fromEntries(names.map((a) => [a, ["top6", "bot6", "top4", "pair3", "g"].reduce((s, k) => s + parts[a][k], 0)]));
    names.forEach((a) => { rank[a].all = rankIn(names.map((b) => tot[b]), tot[a]); });
    PT = { key, D, v: { L, parts, pros, picks, age, rank, tot } };
    return PT.v;
  }
  // how far each part is from a top-ten team's, biggest gap first
  function gapsOf(V, t) {
    const names = Object.keys(V.parts);
    return PARTS.filter(([k]) => k !== "g2" && k !== "c").map(([k, label, grp]) => { const top = names.map((a) => V.parts[a][k]).sort((x, y) => y - x)[9]; return { k, label, grp, gap: top - V.parts[t][k], rank: V.rank[t][k] }; }).sort((a, b) => b.gap - a.gap);
  }
  // players who would fill a gap: better than the man they'd replace, on a team that isn't going anywhere or on an expiring deal, and they fit the cap
  function targetsFor(X, W, V, gap, odds, room) {
    const t = X.team, L = V.L[t], slots = { top6: L.F[0].concat(L.F[1]), bot6: L.F[2].concat(L.F[3]), top4: L.D[0].concat(L.D[1]), pair3: L.D[2], g: [L.G[0]] }[gap.k], worst = Math.min(...slots.map((id) => (id ? rpOf(PBY[id]) : 0)));
    const hurtSet = outAt(X, gmNow(X).pos), stars = {}; D.teams.forEach((x) => { stars[x.team] = new Set(rosterIn(W, x.team).sort((a, b) => b.pvalue - a.pvalue).slice(0, 2).map((p) => p.id)); });
    return PL.players.filter((p) => { const a = W.teamOf[p.id] || p.team; return p.status === "roster" && !hurtSet.has(p.id) && p.grp === gap.grp && a !== t && stars[a] && !stars[a].has(p.id) && !icon(p, a) && !kid(p) && p.aav != null && rpOf(p) > worst + (gap.grp === "G" ? 1.5 * GC() : 1); })
      .map((p) => { const a = W.teamOf[p.id] || p.team, gain = rpOf(p) - worst, left = seasonsAfter(p), o = odds[a]; return { p, a, gain, left, s: Math.min(gain, gap.k === "bot6" || gap.k === "pair3" ? 4 : 12) - 0.16 * Math.max(0, p.value) + (o <= 0.25 ? 2 : o <= 0.5 ? 0.6 : -2.5) + (left === 0 ? 1 : 0) - (p.aav > room + 2 ? 2.5 : 0) }; })
      .sort((x, y) => y.s - x.s).slice(0, 4);
  }

  /* ---- Grades ----
     Trades: what you got against what you gave, in the site's trade value, weighted
     for your team's direction that day. Contracts: the cap hit against the fair one over
     the deal. Draft picks: the prospect's rank against the slot. Later, each is graded
     again by what the pieces have done since plus what they're worth now. */
  const DEAL = [[0.4, "A+"], [0.2, "A"], [0.05, "B+"], [-0.05, "B"], [-0.2, "C"], [-0.4, "D"], [-1e9, "F"]], dealLetter = (r) => DEAL.find(([x]) => r >= x)[1];
  // a contract starting `from` seasons from now: share saved (or overpaid) against his fair cap hits, and the same in value
  // adj: $M a season his play this season has added to (or taken off) fair pay
  const seasonAdj = (X, p, pos) => carryOf(X, p, pos) * ((PL.meta.contracts || {}).k_share || 0.023) * capIn(YR() + 1), endAdj = (X, p) => seasonAdj(X, p, stopDays().length + 1);
  function dealOf(p, aav, y, from, adj = 0) {
    const k = (PL.meta.contracts || {}).k_share || 0.023; let fair = 0, v = 0;
    for (let n = 0; n < y; n++) { const cap = capIn(YR() + from + n); let f = fairPctAt(p, from + n) * cap + adj * Math.pow(0.9, n); if (adj) f = Math.max(f, minIn(YR() + from + n)); fair += f; v += Math.pow(0.9, n) * (f - aav) / (k * cap); }
    return { r: (fair - aav * y) / Math.max(1, aav * y), v, cost: aav * y };
  }
  const codeName = (c) => { if (c[0] === "p") { const p = anyPlayer(+c.slice(1)); return p ? p.name : "Player"; } const [y, r, o] = c.slice(1).split("-"), now = D.picks.find((x) => x.no && pickKey(x) === c.slice(1)); return now ? `${y} #${now.no} pick` : `${y} ${roundName(+r)} (${o})`; };
  const nowVal = (c) => { if (c[0] === "p") { const p = PBY[+c.slice(1)]; return p ? p.value : 0; } const k = c.slice(1), r = D.picks.filter((x) => pickKey(x) === k).sort((a, b) => b.prob - a.prob)[0]; return r ? r.value : 0; };
  // the grade of a trade the moment it's made (call inside the data it's made in)
  function tradeGrade(m, t, mode) {
    const me = m.a === t ? "a" : "b", gave = me === "a" ? m.ga : m.gb, got = me === "a" ? m.gb : m.ga, ret = m.ret || {};
    const val = (cs) => cs.map((c) => assetVal(c)[mode] + (ret[c] && PBY[+c.slice(1)] ? retVal(PBY[+c.slice(1)], ret[c], mode) : 0)), gets = packageValue(val(got)), gives = packageValue(val(gave));
    const piece = (c) => ({ c, n: codeName(c), v: Math.round(nowVal(c) * 10) / 10 });
    return { r: gradeR(gets, gives), mode, get: got.map(piece), give: gave.map(piece), with: me === "a" ? m.b : m.a };
  }
  // every move of one season and its summer, graded (inside that season's data)
  function ledgerOf(X, run, S, M) {
    const t = X.team, out = [], y = YR(), date = (at) => (at ? dayText(gmDate(stopDays()[at - 1])) : MID() ? "December" : "Opening day"), trade = (m, when, summer) => {
      const gr = m.gr || tradeGrade(m, t, modeAt(team(t).playoff_prob)); if (!m.gr) m.gr = gr;
      out.push({ y, k: "trade", when, summer, with: gr.with, r: gr.r, L: letterOf(gr.r), mode: gr.mode, get: gr.get.map((p) => ({ ...p, h: t })), give: gr.give.map((p) => ({ ...p, h: gr.with })) });
    };
    X.moves.forEach((m) => {
      if (m.type === "trade") trade(m, date(m.at));
      else if (m.type === "ext" && PBY[m.p]) { const p = PBY[m.p], d = m.r != null ? m : dealOf(p, m.aav, m.y, 1); out.push({ y, k: "keep", when: date(m.at), r: d.r, L: dealLetter(d.r), n: p.name, txt: `${money(m.aav)} × ${m.y}, from next season${m.cl && m.cl[0] ? `, ${clWords(m.cl)}` : ""}`, aav: m.aav, yrs: m.y, get: [{ c: "p" + p.id, n: p.name, v: Math.round(d.v * 10) / 10, h: t, deal: 1 }], give: [] }); }
      else if (m.type === "sign" && !m.el && PBY[m.p]) { const p = PBY[m.p], d = dealOf(p, m.aav, m.y, 0); out.push({ y, k: "sign", when: date(m.at), r: d.r, L: dealLetter(d.r), n: p.name, txt: `${money(m.aav)} × ${m.y}`, aav: m.aav, yrs: m.y, get: [{ c: "p" + p.id, n: p.name, v: Math.round(d.v * 10) / 10, h: t, deal: 1 }], give: [] }); }
    });
    if (!S) return out;
    (X.sm || []).forEach((m) => {
      const when = `Summer ${y + 1}`;
      if (m.type === "trade" || (m.type === "sheet" && m.ok)) trade(m, when, 1);
      else if (m.type === "sheet" && m.in) { const p = PBY[m.p], d = p && dealOf(p, m.aav, m.y, 1, endAdj(X, p)); if (p) out.push({ y, k: "keep", when, summer: 1, r: d.r, L: dealLetter(d.r), n: p.name, txt: `${money(m.aav)} × ${m.y}, matching ${tname(m.t)}'s offer sheet`, aav: m.aav, yrs: m.y, get: [{ c: "p" + p.id, n: p.name, v: Math.round(d.v * 10) / 10, h: t, deal: 1 }], give: [] }); }
      else if (m.type !== "sheet") { const p = PBY[m.p]; if (p) out.push({ y, k: "buyout", when, summer: 1, r: m.r, L: letterOf(m.r), n: p.name, txt: `${money(m.hit)} a season against the cap for ${m.yrs} years instead of ${money(m.was)}`, get: [], give: [{ c: "p" + p.id, n: p.name, v: m.v, h: "" }] }); }
    });
    (X.shed || []).forEach((m) => { const p = PBY[m.p]; if (p) { const v = p.value - (p.s[0] || 0) - ((p.cs || [])[0] || 0), r = gradeR(0, v); out.push({ y, k: "dump", when: `Summer ${y + 1}`, summer: 1, r, L: letterOf(r), n: p.name, txt: `to ${tname(m.to)} for cap room`, with: m.to, get: [], give: [{ c: "p" + p.id, n: p.name, v: Math.round(v * 10) / 10, h: m.to }] }); } });
    if (X.board && !S.draft.clock) S.draft.filter((x) => x.team === t).forEach((x) => { const val = (n) => D.curve[Math.min(224, n) - 1].trade[0], a = val(x.p.rank), b = val(x.no), r = gradeR(a, b) * 1.5; out.push({ y, k: "draft", when: `${S.y1} draft`, summer: 1, r, L: letterOf(r), n: x.p.name, txt: `#${x.no}, ranked ${ordinal(x.p.rank)}`, no: x.no, get: [{ c: "p" + x.p.id, n: x.p.name, v: Math.round(a * 10) / 10, h: t }], give: [], slot: Math.round(b * 10) / 10 }); });
    if (M) {
      S.mineExp.forEach((p) => {
        if ((X.sm || []).some((m) => m.type === "sheet" && m.in && m.p === p.id)) return;
        const dl = (X.deal || {})[p.id], qo = S.quals.has(p.id) && S.T[t].ros.find((r) => r.p.id === p.id), keep = (X.resign[p.id] === "keep" && !S.test.has(p.id)) || qo;
        if (keep) { const aav = qo ? qo.hit : dl ? dl.aav : S.stayAsk(p), n = qo ? 1 : dl ? dl.y : termFor(aav, ageNext(p), S), d = !qo && dl && dl.r != null ? dl : dealOf(p, aav, n, 1, endAdj(X, p)); out.push({ y, k: "keep", when: `Summer ${S.y1}`, summer: 1, r: d.r, L: dealLetter(d.r), n: p.name, txt: `${money(aav)} × ${n}${!qo && dl && dl.cl && dl.cl[0] ? `, ${clWords(dl.cl)}` : ""}`, aav, yrs: n, get: [{ c: "p" + p.id, n: p.name, v: Math.round(d.v * 10) / 10, h: t, deal: 1 }], give: [] }); }
        else { const x = M.log.find((z) => z.p === p.id); if (x && x.t === t) return; if (worth3(p) > 0.6) out.push({ y, k: "walk", when: `Summer ${S.y1}`, summer: 1, r: 0, L: "–", n: p.name, txt: x ? `signed with ${tname(x.t)}: ${money(x.aav)} × ${x.y}` : "left", with: x ? x.t : "", fa: p.fa, w: Math.round(worth3(p) * 10) / 10, get: [], give: x ? [{ c: "p" + p.id, n: p.name, v: 0, h: x.t, deal: 1 }] : [] }); }
      });
      M.log.filter((x) => x.t === t && PBY[x.p]).forEach((x) => { const p = PBY[x.p], d = dealOf(p, x.aav, x.y, 1, endAdj(X, p)); out.push({ y, k: "sign", when: `${MKT_DAYS[x.d] || "September"}, ${S.y1}`, summer: 1, r: d.r, L: dealLetter(d.r), n: p.name, txt: `${money(x.aav)} × ${x.y}${x.cl && x.cl[0] ? `, ${clWords(x.cl)}` : ""}`, aav: x.aav, yrs: x.y, get: [{ c: "p" + p.id, n: p.name, v: Math.round(d.v * 10) / 10, h: t, deal: 1 }], give: [] }); });
    }
    return out;
  }
  // value a piece has given so far plus what it's worth now; for a contract, only what it saved or cost
  const pieceNow = (x) => (x.acc || 0) + (x.live === 0 ? 0 : x.deal ? ((PBY[+x.c.slice(1)] || {}).cs || []).reduce((a, v, n) => a + v * Math.pow(0.9, n), 0) : nowVal(x.c));
  function hindsight(e, age) {                      // age: seasons since
    if (age < 1) return null;
    if (e.k === "trade") { const a = packageValue(e.get.map(pieceNow)), b = packageValue(e.give.map(pieceNow)); return { r: gradeR(a, b), a, b }; }
    if (e.k === "sign" || e.k === "keep") { const v = pieceNow(e.get[0]), k = (PL.meta.contracts || {}).k_share || 0.023, cost = e.aav * e.yrs / (k * capIn(e.y + 1)); return { r: v / Math.max(1, cost), v, deal: 1 }; }
    if (e.k === "walk") { if (!e.give.length) return null; const v = pieceNow(e.give[0]); return { r: -v / (Math.abs(v) + 8), v }; }
    if (e.k === "draft") { const v = pieceNow(e.get[0]), want = e.slot * Math.pow(1.1, Math.max(0, YR() - e.y - 1)); return { r: gradeR(v, want), v, want }; }
    const v = e.give.length ? pieceNow(e.give[0]) : 0; return { r: gradeR(0, v), v };
  }
  const hindLetter = (e, h) => (e.k === "sign" || e.k === "keep" ? dealLetter(h.r) : letterOf(h.r));
  /* Once a season's successor is built, what every piece did that season is added up:
     old = the season just finished, b = the new one's data. Pieces who have moved on stop
     counting (a player traded on counts at what he was worth then). */
  function rollLedger(g, X, run, S, fresh) {        // call inside the old season's data; fresh = this season's entries
    const nb = FZ.bs[(X.n || 1) + 1], times = {}, drafted = {};
    run.all.concat(X.sm || []).forEach((m) => { if (m.type === "trade" || (m.type === "sheet" && m.ok)) m.ga.concat(m.gb).forEach((c) => { times[c] = (times[c] || 0) + 1; }); });
    S.draft.forEach((x) => { drafted[`k${S.y1}-${x.round}-${x.orig}`] = x.p; });
    const roll = (x, e, isNew) => {
      if (x.live === 0) return;
      const again = (times[x.c] || 0) > (isNew && e.k === "trade" ? 1 : 0), end = (v) => { x.acc = (x.acc || 0) + v; x.live = 0; };                    // moved on in another trade?
      if (drafted[x.c]) { const p = drafted[x.c], q = nb.PBY[p.id]; if (again) { end(x.v); return; } x.n += ` → ${p.name}`; x.c = "p" + p.id; if (!q || q.team !== x.h) end(0); return; }
      if (x.c[0] === "k") { const k = x.c.slice(1), r = nb.D.picks.find((z) => pickKey(z) === k); if (!r || r.owner !== x.h) end(again ? nowVal(x.c) : 0); return; }
      const id = +x.c.slice(1), p = PBY[id], q = nb.PBY[id];
      if (e.k === "buyout" && q) x.h = q.team;
      const c0 = (isNew && e.summer) || !p ? 0 : (x.deal ? 0 : p.s[0] || 0) + ((p.cs || [])[0] || 0);
      if (q && q.team === x.h) x.acc = (x.acc || 0) + c0; else end(again && p && !x.deal ? p.value : c0);
    };
    (g.led || []).forEach((e) => e.get.concat(e.give).forEach((x) => roll(x, e, false)));
    fresh.forEach((e) => e.get.concat(e.give).forEach((x) => roll(x, e, true)));
    g.led = (g.led || []).concat(fresh.map((e) => { const o = { ...e }; delete o.slotName; return o; }));
  }

  /* ---- Season snapshots, for the review ---- */
  function totalsOf(W) {                            // everything each team owns, in trade value
    const v = {}; D.teams.forEach((x) => { v[x.team] = 0; });
    PL.players.forEach((p) => { const a = W.teamOf[p.id] || p.team; if (v[a] != null && p.status !== "fa") v[a] += Math.max(p.value, -5); });
    const top = {}; D.picks.forEach((r) => { const k = pickKey(r); if (!top[k] || r.prob > top[k].prob) top[k] = r; });
    Object.entries(top).forEach(([k, r]) => { const o = W.pickOwner[k] || r.owner; if (v[o] != null) v[o] += r.value; });
    return v;
  }
  function snapOf(X, run) {                         // call inside the season's data
    const t = X.team, i = D.teams.findIndex((x) => x.team === t), W0 = gmWorld({ moves: [] }), V = partsAll(X, run.W, stopDays().length, null), val = totalsOf(run.W), v0 = totalsOf(W0), vals = Object.values(val), d = run.R.detail, lastRun = X.seed && leagueRun(X, stopDays().length);
    const out = { y: YR(), pts: Math.round(d.pts[i]), avg: Math.round(run.R.pts[i]), xp: Math.round(projOf(team(t)) || run.R.pts[i]), r: d.made.includes(i) ? d.outRound[i] : 0, rank: V.rank[t], parts: V.parts[t], v0: Math.round(v0[t]), v1: Math.round(val[t]), vr0: rankIn(Object.values(v0), v0[t]), vr1: rankIn(vals, val[t]), age: Math.round(V.age[t] * 10) / 10, room: Math.round((teamCap(t).space - (run.W.capDelta[t] || 0)) * 10) / 10, dlo: lastRun ? Math.round(lastRun.odds[t] * 100) / 100 : null, fx: Math.min(0, ...Object.values(X.fx || {})), dr: Math.round(((run.W.delta[t] || 0)) * 10) / 10 };
    const zz = injOn(X) && statsOf(X, run); if (zz) { const l = D.teams.map((x) => zz.T[x.team]); out.mgl = zz.T[t].mgl || 0; out.mgr = rankIn(l.map((x) => x.mgl || 0), out.mgl); out.ipt = Math.round((zz.T[t].hurt - l.reduce((a, x) => a + (x.hurt || 0), 0) / 32) / 3); }              // games lost, rank, and points won or lost against an average team's injuries
    out.walk = PL.players.filter((p) => (run.W.teamOf[p.id] || p.team) === t && p.status === "roster" && p.exp === YR() + 1 && !p.ext && ufaX(p) && p.value > 1.5).map((p) => ({ id: p.id, n: p.name, v: Math.round(assetVal("p" + p.id).win * 10) / 10 })).sort((a, b) => b.v - a.v).slice(0, 6);
    return out;
  }

  /* ---- Shopping a player, or asking for one ---- */
  function shopList(L, odds, mine, p, rnd, id) {
    const got = [], skip = new Set();
    for (let i = 0; i < 24 && got.length < 3; i++) {
      const x = tradeForFutures(L, odds, rnd, { seller: mine, tgt: -0.06 + 0.1 * rnd(), chip: p, skip });
      if (!x) break;
      const them = x.a, mG = x.modes[1], mT = x.modes[0], side = (cs, m) => packageValue(cs.map((c) => assetVal(c)[m] + (x.ret[c] ? retVal(PBY[+c.slice(1)], x.ret[c], m) : 0)));
      const view = (ga, gb) => ({ give: gb, get: ga, r: [gradeR(side(ga, mG), side(gb, mG)), gradeR(side(gb, mT), side(ga, mT))] });
      skip.add(them); const v = view(x.ga, x.gb);
      got.push({ id: `${id}-${got.length}`, key: v.give.concat(v.get).sort().join(), from: them, ret: x.ret, main: p.id, modes: [mG, mT], ...v, alt: x.alt ? view(x.alt.ga, x.alt.gb) : null, walk: rnd() < 0.25, st: "open", asked: false, shop: 1 });
    }
    return got;
  }
  function shopMore(X, pid, got, id, odds) {        // call inside the league trades are made in
    const t = X.team, code = "p" + pid, p = PBY[pid]; if (got.length >= 2 || !p || p.team !== t || assetVal(code).bal < 0) return got;
    const mG = modeAt(odds[t]), c = { t }, have = new Set(got.map((o) => o.from)); MYDIR = [t, mG];
    try {
      const r = findPackages(code, t, "all", (T, l) => !dealCheck(c, T, l.map((a) => a.kind + a.id), [code]).no.length), l = (r.list || []).filter((x) => !have.has(x.T)).map((x) => [hash32(`call|${id}|${x.T}`), x]).sort((a, b) => a[0] - b[0]).slice(0, 2 - got.length).map((x) => x[1]), val = (cs, m) => packageValue(cs.map((z) => assetVal(z)[m]));
      l.forEach((x) => { const get = x.assets.map((a) => a.kind + a.id); got.push({ id: `${id}-x${got.length}`, key: [code].concat(get).sort().join(), from: x.T, ret: {}, main: pid, modes: [mG, x.mT], give: [code], get, r: [gradeR(val(get, mG), val([code], mG)), gradeR(val([code], x.mT), val(get, x.mT))], alt: null, walk: hash32(`walk|${id}|${x.T}`) % 4 === 0, st: "open", asked: false, shop: 1 }); });
    } finally { MYDIR = null; }
    return got;
  }
  function shopAround(X, pid) {                     // puts calls from up to three teams on this stop's offer list
    const { pos, run, W } = gmNow(X), mine = X.team, p = PBY[pid], rnd = mulberry32(hash32(`shop|${X.seed || D.generated_utc}|${YR()}|${pos}|${pid}`));
    if (pastDl(pos)) return 0;
    let L, odds;
    if (pos === 0) { L = leagueState(W, mine, rnd); odds = Object.fromEntries(D.teams.map((x) => [x.team, x.playoff_prob])); }
    else { const r2 = leagueRun(X, pos, true); L = STATE.get(r2); odds = r2.odds; L = { ...L, T: Object.fromEntries(Object.entries(L.T).map(([a, x]) => [a, { ...x, ros: x.ros.slice(), fut: x.fut.slice() }])), moved: new Set(L.moved) }; X.moves.filter((m) => (m.at || 0) === pos && m.type === "trade").forEach((m) => applyTrade(L, m)); }
    const list = offersAt(X, pos);
    L.moved.delete("p" + pid);
    const got0 = p.status === "prospect" ? [] : shopList(L, odds, mine, p, rnd, `${pos}-s${pid}`), got = D.rv >= 4 ? within(gmBundle(X), () => shopMore(X, pid, got0, `${pos}-s${pid}`, odds)) : got0;
    X.shop = { ...(X.shop || {}), [pos]: ((X.shop || {})[pos] || []).concat(pid) };
    const ok = got.filter((o) => !(pos > 0 && injOn(X) && (o.get || []).concat(o.give || []).some((a) => a[0] === "p" && a !== "p" + pid && PBY[+a.slice(1)] && hurtAt(X, PBY[+a.slice(1)], stopDay(pos))))      // no hurt players in what comes back
      && !(D.rv >= 16 && (!clauseFree(X, o.give || [], o.from) || !clauseFree(X, o.get || [], X.team))));      // nor a team a protected player won't go to
    list.unshift(...ok);
    return ok.length;
  }

  /* ---- Calls in the summer ----
     The same trade engine as during the season, on next season's rosters, cap hits and
     picks: before the draft, when you're on the clock in the first two rounds (teams
     below you wanting to move up), after the draft, and on each day of free agency. */
  const CALLS = { d0: 2, post: 3, m0: 2, m1: 3, m2: 2, m3: 1, m4: 1, m5: 1, m6: 1, m7: 1 };
  const callStage = (X, S) => { const k = X.board && S.draft.clock; return k ? (k.start ? "d0" : k.round <= 2 ? "d" + k.no : null) : X.mkt ? (X.mkt.done ? null : "m" + X.mkt.day) : X.board ? "post" : null; };
  function summerState(X, rnd) {                  // the league as the summer stands (call inside summerBundle)
    const t = X.team, L = leagueState(gmWorld({ moves: [] }), t, rnd), odds = Object.fromEntries(D.teams.map((x) => [x.team, x.playoff_prob])), dir = (X.root || X).dir;
    (X.sm || []).forEach((m) => { if (m.type === "trade") m.ga.concat(m.gb).forEach((c) => L.moved.add(c)); });
    if (X.mkt) L.T[t].space -= Object.values(X.mkt.my).reduce((a, b) => a + b.aav, 0);
    if (dir) odds[t] = { win: 0.8, bal: 0.45, reb: 0.1 }[dir];
    return { L, odds };
  }
  function summerCalls(X, S) {                    // makes a stage's calls once; they stay as made until you move on
    const st = callStage(X, S); if (!st) return null;
    const tag = `${X.seed}|${st}`, have = (X.soff || {})[st]; if (have && have.tag === tag) return have;
    const list = within(summerBundle(X), () => {
      const rnd = mulberry32(hash32("calls|" + tag)), { L, odds } = summerState(X, rnd), picks = st[0] === "d" ? pickCalls(L, odds, X.team, rnd, S, st) : [];
      return picks.concat(CALLS[st] ? makeOffers(L, odds, X.team, rnd, st, CALLS[st]) : []);
    });
    X.soff = { ...(X.soff || {}), [st]: { tag, st, list } };
    ((X.root || X).blk || []).forEach((id) => shopSummer(X, S, id));                  // men on your block are offered around at every stage
    gmSave(X);
    return X.soff[st];
  }
  // swapping draft spots: a team a little behind you pays to move up, or one ahead of you offers to move down
  function pickCalls(L, odds, t, rnd, S, st) {
    const up = S.draft.order.filter((o) => !S.draft.some((x) => x.no === o.no)), mine = up.filter((o) => o.team === t && o.round <= 2)[0], out = []; if (!mine) return out;
    const code = (o) => `k${S.y1}-${o.round}-${o.orig}`, val = (cs, m) => packageValue(cs.map((c) => assetVal(c)[m])), mG = modeAt(odds[t]), mix = (l) => l.map((o) => [rnd(), o]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), my = code(mine);
    const call = (o, give, get, mT) => out.push({ id: `${st}-p${out.length}`, key: give.concat(get).sort().join(), from: o.team, ret: {}, modes: [mG, mT], give, get, r: [gradeR(val(get, mG), val(give, mG)), gradeR(val(give, mT), val(get, mT))], alt: null, walk: rnd() < 0.25, st: "open", asked: false, pick: 1 });
    const extras = (a, skip, cap) => L.T[a].fut.filter((c) => c !== skip && !L.moved.has(c) && assetVal(c).bal >= 0.25 && assetVal(c).bal <= cap && (c[0] === "p" || +c.slice(1, 5) <= S.y1 + 1)).sort((c, d) => assetVal(d).bal - assetVal(c).bal).slice(0, 18);
    if (mine.no > 1 || rnd() < 0.2) for (const o of mix(up.filter((x) => x.team !== t && x.no > mine.no + 1 && x.no <= mine.no + (mine.round === 1 ? 14 : 22)))) {
      if (out.length >= (st === "d0" ? 1 : 2) || rnd() < 0.3) break;
      const mT = modeAt(odds[o.team]), tgt = -0.01 + 0.06 * rnd(), best = bestCombo(extras(o.team, code(o), 0.7 * assetVal(my).bal), 0, (fut) => { if (fut.length > 2) return null; const all = [code(o)].concat(fut), me = gradeR(val(all, mG), assetVal(my)[mG]), them = gradeR(assetVal(my)[mT], val(all, mT)); return me < tgt || me > 0.15 || them < -0.02 ? null : them - 0.03 * fut.length - 0.02 * fut.filter((c) => c[0] === "p").length; });
      if (best) call(o, [my], [code(o)].concat(best.ids), mT);
    }
    if (st === "d0") for (const o of mix(up.filter((x) => x.team !== t && x.no < mine.no && x.no > 3 && x.no >= mine.no - 10))) {
      const mT = modeAt(odds[o.team]), best = bestCombo(extras(t, my, 0.7 * assetVal(code(o)).bal), 0, (fut) => { if (fut.length > 2) return null; const all = [my].concat(fut), me = gradeR(assetVal(code(o))[mG], val(all, mG)), them = gradeR(val(all, mT), assetVal(code(o))[mT]); return them < 0 || me < -0.05 ? null : me - 0.03 * fut.length; });
      if (best) { call(o, [my].concat(best.ids), [code(o)], mT); break; }
    }
    return out;
  }
  function shopSummer(X, S, pid) {                // calls about one player, added to this stage's list
    const box = summerCalls(X, S); if (!box) return 0;
    const got = within(summerBundle(X), () => {
      const p = PBY[pid], rnd = mulberry32(hash32(`shop|${X.seed}|${box.st}|${pid}`)), { L, odds } = summerState(X, rnd); if (!p || p.team !== X.team) return [];
      L.moved.delete("p" + pid);
      const got = p.status === "prospect" ? [] : shopList(L, odds, X.team, p, rnd, `${box.st}-s${pid}`); return D.rv >= 4 ? shopMore(X, pid, got, `${box.st}-s${pid}`, odds) : got;
    });
    const ok = D.rv >= 16 ? got.filter((o) => clauseFree(X, o.give || [], o.from) && clauseFree(X, o.get || [], X.team)) : got;      // only teams a protected player would go to
    box.shop = (box.shop || []).concat(pid); box.list.unshift(...ok);
    return ok.length;
  }

  /* ---- Your summer trades ---- */
  let SB = null;
  const noMkt = () => ({ log: [], ids: [], seed: 1, my: {}, best: {}, done: false });
  function summerBundle(X) {                        // next season's rosters, cap hits and picks as they stand today
    const key = JSON.stringify([X.fz || (X.root || X).fz, X.pre || "", X.seed, X.sm || [], X.resign, X.shed || [], X.dpk || {}, X.dauto || 0, X.dgo || 0, X.mkt ? [X.mkt.day, X.mkt.log.length] : 0, X.elc || 0, X.moves.length, X.deal || 0, X.rq || 0, X.sgn || 0]);
    if (SB && SB.key === key) return SB.b;
    const S = summerOf(X, gmNow(X).run), M = X.mkt || noMkt(), w = nextWorld(S, M, { T: mktTeams(S, M) }, true);
    SB = { key, b: bundle({ ...w.D, gm: w.D.gm != null ? w.D.gm : 0 }, w.PL, w.TST, null) };
    return SB.b;
  }
  function addSummerTrade(X, m) {                   // returns why not, or ""
    const S = summerOf(X, gmNow(X).run), M = X.mkt || noMkt(), T = mktTeams(S, M), on = (a, c) => T[a].ros.find((r) => r.p.id === +c.slice(1)), t = X.team;
    const rights = []; for (const [a, cs] of [[m.a, m.ga], [m.b, m.gb]]) for (const c of cs) if (c[0] === "p" && !on(a, c)) rights.push(c);
    const x = { ...m, rights, d: X.mkt ? X.mkt.day : -1 }, T2 = mktTeams({ ...S, sm: S.sm.concat(x) }, M), o = m.a === t ? m.b : m.a;
    if (T2[o].cap > S.capN + 1e-6 && T2[o].cap > T[o].cap) return `${tname(o)} don't have the cap room: they'd be ${money(T2[o].cap - S.capN)} over.`;
    if (X.mkt && Object.values(X.mkt.my).length && S.capN - T2[t].cap < Object.values(X.mkt.my).reduce((a, b) => a + b.aav, 0)) return "Your standing offers to free agents need that cap room. Withdraw one first.";
    x.gr = within(summerBundle(X), () => tradeGrade(m, t, myMode(X.root || X, team(t).playoff_prob)));
    X.sm = (X.sm || []).concat(x);
    return "";
  }
  /* ================= GM mode: the pages =================
     Everything about your game lives under #/gm; the site's other tabs are always the
     real NHL. */
  let mktView = { grp: "all", all: false };
  const GMT = [["", "Home"], ["team", "My team"], ["needs", "Needs"], ["trades", "Trades"], ["fa", "Free agents"], ["draft", "Draft"], ["league", "League"], ["history", "History"], ["moves", "Moves"], ["find", "Search"]];
  const gmv = { lines: "now", lead: "pts", stand: "div", tteam: "now", mv: "all" };
  const hidden = (X) => !!(X.rev && (X.rev.po < 4 || !X.rev.lot));                                     // playoffs or lottery still to be shown
  function renderGM() {
    setTab("gm"); LIVE = null;
    const g = gmLoad(), live = D.generated_utc, path = decodeURIComponent(location.hash.replace(/^#\/gm\/?/, "").split("?")[0]).split("/");
    if (path[0] === "menu" || !g.team || (!gmv.open && !path[0])) { document.body.classList.remove("ingame"); gmMenu(g, path[1] === "new"); return; }
    gmv.open = 1; document.body.classList.add("ingame");
    if (g.start && !gmData(g)) {                                       // an opening-night game whose data the browser cleared
      app.innerHTML = `<p>Loading your game…</p>`;
      loadStart().then((b) => { g.lost = true; fzTake(g, b); gmSave(g); renderGM(); }).catch(() => { app.innerHTML = `<p>Couldn't load the opening-night data. Check your connection and refresh.</p>`; });
      return;
    }
    if ((g.fz && !gmData(g)) || (!g.fz && (g.seed || g.moves.length))) { g.lost = !!g.fz; fzTake(g); gmSave(g); }       // no frozen copy (cleared by the browser, or a save from before there was one)
    const all = seasonsOf(g), A = all[all.length - 1], P = all.length > 1 ? all[all.length - 2] : null;
    openSeason(g, all.length);
    if (P && P.root && P.n === 2) openSeason(g, 2);                    // the season before is kept too, so you can go back to its summer
    if (P && !(g.hist || []).length) { const x = within(gmData(P), () => lineOf(P)); if (x) g.hist = [x]; }                // games from before the record was kept
    try { within(gmData(A), () => gmPage(g, A, P, live, path)); } catch (e) {       // a page that breaks says so, with what to send, instead of leaving you stuck
      console.error(e);
      const where = String((e && e.stack) || "").split("\n").slice(0, 3).map((l) => l.trim()).join(" · ");
      app.innerHTML = `<div class="card warn"><h2 style="margin-top:0">This page hit an error</h2><p class="small">Your game is saved. <a href="#/gm">Go back to your GM home</a> and keep playing; the other tabs should still work.</p><p class="small">To get it fixed, send Claude a screenshot of this box:</p><p class="small muted" style="word-break:break-word">${esc(location.hash)} · build ${esc(BUILD || "dev")} · ${esc(String((e && e.message) || e))} · ${esc(where)}</p></div>`;
    }
  }
  const gmLabel = () => seasonLabel(YR());
  const stopTitle = (i) => { const days = stopDays(); return i === 0 ? (MID() ? "Today" : "Opening day, " + dayText(gmDate(0), true)) : deadlineDay() === days[i - 1] ? "Deadline day, " + dayText(gmDate(days[i - 1]), true) : dayText(gmDate(days[i - 1]), true); };
  const stopName = (i) => { const days = stopDays(); return deadlineDay() === days[i - 1] ? `deadline day (${dayText(gmDate(days[i - 1]))})` : dayText(gmDate(days[i - 1]), true); };
  const projOf = (x) => (YR() === 2026 || D.proj ? x.proj_pts || 0 : 0);                              // seasons built before December 17, 2026 have no projection of their own
  const stat = (k, v, s) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ""}</div></div>`;
  const recOf = (T) => (!T ? "" : T.none != null ? `${T.none} points` : `${T.w}-${T.l}-${T.otl}`), ptOf = (T) => (T.none != null ? T.none : 2 * T.w + T.otl);
  const segBtns = (key, val, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-gv="${key}:${v}" aria-pressed="${val === v}">${l}</button>`).join("")}</div>`;
  const teamSel = (id, opts, val, first) => `<select class="search" id="${id}"><option value="">${first}</option>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;

  function gmPage(g, A, P, live, path) {
    const t = g.team;
    const now = gmNow(A), c = { g, A, P, live, t, ...now, segs: stopDays().length + 1 };
    HC = c;
    if (!c.over && !A.seed) { A.seed = 1 + Math.floor(Math.random() * 1e9); gmSave(g); }
    if (c.over && !A.board && !A.mkt && !Object.keys(A.dr || {}).length && g.b === 2) { A.board = 1; A.prep = 1; gmSave(g); }
    if (D.start && D.rv === 4 && YR() === 2026 && !c.over && A.tf == null) {           // an opening-night game from before the fix: trades and calls start now
      A.tf = c.pos ? stopDay(c.pos) : 0; if (A.off[c.pos] && !A.off[c.pos].list.length) delete A.off[c.pos]; if (c.pos) within(gmData(A), () => { (g.blk || []).forEach((id) => { if (PBY[id]) shopAround(A, id); }); }); gmSave(g);
    }
    c.phase = !c.over ? "season" : hidden(A) ? "playoffs" : "summer";
    c.z = statsOf(A, c.run); c.me = (c.z && c.z.T[t]) || { gp: c.run ? c.run.gp[D.teams.findIndex((x) => x.team === t)] : 0, none: c.run ? c.run.pts[D.teams.findIndex((x) => x.team === t)] : 0, w: 0, l: 0, otl: 0, res: [] }; c.i = D.teams.findIndex((x) => x.team === t);
    c.odds = c.run ? (c.over ? c.run.R.made[c.i] : c.run.odds[t]) : team(t).playoff_prob; c.mode = myMode(g, c.odds);
    c.room = roomWith(teamCap(t).space - (c.W.capDelta[t] || 0), reliefOf(A, c.W, t, c.pos));
    ownerGoals(c);
    LIVE = c.phase !== "summer" && prgOn(A) && c.pos > 0 ? { X: A, d: Math.min(stopDay(c.pos), spanOf().last) } : null;
    const sub = path[0] || "", pages = { "": gmHome, team: gmTeam, needs: gmNeeds, trades: gmTrades, draft: gmDraft, league: gmLeague, moves: gmMoves, t: gmOther, p: gmPlayer, fa: gmFA, review: gmReview, history: gmHistory, find: gmFind, compare: gmCompare }, page = pages[sub] || gmHome;
    const body = page(c, path);
    const tab = sub === "t" ? "league" : sub === "review" ? "moves" : sub === "compare" ? "find" : sub;
    app.innerHTML = gmHead(c, tab) + body.html + (sub === "" ? newsHtml(c) : "");
    const on = app.querySelector(".gmnav a.on"); if (on) on.parentElement.scrollLeft = Math.max(0, on.offsetLeft - on.parentElement.offsetLeft - (on.parentElement.clientWidth - on.offsetWidth) / 2);
    const nav = app.querySelector(".gmnav"); if (nav) { const fade = () => { nav.classList.toggle("more", nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4); nav.classList.toggle("less", nav.scrollLeft > 4); }; fade(); nav.onscroll = fade; }      // a fade at the edge shows there are more tabs to swipe to
    const sum = [gmLabel(), gmWhen(c), c.me && c.me.gp ? `${recOf(c.me)}, ${ptOf(c.me)} points` : ""]; if (JSON.stringify(g.sum) !== JSON.stringify(sum)) { g.sum = sum; g.t1 = Date.now(); gmSave(g); }
    wireGM(c);
    if (body.wire) within(gmData(A), () => body.wire());
    const nw = document.getElementById("news"); if (nw) { const close = () => { gmv.news = null; nw.remove(); }; document.getElementById("newsok").onclick = close; nw.onclick = (e) => { if (e.target === nw) close(); nw.querySelectorAll("a").forEach((a) => { if (a.contains(e.target)) gmv.news = null; }); }; document.getElementById("newsok").focus(); }
    const key = path.join("/"); if (gmv.at !== key) { if (gmv.at != null) window.scrollTo(0, 0); gmv.at = key; }
  }
  const gmWhen = (c) => (c.phase === "season" ? stopTitle(c.pos) : c.phase === "playoffs" ? "Season over" : c.A.mkt ? (c.A.mkt.done ? "End of summer" : MKT_DAYS[c.A.mkt.day]) : "Summer " + (YR() + 1));
  /* ---- The menu: saved games and new ones ---- */
  const sameDay = (ts) => new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
  function gmMenu(g, isNew) {
    const others = savesLoad(), teams = D.teams.slice().sort((x, y) => cmp(x.name, y.name)), any = g.team || others.length, full = (g.team ? 1 : 0) + others.length >= MAX_SAVES, form = isNew || !any;
    const from = gmv.from || "today", opts = (x) => [x.start ? "from opening night" : x.t0 ? `from ${sameDay(x.t0)}` : "", `injuries ${x.inj ? "on" : "off"}`, `owner goals ${x.own ? "on" : "off"}`].filter(Boolean).join(" · ");
    const card = (x, i) => `<div class="save ${i < 0 ? "main" : ""}"><div class="savet"><b>${esc((D.teams.find((z) => z.team === x.team) || {}).name || x.team)}</b><div class="small">${(x.sum || [seasonLabel(2026 + (x.more || []).length)]).filter(Boolean).map(esc).join(" · ")}</div><div class="small muted">${opts(x)}${x.t1 ? ` · last played ${sameDay(x.t1)}` : ""}</div></div>
        <div class="btnrow"><button class="${i < 0 ? "btn" : "more"}" data-load="${i}">${i < 0 ? "Pick up where you left off" : "Play"}</button>${full ? "" : `<button class="more" data-copy="${i}">Copy</button>`}<button class="more" data-del="${i}">Delete</button></div></div>`;
    const seg = (key, val, l) => `<div class="seg wrap" role="group">${l.map(([v, t]) => `<button data-opt="${key}:${v}" aria-pressed="${String(val) === String(v)}">${t}</button>`).join("")}</div>`, live = new Date(D.standings_as_of || D.generated_utc);
    app.innerHTML = `<h1>GM mode</h1>${any ? "" : `<p class="lede">Run a team. Set your lines, trade with 31 other teams that make their own deals, play through the deadline, the playoffs, the lottery and the draft, sign free agents, and do it again next season. Your games stay in this tab and this browser; the other tabs are always the real NHL.</p>`}
      <details class="card small"><summary><b>How a season works</b></summary><ol class="alist">
        <li><b>Home</b> is where you play on: the season runs to the next stop (about once a month, then deadline day). With injuries on, it also stops when one of your players is hurt for a week or more, and when he's healthy again.</li>
        <li><b>My team</b>: lines (let your coach pick, take the strongest, or set them yourself), power play and penalty kill, call-ups and send-downs, the cap.</li>
        <li><b>Trades</b>: teams send you offers at each stop. Build your own, put players on your block, or let the package finder look. Every player and pick has a trade value, and each team weighs it by whether it's trying to win now or rebuild.</li>
        <li><b>Search</b>: any player by name, type, trait, contract or clause. On a player's page, ☆ puts him on your watch list (it's on Home) and "Compare with others" puts up to four side by side.</li>
        <li><b>After the deadline</b>: the playoffs (round by round or game by game), the lottery and the draft.</li>
        <li><b>Summer</b>: re-sign your players or let them go (you can choose a no-trade clause and pay less), free agency day by day, offer sheets, buyouts, then the next season. It goes on as long as you like.</li>
        <li>Stuck? Every number has an explanation on the Method tab, and a page that breaks tells you what to send to get it fixed.</li></ol></details>
      ${any ? `<div class="card"><h2 style="margin-top:0">${others.length || !g.team ? "Your games" : "Your game"}</h2>${g.team ? card(g, -1) : ""}${others.map(card).join("")}</div>` : ""}
      ${form ? `<div class="card" id="newgame"><h2 style="margin-top:0">New game</h2>${full ? `<p class="small">You have ${MAX_SAVES} saved games, the most this browser keeps. Delete one first.</p>` : `
        <label class="small muted" for="gmt">Your team</label> <select class="search wide" id="gmt"><option value="">Choose a team</option>${teams.map((x) => `<option value="${x.team}" ${gmv.pick === x.team ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <div class="optl">Start from</div>${seg("from", from, [["today", `Today, ${live.toLocaleDateString([], { month: "long", day: "numeric" })}`], ["start", "Opening night, September 29"]])}
        <p class="small muted optp">${from === "start" ? "The whole 2026–27 season, with the rosters, contracts and draft picks of opening night. Nothing that has happened since counts: Dylan Larkin is still in Detroit, and players are rated on what was known before the season." : "The real standings, rosters and statistics as they are now. You take over from here."}</p>
        <div class="optl">Injuries</div>${seg("inj", gmv.inj || 0, [[0, "Without injuries"], [1, "With injuries"]])}
        <p class="small muted optp">${gmv.inj ? "Players on every team get hurt as often, and for as long, as real NHL players do: about three men out of each lineup on a normal night. You'll need depth." : "Everyone is always healthy, so results come down to your moves and the luck of the games."}</p>
        <div class="optl">Owner goals</div>${seg("own", gmv.own || 0, [[0, "Without owner goals"], [1, "With owner goals"]])}
        <p class="small muted optp">${gmv.own ? "The owner sets three goals each season to suit your team, plus one for the long run. Meeting them earns trust. Lose it all and you're fired." : "Nobody to answer to: run the team as you like, for as long as you like."}</p>
        <button class="btn" id="gmgo">Start</button>`}${any ? ` <button class="more" id="gmback">Cancel</button>` : ""}</div>` : `<p><button class="btn" id="gmnew">Start a new game</button></p>`}`;
    const keep = () => { const el = document.getElementById("gmt"); if (el) gmv.pick = el.value; }, on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; }, all = (sel, f) => app.querySelectorAll(sel).forEach((b) => { b.onclick = () => f(b); });
    const play = () => { gmv.open = 1; gmv.at = null; if (location.hash === "#/gm") renderGM(); else location.hash = "#/gm"; window.scrollTo(0, 0); }, again = () => { if (location.hash === "#/gm/menu") renderGM(); else location.hash = "#/gm/menu"; };
    const busy = (b, t) => { b.disabled = true; b.textContent = t; };
    on("gmnew", () => { location.hash = "#/gm/menu/new"; }); on("gmback", again);
    all("[data-opt]", (b) => { keep(); const [k, v] = b.dataset.opt.split(":"); gmv[k] = k === "from" ? v : +v; const y = window.scrollY; gmMenu(g, isNew); window.scrollTo(0, y); });
    all("[data-load]", (b) => { const i = +b.dataset.load; if (i < 0) { play(); return; } busy(b, "Loading…"); const l = savesLoad(), x = l.splice(i, 1)[0]; if (g.team) l.unshift(g); savesPut(l); gmSave(x); FZ = null; fzOpen().then(play); });
    all("[data-del]", (b) => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Tap again to delete"; return; }
      const i = +b.dataset.del, l = savesLoad(), x = i < 0 ? g : l.splice(i, 1)[0];
      if (x.fz) { const r = fzAll(x.fz); idb("readwrite", (z) => z.delete(r)); }
      if (i < 0) { FZ = null; gmSave(gmNew()); gmv.open = 0; } else savesPut(l);
      again();
    });
    all("[data-copy]", async (b) => {                                   // the same game twice, so you can try both ways
      busy(b, "Copying…"); const i = +b.dataset.copy, l = savesLoad(), x = JSON.parse(JSON.stringify(i < 0 ? g : l[i]));
      if (x.fz) {
        const r = fzAll(x.fz), ks = await idb("readonly", (z) => z.getAllKeys(r)), vs = await idb("readonly", (z) => z.getAll(r)), id = "g" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
        if (!ks || !vs || !ks.length || (await idb("readwrite", (z) => { let q; ks.forEach((k, n) => { q = z.put({ ...vs[n], id }, keyOf(id, k.split("/")[1])); }); return q; })) === null) { alertBox("This browser won't store a second copy."); again(); return; }
        x.fz = id;
      }
      l.unshift(x); savesPut(l); again();
    });
    on("gmgo", () => {
      keep(); if (!gmv.pick) { alertBox("Choose a team first."); return; }
      const begin = (src) => {
        if (g.team) savesPut([g].concat(savesLoad()));
        const x = { ...gmNew(), team: gmv.pick, inj: gmv.inj || 0, t0: Date.now() }; if (gmv.own) x.own = 1; if (src) x.start = 1;
        FZ = null; fzTake(x, src); gmSave(x); gmv.pick = ""; play();
      };
      if (from !== "start") { begin(); return; }
      const b = document.getElementById("gmgo"); busy(b, "Loading opening night…");
      loadStart().catch(() => null).then((src) => { if (src) { begin(src); return; } b.disabled = false; b.textContent = "Start"; alertBox("Couldn't load the opening-night data. Try again."); });
    });
  }
  function gmHead(c, tab) {
    const { g, t, A, pos } = c, when = gmWhen(c);
    return `<div class="gmhead"><div class="gmbar"><b>${esc(team(t).name)}</b> <span class="small muted">GM mode · ${gmLabel()} · ${when}${c.me && c.me.gp ? ` · ${recOf(c.me)}, ${ptOf(c.me)} pts` : ""}${c.phase === "season" ? ` · cap room ${money(c.room)}` : ""}</span><a class="gmmenu" href="#/gm/menu" title="Your games, a new game, and the rest of the site">Menu</a></div>
      <nav class="gmnav" aria-label="GM mode">${GMT.map(([k, l]) => `<a href="#/gm${k ? "/" + k : ""}" class="${k === tab ? "on" : ""}">${l}</a>`).join("")}</nav></div>`;
  }
  const ctxOf = (A) => (f) => within(gmData(A), f);
  // over the cap because of your own moves (a real team that starts over it can play on)
  /* The roster limit: 23 healthy players until the trade deadline, none after it (the real rule; then four regular call-ups at
     most). Men who are hurt or in the minors don't count. A team that starts the game with more keeps that number for
     the first season. */
  const isFarm = (W, p) => !!p.farm && !(W.up && W.up[p.id]) && !W.signed[p.id];
  function activeOf(c) { const N = linesNow(c.A, c.W, c.pos), on = new Set(N.L.F.flat().concat(N.L.D.flat(), N.L.G).filter(Boolean)); return { l: N.ros.filter((p) => !isFarm(c.W, p) || on.has(p.id)), on }; }
  const rosterMax = (c) => (D.rv < 5 || c.phase !== "season" || c.pos >= dlIdx() ? Infinity : c.A.root ? 23 : Math.max(23, PL.players.filter((p) => p.team === c.t && p.status === "roster").length));
  const overRoster = (c) => { const m = rosterMax(c); return m === Infinity ? 0 : Math.max(0, activeOf(c).l.length - m); };
  function cutList(c) {                            // who could go down, the least missed first
    const { l, on } = activeOf(c), n = { F: 0, D: 0, G: 0 }; l.forEach((p) => { n[p.grp] += 1; });
    return l.filter((p) => !isFarm(c.W, p) && p.aav != null && p.exp && n[p.grp] > ({ F: 12, D: 6, G: 2 })[p.grp]).map((p) => ({ p, q: claimOdds(c, p), out: !on.has(p.id), jr: jrNow(c, p) })).sort((a, b) => (a.jr ? 1 : 0) - (b.jr ? 1 : 0) || (b.out ? 1 : 0) - (a.out ? 1 : 0) || rpLive(a.p) + 6 * a.q - rpLive(b.p) - 6 * b.q);      // men who'd go back to junior for the season last
  }
  function rosterCard(c) {
    const n = overRoster(c); if (!n) return ""; const l = cutList(c).slice(0, Math.max(5, n + 3));
    return `<div class="card warn" id="cuts"><h2 style="margin-top:0">Too many players</h2><p class="small">You have ${activeOf(c).l.length} healthy players and the limit is ${rosterMax(c)} until the trade deadline. Send ${n} down or trade ${n === 1 ? "him" : "them"} before you play on. Players who are hurt or in the minors don't count.</p>${l.map((x) => `<div class="fa"><div class="faname"><b>${gmp(x.p)}</b> <span class="muted small">${posOf(x.p)}, ${Math.floor(x.p.age)} · ${sgn(rpLive(x.p))} goals per 82 · ${x.out ? "not in your lines" : "in your lines"}</span><div class="small">${x.q ? `Needs waivers: about a ${Math.round(x.q * 100)}% chance another team takes him` : "No waivers needed: he stays yours"}</div></div><div class="fabid"><button class="linkbtn" data-down="${x.p.id}">${jrNow(c, x.p) ? "Back to junior" : "Send down"}</button></div></div>`).join("")}<p style="margin-bottom:0"><button class="btn" id="autocut">Do it for me</button></p></div>`;
  }
  /* The CBA's emergency recall: when injuries leave a team with fewer than 12 healthy forwards, 6 defencemen or 2
     goalies, the call-ups who fill that gap may take it over the cap until the hurt players are back. Allowed in every
     game (it only lets you play on; nothing already played changes). */
  function emergOf(c) {
    if (c.phase !== "season" || !injOn(c.A)) return 0;
    const N = linesNow(c.A, c.W, c.pos), ups = {}; allMoves(c).forEach((m) => { if ((m.type === "up" || (m.type === "sign" && m.el)) && (m.t || c.t) === c.t) ups[m.p] = Math.max(0, m.aav || 0); if (m.type === "down" && (m.t || c.t) === c.t) delete ups[m.p]; });
    const ros = N.ros.filter((p) => !isFarm(c.W, p)), need = { F: 12, D: 6, G: 2 };
    return Object.keys(need).reduce((tot, gr) => { const base = ros.filter((p) => p.grp === gr && ups[p.id] == null).length, short = Math.max(0, need[gr] - base); return tot + ros.filter((p) => p.grp === gr && ups[p.id] != null).map((p) => ups[p.id]).sort((a, b) => a - b).slice(0, short).reduce((a, v) => a + v, 0); }, 0);
  }
  const overCap = (c) => c.phase === "season" && c.room + emergOf(c) < -1e-6 && c.room + emergOf(c) < Math.min(0, teamCap(c.t).space) - 1e-6;
  // over the cap mid-season: the ways out, each with what it clears
  /* Rule 21: the men other teams put on waivers since your last stop (ones who aren't waiver-exempt, sent down to get to
     23) and that nobody worse in the standings claimed. You can claim one: he joins your NHL roster at his whole cap hit,
     and the team that waived him loses him. */
  function waivedNow(c) {
    if (D.rv < 21 || c.phase !== "season" || c.pos <= 0 || c.pos > dlIdx() || !c.run) return [];
    const d1 = stopDay(c.pos), d0 = c.pos > 1 ? stopDay(c.pos - 1) : 0, mine = new Set((c.A.moves || []).filter((m) => m.claim).map((m) => m.gb[0]));
    return (c.run.all || []).filter((m) => m.type === "down" && m.ai && !m.jr && m.day > d0 && m.day <= d1).map((m) => ({ m, p: PBY[m.p] })).filter(({ m, p }) => p && !(p.age < 25 && (p.cgp || 0) < 160) && ((w) => w && w.t === m.t && w.day === m.day)(c.W.down[p.id]) && !mine.has("p" + p.id) && (c.W.teamOf[p.id] || p.team) === m.t).sort((x, y) => y.p.value - x.p.value);
  }
  function waiverCard(c) {
    const l = waivedNow(c); if (!l.length) return "";
    return `<div class="card"><h2 style="margin-top:0">On waivers</h2><p class="small">Other teams sent these men down since your last stop, and nobody claimed them. Claim one and he joins your team at his whole cap hit (cap room now: <b>${money(c.room)}</b>); his team loses him.</p>${l.slice(0, 8).map(({ m, p }) => { const hit = (p.aav || 0) * (1 - (c.W.retained[p.id] ? c.W.retained[p.id].pct / 100 : 0)), ok = hit <= c.room + 1e-9; return `<div class="fa"><div class="faname"><b>${gmp(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · ${esc(tname(m.t))} · ${money(hit)}${p.exp ? ` through ${p.exp}` : ""} · ${sgn(rpLive(p))} goals per 82 · value ${fmt1(p.value)}${ok ? "" : ` · <span class="loss">needs ${money(hit - c.room)} more room</span>`}</span></div><div class="fabid">${ok ? `<button class="linkbtn" data-claim="${p.id}">Claim him</button>` : ""}</div></div>`; }).join("")}</div>`;
  }
  function capOutCard(c) {
    if (!overCap(c)) return "";
    const over = -(c.room + emergOf(c)), N = linesNow(c.A, c.W, c.pos), mine = N.ros.filter((p) => !isFarm(c.W, p) && p.aav != null && p.exp), downs = mine.map((p) => ({ p, b: buried(c, p), q: claimOdds(c, p) })).filter((x) => x.b.off > 0.05).sort((a, b) => b.b.off - a.b.off).slice(0, 6);
    const big = mine.slice().sort((a, b) => (b.aav || 0) - (a.aav || 0)).slice(0, 5);
    return `<div class="card warn" id="capout"><h2 style="margin-top:0">Get under the cap</h2><p class="small">You're <b class="loss">${money(over)}</b> over, so you can't play on yet. A buyout isn't allowed during the season (only in the summer windows), so the ways out are:</p>
      <h3>Send a player down</h3><p class="small">His cap hit comes off up to ${money(minIn(YR()) + 0.375)} (the league minimum plus $375,000; the rest stays on your cap, as in the CBA). Players past their first seasons need waivers.</p>
      ${downs.map((x) => `<div class="fa"><div class="faname"><b>${gmp(x.p)}</b> <span class="muted small">${posOf(x.p)}, ${money(x.p.aav)} · clears ${money(x.b.off)}${x.b.off >= over - 1e-6 ? " · enough by itself" : ""} · ${x.q ? `${Math.round(x.q * 100)}% chance he's claimed on waivers` : "no waivers"}</span></div><div class="fabid"><button class="linkbtn" data-down="${x.p.id}">Send down</button></div></div>`).join("")}
      <h3>Trade a contract</h3><p class="small">A team with room takes it if the deal is fair to it; for a contract it doesn't want, add a pick or prospect. The package finder works out what it takes.</p>
      ${big.map((p) => `<div class="fa"><div class="faname"><b>${gmp(p)}</b> <span class="muted small">${posOf(p)}, ${money(p.aav)} through ${seasonLabel(p.exp - 1)}</span></div><div class="fabid"><a class="linkbtn" href="#/gm/trades/pack/p${p.id}">Find a taker</a></div></div>`).join("")}
      <p class="small muted" style="margin-bottom:0">${injOn(c.A) ? `A player hurt for 10 games and 24 days or more goes on long-term injured reserve, which lets you go over by up to his cap hit${D.rv >= 8 ? " (up to the league's average salary if he's coming back this season)" : ""}. And if injuries leave you under 12 healthy forwards, 6 defencemen or 2 goalies, the players you call up to fill the gap don't count against you (the CBA's emergency recall).` : "Long-term injured reserve and emergency recalls only come up with injuries on."}</p></div>`;
  }
  /* Every team dresses two goalies. With one healthy goalie on the team, you call one up before you play on (an
     emergency recall, allowed over the cap); only if nobody in your system can come up does the game let you play. */
  /* Search: any player in your game by name, wherever he is (your league, the minors, junior, college, Europe,
     free agency), with where he plays now, this season's line, his rating now and his trade value. */
  const foldName = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  /* Filters (David, Dec 24: "search by player types, etc"): type (real or projected, or real only), position, where
     he is, team, age and contract, sorted by value, rating now, this season's points or age. With no name typed,
     the filters alone list the best 40 (more on request). */
  const FSR = { sty: "", real: 0, trt: "", cl: "", pos: "all", who: "all", tm: "", amax: 0, amin: 0, cap: 0, sort: "val", n: 40 };
  const TRAITS = ["Elite on faceoffs", "Good on faceoffs", "Poor on faceoffs", "Elite defender", "Poor defender", "Finisher", "Passer", "Shoots a lot", "Big hitter", "Shot blocker", "Big minutes", "Power-play driver", "Power-play scorer", "Power play slows with him", "Power-play quarterback", "Power-play regular", "Strong penalty killer", "Weak penalty killer", "Penalty killer", "Takes penalties", "Elite save %", "Struggling save %", "Workhorse"];
  const fsOf = () => gmv.fs || (gmv.fs = { ...FSR });
  const fsOn = (f) => Object.keys(FSR).some((k) => k !== "n" && k !== "sort" && f[k] !== FSR[k]);
  function whereKind(c, p) { const W = c.W; if (p.status === "fa" && !W.signed[p.id]) return "fa"; if (p.status === "prospect" && !W.signed[p.id] && !(W.up || {})[p.id]) return "kid"; return onTeam(W, p) && !isFarm(W, p) && !(W.down || {})[p.id] ? "nhl" : "farm"; }
  function findRes(c, q) {
    const f = foldName(q).trim(), F = fsOf(), on = fsOn(F); if (f.length < 2 && !on) return `<p class="small muted">Type at least two letters of a first or last name, or pick a type, position or other filter above.</p>`;
    const { W } = c, S = (c.z && c.z.S) || {}, inS = c.phase === "season", tmOf = (p) => W.teamOf[p.id] || p.team, rt = (p) => (p.status === "prospect" ? kidRp(p) : rpLive(p)), pts = (p) => { const z = S[p.id]; return z && z.gp && p.grp !== "G" ? z.g + z.a : -1; };
    const ok = (p) => p.name && (f.length < 2 || foldName(p.name).includes(f)) && plays(p, F.pos) && styMatch(p, F.sty, F.real) && (F.who === "all" || (F.who === "mine" ? tmOf(p) === c.t : F.who === "other" ? tmOf(p) && tmOf(p) !== c.t && whereKind(c, p) !== "fa" : whereKind(c, p) === F.who)) && (!F.tm || tmOf(p) === F.tm) && (!F.amax || p.age < F.amax + 1) && (!F.amin || p.age >= F.amin) && (!F.cap || (p.aav != null && p.aav <= F.cap && p.status !== "prospect")) && (!F.trt || traitsOf(p).some((x) => x.t === F.trt)) && (!F.cl || ((k) => (F.cl === "none" ? !k : F.cl === "any" ? !!k : !!k && k.k === F.cl))(((z) => (z && z.on ? z : null))(clauseOf(p, c.A))));
    const key = { val: (p) => p.value || 0, now: (p) => (p.grp != null ? rt(p) : -9), pts, young: (p) => -p.age }[F.sort] || ((p) => p.value || 0), nameHit = (p) => (f.length >= 2 && foldName(p.name).split(" ").some((w) => w.startsWith(f)) ? 1 : 0);
    const all = PL.players.filter(ok).sort((a, b) => nameHit(b) - nameHit(a) || key(b) - key(a)), hits = all.slice(0, F.n);
    if (!hits.length) return `<p class="small">Nobody fits${f.length >= 2 ? " that name and" : ""} those filters in your game.</p>`;
    return `<p class="small muted">${all.length} found${all.length > hits.length ? `, the first ${hits.length} shown` : ""}. Tap a name for his page.${F.sty && !F.real ? " Types in a dashed box are projected." : ""}</p>${hits.map((p) => {
      const tm = W.teamOf[p.id] || p.team, T = tm && team(tm) ? team(tm).name : "", farm = isFarm(W, p), on = onTeam(W, p) && !farm && p.status !== "prospect", signed = p.aav != null || !!p.sgd || !!(c.A.sgn || {})[p.id];
      let where = "", line = "";
      if (p.status === "fa" && !W.signed[p.id]) where = "free agent";
      else if (on) { where = `${T}${tm === c.t ? " (yours)" : ""}`; const q = S[p.id]; if (q && q.gp) line = p.grp === "G" ? `${q.gp} GP, ${q.w}-${q.l}-${q.otl}, ${svOf(q)}` : `${q.gp} GP, ${q.g}-${q.a}—${q.g + q.a}`; }
      else { const x = inS ? ahlNow(c, p) || msNow(c.A, p, signed, undefined) : null; where = `${T ? `${T}${tm === c.t ? " (yours)" : ""} ${farm ? "minors" : "prospect"}` : "unsigned"}${x && x.t ? ` · ${esc(x.t)}` : ""}`; if (x && x.gp) line = p.grp === "G" ? `${x.gp} GP${x.sv != null ? `, ${sv3x(x.sv)}` : ""}` : `${x.gp} GP, ${x.g}-${x.a}—${x.g + x.a}`; }
      return `<div class="fa"><div class="faname"><b>${gmp(p)}</b>${tagOf(p)} <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · ${where}${line ? ` · this season ${line}` : ""}${p.grp != null ? ` · ${sgn(rt(p))} goals per 82 now` : ""}${p.aav != null && p.status !== "prospect" ? ` · ${money(p.aav)}${D.rv >= 16 ? clauseTag(p, c.A) : ""}` : ""} · value ${fmt1(p.value || 0)}</span>${traitsOf(p).length ? `<div class="small">${traitText(traitsOf(p).slice(0, 3))}</div>` : ""}</div></div>`;
    }).join("")}${all.length > hits.length ? `<p><button class="more" id="fsmore">Show ${Math.min(40, all.length - hits.length)} more</button></p>` : ""}`;
  }
  function gmFind(c) {
    const q = gmv.fq || "", F = fsOf(), sel = (k, lab, o) => `<select class="search" data-fsr="${k}" aria-label="${lab}">${o.map(([v, x]) => `<option value="${v}" ${String(F[k]) === String(v) ? "selected" : ""}>${x}</option>`).join("")}</select>`;
    const ctl = `<div class="controls"><select class="search" data-fsr="sty" aria-label="Player type">${styOpts(F.sty)}</select> ${sel("real", "Real or projected types", [[0, "Real and projected types"], [1, "Real types only"]])}</div>
      <div class="controls"><select class="search" data-fsr="trt" aria-label="Trait"><option value="">Any trait</option>${TRAITS.map((x) => `<option value="${x}" ${F.trt === x ? "selected" : ""}>${x}</option>`).join("")}</select>${D.rv >= 16 ? ` ${sel("cl", "Trade protection", [["", "Any contract"], ["any", "With trade protection"], ["none", "No trade protection"], ["NMC", "No-movement clause"], ["NTC", "No-trade clause"], ["M-NTC", "Modified no-trade"]])}` : ""}</div>
      <div class="controls"><div class="seg wrap pos" role="group" aria-label="Position">${POS_KEYS.map(([v, x]) => `<button data-fsp="${v}" aria-pressed="${F.pos === v}">${x}</button>`).join("")}</div></div>
      <div class="controls">${sel("who", "Where", [["all", "Anywhere"], ["nhl", "On an NHL roster"], ["farm", "In the minors"], ["kid", "Prospects"], ["fa", "Free agents"], ["mine", "Your organization"], ["other", "Other teams"]])} <select class="search" data-fsr="tm" aria-label="Team"><option value="">Any team</option>${D.teams.slice().sort((a, b) => cmp(a.name, b.name)).map((x) => `<option value="${x.team}" ${F.tm === x.team ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
      <div class="controls">${sel("amin", "Age from", [[0, "Age from any"], [20, "From 20"], [23, "From 23"], [26, "From 26"], [29, "From 29"], [32, "From 32"]])} ${sel("amax", "Age up to", [[0, "to any"], [19, "to 19"], [21, "to 21"], [23, "to 23"], [26, "to 26"], [29, "to 29"], [32, "to 32"]])} ${sel("cap", "Cap hit up to", [[0, "Any cap hit"], [1, "Cap hit to $1M"], [2, "to $2M"], [3.5, "to $3.5M"], [5, "to $5M"], [7.5, "to $7.5M"]])}</div>
      <div class="controls">${sel("sort", "Sort by", [["val", "Highest trade value"], ["now", "Best right now"], ["pts", "Most points this season"], ["young", "Youngest"]])}${fsOn(F) ? ` <button class="linkbtn" id="fsclr">Clear filters</button>` : ""}</div>`;
    return { html: `<h1 style="margin-bottom:6px">Find a player</h1><p class="small muted" style="margin:0 0 6px">${(c.g.watch || []).length ? `<a href="#/gm">Your watch list</a> (${(c.g.watch || []).length}) is on Home · ` : ""}<a href="#/gm/compare">Compare players side by side</a></p><input class="search wide" id="fq" type="search" placeholder="A name (or leave it empty and use the filters)" value="${esc(q)}" autocomplete="off" aria-label="Player name">${ctl}<div id="fres">${findRes(c, q)}</div>`,
      wire: () => {
        const el = document.getElementById("fq"); if (!el) return;
        const redo = () => { const y = window.scrollY; renderGM(); window.scrollTo(0, y); }, set = (o) => { Object.assign(fsOf(), { n: FSR.n }, o); redo(); };
        app.querySelectorAll("[data-fsr]").forEach((b) => { b.onchange = () => set({ [b.dataset.fsr]: ["sty", "who", "tm", "sort", "trt", "cl"].includes(b.dataset.fsr) ? b.value : +b.value }); });
        app.querySelectorAll("[data-fsp]").forEach((b) => { b.onclick = () => set({ pos: b.dataset.fsp }); });
        const clr = document.getElementById("fsclr"); if (clr) clr.onclick = () => { gmv.fs = { ...FSR }; redo(); };
        const more = () => { const m = document.getElementById("fsmore"); if (m) m.onclick = () => { fsOf().n += 40; const out = document.getElementById("fres"); if (out) within(gmData(c.A), () => { out.innerHTML = findRes(c, el.value); }); more(); }; }; more();
        if (!fsOn(F)) { el.focus(); try { el.setSelectionRange(q.length, q.length); } catch (e) { /* search inputs in some browsers */ } }
        let tm = null; el.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { gmv.fq = el.value; const out = document.getElementById("fres"); if (out) within(gmData(c.A), () => { out.innerHTML = findRes(c, el.value); }); more(); }, 150); };
      } };
  }
  function goalieGap(c) {
    if (c.phase !== "season") return null;
    const N = linesNow(c.A, c.W, c.pos), n = N.ros.filter((p) => p.grp === "G" && !isFarm(c.W, p)).length + (N.bench || []).filter((id) => PBY[id] && PBY[id].grp === "G").length;
    if (n >= 2) return null;
    const k = kidsOf(c, c.t).filter((x) => x.p.grp === "G" && !x.no)[0] || null;
    return { n, k };
  }
  // a team dresses 18 skaters and 2 goalies (NHL rule 5.1); you can't play on with fewer healthy skaters on your NHL roster
  // (David, Dec 24: he traded everyone away and played with 5 forwards and 5 defencemen). Any mix of forwards and
  // defencemen counts, as in the league; the best men you can call up are offered, the short position first.
  function floorGap(c) {                           // how far your moves have taken you under the salary floor this season (0: fine)
    if (c.phase !== "season") return 0;
    // trades, signings and buyouts count; sending players down and calling them back doesn't (the league's Central Registry turns down
    // a trade that leaves a team under the floor, but a team at the floor still has to get to 23 players), so the floor and the 23-man
    // limit never trap you between them
    let bury = 0; const dn = new Set();
    (c.A.moves || []).forEach((m) => { if (m.t !== c.t || (m.at || 0) > c.pos) return; if (m.type === "down") { bury += m.aav || 0; dn.add(m.p); } else if (m.type === "up" && dn.has(m.p)) { bury += m.aav || 0; dn.delete(m.p); } });
    const cap = capIn(YR()), start = cap - teamCap(c.t).space, pay = start + (c.W.capDelta[c.t] || 0) - bury, fl = floorIn(YR()), lim = Math.min(fl, start) - (start < fl ? 0.25 : 0.005);
    return pay < lim ? Math.min(fl, start) - pay : 0;
  }
  function skaterGap(c) {
    if (c.phase !== "season") return null;
    // the 18 spots in your lines (12 forwards, 6 defencemen): in later seasons your coach fills holes from your signed players in the
    // minors, as before; a spot nobody can fill is a man short
    const N = linesNow(c.A, c.W, c.pos), on = [...new Set(N.L.F.flat().concat(N.L.D.flat()).filter(Boolean))].map((id) => PBY[id]).filter(Boolean).concat((N.bench || []).map((id) => PBY[id]).filter((p) => p && p.grp !== "G"));
    if (on.length >= 18) return null;
    const need = 18 - on.length, nF = on.filter((p) => p.grp === "F").length, nD = on.filter((p) => p.grp === "D").length, short = (g) => (g === "D" ? 6 - nD : 12 - nF);
    const ks = kidsOf(c).filter((x) => x.p.grp && x.p.grp !== "G" && !x.no).sort((a, b) => (short(b.p.grp) > 0) - (short(a.p.grp) > 0) || b.r - a.r).slice(0, need);
    return { n: on.length, need, nF, nD, ks };
  }
  function gmPlay(c, to) {                          // play on to a stop (or the end), with the lines you've set
    const { g, A, pos, segs } = c, ctx = ctxOf(A);
    { const gg = ctx(() => goalieGap(c)); if (gg && gg.k) { alertBox(`You have ${gg.n ? "only one healthy goalie" : "no healthy goalie"}: every team dresses two. Call one up first (Home or My team → Players): an emergency recall is allowed over the cap.`); return; } }
    { const sg = ctx(() => skaterGap(c)); if (sg) { alertBox(`You have ${sg.n} healthy skaters (${sg.nF} forwards, ${sg.nD} defencemen): every team dresses 18. ${sg.ks.length ? `Call up ${sg.need} first: the button is on Home.` : "Sign free agents first (Free agents tab): nobody in your system can come up."}`); return; } }
    if (overCap(c)) { alertBox(`You're ${money(-(c.room + emergOf(c)))} over the cap. Get under it before you play on: the ways are on Home.`); return; }
    { const fg = ctx(() => floorGap(c)); if (fg > 0) { alertBox(`Your payroll is ${money(fg)} under the salary floor of ${money(ctx(() => floorIn(YR())))}. Every team has to spend at least the floor during the season: trade for a contract or sign a free agent before you play on.`); return; } }
    { const n = ctx(() => overRoster(c)); if (n) { alertBox(`You have ${n} player${n === 1 ? "" : "s"} too many. Send ${n === 1 ? "one" : n} down first.`); const el = document.getElementById("cuts"); if (el) { el.scrollIntoView(); window.scrollBy(0, -110); } return; } }
    if (!A.seed) A.seed = 1 + Math.floor(Math.random() * 1e9);
    if (!g.fz) { ctx(() => offersAt(A, pos)); fzTake(g); }
    seasonsOf(g);
    if (!g.rank0 && !A.root && pos === 0) g.rank0 = ctx(() => partsAll({ team: c.t }, gmWorld({ moves: [] }), 0).rank[c.t]);
    const rec0 = c.me ? { w: c.me.w, l: c.me.l, otl: c.me.otl, gp: c.me.gp } : null, wt0 = Object.fromEntries((g.watch || []).filter((id) => PBY[id]).map((id) => [id, c.W.teamOf[id] || PBY[id].team]));      // where your watched players are before you play on
    if (A.stx == null && ctx(() => D.rv) < 10) A.stx = pos;      // special teams kept as set from here on in a game from before rule 10
    if (A.bkx == null && ctx(() => D.rv) < 11) A.bkx = pos;
    if (ctx(() => D.rv) < 12) { if (!A.pgx) A.pgx = 1; if (!A.fa12) A.fa12 = 1; }      // rule 12 (playoff lines game by game; UFA/RFA by the CBA) from this season's playoffs and summer
    if (A.ijx == null && ctx(() => D.rv) < 10 && injOn(A)) A.ijx = ctx(() => (pos > 0 ? stopDay(pos) : 0));      // David, Dec 22: running games get the real injury counts from here on (earlier injuries stay as they were)      // rule 11 (men back from injury wait for you; pairs on their sides) from here on
    // rule 9: the season pauses the day after one of your players is hurt (for a week or more, unless you chose every injury)
    let segs2 = segs;
    if (ctx(() => D.rv) >= 9 && injOn(A) && (A.ist == null ? 1 : A.ist) && to > pos && pos < segs) {
      const x = ctx(() => { const d0 = stopDay(pos), d1 = to > stopDays().length ? spanOf().last + 1 : stopDay(to), W0 = gmNow(A).W, min = A.ist === 2 ? 1 : 7; let best = null;
        const r = D.rv >= 11 || A.bkx != null, from = D.rv >= 11 ? -1 : A.bkx != null ? stopDay(A.bkx) : Infinity;
        (rostersOf(W0)[A.team] || []).forEach((p) => { if (isFarm(W0, p)) return; hurtOf(A, p).forEach(([a, b]) => { if (a >= d0 && a + 1 < d1 && b - a >= min && (best == null || a + 1 < best)) best = a + 1; if (r && b > d0 && b < d1 && b > from && b <= spanOf().last && b - a >= min && (best == null || b < best)) best = b; }); });
        return best != null && !stopDays().includes(best) ? best : null; });
      if (x != null) { A.xs = (A.xs || []).concat(x).sort((u, v) => u - v); to = pos + 1; segs2 = ctx(() => stopDays().length + 1); }
    }
    if (ctx(() => D.rv) >= 9 && to > pos && pos < segs2) {      // a pause when a college or junior prospect of yours can join (schoolDone), in every game with extra stops
      const y = ctx(() => { const d0 = stopDay(pos), d1 = to > stopDays().length ? spanOf().last + 1 : stopDay(to), l = schoolDone(A, gmNow(A).W, d0 + 1, Math.min(d1, spanOf().last)).filter((z) => !stopDays().includes(z.day)); return l.length ? l[0].day : null; });
      if (y != null) { A.xs = (A.xs || []).concat(y).sort((u, v) => u - v); to = pos + 1; segs2 = ctx(() => stopDays().length + 1); }
    }
    within(gmData(A), () => {
      const n = gmNow(A), L = linesNow(A, n.W, pos); A.fx = A.fx || {};
      if (prgOn(A)) {
        A.pg = A.pg || {}; const v = L.own ? linesEffect(L.ros, L.auto, L.L) : 0, on = new Set(L.L.F.flat().concat(L.L.D.flat()).filter(Boolean));
        for (let k = pos; k < to; k++) { const e = segEffect(A, L, k); A.pg[k] = e.pg; let sum = 0; on.forEach((id) => { sum += pgOf(A, id, k); }); A.fx[k] = Math.round((v + e.fit + sum) * 10) / 10; }
      } else if (L.own) { const v = linesEffect(L.ros, L.auto, L.L); for (let k = pos; k < to; k++) A.fx[k] = v; }
      else for (let k = pos; k < to; k++) delete A.fx[k];
      A.pos = to;
      if (to === segs2 && !A.rev) A.rev = { po: 0, lot: 0 };
      leagueRun(A, to, to < segs2); if (to < segs2) { offersAt(A, to); const w = gmNow(A).W; (g.blk || []).forEach((id) => { const p = PBY[id]; if (p && (w.teamOf[id] || p.team) === A.team && !hurtAt(A, p, stopDay(to))) shopAround(A, id); }); }
      try { gmv.news = newsSince(A, pos, to, rec0, wt0); } catch (e) { gmv.news = null; }
    });
    gmSave(g); gmv.at = null; location.hash = "#/gm"; renderGM(); window.scrollTo(0, 0);
  }
  /* What happened while the games were played: your record over the stretch, who got hurt (and for how
     long), who's back, and cap relief for men on long-term injured reserve. Shown once, as a pop-up. */
  function newsSince(A, from, to, rec0, wt0) {
    const n = gmNow(A), W = n.W, t = A.team, d0 = stopDay(from), d1 = to > stopDays().length ? spanOf().last + 1 : stopDay(to), z = statsOf(A, n.run), me = z && z.T[t], out = { from, to, d0, d1, lines: [], watch: [] };
    // your watch list: traded (and in what deal), or hurt
    Object.entries(wt0 || {}).forEach(([id, a0]) => { const p = PBY[id]; if (!p) return; const a1 = W.teamOf[id] || p.team;
      if (a1 && a1 !== a0) { const m = ((n.run && n.run.moves) || []).filter((x) => x.ga.concat(x.gb).includes("p" + id)).pop(); out.watch.push({ k: "moved", p, a0, a1, m }); }
      if (injOn(A)) { const h = hurtOf(A, p).find((x) => x[0] >= d0 && x[0] < d1 && x[1] - x[0] >= 7); if (h) out.watch.push({ k: "hurt", p, h }); } });
    if (me && rec0) { const w = me.w - rec0.w, l = me.l - rec0.l, o = me.otl - rec0.otl; if (w + l + o > 0) out.rec = `${w}-${l}-${o}`; }
    if (injOn(A)) {
      const ros = rosterIn(W, t).filter((p) => !isFarm(W, p)), seen = new Set();
      ros.forEach((p) => hurtOf(A, p).forEach((h) => {
        if (h[0] >= d0 && h[0] < d1 && !seen.has(p.id)) { seen.add(p.id); const games = Math.max(1, Math.round((Math.min(h[1], spanOf().last) - h[0]) * 84 / Math.max(150, spanOf().last))); out.lines.push({ k: h[1] > d1 ? "hurt" : "was", p, h, games }); }
        else if (h[1] > d0 && h[1] <= d1 && h[0] < d0) out.lines.push({ k: "back", p, h });
      }));
      out.relief = reliefOf(A, W, t, Math.min(to, stopDays().length));
    }
    out.school = schoolDone(A, W, d0 + 1, d1 + 1);
    return out;
  }
  // a player back from an injury goes into the spot he had before he got hurt (or the weakest one of his group); returns the man he replaces
  function backIn(c, id) {
    const { A, W, pos } = c, p = PBY[id]; if (!p) return null;
    const N = linesNow(A, W, pos), key = p.grp, cur = { ...(setLines(A, pos) || {}) }, U = JSON.parse(JSON.stringify(N.L[key]));
    let at = null;
    for (let k = pos - 1; k >= 0 && !at; k--) { const sv = setLines(A, k), u = sv && Array.isArray(sv[key]) ? sv[key] : null; if (!u) continue; if (key === "G") { const i = u.indexOf(id); if (i >= 0) at = [i]; } else u.forEach((ln, i) => { const j = (ln || []).indexOf(id); if (j >= 0 && !at) at = [i, j]; }); }
    if (!at) { if (key === "G") at = [1]; else { let w = null; U.forEach((ln, i) => ln.forEach((q, j) => { const x = PBY[q]; if (x && (!w || rpLive(x) < w[0])) w = [rpLive(x), i, j]; })); if (w) at = [w[1], w[2]]; } }
    if (!at) return null;
    let out; if (key === "G") { out = U[at[0]]; U[at[0]] = id; } else { if (!U[at[0]]) return null; out = U[at[0]][at[1]]; U[at[0]][at[1]] = id; }
    cur[key] = U; A.ln = { ...(A.ln || {}), [pos]: cur };
    return out && PBY[out] ? PBY[out] : null;
  }
  function newsHtml(c) {
    const x = gmv.news; if (!x) return "";
    const hurt = x.lines.filter((l) => l.k === "hurt").sort((a, b) => rpOf(b.p) - rpOf(a.p)), was = x.lines.filter((l) => l.k === "was"), back = x.lines.filter((l) => l.k === "back");
    const wl = x.watch || [];
    const sch = x.school || [];
    if (!x.rec && !x.lines.length && !wl.length && !sch.length) return "";
    const li = (l) => `<li>${gmp(l.p)} <span class="muted">(${posOf(l.p)}, ${sgn(rpOf(l.p))} goals per 82)</span>: ${esc(injName(c.A, l.p, l.h))}, ${backText(l.h)}${l.h[1] <= spanOf().last ? `, about ${l.games} game${l.games === 1 ? "" : "s"}` : ""}${ltirOk(l.h) ? " · <b>long-term injured reserve</b>" : ""}</li>`;
    return `<div class="modal" id="news" role="dialog" aria-modal="true" aria-labelledby="newsh"><div class="card">
      <h2 id="newsh" style="margin-top:0">Since ${x.from ? dayText(gmDate(x.d0)) : "you took over"}</h2>
      ${x.rec ? `<p class="small">Your record over these games: <b>${x.rec}</b>.</p>` : ""}
      ${wl.length ? `<p class="small" style="margin-bottom:4px"><b>Your watch list</b></p><ul class="alist small">${wl.map((l) => `<li>${gmp(l.p)}: ${l.k === "moved" ? `${l.a1 === c.t ? "now <b>yours</b>" : `traded to <b>${esc(tname(l.a1))}</b>`}${l.m ? ` <span class="muted">(${l.m.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })}: ${esc(team(l.m.a).name)} got ${l.m.gb.map((cd) => codeText(cd, l.m.b, l.m.ret)).join(", ")} for ${l.m.ga.map((cd) => codeText(cd, l.m.a, l.m.ret)).join(", ")})</span>` : ""}` : `hurt, ${esc(injName(c.A, l.p, l.h))}, ${backText(l.h)}`}</li>`).join("")}</ul>` : ""}
      ${sch.length ? `<p class="small" style="margin-bottom:4px"><b class="win">Season over, free to join you</b></p><ul class="alist small">${sch.map((l) => `<li>${gmp(l.p)} <span class="muted">(${posOf(l.p)}, ${Math.floor(l.p.age)}, ${sgn(kidRp(l.p))} goals per 82)</span>: ${l.k === "college" || l.k === "europe" ? `his ${l.k === "college" ? "college" : `club's`} season${l.k === "europe" ? ` in ${l.where}` : ""} ended ${dayText(gmDate(l.day))}. He can sign his entry-level deal now and play the rest of the season and the playoffs; this season becomes its first year.` : `his junior season ended ${dayText(gmDate(l.day))}. He can join you now.`} <a href="#/gm/p/${l.p.id}">His page</a></li>`).join("")}</ul><p class="small muted">The button is on his page and in the call-up list under <a href="#/gm/team/roster">My team → Players</a>.</p>` : ""}
      ${hurt.length ? `<p class="small" style="margin-bottom:4px"><b class="loss">Hurt</b></p><ul class="alist small">${hurt.map(li).join("")}</ul>` : ""}
      ${was.length ? ((N) => `<p class="small" style="margin-bottom:4px"><b>Hurt and already back</b></p><ul class="alist small">${was.map((l) => `<li>${gmp(l.p)}: ${esc(injName(c.A, l.p, l.h))}, missed about ${l.games} game${l.games === 1 ? "" : "s"}${(N.bench || []).includes(l.p.id) ? `. He sits until you put him back in. <button class="linkbtn" data-backin="${l.p.id}">Put him back in</button>` : ""}</li>`).join("")}</ul>`)(linesNow(c.A, c.W, c.pos)) : ""}
      ${back.length ? ((N) => { const on = new Set(N.L.F.flat().concat(N.L.D.flat(), N.L.G).filter(Boolean)); return `<p class="small" style="margin-bottom:4px"><b class="win">Healthy again</b></p><ul class="alist small">${back.map((l) => `<li>${gmp(l.p)} (${posOf(l.p)}, ${sgn(rpLive(l.p))} goals per 82): ${(N.bench || []).includes(l.p.id) ? `ready to play. He sits until you put him back in. <button class="linkbtn" data-backin="${l.p.id}">Put him back in</button>` : on.has(l.p.id) ? (r11(c.A, c.pos) ? "back in your lines: you were short of healthy men at his position" : "back in your lines") : N.own ? `not in your lines. <button class="linkbtn" data-backin="${l.p.id}">Put him back in</button>` : "the coach puts him back in"}</li>`).join("")}</ul>`; })(linesNow(c.A, c.W, c.pos)) : ""}
      ${hurt.length ? `<p class="small muted">The next man up takes a hurt player's place in your lines${injOn(c.A) ? ", and he comes off your 23-man count while he's out" : ""}. On a power play or penalty kill you set yourself, his spot stays open (My team shows it) and nobody else moves; the best man not on a unit fills it in games until you pick.${x.relief > 0.005 ? `${D.rv >= 8 ? ` Long-term injured reserve lets you go up to ${money(x.relief)} over the cap while ${hurt.length === 1 ? "he's" : "they're"} out (it doesn't add to room you already have).` : ` Injured reserve adds ${money(x.relief)} to your cap room.`}` : ""}</p>` : !x.lines.length && injOn(c.A) ? `<p class="small">No new injuries.</p>` : ""}
      <p class="btnrow" style="margin-bottom:0"><button class="btn" id="newsok">OK</button>${hurt.length ? ` <a class="more" style="text-decoration:none" href="#/gm/team">See the lines</a>` : ""}</p></div></div>`;
  }
  function wireGM(c) {
    wireCmpBtns(); wireSim();
    app.querySelectorAll("[data-watch]").forEach((b) => { b.onclick = () => { const id = +b.dataset.watch, l = c.g.watch || []; c.g.watch = l.includes(id) ? l.filter((x) => x !== id) : l.concat(id).slice(-20); gmSave(c.g); const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; });
    const { g, A } = c, on = (sel, f) => app.querySelectorAll(sel).forEach((el) => { el.onclick = (e) => f(el, e); }), ctx = ctxOf(A), sv = (f) => { ctx(() => f(A)); gmSave(g); renderGM(); };
    on("[data-play]", (el) => gmPlay(c, +el.dataset.play));
    on("[data-claim]", (el) => { const x = ctx(() => waivedNow(c).find((z) => z.p.id === +el.dataset.claim)); if (!x) return; const hit = (x.p.aav || 0) * (1 - (c.W.retained[x.p.id] ? c.W.retained[x.p.id].pct / 100 : 0)); if (hit > c.room + 1e-9) { alertBox(`He'd cost ${money(hit)} against the cap and you have ${money(c.room)}.`); return; }
      ctx(() => { A.moves.push({ type: "trade", a: c.t, b: x.m.t, ga: [], gb: ["p" + x.p.id], ret: {}, waiv: 1, claim: 1, at: c.pos }); }); gmSave(g); alertBox(`You claimed ${x.p.name} off waivers from ${tname(x.m.t)}. He's on your team now: put him in your lines under My team.`); renderGM(); });
    on("[data-allp]", () => { gmv.allp = 1; renderGM(); });
    on("[data-ist]", (el) => { A.ist = +el.dataset.ist; gmSave(g); renderGM(); });
    on("[data-backin]", (el) => { let out = null, nm = "", own = false, inSpot = false; const id = +el.dataset.backin; ctx(() => { const p = PBY[id]; nm = p ? p.name : ""; const N0 = linesNow(c.A, c.W, c.pos); own = N0.own;
        if (p && (N0.bench || []).includes(id)) { const d = stopDay(c.pos), b = hurtOf(c.A, p).filter((x) => x[1] <= d).map((x) => x[1]); A.bk = { ...(A.bk || {}) }; b.forEach((x) => { if (A.bk[`${id}:${x}`] == null) A.bk[`${id}:${x}`] = c.pos; }); }
        const N1 = linesNow(c.A, c.W, c.pos), on1 = new Set(N1.L.F.flat().concat(N1.L.D.flat(), N1.L.G).filter(Boolean)); inSpot = on1.has(id);
        out = own && !inSpot ? backIn(c, id) : null; });
      gmv.news = null; gmSave(g); renderGM(); alertBox(out ? `${nm} is back in. ${out.name} comes out of the lineup.${isFarm(c.W, out) || (c.W.up || {})[out.id] || A.moves.some((m) => m.type === "up" && m.p === out.id) ? " He was a call-up: you can send him back down from his page." : ""}` : inSpot ? `${nm} is back in his spot in your lines.` : `${nm} is back in${own ? " (put him where you want him under My team)" : ": the coach fits him into the lineup"}.`); return;
      if (out) alertBox(`${out.name} comes out of the lineup.${isFarm(c.W, out) || (c.W.up || {})[out.id] || A.moves.some((m) => m.type === "up" && m.p === out.id) ? " He was a call-up: you can send him back down from his page." : ""}`); });
    on("#ownoff", () => { g.own = 0; g.fired = YR(); gmSave(g); renderGM(); window.scrollTo(0, 0); });
    on("[data-gv]", (el) => { const [k, v] = el.dataset.gv.split(":"); gmv[k] = v; renderGM(); });
    on("[data-undo]", (el) => sv((X) => { const [m] = X.moves.splice(+el.dataset.undo, 1); if (m && m.type === "ext" && PBY[m.p]) { delete PBY[m.p].ext; delete PBY[m.p].exg; } const list = X.off[c.pos] && X.off[c.pos].list, o = m.oid && list && list.find((z) => z.id === m.oid); if (o) o.st = "open"; }));
    on("[data-offer]", (el) => {
      const act = el.dataset.act;
      if (c.phase === "summer") {
        let why = "", at = ""; gmv.calls = 1;
        ctx(() => {
          const S = summerOf(A, c.run), box = summerCalls(A, S), o = box && box.list.find((z) => z.id === el.dataset.offer); if (!o) return; at = box.st;
          if (act === "no") o.st = "no";
          else if (act === "more") { o.asked = true; if (o.walk) o.st = "gone"; else if (o.alt) { Object.assign(o, o.alt); o.alt = null; o.up = true; } else o.final = true; }
          else { why = D.rv >= 16 ? clauseBlock(A, o.give, o.from, 1) || clauseBlock(A, o.get, c.t, 1) : ""; if (why) { o.st = "gone"; return; } why = addSummerTrade(A, { type: "trade", a: c.t, b: o.from, ga: o.give, gb: o.get, ret: o.ret, oid: o.id }); if (!why) o.st = "yes"; }
        });
        if (why) { alertBox(why); return; }
        gmSave(g); renderGM(); const box = document.getElementById("calls") || document.getElementById("draft"); const dr = document.getElementById("draft"); if (dr && box && act === "yes" && at[0] === "d") { dr.scrollIntoView(); window.scrollBy(0, -110); }
        return;
      }
      if (act === "yes" && !g.fz) fzTake(g);
      if (act === "yes") { const o = A.off[c.pos].list.find((z) => z.id === el.dataset.offer), hit = (cs) => ctx(() => cs.reduce((a, x) => { const p = x[0] === "p" ? PBY[+x.slice(1)] : null; return a + (p && p.status !== "prospect" ? (p.aav || 0) * (1 - ((o.ret || {})[x] || 0) / 100) : 0); }, 0)), after = c.room + hit(o.give) - hit(o.get); if (after < -1e-6 && after < c.room - 1e-6) { alertBox(`That would put you ${money(-after)} over the cap. Move some salary first, or change the trade yourself.`); return; } }
      sv((X) => {
        const o = X.off[c.pos].list.find((z) => z.id === el.dataset.offer);
        if (act === "no") o.st = "no";
        else if (act === "more") { o.asked = true; if (o.walk) o.st = "gone"; else if (o.alt) { Object.assign(o, o.alt); o.alt = null; o.up = true; } else o.final = true; }
        else if (act === "yes") { const w = gmNow(X).W; if (!o.give.every((x) => holds(w, c.t, x)) || !o.get.every((x) => holds(w, o.from, x))) { o.st = "gone"; setTimeout(() => alertBox("That offer is no longer possible: something in it has moved."), 0); return; } const cb = D.rv >= 16 ? clauseBlock(X, o.give, o.from) || clauseBlock(X, o.get, c.t) : ""; if (cb) { o.st = "gone"; setTimeout(() => alertBox(cb), 0); return; } const m = { type: "trade", a: c.t, b: o.from, ga: o.give, gb: o.get, ret: o.ret, at: c.pos, oid: o.id }; m.gr = tradeGrade(m, c.t, c.mode); X.moves.push(m); o.st = "yes"; const wn = whereNew(o.get.filter((x) => x[0] === "p").map((x) => +x.slice(1))); setTimeout(() => alertBox(`Done. ${wn}`), 0); }
      });
    });
    on("[data-shop]", (el) => { const id = +el.dataset.shop; if (!id) return; let n = 0;
      if (c.phase === "summer") { ctx(() => { n = shopSummer(A, summerOf(A, c.run), id); }); gmv.calls = 1; gmSave(g); location.hash = "#/gm"; renderGM(); const box = document.getElementById("calls"); if (box) { box.scrollIntoView(); window.scrollBy(0, -110); } alertBox(n ? `${n} team${n === 1 ? "" : "s"} called about ${ctx(() => PBY[id].name)}.` : `Nobody made a fair offer for ${ctx(() => PBY[id].name)} right now.`); return; } if (!g.fz) { ctx(() => offersAt(A, c.pos)); fzTake(g); seasonsOf(g); } ctx(() => { n = shopAround(A, id); }); gmSave(g); if (location.hash !== "#/gm/trades") location.hash = "#/gm/trades"; else renderGM(); alertBox(n ? `${n} team${n === 1 ? "" : "s"} called about ${ctx(() => PBY[id].name)}. The offers are at the top.` : `Nobody made a fair offer for ${ctx(() => PBY[id].name)} right now.`); });
    on("[data-ask]", (el) => { const box = document.getElementById("ask" + el.dataset.ask); if (!box) return; if (box.innerHTML) { box.innerHTML = ""; return; } box.innerHTML = `<p class="small muted">Calling around…</p>`; setTimeout(() => { box.innerHTML = ctx(() => askPrice(c, el.dataset.ask, el.dataset.sell === "1")); }, 30); });
    app.querySelectorAll("[data-asknow]").forEach((el) => { setTimeout(() => { if (document.body.contains(el)) el.innerHTML = ctx(() => askPrice(c, el.dataset.asknow, el.dataset.sell === "1")); }, 60); });
    // the trade block: the league hears about a player right away, and again at every stop while he's on it
    const call = (id) => ctx(() => { const st = c.phase === "summer" ? callStage(A, summerOf(A, c.run)) : null; return c.phase === "summer" ? (st && !((((A.soff || {})[st] || {}).shop || []).includes(id)) ? shopSummer(A, summerOf(A, c.run), id) : null) : ((A.shop || {})[c.pos] || []).includes(id) || hurtNow(c, PBY[id]) ? null : shopAround(A, id); });
    on("[data-blk]", (el) => { const id = +el.dataset.blk; if (!id) return; g.blk = within(gmData(A), () => { const w = gmNow(A).W; return (g.blk || []).filter((x) => PBY[x] && (w.teamOf[x] || PBY[x].team) === A.team); }); if (g.blk.length >= 8) { alertBox("Eight players at most. Take someone off the block first."); return; } g.blk = (g.blk || []).filter((x) => x !== id).concat(id); const n = call(id), nm = ctx(() => (PBY[id] || {}).name); gmSave(g); if (!location.hash.startsWith("#/gm/trades")) location.hash = "#/gm/trades"; else renderGM(); alertBox(n ? `${nm} is on the trade block. ${n} team${n === 1 ? "" : "s"} called: the offers are under Offers.` : `${nm} is on the trade block. ${n === 0 ? "No fair offer yet; teams will keep calling as long as he's on it." : "Teams will call at the next stop."}`); });
    on("[data-x19]", (el) => { const id = +el.dataset.x19, yr = +el.dataset.y, y = window.scrollY; let msg = ""; ctx(() => { const p = PBY[id], z = { ...(A.x19 || {}) }; if (isX19(A, p, yr)) { z[yr] = 0; msg = `${p.name} goes back to junior in ${seasonLabel(yr)}. Your 19-year-old exception is free.`; } else { const u = x19Of(c, yr), was = u && u !== id ? PBY[u] : null, sg = p.aav == null && !p.sgd && !(A.sgn || {})[id]; z[yr] = id; if (sg) A.sgn = { ...(A.sgn || {}), [id]: 1 }; msg = `${p.name} plays for your AHL team in ${seasonLabel(yr)} as your 19-year-old exception${was ? `; ${was.name} goes back to junior` : ""}.${sg ? " He signed his entry-level deal: it starts when he plays for you, and he's off your cap in the minors." : ""}`; } A.x19 = z; }); gmSave(g); renderGM(); window.scrollTo(0, y); alertBox(msg); });
    on("[data-sgn]", (el) => { const id = +el.dataset.sgn, y = window.scrollY; let nm = "", on1 = 0; ctx(() => { nm = (PBY[id] || {}).name || "He"; const z = { ...(A.sgn || {}) }; if (z[id]) { delete z[id]; if (A.x19) A.x19 = Object.fromEntries(Object.entries(A.x19).map(([k, v]) => [k, v === id ? 0 : v])); } else { z[id] = 1; on1 = 1; } A.sgn = z; }); gmSave(g); renderGM(); window.scrollTo(0, y); alertBox(on1 ? `${nm} signed his entry-level deal. He stays in the minors, off your cap, until you put him on the team.` : `${nm} is unsigned again.`); });
    on("[data-unblk]", (el) => { g.blk = (g.blk || []).filter((x) => x !== +el.dataset.unblk); gmSave(g); renderGM(); });
    const bs = document.getElementById("blksel"); if (bs) bs.onchange = () => { if (!bs.value) return; const b = document.createElement("button"); b.dataset.blk = bs.value; b.hidden = true; app.appendChild(b); wireGM(c); b.click(); };
    // call-ups, men sent down and extensions
    const sure = (el, t) => { if (el.dataset.sure) return true; el.dataset.sure = 1; el.textContent = t; return false; }, push = (m) => { ctx(() => { A.moves.push({ ...m, t: c.t, at: m.po ? (poGL(A) ? poPos(c) : poSeg(A.rev.po + 1, 1)) : c.pos }); if (m.po) poLines({ ...c, W: gmNow(A).W }); }); gmSave(g); renderGM(); };      // a playoff signing's value counts from the next game (poLines)
    on("[data-upall]", () => { const sg = ctx(() => skaterGap(c)); if (!sg) return; let room = c.room; const got = [], skip = [];
      sg.ks.forEach((k) => { const em = ctx(() => emergFor(c, k.p)); if (k.cost > room + 1e-9 && k.cost > 0 && !em) { skip.push(k.p.name); return; } ctx(() => { A.moves.push({ ...(em ? { ...k.m, er: 1 } : k.m), t: c.t, at: c.pos }); }); room -= Math.max(0, k.cost); got.push(k.p.name); });
      gmSave(g); renderGM(); alertBox(`${got.length ? `Up with the team: ${got.join(", ")}. Your coach puts them in the lines unless you set them yourself.` : ""}${skip.length ? ` Not enough cap room for ${skip.join(", ")}: trade or send down a contract, or sign a cheap free agent.` : ""}`); });
    on("[data-up]", (el) => { const k = ctx(() => kidsOf(c).find((x) => x.p.id === +el.dataset.up)); if (!k || k.no) return; if (ctx(() => D.rv >= 5 && c.pos >= dlIdx()) && A.moves.filter((m) => (m.type === "up" || m.el) && m.at >= ctx(() => dlIdx()) && !m.jrr && !m.er && !m.col).length >= 4 && !k.m.jrr && !k.m.col && !ctx(() => emergFor(c, k.p))) { alertBox("Only four regular call-ups are allowed after the deadline, and you've used them. Emergency recalls, players coming from junior and college players signing off your reserve list don't count."); return; } const em = k.cost > c.room + 1e-9 && k.cost > 0 && ctx(() => emergFor(c, k.p));
      if (k.cost > c.room + 1e-9 && k.cost > 0 && k.m.po) { alertBox(`He'd cost ${money(k.cost)} against the cap and you have ${money(c.room)}. Trades are closed until the summer, so you can't make room now: he can sign his deal in the summer.`); return; }
      if (k.cost > c.room + 1e-9 && k.cost > 0 && !em) { alertBox(`He'd cost ${money(k.cost)} against the cap and you have ${money(c.room)}. A hurt player's cap hit still counts while he's out (only long-term injured reserve, for a man out 10+ games and 24+ days, gives room), and you still have enough healthy ${k.p.grp === "G" ? "goalies (2)" : k.p.grp === "D" ? "defencemen (6)" : "forwards (12)"} that this isn't an emergency recall. You can play on as you are: the next man up plays. Or make room by sending someone down (his page) or trading a contract.`); return; }
      push(ctx(() => emergFor(c, k.p)) ? { ...k.m, er: 1 } : k.m); alertBox(em ? `${k.p.name} is up on an emergency recall: you were short of healthy ${k.p.grp === "G" ? "goalies" : k.p.grp === "D" ? "defencemen" : "forwards"}, so the CBA lets him come up over the cap until your hurt players are back. Put him in your lines under My team.` : k.m.col ? `${k.p.name} ${k.m.eu ? "comes over from Europe" : "leaves college"} and signs his entry-level deal (${money(k.m.aav)} × ${k.m.y}); ${ctx(() => D.rv >= 22 && slideOk(k.p)) ? "if he plays fewer than 10 NHL games this season, playoffs included, it slides and starts next season, otherwise this season is its first year" : "this season is its first year"}. He can play ${k.m.po ? "in these playoffs from the next game" : "the rest of the season and the playoffs"}: ${k.m.po ? "your coach dresses him if he's among your best, or put him in your playoff lines under My team (the playoff cap counts the men you dress)" : "put him in your lines under My team"}.` : `${k.p.name} is up with the team. Put him in your lines under My team.`); });
    on("#autocut", () => { const out = []; ctx(() => { const n = overRoster(c); cutList(c).slice(0, n).forEach((x) => { const r = sendDown(c, x.p); if (!r.m) return; A.moves.push({ ...r.m, t: c.t, at: c.pos }); out.push(r.m.type === "down" ? x.p.name : `${x.p.name} (claimed by ${tname(r.m.b)})`); }); }); gmSave(g); renderGM(); if (out.length) alertBox(`Sent down: ${out.join(", ")}.`); });
    on("[data-down]", (el) => { if (!sure(el, el.dataset.how === "ahl" ? "Tap again: he uses your exception" : "Tap again to send him down")) return; const r = ctx(() => sendDown(c, PBY[+el.dataset.down], el.dataset.how)); if (r.m) push(r.m); alertBox(r.msg); });
    if (c.phase === "season") wireTalks(c, null);
    app.querySelectorAll("details[data-ba]").forEach((d) => { d.ontoggle = () => { const box = d.querySelector(".ba"); if (d.open && !box.innerHTML) box.innerHTML = ctx(() => linesBA(c, +d.dataset.ba)); }; });
    app.querySelectorAll("tr[data-gp]").forEach((r) => { r.onclick = (e) => { if (e.target.closest("button,a,select,input")) return; location.hash = "#/gm/p/" + r.dataset.gp; }; });
  }

  /* ---- Home ---- */
  function stripOf(c, a) {                          // a team's key numbers with league ranks
    const T = c.z && c.z.T, me = T && T[a], names = D.teams.map((x) => x.team); if (!me || !me.gp) return "";
    const r = (f, low) => { const v = f(T[a]); return `<span class="rk ${((x) => (x <= 10 ? "hi" : x >= 22 ? "lo" : ""))(rankIn(names.map((b) => f(T[b])), v, low))}">${ordinal(rankIn(names.map((b) => f(T[b])), v, low))}</span>`; };
    const gf = (x) => x.gf / x.gp, ga = (x) => x.ga / x.gp, pp = (x) => x.ppg / Math.max(1, x.ppo), pk = (x) => 1 - x.pkg / Math.max(1, x.pko);
    return stat("Goals for a game", gf(me).toFixed(2), r(gf)) + stat("Goals against", ga(me).toFixed(2), r(ga, true)) + stat("Power play", pct(pp(me), 1), r(pp)) + stat("Penalty kill", pct(pk(me), 1), r(pk));
  }
  const lastTen = (T) => { const l = T.res.slice(-10), w = l.filter((x) => x.w).length, o = l.filter((x) => !x.w && x.ot).length; return l.length ? `${w}-${l.length - w - o}-${o}` : "–"; };
  const streak = (T) => { const r = T.res; if (!r.length) return "–"; const k = (x) => (x.w ? "W" : x.ot ? "OT" : "L"), z = k(r[r.length - 1]); let n = 0; for (let i = r.length - 1; i >= 0 && k(r[i]) === z; i--) n += 1; return z + n; };
  function gamesList(T, n) {
    const l = T.res.slice(-n).reverse(); if (!l.length) return "";
    return `<ul class="glist">${l.map((x) => `<li><span class="muted">${dayText(gmDate(x.d))}</span> <b class="${x.w ? "win" : "loss"}">${x.w ? "W" : "L"}</b> ${x.gf}–${x.ga}${x.so ? " SO" : x.ot ? " OT" : ""} <span class="muted">${x.home ? "vs" : "at"}</span> <a href="#/gm/t/${x.opp}">${x.opp}</a></li>`).join("")}</ul>`;
  }
  const skLine = (q) => `${q.g} G, ${q.a} A, ${q.g + q.a} P in ${q.gp}`;
  function leadersOf(c, a, n) {
    const S = c.z && c.z.S; if (!S) return "";
    const on = rosterIn(c.W, a).filter((p) => S[p.id] && S[p.id].gp), sk = on.filter((p) => p.grp !== "G").sort((x, y) => (S[y.id].g + S[y.id].a) - (S[x.id].g + S[x.id].a)).slice(0, n), gl = on.filter((p) => p.grp === "G").sort((x, y) => S[y.id].gp - S[x.id].gp)[0];
    return sk.length ? `<ul class="alist small">${sk.map((p) => `<li>${gmp(p)}: ${skLine(S[p.id])}</li>`).join("")}${gl ? `<li>${gmp(gl)}: ${S[gl.id].w}-${S[gl.id].l}-${S[gl.id].otl}, ${svOf(S[gl.id])} save %</li>` : ""}</ul>` : "";
  }
  const svOf = (q) => (q.sa ? (1 - q.ga / q.sa).toFixed(3).replace(/^0/, "") : "–");
  function gmHome(c) {
    if (c.phase === "playoffs") return homePlayoffs(c);
    if (c.phase === "summer") return homeSummer(c);
    const { A, t, pos, segs, run, W } = c, V = partsAll(A, W, pos), gaps = gapsOf(V, t), offers = offersAt(A, pos).filter((o) => o.st === "open" && o.give.every((x) => holds(W, t, x)) && o.get.every((x) => holds(W, o.from, x))), dl = segs - 1;
    const div = team(t).div, pts = (k) => (run ? run.pts[k] : D.teams[k].pts || 0), place = rankIn(D.teams.map((x, k) => (x.div === div ? pts(k) : -1)), pts(c.i)), moves = run ? run.moves : [];
    const need = gaps.filter((x) => x.rank >= 17).slice(0, 3), big = moves.slice().sort((x, y) => y.size - x.size).slice(0, 4).sort((x, y) => y.day - x.day), hole = linesNow(A, W, pos).L, miss = hole.F.flat().concat(hole.D.flat(), hole.G).filter((x) => !x).length;
    const exp = PL.players.filter((p) => (W.teamOf[p.id] || p.team) === t && p.status === "roster" && p.exp === YR() + 1 && !p.ext && p.value > 1);
    const start = pos === 0 && !MID(), gg = goalieGap(c);
    return { html: `<div class="card" id="stage"><h2 style="margin-top:0">${stopTitle(pos)}</h2>
        <div class="stats tight">${start ? (projOf(team(t)) ? stat("Projected points", Math.round(projOf(team(t))), rank32(rankIn(D.teams.map(projOf), projOf(team(t)))) + " of 32") : "") : stat("Record", recOf(c.me), `${ptOf(c.me)} points, ${ordinal(place)} in the ${esc(DIV[div] || div)}`)}${stat("Playoff chances", pctSmart(c.odds), c.mode === "win" ? "win-now team" : c.mode === "reb" ? "rebuilding team" : "in between")}${stripOf(c, t)}${stat("Lineup strength", ordinal(V.rank[t].all), "of 32 teams")}${stat("Cap room", money(c.room), c.room < 0 ? "over the cap" : "this season")}</div>
        ${((sg) => (sg ? `<p class="small" style="margin:10px 0 0"><b class="loss">You have ${sg.n} healthy skaters (${sg.nF} forwards, ${sg.nD} defencemen); every team dresses 18.</b> ${sg.ks.length ? `<button class="linkbtn" data-upall="1">Call up ${sg.ks.length === 1 ? esc(sg.ks[0].p.name) : `the best ${sg.ks.length}: ${sg.ks.map((k) => esc(k.p.name)).join(", ")}`}</button>${sg.ks.length < sg.need ? ` and sign ${sg.need - sg.ks.length} free agent${sg.need - sg.ks.length === 1 ? "" : "s"}` : ""}` : `Sign free agents (<a href="#/gm/fa">Free agents</a>): nobody in your system can come up.`}</p>` : ""))(skaterGap(c))}${((u) => (u > 0 ? `<p class="small" style="margin:10px 0 0"><b class="loss">Your payroll is ${money(u)} under the salary floor of ${money(floorIn(YR()))}, so you can't play on.</b> Every team has to spend at least the floor during the season: trade for a contract or sign a free agent (<a href="#/gm/fa">Free agents</a>).</p>` : ""))(floorGap(c))}
        ${overCap(c) ? `<p class="small" style="margin:10px 0 0"><b class="loss">You're ${money(-(c.room + emergOf(c)))} over the cap, so you can't play on.</b> <a href="#capout">See the ways to get under it</a> below.</p>` : ""}${gg ? `<p class="small" style="margin:10px 0 0"><b class="loss">You have ${gg.n ? "only one healthy goalie" : "no healthy goalie"}; every team dresses two.</b> ${gg.k ? `Call one up before you play on (an emergency recall, allowed over the cap): <button class="linkbtn" data-up="${gg.k.p.id}">Call up ${esc(gg.k.p.name)}</button> <span class="muted">(${gg.k.how})</span>` : "Nobody in your system can come up: sign a free-agent goalie (Free agents) or trade for one. You can play on meanwhile."}</p>` : ""}<p style="margin:10px 0 0" class="btnrow"><button class="btn" ${overCap(c) || (gg && gg.k) ? "disabled" : ""} data-play="${pos + 1}">${pos < segs - 1 ? `Play to ${stopName(pos + 1)}` : "Play to the end of the season"}</button> ${pos < dl - 1 ? `<button class="more" ${overCap(c) || (gg && gg.k) ? "disabled" : ""} data-play="${dl}">To the deadline</button>` : ""} ${pos < segs - 1 ? `<button class="more" ${overCap(c) || (gg && gg.k) ? "disabled" : ""} data-play="${segs}">To the end</button>` : ""}</p>${D.rv >= 9 && injOn(c.A) ? ((v) => `<p class="small muted" style="margin:6px 0 0">${["Doesn't pause for injuries", "Pauses the day after one of your players is hurt for a week or more", "Pauses the day after any of your players is hurt"][v]}${v && r11(c.A, c.pos) ? ", and the day he's healthy again" : ""}. <button class="linkbtn" data-ist="${(v + 1) % 3}">Change</button></p>`)(c.A.ist == null ? 1 : c.A.ist) : ""}</div>
      ${rosterCard(c)}${capOutCard(c)}${waiverCard(c)}<div class="grid2"><div class="card"><h2 style="margin-top:0">What you need</h2>${need.length ? `<ul class="alist">${need.map((x) => `<li><b>${x.label}</b>: ${rank32(x.rank)} of 32</li>`).join("")}</ul>` : `<p class="small">No weak spot: every part of the lineup is in the top half of the league.</p>`}
          <p class="small muted">Prospects ${ordinal(V.rank[t].pros)}, draft picks ${ordinal(V.rank[t].picks)} of 32.</p><p style="margin-bottom:0"><a href="#/gm/needs">See your needs and who could fix them</a></p></div>
        <div class="card"><h2 style="margin-top:0">To do</h2><ul class="alist"><li>${offers.length ? `<a href="#/gm/trades"><b>${offers.length} trade offer${offers.length === 1 ? "" : "s"}</b></a> to answer` : `<a href="#/gm/trades/find">Find a player</a> or put one on the <a href="#/gm/trades/block">trade block</a>`}</li><li><a href="#/gm/team">Set your lines</a>${miss ? ` <b>(${miss} empty spot${miss === 1 ? "" : "s"})</b>: you can still play, a man short in ${miss === 1 ? "that spot" : "those spots"}, or call someone up under My team → Players` : ""}</li>${c.room < 0 ? `<li>You're ${money(-c.room)} over the cap: move a contract</li>` : ""}${exp.length ? `<li>${exp.length} contract${exp.length === 1 ? "" : "s"} end this summer: ${exp.sort((a, b) => b.value - a.value).slice(0, 4).map(gmp).join(", ")}${exp.length > 4 ? "…" : "."} <a href="#/gm/team/cap">Talk to them</a></li>` : ""}<li><a href="#/gm/fa">Free agents</a> still unsigned</li></ul></div></div>
      ${pos === 0 ? progHtml(c, 0) : ""}${ownerCard(c)}${pos > 0 ? hurtCard(c) + trendCard(c) : ""}${pos > 0 || MID() ? aroundCard(c) + racesCard(c) : ""}${watchCard(c)}${start ? previewCard(c) + newsCard(t) : ""}
      <div class="grid2">${c.me && c.me.res.length ? `<div class="card"><h2 style="margin-top:0">Last games</h2>${gamesList(c.me, 8)}<p class="small muted" style="margin-bottom:0">Last ten: ${lastTen(c.me)} · streak ${streak(c.me)}</p></div>` : ""}${leadersOf(c, t, 5) ? `<div class="card"><h2 style="margin-top:0">Your leaders</h2>${leadersOf(c, t, 6)}</div>` : ""}</div>
      ${big.length ? `<div class="card"><h2 style="margin-top:0">Biggest trades so far</h2><ul class="alist small">${big.map((m) => `<li>${aiText(m)}</li>`).join("")}</ul><p style="margin-bottom:0"><a href="#/gm/trades">All ${moves.length} trades, with lines before and after</a></p></div>` : ""}` };
  }

  /* ---- Playoffs and lottery, revealed as you go ---- */
  const ROUND = ["", "Round 1", "Round 2", "Conference finals", "Stanley Cup Final"];
  // a round played game by game: the series score after the first g games of every series in round r
  const soFar = (s, g) => { const l = s.games.slice(0, g), w = (x) => (x.gf[0] > x.gf[1] ? x.home : x.away); return [l.filter((x) => w(x) === s.a).length, l.filter((x) => w(x) === s.b).length]; };
  const gameText = (x, me) => { const h = x.home, a = x.away; return `${esc(a)} ${x.gf[1]} at ${esc(h)} ${x.gf[0]}${x.ot ? " (OT)" : ""}`; };
  function bracketHtml(c, shown) {                  // shown: rounds already played
    const po = playoffsOf(c.A, c.run); if (!po) return "";
    const pg = c.A.rev && c.A.rev.pg && c.A.rev.pg.r === shown + 1 ? c.A.rev.pg.g : 0;
    const S = po.series, half = (o) => [[S[o], S[o + 1], S[o + 3], S[o + 4]], [S[o + 2], S[o + 5]], [S[o + 6]]], cols = [0, 1, 2].map((k) => half(0)[k].concat(half(7)[k])).concat([[S[14]]]);
    const row = (s, a, n, on) => `<div class="bt ${on && s.w === a ? "w" : ""} ${a === c.t ? "me" : ""}"><span>${a}</span><b>${on ? n : ""}</b></div>`;
    const cell = (s, r) => { if (r > shown + 1) return `<div class="bs"><div class="bt">–</div><div class="bt">–</div></div>`; const part = r === shown + 1 && pg, f = part ? soFar(s, pg) : s.n, done = r <= shown || (part && pg >= s.games.length); return `<div class="bs" title="${esc(tname(s.a))} – ${esc(tname(s.b))}">${row(s, s.a, f[0], done || part)}${row(s, s.b, f[1], done || part)}</div>`.replace(done ? "" : /class="bt w /g, done ? "" : 'class="bt '); };
    return `<div class="bracket">${cols.map((l, k) => `<div class="bcol"><div class="bh">${["Round 1", "Round 2", "Conf. finals", "Final"][k]}</div><div class="bcells">${l.map((s) => cell(s, k + 1)).join("")}</div></div>`).join("")}</div>`;
  }
  function mySeries(c, shown) {
    const po = playoffsOf(c.A, c.run); if (!po) return "";
    const l = po.series.filter((s) => s.r <= shown && (s.a === c.t || s.b === c.t)); if (!l.length) return "";
    return l.slice(-1).map((s) => { const opp = s.a === c.t ? s.b : s.a; return `<p class="small" style="margin:8px 0 2px"><b>Your ${ROUND[s.r].toLowerCase()} series ${s.w === c.t ? "won" : "lost"} against ${esc(tname(opp))}</b></p><ul class="glist">${s.games.map((x, i) => { const h = x.home === c.t, a = h ? x.gf[0] : x.gf[1], b = h ? x.gf[1] : x.gf[0]; return `<li>Game ${i + 1} <b class="${a > b ? "win" : "loss"}">${a > b ? "W" : "L"}</b> ${a}–${b}${x.ot ? " OT" : ""} <span class="muted">${h ? "home" : "away"}</span></li>`; }).join("")}</ul>`; }).join("");
  }
  function poLeaders(c) {
    const po = playoffsOf(c.A, c.run), cup = po && po.series[14].w; if (!po) return "";
    const l = Object.entries(po.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p.grp !== "G").sort((x, y) => (y.q.g + y.q.a) - (x.q.g + x.q.a) || y.q.g - x.q.g), mvp = l.find((x) => (c.W.teamOf[x.p.id] || x.p.team) === cup);
    return `<p class="small"><b>Playoff scoring:</b> ${l.slice(0, 5).map((x) => `${gmp(x.p)} ${x.q.g + x.q.a}`).join(", ")}.${mvp ? ` Best on the champions: ${gmp(mvp.p)}, ${skLine(mvp.q)}.` : ""}</p>`;
  }
  /* ---- Owner goals (an option at the start) ----
     Three goals a season, set from where the team stands when it starts: a result it has
     roughly even odds of reaching, its biggest weakness (or its future, for a rebuilding
     team), and one about the cap, the next first-round pick or a young player. Plus one
     for the long run. Trust starts at 60; meeting a goal adds its points, missing it takes
     them off, a Stanley Cup adds 15. At zero you're fired. */
  const OWN_PTS = [14, 7, 5], OWN_LONG = 25, OWN_START = 60;
  const ownTrust = (g) => (g.hist || []).reduce((a, h) => (h.own ? Math.max(0, Math.min(100, a + h.own.d)) : a), OWN_START);
  const futureRank = (V, t) => { const f = (a) => V.pros[a] + V.picks[a]; return rankIn(Object.keys(V.pros).map(f), f(t)); };
  const yngOn = (c) => PL.players.filter((p) => (c.W.teamOf[p.id] || p.team) === c.t && p.status === "roster" && p.grp !== "G" && p.age < 23);
  function ownerGoals(c) {                          // set once, at the start of each season
    const { g, A, t, W, pos } = c; if (!g.own || A.goals || c.phase !== "season") return;
    const o = c.odds, V = partsAll(A, W, pos), gap = gapsOf(V, t).filter((x) => x.rank >= 18)[0], xp = Math.round(projOf(team(t)) || (c.run ? c.run.pts[c.i] : 90)), xr = rankIn(D.teams.map(projOf), projOf(team(t))), u = hash32(`own|${g.fz}|${YR()}`) / 4294967296, L = [];
    L.push(o >= 0.88 && xr <= 4 ? { k: "round", n: 2 } : o >= 0.82 ? { k: "round", n: 1 } : o >= 0.5 ? { k: "po" } : { k: "pts", n: xp - (o < 0.2 ? 2 : 1) });
    const f = futureRank(V, t);
    L.push(c.mode === "reb" || !gap ? (c.mode === "win" && gapsOf(V, t)[0].rank > 10 ? { k: "part", p: gapsOf(V, t)[0].k, n: Math.max(8, gapsOf(V, t)[0].rank - 5) } : { k: "future", n: f <= 6 ? 6 : Math.max(5, f - 4) }) : { k: "part", p: gap.k, n: Math.max(15, gap.rank - 8) });
    const own1 = D.picks.some((r) => r.year === YR() + 1 && r.round === 1 && r.original === t && (W.pickOwner[pickKey(r)] || r.owner) === t && r.prob > 0.5), pool = [];
    if (own1) pool.push({ k: "first" }); if (yngOn(c).length) pool.push({ k: "kid", n: MID() ? 60 : 65 }); pool.push({ k: "room", n: 1 });
    L.push(pool[Math.floor(u * pool.length)]);
    A.goals = L;
    if (!g.long || g.long.ok || g.long.by < YR()) g.long = { ...(o >= 0.6 ? { k: "cup", by: YR() + 4 } : o > 0.2 ? { k: "round", n: 2, by: YR() + 3 } : { k: "po", by: YR() + 2 }), from: YR() };
    gmSave(g);
  }
  const partName = (k) => PARTS.find(([x]) => x === k)[1].toLowerCase();
  const goalText = (z) => ({ po: "Make the playoffs", round: z.n === 1 ? "Win a playoff round" : "Reach the conference final", pts: `Finish with at least ${z.n} points`, part: `Get your ${z.p ? partName(z.p) : ""} into the top ${z.n} in the league`, future: `Have a top-${z.n} collection of prospects and draft picks`, first: `Keep your own ${YR() + 1} first-round pick`, kid: `Give a player under 23 a regular job (${z.n} games)`, room: `Finish the season with at least ${money(z.n || 0)} of cap room`, cup: "Win the Stanley Cup" })[z.k];
  function goalState(z, c) {                        // { ok: met so far (or at the end), now: how it stands }
    const { A, t, W, run } = c, end = c.over && !hidden(A), d = end && run.R.detail, r = end ? (d.made.includes(c.i) ? d.outRound[c.i] : 0) : 0, V = z.k === "part" || z.k === "future" ? partsAll(A, W, c.over ? stopDays().length : c.pos) : null;
    if (z.k === "po") return end ? { ok: r > 0, now: ROUND_TXT[r] } : { ok: c.odds >= 0.5, now: `${pctSmart(c.odds)} chance now` };
    if (z.k === "round" || z.k === "cup") return end ? { ok: r > (z.k === "cup" ? 4 : z.n), now: ROUND_TXT[r] } : { ok: c.odds >= 0.85, now: `${pctSmart(c.odds)} to make the playoffs` };
    if (z.k === "pts") { const now = c.run ? c.run.pts[c.i] : team(t).pts || 0, gp = c.me.gp || 0, pace = gp ? Math.round(now / gp * 84) : Math.round(projOf(team(t))); return end ? { ok: Math.round(d.pts[c.i]) >= z.n, now: `${Math.round(d.pts[c.i])} points` } : { ok: pace >= z.n, now: gp ? `on pace for ${pace}` : `projected ${pace}` }; }
    if (z.k === "part") return { ok: V.rank[t][z.p] <= z.n, now: `${ordinal(V.rank[t][z.p])} now` };
    if (z.k === "future") { const f = futureRank(V, t); return { ok: f <= z.n, now: `${ordinal(f)} now` }; }
    if (z.k === "first") { const ok = D.picks.some((x) => x.year === YR() + 1 && x.round === 1 && x.original === t && (W.pickOwner[pickKey(x)] || x.owner) === t); return { ok, now: ok ? "still yours" : "traded" }; }
    if (z.k === "room") return { ok: c.room >= z.n, now: `${money(c.room)} now` };
    const gp = Math.max(0, ...yngOn(c).map((p) => (c.z && c.z.S[p.id] ? c.z.S[p.id].gp : 0))), share = c.me.gp ? gp / c.me.gp : 0; return { ok: end ? gp >= z.n : share >= z.n / 84, now: `most so far: ${gp} games` };
  }
  function ownEval(c) {                             // the season's verdict, once it's over
    const { g, A } = c; if (!g.own || !A.goals || !c.over || hidden(A)) return null;
    const l = A.goals.map((z, i) => { const x = goalState(z, c); return { t: goalText(z), ok: x.ok, now: x.now, d: x.ok ? OWN_PTS[i] : -OWN_PTS[i] }; }), won = c.run.R.detail.outRound[c.i] === 5, long = g.long && goalState(g.long, c), last = g.long && g.long.by === YR();
    if (won) l.push({ t: "Won the Stanley Cup", ok: true, now: "", d: 15 });
    if (g.long && (long.ok || last)) l.push({ t: `Long-term goal: ${goalText(g.long).toLowerCase().replace("stanley cup", "Stanley Cup")} by ${g.long.by + 1}`, ok: long.ok, now: "", d: long.ok ? OWN_LONG : -OWN_LONG, long: 1 });
    const d = l.reduce((a, x) => a + x.d, 0); return { l, d, trust: Math.max(0, Math.min(100, ownTrust(g) + d)), long: !!(g.long && long.ok) };
  }
  const trustWord = (v) => (v >= 80 ? "The owner is delighted" : v >= 55 ? "The owner is happy with you" : v >= 35 ? "The owner is watching" : v > 0 ? "Your job is in danger" : "You've been fired");
  function ownerCard(c) {
    const { g, A } = c; if (!g.own) return g.fired ? "" : "";
    const ev = ownEval(c), v = ev ? ev.trust : ownTrust(g), bar = `<div class="trust" role="img" aria-label="Trust ${v} of 100"><i style="width:${v}%" class="${v < 35 ? "low" : ""}"></i></div>`;
    if (ev && ev.trust <= 0) return `<div class="card" id="owner"><h2 style="margin-top:0">You've been fired</h2><p class="small">The owner has run out of patience after ${(g.hist || []).length + 1} season${(g.hist || []).length ? "s" : ""}.</p><ul class="alist small">${ev.l.map((x) => `<li><b class="${x.ok ? "win" : "loss"}">${x.ok ? "Met" : "Missed"}</b> ${x.t}${x.now ? ` <span class="muted">(${x.now})</span>` : ""}</li>`).join("")}</ul><p class="btnrow" style="margin-bottom:0"><a class="btn" style="text-decoration:none" href="#/gm/review">See the review of your run</a> <a class="more" style="text-decoration:none" href="#/gm/menu/new">Start a new game</a> <button class="more" id="ownoff">Keep playing without an owner</button></p></div>`;
    const row = (z) => { const x = goalState(z, c); return `<li>${goalText(z)} <span class="${x.ok ? "win" : "muted"}">· ${x.now}</span></li>`; };
    return `<div class="card" id="owner"><h2 style="margin-top:0">Owner</h2><div class="small"><b>${trustWord(v)}</b> · trust ${v} of 100${ev ? ` (${ev.d >= 0 ? "+" : "−"}${Math.abs(ev.d)} this season)` : ""}</div>${bar}${ev ? `<ul class="alist small">${ev.l.map((x) => `<li><b class="${x.ok ? "win" : "loss"}">${x.ok ? "Met" : "Missed"}</b> ${x.t}${x.now ? ` <span class="muted">(${x.now})</span>` : ""} <span class="muted">${x.d > 0 ? "+" : "−"}${Math.abs(x.d)}</span></li>`).join("")}</ul>` : A.goals ? `<div class="small" style="margin-top:8px"><b>This season</b></div><ul class="alist small">${A.goals.map(row).join("")}</ul>` : ""}${g.long && !(ev && (ev.long || g.long.by === YR())) ? `<div class="small"><b>By ${g.long.by + 1}:</b> ${goalText(g.long).toLowerCase().replace("stanley cup", "the Stanley Cup").replace("the the", "the")}</div>` : ""}</div>`;
  }
  function ownerLog(c) {
    const { g } = c, l = (g.hist || []).filter((h) => h.own), ev = ownEval(c); if (!g.own || (!l.length && !ev)) return "";
    return `<div class="card"><h2 style="margin-top:0">Owner goals by season</h2>${l.map((h) => [h.y, h.own]).concat(ev ? [[YR(), ev]] : []).reverse().map(([y, o]) => `<p class="small"><b>${seasonLabel(y)}:</b> ${o.l.map((x) => `<span class="${x.ok ? "win" : "loss"}">${x.ok ? "✓" : "✗"}</span> ${x.t}`).join(" · ")} <span class="muted">(${o.d >= 0 ? "+" : "−"}${Math.abs(o.d)})</span></p>`).join("")}</div>`;
  }

  /* ---- Awards ----
     Simple formulas, tested on the real winners of 2010-11 to 2025-26: best defenceman by
     points + 0.4 x plus-minus picks 11 of 16, best goalie by goals saved above average +
     wins 13 of 16, best rookie by points (10 extra for a defenceman) 10 of 16, MVP by points,
     goals counting a bit more, and team success 9 of 16 (2 of the 16 were goalies). */
  const TROPHIES = [["hart", "Most valuable player", "Hart"], ["ross", "Most points", "Art Ross"], ["rocket", "Most goals", "Rocket Richard"], ["norris", "Best defenceman", "Norris"], ["vezina", "Best goalie", "Vezina"], ["calder", "Best rookie", "Calder"], ["smythe", "Playoff MVP", "Conn Smythe"], ["pres", "Best record", "Presidents' Trophy"]];
  // a rookie: 26 or younger, no earlier season of more than 25 NHL games, at most one of six or more
  function isRookie(p) {
    const hs = (p.hs || []).filter((h) => h[0] < YR()), before = p.c0 != null ? p.c0 : p.cgp - (YR() === 2026 ? p.gp : 0);
    return p.age < 27.3 && before <= 25 && !hs.some((h) => h[2] > 25) && hs.filter((h) => h[2] >= 6).length + (before >= 6 ? 1 : 0) < 2;
  }
  function awardsOf(X, run, po) {                   // [key, player id, name, team, line]; call inside the season's data
    const z = run && statsOf(X, run); if (!z) return [];
    const tm = (p) => run.W.teamOf[p.id] || p.team, T = z.T, pc = (p) => { const t = T[tm(p)]; return t && t.gp ? (2 * t.w + t.otl) / (2 * t.gp) : 0.55; }, l = Object.entries(z.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.q.gp >= 20), sk = l.filter((x) => x.p.grp !== "G"), gl = l.filter((x) => x.p.grp === "G" && x.q.gp >= 30), best = (xs, f) => xs.map((x) => [f(x), x]).sort((a, b) => b[0] - a[0]).map((x) => x[1])[0];
    const pt = (x) => x.q.g + x.q.a, G = Object.entries(z.S).filter(([id]) => PBY[id] && PBY[id].grp === "G").map((x) => x[1]), la = G.reduce((a, q) => a + q.ga, 0) / Math.max(1, G.reduce((a, q) => a + q.sa, 0)), gs = (x) => x.q.sa * la - x.q.ga, gline = (q) => `${q.w} wins, ${svOf(q)}`;
    const top = Object.keys(T).sort((x, y) => (2 * T[y].w + T[y].otl) - (2 * T[x].w + T[x].otl) || T[y].w - T[x].w)[0], out = [], put = (k, x, f) => { if (x) out.push([k, x.p.id, x.p.name, tm(x.p), f(x.q)]); };
    put("hart", best(sk, (x) => 1.3 * x.q.g + x.q.a + 80 * (pc(x.p) - 0.55)), skLine); put("ross", best(sk, (x) => pt(x) + x.q.g / 1000), skLine); put("rocket", best(sk, (x) => x.q.g - x.q.gp / 1000), (q) => `${q.g} goals`);
    put("norris", best(sk.filter((x) => x.p.grp === "D"), (x) => pt(x) + 0.4 * x.q.pm), skLine); put("vezina", best(gl, (x) => gs(x) + x.q.w), gline);
    const rk = best(l.filter((x) => isRookie(x.p)), (x) => (x.p.grp === "G" ? 20 + 1.5 * gs(x) : pt(x) + (x.p.grp === "D" ? 10 : 0))); put("calder", rk, rk && rk.p.grp === "G" ? gline : skLine);
    if (po) { const P = playoffsOf(X, run), cup = P && P.series[14].w, w = P && best(Object.entries(P.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && tm(x.p) === cup), (x) => (x.p.grp === "G" ? 12 + 1.4 * gs(x) : pt(x) + x.q.g / 10)); put("smythe", w, w && w.p.grp === "G" ? gline : skLine); }
    out.push(["pres", 0, "", top, `${recOf(T[top])}, ${ptOf(T[top])} points`]);
    return out;
  }
  // the races so far (same formulas as the awards, top three each), for the Home page during the season
  function racesOf(X, run, z0, W) {                // z0, W: the stats and world already worked out (on day one there's no run yet)
    const z = z0 || (run && statsOf(X, run)); if (!z) return null; W = W || (run && run.W) || { teamOf: {} };
    const tm = (p) => W.teamOf[p.id] || p.team, T = z.T, tg = Math.max(1, ...Object.values(T).map((t) => t.gp || 0)), pc = (p) => { const t = T[tm(p)]; return t && t.gp ? (2 * t.w + t.otl) / (2 * t.gp) : 0.55; };
    const l = Object.entries(z.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.q.gp >= Math.max(5, 0.4 * tg)), sk = l.filter((x) => x.p.grp !== "G"), gl = l.filter((x) => x.p.grp === "G" && x.q.gp >= 0.4 * tg);
    const G = Object.entries(z.S).filter(([id]) => PBY[id] && PBY[id].grp === "G").map((x) => x[1]), la = G.reduce((a, q) => a + q.ga, 0) / Math.max(1, G.reduce((a, q) => a + q.sa, 0)), gs = (x) => x.q.sa * la - x.q.ga, pt = (x) => x.q.g + x.q.a;
    const top = (xs, f) => xs.map((x) => [f(x), x]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]), gline = (q) => `${q.w} wins, ${svOf(q)}`;
    if (tg < 10) return null;
    return [["hart", top(sk, (x) => 1.3 * x.q.g + x.q.a + 80 * (pc(x.p) - 0.55)), skLine], ["ross", top(sk, (x) => pt(x) + x.q.g / 1000), skLine], ["rocket", top(sk, (x) => x.q.g - x.q.gp / 1000), (q) => `${q.g} goals in ${q.gp}`],
      ["norris", top(sk.filter((x) => x.p.grp === "D"), (x) => pt(x) + 0.4 * x.q.pm), skLine], ["vezina", top(gl, (x) => gs(x) + x.q.w), gline],
      ["calder", top(l.filter((x) => isRookie(x.p)), (x) => (x.p.grp === "G" ? 20 + 1.5 * gs(x) : pt(x) + (x.p.grp === "D" ? 10 : 0))), (q) => (q.w != null && q.sa ? gline(q) : skLine(q))]].map(([k, xs, f]) => ({ k, xs: xs.map((x) => ({ p: x.p, t: tm(x.p), line: x.p.grp === "G" ? gline(x.q) : f(x.q) })) })).filter((r) => r.xs.length);
  }
  // around the league: a few headlines made from the numbers (hot and cold teams, scoring paces, the best goalie, a star
  // who's hurt, the race in your division), so a stop reads like a news page and not only like a table
  function aroundCard(c) {
    const z = c.z; if (!z || !z.T || c.phase !== "season") return "";
    const T = z.T, ab = Object.keys(T).filter((a) => T[a] && T[a].res && T[a].res.length >= 6); if (ab.length < 16) return "";
    const n82 = (D.timing && D.timing.season_games) || 82, l10 = (a) => T[a].res.slice(-10).reduce((x, r) => x + (r.w ? 2 : r.ot ? 1 : 0), 0), out = [];
    const hot = ab.slice().sort((x, y) => l10(y) - l10(x))[0], cold = ab.slice().sort((x, y) => l10(x) - l10(y))[0];
    const wst = (a) => { const r = T[a].res; let k = 0; for (let i = r.length - 1; i >= 0 && r[i].w; i--) k++; return k; }, ws = ab.slice().sort((x, y) => wst(y) - wst(x))[0];
    out.push(`<b>Hottest:</b> ${esc(tname(hot))}, ${lastTen(T[hot])} in their last ${Math.min(10, T[hot].res.length)}${wst(ws) >= 5 ? `; ${ws === hot ? "they've" : `${esc(tname(ws))} have`} won ${wst(ws)} straight` : ""}. <b>Coldest:</b> ${esc(tname(cold))}, ${lastTen(T[cold])} in their last ${Math.min(10, T[cold].res.length)}.`);
    const sk = Object.entries(z.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.p.grp !== "G" && x.q.gp >= 15), tg = (x) => { const t = T[c.W.teamOf[x.p.id] || x.p.team]; return t && t.gp ? t.gp : x.q.gp; };
    const pace = (x, v) => Math.round(v / Math.max(1, tg(x)) * n82), pts = sk.slice().sort((a, b) => (b.q.g + b.q.a) - (a.q.g + a.q.a))[0], gl = sk.slice().sort((a, b) => b.q.g - a.q.g)[0];
    if (pts) out.push(`<b>Scoring:</b> ${gmp(pts.p)} leads with ${pts.q.g + pts.q.a} points, on pace for ${pace(pts, pts.q.g + pts.q.a)}${gl ? `; ${gl.p.id === pts.p.id ? "he also leads in goals" : `${gmp(gl.p)} leads in goals`} with ${gl.q.g}, on pace for ${pace(gl, gl.q.g)}` : ""}.`);
    const G = Object.entries(z.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.p.grp === "G" && x.q.sa && x.q.gp >= 0.4 * Math.max(...ab.map((a) => T[a].gp)));
    const bg = G.sort((a, b) => (1 - b.q.ga / b.q.sa) - (1 - a.q.ga / a.q.sa))[0]; if (bg) out.push(`<b>In net:</b> ${gmp(bg.p)} has the best save percentage among regulars, ${svOf(bg.q)} in ${bg.q.gp} games.`);
    if (injOn(c.A)) { const h = PL.players.filter((p) => p.status === "roster" && (c.W.teamOf[p.id] || p.team) !== c.t && p.value >= 8).map((p) => [p, hurtNow(c, p)]).filter((x) => x[1]).sort((a, b) => b[0].value - a[0].value)[0]; if (h) out.push(`<b>Hurt:</b> ${gmp(h[0])} (${esc(c.W.teamOf[h[0].id] || h[0].team)}) is out: ${esc(injName(c.A, h[0], h[1]))}, ${backText(h[1])}.`); }
    const div = team(c.t) && team(c.t).div, dv = ab.filter((a) => team(a) && team(a).div === div).sort((x, y) => ptOf(T[y]) - ptOf(T[x]) || T[x].gp - T[y].gp), me = dv.indexOf(c.t);
    if (me >= 0 && dv.length > 1) { const up = me > 0 ? dv[me - 1] : null, dn = dv[me + 1]; out.push(`<b>Your division:</b> ${ordinal(me + 1)} in the ${esc(DIV[div] || div)}${up ? `, ${ptOf(T[up]) - ptOf(T[c.t])} point${ptOf(T[up]) - ptOf(T[c.t]) === 1 ? "" : "s"} behind ${esc(tname(up))}` : `, ${ptOf(T[c.t]) - ptOf(T[dn])} point${ptOf(T[c.t]) - ptOf(T[dn]) === 1 ? "" : "s"} ahead of ${esc(tname(dn))}`} (games played: you ${T[c.t].gp}, them ${T[up || dn].gp}).`); }
    return `<div class="card"><h2 style="margin-top:0">Around the league</h2><ul class="alist small">${out.map((x) => `<li>${x}</li>`).join("")}</ul></div>`;
  }
  function racesCard(c) {
    const R = racesOf(c.A, c.run, c.z, c.W); if (!R || !R.length) return "";
    return `<details class="card" ${R.some((r) => r.xs.some((x) => x.t === c.t)) ? "open" : ""}><summary><b>Award races</b> <span class="muted small">· the leaders so far, by the same formulas as the awards</span></summary><div class="races">${R.map((r) => { const [, l, n] = TROPHIES.find(([k]) => k === r.k); return `<div class="race"><p class="small" style="margin:8px 0 2px"><b>${l}</b> <span class="muted">(${n})</span></p><ol class="alist small" style="margin:0">${r.xs.map((x) => `<li class="${x.t === c.t ? "me" : ""}">${gmp(x.p)} <span class="muted">${esc(x.t)} · ${esc(x.line)}</span></li>`).join("")}</ol></div>`; }).join("")}</div></details>`;
  }
  const awardRow = (a, t) => { const [, l, n] = TROPHIES.find(([k]) => k === a[0]), mine = a[3] === t; return `<li class="${mine ? "me" : ""}"><b>${l}</b> <span class="muted">(${n})</span>: ${a[1] ? `${PBY[a[1]] ? gmp(PBY[a[1]]) : esc(a[2])}, ${mine ? "<b>yours</b>" : esc(a[3])}` : `${mine ? "<b>you</b>" : esc(tname(a[3]))}`} <span class="muted">· ${esc(a[4])}</span></li>`; };
  function awardsCard(c) {
    const l = awardsOf(c.A, c.run, !hidden(c.A) || (c.A.rev && c.A.rev.po >= 4)); if (!l.length) return "";
    return `<div class="card"><h2 style="margin-top:0">${gmLabel()} awards</h2><ul class="alist small awards">${l.map((a) => awardRow(a, c.t)).join("")}</ul></div>`;
  }
  function lotteryHtml(c) {
    const d = c.run.R.detail, names = c.run.R.names, O = [18.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6.0, 5.0, 3.5, 3.0, 2.5, 2.0, 1.5, 0.5, 0.5]; if (!d.order) return "";
    const own = firstOwners(c.W, YR() + 1);
    if (c.A.rev && !c.A.rev.lot) return `<div class="card" id="lottery"><h2 style="margin-top:0">${YR() + 1} draft lottery</h2><p class="small">The 16 teams that missed the playoffs, worst first. Two draws decide picks #1 and #2; a team can move up ten spots at most.</p>
      <ol class="lot" id="lotl">${d.order.map((i, k) => { const a = names[i], o = own[a]; return `<li class="${o === c.t ? "me" : ""}">${esc(tname(a))}${o !== a ? ` <span class="muted">(pick owned by ${o === c.t ? "you" : esc(tname(o))})</span>` : ""} <span class="muted num">${O[k]}%</span></li>`; }).join("")}</ol>
      <p style="margin-bottom:0"><button class="btn" id="lotgo">Hold the lottery</button></p></div>`;
    const by = d.order.slice().sort((x, y) => d.slot[x] - d.slot[y]);
    return `<div class="card"><h2 style="margin-top:0">${YR() + 1} draft lottery</h2><ol class="lot">${by.map((i) => { const a = names[i], o = own[a], mv = d.order.indexOf(i) + 1 - d.slot[i]; return `<li class="${o === c.t ? "me" : ""}">${esc(tname(a))}${o !== a ? ` <span class="muted">(to ${o === c.t ? "you" : esc(tname(o))})</span>` : ""}${mv ? ` <span class="${mv > 0 ? "win" : "loss"}">${mv > 0 ? "▲" : "▼"}${Math.abs(mv)}</span>` : ""}</li>`; }).join("")}</ol></div>`;
  }
  const firstOwners = (W, y) => { const own = {}, pr = {}; D.picks.filter((r) => r.year === y && r.round === 1).forEach((r) => { const o = W.pickOwner[pickKey(r)] || r.owner; if (pr[r.original] == null || r.prob > pr[r.original]) { pr[r.original] = r.prob; own[r.original] = o; } }); return own; };
  function seasonLine(c) { const d = c.run.R.detail; return `<p><b>${esc(team(c.t).name)}: ${Math.round(d.pts[c.i])} points (${recOf(c.me)})</b>, ${ordinal(rankIn(d.pts, d.pts[c.i]))} in the league. ${d.made.includes(c.i) ? "You're in the playoffs." : "You missed the playoffs."}</p>`; }
  /* Game by game (David, Dec 22): a round can be played one game at a time. Every series moves on together (game 1
     of each, then game 2...), your series' scores show as they come, and the bracket shows the series scores so far.
     The round's results are the same however you play it: lines are set before each round. */
  function roundLive(c, r, g) {
    const po = playoffsOf(c.A, c.run); if (!po) return "";
    const l = po.series.filter((s) => s.r === r), mine = l.find((s) => s.a === c.t || s.b === c.t), say = (s) => { const [x, y] = soFar(s, g), A = esc(tname(s.a)), B = esc(tname(s.b)); return g >= s.games.length ? `${x > y ? A : B} won ${Math.max(x, y)}–${Math.min(x, y)}` : x === y ? `${A} and ${B} tied ${x}–${y}` : `${x > y ? A : B} lead ${Math.max(x, y)}–${Math.min(x, y)}`; };
    const myG = mine ? mine.games.slice(0, g).map((x, i) => { const h = x.home === c.t, a = h ? x.gf[0] : x.gf[1], b = h ? x.gf[1] : x.gf[0]; return `<li>Game ${i + 1} <b class="${a > b ? "win" : "loss"}">${a > b ? "W" : "L"}</b> ${a}–${b}${x.ot ? " OT" : ""} <span class="muted">${h ? "home" : "away"}</span></li>`; }).join("") : "";
    return `<p class="small" style="margin:8px 0 2px"><b>${ROUND[r]}, after ${g} game${g === 1 ? "" : "s"}</b></p>${mine ? `<p class="small" style="margin:2px 0">${say(mine)}.</p><ul class="glist">${myG}</ul>` : ""}<ul class="alist small">${l.filter((s) => s !== mine).map((s) => `<li>${say(s)}${s.games[g - 1] && g <= s.games.length ? ` <span class="muted">· game ${g}: ${gameText(s.games[g - 1])}</span>` : ""}</li>`).join("")}</ul>`;
  }
  // every finished series, game by game
  function allGames(c, shown) {
    const po = playoffsOf(c.A, c.run); if (!po || !shown) return "";
    return `<details class="tableview"><summary>Every series, game by game</summary>${[1, 2, 3, 4].filter((r) => r <= shown).map((r) => `<h4>${ROUND[r]}</h4>${po.series.filter((x) => x.r === r).map((x) => `<p class="small" style="margin:6px 0 2px"><b>${esc(tname(x.w))}</b> beat ${esc(tname(x.w === x.a ? x.b : x.a))} ${Math.max(...x.n)}–${Math.min(...x.n)}</p><ol class="small" style="margin-top:0">${x.games.map((gm) => `<li>${gameText(gm)}</li>`).join("")}</ol>`).join("")}`).join("")}</details>`;
  }
  function homePlayoffs(c) {
    const { A } = c, n = A.rev.po, next = n + 1, out = n >= 4, po0 = playoffsOf(A, c.run), pg = A.rev.pg && A.rev.pg.r === next ? A.rev.pg.g : 0, maxG = po0 && !out ? Math.max(...po0.series.filter((s) => s.r === next).map((s) => s.games.length)) : 0, inMine = po0 && !out && po0.series.some((s) => s.r === next && (s.a === c.t || s.b === c.t));
    const html = `<div class="card" id="stage"><h2 style="margin-top:0">The regular season is over</h2>${seasonLine(c)}<div class="stats tight">${stripOf(c, c.t)}</div></div>${out ? "" : hurtCard(c)}
      <div class="card" id="po"><h2 style="margin-top:0">${YR() + 1} playoffs</h2>${bracketHtml(c, n)}${pg ? roundLive(c, next, pg) : mySeries(c, n)}${allGames(c, n)}${out ? `<p><b>${esc(tname(playoffsOf(A, c.run).series[14].w))} win the Stanley Cup.</b></p>${poLeaders(c)}` : `${n ? `<p class="small"><a href="#/gm/league/leaders">Playoff statistics</a></p>` : ""}<p style="margin-bottom:0"><button class="btn" id="pogame">${pg ? `Play game ${pg + 1}` : `Play game 1 of ${next === 4 ? "the Final" : next === 3 ? "the conference finals" : "round " + next}`}${!inMine ? " (every series)" : po0.series.some((x) => x.r === next && (x.a === c.t || x.b === c.t) && pg >= x.games.length) ? " (the other series)" : ""}</button> <button class="more" id="ponext">${pg ? "Play the rest of the round" : `Play ${next === 4 ? "the Final" : next === 3 ? "the conference finals" : "round " + next} at once`}</button> <button class="more" id="poall">Play them all</button>${poEdit(c) ? ` <a class="more" style="text-decoration:none" href="#/gm/team">Set your lines for ${poGL(A) && pg ? `game ${pg + 1}` : "this round"}</a>` : ""}</p>`}</div>
      ${out ? "" : poKidsCard(c, 1)}${lotteryHtml(c)}${out && A.rev.lot ? "" : `<p class="small muted">Once the playoffs and the lottery are done, the summer starts: the draft, re-signing your players and free agency.</p>`}${awardsCard(c)}`;
    return { html, wire: () => {
      const step = (po) => { A.rev.po = po; gmSave(c.g); renderGM(); const el = document.getElementById("po") || document.getElementById("stage"); if (el) { el.scrollIntoView(); window.scrollBy(0, -110); } }, b = document.getElementById("ponext"), all = document.getElementById("poall"), go = document.getElementById("lotgo");
      const capOk = () => { if (!poEdit(c)) return true; const pc = within(gmData(A), () => poCap(c, linesNow(A, c.W, poPos(c)).L)); if (pc.over <= 0) return true; alertBox(`Your dressed lineup is ${money(pc.over)} over the playoff cap. Dress cheaper players under My team before the next round.`); return false; };
      const gm1 = document.getElementById("pogame");
      if (gm1) gm1.onclick = () => { if (!pg && !capOk()) return; const g2 = pg + 1; if (g2 >= maxG) { A.rev.pg = null; step(next); return; } A.rev.pg = { r: next, g: g2 }; step(n); };
      if (b) b.onclick = () => { if (!pg && !capOk()) return; A.rev.pg = null; step(next); }; if (all) all.onclick = () => { if (!pg && !capOk()) return; A.rev.pg = null; step(4); };
      if (go) go.onclick = () => ctxOf(A)(() => runLottery(c, go));
    } };
  }
  function runLottery(c, btn) {                     // pick 16 first, pick 1 last
    const d = c.run.R.detail, names = c.run.R.names, own = firstOwners(c.W, YR() + 1), by = d.order.slice().sort((x, y) => d.slot[y] - d.slot[x]), ol = document.getElementById("lotl"), done = () => { c.A.rev.lot = 1; gmSave(c.g); renderGM(); };
    const rows = by.map((i) => { const a = names[i], o = own[a], mv = d.order.indexOf(i) + 1 - d.slot[i]; return [`<b class="num">#${d.slot[i]}</b> ${esc(tname(a))}${o !== a ? ` <span class="muted">(to ${o === c.t ? "you" : esc(tname(o))})</span>` : ""}${mv ? ` <span class="${mv > 0 ? "win" : "loss"}">${mv > 0 ? "▲" : "▼"}${Math.abs(mv)}</span>` : ""}`, o === c.t]; });
    ol.innerHTML = ""; ol.className = "lot plain"; btn.textContent = "Skip"; let k = 0, tm = null;
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = () => { if (!document.body.contains(ol)) return; if (k >= rows.length) { btn.textContent = "Continue"; return; } const li = document.createElement("li"); li.innerHTML = rows[k][0]; li.className = "pop" + (rows[k][1] ? " me" : ""); ol.prepend(li); k += 1; tm = setTimeout(tick, calm ? 0 : k >= rows.length - 2 ? 1400 : 420); };
    btn.onclick = () => { clearTimeout(tm); done(); };
    tick();
  }

  /* ---- My team: lines, roster, prospects and picks, cap ---- */
  function linesMini(L, mark, cls) {                // a compact lineup; mark = players to pick out (new, or leaving)
    const n = (id) => { const p = PBY[id]; return id && p ? `<span class="${mark && mark.has(id) ? cls : ""}">${esc(lastName(p))}</span>` : `<span class="muted">call-up</span>`; };
    return `<div class="mini">${L.F.map((l, i) => `<div><b>L${i + 1}</b> ${l.map(n).join(" – ")}</div>`).join("")}${L.D.map((l, i) => `<div><b>D${i + 1}</b> ${l.map(n).join(" – ")}</div>`).join("")}<div><b>G</b> ${L.G.map(n).join(", ")}</div></div>`;
  }
  // both teams' lines right before and right after one trade
  function beforeAfter(c, a, before, after) {
    const gone = outAt(c.A, c.pos), of = (W) => (a === c.t ? linesNow(c.A, W, c.pos).L : autoLines(a, rosterIn(W, a).filter((p) => !gone.has(p.id)))), x = of(before), y = of(after), rb = new Set(rosterIn(before, a).map((p) => p.id)), ra = new Set(rosterIn(after, a).map((p) => p.id));
    const sx = partsFrom(x), sy = partsFrom(y), tot = (s) => s.top6 + s.bot6 + s.top4 + s.pair3 + s.g, d = tot(sy) - tot(sx);
    return `<div class="bab"><div class="small"><b>${esc(tname(a))}</b> <span class="muted">lineup ${sgn(d)} goals per 82</span></div><div class="ba2"><div><div class="small muted">Before</div>${linesMini(x, new Set([...rb].filter((i) => !ra.has(i))), "gone")}</div><div><div class="small muted">After</div>${linesMini(y, new Set([...ra].filter((i) => !rb.has(i))), "new")}</div></div></div>`;
  }
  function linesBA(c, k) {                          // k: the trade's place in the list of everything that's happened
    const all = allMoves(c), m = all[k]; if (!m) return "";
    const W0 = gmWorld({ moves: all.slice(0, k) }), W1 = gmWorld({ moves: all.slice(0, k + 1) });
    return beforeAfter(c, m.a, W0, W1) + beforeAfter(c, m.b, W0, W1);
  }
  const allMoves = (c) => (c.run ? c.run.all : []).concat(c.over ? [] : c.A.moves.filter((m) => (m.at || 0) >= c.pos));
  /* In the summer the team, cap and needs pages show next season's club as it stands today:
     after trades, buyouts, re-signings and signings. Anyone without a contract is gone. */
  const isNext = (c) => c.phase === "summer" && gmv.view !== "last";
  function nextView(c, fn) {
    const S = summerOf(c.A, c.run), M = c.A.mkt || noMkt(), T = mktTeams(S, M);
    return within(summerBundle(c.A), () => fn({ ...c, A: { team: c.t, moves: [], pos: 0, fz: c.g.fz, ln: c.A.mock ? { 0: c.A.mock } : undefined }, W: gmWorld({ moves: [] }), pos: 0, run: null, over: false, phase: "next", me: null, room: S.capN - T[c.t].cap, z: c.z ? { S: c.z.S } : null, keepOf: (a) => T[a].keep, capOfT: (a) => T[a].cap }, S, M));
  }
  const viewBar = (c) => (c.phase === "summer" ? `<div class="controls">${segBtns("view", gmv.view === "last" ? "last" : "next", [["next", `${seasonLabel(YR() + 1)} so far`], ["last", `${gmLabel()} team`]])}</div>` : "");
  // who's leaving: your players with no contract for next season
  function looseCard(c, S, M) {
    const at = mktTeams(S, M), on = new Set(at[c.t].ros.map((r) => r.p.id)), l = S.mineExp.concat((c.A.sm || []).filter((m) => m.type === "buyout").map((m) => PBY[m.p])).filter((p) => p && !on.has(p.id)); if (!l.length) return "";
    const und = M.ids.length ? [] : l.filter((p) => S.mineExp.includes(p) && !S.test.has(p.id) && !c.A.resign[p.id]);
    return `<div class="card small"><b>Not on next season's team:</b> ${l.map((p) => `${gmp(p)} (${posOf(p)})`).join(", ")}.${und.length ? ` ${und.length} of them can still be re-signed on the <a href="#/gm">Home page</a>.` : ""}</div>`;
  }
  function gmTeam(c, path) {
    const { t, W, pos } = c, sub = path[1] || "lines", nxt = isNext(c), tabs = [["lines", "Lines"], ["roster", "Players"], ["future", "Prospects, picks"], ["org", "Organization"], ["cap", "Cap"]].concat(!nxt && progRows(c).length ? [["prog", "Progress"]] : []);
    const head = `<h1>${esc(team(t).name)}</h1>${viewBar(c)}<div class="controls"><div class="seg wrap">${tabs.map(([k, l]) => `<a href="#/gm/team/${k}" class="${k === sub ? "on" : ""}">${l}</a>`).join("")}</div></div>`;
    const body = (x) => (sub === "roster" ? { html: rosterTables(x, t) } : sub === "future" ? { html: futureHtml(x, t) } : sub === "org" ? { html: orgHtml(x, t) } : sub === "cap" ? { html: capHtml(x, t) } : sub === "prog" ? { html: progHtml(x, 1) } : linesPage(x, "", rosterIn(x.W, t), (x.z && x.z.S) || {}, x.phase === "playoffs" && t === x.t ? poPos(x) : x.pos));
    if (nxt) {
      let lw = null; const S = summerOf(c.A, c.run), M = c.A.mkt || noMkt(), C = campOf(S, M), h = nextView(c, (x) => { if (sub !== "lines") return body(x).html; const r = body({ ...x, saveMock: (n) => { c.A.mock = n; } }); lw = r.wire; return r.html; });
      if (sub === "lines") return { html: head + looseCard(c, S, M) + `<div class="card small"><b>Mock lines for ${seasonLabel(YR() + 1)}.</b> Set them with the players you have now to see how the team shapes up; they change as you sign and trade, and they're your lines on opening night.${c.A.mock ? ` <button class="linkbtn" id="mockclr">Back to the coach's lines</button>` : ""}</div>` + h, wire: () => { wireSummer(c); if (lw) lw(); const b = document.getElementById("mockclr"); if (b) b.onclick = () => { delete c.A.mock; gmSave(c.g); renderGM(); }; } };
      return { html: head + (sub === "lines" ? looseCard(c, S, M) + h : sub === "roster" ? looseCard(c, S, M) + h + elcCard(c, S, M) : sub === "future" ? elcCard(c, S, M) + h : sub === "org" ? h : capMoves(c, S, M, C) + looseCard(c, S, M) + h), wire: () => wireSummer(c) };
    }
    const b = body(c); return { html: head + (sub === "cap" ? extCard(c) : "") + b.html + (sub === "roster" && c.phase === "season" ? kidsCard(c) : sub === "roster" && c.phase === "playoffs" ? poKidsCard(c) : ""), wire: b.wire };
  }
  /* The summer progression report: every player in your organization, his rating (goals per 82 over a call-up) at
     the end of last season and after the summer, and the main reasons: how his summer went (the development draw,
     where a good season pushes it up), his season against what was expected, and his age. From the season rollover
     (p.pr); games begun before December 24, 2026 have it from their next summer. */
  function progRows(c) {
    return PL.players.filter((p) => p.pr && p.pr[4] === YR() - 1 && (c.W.teamOf[p.id] || p.team) === c.t).map((p) => ({ p, a: p.pr[0], b: p.pr[1], d: Math.round((p.pr[1] - p.pr[0]) * 10) / 10, f: p.pr[2], z: p.pr[3] })).sort((x, y) => y.d - x.d);
  }
  function progWhy(x) {
    const age = Math.floor(x.p.age), w = [];
    if (Math.abs(x.d) < 0.3) return "about the same";
    if (x.f >= 1.12) w.push("a big summer"); else if (x.f <= 0.9) w.push(x.d < 0 ? "a summer that went the wrong way" : "a quieter summer than hoped");
    if (x.z != null && x.z >= 1) w.push("built on a strong season"); else if (x.z != null && x.z <= -1) w.push("after a poor season");
    if (x.d < 0 && age >= 31) w.push("age"); else if (x.d > 0 && age <= 23 && !w.length) w.push("young and still growing");
    return w.length ? w.slice(0, 2).join(", ") : x.d > 0 ? "normal development" : "the usual slide";
  }
  function progHtml(c, full) {
    const l = progRows(c); if (!l.length) return full ? `<p class="small muted">The report comes after your first summer.</p>` : "";
    const up = l.filter((x) => x.d >= 0.3), dn = l.filter((x) => x.d <= -0.3).reverse(), row = (x) => `<tr class="click" data-gp="${x.p.id}"><td class="l sticky1"><div class="teamcell"><b>${gmp(x.p)}${tagOf(x.p)}</b><span>${posOf(x.p)}, ${Math.floor(x.p.age)}${x.p.status === "prospect" ? " · prospect" : isFarm(c.W, x.p) ? " · minors" : ""}</span></div></td><td class="num">${sgn(x.a)}</td><td class="num"><b>${sgn(x.b)}</b></td><td class="num"><b class="${x.d >= 0.3 ? "win" : x.d <= -0.3 ? "loss" : "muted"}">${x.d > 0 ? "▲" : x.d < 0 ? "▼" : ""}${fmt1(Math.abs(x.d))}</b></td><td class="l small">${progWhy(x)}</td></tr>`;
    const tbl = (rows) => `<div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th title="Rating at the end of last season: goals per 82 over a call-up">${seasonLabel(YR() - 1)}</th><th title="Rating after the summer">Now</th><th>Change</th><th class="l">Why</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></div>`;
    const nhl = l.filter((x) => x.p.status !== "prospect"), pro = l.filter((x) => x.p.status === "prospect");
    if (!full) return `<div class="card" id="prog"><h2 style="margin-top:0">Summer progression report</h2><p class="small">How your players came into ${seasonLabel(YR())}: their rating at the end of last season and now. ${up.length} got better, ${dn.length} slipped. Your lines may need a new look.</p>${tbl(up.slice(0, 5).concat(dn.slice(0, 5)))}<p class="small" style="margin-bottom:0"><a href="#/gm/team/prog">Everyone, with prospects</a></p></div>`;
    return `<div class="card small">Ratings are goals per 82 games over a call-up, the same as on the Players tab: at the end of ${seasonLabel(YR() - 1)} (with what he'd gained or lost during the season) and after the summer. Over the summer everyone develops: young players usually rise and veterans slide, a good season tilts a player's summer up, and the rest is luck. ${up.length} of your players got better and ${dn.length} slipped.</div><h2>NHL roster and minors</h2>${tbl(nhl)}${pro.length ? `<h2>Prospects</h2>${tbl(pro)}` : ""}`;
  }
  // your prospects: who makes next season's team, and who you want on it
  // prospects whose rights run out this summer: sign them before free agency opens, or they're gone
  function dueCard(c, S, M) {
    const l = S.due.filter((p) => PBY[p.id] || p.draft).sort((a, b) => b.value - a.value); if (!l.length) return "";
    if (c.A.rq) return `<div class="card small"><b>Rights lost:</b> ${l.slice(0, 8).map((p) => `${nameOf(p)} (${posOf(p)})`).join(", ")}${l.length > 8 ? ` and ${l.length - 8} more` : ""}. You didn't sign them in time.</div>`;
    if (M && M.ids.length) return "";
    return `<div class="card warn" id="due"><h2 style="margin-top:0">Last chance to sign these prospects</h2><p class="small">Your rights to them run out this summer. Sign a player before you open free agency or he's free to join another team. It costs nothing against the cap until he plays for you.</p>${l.slice(0, 10).map((p) => `<div class="fa"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(ageNext(p))}${p.draft && p.draft[0] ? ` · drafted ${p.draft[0]}, #${p.draft[2]}` : ""} · value ${fmt1(p.value)}</span></div><div class="fabid"><button class="btn sm" data-sgn="${p.id}">Sign him</button></div></div>`).join("")}${l.length > 10 ? `<p class="small muted">And ${l.length - 10} more with little value, under My team → Prospects.</p>` : ""}</div>`;
  }
  function elcCard(c, S, M) {
    if (!S.full || (M.ids.length && M.done && false)) return "";
    const E = c.A.elc || {}, on = new Set(mktTeams(S, M)[c.t].ros.map((r) => r.p.id)), up = S.rooks.filter((r) => on.has(r.p.id)), rest = (S.sys[c.t] || []).filter((p) => ageNext(p) >= 18 && PBY[p.id]).sort((a, b) => S.next(b) - S.next(a)), shown = rest.slice(0, gmv.elc ? 60 : 8), deal = (p) => { const has = p.aav != null && (p.exp > S.y1 || p.ext), e = elcDeal(p, S.y1); return has ? `${money(p.aav)}, already signed` : `${money(e.aav)} × ${e.y}, entry-level`; };
    if (!up.length && !rest.length) return "";
    const b = (id, v, l) => `<button class="linkbtn" data-elc="${id}" data-v="${v}">${l}</button>`, rt = (p) => rightsOf(c.A, p), sg = (p) => { const r = rt(p); return r && !r.ok ? `<button class="linkbtn" data-sgn="${p.id}">Sign him, stays in the minors</button>` : (c.A.sgn || {})[p.id] ? `<button class="linkbtn" data-sgn="${p.id}">Undo signing</button>` : ""; };
    return `<div class="card" id="elc"><h2 style="margin-top:0">Your prospects for ${seasonLabel(S.y1)}</h2><p class="small">${D.rv >= 9 ? `Nobody signs without you: putting an unsigned prospect on the team signs him to his entry-level deal. Those marked <b>ready</b> project to give at least a regular's share next season. Prospects already under contract who are ready join by themselves; you can keep one in the minors.` : "Those who are ready join the team by themselves. You can put anyone else on it, or keep a ready one in the minors for another year."} ${D.rv >= 19 ? "Where he plays doesn't change how he develops (in the best study, NHL and AHL games count about the same), but the more games he plays, the more his season counts over the summer." : "A young player gains from real ice time and loses sitting out."}</p>
      ${up.length ? `<h3>On the team</h3>${up.map((r) => `<div class="fa"><div class="faname"><b>${nameOf(r.p)}</b> <span class="muted small">${posOf(r.p)}, ${Math.floor(ageNext(r.p))} · ${money(r.hit)} · ${sgn(S.next(r.p))} goals per 82</span></div><div class="fabid">${b(r.p.id, 2, "Keep him in the minors this year")}</div></div>`).join("")}` : ""}
      ${shown.length ? `<h3>Not on the team</h3>${shown.map((p) => `<div class="fa mk"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(ageNext(p))} · ${deal(p)} · ${sgn(S.next(p))} goals per 82</span>${D.rv >= 9 && (p.s[1] || 0) >= READY[p.grp] ? ` <span class="pill">ready</span>` : ""}<div class="small">${p.aav == null && !(c.A.sgn || {})[p.id] && msPath(p) === "C" && nextRule(() => colGo(p)) && nextRule(() => msLeague(p, ageNext(p), false)) === "NCAA" ? `Committed to ${esc(colName(p))}: unless you sign him, he plays college hockey in ${seasonLabel(S.y1)}, and you can sign him when his college season ends. ` : ""}${E[p.id] === 2 ? `You're keeping him in the minors for ${seasonLabel(S.y1)}. ` : ""}${rt(p) && (!rt(p).ok || p.aav == null) ? rt(p).say : ""}</div></div><div class="fabid wrap">${b(p.id, 1, "Put him on the team")}${sg(p)}</div></div>`).join("")}${rest.length > 8 ? `<p style="margin-bottom:0"><button class="more" data-gv="elc:${gmv.elc ? "" : "1"}">${gmv.elc ? "Show fewer" : `Show all ${rest.length}`}</button></p>` : ""}` : ""}</div>`;
  }

  // who's hurt at this point of your game
  const hurtNow = (c, p) => (c.phase === "summer" || c.pos <= 0 ? null : hurtAt(c.A, p, stopDay(c.pos)));
  const hurtOn = (c, a) => (injOn(c.A) && c.phase !== "summer" ? rostersOf(c.W)[a].filter((p) => !p.farm && hurtNow(c, p)).sort((x, y) => rpOf(y) - rpOf(x)) : []);
  const hurtList = (c, l) => l.map((p) => { const h = hurtNow(c, p), prev = c.pos > 1 ? stopDay(c.pos - 1) : 0; return `${gmp(p)} (${posOf(p)}, ${esc(injName(c.A, p, h))}, ${backText(h)}${h[0] >= prev && c.pos > 0 ? ", new" : ""})`; }).join(", ");
  function hurtCard(c) {                            // your injured, and how much time you've lost against the league
    if (!injOn(c.A)) return "";
    const l = hurtOn(c, c.t), T = c.z && c.z.T, all = T ? D.teams.map((x) => T[x.team].mgl || 0) : [], me = T ? T[c.t].mgl || 0 : 0, rel = reliefOf(c.A, c.W, c.t, c.pos);
    return `<div class="card"><h2 style="margin-top:0">Injuries</h2>${l.length ? `<p class="small">${hurtList(c, l)}.</p>` : `<p class="small">Everyone's healthy.</p>`}${rel ? `<p class="small">${D.rv >= 8 ? `Long-term injured reserve (out 24+ days and 10+ games): you can go ${money(rel)} over the cap while they're out (it doesn't add to room you already had)` : `Players lost for the season are off your cap: ${money(rel)} of extra room`}.</p>` : ""}<p class="small muted" style="margin-bottom:0">Games your players have missed: ${me}${all.length ? `, ${ordinal(rankIn(all, me))} most in the league (average ${Math.round(all.reduce((a, v) => a + v, 0) / 32)})` : ""}.</p></div>`;
  }
  // playoff statistics, as far as the rounds you've played
  const poN = (c) => (c.A.rev ? c.A.rev.po : 4), poG = (c) => (c.A.rev && c.A.rev.pg && c.A.rev.pg.r === poN(c) + 1 ? c.A.rev.pg.g : 0);      // rounds done, and games shown of the next
  const poOn = (c) => !!(c.over && c.run && (poN(c) > 0 || poG(c) > 0 || c.phase === "playoffs") && playoffsOf(c.A, c.run));
  const poStats = (c) => { const P = playoffsOf(c.A, c.run), g = poG(c); return g && P.thru ? P.thru(poN(c) + 1, g) : P.upTo[poN(c)]; };
  const psNow = (c) => gmv.ps || (c.phase === "playoffs" ? "po" : "rs");      // during the playoffs the tables start from the playoffs, like a fresh season
  const poBar = (c) => (poOn(c) ? `<div class="controls">${segBtns("ps", psNow(c) === "po" ? "po" : "rs", [["rs", "Regular season"], ["po", "Playoffs"]])}</div>${psNow(c) === "po" ? `<p class="small muted" style="margin-top:0">Playoffs${poG(c) || poN(c) < 4 ? `, as far as you've played${poG(c) ? ` (round ${poN(c) + 1}, game ${poG(c)})` : poN(c) ? ` (round ${poN(c)} done)` : ": none yet"}` : ""}.</p>` : ""}` : "");
  function rosterTables(c, t) {
    const { W } = c, po = poOn(c) && psNow(c) === "po", S = po ? poStats(c) : (c.z && c.z.S) || {}, mine = t === c.t, all = rosterIn(W, t), on = all.filter((p) => !isFarm(W, p)), farm = all.filter((p) => isFarm(W, p)).concat(PL.players.filter((p) => (W.down || {})[p.id] && !W.down[p.id].jr && (W.teamOf[p.id] || p.team) === t)), jrs = PL.players.filter((p) => ((W.down || {})[p.id] || {}).jr && (W.teamOf[p.id] || p.team) === t), BNCH = new Set(mine && c.phase === "season" ? linesNow(c.A, W, c.pos).bench || [] : []), V = partsAll(c.A, W, c.pos), L = V.L[t], slot = {}; L.F.forEach((l, i) => l.forEach((id) => { if (id) slot[id] = "L" + (i + 1); })); L.D.forEach((l, i) => l.forEach((id) => { if (id) slot[id] = "D" + (i + 1); })); L.G.forEach((id, i) => { if (id) slot[id] = "G" + (i + 1); });
    const hit = (p) => (W.signed[p.id] ? W.signed[p.id].aav : p.aav != null ? p.aav * (1 - (W.retained[p.id] ? W.retained[p.id].pct / 100 : 0)) : p.fair), until = (p) => (W.signed[p.id] ? YR() + W.signed[p.id].y : p.ext ? p.ext[2] : p.exp || "–");
    const nm = (p) => `<td class="l sticky1"><div class="teamcell"><b>${gmp(p)}${tagOf(p)}</b><span>${posOf(p)}, ${Math.floor(p.age)}${trend(c, p) ? " · " + trend(c, p) : ""}${slot[p.id] ? " · " + slot[p.id] : hurtNow(c, p) ? ` · <b class="loss">${esc(injName(c.A, p, hurtNow(c, p)))}, ${backText(hurtNow(c, p))}</b>` : BNCH.has(p.id) ? ` · <b class="win">back from injury, waiting for you</b>` : isFarm(W, p) ? ((a) => (a && a.gp ? ` · minors: ${a.gp} GP, ${p.grp === "G" ? `${a.w} W${a.sv != null ? `, ${sv3x(a.sv)}` : ""}` : `${a.g}-${a.a}—${a.g + a.a}`} in the AHL` : " · minors"))(ahlNow(c, p)) : " · scratch"}</span></div></td>`, end = (p) => `<td class="num">${sgn(rpLive(p))}</td><td class="num">${money(hit(p))}${p.aav_est ? "*" : ""}${D.rv >= 16 && !W.signed[p.id] ? clauseTag(p, c.A) : ""}</td><td class="num">${until(p)}</td><td class="num"><b>${fmt1(p.value)}</b></td>`;
    const sk = (p) => { const q = S[p.id] || { gp: 0, g: 0, a: 0, pm: 0, ppp: 0, sog: 0, toi: 0, fow: 0, fot: 0 }; return `<tr class="click" data-gp="${p.id}">${nm(p)}<td class="num">${q.gp}</td><td class="num">${q.g}</td><td class="num">${q.a}</td><td class="num"><b>${q.g + q.a}</b></td><td class="num">${signed(q.pm)}</td><td class="num">${q.ppp}</td><td class="num">${q.fot >= 20 ? pct(q.fow / q.fot, 1) : "–"}</td><td class="num">${q.gp ? (q.toi / q.gp).toFixed(1) : "–"}</td>${end(p)}</tr>`; };
    const gl = (p) => { const q = S[p.id] || blank(p); return `<tr class="click" data-gp="${p.id}">${nm(p)}<td class="num">${q.gp}</td><td class="num">${q.w}-${q.l}-${q.otl}</td><td class="num"><b>${svOf(q)}</b></td><td class="num">${q.gp ? (q.ga / q.gp).toFixed(2) : "–"}</td><td class="num">${q.so}</td>${end(p)}</tr>`; };
    const tail = `<th title="Goals per 82 games he adds over a call-up, as of now">Rating</th><th>Cap hit</th><th title="Summer his contract ends">Until</th><th title="Trade value">Value</th>`, pts = (p) => (S[p.id] ? S[p.id].g + S[p.id].a : -1);
    const F = on.filter((p) => p.grp === "F").sort((a, b) => pts(b) - pts(a)), Dm = on.filter((p) => p.grp === "D").sort((a, b) => pts(b) - pts(a)), G = on.filter((p) => p.grp === "G").sort((a, b) => ((S[b.id] || {}).gp || 0) - ((S[a.id] || {}).gp || 0));
    const tb = (title, l) => `<h2>${title}</h2><div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th>GP</th><th>G</th><th>A</th><th>Pts</th><th title="Plus-minus">+/−</th><th title="Power-play points">PPP</th><th title="Faceoffs won, of 20 or more taken">FO%</th><th title="Minutes a game">Min</th>${tail}</tr></thead><tbody>${l.map(sk).join("")}</tbody></table></div>`;
    const mx = mine ? rosterMax(c) : Infinity, cnt = mine && c.phase === "season" ? activeOf(c).l.length : 0;
    const nh = mine && c.phase === "season" ? hurtOn(c, t).length : 0;
    return `${cnt ? `<p class="small">Healthy players on the team: <b class="${cnt > mx ? "loss" : ""}">${cnt}</b>${mx === Infinity ? "" : ` of ${mx} allowed until the deadline`}.${nh ? ` ${nh} hurt player${nh === 1 ? " doesn't" : "s don't"} count: on injured reserve, a man's roster spot is free until he's back.` : ""}</p>` : ""}${poBar(c)}${tb("Forwards", F)}${tb("Defence", Dm)}<h2>Goalies</h2><div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th>GP</th><th>Record</th><th>Save %</th><th title="Goals against a game">GAA</th><th title="Shutouts">SO</th>${tail}</tr></thead><tbody>${G.map(gl).join("")}</tbody></table></div>${farm.length ? `<h2>In the minors</h2><p class="small muted" style="margin-top:0">Signed to NHL contracts and playing in the AHL: they don't count on your 23-man roster. Call one up from his page${c.phase === "season" ? " or the list below" : ""}.</p><div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th>AHL GP</th><th>${"G"}</th><th>A</th><th>Pts</th>${tail}</tr></thead><tbody>${farm.sort((a, b) => rpLive(b) - rpLive(a)).map((p) => { const a = c.phase === "season" ? ahlNow(c, p) : null; return `<tr class="click" data-gp="${p.id}"><td class="l sticky1"><div class="teamcell"><b>${gmp(p)}${tagOf(p)}</b><span>${posOf(p)}, ${Math.floor(p.age)}</span></div></td><td class="num">${a ? a.gp : 0}</td><td class="num">${a && p.grp !== "G" ? a.g : "–"}</td><td class="num">${a && p.grp !== "G" ? a.a : "–"}</td><td class="num">${a && p.grp !== "G" ? a.g + a.a : "–"}</td>${end(p)}</tr>`; }).join("")}</tbody></table></div>` : ""}${jrs.length ? `<p class="small muted">Back in junior (drafted out of Canadian junior and under 20 by December 31), until his junior team's season ends: ${jrs.map((p) => `${gmp(p)} (${jrWord(c.A, p)})`).join(", ")}.</p>` : ""}
      <p class="small muted">${c.phase === "next" ? "Statistics are last season's. " : MID() ? "Real statistics up to the day your game began, then your game's. " : ""}Tap a player for his page${mine ? ": trade him, put him on the block, extend him or send him down" : " and what he'd cost you"}. ▲▼ = change since the season began. * = estimated cap hit.</p>`;
  }
  /* Prospect stats: every prospect and young minor-leaguer a team holds, with this season's line where he plays
     (the real line up to the day your game began, then drawn from how prospects at his level score) next to
     last season's, so you can see who is growing. Display only. */
  function prospectStats(c, t) {
    if (c.phase === "next") return "";
    if (!CAR && !CARP) loadCareers().then((x) => { if (x && /#\/gm\/(team\/future|t\/)/.test(location.hash)) { const y = window.scrollY; renderGM(); window.scrollTo(0, y); } });
    const { W } = c, own = (p) => (W.teamOf[p.id] || p.team) === t, done = c.phase !== "season";
    const l = PL.players.filter((p) => p.s && own(p) && posOk(p) && (p.status === "prospect" || (p.age < 26 && (isFarm(W, p) || ahlNow(c, p))))).map((p) => {
      const signed = p.aav != null || !!p.sgd || !!(c.A.sgn || {})[p.id], x = ahlNow(c, p) || msNow(c.A, p, signed, done ? 1 : undefined), g = p.grp === "G";
      const last = (p.ms || []).find((r) => r[0] === YR() - 1), real = careerReal(p.id, g, "o").filter((r) => r.y === YR() - 1 && r.rs).sort((a, b) => b.rs[0] - a.rs[0])[0];
      const prev0 = last ? (g ? { gp: last[2], w: last[3], sv: last[9] != null ? last[9] / 1000 : null, where: last[1] } : { gp: last[2], g: last[3], a: last[4], where: last[1] }) : real ? (g ? { gp: real.rs[0], w: real.rs[1], sv: real.rs[5] ? 1 - real.rs[4] / real.rs[5] : null, where: real.t } : { gp: real.rs[0], g: real.rs[1], a: real.rs[2], where: real.t }) : null, prev = prev0 && { ...prev0, same: lgKey(prev0.where) === lgKey(x ? x.t : ""), lg: String(prev0.where || "").split(",")[0] };
      const nhl = c.z && c.z.S && c.z.S[p.id] ? c.z.S[p.id].gp || 0 : 0;
      return { p, g, x, prev, nhl };
    }).filter((r) => r.x || r.prev);
    if (!l.length) return "";
    const ppg = (z) => (z && z.gp ? (z.g + z.a) / z.gp : null), sv = (z) => (z && z.sv != null ? z.sv : z && z.sa ? 1 - z.ga / z.sa : null);
    const arrow = (a, b, d) => (a == null || b == null ? "" : a > b + d ? ` <span class="win">▲</span>` : a < b - d ? ` <span class="loss">▼</span>` : "");
    const where = (r) => esc(r.x ? withClub(r.x.t.replace(/, so far$/, ""), t) : "–"), sk = l.filter((r) => !r.g).sort((a, b) => ((b.x ? b.x.g + b.x.a : -1) - (a.x ? a.x.g + a.x.a : -1)) || b.p.value - a.p.value), gk = l.filter((r) => r.g).sort((a, b) => (b.x ? b.x.gp : 0) - (a.x ? a.x.gp : 0));
    const anyNhl = l.some((r) => r.nhl > 0), lastHead = `Last season (${seasonLabel(YR() - 1)})`;
    const skRow = (r) => { const x = r.x, a = ppg(x), b = ppg(r.prev); return `<tr class="click" data-gp="${r.p.id}"><td class="l sticky1">${gmp(r.p)}<br><span class="muted small">${posOf(r.p)}, ${Math.floor(r.p.age)} · ${where(r)}</span></td><td class="num">${x ? x.gp : "–"}</td><td class="num">${x ? x.g : "–"}</td><td class="num">${x ? x.a : "–"}</td><td class="num"><b>${x ? x.g + x.a : "–"}</b></td><td class="num">${a == null ? "–" : a.toFixed(2)}${x && x.gp >= 5 && r.prev && r.prev.same ? arrow(a, b, 0.1) : ""}</td><td class="num muted">${b == null ? "–" : `${r.prev.g + r.prev.a} in ${r.prev.gp}${r.prev.same ? "" : ` (${esc(r.prev.lg)})`}`}</td><td class="num muted">${b == null ? "–" : b.toFixed(2)}</td>${anyNhl ? `<td class="num">${r.nhl || ""}</td>` : ""}</tr>`; };
    const gkRow = (r) => { const x = r.x, a = sv(x), b = sv(r.prev); return `<tr class="click" data-gp="${r.p.id}"><td class="l sticky1">${gmp(r.p)}<br><span class="muted small">${Math.floor(r.p.age)} · ${where(r)}</span></td><td class="num">${x ? x.gp : "–"}</td><td class="num">${x && x.w != null ? x.w : "–"}</td><td class="num"><b>${a == null ? "–" : sv3x(a)}</b>${x && x.gp >= 5 && r.prev && r.prev.same ? arrow(a, b, 0.008) : ""}</td><td class="num muted">${r.prev ? `${r.prev.gp}${r.prev.same ? "" : ` (${esc(r.prev.lg)})`}` : "–"}</td><td class="num muted">${b == null ? "–" : sv3x(b)}</td>${anyNhl ? `<td class="num">${r.nhl || ""}</td>` : ""}</tr>`; };
    return `<h2>Prospect stats, ${gmLabel()}${done ? "" : " so far"}</h2>
      ${sk.length ? `<div class="tablewrap stats"><table data-noenh><thead><tr><th class="l sticky1">Skater <span class="muted">· age · playing in</span></th><th>GP</th><th>G</th><th>A</th><th>P</th><th title="Points a game">P/GP</th><th title="${lastHead}">Last season</th><th title="Points a game, ${lastHead.toLowerCase()}">P/GP</th>${anyNhl ? `<th title="Games with your NHL team this season">NHL GP</th>` : ""}</tr></thead><tbody>${sk.map(skRow).join("")}</tbody></table></div>` : ""}
      ${gk.length ? `<div class="tablewrap stats"><table data-noenh><thead><tr><th class="l sticky1">Goalie <span class="muted">· age · playing in</span></th><th>GP</th><th>W</th><th>SV%</th><th title="${lastHead}">Last GP</th><th title="Save %, ${lastHead.toLowerCase()}">Last SV%</th>${anyNhl ? `<th title="Games with your NHL team this season">NHL GP</th>` : ""}</tr></thead><tbody>${gk.map(gkRow).join("")}</tbody></table></div>` : ""}
      <p class="small muted">Every prospect ${t === c.t ? "you hold" : "they hold"}, and young players in the minors, by points. ${YR() === 2026 && !D.start ? "This season starts from each player's real line up to the day your game began; the games after that" : "Seasons in your game"} are drawn from how real prospects at that level, outlook and age score, so a rising prospect scores more. ▲▼ = points a game (save % for goalies) up or down on last season in the same league level; a step up a level (junior to the AHL, say) usually means fewer points, so those aren't marked. These lines are for show and don't change anything. Tap a name for his scouting report and how his outlook has moved.</p>`;
  }
  const PPOS = [["all", "All"], ["L", "LW"], ["C", "C"], ["R", "RW"], ["D", "D"], ["G", "G"]], posOk = (p) => !gmv.ppos || gmv.ppos === "all" || p.pos === gmv.ppos || (p.alt && String(p.alt).includes(gmv.ppos));
  function futureHtml(c, t) {
    const { W } = c, kids = PL.players.filter((p) => (W.teamOf[p.id] || p.team) === t && (p.status === "prospect" || (isFarm(W, p) && p.age < 25)) && posOk(p)).sort((a, b) => b.value - a.value), top = {};      // every prospect, and young men signed and playing in your minors (David: some were missing under a position) D.picks.forEach((r) => { const k = pickKey(r); if (!top[k] || r.prob > top[k].prob) top[k] = r; });
    const pk = Object.entries(top).map(([k, r]) => ({ ...(c.phase === "season" ? livePick(c.run || gmNow(c.A).run, r) : r), o: W.pickOwner[k] || r.owner })), V = partsAll(c.A, W, c.pos), years = [...new Set(pk.map((r) => r.year))].sort();
    const ready = (p) => { const k = (p.s || []).slice(1, 11).findIndex((v) => v >= READY[p.grp]); return k < 0 ? "later" : seasonLabel(YR() + 1 + k).replace(/^20/, "").replace("–20", "–"); };
    return `<p class="small">Prospects rank <b>${ordinal(V.rank[t].pros)}</b> of 32 and draft picks <b>${ordinal(V.rank[t].picks)}</b>, by trade value.</p>
      <div class="controls">${segBtns("ppos", gmv.ppos || "all", PPOS)}</div>
      <div class="tablewrap"><table><thead><tr><th class="l">Prospect</th><th>Pos</th><th>Age</th><th class="l">Drafted</th>${t === c.t ? `<th title="The last summer you can sign him">Sign by</th>` : ""}<th title="The first season he projects to be ready for regular NHL minutes (see the Method page)">Ready</th><th title="Trade value">Value</th></tr></thead><tbody>${kids.slice(0, (gmv.ppos && gmv.ppos !== "all") || gmv.allp ? 999 : 30).map((p) => `<tr class="click" data-gp="${p.id}"><td class="l">${gmp(p)}</td><td>${posOf(p)}</td><td class="num">${Math.floor(p.age)}</td><td class="l">${p.draft && p.draft[0] ? `${p.draft[0]}, #${p.draft[2]}` : "–"}</td>${t === c.t ? ((r) => `<td class="num">${!r ? "–" : r.soon ? `<b class="loss">${r.short}</b>` : r.short}</td>`)(rightsOf(c.A, p)) : ""}<td class="num">${ready(p)}</td><td class="num"><b>${fmt1(p.value)}</b></td></tr>`).join("") || `<tr><td class="l muted" colspan="6">None</td></tr>`}</tbody></table></div>${kids.length > 30 && !(gmv.ppos && gmv.ppos !== "all") && !gmv.allp ? `<button class="more" data-allp="1">Show all ${kids.length} prospects</button>` : ""}
      ${t === c.t ? `<p class="small muted">Sign by = the last summer you can sign him: until June 1, or mid-August for college players. After that you lose his rights. Signed players and those in Russia or Switzerland have no deadline. A dash means he already plays in your minors or the date isn't known, so you won't lose him. Tap a name to sign him.</p>` : ""}
      ${prospectStats(c, t)}
      <h2>Draft picks</h2>${years.map((y) => { const l = pk.filter((r) => r.year === y && r.o === t).sort((a, b) => a.round - b.round || b.value - a.value), gone = pk.filter((r) => r.year === y && r.original === t && r.o !== t).sort((a, b) => a.round - b.round); return `<div class="card small"><b>${y}:</b> ${l.map((r) => `${roundName(r.round)}${r.original !== t ? ` (${r.original})` : ""} <span class="muted">${fmt1(r.value)}</span>${r.prob < 0.995 ? ` <span class="pill">conditional, ${pctSmart(r.prob)} likely</span>` : ""}`).join(", ") || "none"}${gone.length ? `<br><span class="muted">Traded away: ${gone.map((r) => `${roundName(r.round)} (to ${r.o}${r.prob < 0.995 ? `, conditional` : ""})`).join(", ")}</span>` : ""}${l.concat(gone).some((r) => r.prob < 0.995) ? `<br><span class="muted">${[...new Set(l.concat(gone).filter((r) => r.prob < 0.995).map((r) => r.note).filter(Boolean))].map(esc).join(" ")} A conditional pick can't be traded until it settles; ${D.rv >= 9 ? "it settles on your game's own draft order" : "it goes to its likeliest owner after the season"}.</span>` : ""}</div>`; }).join("")}`;
  }
  /* Your whole organization in one table: the NHL team, the minors, prospects and draft picks, sortable by total
     trade value, this season, the next three, how good he is now, age or cap hit (tap a column heading). */
  function orgHtml(c, t) {
    const { W } = c, f = gmv.org || "all", rows = [];
    PL.players.filter((p) => (W.teamOf[p.id] || p.team) === t && p.status !== "fa" && p.s && posOk(p)).forEach((p) => {
      const farm = isFarm(W, p), kind = p.status === "prospect" || ((W.down || {})[p.id] || {}).jr ? "Prospect" : farm || (W.down || {})[p.id] || (p.status === "other" && !onTeam(W, p)) ? "Minors" : "NHL", sg = W.signed[p.id], hit = sg ? sg.aav : p.aav, thru = sg ? YR() + sg.y : p.exp;
      if (f !== "all" && f !== kind) return;
      rows.push([p.value, `<tr class="click" data-gp="${p.id}"><td class="l sticky1">${gmp(p)}${tagOf(p)}</td><td class="l">${kind}</td><td>${posOf(p)}</td><td class="num">${Math.floor(p.age)}</td><td class="num">${hit != null ? money(hit) : "–"}</td><td class="num">${thru ? seasonLabel(thru - 1).slice(2) : "–"}</td><td class="num"><b>${fmt1(p.value)}</b></td><td class="num">${fmt1(p.s[0] || 0)}</td><td class="num">${fmt1((p.s[1] || 0) + (p.s[2] || 0) + (p.s[3] || 0))}</td><td class="num">${kind === "Prospect" ? "–" : sgn(rpLive(p))}</td></tr>`]);
    });
    if ((f === "all" || f === "Pick") && (!gmv.ppos || gmv.ppos === "all")) { const top = {}; D.picks.forEach((r) => { const k = pickKey(r); if (!top[k] || r.prob > top[k].prob) top[k] = r; }); Object.entries(top).filter(([k, r]) => (W.pickOwner[k] || r.owner) === t).map(([k, r]) => [k, c.phase === "season" ? livePick(c.run || gmNow(c.A).run, r) : r]).forEach(([, r]) => rows.push([r.value, `<tr><td class="l sticky1">${r.year} ${roundName(r.round)}${r.original !== t ? ` (${r.original})` : ""}${r.prob < 0.995 ? " <span class=\"pill\">conditional</span>" : ""}</td><td class="l">Pick</td><td>–</td><td class="num">–</td><td class="num">–</td><td class="num">–</td><td class="num"><b>${fmt1(r.value)}</b></td><td class="num">–</td><td class="num">–</td><td class="num">–</td></tr>`])); }
    return `<p class="small">Everything ${t === c.t ? "you own" : "they own"}, in one place. Tap a column heading to sort: by total value, this season, the next three, how good he is now, age or cap hit.</p>
      <div class="controls">${segBtns("org", f, [["all", "All"], ["NHL", "NHL"], ["Minors", "Minors"], ["Prospect", "Prospects"], ["Pick", "Picks"]])}${segBtns("ppos", gmv.ppos || "all", PPOS)}</div>
      <div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player or pick</th><th class="l">Where</th><th>Pos</th><th>Age</th><th title="Cap hit">Cap hit</th><th title="Contract runs through">Thru</th><th title="Total trade value: every season left, contract included, later ones counted a little less">Value ↓</th><th title="Point shares above a call-up this season">This season</th><th title="Point shares above a call-up over the next three seasons">Next 3</th><th title="How good he is right now, in goals a player adds per 82 games">Now</th></tr></thead><tbody>${rows.sort((a, b) => b[0] - a[0]).map((r) => r[1]).join("")}</tbody></table></div>
      <p class="small muted">Value is the site's trade value, the same unit as everywhere else. This season and Next 3 are on-ice point shares above what a call-up gives, before the contract. Now is goals per 82 games against a call-up.</p>`;
  }
  function capHtml(c, t) {
    const { W } = c, on = rosterIn(W, t).filter((p) => p.aav != null || W.signed[p.id] || p.fair), yrs = [0, 1, 2, 3, 4, 5].map((n) => YR() + n);
    const at = (p, y) => { const sg = W.signed[p.id], cut = W.retained[p.id] ? 1 - W.retained[p.id].pct / 100 : 1; if (sg) return y < YR() + sg.y ? sg.aav : null; if (y === YR()) return (p.aav != null ? p.aav : p.fair || 0.9) * cut; return p.exp && y < p.exp ? p.aav * cut : p.ext && y >= p.exp && y < p.ext[2] ? p.ext[0] : null; };
    const kept = (y) => Object.entries(W.retained).reduce((a, [id, r]) => { const p = PBY[id]; return a + (r.by === t && p && p.exp > y ? p.aav * r.pct / 100 : 0); }, 0), dead = yrs.map((y) => deadIn(t, y) + (((D.owed || {})[t] || {})[y] || 0) + kept(y)), minors = c.capOfT ? (dead[0] = c.keepOf(t), Math.max(0, on.reduce((a, p) => a + (at(p, yrs[0]) || 0), 0) + dead[0] - c.capOfT(t))) : 0, buriedNow = Object.entries(W.down || {}).filter(([id, m]) => m.t === t).reduce((a, [, m]) => a - m.aav, 0), tot = yrs.map((y, n) => on.reduce((a, p) => a + (at(p, y) || 0), 0) + dead[n] - (n ? 0 : reliefOf(c.A, W, t, c.pos) + minors));
    on.sort((a, b) => (at(b, YR()) || 0) - (at(a, YR()) || 0));
    const fl = floorIn(YR()), pay = tot[0], under = fl - pay;
    return `<p class="small">Cap room ${c.phase === "next" ? `for ${gmLabel()}` : "this season"}: <b>${money(c.t === t ? c.room : teamCap(t).space - (W.capDelta[t] || 0))}</b>. Payroll ${money(pay)}: ${under > 0.005 ? `<b class="loss">${money(under)} under the cap floor</b> of ${money(fl)} (a team has to spend at least that)` : `${money(-under)} above the cap floor of ${money(fl)}`}. An empty cell is a season he's not signed for; later seasons count only contracts signed so far.</p><div class="tablewrap stats"><table data-noenh><thead><tr><th class="l sticky1">Player</th>${yrs.map((y) => `<th>${String(y).slice(2)}–${String(y + 1).slice(2)}</th>`).join("")}</tr></thead><tbody>${on.map((p) => `<tr class="click" data-gp="${p.id}"><td class="l sticky1">${gmp(p)} <span class="muted small">${posOf(p)}${!p.ext && p.exp === YR() + 1 ? " · " + (p.fa || "") : ""}</span></td>${yrs.map((y) => { const v = at(p, y); return `<td class="num">${v != null ? money(v) : ""}</td>`; }).join("")}</tr>`).join("")}
      ${dead.some((v) => v > 0.005) ? `<tr><td class="l sticky1">Buyouts and salary kept</td>${dead.map((v) => `<td class="num">${v > 0.005 ? money(v) : ""}</td>`).join("")}</tr>` : ""}${minors > 0.005 ? `<tr><td class="l sticky1">Past 23 players, in the minors</td>${yrs.map((y, n) => `<td class="num">${n ? "" : "−" + money(minors)}</td>`).join("")}</tr>` : ""}${reliefOf(c.A, W, t, c.pos) ? `<tr><td class="l sticky1">${D.rv >= 8 ? "Long-term injured reserve" : "Out for the season (off the cap)"}</td>${yrs.map((y, n) => `<td class="num">${n ? "" : "−" + money(reliefOf(c.A, W, t, c.pos))}</td>`).join("")}</tr>` : ""}<tr><td class="l sticky1"><b>Total</b></td>${tot.map((v) => `<td class="num"><b>${money(v)}</b></td>`).join("")}</tr><tr><td class="l sticky1">Cap</td>${yrs.map((y) => `<td class="num">${money(capIn(y))}</td>`).join("")}</tr><tr><td class="l sticky1"><b>Room</b></td>${yrs.map((y, n) => { const r = !n && t === c.t ? c.room : capIn(y) - tot[n]; return `<td class="num"><b class="${r < 0 ? "loss" : n ? "" : "win"}">${r < 0 ? "−" : ""}${money(Math.abs(r))}</b></td>`; }).join("")}</tr><tr><td class="l sticky1">Cap floor</td>${yrs.map((y, n) => `<td class="num${tot[n] < floorIn(y) && !n ? " loss" : ""}">${money(floorIn(y))}</td>`).join("")}</tr></tbody></table></div>
      <p class="small muted">Room in later seasons is before re-signing anyone or adding players, so it shrinks as you fill the roster. The 2026–27 and 2027–28 caps are set; 2028–29 is the league's reported projection, and later caps are our assumption (+5% a season). The floor is set for the first two seasons ($76.9M and $83.9M) and kept at the same 73.9% of the cap after that.</p>`;
  }
  // how far a player's rating has moved since the season began
  const trend = (c, p) => { const v = LIVE && p ? progAt(LIVE.X, p, LIVE.d) : 0; return Math.abs(v) < 0.25 ? "" : `<span class="${v > 0 ? "win" : "loss"}" title="Change since the season began">${v > 0 ? "▲" : "▼"}${fmt1(Math.abs(v))}</span>`; };
  // what a line has done together, and whether it works (after eight games)
  function lineNote(c, ids, kind) {
    const sf = D.rv >= 15 && ids.every(Boolean) ? styleFit(ids, kind) : null, sty = sf && sf.v ? `<span class="${sf.v > 0 ? "win" : "loss"}">Styles: ${sf.say} (${sf.v > 0 ? "+" : "−"}${Math.abs(sf.v)} goals a season)</span>` : "", base = lineNote0(c, ids, kind);
    return [sty, base].filter(Boolean).join(" · ");
  }
  function lineNote0(c, ids, kind) {
    if (c.phase === "playoffs" && c.run && ids.every(Boolean)) {
      const P = playoffsOf(c.A, c.run), g = poG(c), z = P && P.lnThru ? P.lnThru(g ? poN(c) + 1 : poN(c), g || 7) : null, q = z && z[lineKey(ids)];
      return !q || !q[0] ? "Together in the playoffs: no games yet" : `Together in the playoffs: ${q[1]}–${q[2]} in goals over ${q[0]} game${q[0] === 1 ? "" : "s"}`;
    }
    const q = c.z && c.z.ln && ids.every(Boolean) && c.z.ln[lineKey(ids)]; if (!prgOn(c.A) || !q || !q[0]) return "";
    const f = 0.6 * fitOf(c.A, ids, kind) / (kind === "D" ? 1.1 : 1.6) + 0.5 * (q[1] - q[2]) / Math.sqrt(Math.max(4, q[1] + q[2])), hi = 0.55; return `Together: ${q[1]}–${q[2]} in goals over ${q[0]} game${q[0] === 1 ? "" : "s"}${q[0] < 8 ? "" : f >= hi ? `, <b class="win">a good fit</b>` : f <= -hi ? `, <b class="loss">not working</b>` : ", an average fit"}`;
  }
  // why a player's rating has moved: the biggest part of it, with the numbers behind it
  function whyMoved(c, p) {
    const X = LIVE.X, seg = segEnd(LIVE.d), v = progAt(X, p, LIVE.d), x = c.z && c.z.xp && c.z.xp[p.id], l = pgOf(X, p.id, seg), age = driftMean(p.age) * Math.min(LIVE.d, spanOf().last) / SEASON_DAYS;
    const pts = x && x[2] >= 5 ? (p.grp === "G" ? `${x[1]} goals allowed, about ${Math.round(x[0])} expected` : `${x[1]} point${x[1] === 1 ? "" : "s"} in ${x[2]} games, about ${Math.round(x[0])} expected`) : "", good = x && (p.grp === "G" ? x[1] < 0.93 * x[0] : x[1] > 1.1 * x[0] + 0.5), poor = x && (p.grp === "G" ? x[1] > 1.07 * x[0] : x[1] < 0.9 * x[0] - 0.5);
    const parts = D.rv >= 5 ? [["perf", pfOf(X, p.id, seg, 0)], ["rest", pfOf(X, p.id, seg, 1)], ["line", l], ["age", age]] : [["line", l], ["age", age], ["rest", v - l - age]], top = parts.filter((q) => q[1] * v > 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0] || ["rest", v];
    if (top[0] === "line") return D.rv >= 19 ? (v > 0 ? "his line is a good fit" : "his line isn't working") : v > 0 ? "his line and role suit him" : "wrong line or too little ice time";
    if (top[0] === "age") return v > 0 ? "young and developing" : `slowing down at ${Math.floor(p.age)}`;
    if (top[0] === "perf" || (D.rv < 5 && pts && (v > 0 ? good : poor))) return pts;
    return v > 0 ? `${p.grp === "G" ? "looks sharper than his numbers" : "better without the puck"}${pts && poor ? `, though ${p.grp === "G" ? "the goals don't show it" : "he isn't scoring"} (${pts})` : ""}` : `${p.grp === "G" ? "rebounds and positioning have slipped" : "his play without the puck has slipped"}${pts && good ? `, though ${p.grp === "G" ? "the goals don't show it" : "he's scoring"} (${pts})` : ""}`;
  }
  // players you're following (ZenGM-style watch list): where they are, what they cost, when they can move
  function watchCard(c, S) {                       // S: the summer, when there is one (who re-signed, who retired)
    const l = (c.g.watch || []).map((id) => PBY[id]).filter(Boolean); if (!l.length) return "";
    const stay = (p) => { if (!S || p.exp !== S.y1) return ""; if ((S.done || []).some((x) => x.p.id === p.id)) return " · <b>retiring</b>"; for (const [a, x] of Object.entries(S.T)) { const r = x.ros.find((z) => z.p.id === p.id); if (r && r.re) return ` · ${r.re === 1 ? "re-signed" : "kept (restricted)"} by ${a === c.t ? "<b>you</b>" : esc(a)}: ${money(r.hit)}`; } return ""; };
    const M = c.phase === "summer" && c.A.mkt, out = M ? new Set(mktLeft(M).map((p) => p.id)) : null, signedNow = M ? Object.fromEntries(M.log.map((x) => [x.p, x])) : {};
    const row = (p) => { const a = c.W.teamOf[p.id] || p.team, sg = c.W.signed[p.id], aav = sg ? sg.aav : p.aav, cl = D.rv >= 16 ? clauseOf(p, c.A) : null, fa = out && out.has(p.id), got = signedNow[p.id];
      const mv = c.phase === "season" && c.run ? (c.run.moves || []).filter((x) => x.ga.concat(x.gb).includes("p" + p.id)).pop() : null, mvT = mv ? ` <span class="muted">(traded ${mv.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })} from ${esc(mv.ga.includes("p" + p.id) ? mv.a : mv.b)})</span>` : "";
      const where = got ? `signed with ${got.t === c.t ? "<b>you</b>" : esc(got.t)}: ${money(got.aav)} × ${got.y}` : fa ? "<b>a free agent now</b>" : (a === c.t ? "<b>yours</b>" : a ? esc(a) : "unsigned") + mvT + stay(p), st = stay(p);
      return `<li>${gmp(p)}${tagOf(p)} <span class="muted">(${posOf(p)}, ${Math.floor(p.age)})</span> · ${where}${!fa && !got && !st && aav != null ? ` · ${money(aav)}${p.exp ? ` to ${p.exp}` : ""}${p.exp === YR() + 1 && !p.ext && c.phase !== "summer" ? " <b>(contract up this summer)</b>" : ""}` : ""} · value ${fmt1(p.value)}${cl && cl.on ? ` · ${cl.k}` : ""}${((h) => (h ? ` · <span class="loss">hurt</span>, ${backText(h)}` : ""))(injOn(c.A) ? hurtNow(c, p) : null)}</li>`; };
    return `<div class="card"><h2 style="margin-top:0">Your watch list</h2><ul class="alist small">${l.map(row).join("")}</ul><p class="small muted" style="margin-bottom:0">Add or remove players on their pages (☆).</p></div>`;
  }
  function trendCard(c) {                           // who's getting better and worse on your team, and why
    if (!LIVE || c.pos <= 0 || c.phase === "summer") return "";
    const on = rosterIn(c.W, c.t).filter((p) => !p.farm).map((p) => ({ p, v: progAt(LIVE.X, p, LIVE.d) })), up = on.filter((x) => x.v >= 0.25).sort((a, b) => b.v - a.v).slice(0, 4), dn = on.filter((x) => x.v <= -0.25).sort((a, b) => a.v - b.v).slice(0, 4), li = (x) => `<li>${gmp(x.p)} <span class="muted">(${posOf(x.p)}, ${Math.floor(x.p.age)})</span> ${trend(c, x.p)} · ${whyMoved(c, x.p)}</li>`;
    return up.length || dn.length ? `<div class="card"><h2 style="margin-top:0">Getting better and worse</h2><ul class="alist small">${up.concat(dn).map(li).join("")}</ul><p class="small muted" style="margin-bottom:0">Change in goals per 82 games since ${MID() ? "you took over, with the points counted from then" : "the season began"}. ${D.rv >= 19 ? "What he produces against what was expected moves it most, then how his line fits, and age. Ice time itself doesn't: a bigger role gives him more chances to show it, not more skill." : D.rv >= 5 ? "What he produces against what was expected moves it most, then his line, ice time and age." : "Lines, ice time and age move it."} Most of it lasts into next season.</p></div>` : "";
  }
  /* Playoffs: before each round you can change your lines and dress anyone in your system: there's
     no 23-man limit in the playoffs. The 2025 CBA's playoff cap: the cap hits of the men you dress plus dead cap
     (buyouts, salary kept, buried) must fit under the cap. The change your lines make is counted from the round you
     set them for (`A.pofx`, used by runLeague), against the lines you finished the season with. */
  /* Rule 12 (Dec 23, 2026, David): your playoff series is played a game at a time, and you can change your lines
     before any game. Lines for game g of round r are saved at the segment poSeg(r, g); a game uses the latest lines
     saved at or before it, so games already played never change. Games from before rule 12 get it from their next
     playoffs if a regular-season stop is played with this code (X.pgx). */
  const poGL = (X) => D.rv >= 12 || !!X.pgx;
  /* Rule 22 (Dec 25, 2026): signing for the playoffs. A drafted college player or European whose season ends after
     the regular season (a Frozen Four team, a club that goes deep in its playoffs) can sign off your reserve list and
     play in the playoffs while you're still in: reserve-list players are playoff-eligible (NHL bylaws; Ivan Demidov
     signed with Montréal on April 8, 2025 once SKA let him go and played in the playoffs). The move is a "sign" with
     po:1 made before a playoff game (at = poSeg of that game). Like a call-up during the season, his value (rp) adds to
     your team from that game on: poLines folds it into the playoff lines' change, so the series use it. */
  const poSigns = (X) => (X && X.moves ? X.moves.filter((m) => m.type === "sign" && m.po && PBY[m.p]) : []);
  const poDay = (r, g) => spanOf().last + PO_DAYS[r - 1] + 2 * (g - 1);       // the day of game g of round r: rounds as on the injury calendar, a game every other day
  /* The entry-level slide (CBA 9.1(d); PuckPedia's slide tracker): a deal signed at 18 or 19 (age on September 15 of
     the calendar year it's signed in, and not 20 by December 31 of that year) doesn't use a year in a season he plays
     fewer than 10 NHL games, playoffs included. Rule 22 applies it to men who sign when their college or club season
     ends (the col flag), who'd otherwise always lose the year. */
  const slideOk = (p) => ageNext(p) + 0.5 < 20;
  // the season's last world with the men you signed for the playoffs (their moves come after the season's run, rule 22)
  const RWC = new WeakMap();
  const runW = (g, run) => { const ps = poSigns(g); if (!ps.length || !run.all) return run.W; const k = JSON.stringify(ps.map((m) => [m.p, m.at])), h = RWC.get(run); if (h && h.k === k) return h.W; const W = gmWorld({ moves: run.all.concat(ps) }); RWC.set(run, { k, W }); return W; };
  const nhlGp = (h, p) => (!h ? 0 : (h[2] || 0) + (((p.grp === "G" ? h[5] : h[6]) || [])[0] || 0));      // NHL games in a season line (gameLines), playoffs included
  const poSeg = (r, g) => stopDays().length + 1 + r / 10 + g / 100;
  const poNext = (c) => { const r = c.A.rev.po + 1, pg = c.A.rev.pg && c.A.rev.pg.r === r ? c.A.rev.pg.g : 0; return { r, g: pg + 1 }; };
  const poPos = (c) => (c.phase === "playoffs" && poGL(c.A) && c.A.rev && c.A.rev.po < 4 ? ((x) => poSeg(x.r, x.g))(poNext(c)) : c.phase === "playoffs" ? stopDays().length + 1 : c.pos);
  const poEdit = (c) => c.phase === "playoffs" && c.A.rev && c.A.rev.po < 4 && (poGL(c.A) || !(c.A.rev.pg && c.A.rev.pg.r === c.A.rev.po + 1)) && c.run && c.run.R.detail.made.includes(c.i) && c.run.R.detail.outRound[c.i] > c.A.rev.po;
  function poCap(c, L) {
    const { W, t } = c, hit = (id) => { const p = PBY[id]; if (!p) return 0; const sg = W.signed[id]; return sg ? sg.aav : (p.aav != null ? p.aav : minIn(YR())) * (1 - (W.retained[id] ? W.retained[id].pct / 100 : 0)); };
    const ids = L.F.flat().concat(L.D.flat(), L.G).filter(Boolean), kept = Object.entries(W.retained).reduce((a, [id, r]) => { const p = PBY[id]; return a + (r.by === t && p ? p.aav * r.pct / 100 : 0); }, 0);
    const dead = deadIn(t, YR()) + (((D.owed || {})[t] || {})[YR()] || 0) + kept;
    const tot = ids.reduce((a, id) => a + hit(id), 0) + dead; return { tot, dead, over: tot - capIn(YR()), n: ids.length };
  }
  function poLines(c) {                          // the playoff lines' change, from the round (or game) about to be played
    const { A, W } = c, last = stopDays().length, ps = poSigns(A), at = poGL(A) ? poPos(c) : poSeg(A.rev.po + 1, 1), nope = (s, l) => (l.length ? new Set([...outAt(A, s), ...l.map((m) => m.p)]) : undefined);
    const a = linesNow(A, W, last, nope(last, ps)), b = linesNow(A, W, at, nope(at, ps.filter((m) => m.at > at + 1e-9))), ea = a.own ? linesEffect(a.ros, a.auto, a.L) : 0, eb = b.own ? linesEffect(b.ros, b.auto, b.L) : 0;
    const add = ps.filter((m) => m.at <= at + 1e-9).reduce((t, m) => { const p = PBY[m.p]; return t + Math.max(0, p.rp != null ? p.rp : kidRp(p)); }, 0), v = Math.round((eb - ea + add) * 10) / 10;
    if (!poGL(A)) { A.pofx = { ...(A.pofx || {}), [A.rev.po + 1]: v }; return; }
    const { r, g } = poNext(c); if (g === 1) A.pofx = { ...(A.pofx || {}), [r]: v }; else A.pofg = { ...(A.pofg || {}), [`${r}.${g}`]: v };
  }
  /* Power-play and penalty-kill formations: where each man in a unit stands. The order of a unit's players is the
     order of the spots. The formation is for show and for filling the unit: a unit's strength comes from its
     players' talent, the same in any shape. */
  const SHAPES = {
    "131": { name: "1-3-1", note: "four forwards and one defenceman: a quarterback at the point, shooters on the flanks for one-timers, a bumper in the middle, a man at the net", spots: [["Point", 50, 13], ["Left flank", 15, 44], ["Bumper", 50, 50], ["Right flank", 85, 44], ["Net front", 50, 79]] },
    umb: { name: "Umbrella", note: "two defencemen on the points, a man on the half-wall, a shooter in the slot and one at the net", spots: [["Left point", 24, 13], ["Right point", 76, 13], ["Half-wall", 14, 50], ["Slot", 52, 48], ["Net front", 50, 79]] },
    box: { name: "Box", note: "two forwards up top, two defencemen down low, guarding the middle", spots: [["Top left", 32, 32], ["Top right", 68, 32], ["Low left", 34, 66], ["Low right", 66, 66]] },
    dia: { name: "Diamond", note: "one forward up top pressuring the point, one in front of the net, defencemen on the sides", spots: [["Top", 50, 24], ["Low", 50, 72], ["Left", 20, 50], ["Right", 80, 50]] },
  };
  const RINK = `<svg class="rinkbg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="100" height="100" rx="0" fill="none"/><line x1="0" y1="4" x2="100" y2="4" class="bl"/><line x1="0" y1="88" x2="100" y2="88" class="gl"/><circle cx="24" cy="62" r="12" class="fc"/><circle cx="76" cy="62" r="12" class="fc"/><path d="M44 88 A6 6 0 0 1 56 88" class="cr"/><rect x="46" y="88" width="8" height="4" class="net"/></svg>`;
  // five power-play men in the order of a formation's spots: defencemen (or the best passers) on the points, the
  // purest passer on the half-wall or in the bumper spot, shooters on their one-timer side, the rest at the net
  function ppRoles(ps, f) {
    const l = ps.slice(), gp = (p) => Math.max(10, p.gp || 0), G = (p) => (p.g || 0) / gp(p), A1 = (p) => (p.a || 0) / gp(p), take = (fn) => { if (!l.length) return null; const k = l.reduce((b, p, x) => (fn(p) > fn(l[b]) ? x : b), 0); return l.splice(k, 1)[0]; };
    const pt = () => take((p) => (p.grp === "D" ? 10 : 0) + A1(p)), flank = (h) => take((p) => (p.grp === "D" ? -5 : 0) + G(p) + A1(p) + (p.hand === h ? 0.3 : 0));
    if (f === "131") { const a = pt(), lf = flank("R"), rf = flank("L"), b = take((p) => (p.grp === "D" ? -5 : 0) + G(p)); return [a, lf, b, rf, l[0] || null]; }
    const a = pt(), b = pt(), ld = a && b && a.hand === "R" && b.hand === "L" ? b : a, rd = ld === a ? b : a, hw = take((p) => (p.grp === "D" ? -5 : 0) + A1(p)), sl = take(G); return [ld, rd, hw, sl, l[0] || null];
  }
  const foOf = (S, p) => { const z = S && S[p.id], w = z && z.fot >= 30 ? z.fow : p.fow, n = z && z.fot >= 30 ? z.fot : p.fot; return n >= 30 ? `FO ${Math.round(100 * w / n)}%` : ""; };
  function linesPage(c, head, ros, S, pos) {
    const { A, t, W } = c, N = linesNow(A, W, pos), L = N.L, nxt = c.phase === "next", pe = poEdit(c), mock = nxt && !!c.saveMock, locked = (c.over && !pe) || (nxt && !mock), fx = N.own ? linesEffect(N.ros, N.auto, L) : 0, st = (p) => (S[p.id] && S[p.id].gp ? (p.grp === "G" ? `${svOf(S[p.id])}` : `${S[p.id].g + S[p.id].a} P`) : "");
    const dressed = new Set(L.F.flat().concat(L.D.flat(), L.G).filter(Boolean)), hurt = ros.filter((p) => !N.ros.includes(p) && !(N.bench || []).includes(p.id)), sp = (u) => u === "PP" || u === "PK", side = (p, u, j) => (D.rv >= 14 ? (u === "F" ? (p.grp === "D" ? " · a defenceman up front" : j === 1 && !plays(p, "C") ? " · not a centre" : "") : u === "D" ? (p.grp === "F" ? " · a forward on defence" : plays(p, j ? "RD" : "LD") ? "" : " · off side") : "") : u === "F" ? (plays(p, "LCR"[j]) ? "" : " · off position") : u === "D" ? (plays(p, j ? "RD" : "LD") ? "" : " · off side") : "");
    const opts = (id, gr, u, j) => { const l = N.ros.filter((p) => gr.includes(p.grp) && (!sp(u) || dressed.has(p.id)) && (D.rv < 5 || pe || dressed.has(p.id) || !isFarm(W, p))).sort((a, b) => rpLive(b) - rpLive(a)); return (id ? "" : `<option value="">Open</option>`) + l.map((p) => `<option value="${p.id}" ${p.id === id ? "selected" : ""}>${esc(p.name)} (${posOf(p)}, ${sgn(rpLive(p))})${dressed.has(p.id) ? "" : " · scratched"}${side(p, u, j)}</option>`).join(""); };
    const lasts = {}; N.ros.forEach((p) => { const k = lastName(p); lasts[k] = (lasts[k] || 0) + 1; });
    const cell = (id, u, i, j) => { const p = PBY[id], gr = u === "PP" ? "FD" : u === "PK" ? (j < 2 ? "F" : "D") : u[0]; return `<div class="lcell${p ? "" : " empty"}"><b>${p ? esc((lasts[lastName(p)] > 1 ? p.name[0] + ". " : "") + lastName(p)) : "Call-up"}</b><small>${p ? `${posOf(p)}${sp(u) ? "" : ` · ${sgn(rpLive(p))} ${trend(c, p)}`}${st(p) ? ` <span class="nw">${st(p)}</span>` : ""}${u === "F" && j === 1 && foOf(S, p) ? ` <span class="nw">${foOf(S, p)}</span>` : ""}` : "open spot"}</small>${locked ? "" : `<select aria-label="${u}${i + 1}, spot ${j + 1}" data-ln="${u}:${i}:${j}">${opts(id, gr, u, j)}</select>`}</div>`; };
    const saved = setLines(A, pos) || {}, ppF = (i, l) => (saved.PPF && saved.PPF[i]) || (l.filter((id) => PBY[id] && PBY[id].grp === "D").length >= 2 ? "umb" : "131"), pkF = (i) => (saved.PKF && saved.PKF[i]) || "box";
    const opn = (u, i, j) => ((L.open && L.open[u]) || []).find((o) => o[0] === i && o[1] === j), shown = (u, i) => ((L[u] && L[u][i]) || []).map((id, j) => (opn(u, i, j) ? null : id));
    const opNote = (u, i, j) => { const o = opn(u, i, j); if (!o) return ""; const was = PBY[o[2]], sub = PBY[L[u][i][j]], why = was ? (hurt.includes(was) ? `${lastName(was)} is hurt` : N.ros.includes(was) ? `${lastName(was)} isn't dressed` : `${lastName(was)} is gone`) : "nobody picked"; return `<small class="loss">${why}</small>${sub ? `<small>${esc(lastName(sub))} fills in for now</small>` : ""}`; };
    const rinkHtml = (u, i, ids0, f) => { const F0 = SHAPES[f] || SHAPES[u === "PP" ? "131" : "box"], keys = u === "PP" ? ["131", "umb"] : ["box", "dia"], ids = shown(u, i), anyOpen = ids.some((id) => !id) || ids.length < F0.spots.length;
      while (ids.length < F0.spots.length) ids.push(null);      // a short unit (injuries leave too few dressed skaters to fill it) shows open spots
      return `<div class="rinkwrap"><div class="rinkhead"><b>${u}${i + 1}</b> <span class="small muted">${F0.name}</span>${locked ? "" : `<span class="seg sm">${keys.map((k) => `<button class="${k === f ? "on" : ""}" data-form="${u}:${i}:${k}">${SHAPES[k].name}</button>`).join("")}</span>`}</div>
        <div class="rink">${RINK}${(u === "PP" && !(saved.PPF && saved.PPF[i]) && !anyOpen && ids.every((id) => PBY[id]) ? ((o) => o.map((p) => (p ? ids.indexOf(p.id) : -1)))(ppRoles(ids.map((id) => PBY[id]), f)) : ids.map((_, j) => j)).map((jj, j) => { const id = ids[jj], p = PBY[id], sp0 = F0.spots[j] || ["", 50, 50], gr = u === "PP" ? "FD" : jj < 2 ? "F" : "D"; return `<div class="spot" style="left:${sp0[1]}%;top:${sp0[2]}%"><small>${sp0[0]}</small><b>${p ? esc((lasts[lastName(p)] > 1 ? p.name[0] + ". " : "") + lastName(p)) : "Open"}</b>${p ? `<small>${posOf(p)}${p.hand ? `, shoots ${p.hand}` : ""}</small>` : opNote(u, i, jj)}${locked ? "" : `<select aria-label="${u}${i + 1}, ${sp0[0]}" ${u === "PP" ? `data-spot="${i}:${j}:${f}"` : `data-ln="${u}:${i}:${jj}"`}>${opts(id, gr, u, jj)}</select>`}</div>`; }).join("")}</div>
        <p class="small muted rinknote">${F0.note}.</p></div>`; };
    const V = partsAll(A, W, pos), row = (tag, ids, u, i, note) => `<div class="lrow2"><div class="ltag">${tag}</div><div class="lcells c${ids.length}">${ids.map((id, j) => cell(id, u, i, j)).join("")}</div>${note ? `<div class="small muted lnote">${note}</div>` : ""}</div>`;
    const mode = (k) => (!N.U[k] ? "coach" : N.U[k] === "best" ? "best" : "own"), pickM = (k, l) => (locked ? `<h2>${l}</h2>` : `<div class="uhead"><h2>${l}</h2><div class="seg" role="group" aria-label="${({ F: "Forwards", D: "Defence", G: "Goalies", PP: "Power play", PK: "Penalty kill" })[k]}">${[["coach", sp(k) ? "Auto" : "Coach"], ...(sp(k) ? [] : [["best", "Best"]]), ["own", "Manual"]].map(([v, x]) => `<button data-um="${k}:${v}" aria-pressed="${mode(k) === v}">${x}</button>`).join("")}</div></div>`);
    const out = N.ros.filter((p) => !dressed.has(p.id)).sort((a, b) => rpLive(b) - rpLive(a)), W0 = gmWorld({ moves: [] }), traded = allMoves(c).some((m) => m.type === "trade" ? m.a === t || m.b === t : m.t === t);
    const pc = pe ? poCap(c, L) : null, ppForm = (u) => { const nd = u.filter((id) => PBY[id] && PBY[id].grp === "D").length; return nd >= 2 ? "umbrella, 3F 2D" : nd === 1 ? "1-3-1, 4F 1D" : `${5 - nd}F ${nd}D`; };
    const benchHtml = (N.bench || []).length && !locked ? `<div class="card"><h2 style="margin-top:0">Back from injury, waiting for you</h2><ul class="alist small">${N.bench.map((id) => PBY[id]).filter(Boolean).map((p) => `<li>${gmp(p)} <span class="muted">(${posOf(p)}, ${sgn(rpLive(p))} goals per 82)</span>: healthy, sitting until you put him back in. <button class="linkbtn" data-backin="${p.id}">Put him back in</button></li>`).join("")}</ul></div>` : "";
    const html = `${head}${benchHtml}${pe ? `<div class="card ${pc.over > 0 ? "warn" : ""}"><h2 style="margin-top:0">Playoff lines, ${poGL(c.A) ? `before game ${poNext(c).g} of ` : ""}round ${c.A.rev.po + 1}</h2><p class="small">${poGL(c.A) ? "Change them before any game: each game is played with the lines you set before it, and games already played stay as they were." : "Change them before each round."} There's no 23-man limit in the playoffs, so you can dress anyone in your system: picking a man from the minors calls him up. The playoff cap (2025 CBA): the cap hits of the men you dress plus dead cap must fit under the ${money(capIn(YR()))} cap.</p><p class="small" style="margin-bottom:0">Your dressed lineup: <b class="${pc.over > 0 ? "loss" : ""}">${money(pc.tot)}</b>${pc.dead > 0.005 ? ` (dead cap ${money(pc.dead)})` : ""}, ${pc.over > 0 ? `<b class="loss">${money(pc.over)} over: dress cheaper players before the next round</b>` : `${money(-pc.over)} under`}.</p></div>` : ""}<div class="card"><p class="small" style="margin-top:0">${nxt ? `The lines if ${gmLabel()} started today, with everyone signed so far. Trades, buyouts and signings show up here right away. You set your own lines once the season starts.` : locked ? "The season is over, so these are your final lines." : `Coach: the lines your staff would play. Best: the strongest by rating, kept up to date. Manual: yours; tap a spot to change it. You can switch any time, unit by unit.${N.own && Math.abs(fx) >= 0.05 ? ` Against the coach's lines: <b class="${fx < 0 ? "loss" : "win"}">${sgn(fx)} goals per 82 games</b>.` : ""}`}</p>${locked ? "" : `<p class="btnrow" style="margin:0 0 4px"><button class="more" data-uall="coach">All coach</button> <button class="more" data-uall="best">All best</button></p>`}
      ${pickM("F", "Forwards")}<div class="lines">${L.F.map((l, i) => row("L" + (i + 1), l, "F", i, lineNote(c, l, "F"))).join("")}</div>
      ${pickM("D", "Defence")}<div class="lines">${L.D.map((l, i) => row("D" + (i + 1), l, "D", i, lineNote(c, l, "D"))).join("")}</div>
      ${pickM("G", "Goalies")}<div class="lines">${row("G", L.G, "G", 0)}</div>
      <p class="small muted">The number is each player's effect on your goal difference over 82 games${prgOn(A) ? ", with how far it's moved this season. Every line has its own chemistry: after eight games together you can see if it works" : ""}. First line ${SLOT.F[0]} minutes a night, fourth ${SLOT.F[3]}. The first goalie plays seven games in ten.</p></div>
      <div class="card">${pickM("PP", `Power play <span class="muted small">${c.me && c.me.ppo > 5 ? pct(c.me.ppg / c.me.ppo, 1) : ""}</span>`)}<div class="rinks">${L.PP.map((l, i) => rinkHtml("PP", i, l, ppF(i, l))).join("")}</div>
        <p class="small muted">Most NHL power plays now use a 1-3-1 with four forwards; the umbrella, with two defencemen on the points, is the older look. Picking a formation fills the unit for it: the best power-play men, shooters on their one-timer side (a right-handed shot on the left flank). Tap a spot to put someone else there. The spots are where they stand; the unit's strength comes from its players.</p>
        ${pickM("PK", `Penalty kill <span class="muted small">${c.me && c.me.pko > 5 ? pct(1 - c.me.pkg / c.me.pko, 1) : ""}</span>`)}<div class="rinks">${L.PK.map((l, i) => rinkHtml("PK", i, l, pkF(i))).join("")}</div><p class="small muted" style="margin-bottom:0">Penalty-killing units are two forwards and two defencemen, as almost every NHL team plays them, in a box or a diamond.</p></div>
      ${hurt.length ? `<div class="card small"><b>Hurt:</b> ${hurtList(c, hurt)}<p class="small muted" style="margin-bottom:0">When a man gets hurt between stops, the next best one takes his spot. When he's back, so is his place in your lines.</p></div>` : ""}
      ${out.length ? `<div class="card small"><b>Not dressed:</b> ${out.map((p) => `${gmp(p)} (${posOf(p)}, ${sgn(rpLive(p))}${isFarm(W, p) ? ", minors" : ""})`).join(", ")}${D.rv >= 5 && !locked && out.some((p) => isFarm(W, p)) ? ` <a href="#/gm/team/roster">Call someone up</a> to use a man from the minors.` : ""}</div>` : ""}
      ${traded ? `<div class="card"><h2 style="margin-top:0">${MID() ? "When you took over" : "At the start of the season"}, and now</h2>${beforeAfter(c, t, W0, W)}</div>` : ""}`;
    return { html, wire: () => {
      const cur = () => ({ ...(setLines(A, pos) || {}) }), save = (n) => { if (mock) { c.saveMock(n); const y = window.scrollY; gmSave(c.g); renderGM(); window.scrollTo(0, y); return; } A.ln = { ...(A.ln || {}), [pos]: n }; if (pe) poLines(c); const y = window.scrollY; gmSave(c.g); renderGM(); window.scrollTo(0, y); }, copy = (x) => JSON.parse(JSON.stringify(x)), setU = (n, k, v) => { if (v === "coach") delete n[k]; else if (v === "best") n[k] = "best"; else n[k] = copy(L[k]); };
      app.querySelectorAll("[data-form]").forEach((b) => { b.onclick = () => {
        const [u, i0, f] = b.dataset.form.split(":"), i = +i0, n = cur();
        if (u === "PK") { n.PKF = { ...(n.PKF || {}), [i]: f }; if (!Array.isArray(n.PK)) n.PK = copy(L.PK); save(n); return; }
        const U = copy(L.PP), keep = i === 1 ? new Set(U[0] || []) : new Set(), pool = (g) => N.ros.filter((p) => p.grp === g && dressed.has(p.id) && !keep.has(p.id)).sort((x, y) => ppTal(y) - ppTal(x));
        const nf = f === "131" ? 4 : 3, Fs = pool("F").slice(0, nf), Ds = pool("D").slice(0, 5 - nf); if (Fs.length + Ds.length < 5) return;
        U[i] = ppRoles(Fs.concat(Ds), f).map(idOf);
        if (i === 0 && U[1]) { const mine = new Set(U[0]), spare = (g) => N.ros.filter((p) => p.grp === g && dressed.has(p.id) && !mine.has(p.id) && !U[1].includes(p.id)).sort((x, y) => ppTal(y) - ppTal(x)); U[1] = U[1].map((id) => { if (!mine.has(id)) return id; const q = spare(PBY[id] ? PBY[id].grp : "F")[0] || spare(PBY[id] && PBY[id].grp === "D" ? "F" : "D")[0]; return q ? q.id : id; }); }
        n.PP = U; n.PPF = { ...(n.PPF || {}), [i]: f }; save(n);
      }; });
      app.querySelectorAll("[data-ppf]").forEach((b) => { b.onclick = () => {
        const [i, f] = b.dataset.ppf.split(":").map(Number), n = cur(), U = copy(L.PP), other = new Set(U[1 - i] || []), dr = (g) => N.ros.filter((p) => p.grp === g && dressed.has(p.id) && !other.has(p.id)).sort((x, y) => ppTal(y) - ppTal(x)).map(idOf);
        U[i] = dr("F").slice(0, f).concat(dr("D").slice(0, 5 - f)); if (U[i].length < 5) return; n.PP = U; save(n);
      }; });
      app.querySelectorAll("[data-um]").forEach((b) => { b.onclick = () => { const [k, v] = b.dataset.um.split(":"), n = cur(); setU(n, k, v); save(n); }; });
      app.querySelectorAll("[data-uall]").forEach((b) => { b.onclick = () => { const n = {}; if (b.dataset.uall === "best") ["F", "D", "G"].forEach((k) => { n[k] = "best"; }); save(n); }; });
      /* a power-play spot: the units keep the formation and order you see (no reshuffling), the man you pick takes
         that spot, and if he was elsewhere on the power play he swaps with the man who was there */
      // special-teams units as saved: an open spot keeps the man who was there (hurt, say), so he's back in it when he can play
      const kept = (u) => { const R = copy(L[u]); ((L.open && L.open[u]) || []).forEach(([i, j, was]) => { if (R[i]) R[i][j] = was; }); return R; };
      app.querySelectorAll("[data-spot]").forEach((el) => { el.onchange = () => {
        const [i, j] = el.dataset.spot.split(":").map(Number), n = cur(), U = kept("PP"), id = el.value === "" ? null : +el.value, op = (k) => ((L.open && L.open.PP) || []).some((o) => o[0] === k);
        const fixed = (k) => (saved.PPF && saved.PPF[k] ? U[k].slice() : U[k] && !op(k) && U[k].length >= 5 && U[k].every((x) => PBY[x]) ? ppRoles(U[k].map((x) => PBY[x]), ppF(k, U[k])).map((p) => (p ? p.id : null)) : (U[k] || []).slice());
        const F = { 0: fixed(0), 1: fixed(1) }, was = F[i][j];
        if (id != null) { const k = F[i].indexOf(id); if (k >= 0) F[i][k] = was; else { const o = 1 - i, kk = F[o] ? F[o].indexOf(id) : -1; if (kk >= 0) F[o][kk] = was; } }
        F[i][j] = id;
        n.PP = [F[0], F[1]].filter((x, k) => U[k]); n.PPF = { 0: ppF(0, L.PP[0]), ...(U[1] ? { 1: ppF(1, L.PP[1]) } : {}), ...(n.PPF || {}) }; save(n);
      }; });
      app.querySelectorAll("[data-ln]").forEach((el) => { el.onchange = () => {
        const [u, i, j] = el.dataset.ln.split(":"), id = el.value ? +el.value : null, n = cur(), U = u === "PP" || u === "PK" ? kept(u) : copy(L[u]), arr = u === "G" ? U : U[+i], old = arr[+j];
        (u === "G" ? [U] : U).forEach((l) => { const k = l.indexOf(id); if (k >= 0 && id) l[k] = old; });
        arr[+j] = id; n[u] = U;
        if (u === "F" || u === "D") { const on = new Set((u === "F" ? U : L.F).flat().concat((u === "D" ? U : L.D).flat())); ["PP", "PK"].forEach((k) => { if (!Array.isArray(n[k])) return; n[k] = n[k].map((l) => l.map((x) => (x === old && !on.has(old) ? id : x))); const all = n[k].flat(); if (new Set(all).size !== all.length) delete n[k]; }); }
        save(n);
      }; });
    } };
  }

  /* ---- Needs ---- */
  function gmNeeds(c) {
    if (c.phase === "summer") { const h = nextView(c, (x) => gmNeeds(x).html); return { html: h, wire: () => app.querySelectorAll("[data-dir]").forEach((b) => { b.onclick = () => { if (b.dataset.dir) c.g.dir = b.dataset.dir; else delete c.g.dir; gmSave(c.g); renderGM(); }; }) }; }
    const { A, t, W, g, mode } = c;
    const V = partsAll(A, W, c.pos), gaps = gapsOf(V, t), odds = Object.fromEntries(D.teams.map((x, k) => [x.team, c.run && !c.over ? c.run.odds[x.team] : x.playoff_prob])), rk = V.rank[t], avg = (k) => D.teams.reduce((a, x) => a + V.parts[x.team][k], 0) / 32;
    const bar = (r) => `<span class="nbar"><i style="width:${Math.round(100 * (33 - r) / 32)}%" class="${r <= 10 ? "hi" : r >= 22 ? "lo" : ""}"></i></span>`, word = (r) => (r <= 10 ? "Strength" : r <= 21 ? "Fine" : "Need");
    const row = (l, r, v) => `<div class="nrow"><div>${l}</div>${bar(r)}<div class="num">${ordinal(r)}</div><div class="small ${r >= 22 ? "loss" : r <= 10 ? "win" : "muted"}">${word(r)}</div><div class="small muted hide-sm">${v}</div></div>`;
    const parts = PARTS.map(([k, l]) => row(l, rk[k], `${sgn(V.parts[t][k])} goals per 82, average ${sgn(avg(k))}`)).join("") + row("Prospects", rk.pros, `top ten worth ${fmt1(V.pros[t])}`) + row("Draft picks", rk.picks, `worth ${fmt1(V.picks[t])}`);
    const dir = `<div class="seg wrap" role="group" aria-label="Direction">${[["win", "Win now"], ["bal", "In between"], ["reb", "Rebuild"]].map(([k, l]) => `<button data-dir="${k}" aria-pressed="${mode === k}">${l}</button>`).join("")}</div>`, auto = modeAt(c.odds);
    const open = c.phase === "season" || c.phase === "next", big = gaps.filter((x) => x.gap > 0.5).slice(0, 3), worstK = big[0];
    const advice = mode === "win" ? (big.length ? `You're trying to win this season, so fix the lineup first: ${big.map((x) => x.label.toLowerCase()).join(", then ")}. Picks and prospects are what you pay with.` : "Your lineup has no weak part. Add depth only if it's cheap, and keep your picks.")
      : mode === "reb" ? `You're building for later, so this season's holes matter less. Turn veterans and expiring contracts into picks and prospects${rk.picks >= 17 || rk.pros >= 17 ? `, where you rank ${ordinal(Math.max(rk.picks, rk.pros))}` : ""}, and play your young players.`
        : `You could go either way. Don't pay a first-round pick for a rental; look for players 26 or younger with term${big.length ? `, above all for your ${worstK.label.toLowerCase()}` : ""}.`;
    const tRow = (x, sell) => `<div class="fa"><div class="faname"><b>${gmp(x.p)}</b> <span class="muted small">${posOf(x.p)}, ${Math.floor(x.p.age)}${x.a ? ` · <a href="#/gm/t/${x.a}">${x.a}</a>` : ""} · ${money(x.p.aav)}${x.p.exp ? ` through ${x.p.ext ? x.p.ext[2] : x.p.exp}` : ""} · value ${fmt1(x.p.value)}</span><div class="small">${x.note}</div></div><div class="fabid">${askBtn("p" + x.p.id, sell)}</div>${askBox("p" + x.p.id)}</div>`;
    const buys = open && mode !== "reb" ? big.map((x) => { const l = targetsFor(A, W, V, x, odds, c.room); return l.length ? `<h3>${x.label} <span class="muted small">${ordinal(x.rank)} of 32</span></h3>${l.map((q) => tRow({ ...q, note: `+${fmt1(q.gain)} goals per 82 over the man he'd replace${q.left === 0 ? (c.phase === "next" ? " · one season left on his deal" : " · contract ends this summer") : ""}${odds[q.a] <= 0.25 ? (c.phase === "next" ? " · his team looks weak" : " · his team is out of the race") : ""}${q.p.aav > c.room + 1e-9 ? ` · you'd have to send back about ${money(q.p.aav - Math.max(0, c.room))} in salary` : ""}` })).join("")}` : ""; }).join("") : "";
    const sells = open && mode !== "win" ? rosterIn(W, t).filter((p) => !p.farm && !hurtNow(c, p) && p.aav != null && p.exp && !icon(p, t) && !kid(p) && (p.age >= 28 || (seasonsAfter(p) === 0 && p.fa === "UFA")) && assetVal("p" + p.id).win > 1.5).map((p) => ({ p, w: assetVal("p" + p.id).win, r: assetVal("p" + p.id).reb, left: seasonsAfter(p) })).sort((a, b) => (b.w - b.r + (b.left === 0 ? 3 : 0)) - (a.w - a.r + (a.left === 0 ? 3 : 0))).slice(0, 6) : [];
    const html = `<h1>What you need${c.phase === "next" ? ` for ${gmLabel()}` : ""}</h1><div class="card"><div class="small muted" style="margin-bottom:6px">Your direction${g.dir ? "" : " (from your playoff chances)"}</div>${dir}${g.dir && g.dir !== auto ? `<p class="small muted" style="margin:8px 0 0">Your ${pctSmart(c.odds)} playoff chance says ${MODES[auto].label.toLowerCase()}. <button class="linkbtn" data-dir="">Go by that</button></p>` : `<p class="small muted" style="margin:8px 0 0">It decides which offers come to you and how your trades are graded.</p>`}<p style="margin-bottom:0">${advice}</p></div>
      <div class="card"><h2 style="margin-top:0">Part by part</h2><div class="needs">${parts}</div><p class="small muted" style="margin-bottom:0">Rank among the 32 teams right now. Average age ${fmt1(V.age[t])}, ${ordinal(rk.age)} youngest. Cap room ${money(c.room)}.</p></div>
      ${buys ? `<div class="card"><h2 style="margin-top:0">Who could help</h2>${buys}</div>` : ""}${sells.length ? `<div class="card"><h2 style="margin-top:0">Who to sell</h2><p class="small">Worth more to a contender now than to you later.</p>${sells.map((q) => tRow({ p: q.p, note: `Worth ${fmt1(q.w)} to a contender, ${fmt1(q.r)} to a rebuilding team${q.left === 0 ? " · can leave for nothing this summer" : ""}` }, 1)).join("")}</div>` : ""}
      ${open ? `<p class="small"><a href="#/gm/trades/find">Find a player by position</a></p>` : ""}`;
    return { html, wire: () => app.querySelectorAll("[data-dir]").forEach((b) => { b.onclick = () => { if (b.dataset.dir) g.dir = b.dataset.dir; else delete g.dir; gmSave(g); renderGM(); }; }) };
  }
  // the league that trades are made in at this point of your game: this season's, or next season's in the summer
  const inTrade = (c, f) => within(c.phase === "summer" ? summerBundle(c.A) : gmBundle(c.A), () => { blockOf(c); return f(); });
  const canTrade = (c) => (c.phase === "season" && !pastDl(c.pos)) || c.phase === "summer";
  /* ---- Trade blocks ----
     Who the other teams would move, and why: contracts they regret, veterans and expiring
     deals on teams out of the race, no cap room, a spare goalie, a young player with no spot,
     a bad year. Fixed by the game and the season, and by how things stand. */
  function blockOf(c) {                             // call inside the league trades are made in
    if (BLK.D === D) return BLK.m;
    const m = new Map(), sum = c.phase === "summer";
    D.teams.forEach((x) => {
      const a = x.team; if (a === c.t) return;
      const u = (p, k) => u21(`blk|${c.g.fz}|${YR()}|${k}|${p.id}`), mode = modeAt(x.playoff_prob), ros = PL.players.filter((p) => p.team === a && p.status === "roster" && !p.hurt && p.aav != null && p.exp), by = (g) => ros.filter((p) => p.grp === g).sort((p, q) => rpOf(q) - rpOf(p)), F = by("F"), Dm = by("D"), G = by("G"), space = teamCap(a).space, l = [];
      ros.forEach((p) => {
        const v = assetVal("p" + p.id), left = seasonsAfter(p), th = sum ? "has a season left" : "ends this summer"; let w = "";
        if (v.bal < -0.3 && p.aav >= 2.5 && left >= 1 && u(p, "bad") < 0.8) w = `a contract they regret: ${money(p.aav)} through ${p.ext ? p.ext[2] : p.exp}`;
        else if (kid(p) || icon(p, a)) return;
        else if (mode === "reb" && left === 0 && ufaX(p) && p.age >= 26 && v.win > 0.8) w = `his contract ${th} and they're ${sum ? "rebuilding" : "out of the race"}`;
        else if (mode === "reb" && p.age >= 28 && v.win >= 1.5 && u(p, "vet") < (v.bal >= 12 ? 0.3 : 0.65) * (sum || c.pos > 0 || MID() ? 1 : 0.6)) w = "they're rebuilding and want picks or prospects";
        else if (G.length >= 3 && G.indexOf(p) >= 1) w = "they have three goalies";
        else if (p.age < 26 && v.bal >= 2 && (F.indexOf(p) >= 9 || Dm.indexOf(p) >= 5) && u(p, "role") < 0.5) w = "stuck behind others and wants a bigger role";
        else if (!sum && prgOn(c.A) && c.pos > 0 && mode !== "reb" && p.aav >= 3 && progAt(c.A, p, stopDay(c.pos)) <= -1.4 && u(p, "year") < 0.6) w = "he's having a poor year and they'd like a change";
        else if (space < 1 && mode !== "reb" && p.aav >= 3 && v.bal < 10 && u(p, "cap") < 0.3) w = "they need cap room";
        if (w) l.push({ p, a, w });
      });
      l.sort((p, q) => Math.abs(assetVal("p" + q.p.id).bal) - Math.abs(assetVal("p" + p.p.id).bal)).slice(0, 6).forEach((z) => m.set(z.p.id, z));
    });
    BLK = { D, m };
    return m;
  }
  // would the other team do it, and where it leaves your cap (call inside the league trades are made in)
  function dealCheck(c, them, gives, gets, ret = {}) {       // ret: share of a cap hit kept by the team sending him (code -> 25 or 50)
    const mT = autoMode(them), f = (x) => 1 - (ret[x] || 0) / 100, sum = (cs) => cs.reduce((a, x) => a + (x[0] === "p" && PBY[+x.slice(1)] && PBY[+x.slice(1)].status !== "prospect" ? (PBY[+x.slice(1)].aav || 0) * f(x) : 0), 0), val = (cs) => packageValue(cs.map((x) => assetVal(x)[mT] + (ret[x] ? retVal(PBY[+x.slice(1)], ret[x], mT) : 0))), b = teamCap(them).space, me = teamCap(c.t).space, d = sum(gets) - sum(gives);
    const cb = c.A && D.rv >= 16 ? clauseBlock(c.A, gets, them) || clauseBlock(c.A, gives, c.t) : "";        // a protected player who won't go there (gets: your pieces, going to them; gives: theirs, coming to you)
    return { no: dealProblems({ them, gives, gets, vg: val(gives), vt: val(gets), before: b, after: b - d, summer: c.phase === "summer" }).concat(cb ? [cb] : []), room: me + d, was: me };
  }
  /* What a fair trade looks like: what other teams would pay for one of yours (sell), or what
     you'd have to give for one of theirs. Every package listed is one they'd say yes to. */
  function askPrice(c, code, sell) {
    return inTrade(c, () => {
      const isP = code[0] === "p", p = isP ? PBY[+code.slice(1)] : null, row = isP ? null : D.picks.find((r) => pickKey(r) === code.slice(1) && r.prob >= 0.995), own = isP ? p && p.team : row && row.owner, sum = c.phase === "summer"; MYDIR = [c.t, c.mode];
      try {
        if (!own || !team(own) || (isP && p.status === "fa")) return `<p class="small">${isP ? (sum ? "He has no contract for next season, so there's nobody to trade with." : "He isn't on a team.") : "That pick can't be traded right now."}</p>`;
        const cd = (l) => l.map((a) => a.kind + a.id), yes = (T, l) => !dealCheck(c, sell ? T : own, sell ? cd(l) : [code], sell ? [code] : cd(l)).no.length;
        const bf = sell && gmv.bf ? gmv.bf : { want: "any", from: "all" }, okFrom = (T) => bf.from === "all" || (bf.from === "div" ? team(T) && team(c.t) && team(T).div === team(c.t).div : autoMode(T) === bf.from);
        const r = findPackages(code, own, sell ? "all" : c.t, sell ? (T, l) => okFrom(T) && yes(T, l) : yes, sell ? bf.want : "any"), who = esc(isP ? p.name : codeName(code));
        let l = (r.list || []).map((x) => { const add = cd(x.assets), T = sell ? x.T : own, give = sell ? (r.dump ? [code].concat(add) : [code]) : r.dump ? [] : add, get = sell ? (r.dump ? [] : add) : r.dump ? [code].concat(add) : [code], k = dealCheck(c, T, get, give); return { x, T, give, get, k }; }).filter((z) => !z.k.no.length);
        l.sort((a, b) => (a.k.room < -1e-6 && a.k.room < a.k.was ? 1 : 0) - (b.k.room < -1e-6 && b.k.room < b.k.was ? 1 : 0)); l = l.slice(0, sell ? 5 : 4);
        if (!l.length) {
          const best = isP && !sell && PL.players.filter((q) => q.team === own && q.status !== "fa" && q.value > p.value).length === 0 && p.value >= 20 && p.age < 31;
          return `<p class="small">${r.dump ? (sell ? "His contract costs more than he gives, and no team with the room would take him, even with a pick or prospect added." : "His contract costs more than he gives, but they have nothing fair to add to it.") : best ? `${who} is their best player. They'd only move him for a clear win, and nothing you have gets there.` : sell ? `No team would give a fair package for ${who} right now${bf.want !== "any" || bf.from !== "all" ? " with those filters. Try Anything fair, or every team" : ""}.` : `Nothing you have makes a deal for ${who} that's fair for both teams right now.`}</p>`;
        }
        const txt = (x) => x.assets.map((a) => `${a.kind === "p" && PBY[+a.id] ? gmp(PBY[+a.id]) : esc(a.label)} <span class="muted">(${fmt1(a.val("bal"))})</span>`).join(" + "), href = (z) => `#/gmtrade?a=${c.t}&b=${z.T}&ma=${c.mode}&ga=${z.give.join(".")}&gb=${z.get.join(".")}`;
        const head = r.dump ? (sell ? `His contract costs more than he gives. These teams would take him if you add:` : `His contract costs more than he gives, so ${esc(tname(own))} would add this for you to take him:`) : sell ? `Deals these teams would say yes to for ${who}:` : `${esc(tname(own))} would say yes to any one of these:`;
        return `<p class="small" style="margin:6px 0 2px">${head}</p><ul class="alist small">${l.map((z) => `<li>${sell ? `<b>${esc(tname(z.T))}:</b> ` : ""}${txt(z.x)} <a href="${href(z)}">Open this trade</a>${z.k.room < -1e-6 && z.k.room < z.k.was ? ` <span class="loss">(puts you ${money(-z.k.room)} over the cap)</span>` : ""}</li>`).join("")}</ul>`;
      } finally { MYDIR = null; }
    });
  }
  const askBtn = (code, sell, label) => `<button class="linkbtn" data-ask="${code}"${sell ? ' data-sell="1"' : ""}>${label || (sell ? "What could I get?" : "What would it cost?")}</button>`, askBox = (code) => `<div id="ask${code}" class="askbox"></div>`;

  /* ---- Trades ---- */
  const TR_TABS = [["", "Offers"], ["block", "Your block"], ["find", "Find a player"], ["pack", "Package finder"], ["done", "Done trades"]];
  const FIND = { pos: "all", who: "block", max: 0, min: 0, age: 0, amin: 0, yrs: 0, sort: "val", sty: "", n: 20 };
  const yrsLeft = (p) => (p.exp ? p.exp - YR() : 0), yrsOk = (p, y) => !y || p.status === "prospect" || (y === 1 ? yrsLeft(p) <= 1 : y === 2 ? yrsLeft(p) >= 1 && yrsLeft(p) <= 2 : y === 3 ? yrsLeft(p) >= 3 && yrsLeft(p) <= 5 : yrsLeft(p) >= 6);
  function gmTrades(c, path) {
    const { A, g, t, W, pos } = c, sub = path[1] || "", sum = c.phase === "summer", open = canTrade(c), head = `<h1>Trades</h1><div class="controls"><div class="seg wrap">${TR_TABS.map(([k, l]) => `<a href="#/gm/trades${k ? "/" + k : ""}" class="${k === sub ? "on" : ""}">${l}</a>`).join("")}</div></div>`;
    { const keep = (g.blk || []).filter((x) => PBY[x] && (W.teamOf[x] || PBY[x].team) === t); if (keep.length !== (g.blk || []).length) { g.blk = keep; gmSave(g); } }      // men traded or released come off the block, and the count shows who's left
    if (sub === "done") return tradesDone(c, head);
    if (!open) return { html: `${head}<div class="card"><p class="small" style="margin:0">${c.phase === "season" ? "The trade deadline has passed. In the NHL a trade is still allowed after it, but a player who changes teams can't play for his new team until next season, so teams almost never make one; in your game trading opens again in the summer, once the playoffs and the lottery are done." : "The season is over. Trades open again once the playoffs and the lottery are done."}</p></div>` };
    if (sub === "block") return blockPage(c, head);
    if (sub === "find") return findPage(c, head);
    if (sub === "pack") return packPage(c, head, path[2]);
    const on = (g.blk || []).length, S = sum ? summerOf(A, c.run) : null, calls = sum ? callsCard(c, S) : offersCard(A, offersAt(A, pos), W, pos);
    return { html: `${head}<div class="card"><p style="margin:0" class="btnrow"><a class="btn" href="#/gmtrade">Build a trade</a> <a class="more" style="text-decoration:none" href="#/gm/trades/pack">Package finder</a> <a class="more" style="text-decoration:none" href="#/gm/trades/find">Find a player</a> <a class="more" style="text-decoration:none" href="#/gm/trades/block">Your block${on ? ` (${on})` : ""}</a></p><p class="small muted" style="margin:8px 0 0">Put a player on your block and teams call about him. Under Find a player you see who the other teams are shopping, by position, and what it would take. In the Package finder you put several players and picks together and see what would come back.</p></div>${calls || `<div class="card"><p class="small" style="margin:0">${sum && S.draft.clock ? "No calls right now. More come as your early picks get close." : "Nobody is calling right now."}</p></div>`}`, wire: () => { if (sum) wireSummer(c); } };
  }
  const contractText = (p) => (p.aav == null ? "" : `${money(p.aav)}${p.exp ? ` through ${p.ext ? p.ext[2] : p.exp}` : ""}`);
  function blockPage(c, head) {
    const { g, t } = c, html = inTrade(c, () => {
      const mine = (g.blk || []).map((id) => PBY[id]).filter((p) => p && p.team === t), list = PL.players.filter((p) => p.team === t && (p.status === "roster" || (p.status === "prospect" && p.value >= 0.5)) && !mine.includes(p) && !p.hurt && (p.status === "prospect" || (p.aav != null && p.exp))).sort((a, b) => b.value - a.value);
      const bf = gmv.bf || (gmv.bf = { want: "any", from: "all" });
      return `<div class="card"><h2 style="margin-top:0">On your trade block</h2><p class="small">Every team knows these players can be had. Up to three call about each one when you put him on, and again at every stop while he stays.</p>
        ${mine.length ? `<div class="controls"><select class="search" data-bf="want" aria-label="What you want back">${WANT.map(([v, l]) => `<option value="${v}" ${bf.want === v ? "selected" : ""}>${v === "any" ? "Back: anything fair" : `Back: ${l.toLowerCase()}`}</option>`).join("")}</select> <select class="search" data-bf="from" aria-label="From which teams">${[["all", "From every team"], ["win", "From teams trying to win now"], ["bal", "From teams in between"], ["reb", "From rebuilding teams"], ["div", "From your division"]].map(([v, l]) => `<option value="${v}" ${bf.from === v ? "selected" : ""}>${l}</option>`).join("")}</select></div><p class="small muted" style="margin-top:0">These shape what "What could I get?" finds.</p>` : ""}
        ${mine.map((p) => `<div class="fa"><div class="faname"><b>${gmp(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · ${contractText(p) || "prospect"} · value ${fmt1(p.value)}</span></div><div class="fabid">${askBtn("p" + p.id, 1)}<button class="linkbtn" data-unblk="${p.id}">Take off</button></div>${askBox("p" + p.id)}</div>`).join("") || `<p class="small muted">Nobody yet.</p>`}
        <p style="margin-bottom:0"><select class="search wide" id="blksel" aria-label="Put a player on the block"><option value="">Put a player on the block…</option>${list.map((p) => `<option value="${p.id}">${esc(p.name)} (${posOf(p)}, ${fmt1(p.value)}${p.status === "prospect" ? ", prospect" : ""})</option>`).join("")}</select></p></div>`;
    });
    return { html: head + html, wire: () => app.querySelectorAll("[data-bf]").forEach((el) => { el.onchange = () => { gmv.bf = { ...(gmv.bf || {}), [el.dataset.bf]: el.value }; app.querySelectorAll(".askbox").forEach((b) => { b.innerHTML = ""; }); }; }) };
  }
  function findPage(c, head) {
    const f = gmv.find || (gmv.find = { ...FIND }), html = inTrade(c, () => {
      const blk = blockOf(c), all = f.who === "block" ? [...blk.values()].map((x) => x.p) : PL.players.filter((p) => p.team && team(p.team) && p.team !== c.t && (f.who === "kids" ? p.status === "prospect" : p.status === "roster")), rt = (p) => (p.status === "prospect" ? kidRp(p) : rpLive(p));
      const s = { val: (p) => p.value, now: rt, lo: (p) => -(p.aav || 0), young: (p) => -p.age, hi: (p) => p.aav || 0, long: yrsLeft, short: (p) => -yrsLeft(p) }[f.sort], l = all.filter((p) => plays(p, f.pos) && !p.hurt && (!f.max || (p.aav || 0) <= f.max) && (!f.min || (p.aav || 0) >= f.min) && (!f.age || p.age < f.age + 1) && (!f.amin || p.age >= f.amin) && yrsOk(p, f.yrs || 0) && styMatch(p, f.sty)).sort((a, b) => s(b) - s(a)), shown = l.slice(0, f.n), room = teamCap(c.t).space;
      const sel = (k, lab, o) => `<select class="search" data-fs="${k}" aria-label="${lab}">${o.map(([v, x]) => `<option value="${v}" ${String(f[k]) === String(v) ? "selected" : ""}>${x}</option>`).join("")}</select>`, need = Object.fromEntries(["F", "D", "G"].map((gr) => { const r = PL.players.filter((p) => p.team === c.t && p.status === "roster" && p.grp === gr).map(rpLive).sort((a, b) => b - a); return [gr, r[{ F: 11, D: 5, G: 0 }[gr]] || 0]; }));
      return `<div class="controls"><div class="seg wrap" role="group" aria-label="Who">${[["block", "On the block"], ["all", "Everyone"], ["kids", "Prospects"]].map(([v, x]) => `<button data-fw="${v}" aria-pressed="${f.who === v}">${x}</button>`).join("")}</div></div>
        <div class="controls"><div class="seg wrap pos" role="group" aria-label="Position">${POS_KEYS.map(([v, x]) => `<button data-fp2="${v}" aria-pressed="${f.pos === v}">${x}</button>`).join("")}</div></div>
        <div class="controls">${sel("min", "Cap hit from", [[0, "Cap hit from $0"], [1, "From $1M"], [2.5, "From $2.5M"], [4, "From $4M"], [6, "From $6M"], [8, "From $8M"], [10, "From $10M"]])} ${sel("max", "Cap hit up to", [[0, "to any"], [1, "to $1M"], [1.5, "to $1.5M"], [3, "to $3M"], [5, "to $5M"], [7.5, "to $7.5M"], [10, "to $10M"]])}</div>
        <div class="controls">${sel("amin", "Age from", [[0, "Age from any"], [20, "From 20"], [23, "From 23"], [26, "From 26"], [29, "From 29"], [32, "From 32"]])} ${sel("age", "Age up to", [[0, "to any"], [21, "to 21"], [23, "to 23"], [26, "to 26"], [29, "to 29"], [32, "to 32"], [35, "to 35"]])} ${sel("yrs", "Contract left", [[0, "Any contract length"], [1, "Expiring this season"], [2, "1 to 2 seasons left"], [3, "3 to 5 seasons left"], [6, "6 or more seasons left"]])}</div>
        <div class="controls"><select class="search" data-fs="sty" aria-label="Player type">${styOpts(f.sty)}</select> ${sel("sort", "Sort by", [["val", "Highest trade value"], ["now", "Best right now"], ["lo", "Cheapest"], ["hi", "Highest salary"], ["young", "Youngest"], ["long", "Longest contract"], ["short", "Shortest contract"]])}</div>
        <div class="card"><p class="small" style="margin-top:0">${f.who === "block" ? `${l.length} player${l.length === 1 ? "" : "s"} other teams are ready to move, and why. They take a little less for them.` : f.who === "kids" ? `${l.length} prospects. The rating is what he'd give if he played now.` : `${l.length} players. Most aren't for sale, but everyone has a price.`} Your cap room: <b>${money(room)}</b>.</p>
        ${shown.map((p) => { const b = blk.get(p.id), up = rt(p) - need[p.grp]; return `<div class="fa"><div class="faname"><b>${gmp(p)}</b>${tagOf(p)} <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · <a href="#/gm/t/${p.team}">${p.team}</a>${p.status === "prospect" ? "" : ` · ${contractText(p)}`} · value ${fmt1(p.value)} · ${sgn(rt(p))} goals per 82</span><div class="small">${b ? `On the block: ${b.w}.` : ""}${p.status === "roster" && up >= 1 ? ` ${sgn(up)} over your ${{ F: "12th forward", D: "sixth defenceman", G: "first goalie" }[p.grp]}.` : ""}</div></div><div class="fabid">${askBtn("p" + p.id)}<a class="linkbtn" style="text-decoration:none" href="#/gmtrade?a=${c.t}&b=${p.team}&gb=p${p.id}">Build a trade</a></div>${askBox("p" + p.id)}</div>`; }).join("") || `<p class="small muted">Nobody fits. Try another position, or Everyone.</p>`}
        ${l.length > shown.length ? `<p><button class="more" id="fmore">Show ${Math.min(30, l.length - shown.length)} more</button></p>` : ""}</div>`;
    });
    return { html: head + html, wire: () => { const go = (o) => { Object.assign(f, { n: FIND.n }, o); const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; app.querySelectorAll("[data-fw]").forEach((b) => { b.onclick = () => go({ who: b.dataset.fw }); }); app.querySelectorAll("[data-fp2]").forEach((b) => { b.onclick = () => go({ pos: b.dataset.fp2 }); }); app.querySelectorAll("[data-fs]").forEach((b) => { b.onchange = () => go({ [b.dataset.fs]: b.dataset.fs === "sort" || b.dataset.fs === "sty" ? b.value : +b.value }); }); const m = document.getElementById("fmore"); if (m) m.onclick = () => go({ n: f.n + 30 }); } };
  }
  /* ---- Package finder: several players, prospects and picks together ---- */
  const WANT = [["any", "Anything fair"], ["now", "A player who helps now"], ["later", "Only picks and prospects"], ["C", "A center"], ["L", "A left wing"], ["R", "A right wing"], ["D", "A defenceman"], ["G", "A goalie"]];
  // salary you could keep on players you'd trade: at most three such contracts at a time and 15% of the cap, not on a contract someone already keeps part of
  function keepRoom(c) {
    const mine = Object.entries(c.W.retained).filter(([id, r]) => r.by === c.t && PBY[id] && PBY[id].exp > YR()).map(([id, r]) => PBY[id].aav * r.pct / 100);
    (c.A.sm || []).forEach((m) => { if (m.type === "trade") Object.entries(m.ret || {}).forEach(([k, r]) => { if ((m.a === c.t ? m.ga : m.gb).includes(k) && PBY[+k.slice(1)]) mine.push(PBY[+k.slice(1)].aav * r / 100); }); });
    return { n: mine.length, amt: mine.reduce((a, v) => a + v, 0), cap: capIn(YR()) };
  }
  const canKeepOn = (c, p) => !!p && p.status === "roster" && p.aav != null && p.aav >= 1 && !!p.exp && !c.W.retained[p.id];
  function packPage(c, head, add) {
    const k = gmv.pk || (gmv.pk = { dir: "give", team: "", codes: [], want: "any", by: "all", html: "", key: "", ret: {} }); k.ret = k.ret || {};
    if (add && inTrade(c, () => !!assetById(c.t, add))) { if (k.dir !== "give") Object.assign(k, { dir: "give", codes: [], ret: {} }); if (!k.codes.includes(add) && k.codes.length < 5) k.codes = k.codes.concat(add); k.html = ""; history.replaceState(null, "", "#/gm/trades/pack"); }
    const give = k.dir === "give", own = give ? c.t : k.team, teams = D.teams.filter((x) => x.team !== c.t).sort((a, b) => cmp(a.name, b.name)), key = () => JSON.stringify([k.dir, own, k.codes, k.want, k.by, k.ret, c.pos, c.phase, c.A.moves.length, (c.A.sm || []).length, c.mode]);
    const kept = () => (give ? Object.fromEntries(Object.entries(k.ret).filter(([x]) => k.codes.includes(x))) : {}), retQ = () => { const r = kept(); return Object.keys(r).length ? `&ret=${Object.entries(r).map(([x, v]) => `${x}~${v}`).join(".")}` : ""; };
    const html = inTrade(c, () => {
      if (own) k.codes = k.codes.filter((x) => assetById(own, x));
      const l = own ? teamAssets(own) : [], sel = k.codes.map((x) => l.find((a) => a.kind + a.id === x)), R = kept(), rv = (a) => (R[a.kind + a.id] ? retVal(PBY[+a.id], R[a.kind + a.id], "bal") : 0), tot = packageValue(sel.map((a) => a.val("bal") + rv(a))), hitOf = (a) => (a.kind === "p" && PBY[+a.id].status !== "prospect" ? PBY[+a.id].aav || 0 : 0), pay = sel.reduce((t, a) => t + hitOf(a), 0), pay2 = sel.reduce((t, a) => t + hitOf(a) * (1 - (R[a.kind + a.id] || 0) / 100), 0);
      const kr = give ? keepRoom(c) : null, keepable = give ? sel.filter((a) => a.kind === "p" && canKeepOn(c, PBY[+a.id])) : [], nNew = Object.keys(R).length, amt = Object.entries(R).reduce((t, [x, v]) => t + PBY[+x.slice(1)].aav * v / 100, 0);
      const okPct = (a, v) => { const was = R[a.kind + a.id] || 0, n = kr.n + nNew + (was ? 0 : 1), m = kr.amt + amt - PBY[+a.id].aav * was / 100 + PBY[+a.id].aav * v / 100; return n <= 3 && m <= 0.15 * kr.cap + 1e-9; };
      const keepCard = keepable.length ? `<div class="keep"><div class="small"><b>Keep part of a salary?</b> The other team takes on less of his cap hit, so he's worth more to them. You can keep salary on three contracts at a time and up to 15% of the cap${kr.n ? ` (you already keep salary on ${kr.n})` : ""}.</div>${keepable.map((a) => { const p = PBY[+a.id], v = R[a.kind + a.id] || 0; return `<div class="krow"><span class="small">${esc(lastName(p))} <span class="muted">${money(p.aav)}${p.exp ? ` through ${p.exp}` : ""}</span></span><span class="seg" role="group" aria-label="Salary you keep on ${esc(p.name)}">${[0, 25, 50].map((x) => `<button data-pkr="${a.kind + a.id}:${x}" aria-pressed="${v === x}" ${x && x !== v && !okPct(a, x) ? "disabled" : ""}>${x ? `Keep ${x}%` : "None"}</button>`).join("")}</span></div>`; }).join("")}</div>` : "";
      return `<div class="card"><div class="controls" style="margin-top:0"><div class="seg wrap" role="group" aria-label="Direction">${[["give", "What I'd give"], ["get", "What I want"]].map(([v, x]) => `<button data-pkd="${v}" aria-pressed="${k.dir === v}">${x}</button>`).join("")}</div></div>
        <p class="small">${give ? "Put in any mix of your players, prospects and picks, up to five, and see what each team would send back." : "Choose a team and up to five of its players, prospects and picks, and see what it would take from you."}</p>
        ${give ? "" : `<p><select class="search wide" id="pkteam" aria-label="Team"><option value="">Choose a team…</option>${teams.map((x) => `<option value="${x.team}" ${x.team === k.team ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></p>`}
        ${sel.length ? `<div class="chips2">${sel.map((a) => `<button class="chipbtn" data-pkx="${a.kind + a.id}" aria-label="Remove ${esc(a.label)}">${esc(a.label)}${R[a.kind + a.id] ? ` (${R[a.kind + a.id]}% kept)` : ""} <span class="muted">${fmt1(a.val("bal") + rv(a))}</span> ×</button>`).join(" ")}</div><p class="small" style="margin:6px 0">Together worth <b>${fmt1(tot)}</b> in trade value${pay ? `, with ${money(pay)} in cap hits${pay2 < pay - 1e-6 ? ` (${money(pay2)} for them after the salary you keep)` : ""}` : ""}. The best piece counts in full, the others a bit less.</p>${keepCard}` : ""}
        ${own && k.codes.length < 5 ? `<p><select class="search wide" id="pkadd" aria-label="Add a piece"><option value="">${sel.length ? "Add another piece…" : "Add a player, prospect or pick…"}</option>${pieceOpts(l, k.codes)}</select></p>` : ""}
        ${give ? `<div class="controls"><select class="search" data-pks="want" aria-label="What you want back">${WANT.map(([v, x]) => `<option value="${v}" ${v === k.want ? "selected" : ""}>Back: ${x.toLowerCase()}</option>`).join("")}</select> <select class="search" data-pks="by" aria-label="Which teams"><option value="all">Every team's best offer</option>${teams.map((x) => `<option value="${x.team}" ${x.team === k.by ? "selected" : ""}>Only ${esc(x.name)}</option>`).join("")}</select></div>` : ""}
        <p style="margin-bottom:0"><button class="btn" id="pkgo" ${sel.length ? "" : "disabled"}>${give ? "See what comes back" : "See what it would take"}</button></p></div><div id="pkres">${k.key === key() ? k.html : ""}</div>`;
    });
    const find = () => inTrade(c, () => {
      const R = kept(), was = TS; MYDIR = [c.t, c.mode]; TS = { ...(was || {}), ret: R };
      try {
        const cd = (l) => l.map((a) => a.kind + a.id), yes = (T, l) => (give ? !dealCheck(c, T, cd(l), k.codes, R).no.length : !dealCheck(c, own, k.codes, cd(l)).no.length), r = findPackages(k.codes, own, give ? k.by : c.t, yes, give ? k.want : "any");
        if (!r.X) return "";
        const l = (r.list || []).map((x) => { const add = cd(x.assets), T = give ? x.T : own, gv = give ? (r.dump ? k.codes.concat(add) : k.codes) : r.dump ? [] : add, gt = give ? (r.dump ? [] : add) : r.dump ? k.codes.concat(add) : k.codes; return { x, T, gv, gt, k: dealCheck(c, T, gt, gv, R) }; }).filter((z) => !z.k.no.length), over = (z) => z.k.room < -1e-6 && z.k.room < z.k.was;
        l.sort((a, b) => (over(a) ? 1 : 0) - (over(b) ? 1 : 0));
        if (!l.length) {
          const pk = k.codes.filter((x) => x[0] === "k"), why = pk.length > 3 ? "Teams rarely take more than three picks in one trade, so take one out." : r.dump ? `Together these are worth less than nothing in trade value, and no team with the room would take them even with a sweetener.${give && !Object.keys(R).length && sel0().some((a) => a.kind === "p" && canKeepOn(c, PBY[+a.id])) ? " Keeping part of a salary might change that." : ""}` : give ? `${k.want !== "any" ? "Try “anything fair”, or a" : "A"}dd a piece or take one out: a package of three pieces or fewer has to come out even for both teams.` : "Nothing you have adds up to it fairly in three pieces or fewer. Take something out, or build the trade yourself.";
          return `<div class="card"><p class="small" style="margin:0"><b>No team would do a fair deal for that${give && k.by !== "all" ? " there" : ""}.</b> ${why}</p></div>`;
        }
        const V = (cs, m) => packageValue(cs.map((x) => assetVal(x)[m] + (R[x] ? retVal(PBY[+x.slice(1)], R[x], m) : 0))), li = (a) => `<li><b>${a.kind === "p" && PBY[+a.id] ? gmp(PBY[+a.id]) : esc(a.label)}</b> <span class="muted small">${esc(a.sub)} · ${fmt1(a.val("bal"))}</span></li>`;
        return `<p class="small">${r.dump ? (give ? "Together these cost more than they give. These teams would take them if you add:" : `${esc(tname(own))} would add this for you to take them:`) : give ? `${l.length} team${l.length === 1 ? "" : "s"} would say yes. What each sends:` : `${esc(tname(own))} would say yes to any one of these:`}</p>${l.map((z) => `<div class="card pkr">${give ? `<div class="small muted">${esc(tname(z.T))} (${MODES[autoMode(z.T)].label})</div>` : ""}<ul class="alist" style="margin:4px 0 6px">${z.x.assets.map(li).join("")}</ul><div class="small">Your grade ${badge(letterOf(gradeR(V(z.gt, c.mode), V(z.gv, c.mode))))} · cap room after ${over(z) ? `<b class="loss">${money(z.k.room)}</b>` : money(z.k.room)} · <a href="#/gmtrade?a=${c.t}&b=${z.T}&ma=${c.mode}&ga=${z.gv.join(".")}&gb=${z.gt.join(".")}${retQ()}">Open this trade</a></div></div>`).join("")}`;
      } finally { MYDIR = null; TS = was; }
    });
    const sel0 = () => k.codes.map((x) => assetById(own, x)).filter(Boolean);
    return { html: head + html, wire: () => {
      const go = (o) => { Object.assign(k, o); const y = window.scrollY; renderGM(); window.scrollTo(0, y); }, el = (id) => document.getElementById(id);
      app.querySelectorAll("[data-pkd]").forEach((b) => { b.onclick = () => { if (b.dataset.pkd !== k.dir) go({ dir: b.dataset.pkd, codes: [], ret: {} }); }; });
      if (el("pkteam")) el("pkteam").onchange = () => go({ team: el("pkteam").value, codes: [] });
      if (el("pkadd")) el("pkadd").onchange = () => { if (el("pkadd").value) go({ codes: k.codes.concat(el("pkadd").value) }); };
      app.querySelectorAll("[data-pkx]").forEach((b) => { b.onclick = () => { const r = { ...k.ret }; delete r[b.dataset.pkx]; go({ codes: k.codes.filter((x) => x !== b.dataset.pkx), ret: r }); }; });
      app.querySelectorAll("[data-pkr]").forEach((b) => { b.onclick = () => { const [x, v] = b.dataset.pkr.split(":"), r = { ...k.ret }; if (+v) r[x] = +v; else delete r[x]; go({ ret: r }); }; });
      app.querySelectorAll("[data-pks]").forEach((b) => { b.onchange = () => go({ [b.dataset.pks]: b.value }); });
      if (el("pkgo")) el("pkgo").onclick = () => { el("pkres").innerHTML = `<p class="small muted">Calling around the league…</p>`; setTimeout(() => { k.html = within(gmData(c.A), find); k.key = key(); if (el("pkres")) el("pkres").innerHTML = k.html; }, 30); };
    } };
  }
  function tradesDone(c, head) {
    const { A, t, pos } = c, all = allMoves(c), mine = all.map((m, k) => ({ m, k })).filter((x) => x.m.type === "trade" && (x.m.a === t || x.m.b === t)), theirs = all.map((m, k) => ({ m, k })).filter((x) => x.m.type === "trade" && x.m.a !== t && x.m.b !== t);
    const ba = (k) => `<details class="tableview" data-ba="${k}"><summary>Lines before and after</summary><div class="ba"></div></details>`, big = theirs.slice().sort((x, y) => (y.m.size || 0) - (x.m.size || 0)).slice(0, 8), showAll = gmv.tr === "all", lst = (showAll ? theirs : big).slice().sort((x, y) => (y.m.day || 0) - (x.m.day || 0)), sm = (A.sm || []).filter((m) => m.type === "trade" && m.gr);
    return { html: `${head}${sm.length ? `<div class="card"><h2 style="margin-top:0">Your trades this summer</h2>${sm.map((m) => `<div class="offer small">${badge(letterOf(m.gr.r))} <b>${esc(tname(m.gr.with))}</b><br><b>Got</b> ${m.gr.get.map((z) => esc(z.n)).join(", ") || "nothing"} <b>for</b> ${m.gr.give.map((z) => esc(z.n)).join(", ") || "nothing"}</div>`).join("")}</div>` : ""}
      ${mine.length ? `<div class="card"><h2 style="margin-top:0">Your trades this season</h2>${mine.map(({ m, k }) => { const i = A.moves.indexOf(m), gr = m.gr || (m.gr = tradeGrade(m, t, c.mode)), o = m.a === t ? m.b : m.a, got = m.a === t ? m.gb : m.ga, gave = m.a === t ? m.ga : m.gb; return `<div class="offer">${m.waiv ? "" : badge(letterOf(gr.r))} <b>${esc(tname(o))}</b> <span class="small muted">${m.waiv ? "claimed on waivers, " : ""}${m.at ? dayText(gmDate(stopDays()[m.at - 1])) : MID() ? "before the season resumed" : "opening day"}</span><div class="small"><b>Got</b> ${got.map((x) => codeText(x, o, m.ret)).join(", ") || "nothing"} <b>for</b> ${gave.map((x) => codeText(x, t, m.ret)).join(", ") || "nothing"}${!c.over && i >= 0 && (m.at || 0) === pos && !m.waiv ? ` <button class="linkbtn" data-undo="${i}">undo</button>` : ""}</div>${ba(k)}</div>`; }).join("")}</div>` : ""}
      ${theirs.length ? `<div class="card"><h2 style="margin-top:0">Around the league</h2><p class="small">${theirs.length} trades so far${showAll ? "" : theirs.length > 8 ? ", the biggest" : ""}.</p>${lst.map(({ m, k }) => `<div class="offer small">${aiText(m)}${ba(k)}</div>`).join("")}${theirs.length > 8 ? `<p><button class="more" data-gv="tr:${showAll ? "big" : "all"}">${showAll ? "Just the biggest" : `Show all ${theirs.length}`}</button></p>` : ""}</div>` : ""}
      ${sm.length || mine.length || theirs.length ? "" : `<p class="small">No trades yet.</p>`}` };
  }
  /* ---- Call-ups, men sent down, and extensions during the season ---- */
  const elcNow = (p) => ({ aav: Math.round((minIn(YR()) + (p.draft && p.draft[1] === 1 ? 0.175 : p.draft && p.draft[1] <= 3 ? 0.1 : 0.05)) * 1000) / 1000, y: p.age < 22 ? 3 : p.age < 24 ? 2 : 1 });
  const buried = (c, p) => { const sg = c.W.signed[p.id], r = c.W.retained[p.id], hit = sg ? sg.aav : (p.aav || 0) * (r ? 1 - r.pct / 100 : 1); return { hit, off: Math.min(hit, minIn(YR()) + 0.375) }; };
  // everyone in your system who could join the team now, best first, with what it takes
  function kidsOf(c) {
    const { W, t } = c, fresh = c.pos === 0 && !MID(), r = (p) => (p.rp != null && p.status !== "prospect" ? rpOf(p) : kidRp(p));
    return PL.players.filter((p) => (W.teamOf[p.id] || p.team) === t && (!onTeam(W, p) || (D.rv >= 5 && isFarm(W, p))) && (p.status === "prospect" || p.status === "other" || (W.down || {})[p.id])).map((p) => { const o = kidOne(p), h = hurtNow(c, p); if (h) { o.no = `hurt (${esc(injName(c.A, p, h))}), ${backText(h)}`; o.hurt = 1; } return o; }).sort((a, b) => (a.no ? (a.hurt ? 1 : 2) : 0) - (b.no ? (b.hurt ? 1 : 2) : 0) || b.r - a.r);
    function kidOne(p) {
      if (p.farm && p.aav != null && !(W.down || {})[p.id]) { const b = buried(c, p); return { p, r: r(p), cost: b.off, m: { type: "up", p: p.id, aav: b.off }, how: `${money(p.aav)}, in the minors` }; }
      const dn = (W.down || {})[p.id]; if (dn) return { p, r: r(p), cost: -dn.aav, m: { type: "up", p: p.id, aav: -dn.aav, ...(dn.jr ? { jrr: 1 } : {}) }, how: dn.jr ? "back in junior" : "in the minors", ...(dn.jr && todayOf(c) < jrEnd(c.A, p) ? { no: `back in junior until his junior team's season ends (${jrWord(c.A, p)})` } : {}) };
      if (p.status === "other" && (p.aav || 0) > 2.5) return { p, r: r(p), cost: p.aav, no: "hurt or away" };
      const under = p.aav != null && p.exp && p.exp > YR(), e = elcNow(p), lg = p.status === "prospect" ? (p.ml && !D.start && YR() === 2026 ? lgKey(p.ml[0]) : msLeague(p, p.age, isX19(c.A, p, YR()) ? 2 : under || !!(c.A.sgn || {})[p.id])) : "AHL", away = lg !== "AHL" && lg !== "ECHL";
      // a man in junior, college or Europe plays there until his season ends; only pros in your minors can be called up during the season
      const jo = p.status === "prospect" && lg === "CHL" && jrBound(p) && todayOf(c) >= jrEnd(c.A, p);      // his junior team's season is over: he can join you
      const elc = p.age >= 18 && p.age < 24 && !(p.cgp > 0), col = p.status === "prospect" && lg === "NCAA" && !under && elc && !(c.A.sgn || {})[p.id], cE = col ? colEnd(c.A, p) : 0, pk = c.phase === "playoffs" && poEdit(c), pd = pk ? ((x) => poDay(x.r, x.g))(poNext(c)) : 0, co = col && ((c.phase === "season" && todayOf(c) >= cE && cE < spanOf().last) || (pk && cE <= pd));      // his college season is over: he can sign and join you (colEnd), in the playoffs too (rule 22)
      const eu = p.status === "prospect" && (under ? p.age >= 18 : elc) && !(c.A.sgn || {})[p.id] ? euKind(p, lg) : null, ru = eu && euRus(p, lg), eE = eu && !ru ? euEnd(c.A, p, eu) : 0, eo = eu && !ru && ((c.phase === "season" && todayOf(c) >= eE && eE < spanOf().last) || (pk && eE <= pd));      // his European club is out (euEnd)
      const late = (d) => (c.phase === "playoffs" ? (pk ? "; then he can sign and play for you in these playoffs, or sign in the summer" : "; you're out of the playoffs, so you can sign him in the summer") : d >= spanOf().last ? `; that's after your last regular-season game (${dayWord(spanOf().last)}): if you're still in the playoffs then, he can sign and play in them, or sign in the summer` : "; then he can sign and join you for the rest of the season and the playoffs, or sign in the summer");
      const sl = D.rv >= 22 && slideOk(p), soon = pk && ((col && !co && cE > pd) || (eu && !ru && !eo && eE > pd)) ? 1 : 0;
      const no = jo || co || eo ? "" : col && !fresh ? `plays in the NCAA until his college team's season ends (${colWord(c.A, p)})${late(cE)}` : eu && !fresh ? (ru ? `plays in Russia, where his contract runs to April 30; you can sign him in the summer` : `plays in ${euWhere(p, lg)} until his club's season ends (${dayWord(eE)})${late(eE)}`) : p.age < 20 && !(under && p.status === "other") && !(p.status === "prospect" && !away) && !fresh ? (p.status === "prospect" && lg === "CHL" && jrBound(p) ? `in junior until his junior team's season ends (${jrWord(c.A, p)})` : "in junior, college or Europe until the fall") : p.age < 18 ? "too young" : away && !fresh && p.status === "prospect" ? `plays in the ${p.ml && YR() === 2026 && !D.start ? esc(p.ml[0]) : LG_NAME[lg] || lg} until his season ends${under ? "" : "; you can sign him in the summer"}` : "";
      const jr = jo ? { jrr: 1 } : {};
      return under ? { p, r: r(p), cost: p.aav, m: { type: "up", p: p.id, aav: p.aav, ...jr }, how: `${money(p.aav)}, already signed`, no } : { p, r: r(p), cost: e.aav, m: { type: "sign", el: 1, p: p.id, aav: e.aav, y: e.y, ...jr, ...(co || eo ? { col: 1 } : {}), ...(eo ? { eu: 1 } : {}), ...((co || eo) && pk ? { po: 1 } : {}) }, how: `${money(e.aav)} × ${e.y}, entry-level${co || eo ? `: his ${co ? "college" : "club"} season is over; ${sl ? "if he plays fewer than 10 NHL games this season, playoffs included, the deal slides and starts next season (he's under 20 this year); otherwise this season is its first year" : "this season is the first year of the deal"}, and he can play in ${pk ? "these" : "the"} playoffs` : ""}`, no, soon };
    }
  }
  /* The CBA's emergency recall, for one call-up: with fewer than 12 healthy forwards, 6 defencemen or 2 goalies on
     the team, a man of that position can come up even if he takes you over the cap (until the hurt players are back). */
  function emergFor(c, p) {
    if (c.phase !== "season" || !injOn(c.A) || !p) return false;
    const need = { F: 12, D: 6, G: 2 }[p.grp], N = linesNow(c.A, c.W, c.pos);
    return N.ros.filter((x) => !isFarm(c.W, x) && x.grp === p.grp).length < need;
  }
  function poKidsCard(c, home) {                    // rule 22: drafted men whose college or club season is over can sign for the playoffs (home: the top three)
    if (c.phase !== "playoffs" || !poEdit(c)) return "";
    const l = kidsOf(c), now = l.filter((x) => !x.no && x.m && x.m.po), soon = l.filter((x) => x.soon && x.no).slice(0, home ? 2 : 4); if (!now.length && !soon.length) return "";
    const rule = (x) => (D.rv >= 22 && slideOk(x.p) ? "slides unless he plays 10 games" : "this season is year one"), n = home ? 3 : gmv.pok ? 60 : 6;
    const row = (x) => `<div class="fa"><div class="faname"><b>${gmp(x.p)}</b> <span class="muted small">${posOf(x.p)}, ${Math.floor(x.p.age)} · ${sgn(x.r)} now · ${x.no ? x.no : `${money(x.m.aav)} × ${x.m.y}, ${rule(x)}`}${!x.no && x.cost > c.room + 1e-9 ? ` · <span class="loss">needs ${money(x.cost - c.room)} more cap room, which you can't clear after the trade deadline: he can sign in the summer</span>` : ""}</span></div><div class="fabid">${x.no || x.cost > c.room + 1e-9 ? "" : `<button class="linkbtn" data-up="${x.p.id}">Sign him</button>`}</div></div>`;
    return `<div class="card" id="pokids"><h2 style="margin-top:0">Sign for the playoffs</h2><p class="small">${now.length ? `${now.length} drafted player${now.length === 1 ? "" : "s"} of yours ${now.length === 1 ? "is" : "are"} done with college or Europe and can sign an entry-level deal to play in these playoffs` : "Drafted players of yours can sign to play in these playoffs once their college or European season is over"}. Best now first, in goals per 82 games. The first season of the deal is this one${D.rv >= 22 ? ", unless he's under 20 this year and plays fewer than 10 NHL games, playoffs included: then it slides to next season" : ""}. Cap room now: <b>${money(c.room)}</b>; the playoff cap counts the men you dress.</p>${now.slice(0, n).concat(soon).map(row).join("")}${home ? (now.length > n ? `<p style="margin-bottom:0" class="small"><a href="#/gm/team/roster">All ${now.length} under My team → Players</a></p>` : "") : now.length > 6 ? `<p style="margin-bottom:0"><button class="more" data-gv="pok:${gmv.pok ? "" : "1"}">${gmv.pok ? "Show fewer" : `Show all ${now.length}`}</button></p>` : ""}</div>`;
  }
  function kidsCard(c) {
    const all = kidsOf(c), top = all.slice(0, gmv.kids ? 40 : 8), l = top.concat(all.filter((x) => !x.no && x.m && x.m.col && !top.includes(x))); if (!l.length) return "";      // anyone whose college or European season is over shows, even far down
    return `<div class="card" id="kids"><h2 style="margin-top:0">Call someone up</h2><p class="small">Your minors and prospects, best right now first. A call-up counts against your cap; then put him in your lines. Cap room now: <b>${money(c.room)}</b>. A hurt player's cap hit still counts while he's out; only long-term injured reserve (out 10+ games and 24+ days) gives room. With fewer than 12 healthy forwards, 6 defencemen or 2 goalies, the CBA's emergency recall lets you call up a man of that position over the cap.</p>${l.map((x) => { const em = !x.no && x.cost > c.room + 1e-9 && emergFor(c, x.p), tight = !x.no && x.cost > c.room + 1e-9 && x.cost > 0 && !em; return `<div class="fa"><div class="faname"><b>${gmp(x.p)}</b> <span class="muted small">${posOf(x.p)}, ${Math.floor(x.p.age)} · ${sgn(x.r)} goals per 82 now · ${x.no ? `<span class="${x.hurt ? "loss" : ""}">${x.no}</span>` : x.how}${em ? ` · <b class="win">emergency recall: allowed over the cap</b>` : tight ? ` · <span class="loss">needs ${money(x.cost - c.room)} more room</span>` : ""}</span></div><div class="fabid">${x.no ? "" : `<button class="linkbtn" data-up="${x.p.id}">${x.m && x.m.col ? "Sign him" : "Call up"}</button>`}</div></div>`; }).join("")}<p style="margin-bottom:0"><button class="more" data-gv="kids:${gmv.kids ? "" : "1"}">${gmv.kids ? "Show fewer" : "Show more"}</button></p></div>`;
  }
  // waivers: players past their first seasons can be claimed by any team with the room, the worst first
  const claimOdds = (c, p) => { const h = buried(c, p).hit; return (p.age < 25 && p.cgp < 160) || h > 4.5 ? 0 : Math.max(0.03, Math.min(0.9, 0.08 + 0.1 * Math.max(0, p.value))); };
  function sendDown(c, p, how) {                 // how "ahl": a junior-age player goes to the AHL as this season's 19-year-old exception
    if (D.rv >= 16) { const k = clauseOf(p, c.A); if (k && k.on && k.k === "NMC" && u21(`clm|${(c.A.root || c.A).fz || 1}|${YR()}|${p.id}`) >= 0.15) return { m: null, msg: `${p.name} has a no-movement clause and won't agree to go to the minors or on waivers.` }; }
    const b = buried(c, p), q = claimOdds(c, p), u = u21(`waiv|${c.A.seed}|${c.pos}|${p.id}`), off = -Math.round(b.off * 1000) / 1000;
    if (c.phase === "season" && jrNow(c, p)) {
      const used = x19Of(c, YR());
      if (how === "ahl" && x19Ok(p) && !used) return { m: { type: "down", p: p.id, aav: off, x19: 1 }, msg: `${p.name} goes to your AHL team as your 19-year-old exception for ${seasonLabel(YR())}: ${money(b.off)} comes off your cap, and you can call him back up any time.` };
      return { m: { type: "down", p: p.id, aav: off, jr: 1 }, msg: `${p.name} goes back to junior: a player drafted out of Canadian junior can't play in the AHL until he's 20 by December 31${x19Ok(p) && used ? `, and your one 19-year-old exception this season is ${PBY[used].name}` : ""}. You can call him up again once his junior team's season ends (${jrWord(c.A, p)}). ${money(b.off)} comes off your cap.` };
    }
    if (u < q) { const T = c.z && c.z.T, pt = (a) => (T && T[a] ? 2 * T[a].w + T[a].otl : 0), to = D.teams.map((x) => x.team).filter((a) => a !== c.t && teamCap(a).space - (c.W.capDelta[a] || 0) >= b.hit).sort((x, y) => pt(x) - pt(y))[0]; if (to) return { m: { type: "trade", a: c.t, b: to, ga: ["p" + p.id], gb: [], ret: {}, waiv: 1 }, msg: `${tname(to)} claimed ${p.name} off waivers.` }; }
    return { m: { type: "down", p: p.id, aav: -Math.round(b.off * 1000) / 1000 }, msg: `${p.name} is in the minors: ${money(b.off)} comes off your cap.${q ? " Nobody claimed him." : ""}` };
  }
  // talks on screen: his stand, his ask, and (once opened) a box to make an offer in
  function talkHtml(c, p, x, S) {
    if (!x) return "";
    if (x.done) return `<div class="small"><b class="win">${S ? "Re-signed" : "Extended"}: ${money(x.aav)} × ${x.y}</b> ${badge(dealLetter(x.r != null ? x.r : dealOf(p, x.aav, x.y, 1, S ? endAdj(c.A, p) : 0).r))}${x.cl ? ` · ${clWords(x.cl)}` : ""}</div>`;
    if (x.no) return `<div class="small">${x.no}</div>`;
    const open = gmv.tk === p.id, tk = x.tk, y = open && tk.last ? tk.last[1] : x.want, z0 = x.cl && !x.cl.none ? (tk.last && tk.last[2] ? clFromCode(tk.last[2], tk.last[3], tk.last[4]) : x.cl.w) : undefined, a = x.ask(y, z0), v = tk.last && tk.last[1] === y ? tk.last[0] : Math.max(x.minN, Math.round(a * 0.95 * 20) / 20);
    const wz = x.cl && !x.cl.none ? x.cl.fix(x.cl.w, x.want) : null, cbox = !x.cl ? "" : x.cl.none ? CL_NO : clBox("tk", p.id, x.cl, y, z0) + clNote(x.cl);
    return `<div class="small">${x.say}</div>${tk.off ? `<div class="small"><b class="loss">Talks are off${S ? (isUfa(p) ? ": he'll go to market" : " for now. You still have his rights") : " until the next stop"}.</b> ${tk.say || ""}</div>` : `<div class="small">Asks <b>${money(x.ask(x.want))} × ${x.want}</b>${wz ? `, with ${wz[0] ? `${clShort(wz)}, ${clSpan(YR() + wz[2], YR() + wz[3])}` : "no clause"}` : ""} ${badge(x.L(x.ask(x.want), x.want))}</div>${tk.say ? `<div class="small"><b>${tk.say}</b></div>` : ""}${open ? `<div class="tkbox" data-tkb="${p.id}"><div class="fabid"><input class="retsel" type="number" inputmode="decimal" step="0.05" min="${x.minN}" value="${v.toFixed(2)}" data-tka="${p.id}" aria-label="Your offer in $M a season for ${esc(p.name)}"><select class="retsel" data-tky="${p.id}" aria-label="Years">${[...Array(x.maxY).keys()].map((k) => `<option value="${k + 1}" ${k + 1 === y ? "selected" : ""}>${k + 1} yr${k ? "s" : ""}</option>`).join("")}</select><button class="btn sm" data-tko="${p.id}">Offer</button></div>${cbox}<div class="small" data-tks="${p.id}"></div></div>` : ""}`}`;
  }
  const clYrOpts = (cl, y, sel) => { let h = ""; for (let i = cl.first; i <= y; i++) h += `<option value="${i}" ${i === sel ? "selected" : ""}>${seasonLabel(YR() + i)}</option>`; return h || `<option value="${cl.first}">${seasonLabel(YR() + cl.first)}</option>`; };
  // the clause menus (kind, first season, last season) for one player; pre: the data- prefix (tk talks, fa free agency, sh offer sheets)
  const clBox = (pre, id, cl, y, z0) => `<div class="fabid wrap" style="margin-top:6px"><select class="retsel" data-${pre}c="${id}" aria-label="Trade protection">${CL_OPTS.map(([k, l]) => `<option value="${k}" ${clCode(z0) === k ? "selected" : ""}>${l}</option>`).join("")}</select><select class="retsel" data-${pre}f="${id}" aria-label="First season of the clause" ${clCode(z0) === "none" || cl.first > y ? "disabled" : ""}>${clYrOpts(cl, y, z0 && z0[0] ? Math.max(cl.first, Math.min(z0[2], y)) : cl.first)}</select><select class="retsel" data-${pre}l="${id}" aria-label="Last season of the clause" ${clCode(z0) === "none" || cl.first > y ? "disabled" : ""}>${clYrOpts(cl, y, z0 && z0[0] ? Math.max(cl.first, Math.min(z0[3], y)) : y)}</select></div>`;
  const clNote = (cl) => `<div class="small muted">A clause saves money but he can turn down trades (an NMC also blocks waivers and the minors). Only seasons from ${seasonLabel(YR() + cl.first)}, when he could be an unrestricted free agent, can have one.</div>`;
  // read the menus (rebuilding the season lists for y years first); undefined when there are none
  function clRead2(pre, id, cl, y) {
    const kc = app.querySelector(`[data-${pre}c="${id}"]`), kf = app.querySelector(`[data-${pre}f="${id}"]`), kl = app.querySelector(`[data-${pre}l="${id}"]`); if (!kc || !kf || !kl || !cl || cl.none) return undefined;
    const end = +kl.value >= +kl.options[kl.options.length - 1].value, f = Math.max(cl.first, Math.min(+kf.value, y)), l = Math.max(cl.first, end ? y : Math.min(+kl.value, y));
    kf.innerHTML = clYrOpts(cl, y, f); kl.innerHTML = clYrOpts(cl, y, Math.max(f, l)); kf.disabled = kl.disabled = kc.value === "none" || cl.first > y;
    return cl.fix(clFromCode(kc.value, Math.min(f, l), Math.max(f, l)), y);
  }
  const talkBtns = (p, x) => (!x || x.done || x.no || x.tk.off ? "" : `<button class="linkbtn" data-tkt="${p.id}">Accept: ${money(x.ask(x.want))} × ${x.want}${x.cl && !x.cl.none && x.cl.w[0] ? `, ${x.cl.w[0]}` : ""}</button><button class="linkbtn" data-tkn="${p.id}">${gmv.tk === p.id ? "Close" : "Negotiate"}</button>`);
  function wireTalks(c, S) {                       // S: a function giving the summer, or nothing during the season
    const { g, A } = c, ctx = ctxOf(A), on = (sel, f) => app.querySelectorAll(sel).forEach((el) => f(el)), get = (id) => { const p = PBY[id]; return [p, talkOf(c, p, S ? S() : null)]; }, y0 = () => window.scrollY, back = (y) => window.scrollTo(0, y);
    // the deal's clause as stored: start years, or [null] for none; nothing in games begun before clauses (rule 16)
    const sign = (p, aav, y, x, z) => { const dd = dealOf(p, aav, y, 1, seasonAdj(A, p, S ? stopDays().length + 1 : c.pos)), r = Math.round(dd.r * 1000) / 1000, v = Math.round(dd.v * 10) / 10, cl = x && x.cl ? (x.cl.none ? CL_NONE : x.cl.years(z === undefined ? x.cl.w : z, y)) : undefined, o = cl ? { cl } : {}; if (S) { A.deal = { ...(A.deal || {}), [p.id]: { aav, y, r, v, d: A.mkt ? A.mkt.day : -1, ...o } }; A.resign[p.id] = "keep"; } else A.moves.push({ type: "ext", p: p.id, aav, y, r, v, t: c.t, at: c.pos, ...o }); if (A.talk) delete A.talk[p.id]; };
    const zOf = (id, x, y) => clRead2("tk", id, x.cl, y);
    const say = (id) => ctx(() => { const [p, x] = get(id), el = app.querySelector(`[data-tks="${id}"]`); if (!el || !x || !x.ask) return; const v = +app.querySelector(`[data-tka="${id}"]`).value, y = +app.querySelector(`[data-tky="${id}"]`).value;
      const z = zOf(id, x, y), clT = z ? (z[0] ? ` with ${clShort(z)} (${clSpan(YR() + z[2], YR() + z[3])}); with no clause he'd ask ${money(x.ask(y, CL_NONE))}. To him it's worth about ${money(x.cl.worth(z) * x.ask(y, CL_NONE))} a season while it lasts` : x.cl.first > y ? " (no season of this deal can have a clause)" : " with no clause") : "";
      el.innerHTML = `${v >= x.minN - 1e-9 ? `Your offer grades ${badge(x.L(v, y))}. ` : ""}For ${y} year${y === 1 ? "" : "s"} he asks ${money(x.ask(y, z))}${clT}. Fair pay is about ${money(x.fair(y))}.`; });
    on("[data-tkn]", (b) => { b.onclick = () => { const id = +b.dataset.tkn, y = y0(); gmv.tk = gmv.tk === id ? null : id; renderGM(); back(y); }; });
    on("[data-tks]", (b) => say(+b.dataset.tks)); on("[data-tka]", (b) => { b.oninput = () => say(+b.dataset.tka); }); on("[data-tky]", (b) => { b.onchange = () => say(+b.dataset.tky); }); ["tkc", "tkf", "tkl"].forEach((k) => on(`[data-${k}]`, (b) => { b.onchange = () => say(+b.dataset[k]); }));
    on("[data-tkt]", (b) => { b.onclick = () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Tap again to sign"; return; } const y = y0(); let msg = ""; ctx(() => { const [p, x] = get(+b.dataset.tkt); if (!x || !x.ask) return; const a = x.ask(x.want); sign(p, a, x.want, x); msg = `${p.name} signed: ${money(a)} × ${x.want}, starting next season${x.cl && !x.cl.none && x.cl.w[0] ? `, with ${clWords(x.cl.years(x.cl.w, x.want))}` : ""}.`; }); gmSave(g); renderGM(); back(y); if (msg) alertBox(msg); }; });
    on("[data-tko]", (b) => { b.onclick = () => { const id = +b.dataset.tko, v = Math.round(+app.querySelector(`[data-tka="${id}"]`).value * 1000) / 1000, n = +app.querySelector(`[data-tky="${id}"]`).value, y = y0(); let msg = "";
      ctx(() => { const [p, x] = get(id); if (!x || !x.ask || x.tk.off) return; if (!(v >= x.minN - 1e-9) || v > 0.2 * x.cap + 1e-9) { msg = `An offer has to be between ${money(x.minN)} and ${money(0.2 * x.cap)}.`; return; } const z = zOf(id, x, n); if (talkOffer(c, p, x, v, n, z)) { sign(p, v, n, x, z); msg = `${p.name} said yes: ${money(v)} × ${n}, starting next season${z && z[0] ? `, with ${clWords(x.cl.years(z, n))}` : ""}.`; } });
      gmSave(g); renderGM(); back(y); if (msg) alertBox(msg); }; });
    on("[data-untk]", (b) => { b.onclick = () => { const y = y0(), id = b.dataset.untk; if (A.deal) delete A.deal[id]; delete A.resign[id]; gmSave(g); renderGM(); back(y); }; });
  }
  const extTalk = (c, p) => talkOf(c, p, null);
  const extLine = (c, p) => { const x = extTalk(c, p); return x ? `<div class="card" id="talks"><h2 style="margin-top:0">Contract talks</h2><div class="fa" style="border:0;padding:0"><div class="faname"><div class="small">His deal ends this summer, when he's ${p.fa === "RFA" ? "a restricted" : "an unrestricted"} free agent.</div>${talkHtml(c, p, x, null)}</div><div class="fabid wrap">${talkBtns(p, x)}</div></div></div>` : ""; };
  function extCard(c) {
    const l = PL.players.filter((p) => (c.W.teamOf[p.id] || p.team) === c.t && extTalk(c, p)).sort((a, b) => b.value - a.value); if (!l.length) return "";
    return `<div class="card" id="exts"><h2 style="margin-top:0">Contracts that end this summer</h2><p class="small">You can extend a player now. Accept what he asks, or negotiate: his real price is a little under it. You get three tries at each stop. Grades compare his price with fair pay.</p>${l.map((p) => { const x = extTalk(c, p); return `<div class="fa mk"><div class="faname"><b>${gmp(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · ${money(p.aav)} now · ${p.fa || "UFA"} · value ${fmt1(worth3(p))} a season</span>${talkHtml(c, p, x, null)}</div><div class="fabid wrap">${talkBtns(p, x)}</div></div>`; }).join("")}</div>`;
  }

  // unsigned players during the season: each has a price in mind; you see the range it's in
  const faPrice = (A, p) => { const u = u21(`fa|${A.seed || 1}|${YR()}|${p.id}`), f = Math.max(minIn(YR()), 0.8 * (p.fair || minIn(YR()))); return { mid: f, need: Math.max(minIn(YR()), Math.round(f * (0.8 + 0.4 * u) * 20) / 20) }; };
  // the longest deal an unsigned player would take now: his usual term at that price (fit on real deals, `termFor`), plus a year, six at most with a new team
  const faYears = (p) => Math.max(1, Math.min(6, termFor(Math.max(minIn(YR()), 0.8 * (p.fair || minIn(YR()))), p.age, { minN: minIn(YR()) }) + 1));
  const faOdds = (A, p, v) => { const f = faPrice(A, p).mid; return v + 1e-9 < minIn(YR()) ? 0 : f * 1.2 <= minIn(YR()) + 0.03 ? 1 : Math.min(1, Math.max(0, (v / f - 0.8) / 0.4)); };
  const oddsWord = (x) => (x >= 0.95 ? "almost sure" : x >= 0.7 ? "high chance" : x >= 0.4 ? "medium chance" : x >= 0.1 ? "low chance" : "very unlikely");
  const FA_SORT = [["best", "Best first"], ["hi", "Highest salary"], ["lo", "Lowest salary"], ["young", "Youngest"], ["pts", "Most points"], ["bar", "Best value for money"]];
  // position buttons and the sort menu, shared by every free-agent list
  const faBar = () => `<div class="controls"><div class="seg wrap pos" role="group" aria-label="Position">${POS_KEYS.map(([v, l]) => `<button data-mgrp="${v}" aria-pressed="${mktView.grp === v}">${l}</button>`).join("")}</div> <select class="search" id="fasort" aria-label="Sort by">${FA_SORT.map(([v, l]) => `<option value="${v}" ${(mktView.sort || "best") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>`;
  function faSorted(l, z, pay, good) {            // pay: expected cap hit, good: how good he is
    const k = mktView.sort || "best", S = z && z.S, pt = (p) => { const q = S && S[p.id]; return q ? (p.grp === "G" ? q.w : q.g + q.a) : -1; }, f = { best: (p) => good(p), hi: (p) => pay(p), lo: (p) => -pay(p), young: (p) => -p.age, pts: pt, bar: (p) => good(p) / Math.max(0.8, pay(p)) }[k];
    return l.filter((p) => plays(p, mktView.grp)).map((p) => [f(p), p]).sort((a, b) => b[0] - a[0] || good(b[1]) - good(a[1])).map((x) => x[1]);
  }
  const wireFaBar = () => { app.querySelectorAll("[data-mgrp]").forEach((b) => { b.onclick = () => { mktView.grp = b.dataset.mgrp; mktView.all = false; const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; }); const el = document.getElementById("fasort"); if (el) el.onchange = () => { mktView.sort = el.value; mktView.all = false; const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; };
  // what an expiring player should get this summer: restricted ones the fair price, unrestricted ones what the market pays players like him
  const nextPay = (p) => { const y = YR() + 1, f = Math.min(0.2 * capIn(y), Math.max(minIn(y), p.next_aav || p.fair || minIn(y))); return p.fa === "UFA" ? Math.max(minIn(y), f * (1.03 - 0.15 * Math.min(1.2, Math.max(0, worth3(p) - 1)))) : f; };
  const wireClass = () => { wireFaBar(); const b = document.getElementById("faall"); if (b) b.onclick = () => { mktView.all = true; const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; };
  function classTable(c, lede) {                    // everyone whose contract ends in the coming summer
    const W = c.W, on = (p) => W.teamOf[p.id] || p.team, l = faSorted(PL.players.filter((p) => { const sg = W.signed[p.id]; return sg ? sg.y <= 1 : (p.status === "roster" || p.status === "other") && p.exp === YR() + 1 && !p.ext && on(p) && (p.value > 0.3 || p.cgp >= 100); }), c.z, nextPay, worth3), shown = mktView.all ? l : l.slice(0, 40), q = (p) => c.z && c.z.S[p.id];
    return `<p class="lede">${lede}</p>${faBar()}
        <div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th class="l">Team</th><th>Age</th><th title="What he should get that summer, a season">Expected</th><th class="l" title="Restricted or unrestricted free agent">Type</th><th title="Cap hit this season">Now</th><th title="Games played">GP</th><th title="Points (wins for goalies)">Pts</th><th title="Projected point shares above a call-up, a season over the next three">Value</th></tr></thead><tbody>${shown.map((p) => `<tr class="click${on(p) === c.t ? " me" : ""}" data-gp="${p.id}"><td class="l sticky1"><div class="teamcell"><b>${gmp(p)}</b><span>${posOf(p)}</span></div></td><td class="l">${on(p)}</td><td class="num">${Math.floor(p.age)}</td><td class="num"><b>${money(nextPay(p))}</b></td><td class="l">${W.signed[p.id] ? "UFA" : p.fa || "UFA"}</td><td class="num">${p.aav != null ? money(p.aav) : "–"}</td><td class="num">${q(p) ? q(p).gp : 0}</td><td class="num">${q(p) ? (p.grp === "G" ? q(p).w + " W" : q(p).g + q(p).a) : "–"}</td><td class="num">${fmt1(worth3(p))}</td></tr>`).join("")}</tbody></table></div>
        ${l.length > shown.length ? `<p><button class="more" id="faall">Show all ${l.length}</button></p>` : ""}`;
  }
  /* ---- Offer sheets ----
     A restricted free agent of another team can sign your offer sheet. His team then matches
     it or takes draft picks. What it costs follows the league's 2026 scale (NHL.com, July 1,
     2026), which moves with the cap; a deal longer than five years counts as its total over
     five. The picks have to be your own, from the coming drafts. */
  const SHEET = [1.575969, 2.387832, 4.775666, 7.163498, 9.551332, 11.939166].map((v) => v / 104), SHEET_PICKS = [[], [3], [2], [1, 3], [1, 2, 3], [1, 1, 2, 3]], SHEET_DAYS = 4;
  const sheetAav = (aav, y) => aav * y / Math.min(5, y), tierOf = (S, aav, y) => { const v = sheetAav(aav, y) / S.capN, k = SHEET.findIndex((x) => v <= x + 1e-9); return k < 0 ? 6 : k; };
  // the picks it would take, or null if you don't have them
  function compOf(c, S, k, a = c.t) {
    const own = (y, r) => { const key = `${y}-${r}-${a}`, o = S.W.pickOwner[key] || (D.picks.find((z) => pickKey(z) === key) || {}).owner; return o === a ? "k" + key : null; }, out = [], firsts = (SHEET_PICKS[k] || []).filter((r) => r === 1).length;
    for (const r of [2, 3]) if (SHEET_PICKS[k].includes(r)) { const x = own(S.y1 + 1, r); if (!x) return null; out.push(x); }
    if (firsts === 1) { const x = own(S.y1 + 1, 1); if (!x) return null; out.unshift(x); }
    if (firsts === 2) { const l = [1, 2, 3].map((n) => own(S.y1 + n, 1) || (n === 3 ? null : null)).filter(Boolean); if (l.length < 2) return null; out.unshift(...l.slice(0, 2)); }
    return out;
  }
  // restricted players still unsigned on this day of free agency (each signs with his own team sooner or later)
  const rfaDay = (S, p) => { const u = u21(`rfaday|${S.g.seed}|${p.id}`); return u < 0.45 ? -1 : Math.floor((u - 0.45) / 0.55 * 7); };
  const sheetable = (c, S, M, p) => M.ids.length && !M.done && M.day < SHEET_DAYS && p.fa !== "UFA" && worth3(p) >= 0.4 && p.grp && Object.entries(S.T).some(([a, x]) => a !== c.t && x.ros.some((r) => r.p.id === p.id && r.re === 2)) && rfaDay(S, p) >= M.day && !(c.A.sm || []).some((m) => m.p === p.id || (m.type === "trade" && m.ga.concat(m.gb).includes("p" + p.id)));
  const sheetAsk = (S, p) => Math.max(S.minN, Math.ceil(S.stayAsk(p) * (1.05 + 0.2 * u21(`sheet|${S.g.seed}|${p.id}`)) * 20 - 1e-6) / 20);
  const shCl = (S, p) => clMk(S, p, Math.min(7, Math.max(1, termFor(sheetAsk(S, p), ageNext(p), S))), sheetAsk(S, p));                // his clause choices on an offer sheet
  const shM = (S, p, y, z) => { const cm = z ? shCl(S, p) : null; return cm && !cm.none ? cm.m(y, z) : 1; };
  const sheetMin = (S, p, y, z) => Math.max(S.minN, Math.ceil(sheetAsk(S, p) * shM(S, p, y, z) * 20 - 1e-6) / 20);         // the least he signs for, with that clause
  /* How his team sees it. Since 2005 (Wikipedia's count) twelve players have signed offer sheets and four moved, on
     offers well above what their own teams would pay. Here a team matches about 19 in 20 at 10%
     over its own price, three in five at 50% over and one in eight at double, a little less when
     the picks are worth more than the player, and never when he won't fit under its cap. */
  function sheetView(c, S, T, p, aav, y, cl) {    // cl: the clause on the offer (season numbers); his team weighs it as the money he gave up for it
    const a = Object.keys(T).find((z) => T[z].ros.some((r) => r.p.id === p.id)), r = T[a].ros.find((z) => z.p.id === p.id), k = tierOf(S, aav, y), comp = k < 6 ? compOf(c, S, k) : null, after = S.capN - T[a].cap + r.hit - aav, eq = aav * shM(S, p, y, cl);
    const keep = p.s.slice(1, 1 + y).reduce((t, v, n) => t + Math.pow(0.9, n) * (v || 0), 0) + dealOf(p, eq, y, 1).v, take = comp ? within(summerBundle(c.A), () => packageValue(comp.map((x) => assetVal(x).bal))) : 0, over = Math.log(Math.max(1, eq / S.stayAsk(p))) / Math.log(1.5), x = 3.7 - 3.3 * over - 1.2 * (take - keep) / (Math.abs(keep) + Math.abs(take) + 8) - (after < 0 ? 1 : 0), odds = after < -2 ? 0 : 1 / (1 + Math.exp(-x));
    return { a, k, comp, after, odds, keep, take };
  }
  /* Other teams' offer sheets to your own restricted free agents, over the first days of free agency. Rare, as in real
     life, but likelier when he's a star or you're short of cap room. The team needs the room, a place for him and its
     own picks; it pays 15 to 50% over his price, enough to make you think. */
  function sheetsIn(g, S, M) {
    if (!g.rq || g.osIn || M.done || M.day < 1 || M.day > SHEET_DAYS) return;
    const T = mktTeams(S, M), left = S.capN - T[S.t].cap, u = (k, p) => u21(`${k}|${M.seed}|${M.day}|${p.id}`);
    for (const r of T[S.t].ros.filter((z) => z.qo).sort((a, b) => worth3(b.p) - worth3(a.p))) {
      const p = r.p, v = worth3(p), base = S.stayAsk(p); if (v < 0.9 || (g.osd || {})[p.id]) continue;
      if (u("os", p) >= ((0.16 + (v >= 2.5 ? 0.06 : 0) + (left + r.hit < base * 1.15 ? 0.14 : 0)) * (stanceOf(g, p, S.t, false, true).k === "home" ? 0.5 : 1)) / SHEET_DAYS) continue;
      const aav = Math.round(Math.max(S.minN, Math.min(0.2 * S.capN, base * (1.15 + 0.35 * u("osa", p)))) * 20) / 20, y = Math.max(2, Math.min(6, termFor(aav, ageNext(p), S) + (u("osy", p) < 0.4 ? -1 : 0))), k = tierOf(S, aav, y); if (k >= 6) continue;
      const l = Object.keys(T).filter((a) => a !== S.t).map((a) => ({ a, i: interest(S, M, T[a], p) })).filter((x) => x.i && x.i.room >= aav).map((x) => ({ ...x, comp: compOf({ t: S.t }, S, k, x.a) })).filter((x) => x.comp).sort((x, z) => (z.i.open ? 1 : 0) - (x.i.open ? 1 : 0) || hash32(`osb|${M.seed}|${p.id}|${x.a}`) - hash32(`osb|${M.seed}|${p.id}|${z.a}`));
      if (!l.length) continue;
      g.osIn = { p: p.id, t: l[0].a, aav, y, comp: l[0].comp, d: M.day }; return;
    }
  }
  function sheetWorth(c, S, o) {                   // what each answer is worth to you
    const p = PBY[o.p], d = dealOf(p, o.aav, o.y, 1, endAdj(c.A, p)), ctl = Math.max(o.y, Math.ceil(27.5 - ageNext(p))), keep = p.s.slice(1).reduce((t, v, n) => t + Math.pow(0.9, n) * (v || 0) * (n < ctl ? 1 : p.ctlw || 0.5), 0) + d.v, take = within(summerBundle(c.A), () => packageValue(o.comp.map((x) => assetVal(x)[c.mode])));
    return { p, keep, take, Lk: dealLetter(d.r), rt: gradeR(take, keep) };
  }
  function osinCard(c, S, M) {
    const o = c.A.osIn; if (!o || !PBY[o.p]) return "";
    const x = sheetWorth(c, S, o), me = mktTeams(S, M)[c.t], r = me.ros.find((z) => z.p.id === o.p), left = S.capN - me.cap + (r ? r.hit : 0) - o.aav, nice = o.comp.map((k) => { const [y, n] = k.slice(1).split("-"); return `${y} ${roundName(+n)}`; }), bids = Object.values(M.my).reduce((a, b) => a + b.aav, 0);
    return `<div class="card warn" id="osin"><h2 style="margin-top:0">Offer sheet for ${nameOf(x.p)}</h2><p class="small">${esc(tname(o.t))} signed him to <b>${money(o.aav)} × ${o.y}</b>. Match it and he stays at that price, or let him go and take ${o.comp.length ? `their <b>${nice.join(" and ")}</b>` : "nothing: it's too small an offer to cost them a pick"}. You have to answer before the next day.</p>
      <p class="small">Matching leaves you <b class="${left - bids < 0 ? "loss" : ""}">${left - bids < 0 ? `${money(bids - left)} over the cap` : `${money(left - bids)} of cap room`}</b>${left - bids < 0 ? ", to be cleared before the season" : ""}${bids ? " after your standing offers" : ""}.</p>
      <p class="btnrow"><button class="btn" data-osin="1">Match: keep him at ${money(o.aav)}</button> ${badge(x.Lk)} <button class="more" data-osin="0">${o.comp.length ? "Take the picks" : "Let him go"}</button> ${badge(letterOf(x.rt))}</p></div>`;
  }
  function answerSheet(c, S, match) {
    const A = c.A, o = A.osIn; if (!o) return ""; const x = sheetWorth(c, S, o), pc = (k) => ({ c: k, n: codeName(k), v: Math.round(nowVal(k) * 10) / 10 });
    const m = { type: "sheet", in: 1, p: o.p, a: c.t, b: o.t, t: o.t, aav: o.aav, y: o.y, comp: o.comp, ga: ["p" + o.p], gb: o.comp, ok: match ? 0 : 1, d: A.mkt.day, gr: { r: x.rt, mode: c.mode, with: o.t, get: o.comp.map(pc), give: [{ c: "p" + o.p, n: x.p.name, v: Math.round(x.keep * 10) / 10 }] } };
    A.sm = (A.sm || []).concat(m); A.osd = { ...(A.osd || {}), [o.p]: 1 }; A.osIn = null;
    return match ? `You matched. ${x.p.name} is yours for ${money(o.aav)} × ${o.y}.` : `${x.p.name} goes to ${tname(o.t)}${o.comp.length ? ", and their picks are yours" : ""}.`;
  }
  const compText = (S, comp) => (comp.length ? comp.map((x) => { const [y, r] = x.slice(1).split("-"); return `${y} ${roundName(+r)}`; }).join(", ") : "no picks");
  function sheetPage(c, S, M, C) {
    const left = S.capN - mktTeams(S, M)[c.t].cap - Object.values(M.my).reduce((a, b) => a + b.aav, 0), did = (c.A.sm || []).filter((m) => m.type === "sheet" && !m.in), l = faSorted(PL.players.filter((p) => sheetable(c, S, M, p)), c.z, (p) => sheetAsk(S, p), worth3), top = SHEET[5] * S.capN, shown = mktView.all ? l : l.slice(0, 25);
    const row = (p) => { const a = S.W.teamOf[p.id] || p.team, y = Math.min(6, Math.max(1, termFor(sheetAsk(S, p), ageNext(p), S))), cm = shCl(S, p), z0 = cm && !cm.none ? cm.fix(cm.w, y) : cm ? CL_NONE : undefined, ask = sheetMin(S, p, y, z0); return `<div class="fa mk"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(ageNext(p))} · <a href="#/gm/t/${a}">${a}</a> · value ${fmt1(p.s[1] || 0)}</span><div class="small">Would sign with you for <b>${money(ask)}</b> a season or more${z0 && z0[0] ? ` with ${clShort(z0)} (${clSpan(YR() + z0[2], YR() + z0[3])})` : ""}. ${esc(tname(a))} have offered about ${money(S.stayAsk(p))}.</div><div class="small" data-sv="${p.id}"></div></div><div class="fabid"><input class="retsel" type="number" inputmode="decimal" step="0.1" min="${S.minN}" value="${ask.toFixed(2)}" data-sa="${p.id}" aria-label="Cap hit in $M for ${esc(p.name)}"><select class="retsel" data-sy="${p.id}" aria-label="Years">${[1, 2, 3, 4, 5, 6, 7].map((k) => `<option value="${k}" ${k === y ? "selected" : ""}>${k} yr${k === 1 ? "" : "s"}</option>`).join("")}</select><button class="btn sm" data-sheet="${p.id}">Sign him</button></div>${!cm ? "" : cm.none ? CL_NO : clBox("sh", p.id, cm, y, z0)}</div>`; };
    return `<div class="card"><h2 style="margin-top:0">Offer sheets</h2><p class="small">Other teams' restricted free agents who haven't signed yet. If one signs your offer, his team can match it and keep him; if it doesn't, he's yours and they get your own draft picks. Most offers get matched, as in real life: the higher you go, the less likely they are to. Open until ${MKT_DAYS[SHEET_DAYS - 1]}. Room left: <b>${money(left)}</b>.</p>
      <details class="tableview"><summary>What an offer costs in picks</summary><ul class="alist small">${SHEET.map((v, i) => `<li>${i ? `Over ${money(SHEET[i - 1] * S.capN)} to ${money(v * S.capN)}` : `Up to ${money(v * S.capN)}`}: ${["nothing", "a third", "a second", "a first and a third", "a first, a second and a third", "two firsts, a second and a third"][i]}</li>`).join("")}<li>Above ${money(top)} it's four firsts, more drafts than this game tracks, so that's the most you can offer.</li></ul></details>
      ${did.length ? `<ul class="alist small">${did.map((m) => `<li>${m.ok ? `<b class="win">${esc(PBY[m.p].name)} is yours</b>: ${money(m.aav)} × ${m.y}${m.cl && m.cl[0] ? `, ${clShort(m.cl)}` : ""}, for ${compText(S, m.comp)}.` : `${esc(tname(m.a))} matched ${money(m.aav)} × ${m.y}${m.cl && m.cl[0] ? ` with ${clShort(m.cl)}` : ""} for ${esc(PBY[m.p].name)}.`}</li>`).join("")}</ul>` : ""}
      ${faBar()}${shown.map(row).join("") || `<p class="small muted">${M.done || M.day >= SHEET_DAYS ? "Every restricted free agent has signed with his team." : "Nobody at that position."}</p>`}${l.length > shown.length ? `<p><button class="more" id="mktall">Show all ${l.length}</button></p>` : ""}</div>`;
  }
  function wireSheets(c, S, M) {
    const T = mktTeams(S, M), cz = (id, y) => within(gmData(c.A), () => { const cm = shCl(S, PBY[id]); return cm && cm.none ? CL_NONE : clRead2("sh", id, cm, y); }), val = (id) => { const y = +app.querySelector(`[data-sy="${id}"]`).value; return [Math.round(+app.querySelector(`[data-sa="${id}"]`).value * 1000) / 1000, y, cz(id, y)]; };
    const say = (id) => within(gmData(c.A), () => { const p = PBY[id], [aav, y, z] = val(id), el = app.querySelector(`[data-sv="${id}"]`), low = sheetMin(S, p, y, z); if (aav < low - 1e-9) { el.textContent = `Not enough: he'd rather stay. For ${y} year${y === 1 ? "" : "s"}${z && z[0] ? ` with ${clShort(z)}` : z ? " with no clause" : ""} he wants at least ${money(low)}.`; return; } if (tierOf(S, aav, y) >= 6) { el.textContent = "Too much: that would cost four first-round picks."; return; } const v = sheetView(c, S, T, p, aav, y, z); if (!v.comp) { el.innerHTML = `<span class="loss">Costs ${["nothing", "a third", "a second", "a first and a third", "a first, a second and a third", "two firsts, a second and a third"][v.k]} of your own next year, and you've traded some of those.</span>`; return; } el.innerHTML = `Costs <b>${compText(S, v.comp)}</b>. ${v.after < -2 ? `${esc(tname(v.a))} can't fit him under the cap, so they can't match.` : `${v.odds >= 0.85 ? "They'd almost surely match" : v.odds >= 0.6 ? "They'd probably match" : v.odds >= 0.35 ? "Could go either way" : "They'd probably let him go"} (${pctSmart(v.odds)}).`}`; });
    app.querySelectorAll("[data-sa]").forEach((el) => { say(+el.dataset.sa); el.oninput = () => say(+el.dataset.sa); });
    app.querySelectorAll("[data-sy]").forEach((el) => { el.onchange = () => say(+el.dataset.sy); });
    ["shc", "shf", "shl"].forEach((k) => app.querySelectorAll(`[data-${k}]`).forEach((el) => { el.onchange = () => say(+el.dataset[k]); }));
    app.querySelectorAll("[data-sheet]").forEach((b) => { b.onclick = () => within(gmData(c.A), () => {
      const id = +b.dataset.sheet, p = PBY[id], [aav, y, z] = val(id), left = S.capN - T[c.t].cap - Object.values(M.my).reduce((a, x) => a + x.aav, 0), k = tierOf(S, aav, y), v = k < 6 ? sheetView(c, S, T, p, aav, y, z) : null, low = sheetMin(S, p, y, z);
      const why = !(aav >= low - 1e-9) ? `${p.name} wants at least ${money(low)} to sign${z && z[0] ? ` with ${clShort(z)}` : ""}.` : k >= 6 ? "That's above the most you can offer." : !v.comp ? "You don't have the picks of your own that it costs." : aav > left + 1e-9 ? `You have ${money(left)} of room left.` : "";
      if (why) { alertBox(why); return; }
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Tap again to sign"; return; }
      const ok = hash32(`match|${S.g.seed}|${id}|${Math.round(aav * 20)}|${y}`) / 4294967296 >= v.odds, m = { type: "sheet", p: id, a: v.a, b: c.t, t: c.t, aav, y, comp: v.comp, ga: ["p" + id], gb: v.comp, ok: ok ? 1 : 0, d: M.day }, cly = clLog(S, p, Math.min(7, Math.max(1, termFor(sheetAsk(S, p), ageNext(p), S))), z, y, sheetAsk(S, p)); if (cly) m.cl = cly;
      const pc = (x) => ({ c: x, n: codeName(x), v: Math.round(nowVal(x) * 10) / 10 }), worth = Math.round(v.keep * 10) / 10; m.gr = { r: gradeR(v.keep, v.take), mode: c.mode, with: v.a, get: [{ c: "p" + id, n: p.name, v: worth }], give: v.comp.map(pc) };
      c.A.sm = (c.A.sm || []).concat(m); gmSave(c.g); alertBox(ok ? `${tname(v.a)} took the picks. ${p.name} is yours.` : `${tname(v.a)} matched your offer and kept ${p.name}${m.cl && m.cl[0] ? `, clause and all` : ""}.`); renderGM();
    }); });
  }
  function gmFA(c, path) {
    if (c.phase === "summer" && c.A.mkt) {                              // the market is open (or just closed)
      const S = summerOf(c.A, c.run), M = c.A.mkt, C = campOf(S, M);
      const sub = path[1] || "", bar = `<h1>Free agents</h1><div class="controls"><div class="seg wrap">${[["", "Free agents"], ["rfa", "Offer sheets"], ["class", `Summer ${S.y1 + 1}`]].map(([k, l]) => `<a href="#/gm/fa${k ? "/" + k : ""}" class="${k === sub ? "on" : ""}">${l}</a>`).join("")}</div></div>`;
      if (sub === "rfa") return { html: bar + osinCard(c, S, M) + sheetPage(c, S, M, C), wire: () => { wireSummer(c); wireFaBar(); wireSheets(c, S, M); } };
      if (sub === "class") { const h = nextView(c, (x) => classTable(x, `Contracts that end in the summer of ${YR() + 1}, so you can plan ahead.`)); return { html: bar + h, wire: wireClass }; }
      return { html: `${bar}${osinCard(c, S, M)}${S.quals.size && !M.done ? contractsCard(c, S, M, C) : ""}${marketCard(c, S, M, C)}${capPanel(c, S, M, C)}${M.done ? nextCard(c, S, M, C) : ""}`, wire: () => { wireSummer(c); wireFaBar(); } };
    }
    const cls = c.phase !== "season" || path[1] === "class", tabs = c.phase === "season" ? `<div class="controls"><div class="seg wrap"><a href="#/gm/fa" class="${cls ? "" : "on"}">Unsigned now</a><a href="#/gm/fa/class" class="${cls ? "on" : ""}">Next summer's class</a></div></div>` : "";
    if (cls) return { html: `<h1>Free agents</h1>${tabs}${classTable(c, c.phase === "season" ? "Contracts that end this summer. Restricted free agents (RFA) usually stay: their team keeps their rights." : `Free agency opens June 30, once your draft and contracts are done. These contracts are up; some will re-sign with their teams before then. <a href="#/gm">Go to the next step</a>`)}`, wire: wireClass };
    const { A, t, W, pos } = c, min = minIn(YR()), list = PL.players.filter((p) => p.status === "fa" && !W.signed[p.id] && !hurtNow(c, p)), shown = faSorted(list, c.z, (p) => faPrice(A, p).mid, rpOf), max = Math.floor(Math.min(0.2 * capIn(YR()), c.room) * 20) / 20, closed = c.over || pos >= c.segs - 1 && false;
    const row = (p) => { const f = faPrice(A, p), no = (A.nofa || {})[p.id], lv = [[0.25, "Low"], [0.55, "Medium"], [0.9, "High"]].map(([q, l]) => [l, Math.max(min, Math.ceil(f.mid * (0.8 + 0.4 * q) * 20) / 20)]).filter(([, v], i, a) => !a.slice(i + 1).some(([, w]) => w === v)); return `<div class="fa"><div class="faname"><b>${gmp(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · ${sgn(rpOf(p))} goals per 82 · expects about ${money(faPrice(A, p).mid)}</span><div class="small">${no ? `He turned down ${money(no)}. ` : ""}Offer ${money(min)} to ${money(Math.max(min, max))}. ${lv.map(([l, v]) => `<button class="chipbtn" data-fp="${p.id}" data-v="${v}">${l}: ${money(v)}</button>`).join(" ")}</div></div><div class="fabid"><input class="retsel" type="number" inputmode="decimal" step="0.05" min="${min}" value="${lv[lv.length - 1][1].toFixed(2)}" data-fi="${p.id}" aria-label="Cap hit in $M for ${esc(p.name)}"><select class="retsel" data-fy="${p.id}" aria-label="Years for ${esc(p.name)}">${[...Array(faYears(p)).keys()].map((k) => `<option value="${k + 1}">${k ? `${k + 1} years` : "This season"}</option>`).join("")}</select><button class="linkbtn" data-fo="${p.id}">Offer</button><span class="small muted" data-fc="${p.id}">${oddsWord(faOdds(A, p, lv[lv.length - 1][1]))}</span></div></div>`; };
    return { html: `<h1>Free agents</h1>${tabs}<p class="lede">Players nobody has signed. Sign them for the rest of this season or longer (up to the term each would take, six years at most with a new team). Low, medium and high are your chances at that price.</p>${faBar()}<div class="card">${list.length ? `<p class="small" style="margin-top:0">Cap room: <b>${money(c.room)}</b></p>${shown.map(row).join("") || `<p class="small muted">Nobody at that position.</p>`}` : `<p class="small" style="margin:0">Nobody worth a contract is unsigned.</p>`}</div>`,
      wire: () => {
        wireFaBar();
        const inp = (id) => app.querySelector(`[data-fi="${id}"]`), say = (id) => { app.querySelector(`[data-fc="${id}"]`).textContent = oddsWord(faOdds(A, PBY[+id], +inp(id).value)); };
        app.querySelectorAll("[data-fp]").forEach((b) => { b.onclick = () => { inp(b.dataset.fp).value = (+b.dataset.v).toFixed(2); within(gmData(A), () => say(b.dataset.fp)); }; });
        app.querySelectorAll("[data-fi]").forEach((b) => { b.oninput = () => within(gmData(A), () => say(b.dataset.fi)); });
        app.querySelectorAll("[data-fo]").forEach((b) => { b.onclick = () => within(gmData(A), () => {
          const p = PBY[+b.dataset.fo], v = Math.round(+inp(p.id).value * 1000) / 1000;
          if (!(v >= min - 1e-9) || v > 0.2 * capIn(YR())) { alertBox(`An offer has to be between ${money(min)} and ${money(0.2 * capIn(YR()))}.`); return; }
          if (v > c.room + 1e-9) { alertBox(`You have ${money(c.room)} of cap room.`); return; }
          if (v + 1e-9 < faPrice(A, p).need) { A.nofa = { ...(A.nofa || {}), [p.id]: v }; gmSave(c.g); alertBox(`${p.name} turned down ${money(v)}. You can offer more.`); renderGM(); return; }
          const yy = Math.max(1, Math.min(faYears(p), +((app.querySelector(`[data-fy="${p.id}"]`) || {}).value || 1)));
          if (gmAdd({ type: "sign", p: p.id, t, aav: v, y: yy })) { alertBox(`${p.name} signs for ${money(v)}${yy > 1 ? ` a season for ${yy} seasons, through ${YR() + yy}` : " for the rest of the season"}.`); renderGM(); }
        }); });
      } };
  }

  /* ---- Prospects outside the NHL: their seasons in junior, college, Europe and the AHL ----
     The real ones start from this season's real line (players.json `ml`). After that a season's line is drawn
     from how real prospects score: points a game = a + b ln(1 + ten-season projection) + c age (+ d for a
     defenceman), fit by league on 1,976 real prospect-seasons in 2024-26 (CHL sd .28, NCAA .25, AHL .20,
     Europe .21 a game around the fit). So a prospect whose outlook rises scores more, and the other way round.
     Goalies: the league's usual save % plus a little for a better outlook. Made-up and drawn lines are only
     for show; they don't move anything. */
  const MSL = { CHL: [-2.659, 0.216, 0.184, -0.395, 0.276, 68, 0.893], NCAA: [-0.939, 0.162, 0.07, -0.266, 0.245, 36, 0.912], USHL: [-1.534, 0.118, 0.119, -0.339, 0.231, 62, 0.9], AHL: [-0.182, 0.111, 0.027, -0.209, 0.2, 72, 0.906], EUR: [-0.51, 0.065, 0.04, -0.154, 0.208, 52, 0.912], EJR: [-1.193, 0.12, 0.112, -0.406, 0.247, 45, 0.9], EUR2: [0.117, 0.052, 0.019, -0.294, 0.201, 52, 0.905] };
  let AFF = null;                                 // each NHL team's AHL club, from where its prospects really play
  const affOf = (t) => { if (!AFF) { const F = {}, n = {}; PL.players.forEach((p) => { if (p.ml && p.ml[0] === "AHL" && p.team) { const k = p.team + "|" + p.ml[1]; n[k] = (n[k] || 0) + 1; } }); Object.entries(n).sort((a, b) => b[1] - a[1]).forEach(([k]) => { const [a, c] = k.split("|"); if (!F[a]) F[a] = c; }); if (Object.keys(F).length) AFF = F; else return ""; } return AFF[t] || ""; };
  const withClub = (where, t) => (where === "AHL" && affOf(t) ? `AHL, ${affOf(t)}` : where);
  const lgKey = (t) => { const n = String(t || "").replace(/, so far$/, "").split(",")[0].trim(); return LG_OF[n] || Object.keys(LG_NAME).find((k) => LG_NAME[k] === n) || n; };
  /* Where a made-up draft prospect plays in his draft year, by where he's from. The shares follow the 2025 draft
     (224 picks: 90 from the CHL, 38 OHL, 33 WHL and 19 QMJHL; 28 from Swedish junior; 27 USHL; 21 Russian junior;
     13 from the U.S. development program; 9 NCAA; the rest Finnish junior, European men's leagues and U.S. high
     schools), split by country; the best European prospects are more often already in a men's league. */
  const FEEDER = new Set(["USHS", "U.S. high school", "BCHL", "NTDP", "USNTDP"]);      // leagues that feed the USHL and college: nobody stays in them after his draft year
  const DRAFT_LG = {
    CAN: [["OHL", 0.34], ["WHL", 0.7], ["QMJHL", 0.93], ["USHL", 0.96], ["BCHL", 0.98], ["NCAA", 1]],      // shares set so a made-up class looks like the 2025 draft: 90 CHL picks (OHL 38, WHL 33, QMJHL 19), 27 USHL, 13 NTDP, 9 NCAA, 28 Swedish junior, 21 Russian junior
    USA: [["USHL", 0.42], ["NTDP", 0.62], ["NCAA", 0.73], ["OHL", 0.84], ["WHL", 0.9], ["USHS", 1]],
    SWE: [["J20 Nationell", 0.72], ["SHL", 0.82], ["HockeyAllsvenskan", 0.94], ["OHL", 1]],
    FIN: [["U20 SM-sarja", 0.66], ["Liiga", 0.82], ["Mestis", 0.9], ["OHL", 0.95], ["WHL", 1]],
    RUS: [["MHL", 0.76], ["KHL", 0.84], ["VHL", 0.9], ["QMJHL", 0.95], ["OHL", 1]],
    CZE: [["Czechia U20", 0.42], ["Czechia", 0.56], ["OHL", 0.76], ["WHL", 0.9], ["QMJHL", 1]],
  };
  const CLUBS = {
    OHL: ["Barrie Colts", "Brampton Steelheads", "Brantford Bulldogs", "Erie Otters", "Flint Firebirds", "Guelph Storm", "Kingston Frontenacs", "Kitchener Rangers", "London Knights", "Niagara IceDogs", "North Bay Battalion", "Oshawa Generals", "Ottawa 67's", "Owen Sound Attack", "Peterborough Petes", "Saginaw Spirit", "Sarnia Sting", "Soo Greyhounds", "Sudbury Wolves", "Windsor Spitfires"],
    WHL: ["Brandon Wheat Kings", "Calgary Hitmen", "Edmonton Oil Kings", "Everett Silvertips", "Kamloops Blazers", "Kelowna Rockets", "Lethbridge Hurricanes", "Medicine Hat Tigers", "Moose Jaw Warriors", "Penticton Vees", "Portland Winterhawks", "Prince Albert Raiders", "Prince George Cougars", "Red Deer Rebels", "Regina Pats", "Saskatoon Blades", "Seattle Thunderbirds", "Spokane Chiefs", "Swift Current Broncos", "Tri-City Americans", "Vancouver Giants", "Victoria Royals", "Wenatchee Wild"],
    QMJHL: ["Acadie-Bathurst Titan", "Baie-Comeau Drakkar", "Blainville-Boisbriand Armada", "Cape Breton Eagles", "Charlottetown Islanders", "Chicoutimi Saguenéens", "Drummondville Voltigeurs", "Gatineau Olympiques", "Halifax Mooseheads", "Moncton Wildcats", "Quebec Remparts", "Rimouski Océanic", "Rouyn-Noranda Huskies", "Saint John Sea Dogs", "Shawinigan Cataractes", "Sherbrooke Phoenix", "Val-d'Or Foreurs", "Victoriaville Tigres"],
    USHL: ["Cedar Rapids RoughRiders", "Chicago Steel", "Des Moines Buccaneers", "Dubuque Fighting Saints", "Fargo Force", "Green Bay Gamblers", "Lincoln Stars", "Madison Capitols", "Muskegon Lumberjacks", "Omaha Lancers", "Sioux City Musketeers", "Sioux Falls Stampede", "Tri-City Storm", "Waterloo Black Hawks", "Youngstown Phantoms"],
    NTDP: ["U.S. National U18 Team"],
    NCAA: ["Boston College", "Boston University", "Univ. of Michigan", "Michigan State Univ.", "Univ. of Minnesota", "Univ. of North Dakota", "Univ. of Denver", "Univ. of Wisconsin", "Univ. of Notre Dame", "Penn State Univ.", "Providence College", "Quinnipiac Univ.", "Western Michigan Univ.", "Univ. of Minnesota Duluth", "Ohio State Univ.", "Cornell Univ.", "Harvard Univ.", "Univ. of Maine", "UMass Amherst", "Arizona State Univ."],
    USHS: ["Shattuck-St. Mary's", "Edina High School", "Hill-Murray School", "Cushing Academy", "Salisbury School", "Northwood School"],
    BCHL: ["Surrey Eagles", "Victoria Grizzlies", "Salmon Arm Silverbacks", "Vernon Vipers", "Langley Rivermen", "Cranbrook Bucks"],
    "J20 Nationell": ["Frölunda HC J20", "Djurgårdens IF J20", "Färjestad BK J20", "Skellefteå AIK J20", "Luleå HF J20", "Leksands IF J20", "Örebro HK J20", "Växjö Lakers J20", "Linköping HC J20", "HV71 J20", "Brynäs IF J20", "Rögle BK J20", "Malmö Redhawks J20", "MODO Hockey J20"],
    SHL: ["Frölunda HC", "Djurgårdens IF", "Färjestad BK", "Skellefteå AIK", "Luleå HF", "Leksands IF", "Örebro HK", "Växjö Lakers", "Linköping HC", "HV71", "Brynäs IF", "Rögle BK", "Malmö Redhawks", "Timrå IK"],
    HockeyAllsvenskan: ["AIK", "IK Oskarshamn", "Södertälje SK", "Mora IK", "Västerås IK", "BIK Karlskoga", "Almtuna IS", "Kalmar HC", "Västerviks IK"],
    "U20 SM-sarja": ["Kärpät U20", "Tappara U20", "HIFK U20", "Jokerit U20", "KalPa U20", "Ilves U20", "TPS U20", "Lukko U20", "JYP U20", "Pelicans U20", "Ässät U20", "SaiPa U20", "HPK U20", "Sport U20"],
    Liiga: ["Kärpät", "Tappara", "HIFK", "KalPa", "Ilves", "TPS", "Lukko", "JYP", "Pelicans", "Ässät", "SaiPa", "HPK", "Sport", "Jukurit", "KooKoo", "Kiekko-Espoo"],
    Mestis: ["Jokerit", "Kiekko-Pojat", "Hermes", "TUTO Hockey", "Ketterä", "IPK"],
    MHL: ["SKA-1946 St. Petersburg", "Krasnaya Armiya Moscow", "Loko Yaroslavl", "Tolpar Ufa", "Irbis Kazan", "Avto Yekaterinburg", "Stalnye Lisy Magnitogorsk", "Chaika Nizhny Novgorod", "Sibirskie Snaipery Novosibirsk", "Belye Medvedi Chelyabinsk", "Omskie Yastreby"],
    KHL: ["SKA St. Petersburg", "CSKA Moscow", "Lokomotiv Yaroslavl", "Ak Bars Kazan", "Metallurg Magnitogorsk", "Avangard Omsk", "Salavat Yulaev Ufa", "Torpedo Nizhny Novgorod", "Traktor Chelyabinsk", "Dynamo Moscow"],
    VHL: ["Dynamo St. Petersburg", "Zvezda Moscow", "Khimik Voskresensk", "Bars Kazan", "Torpedo-Gorky", "Molot Perm"],
    "Czechia U20": ["HC Sparta Praha U20", "HC Oceláři Třinec U20", "Bílí Tygři Liberec U20", "HC Kometa Brno U20", "HC Dynamo Pardubice U20", "HC Vítkovice U20"],
    Czechia: ["HC Sparta Praha", "HC Oceláři Třinec", "Bílí Tygři Liberec", "HC Kometa Brno", "HC Dynamo Pardubice", "HC Vítkovice", "Mountfield HK", "HC Škoda Plzeň"],
  };
  const LG_SHOW = { NTDP: "USNTDP", USHS: "U.S. high school", "Czechia U20": "Czech U20", Czechia: "Czech Extraliga", "J20 Nationell": "Sweden J20", "U20 SM-sarja": "Finland U20" };
  const clubOf = (l, key) => `${LG_SHOW[l] || l}, ${CLUBS[l][hash32(key) % CLUBS[l].length]}`;
  function draftLg(p) {                            // [league, club] in his draft year
    const c = p.ctry || "CAN", l = DRAFT_LG[c] || DRAFT_LG.CAN, u = hash32(`dlg|${p.id}|${p.name}`) / 4294967296, men = { SWE: "SHL", FIN: "Liiga", RUS: "KHL", CZE: "Czechia" }[c];
    const lg = men && p.value >= 15 && u < 0.45 ? men : l.find(([, x]) => u <= x)[0];
    return [lg, clubOf(lg, `club|${p.id}|${lg}`)];
  }
  // where a draft prospect plays and where he's from, and the full list of picks with both
  const commitOf = (p) => (!p.real && p.dlg && LG_OF[p.dlg[0].split(",")[0]] === "CHL" && nextRule(() => colGo(p)) ? `committed to ${colName(p)}` : "");      // a junior player who'll go to college unless he signs (rule 20)
  const fromOf = (p) => [p.real ? p.club : p.dlg && p.dlg[1], p.ctry && !p.real && (CTRY[p.ctry] || p.ctry), commitOf(p)].filter(Boolean).map(esc).join(" · ");
  const everyPick = (list, t) => { const all = list.filter((x) => x.p), rds = [...new Set(all.map((x) => x.round))]; return all.length ? `<details class="tableview"><summary>Every pick (${all.length}): who took whom, and where he played</summary>${rds.map((r) => `<h4>${roundName(r)}</h4><div class="tablewrap"><table data-noenh class="small"><thead><tr><th>#</th><th class="l">Team</th><th class="l">Player</th><th>Pos</th><th class="l">From</th></tr></thead><tbody>${all.filter((x) => x.round === r).map((x) => `<tr class="${x.team === t ? "me" : ""}"><td class="num">${x.no}</td><td class="l">${esc(x.team)}${x.orig !== x.team ? ` <span class="muted">(${esc(x.orig)})</span>` : ""}</td><td class="l">${esc(x.p.name)}${x.p.rank && x.p.rank !== x.no ? ` <span class="muted">(ranked ${ordinal(x.p.rank)})</span>` : ""}</td><td>${posOf(x.p)}</td><td class="l muted">${fromOf(x.p)}</td></tr>`).join("")}</tbody></table></div>`).join("")}</details>` : ""; };
  // a club at the level he moves to, by where he's from
  function clubFor(p, lg) {
    const c = p.ctry || { CAN: "CAN", USA: "USA", SWE: "SWE", FIN: "FIN", RUS: "RUS", CZE: "CZE" }[p.bc] || "CAN", was = p.dlg && LG_OF[p.dlg[0]] === "CHL" ? p.dlg[0] : null;
    const l = lg === "NCAA" ? "NCAA" : lg === "USHL" ? "USHL" : lg === "CHL" ? was || (c === "CAN" ? ["OHL", "WHL", "QMJHL"][hash32(`chl|${p.id}`) % 3] : "OHL") : lg === "EUR" ? { SWE: "SHL", FIN: "Liiga", RUS: "KHL", CZE: "Czechia" }[c] || "SHL" : lg === "EUR2" ? { SWE: "HockeyAllsvenskan", FIN: "Mestis", RUS: "VHL", CZE: "Czechia" }[c] || "HockeyAllsvenskan" : lg === "EJR" ? { SWE: "J20 Nationell", FIN: "U20 SM-sarja", RUS: "MHL", CZE: "Czechia U20" }[c] || "J20 Nationell" : null;
    return l && CLUBS[l] ? clubOf(l, `club|${p.id}|${l}`) : LG_NAME[lg];
  }
  const LG_OF = { BCHL: "USHL", USHS: "USHL", USNTDP: "USHL", "Czechia U20": "EJR", "Czech U20": "EJR", "Czech Extraliga": "EUR", "Sweden J20": "EJR", "Finland U20": "EJR", "U.S. high school": "USHL", OHL: "CHL", WHL: "CHL", QMJHL: "CHL", LHJMQ: "CHL", NCAA: "NCAA", USHL: "USHL", NTDP: "USHL", AHL: "AHL", SHL: "EUR", Liiga: "EUR", KHL: "EUR", NL: "EUR", Czechia: "EUR", DEL: "EUR", ICEHL: "EUR", Slovakia: "EUR", "J20 Nationell": "EJR", "U20 SM-sarja": "EJR", MHL: "EJR", HockeyAllsvenskan: "EUR2", VHL: "EUR2", Mestis: "EUR2", DEL2: "EUR2", Czechia2: "EUR2" };
  const LG_NAME = { CHL: "CHL", NCAA: "NCAA", USHL: "USHL", AHL: "AHL", EUR: "Europe (men's league)", EJR: "Europe (junior)", EUR2: "Europe (second division)" };
  function msPath(p) {                            // C: Canadian junior, N: US college, E: Europe
    const lg = (p.ml && LG_OF[p.ml[0]]) || (p.dlg && LG_OF[p.dlg[0].split(",")[0]]);
    if (lg === "CHL" || (!p.made && p.jc && (!lg || lg === "AHL"))) return "C"; if (lg === "NCAA" || lg === "USHL" || p.rc) return "N"; if (lg && lg !== "AHL") return "E";
    const u = pathU(`path|${p.id}`); return u < 0.5 ? "C" : u < 0.75 ? "N" : "E";
  }
  /* Canadian junior and the AHL (the NHL–CHL agreement; David, Dec 24). A player drafted out of the OHL, WHL or QMJHL
     who isn't in the NHL goes back to junior until he's 20 by December 31 of that season (or has played four junior
     seasons, which the site doesn't count). CHL imports, born outside Canada and the US, can go to the AHL at 19.
     Since 2026–27 each organization may also send one 19-year-old a season to its AHL team instead: he must be 19
     when the season starts and, as the agreement was signed, a first-round pick (Daily Faceoff, Oct 2026). Before
     rule 13 the cutoff was 20 at the season's start. `signed` 2 = this season's exception. */
  const NA2 = new Set(["CAN", "USA"]), natOf = (p) => p.bc || p.ctry || "CAN";
  const fromJr = (p) => (p.made ? msPath(p) === "C" : !!p.jc || !!(p.ml && LG_OF[p.ml[0]] === "CHL") || !!(p.dlg && LG_OF[p.dlg[0].split(",")[0]] === "CHL"));
  const decAge = (p, add) => ageNext(p) + (add || 0) - 0.5;            // his age on December 31 of this season (add 1: next season's)
  const jrBound = (p, add) => p.grp != null && fromJr(p) && NA2.has(natOf(p)) && (D.rv >= 13 ? decAge(p, add) < 20 : p.age + (add || 0) < 20);
  const x19Ok = (p, add) => jrBound(p, add) && ageNext(p) + (add || 0) - 0.795 >= 19 && !!p.draft && p.draft[1] === 1;      // 19 on September 15
  const x19Why = (p, add) => (!p.draft || p.draft[1] !== 1 ? "only first-round picks can be the exception" : "he has to be 19 when the season starts");
  // the exception: sent down with it this season, else your choice for that season (A.x19[y], 0 = nobody), else last summer's (p.x19)
  const isX19 = (X, p, y) => (!!X && y === YR() && (X.moves || []).some((m) => m.x19 && m.p === p.id)) || (X && X.x19 && y in X.x19 ? X.x19[y] === p.id : p.x19 === y);
  /* When a junior team's season ends (David, Dec 24): until then a man sent back to junior can't come up, and after it
     he can join his NHL team (the NHL–CHL agreement: "when his junior team is no longer in competition"). About 20%
     of CHL teams miss the playoffs (season over about March 22), 40% go out in the first round (about April 6), 20% in
     the second (April 20) and the rest play into May. Drawn for each player and season. */
  function jrEnd(X, p) {
    const u = pathU(`jrend|${(X && X.seed) || 1}|${YR()}|${p.id}`), md = u < 0.2 ? "03-22" : u < 0.6 ? "04-06" : u < 0.8 ? "04-20" : "05-10";
    return Math.round((Date.parse(`${YR() + 1}-${md}T12:00:00Z`) - Date.parse(D.sim.day0 + "T12:00:00Z")) / 864e5);
  }
  const jrWord = (X, p) => gmDate(jrEnd(X, p)).toLocaleDateString([], { month: "long", day: "numeric", timeZone: "UTC" });
  /* Canadian junior to college (rule 20; David, Dec 25: "top guys not moving onto NCAA"). CHL players have been allowed
     in NCAA hockey since August 2025. In the first year, 5 of the 21 CHL players taken in the 2025 first round played
     college hockey in 2025-26 (NHL.com), about half of those who hadn't signed; of the top 15, 7 signed and 3 went to
     college. Second-rounders went too (Malcolm Spence, No. 43; Jack Ivankovic, No. 58), but hardly anyone later: the CHL
     counted only five 17- and 18-year-olds leaving in that first summer. Most who go are 19 or 20, skipping an overage
     year, which the older rule below covers (30% of unsigned CHL players 19 to 23). So a CHL draftee you haven't
     signed goes to college the season after his draft 35% of the time if he was ranked in the top 32, 20% in the next
     32, 3% after that, and stays there; signing him (an NHL contract ends college eligibility) keeps him in junior.
     Ranked made-up prospects use their board rank (commitments are known before the draft), others their pick. */
  const colRate = (p) => { const n = (p.made && p.rank) || (p.draft && p.draft[2]) || 999; return n <= 32 ? 0.35 : n <= 64 ? 0.2 : 0.03; };
  const colGo = (p) => D.rv >= 20 && (p.ncm != null ? p.ncm === 1 : mix01(`ncaa1|${p.id}`) < colRate(p));      // ncm: settled on the draft board by his rank
  const colName = (p) => String(clubFor(p, "NCAA") || "").split(", ").slice(-1)[0];
  // next season's rule version, for what's said about next season (running games move to it in the summer)
  const nextRule = (f) => { const r = D.rv; if (r >= 4 && r < RV_NOW) D.rv = RV_NOW; try { return f(); } finally { D.rv = r; } };
  /* When a college team's season ends (rule 20; David, Dec 25: sign them "post season like in real life for final 10 or
     so games + playoffs"). A drafted player whose rights you hold can sign once his college season is over and play the
     rest of the NHL season and the playoffs: a player on a team's reserve list at the trade deadline stays eligible
     (NHL bylaw 28; Cale Makar signed in April 2019 and played that spring). His contract starts now, so this season is
     the first of his entry-level deal. 2027's calendar: conference tournaments through March 20 (the NCAA field of 16
     is picked March 21), regionals March 25-28, the Frozen Four April 8 and 10. Taken here as a quarter of teams out by
     March 7, half by March 14, three quarters by March 20, 12 at the regionals, 2 in each Frozen Four game. Drawn for
     each player and season. */
  function colEnd(X, p) {
    const u = mix01(`colend|${(X && X.seed) || 1}|${YR()}|${p.id}`), md = u < 0.25 ? "03-07" : u < 0.5 ? "03-14" : u < 0.75 ? "03-20" : u < 0.9375 ? "03-27" : u < 0.96875 ? "04-08" : "04-10";
    return Math.round((Date.parse(`${YR() + 1}-${md}T12:00:00Z`) - Date.parse(D.sim.day0 + "T12:00:00Z")) / 864e5);
  }
  const colWord = (X, p) => gmDate(colEnd(X, p)).toLocaleDateString([], { month: "long", day: "numeric", timeZone: "UTC" });
  /* European prospects at the end of their club season (the notes' next idea, Dec 25). The same reserve-list rule as
     college players: a drafted European can sign once his club is out and play the rest of the NHL season and the
     playoffs, his first entry-level year counting now (Pension Plan Puppets; Dobber: teams "sign their college players
     or their European players after their particular season ends"). Not Russians: KHL, VHL and MHL contracts run to
     April 30, so they sign in the summer. When clubs are done, from 2027's calendar where it's known: the SHL's
     regular season ends March 16 (11th and 12th done; 7th to 10th play a best-of-three; 13th and 14th play relegation
     into late March), quarter-finals run to early April, semi-finals to about April 20, the final into May; Liiga
     (17 teams in 2026-27, 12 in the playoffs, a best-of-five first round) and the Swiss league run about the same.
     Taken as a quarter of top-league clubs out March 16, 45% by March 22, half by March 31, 77% by April 5, 90% by
     April 18, the rest May 4; junior leagues a half by March 7, three quarters by March 21, all by April 4; second
     divisions 40% March 7, 65% March 21, 85% April 4, all by April 15. The NHL's 2026-27 regular season ends April 10:
     a man whose club plays on past it signs in the summer (the playoff roster isn't open in the game). */
  const euKind = (p, lg) => { const raw = p.ml && !D.start && YR() === 2026 ? String(p.ml[0]) : ""; if (/U20|J20|U18/.test(raw)) return "EJR"; if (["HockeyEttan", "SL"].includes(raw)) return "EUR2"; return ["EUR", "EJR", "EUR2"].includes(lg) ? lg : null; };
  const euRus = (p, lg) => { const raw = p.ml && !D.start && YR() === 2026 ? String(p.ml[0]) : ""; return raw ? ["KHL", "VHL", "MHL"].includes(raw) : natOf(p) === "RUS"; };
  const euWhere = (p, lg) => (p.ml && !D.start && YR() === 2026 ? esc(p.ml[0] === "NL" ? "the Swiss National League" : p.ml[0] === "SL" ? "the Swiss League" : `the ${p.ml[0]}`) : `the ${esc(String(clubFor(p, lg) || LG_NAME[lg]).split(",")[0])}`);
  function euEnd(X, p, kind) {
    const u = mix01(`euend|${(X && X.seed) || 1}|${YR()}|${p.id}`), md = kind === "EJR" ? (u < 0.5 ? "03-07" : u < 0.75 ? "03-21" : "04-04") : kind === "EUR2" ? (u < 0.4 ? "03-07" : u < 0.65 ? "03-21" : u < 0.85 ? "04-04" : "04-15") : u < 0.25 ? "03-16" : u < 0.45 ? "03-22" : u < 0.5 ? "03-31" : u < 0.77 ? "04-05" : u < 0.9 ? "04-18" : "05-04";
    return Math.round((Date.parse(`${YR() + 1}-${md}T12:00:00Z`) - Date.parse(D.sim.day0 + "T12:00:00Z")) / 864e5);
  }
  const dayWord = (d) => gmDate(d).toLocaleDateString([], { month: "long", day: "numeric", timeZone: "UTC" });
  /* After the deadline the season used to run to its end in one go, so a college or junior player whose season was over
     could never be added. Now it pauses the day a prospect of yours who'd be worth it can join: one who's ready
     (projects to give a regular's share next season) or a first-round pick (Dec 25: pausing for every prospect whose
     rights run out made six stops in one Montréal March, for men who can sign in the summer anyway). Like an injury pause, the
     extra stop draws nothing and moves no trade, so running games get it too (any game from rule 9 on). */
  function schoolDone(A, W, d0, d1) {
    if (D.rv < 9) return [];                                           // every game with injury pauses (rule 9): the stop changes nothing else
    const out = [];
    PL.players.forEach((p) => {
      const dn = (W.down || {})[p.id]; if (dn && dn.jr && dn.t === A.team) { const day = jrEnd(A, p); if (day >= d0 && day < d1) out.push({ p, day, k: "junior" }); return; }      // one you sent back to junior
      if ((W.teamOf[p.id] || p.team) !== A.team || onTeam(W, p) || p.status !== "prospect" || p.aav != null || (A.sgn || {})[p.id] || p.age < 18) return;
      const lg = p.ml && !D.start && YR() === 2026 ? lgKey(p.ml[0]) : msLeague(p, p.age, isX19(A, p, YR()) ? 2 : false), worth = (p.s[1] || 0) >= READY[p.grp] || (p.draft && p.draft[1] === 1);      // not every prospect whose rights run out: he can still sign in the summer
      if (!worth) return;
      const ek = lg === "NCAA" || lg === "CHL" ? null : euKind(p, lg), day = lg === "NCAA" ? colEnd(A, p) : lg === "CHL" && jrBound(p) ? jrEnd(A, p) : ek && !euRus(p, lg) ? euEnd(A, p, ek) : null;
      if (day != null && day >= d0 && day < d1) out.push({ p, day, k: lg === "NCAA" ? "college" : lg === "CHL" ? "junior" : "europe", where: ek ? euWhere(p, lg) : "" });
    });
    return out.sort((a, b) => a.day - b.day);
  }
  const todayOf = (c) => (c.phase !== "season" ? 0 : c.pos > stopDays().length ? spanOf().last : stopDay(c.pos));
  const jrNow = (c, p) => jrBound(p) && !isX19(c.A, p, YR()) && todayOf(c) < jrEnd(c.A, p);      // he'd have to go back to junior today
  function x19Of(c, y) {                         // the player your team uses its 19-year-old exception on in season y, if any
    const mine = (q) => (c.W.teamOf[q.id] || q.team) === c.t, z = c.A.x19 || {};
    const m = y === YR() && (c.A.moves || []).find((x) => x.x19 && PBY[x.p]); if (m) return m.p;
    if (y in z) return z[y] && PBY[z[y]] && (c.phase === "summer" || mine(PBY[z[y]])) ? z[y] : null;
    const q = PL.players.find((x) => x.x19 === y && mine(x)) || (y === 2026 && !D.start ? PL.players.find((x) => mine(x) && x.status !== "roster" && x.ml && lgKey(x.ml[0]) === "AHL" && NA2.has(natOf(x)) && x.draft && x.draft[1] === 1 && decAge(x) < 20) : null);
    return q ? q.id : null;
  }
  function msLeague(p, age, signed) {
    const path = msPath(p), was = (p.ms || []).slice(-1)[0];
    if (path === "C" && p.draft && !signed && age < 23.5 && !(p.ml && YR() === 2026 && age < p.age + 0.5) && colGo(p)) return "NCAA";      // rule 20: a junior draftee committed to college goes there the season after his draft (colGo)
    if (p.dlg && age < 18.7 && !was) return LG_OF[p.dlg[0].split(",")[0]] || "CHL";                 // his draft year: where he really is
    if (was && lgKey(was[1]) === "AHL" && age >= 20) return "AHL";              // men don't go back down from the AHL
    if (path === "C") {
      if (!signed && age >= 19 && age < 23.5 && pathU(`ncaa|${p.id}`) < 0.3) return "NCAA";      // since 2025 CHL players may play NCAA hockey
      if (D.rv >= 13 && signed) { const k = ageNext(p) - p.age; return signed === 2 || (NA2.has(natOf(p)) ? age + k - 0.5 >= 20 : age + k - 0.795 >= 19) ? "AHL" : "CHL"; }      // rule 13: 20 by December 31; imports at 19 when the season starts
      return (age < 20 && signed !== 2) || (age < 21 && !signed) ? "CHL" : "AHL";
    }
    if (path === "N") { const late = p.dlg && ["USHL", "BCHL", "USHS"].includes(p.dlg[0]) && pathU(`late|${p.id}`) < 0.45, nt = p.dlg && p.dlg[0] === "NTDP" && was; return age < (nt ? 18 : late ? 19.6 : 18.6) ? "USHL" : !signed && age < 24.5 ? "NCAA" : "AHL"; }      // many USHL draftees play one more junior year before college; NTDP players go straight
    const m = p.s.slice(1, 11).reduce((a, v) => a + v, 0);
    return age < 19 ? (m > 15 ? "EUR" : "EJR") : !signed ? (m > 4 || age >= 22 ? "EUR" : "EUR2") : age < 22 ? (m > 4 ? "EUR" : "EUR2") : "AHL";       // unsigned men stay in Europe
  }
  // one season's line in a league: { lg, gp, g, a } or for goalies { lg, gp, w, l, otl, ga, sa, so }
  /* Leagues that share a set of numbers but not a level (David, Dec 23: a drafted Minnesota high-schooler should pile
     up points there, then score less in the USHL and college): points-a-game and season-length factors against the
     league whose numbers they use. A drafted Minnesota high-school forward scores about two points a game in a
     25-game season plus playoffs; the BCHL is a step below the USHL; the national team program about the USHL's
     level over a longer schedule mixing USHL, college and international games. [forward, defenceman, games] */
  const LG_LEVEL = { USHS: [2.3, 2.0, 28], "U.S. high school": [2.3, 2.0, 28], BCHL: [1.35, 1.3, 54], NTDP: [1.0, 1.0, 60], USNTDP: [1.0, 1.0, 60], "Czechia U20": [1.15, 1.1, 42], "Czech U20": [1.15, 1.1, 42] };
  function msLine(p, y, lg, m, share, seed, raw) {
    const k = MSL[lg] || MSL.EUR2, rnd = mulberry32(hash32(`ms|${seed}|${y}|${p.id}`)), z = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), age = p.age, lv = LG_LEVEL[raw] || null;
    const gp = Math.max(1, Math.round((lv ? lv[2] : k[5]) * share * Math.min(1, 0.86 + 0.08 * z())));
    if (p.grp === "G") {
      const sv = Math.min(0.94, Math.max(0.86, k[6] + 0.004 * (Math.log(1 + Math.max(0, m)) - 1.8) + 0.01 * Math.sqrt(30 / gp) * z())), sa = Math.round(gp * 29), ga = Math.round(sa * (1 - sv)), w = Math.max(0, Math.min(gp, Math.round(gp * (0.5 + 0.08 * z())))), otl = Math.round((gp - w) * 0.18);
      return { lg, gp, w, l: gp - w - otl, otl, ga, sa, so: Math.max(0, Math.round(gp * 0.06 + z())) };
    }
    const base = k[0] + k[1] * Math.log(1 + Math.max(0, m)) + k[2] * age + (p.grp === "D" ? k[3] : 0), fl = ({ CHL: [0.3, 0.15], USHL: [0.25, 0.12], EJR: [0.22, 0.1], NCAA: [0.15, 0.07] }[lg] || [0.06, 0.03])[p.grp === "D" ? 1 : 0], ppg = Math.max(fl, 0.3 * base, base + k[4] * z()) * (lv ? lv[p.grp === "D" ? 1 : 0] : 1), pts = Math.round(ppg * gp), g = Math.round(pts * (p.grp === "D" ? 0.25 : 0.42) * Math.max(0.5, 1 + 0.2 * z()));
    return { lg, gp, g: Math.min(pts, g), a: pts - Math.min(pts, g) };
  }
  const mTot = (p) => p.s.slice(1, 11).reduce((a, v) => a + (v || 0), 0);
  // this season's line so far, for a player outside the NHL in your game
  function msNow(X, p, signed, share0, m0) {
    if (p.status === "roster" || !p.s) return null;
    if (isX19(X, p, YR())) signed = 2;
    const share = share0 != null ? share0 : Math.max(0, Math.min(1, (X.pos > stopDays().length ? spanOf().last : stopDay(X.pos || 0)) / Math.max(1, spanOf().last))), mTot = (q) => (m0 != null ? m0 : q.s.slice(1, 11).reduce((a, v) => a + (v || 0), 0));
    if (YR() === 2026) {                          // the real line up to the day the game began, then drawn
      const r = !D.start && p.ml, lg = r ? LG_OF[r[0]] || "EUR2" : msLeague(p, p.age, signed), t0 = r ? null : p.dlg && LG_OF[p.dlg[0].split(",")[0]] === lg ? p.dlg[1] : clubFor(p, lg), raw = r ? String(r[0]) : String(t0 || "").split(",")[0].trim();
      const rest = r ? Math.max(0, 1 - (r[2] || 0) / (LG_LEVEL[raw] ? LG_LEVEL[raw][2] : (MSL[lg] || MSL.EUR2)[5])) : 1, x = msLine(p, YR(), lg, mTot(p), rest * share, X.seed || 1, raw);
      if (!r) return share > 0.02 ? { ...x, t: t0 } : null;
      if (p.grp === "G") return { t: `${r[0]}, ${r[1]}`, gp: r[2] + x.gp, w: r[3] + x.w, sv: r[4] ? ((r[4] * r[2] + 1000 * (1 - x.ga / Math.max(1, x.sa)) * x.gp) / Math.max(1, r[2] + x.gp) / 1000) : null, l: x.l, otl: x.otl, so: x.so, real: 1 };
      return { t: `${r[0]}, ${r[1]}`, gp: r[2] + x.gp, g: r[3] + x.g, a: r[4] + x.a, real: 1 };
    }
    if (share <= 0.02) return null;
    const lg = msLeague(p, p.age, signed), was = (p.ms || []).slice(-1)[0], wt = was && String(was[1] || "").replace(/, so far$/, ""), raw = wt ? wt.split(",")[0].trim() : "";
    // he keeps last season's club only if he's still in that same league: a high-schooler, BCHL or national-team-program player who moves to the USHL gets a USHL club (David, Dec 22)
    const t = wt && wt.includes(",") && lgKey(wt) === lg && !FEEDER.has(raw) ? wt : p.dlg && !was && LG_OF[p.dlg[0].split(",")[0]] === lg && p.age < 18.7 ? p.dlg[1] : clubFor(p, lg);
    return { ...msLine(p, YR(), lg, mTot(p), share, X.seed || 1, String(t || "").split(",")[0].trim()), t };
  }

  /* ---- The draft class ----
     Next summer's board, any time: the same 256 prospects the draft will use (made up, or the real 2027 names
     once Central Scouting's list is in), each with his chances, and where your picks are projected to fall.
     Before the lottery the order is projected from the standings (the lottery can move the 16 teams out of the
     playoffs). "Still there" plays the picks before yours 400 times the way the computer teams draft: close to
     the board, but not exactly by it. */
  function draftOdds(p) { const m = p.s.slice(1, 11).reduce((a, v) => a + (v || 0), 0), cv = spreadOf(m) * (p.spread || 1); return [beats(10, m, cv), beats(50, m, cv), beats(90, m, cv)]; }
  function stillThere(list, n, rounds = 400) {    // chance each of the first ranks is still on the board at pick n
    const k = Math.min(list.length, n + 40), hits = new Array(k).fill(0), rnd = mulberry32(hash32(`still|${n}|${list.length}`));
    for (let r = 0; r < rounds; r++) {
      const left = [...Array(k).keys()];
      for (let i = 1; i < n && left.length; i++) { let best = Infinity, b = 0; for (let j = 0; j < Math.min(14, left.length); j++) { const z = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), v = (left[j] + 1) * Math.exp(0.16 * z); if (v < best) { best = v; b = j; } } left.splice(b, 1); }
      left.forEach((x) => { hits[x] += 1; });
    }
    return hits.map((h) => h / rounds);
  }
  function gmDraft(c) {
    const { A, t, W, run } = c, sum = c.phase === "summer", after = sum && c.run && within(gmData(A), () => { try { const S = summerOf(A, c.run); return !!(S.draft.length && !S.draft.clock); } catch (e) { return false; } });
    const y1 = YR() + (after ? 2 : 1), names = D.teams.map((x) => x.team), board = boardOf(A, y1);
    // projected order: final-day standings this season (summer: the real order); next year's from projections
    let slot = {};
    if (sum && !after) { const d = c.run.R.detail; names.forEach((a, i) => { slot[a] = d.slot[i]; }); }
    else { const pts = (a, i) => (!after && run && run.R && run.R.pts ? run.R.pts[i] : projOf(team(a)) || team(a).pts || 90); names.map((a, i) => [a, pts(a, i)]).sort((x, y) => x[1] - y[1]).forEach(([a], k) => { slot[a] = k + 1; }); }
    const top = {}; D.picks.filter((r) => r.year === y1).forEach((r) => { const k = pickKey(r); if (!top[k] || r.prob > top[k].prob) top[k] = r; });
    const mine = Object.values(top).filter((r) => (W.pickOwner[pickKey(r)] || r.owner) === t).map((r) => ({ round: r.round, orig: r.original, no: 32 * (r.round - 1) + (slot[r.original] || 16) })).sort((a, b) => a.no - b.no);
    const firstMine = mine.find((x) => x.round <= 2), still = firstMine ? stillThere(board, firstMine.no) : null, nShow = gmv.dall ? board.length : 64;
    const row = (p, i) => { const [a, b, z] = draftOdds(p), at = mine.filter((x) => Math.abs(x.no - (i + 1)) <= 2).map((x) => `#${x.no}`), ch = still ? (i < still.length ? still[i] : 1) : null;
      const done0 = MID() ? PL.meta.season_share_played || 0 : 0, prog = c.phase === "season" ? Math.min(1, done0 + (1 - done0) * (c.pos > stopDays().length ? 1 : stopDay(c.pos) / Math.max(1, spanOf().last))) : 1, ln = p.real ? null : msNow(c.A, p, false, prog);
      return `<tr class="${at.length ? "me" : ""}"><td class="num">${i + 1}</td><td class="l"><b>${esc(p.name)}</b>${p.club ? ` <span class="muted small">${esc(p.club)}</span>` : ""}${p.ctry && !p.real ? ` <span class="muted small">${esc(CTRY[p.ctry] || p.ctry)}</span>` : ""}${(!ln || !ln.gp) && p.dlg ? `<br><span class="muted small">${esc(p.dlg[1])}</span>` : ""}${ln && ln.gp ? `<br><span class="muted small">${esc(ln.t)}: ${p.grp === "G" ? `${ln.gp} GP, ${ln.w != null ? `${ln.w} W, ` : ""}${ln.sv != null ? sv3x(ln.sv) : ""}` : `${ln.gp} GP, ${ln.g} G, ${ln.a} A, ${ln.g + ln.a} P`}${c.phase === "season" ? " so far" : ""}</span>` : ""}${commitOf(p) ? `<br><span class="muted small">${esc(commitOf(p))}</span>` : ""}</td><td>${posOf(p)}</td><td class="num">${fmt1(p.value != null ? p.value : 0)}</td><td class="num">${pctSmart(a)}</td><td class="num">${pctSmart(b)}</td><td class="num">${i < 32 ? pctSmart(z) : "–"}</td>${still ? `<td class="num">${ch == null ? "–" : ch >= 0.995 ? "✓" : ch <= 0.005 ? "–" : pct(ch)}</td>` : ""}</tr>`; };
    const value = (p) => p.s.slice(1).reduce((a, v, n) => a + (v + ((p.cs || [])[n + 1] || 0)) * Math.pow(0.9, n), 0);
    board.forEach((p) => { if (p.value == null) p.value = value(p); });
    const myTxt = mine.length ? mine.map((x) => `${roundName(x.round)}${x.orig !== t ? ` (from ${x.orig})` : ""}: about <b>#${x.no}</b>`).join(" · ") : "none";
    // the players near your pick who will likely be gone, and the pick where you'd be about 80% sure of each
    const at = {}, chAt = (k) => (at[k] = at[k] || stillThere(board, k, 300)), need = (i) => { for (let k = firstMine.no - 1; k >= 1; k--) if (chAt(k)[i] >= 0.8) return k; return 1; };
    const target = firstMine ? board.slice(0, firstMine.no - 1).map((p, i) => ({ p, i, ch: still[i] })).filter((x) => x.ch >= 0.03 && x.ch < 0.6).slice(-3).map((x) => ({ ...x, k: need(x.i) })) : [];
    return { html: `<h1>${y1} draft class</h1>
      <div class="card"><p class="small" style="margin-top:0"><b>Your picks:</b> ${myTxt}.</p>
      <p class="small">${sum && !after ? "The order is set (lottery done)." : `The order is projected from the standings${after ? " (next season's projections)" : ""}; the lottery decides the top picks among the 16 teams that miss the playoffs.`} Highlighted rows are near one of your picks.${firstMine ? ` "Still there" is the chance a player is on the board at your ${roundName(firstMine.round).toLowerCase()} pick (#${firstMine.no}), from 400 run-throughs of the picks before it, drafted the way the computer teams draft.` : ""}</p>
      ${target.length ? `<p class="small"><b>Want one who'll likely be gone by #${firstMine.no}?</b> To be about 80% sure of getting ${target.map((x) => `${esc(x.p.name)} (ranked #${x.i + 1}, ${pctSmart(x.ch)} still there now), you'd need about pick #${x.k}`).join("; ")}. <a href="#/gm/trades/find">Find a trade</a> · <a href="#/gm/team/future">Your picks</a></p>` : ""}
      ${D.cls && y1 === 2027 ? "" : `<p class="small muted" style="margin-bottom:0">${y1 === 2027 ? "Central Scouting's 2027 list isn't out yet (mid-January), so these prospects are made up: names and positions random, chances from how real picks at each rank turned out. The real names replace them in new games once the list is in." : "Made-up prospects: names and positions random, chances from how real picks at each rank turned out."}</p>`}</div>
      <div class="tablewrap stats"><table data-noenh><thead><tr><th>Rank</th><th class="l">Prospect <span class="muted">· this season</span></th><th>Pos</th><th title="Trade value">Value</th><th title="Chance of becoming a regular: 10+ point shares above a call-up in ten seasons">Regular</th><th title="Chance of a star career: 50+ in ten seasons">Star</th><th title="Chance of a superstar career: 90+ in ten seasons">Superstar</th>${still ? `<th title="Chance he's still on the board at your first pick">Still there</th>` : ""}</tr></thead><tbody>${board.slice(0, nShow).map(row).join("")}</tbody></table></div>
      <p><button class="more" data-gv="dall:${gmv.dall ? "" : "1"}">${gmv.dall ? "Show the top 64" : `Show all ${board.length}`}</button></p>` };
  }

  /* ---- The league ---- */
  function gmLeague(c, path) {
    const { A, t, W, run, pos } = c, tabs = [["stand", "Standings"], ["playoffs", "Playoffs"], ["teams", "Team stats"], ["leaders", "Player stats"]], sub = path[1] || "stand", T = c.z && c.z.T, names = D.teams.map((x) => x.team), ptsOf = (a) => (T ? 2 * T[a].w + T[a].otl : run ? run.pts[names.indexOf(a)] : 0);
    const head = `<h1>League</h1><div class="controls"><div class="seg wrap">${tabs.map(([k, l]) => `<a href="#/gm/league/${k}" class="${k === sub ? "on" : ""}">${l}</a>`).join("")}</div></div>`;
    if (!T) return { html: head + `<p class="small">This season was played before statistics were kept.</p>` };
    const tl = (a) => `<a href="#/gm/t/${a}">${esc(tname(a))}</a>`, order = (l) => l.slice().sort((x, y) => ptsOf(y) - ptsOf(x) || T[x].gp - T[y].gp || T[y].w - T[x].w);
    if (sub === "stand") {
      const odds = (a) => (c.over ? null : run ? run.odds[a] : team(a).playoff_prob);
      const tbl = (title, l) => `<h2>${title}</h2><div class="tablewrap"><table data-noenh><thead><tr><th class="l">Team</th><th>GP</th><th>W</th><th>L</th><th title="Overtime and shootout losses">OTL</th><th>Pts</th><th class="hide-sm" title="Goals for">GF</th><th class="hide-sm" title="Goals against">GA</th><th title="Goal difference">Diff</th><th class="hide-sm" title="Last ten games">L10</th>${c.over ? "" : `<th title="Chance to make the playoffs">Playoffs</th>`}</tr></thead><tbody>${l.map((a) => { const x = T[a]; return `<tr class="${a === t ? "me" : ""}"><td class="l"><span class="hide-sm">${tl(a)}</span><span class="show-sm"><a href="#/gm/t/${a}">${a}</a></span> ${dirTag(dirOf(a, a === t && (A.root || A).dir ? { win: 0.8, bal: 0.45, reb: 0.1 }[(A.root || A).dir] : odds(a) != null ? odds(a) : team(a).playoff_prob))}</td><td class="num">${x.gp}</td><td class="num">${x.w}</td><td class="num">${x.l}</td><td class="num">${x.otl}</td><td class="num"><b>${ptsOf(a)}</b></td><td class="num hide-sm">${x.gf}</td><td class="num hide-sm">${x.ga}</td><td class="num">${signed(x.gf - x.ga)}</td><td class="num hide-sm">${lastTen(x)}</td>${c.over ? "" : `<td class="num">${pctSmart(odds(a))}</td>`}</tr>`; }).join("")}</tbody></table></div>`;
      const wcv = () => [["E", "Eastern"], ["W", "Western"]].map(([k, l]) => { const ds = [...new Set(D.teams.filter((x) => x.conf === k).map((x) => x.div))].sort(), tops = ds.map((d) => order(D.teams.filter((x) => x.div === d).map((x) => x.team))), rest = order(tops.flatMap((x) => x.slice(3))); return `<h2 style="margin-bottom:4px">${l} Conference</h2>${ds.map((d, i) => tbl(`${DIV[d] || d}: top three`, tops[i].slice(0, 3)).replace("<h2>", "<h3>").replace("</h2>", "</h3>")).join("")}${tbl("Wild card", rest).replace("<h2>", "<h3>").replace("</h2>", "</h3>").replace(/(<tr class="[^"]*">(?:(?!<\/tr>).)*<\/tr>){2}/, (m) => m + `<tr class="cut"><td class="l small muted" colspan="12">Playoff line</td></tr>`)}`; }).join("");
      const body = gmv.stand === "all" ? tbl("League", order(names)) : gmv.stand === "wc" ? wcv() : [["E", "Eastern"], ["W", "Western"]].map(([k]) => [...new Set(D.teams.filter((x) => x.conf === k).map((x) => x.div))].sort().map((d) => tbl(`${DIV[d] || d} Division`, order(D.teams.filter((x) => x.div === d).map((x) => x.team)))).join("")).join("");
      return { html: `${head}<div class="controls">${segBtns("stand", gmv.stand, [["div", "By division"], ["wc", "Wild card"], ["all", "Whole league"]])}</div>${body}<p class="small muted">Top three in each division and two wild cards a conference make the playoffs.</p>` };
    }
    if (sub === "playoffs") {
      if (c.over) { const n = A.rev ? A.rev.po : 4; return { html: `${head}<div class="card">${bracketHtml(c, n) || `<p class="small">The bracket of this season wasn't kept.</p>`}${mySeries(c, n)}${n >= 4 ? `<p><b>${esc(tname(run.R.names[Object.keys(run.R.detail.outRound).find((k) => run.R.detail.outRound[k] === 5)]))} won the Stanley Cup.</b></p>${poLeaders(c)}` : `<p class="small"><a href="#/gm">Play the next round on the Home page.</a></p>`}</div>${n >= 4 || !A.rev ? "" : ""}${c.phase === "summer" ? lotteryHtml(c) : ""}` }; }
      const conf = (k) => { const ds = [...new Set(D.teams.filter((x) => x.conf === k).map((x) => x.div))].sort(), top = Object.fromEntries(ds.map((d) => [d, order(D.teams.filter((x) => x.div === d).map((x) => x.team))])), wc = order(ds.flatMap((d) => top[d].slice(3))).slice(0, 3), [d1, d2] = ptsOf(top[ds[0]][0]) >= ptsOf(top[ds[1]][0]) ? ds : [ds[1], ds[0]], pair = (a, b) => `<div class="bs">${[a, b].map((x) => `<div class="bt ${x === t ? "me" : ""}"><span>${x}</span><b>${ptsOf(x)}</b></div>`).join("")}</div>`; return `<h3>${k === "E" ? "Eastern" : "Western"} Conference</h3><div class="pairs">${pair(top[d1][0], wc[1])}${pair(top[d1][1], top[d1][2])}${pair(top[d2][0], wc[0])}${pair(top[d2][1], top[d2][2])}</div><p class="small muted">First team out: ${esc(tname(wc[2]))}, ${ptsOf(wc[2])} points.</p>`; };
      return { html: `${head}<div class="card"><h2 style="margin-top:0">If the playoffs started today</h2>${conf("E")}${conf("W")}</div>` };
    }
    if (sub === "teams") {
      const V = partsAll(A, W, pos), per = (a, f, d = 2) => (T[a].gp ? (f(T[a]) / T[a].gp).toFixed(d) : "–"), rows = order(names);
      return { html: `${head}<div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Team</th><th>Pts</th><th title="Goals for a game">GF/G</th><th title="Goals against a game">GA/G</th><th title="Power play">PP%</th><th title="Penalty kill">PK%</th><th title="Shots for a game">SF/G</th><th title="Shots against a game">SA/G</th><th title="Faceoffs won">FO%</th><th title="Lineup strength: the dressed players' goals per 82 games">Lineup</th><th title="Lineup strength against the start of the season, from this season's moves">Change</th><th title="Trade value of the ten best prospects">Prospects</th><th title="Trade value of draft picks owned">Picks</th><th title="Average age">Age</th>${injOn(A) ? `<th title="Games missed through injury by players on the roster">Games lost</th>` : ""}</tr></thead><tbody>${rows.map((a) => `<tr class="${a === t ? "me" : ""}"><td class="l sticky1">${tl(a)}</td><td class="num"><b>${ptsOf(a)}</b></td><td class="num">${per(a, (x) => x.gf)}</td><td class="num">${per(a, (x) => x.ga)}</td><td class="num">${T[a].ppo ? (100 * T[a].ppg / T[a].ppo).toFixed(1) : "–"}</td><td class="num">${T[a].pko ? (100 - 100 * T[a].pkg / T[a].pko).toFixed(1) : "–"}</td><td class="num">${per(a, (x) => x.sf, 1)}</td><td class="num">${per(a, (x) => x.sa, 1)}</td><td class="num">${T[a].fot ? pct(T[a].fow / T[a].fot, 1) : "–"}</td><td class="num">${sgn(V.tot[a])}</td><td class="num">${W.delta[a] ? sgn(W.delta[a]) : "–"}</td><td class="num">${fmt1(V.pros[a])}</td><td class="num">${fmt1(V.picks[a])}</td><td class="num">${fmt1(V.age[a])}</td>${injOn(A) ? `<td class="num">${T[a].mgl || 0}</td>` : ""}</tr>`).join("")}</tbody></table></div><p class="small muted">Tap a column to sort, or a team for its lines and players.</p>` };
    }
    const po = poOn(c) && psNow(c) === "po", S = po ? poStats(c) : c.z.S, tm = (p) => W.teamOf[p.id] || p.team, gk = gmv.lead === "goal", l = Object.entries(S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.q.gp && (x.p.grp === "G") === gk && (gmv.lead !== "D" || x.p.grp === "D") && (gmv.lead !== "mine" || tm(x.p) === t)), f = gk ? (x) => x.q.w : (x) => x.q.g + x.q.a + x.q.g / 1000;
    const minG = gk ? Math.max(...l.map((x) => x.q.gp), 1) * 0.35 : 0, lst = l.filter((x) => x.q.gp >= minG).sort((a, b) => f(b) - f(a)).slice(0, 60);
    const nm = (x) => `<td class="l sticky1"><div class="teamcell"><b>${gmp(x.p)}</b><span>${posOf(x.p)} · ${tm(x.p) || "unsigned"}</span></div></td>`, cls = (x) => `class="click${tm(x.p) === t ? " me" : ""}" data-gp="${x.p.id}"`;
    return { html: `${head}${poBar(c)}<div class="controls">${segBtns("lead", gmv.lead, [["pts", "Skaters"], ["D", "Defence"], ["goal", "Goalies"], ["mine", "Yours"]])}</div><div class="tablewrap stats"><table>${gk ? `<thead><tr><th class="l sticky1">Player</th><th>GP</th><th>W</th><th>L</th><th title="Overtime and shootout losses">OTL</th><th title="Save percentage">Sv%</th><th title="Goals against a game">GAA</th><th title="Shutouts">SO</th></tr></thead><tbody>${lst.map((x) => `<tr ${cls(x)}>${nm(x)}<td class="num">${x.q.gp}</td><td class="num"><b>${x.q.w}</b></td><td class="num">${x.q.l}</td><td class="num">${x.q.otl}</td><td class="num">${svOf(x.q)}</td><td class="num">${(x.q.ga / x.q.gp).toFixed(2)}</td><td class="num">${x.q.so}</td></tr>`).join("")}` : `<thead><tr><th class="l sticky1">Player</th><th>GP</th><th>G</th><th>A</th><th>Pts</th><th title="Plus-minus">+/−</th><th title="Power-play points">PPP</th><th title="Shots on goal">SOG</th><th title="Faceoffs won, of 20 or more taken">FO%</th><th title="Minutes a game">Min</th></tr></thead><tbody>${lst.map((x) => `<tr ${cls(x)}>${nm(x)}<td class="num">${x.q.gp}</td><td class="num">${x.q.g}</td><td class="num">${x.q.a}</td><td class="num"><b>${x.q.g + x.q.a}</b></td><td class="num">${signed(x.q.pm)}</td><td class="num">${x.q.ppp}</td><td class="num">${x.q.sog}</td><td class="num">${x.q.fot >= 20 ? pct(x.q.fow / x.q.fot, 1) : "–"}</td><td class="num">${(x.q.toi / x.q.gp).toFixed(1)}</td></tr>`).join("")}`}</tbody></table></div><p class="small muted">Tap a column to sort. ${MID() ? "Real statistics up to the day your game began, then your game's." : "All from your game."}</p>` };
  }

  /* ---- Another team ---- */
  function nextCapCard(c, a) {                      // who they're ready to move
    const l = inTrade(c, () => [...blockOf(c).values()].filter((x) => x.a === a).map((x) => `<li>${gmp(x.p)} (${posOf(x.p)}, ${contractText(x.p)}): ${x.w}</li>`)); return l.length ? `<div class="card"><h2 style="margin-top:0">On their trade block</h2><ul class="alist small">${l.join("")}</ul></div>` : "";
  }
  function gmOther(c, path) {
    const a = (path[1] || "").toUpperCase(), x = team(a); if (!x) return { html: `<p>Team not found. <a href="#/gm/league">Back to the league</a></p>` };
    if (a === c.t) return gmTeam(c, ["team", "lines"]);
    if (isNext(c)) return { html: `<a class="back" href="#/gm/league">← League</a><h1>${esc(x.name)}</h1>${viewBar(c)}${nextView(c, (z) => { const V = partsAll(z.A, z.W, 0); return `<div class="stats tight">${stat("Lineup strength", ordinal(V.rank[a].all), "of 32 teams")}${stat("Cap room", money(teamCap(a).space), gmLabel())}${stat("Direction", MODES[modeAt(team(a).playoff_prob)].label, "by next season's roster")}</div><p class="small"><a href="#/gmtrade?a=${c.t}&b=${a}">Build a trade with them</a></p><div class="card"><h2 style="margin-top:0">Lines for ${gmLabel()} as it stands</h2>${linesMini(V.L[a])}</div>${rosterTables(z, a)}`; })}` };
    const { W, pos, run } = c, T = c.z && c.z.T[a], V = partsAll(c.A, W, pos), odds = run ? (c.over ? null : run.odds[a]) : x.playoff_prob, W0 = gmWorld({ moves: [] }), all = allMoves(c), tr = all.map((m, k) => ({ m, k })).filter((z) => z.m.type === "trade" && (z.m.a === a || z.m.b === a)), weak = PARTS.filter(([k]) => k !== "c" && k !== "g2").sort((p, q) => V.rank[a][q[0]] - V.rank[a][p[0]])[0], strong = PARTS.filter(([k]) => k !== "c" && k !== "g2").sort((p, q) => V.rank[a][p[0]] - V.rank[a][q[0]])[0];
    return { html: `<a class="back" href="#/gm/league">← League</a><h1>${esc(x.name)}</h1>${viewBar(c)}
      <div class="stats tight">${T && T.gp ? stat("Record", recOf(T), `${2 * T.w + T.otl} points · last ${T.res.length >= 10 ? "ten" : T.res.length} ${lastTen(T)}`) : ""}${odds != null ? stat("Playoff chances", pctSmart(odds), MODES[modeAt(odds)].label) : ""}${((d) => stat("Direction", esc(d.label), d.why))(dirOf(a, odds != null ? odds : x.playoff_prob))}${stripOf(c, a)}${stat("Lineup strength", ordinal(V.rank[a].all), "of 32 teams")}</div>
      <p class="small">Best part: ${strong[1].toLowerCase()} (${ordinal(V.rank[a][strong[0]])}). Weakest: ${weak[1].toLowerCase()} (${ordinal(V.rank[a][weak[0]])}). Prospects ${ordinal(V.rank[a].pros)}, picks ${ordinal(V.rank[a].picks)}.${c.over && c.phase !== "summer" ? "" : ` <a href="#/gmtrade?a=${c.t}&b=${a}">Build a trade with them</a>`}</p>
      ${tr.length ? `<div class="card"><h2 style="margin-top:0">Their lines ${MID() ? "when your game began" : "on opening day"}, and now</h2>${beforeAfter(c, a, W0, W)}</div><div class="card"><h2 style="margin-top:0">Their trades this season</h2>${tr.reverse().map(({ m, k }) => `<div class="offer small">${m.date ? aiText(m) : `<b>With ${m.a === a ? esc(tname(m.b)) : esc(tname(m.a))}:</b> got ${(m.a === a ? m.gb : m.ga).map((z) => codeText(z, m.a === a ? m.b : m.a, m.ret)).join(", ")} for ${(m.a === a ? m.ga : m.gb).map((z) => codeText(z, a, m.ret)).join(", ")}`}<details class="tableview" data-ba="${k}"><summary>Lines before and after</summary><div class="ba"></div></details></div>`).join("")}</div>` : `<div class="card"><h2 style="margin-top:0">Lines</h2>${linesMini(V.L[a])}</div>`}
      ${((l) => (l.length ? `<div class="card small"><b>Sent to the minors</b> to stay within the 23-man limit: ${l.map((m) => `${gmp(PBY[m.p])} (${m.date ? m.date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" }) : gmDate(m.day).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" })})`).join(", ")}.</div>` : ""))(all.filter((m) => m.ai && m.type === "down" && m.t === a && PBY[m.p]))}
      ${hurtOn(c, a).length ? `<div class="card small"><b>Hurt:</b> ${hurtList(c, hurtOn(c, a))}</div>` : ""}
      ${T && T.res.length ? `<div class="card"><h2 style="margin-top:0">Last games</h2>${gamesList(T, 8)}</div>` : ""}
      ${rosterTables(c, a)}${c.phase === "season" ? nextCapCard(c, a) : ""}
      ${((h) => (h ? `<details class="tableview"><summary>Their prospects' stats</summary>${h}</details>` : ""))(prospectStats(c, a))}` };
  }

  /* ---- A player, in your game ---- */
  function gmPlayer(c, path) {
    const id = +path[1], p = PBY[id], back = `<a class="back" href="javascript:history.back()">← Back</a>`;
    if (!p && c.phase === "summer" && !c.nx) { let ok = false, wr = null; const h = nextView(c, (x) => { try { const r = gmPlayer({ ...x, nx: 1 }, path); ok = !!PBY[id]; wr = r.wire; return r.html; } catch (e) { return ""; } }); if (ok) return { html: h, wire: () => within(summerBundle(c.A), () => wr && wr()) }; }      // this summer's draftees and signings live in next season's data
    if (!p) return { html: `${back}<p>He's no longer in the league in your game.</p>` };
    const { W, t, A } = c, a = W.teamOf[id] || p.team, q = c.z && c.z.S[id], sg = W.signed[id], r = W.retained[id], aav = sg ? sg.aav : p.aav, left = seasonsAfter(p), mine = a === t, live = c.phase === "season";
    const own = (p.hs || []).flatMap((h) => { const g = p.grp === "G", x = g ? [h[2], h[3], h[6], h[7], null, null, h[8]] : h.slice(2, 6); if (g) x.sv = (h[4] / 1000).toFixed(3).replace(/^0/, ""); const sp = (p.hsx || {})[h[0]] || []; return [{ y: h[0], t: sp.length ? sp.map((r) => r[0]).join("/") : h[1] || "", rs: h[2] ? x : null, po: (g ? h[5] : h[6]) || null }].concat(sp.map((r) => ({ y: h[0], t: r[0], rs: r.slice(1), po: null, sub: 1 }))); });
    if (((q && q.gp) || (poOn(c) && (poStats(c)[id] || {}).gp)) && !(p.hs || []).some((h) => h[0] === YR())) { const o = poOn(c) ? poStats(c)[id] : null, g = p.grp === "G", ln = (z) => (g ? [z.gp, z.w, z.l, z.otl || 0, z.ga, z.sa, z.so] : [z.gp, z.g, z.a, z.pm]), sp = splitRows(c.z, id, a, g) || []; own.push({ y: YR(), t: `${sp.length ? sp.map((r) => r[0]).join("/") : a || ""}${c.over ? "" : ", so far"}`, rs: q && q.gp ? ln(q) : null, po: o && o.gp ? ln(o) : null }); sp.forEach((r) => own.push({ y: YR(), t: r[0], rs: r.slice(1), po: null, sub: 1 })); }
    const yrs = [0, 1, 2, 3, 4], vmax = Math.max(1, ...yrs.map((n) => p.s[n] || 0));
    return { html: `${back}<h1>${esc(p.name)}</h1><p class="lede">${posOf(p)}${p.hand ? `, ${handText(p)}` : ""} · age ${Math.floor(p.age)} · ${a && team(a) ? `<a href="#/gm/t/${a}">${esc(tname(a))}</a>` : "unsigned"}${p.status === "prospect" ? " (prospect)" : p.farm ? " (minors)" : ""}${p.draft && p.draft[0] ? ` · drafted ${p.draft[0]}, #${p.draft[2]}${p.draft[3] ? ` by ${p.draft[3]}` : ""}` : ""}${p.made ? " · made-up player" : ""}</p>
      <div class="stats tight">${q && q.gp ? (p.grp === "G" ? stat("This season", `${q.w}-${q.l}-${q.otl}`, `${svOf(q)} save %, ${(q.ga / q.gp).toFixed(2)} GAA, ${q.so} shutouts`) : stat("This season", `${q.g + q.a} pts`, `${q.g} G, ${q.a} A in ${q.gp} games, ${signed(q.pm)}${q.fot >= 20 ? `, ${pct(q.fow / q.fot, 1)} on faceoffs (${q.fot})` : ""}`)) : ""}${stat("Trade value", fmt1(p.value), pickEquiv(p.value).replace("About the same as", "like"))}${p.rp != null ? stat("On the ice", sgn(rpLive(p)), trend(c, p) ? `goals per 82 games, ${trend(c, p)} this season` : "goals per 82 games") : p.status === "prospect" ? stat("If he played now", sgn(kidRp(p)), "goals per 82 games") : ""}${poOn(c) && poStats(c)[id] ? (() => { const z = poStats(c)[id]; return p.grp === "G" ? stat("Playoffs", `${z.w}-${z.l}`, `${svOf(z)} save %, ${(z.ga / z.gp).toFixed(2)} GAA`) : stat("Playoffs", `${z.g + z.a} pts`, `${z.g} G, ${z.a} A in ${z.gp} games`); })() : ""}${stat("Contract", aav != null ? money(aav * (r ? 1 - r.pct / 100 : 1)) : "–", sg ? `signed through ${YR() + sg.y}` : p.exp ? `through ${p.exp}${p.ext ? `, then ${money(p.ext[0])} through ${p.ext[2]}` : ""}${p.fa && !p.ext ? `, then ${p.fa}` : ""}` : p.status === "prospect" ? "not signed yet" : "length unknown")}</div>
      ${c.nx ? `<p class="small muted">Drafted this summer: he joins your prospects for ${seasonLabel(YR())}.</p>` : playerActs(c, p, a, mine, sg)}<p class="btnrow" style="margin:4px 0 10px">${mine ? "" : `<button class="more" data-watch="${p.id}">${(c.g.watch || []).includes(p.id) ? "★ On your watch list" : "☆ Add to your watch list"}</button> `}${cmpBtn(p, true)}</p>
      ${profileCard(p)}${D.rv >= 16 && p.aav != null && p.status !== "prospect" && !p.elc ? `<div class="card small" style="margin-top:0">${clauseLine(p, A) || `<b>Trade protection:</b> none${clEligible(p) ? "" : " (a player can only have a clause once he could be an unrestricted free agent: 27 by July 1, or seven seasons)"}.`}</div>` : ""}
      ${ntOf(p) ? `<div class="card small"><b>No trades until the summer of ${p.ntu}:</b> his team matched an offer sheet for him, and a team that matches can't trade the player for a year.</div>` : ""}${similarCard(p, true, (q) => c.W.teamOf[q.id] || q.team)}
      ${injOn(A) && c.pos > 0 ? (() => { const d = c.over ? spanOf().last + 1 : stopDay(c.pos), l = hurtOf(A, p).filter((x) => x[0] < d), h = hurtNow(c, p); return `<div class="card small"><b>${h ? `Hurt: ${esc(injName(A, p, h))}, ${backText(h)}.` : "Healthy."}</b>${l.length ? ` Injuries this season: ${l.map((x) => `${esc(injName(A, p, x))}, ${dayText(gmDate(x[0]))}${x[1] <= d ? ` to ${dayText(gmDate(x[1]))}` : " on"}`).join("; ")}.` : " No injuries this season."}</div>`; })() : ""}
      ${scoutCard(c, p) || vhCard(c, p)}
      <div class="card"><h2 style="margin-top:0">Projection</h2>${yrs.map((n) => `<div class="nrow p5"><div>${seasonLabel(YR() + n)}${n === 0 && MID() ? " (rest)" : ""}</div><span class="nbar"><i style="width:${Math.round(100 * (p.s[n] || 0) / vmax)}%"></i></span><div class="num">${fmt1(p.s[n] || 0)}</div></div>`).join("")}<p class="small muted" style="margin-bottom:0">Point shares above a call-up. Each summer in your game his age and the season he's had move this.</p>${p.dv != null && (p.fm || p.da != null) ? `<p class="small" style="margin-bottom:0"><b>Last summer:</b> ${p.da != null ? `${sgn(p.da)} a season from age, ` : ""}${sgn(p.dv)} from how he's developing${p.fm ? ` (${formText(p)})` : ""}.</p>` : ""}</div>
      <div id="career" data-id="${id}"></div>
` , wire: () => { putCareer(p, own, msRows(c, p)); if (c.phase === "summer") wireSummer(c); } };
  }
  /* AHL games this season: the real ones up to the day your game began (for prospects and young players), then the
     days your game has him in the minors: from the start for a man who opens there, between a send-down and a
     call-up, for your team's moves and the other teams' alike. Drawn from how players at his level score in the AHL;
     for show. Null when he hasn't been in the minors. */
  function ahlNow(c, p) {
    if (!p || p.grp == null || !p.s || c.phase === "next") return null;
    const signed = isX19(c.A, p, YR()) ? 2 : p.aav != null || !!(c.A.sgn || {})[p.id], lg = p.status === "prospect" ? (p.ml && !D.start && YR() === 2026 ? lgKey(p.ml[0]) : msLeague(p, p.age, signed)) : "AHL";
    if (lg !== "AHL" || ((c.W.down || {})[p.id] || {}).jr) return null;
    const ev = (c._mv = c._mv || allMoves(c)).filter((m) => m.p === p.id && (m.type === "up" || m.type === "down" || (m.type === "sign" && m.el))).map((m) => [m.day != null ? m.day : m.at ? stopDay(m.at) : 0, m.type === "down"]).sort((a, b) => a[0] - b[0]);
    const last = spanOf().last, end = c.phase === "season" ? Math.min(stopDay(c.pos), last) : last;
    let inMin = p.status === "prospect" || !!p.farm, at = 0, days = 0;
    ev.forEach(([d, down]) => { if (d > end) return; if (inMin) days += Math.max(0, d - at); inMin = down; at = d; });
    if (inMin) days += Math.max(0, end - at);
    const played = MID() ? PL.meta.season_share_played || 0 : 0, share = (days / Math.max(1, last)) * (1 - played), r = YR() === 2026 && !D.start && p.ml && lgKey(p.ml[0]) === "AHL" ? p.ml : null;
    if (!r && share < 0.01) return null;
    const x = share >= 0.01 ? msLine(p, YR(), "AHL", mTot(p), share, c.A.seed || 1) : { gp: 0, g: 0, a: 0, w: 0, l: 0, otl: 0, ga: 0, sa: 0, so: 0 }, club = r ? `AHL, ${r[1]}` : withClub("AHL", c.W.teamOf[p.id] || p.team);
    if (p.grp === "G") return { t: club, gp: (r ? r[2] : 0) + x.gp, w: (r ? r[3] : 0) + (x.w || 0), l: x.l || 0, otl: x.otl || 0, so: x.so || 0, sv: r && r[4] ? (r[4] * r[2] + 1000 * (x.sa ? 1 - x.ga / x.sa : 0.9) * x.gp) / Math.max(1, r[2] + x.gp) / 1000 : x.sa ? 1 - x.ga / x.sa : null };
    return { t: club, gp: (r ? r[2] : 0) + x.gp, g: (r ? r[3] : 0) + x.g, a: (r ? r[4] : 0) + x.a };
  }
  // a player's seasons outside the NHL in your game (stored each summer), and this one so far
  function msRows(c, p) {
    const g = p.grp === "G", row = (r) => (g ? Object.assign([r[2], r[3], r[4], r[5], r[6], r[7], r[8]], r[9] != null && r[6] == null ? { sv: (r[9] / 1000).toFixed(3).replace(/^0/, "") } : {}) : [r[2], r[3], r[4], null]);
    const out = (p.ms || (p.dl ? [p.dl] : [])).map((r) => ({ y: r[0], t: r[1], rs: row(r), po: null }));
    const ah = c.phase === "season" || c.phase === "playoffs" ? ahlNow(c, p) : null;
    if (ah && ah.gp) out.push({ y: YR(), t: `${ah.t}${c.phase === "season" ? ", so far" : ""}`, rs: g ? Object.assign([ah.gp, ah.w, ah.l, ah.otl, null, null, ah.so], ah.sv != null ? { sv: ah.sv.toFixed(3).replace(/^0/, "") } : {}) : [ah.gp, ah.g, ah.a, null], po: null });
    else if ((c.phase === "season" && p.status !== "roster" && !onTeam(c.W, p) || (c.phase === "season" && isFarm(c.W, p))) && !(YR() === 2026 && !D.start && !p.ml)) {     // without his real line so far, the real row stays
      const x = msNow(c.A, p, p.aav != null || !!p.sgd || !!(c.A.sgn || {})[p.id]); if (x && x.gp) out.push({ y: YR(), t: `${withClub(x.t, c.W.teamOf[p.id] || p.team)}, so far`, rs: g ? Object.assign([x.gp, x.w, x.l, x.otl, x.ga != null ? x.ga : null, x.sa != null ? x.sa : null, x.so], x.sv != null ? { sv: x.sv.toFixed(3).replace(/^0/, "") } : {}) : [x.gp, x.g, x.a, null], po: null });
    }
    return out;
  }
  /* A prospect's report, from the numbers the game keeps on him: his chances (how real players at his level
     turned out), when he should be ready, how high he could go, how he compares with what his draft slot
     usually gives, and how his outlook has moved since he joined your game. */
  // his trade value at the start of each season of your game, the summer's value counted for the next season (games
  // from before December 24, 2026 kept it only for young players), with a bar for each season and what moved it last summer
  function vhCard(c, p) {
    const vh = (p.vh || []).concat([[YR() + (c.phase === "summer" ? 1 : 0), Math.round(p.value * 10) / 10]]).filter((x, i, l) => Number.isFinite(x[1]) && l.findIndex((y) => y[0] === x[0]) === i);
    if (vh.length < 2) return "";
    const mx = Math.max(1, ...vh.map((x) => Math.abs(x[1]))), d = vh[vh.length - 1][1] - vh[0][1];
    return `<div class="card small"><b>Trade value in your game</b> <span class="${d > 0.05 ? "win" : d < -0.05 ? "loss" : "muted"}">${d > 0 ? "+" : ""}${fmt1(d)} since ${seasonLabel(vh[0][0])}</span>
      <div class="vhbars">${vh.map(([y, v], i) => `<div title="${seasonLabel(y)}: ${fmt1(v)}"><span><i class="${v < 0 ? "neg" : ""}" style="height:${Math.max(3, Math.abs(v) / mx * 100)}%"></i></span><b>${fmt1(v)}</b><em>${seasonLabel(y).replace(/^20/, "")}</em></div>`).join("")}</div>
      ${p.fm ? `<div class="muted">Last summer: ${esc(formText(p))}.</div>` : ""}</div>`;
  }
  function scoutCard(c, p) {
    if (!p.s || p.grp == null) return "";
    const young = p.status === "prospect" || (p.cgp < 82 && p.age < 24) || isFarm(c.W, p); if (!young || p.age >= 26) return "";
    const m = mTot(p), [a, b, z] = m > 0 ? draftOdds(p) : [0, 0, 0], fut = p.s.slice(1, 11).map((v) => v || 0), peak = Math.max(0, ...fut), pk = fut.indexOf(peak) + 1, eta = fut.findIndex((v) => v >= READY[p.grp]) + 1;
    const no = p.draft && p.draft[2], kd = p.draft ? Math.max(0, YR() - p.draft[0]) : 0, usual = no ? slotSeries(Math.min(224, no)).s.slice(kd + 1, kd + 11).reduce((x, v) => x + v, 0) : null, ratio = usual ? m / Math.max(0.1, usual) : null;
    const signed = p.aav != null || !!p.sgd || !!(c.A.sgn || {})[p.id], inS = c.phase === "season", cur = inS && !onTeam(c.W, p) || (inS && isFarm(c.W, p)) ? msNow(c.A, p, signed, 1) : null, nextLg = p.status === "roster" && !isFarm(c.W, p) ? null : cur ? cur.t : LG_NAME[nextRule(() => msLeague(p, p.age + 1, isX19(c.A, p, YR() + 1) ? 2 : signed))], vh = (p.vh || []).concat([[YR() + (c.phase === "summer" ? 1 : 0), Math.round(p.value * 10) / 10]]).filter((x, i, l) => Number.isFinite(x[1]) && l.findIndex((y) => y[0] === x[0]) === i);
    const kind = p.spread >= 1.25 ? "A boom-or-bust prospect: the same average as others at his level, with a wider range." : p.spread && p.spread <= 0.75 ? "A safer prospect: a narrower range than others at his level." : "";
    const lvl = a >= 0.8 ? "very likely to make it" : a >= 0.55 ? "likely to make it" : a >= 0.3 ? "a fair chance to make it" : a >= 0.12 ? "a long shot" : "a very long shot";
    return `<div class="card"><h2 style="margin-top:0">Scouting report</h2>
      <p class="small" style="margin-top:0"><b>${p.name.split(" ").slice(-1)[0]} is ${lvl}</b>: ${pctSmart(a)} chance of a regular's career, ${pctSmart(b)} of a star's${no && no <= 40 ? `, ${pctSmart(z)} of a superstar's` : ""}. ${kind}</p>
      <ul class="alist small">${eta > 0 ? `<li><b>Ready:</b> ${seasonLabel(YR() + eta)}${eta <= 1 ? " (next season)" : ""}, at ${Math.floor(p.age) + eta}. The rule: a prospect is ready in the first season he projects to give at least ${fmt1(READY[p.grp])} point shares above a call-up (${p.grp === "G" ? "about three times a typical backup's share: a young goalie needs starts, so he's ready once he'd be more than a backup" : "a little under what a typical fourth-line forward or third-pair defenceman gives"}); ${D.rv >= 19 ? "below that he'd seldom beat out your regulars." : "below that he gains more from big minutes in junior, college or the minors than from sitting in the press box."}</li>` : `<li><b>Ready:</b> not within the projections' ten seasons at his current outlook (the bar is ${fmt1(READY[p.grp])} point shares above a call-up in a season).</li>`}
      ${((cmp2) => (cmp2 ? `<li><b>Against your lineup now:</b> ${cmp2}</li>` : ""))(((() => { if (p.grp == null || !c.W) return ""; const N = linesNow(c.A, c.W, c.pos), on = (p.grp === "G" ? N.L.G : p.grp === "D" ? N.L.D.flat() : N.L.F.flat()).filter(Boolean).map((id) => PBY[id]).filter((q) => q && q.id !== p.id); if (!on.length) return ""; const me = rpLive(p), worse = on.filter((q) => rpLive(q) < me).length, low = on.reduce((x, q) => (rpLive(q) < rpLive(x) ? q : x)); return `he's at ${sgn(me)} goals per 82 if he played today; your weakest dressed ${p.grp === "G" ? "goalie" : p.grp === "D" ? "defenceman" : "forward"} (${esc(low.name)}) is at ${sgn(rpLive(low))}. ${worse ? `He'd already be better than ${worse} of your ${on.length}.` : "He isn't better than any of them yet."}`; })()))}
      ${peak > 0.3 ? `<li><b>Best season projected:</b> ${fmt1(peak)} point shares above a call-up, in ${seasonLabel(YR() + pk)} (for scale: a top-line forward gives 6 to 9).</li>` : ""}
      ${ratio != null ? `<li><b>Against his draft slot (#${no}):</b> ${ratio >= 2 ? `well ahead: his outlook is about ${ratio >= 10 ? Math.round(ratio) : fmt1(ratio)} times what a #${no} pick usually becomes` : ratio >= 1.25 ? `ahead: his outlook is ${Math.round((ratio - 1) * 100)}% better than what a #${no} pick usually becomes` : ratio <= 0.8 ? `behind: ${Math.round((1 - ratio) * 100)}% below what a #${no} pick usually becomes` : `about what a #${no} pick usually becomes`}.</li>` : ""}
      ${vh.length > 1 ? `<li><b>How he's grown:</b> trade value ${vh.map(([y, v], i) => `${i ? (v > vh[i - 1][1] + 0.05 ? `<span class="win">▲</span> ` : v < vh[i - 1][1] - 0.05 ? `<span class="loss">▼</span> ` : "→ ") : ""}${fmt1(v)} <span class="muted">(${seasonLabel(y)})</span>`).join(" ")}.${p.fm ? ` Last summer: ${esc(formText(p))}.` : ""}</li>` : ""}
      ${nextLg ? `<li><b>Where he plays${inS ? "" : " next season"}:</b> ${esc(nextLg)}${!signed && p.status === "prospect" ? ` (unsigned: you hold his rights${p.draft ? "" : ""})` : ""}.</li>` : ""}</ul>
      <p class="small muted" style="margin-bottom:0">${p.made ? "He's made up for your game: his chances come from how real prospects at his level turned out. " : ""}${YR() > 2026 || p.made ? "Seasons outside the NHL in your game are drawn from how real prospects score at that outlook and age, so a rising prospect scores more; they're for show and don't change anything." : "This season's line starts from his real one."}</p></div>`;
  }
  /* Junior or the AHL for a player drafted out of Canadian junior who's under 20 by December 31 (see jrBound):
     on his page in the summer (next season) and on opening day; send-down buttons when he's on your team. */
  const JR_RULE = "Players drafted out of Canadian junior who aren't in the NHL go back to junior until they're 20 by December 31. Since 2026–27 each team can send one 19-year-old first-round pick a season to its AHL team instead.";
  function x19Card(c, p) {
    const sum = c.phase === "summer", fresh = c.phase === "season" && c.pos === 0 && !MID(), add = sum ? 1 : 0, y = YR() + add;
    if (!(sum || fresh) || !jrBound(p, add) || (c.W.teamOf[p.id] || p.team) !== c.t || (fresh && onTeam(c.W, p) && !isFarm(c.W, p))) return "";
    const u = x19Of(c, y), me = isX19(c.A, p, y), who = u && u !== p.id ? PBY[u] : null, signed = p.aav != null || !!p.sgd || !!(c.A.sgn || {})[p.id], last = esc(p.name.split(" ").slice(-1)[0]);
    const b = (l) => `<button class="linkbtn" data-x19="${p.id}" data-y="${y}">${l}</button>`, jr = `<b>He goes back to junior in ${seasonLabel(y)}</b>${sum ? " unless you put him on next season's team" : ""}`;
    const say = me ? `<b>He plays for your AHL team in ${seasonLabel(y)}</b>, as your 19-year-old exception. ${b("Send him back to junior instead")}` : !x19Ok(p, add) ? `${jr}: ${x19Why(p, add)}.` : who ? `${jr}: your exception for that season is ${gmp(who)}. ${b(`Use it on ${last} instead`)}` : `${jr}, or you make him your 19-year-old exception. ${b(`Play him in the AHL${signed ? "" : " (signs his entry-level deal)"}`)}`;
    return `<div class="card small"><h2 style="margin-top:0">Junior or the AHL</h2><p style="margin-top:0">${say}</p><p class="muted" style="margin-bottom:0">${JR_RULE}</p></div>`;
  }
  function downBtns(c, p) {
    if (!jrNow(c, p)) return `<button class="more" data-down="${p.id}">Send down to the minors</button>`;
    return `${x19Ok(p) && !x19Of(c, YR()) ? `<button class="more" data-down="${p.id}" data-how="ahl">Send to the AHL (19-year-old exception)</button>` : ""}<button class="more" data-down="${p.id}">Send back to junior</button>`;
  }
  function jrNote(c, p) {
    if (!jrNow(c, p)) return "";
    const u = x19Of(c, YR());
    return `He was drafted out of Canadian junior and isn't 20 by December 31, so if you send him down he goes back to junior, and you can't call him up again until his junior team's season ends (${jrWord(c.A, p)}). ${x19Ok(p) ? (u ? `Since 2026–27 a team can send one 19-year-old first-round pick a season to the AHL instead; yours this season is ${esc(PBY[u].name)}. ` : "Since 2026–27 a team can send one 19-year-old first-round pick a season to the AHL instead, where you can call him up any time: you haven't used yours this season. ") : `The 19-year-old exception doesn't fit him: ${x19Why(p)}. `}`;
  }
  // everything you can do about a player, on his page
  function playerActs(c, p, a, mine, sg) {
    const { t, A, g, W } = c, id = p.id, code = "p" + id, on = (g.blk || []).includes(id), btn = (h) => (h ? `<p class="btnrow">${h}</p>` : ""), asks = (sell, title) => `<div class="card"><h2 style="margin-top:0">${title}</h2><div data-asknow="${code}" ${sell ? 'data-sell="1"' : ""}><p class="small muted">Calling around…</p></div>${sell ? `<p class="small" style="margin-bottom:0"><a href="#/gm/trades/pack/${code}">Add more pieces and see what packages come back</a></p>` : ""}</div>`;
    if (c.phase === "playoffs") { const k = mine && poEdit(c) ? kidsOf(c).find((x) => x.p.id === id && ((x.m && x.m.po && !x.no) || x.soon)) : null; return k ? `<div class="card small">${k.no ? `<b>Playoffs:</b> ${k.no}.` : `<b>He can sign for the playoffs:</b> ${k.how}. <button class="linkbtn" data-up="${id}">Sign him</button>`}</div>` : ""; }
    if (c.phase === "season") {
      if (!a || !team(a)) return btn(p.status === "fa" && !sg ? `<a class="btn" href="#/gm/fa">Make an offer</a>` : "");
      const bl = inTrade(c, () => blockOf(c).get(id));
      if (!mine) return `${bl ? `<p class="small"><b>On their trade block:</b> ${bl.w}.</p>` : ""}${btn(`<a class="btn" href="#/gmtrade?a=${t}&b=${a}&gb=${code}">Build a trade for him</a>`)}${asks(0, "What you'd have to give up")}`;
      const here = onTeam(W, p), h = hurtNow(c, p), kid = (!here || isFarm(W, p)) && kidsOf(c).find((x) => x.p.id === id), x = extLine(c, p), left = seasonsAfter(p), b = p.aav != null && p.exp && here ? buried(c, p) : null;
      const rt = rightsOf(A, p);
      return `${x}${x19Card(c, p)}${rt ? `<div class="card small">${rt.say}${!rt.ok ? ` <button class="linkbtn" data-sgn="${id}">Sign him, stays in the minors</button>` : (A.sgn || {})[id] ? ` <button class="linkbtn" data-sgn="${id}">Undo</button>` : ""}</div>` : ""}${btn(`<a class="btn" href="#/gmtrade?a=${t}&ga=${code}">Build a trade</a> ${h ? "" : on ? `<button class="more" data-unblk="${id}">Take off the trade block</button>` : `<button class="more" data-blk="${id}">Put on the trade block</button>`} ${kid && !kid.no ? `<button class="more" data-up="${id}">${kid.m && kid.m.col ? "Sign him and call him up" : "Call up"} (${money(kid.cost)})</button>` : kid && kid.no ? `<span class="small muted">Can't be called up now: ${kid.no}.</span>` : ""}${here && !isFarm(W, p) && b ? downBtns(c, p) : ""}`)}${here && !isFarm(W, p) && b ? `<p class="small muted">${jrNote(c, p)}Sending him down takes ${money(b.off)} off your cap${claimOdds(c, p) ? `, but he has to pass waivers: about a ${Math.round(claimOdds(c, p) * 100)}% chance another team claims him for nothing` : claimOdds(c, p) === 0 && b.hit <= 4.5 ? "; he doesn't need waivers" : ""}.${left ? ` Buyouts open in the summer: his would cost ${money(buyoutOf(p, b.hit, left).hit)} a season for ${buyoutOf(p, b.hit, left).yrs} years.` : ""}</p>` : ""}${asks(1, "What you could get")}`;
    }
    // summer: where he stands for next season
    const S = summerOf(A, c.run), M = A.mkt || noMkt(), T = mktTeams(S, M), at = Object.keys(T).find((z) => T[z].ros.some((r) => r.p.id === id)), r = at && T[at].ros.find((z) => z.p.id === id), free = M.ids.includes(id) && !M.log.some((z) => z.p === id) && !at, exp = S.mineExp.includes(p), sys = (S.sys[t] || []).some((z) => z.id === id), y = r ? (M.log.find((z) => z.p === id) || {}).y || r.y || capYears(p, S) : 0;
    const line = r ? `<p class="small"><b>Next season:</b> ${at === t ? "on your team" : `with ${esc(tname(at))}`}, ${money(r.hit)}${y ? ` × ${y}` : ""}.</p>` : free ? `<p class="small"><b>Next season:</b> a free agent.</p>` : exp ? `<p class="small"><b>Next season:</b> his contract with you is up. ${S.test.has(id) ? "He wants to hear other offers first." : M.ids.length ? "" : `<a href="#/gm">Decide on the Home page.</a>`}</p>` : "", tk = exp ? talkOf(c, p, S) : null, talks = tk ? `<div class="card"><h2 style="margin-top:0">Contract talks</h2><div class="fa" style="border:0;padding:0"><div class="faname">${talkHtml(c, p, tk, S)}</div><div class="fabid wrap">${talkBtns(p, tk)}</div></div></div>` : "";
    if (free) return `${line}${btn(`<a class="btn" href="#/gm/fa">See free agents</a>`)}`;
    if (at === t) return `${line}${tk && !tk.done ? talks : ""}<div class="btnrow" style="margin:10px 0">${contractActs(c, S, M, r)}</div><p class="small muted">${buyRule(M)}</p>${asks(1, "What you could get")}`;
    const rt = sys || S.due.some((z) => z.id === id) ? rightsOf(A, p) : null;
    if (sys) return `${x19Card(c, p)}${rt ? `<div class="card small">${rt.say}${!rt.ok ? ` <button class="linkbtn" data-sgn="${id}">Sign him, stays in the minors</button>` : (A.sgn || {})[id] ? ` <button class="linkbtn" data-sgn="${id}">Undo</button>` : ""}</div>` : ""}${btn(`<button class="btn" data-elc="${id}" data-v="1">Put him on next season's team</button> <a class="more" style="text-decoration:none" href="#/gmtrade?a=${t}&ga=${code}">Build a trade</a>`)}${asks(1, "What you could get")}`;
    if (at || (a && team(a) && !exp && p.status === "prospect")) return `${line}${btn(`<a class="btn" href="#/gmtrade?a=${t}&b=${at || a}&gb=${code}">Build a trade for him</a>${sheetable(c, S, M, p) ? ` <a class="more" style="text-decoration:none" href="#/gm/fa/rfa">Make an offer sheet</a>` : ""}`)}${asks(0, "What you'd have to give up")}`;
    return line + talks;
  }

  /* ---- Moves and grades ---- */
  const KIND = { trade: "Trades", sign: "Signings", keep: "Re-signed", walk: "Let go", draft: "Draft picks", buyout: "Buyouts", dump: "Given away" };
  // everything you've done: the seasons before (kept with the game) and this one
  function allLedger(c) {
    const S = c.over && c.phase === "summer" ? summerOf(c.A, c.run) : null, cur = ledgerOf(c.A, c.run, S, c.A.mkt && c.A.mkt.done ? c.A.mkt : null);
    return (c.g.led || []).concat(cur).map((e) => { const age = YR() - e.y - (e.summer ? 1 : 0) + (e.summer && c.over && !hidden(c.A) ? 1 : 0); return { ...e, now: hindsight(e, age) }; });
  }
  function moveHtml(e) {
    const p = (l) => l.map((x) => `${esc(x.n)} <span class="muted">${fmt1(x.v)}${e.now ? ` → ${fmt1(pieceNow(x))}` : ""}</span>`).join(", ") || "nothing";
    const what = e.k === "trade" ? `<b>Trade with ${esc(tname(e.with))}</b><div class="small">Got ${p(e.get)}<br>Gave ${p(e.give)}</div>` : `<b>${{ sign: "Signed", keep: "Re-signed", walk: "Let go:", draft: "Drafted", buyout: "Bought out", dump: "Gave away" }[e.k]} ${esc(e.n)}</b><div class="small">${esc(e.txt || "")}${e.k === "draft" && e.now ? ` · worth ${fmt1(e.now.v)} now, ${fmt1(e.now.want)} expected from that slot` : ""}${(e.k === "sign" || e.k === "keep") && e.now ? ` · has ${e.now.v >= 0 ? "saved" : "cost"} ${fmt1(Math.abs(e.now.v))} in value against fair pay` : ""}</div>`;
    return `<div class="mv"><div class="mvg">${e.L === "–" ? `<span class="gr">–</span>` : badge(e.L)}${e.now ? `<span class="arrow">→</span>${badge(hindLetter(e, e.now))}` : ""}</div><div class="mvt">${what}<div class="small muted">${e.when}${e.k === "trade" ? ` · graded as a ${{ win: "win-now", bal: "balanced", reb: "rebuilding" }[e.mode]} team` : ""}</div></div></div>`;
  }
  /* Every move in the league: the summer before this season, this season so far, and this summer once it starts.
     Trades, free-agent signings, extensions, call-ups and men sent down, buyouts and offer sheets, newest first. */
  function leagueLog(c) {
    const { A, P, t } = c, nm = (id) => (PBY[id] ? `<a href="#/gm/p/${id}">${esc(PBY[id].name)}</a>` : esc((anyPlayer(+id) || {}).name || "a player no longer in the league")), deal = (aav, y) => `${money(aav)}${y ? `, ${y} year${y === 1 ? "" : "s"}` : ""}`;
    const tr = (m, why) => `${esc(tname(m.a))} get ${m.gb.map((x) => codeText(x, m.b, m.ret)).join(", ") || "nothing"} from ${esc(tname(m.b))} for ${m.ga.map((x) => codeText(x, m.a, m.ret)).join(", ") || "nothing"}${why || ""}`;
    const summer = (X, y, sn) => { const out = [], M = X.mkt;
      (X.sm || []).forEach((m) => {
        const when = m.d >= 0 ? `${MKT_DAYS[m.d]}, ${y}` : `June, ${y}`, d = m.d == null ? -1 : m.d;
        if (m.type === "trade") out.push({ sn, d, when, k: "trade", tm: [m.a, m.b], txt: tr(m) });
        else if (m.type === "buyout") out.push({ sn, d, when, k: "buyout", tm: [X.team], txt: `${esc(tname(X.team))} buy out ${nm(m.p)}: ${money(m.hit)} a year on the cap for ${m.yrs} years` });
        else if (m.type === "sheet") out.push({ sn, d, when, k: "sign", tm: [m.t || X.team, m.a], txt: `${esc(tname(m.t || X.team))} give ${nm(m.p)} an offer sheet (${deal(m.aav, m.y)}): ${m.ok ? `${esc(tname(m.a))} take the picks` : `${esc(tname(m.a))} match it`}` });
      });
      Object.entries(X.deal || {}).forEach(([id, x]) => { if (PBY[id] && x && x.aav && (X.resign || {})[id] === "keep") out.push({ sn, d: x.d == null ? -1 : x.d, when: x.d >= 0 ? `${MKT_DAYS[x.d]}, ${y}` : `June, ${y}`, k: "sign", tm: [X.team], txt: `${esc(tname(X.team))} re-sign ${nm(+id)}: ${deal(x.aav, x.y)}${x.cl && x.cl[0] ? ` (${clShort(x.cl)})` : ""}` }); });
      if (M) M.log.forEach((x) => { if (PBY[x.p]) out.push({ sn, d: x.d, when: `${MKT_DAYS[x.d] || "September 10"}, ${y}`, k: "sign", tm: [x.t], txt: `${esc(tname(x.t))} sign free agent ${nm(x.p)}: ${deal(x.aav, x.y)}` }); });
      return out;
    };
    const was = P && P.mkt ? within(gmData(P), () => summer(P, YR() + 1, 0)) : [];
    const season = allMoves(c).map((m) => {
      const d = m.day != null ? m.day : m.at ? stopDays()[m.at - 1] : -1, when = m.date ? dayText(m.date) : m.at ? dayText(gmDate(stopDays()[m.at - 1])) : MID() && YR() === 2026 ? "Before December" : "Opening day", tm = m.t || t;
      if (m.type === "trade") return { sn: 1, d, when, k: "trade", tm: [m.a, m.b], txt: tr(m, m.waiv ? " (a waiver claim)" : "") };
      if (m.type === "sign") return { sn: 1, d, when, k: "sign", tm: [tm], txt: `${esc(tname(tm))} sign ${nm(m.p)}${m.el ? " to his entry-level deal" : ""}: ${deal(m.aav, m.y)}` };
      if (m.type === "ext") return { sn: 1, d, when, k: "sign", tm: [tm], txt: `${esc(tname(tm))} extend ${nm(m.p)}: ${deal(m.aav, m.y)}${m.cl && m.cl[0] ? ` (${clShort(m.cl)})` : ""}` };
      if (m.type === "up") return { sn: 1, d, when, k: "roster", tm: [tm], txt: `${esc(tname(tm))} call up ${nm(m.p)}` };
      if (m.type === "down") return { sn: 1, d, when, k: "roster", tm: [tm], txt: `${esc(tname(tm))} send ${nm(m.p)} ${m.jr ? "back to junior" : m.x19 ? "to the AHL (19-year-old exception)" : "to the minors"}${m.ai ? " (23-man limit)" : ""}` };
      return null;
    }).filter(Boolean);
    const now = c.phase === "summer" ? summer(A, YR() + 1, 2) : [];
    return was.concat(season, now).sort((a, b) => b.sn - a.sn || b.d - a.d);
  }
  function leagueMovesHtml(c) {
    const l = leagueLog(c), k = gmv.lk || "all", tm = gmv.lt || "", f = l.filter((e) => (k === "all" || e.k === k) && (!tm || e.tm.includes(tm))), n = +(gmv.ln || 60), parts = [[0, `Summer ${YR()}`], [1, gmLabel()], [2, `Summer ${YR() + 1}`]];
    const teams = D.teams.map((x) => [x.team, x.name]).sort((a, b) => cmp(a[1], b[1]));
    return `<div class="controls">${segBtns("lk", k, [["all", "All"], ["trade", "Trades"], ["sign", "Signings"], ["roster", "Up and down"], ["buyout", "Buyouts"]])}${teamSel("lteam", teams, tm, "Every team")}</div>
      ${f.length ? parts.filter(([sn]) => f.some((e) => e.sn === sn)).map(([sn, h]) => { const x = f.filter((e) => e.sn === sn), shown = x.slice(0, n); return `<h2>${h} <span class="muted small">${x.length} move${x.length === 1 ? "" : "s"}</span></h2><div class="card"><ul class="alist small">${shown.map((e) => `<li><b>${esc(e.when)}:</b> ${e.txt}</li>`).join("")}</ul>${x.length > shown.length ? `<p style="margin-bottom:0"><button class="more" data-gv="ln:${n + 200}">Show more</button></p>` : ""}</div>`; }).join("") : `<p class="small">No moves of that kind${tm ? ` for ${esc(tname(tm))}` : ""} yet.</p>`}
      <p class="small muted">Other teams' re-signings of their own players aren't listed. The summer before ${gmLabel()} is shown when your game played it.</p>`;
  }
  function gmMoves(c) {
    if (gmv.mw === "league") return { html: `<h1>Moves</h1><div class="controls">${segBtns("mw", "league", [["mine", "Yours"], ["league", "Whole league"]])}</div>${leagueMovesHtml(c)}`, wire: () => { const el = document.getElementById("lteam"); if (el) el.onchange = () => { gmv.lt = el.value; renderGM(); }; } };
    const led = allLedger(c), { g, A, P } = c, f = gmv.mv, l = led.filter((e) => f === "all" || e.k === f || (f === "sign" && (e.k === "keep" || e.k === "walk"))).reverse(), graded = led.filter((e) => e.L !== "–"), gpa = graded.length ? graded.reduce((a, e) => a + scoreOf(e.L), 0) / graded.length : null, hs = led.filter((e) => e.now), gp2 = hs.length ? hs.reduce((a, e) => a + scoreOf(hindLetter(e, e.now)), 0) / hs.length : null;
    const years = [...new Set(l.map((e) => e.y))], fresh = !g.start && g.fz && FZ && c.live > FZ.when, when = (ts) => new Date(ts).toLocaleDateString([], { month: "long", day: "numeric" }), started = g.pos > 0 || g.moves.length > 0;
    const pend = c.phase === "season" ? A.moves.map((m, i) => ({ m, i })).filter(({ m }) => (m.at || 0) === c.pos) : [];
    return { html: `<h1>Moves</h1><div class="controls">${segBtns("mw", "mine", [["mine", "Yours"], ["league", "Whole league"]])}</div>${led.length ? `<div class="card"><div class="stats tight" style="margin:0">${stat("When you made them", gpa == null ? "–" : gradeOfScore(gpa), `${graded.length} graded move${graded.length === 1 ? "" : "s"}`)}${stat("Looking back", gp2 == null ? "–" : gradeOfScore(gp2), hs.length ? `${hs.length} move${hs.length === 1 ? "" : "s"} a season or more old` : "after a season has passed")}</div><p style="margin:10px 0 0"><a class="btn" href="#/gm/review">Full review of your run</a></p></div>` : `<div class="card"><p class="small" style="margin:0">No moves yet. Every trade, signing, draft pick and buyout will be listed here with a grade, and graded again a season later.</p></div>`}
      ${pend.length ? `<div class="card small"><b>Can still be undone:</b> ${pend.map(({ m, i }) => `${m.type === "trade" ? `trade with ${esc(tname(m.a === c.t ? m.b : m.a))}` : `${{ ext: "extending", up: "calling up", down: "sending down" }[m.type] || (m.el ? "calling up" : "signing")} ${esc((PBY[m.p] || {}).name || "")}`} <button class="linkbtn" data-undo="${i}">undo</button>`).join(" · ")}</div>` : ""}
      ${led.length ? `<div class="controls">${segBtns("mv", f, [["all", "All"], ["trade", "Trades"], ["sign", "Contracts"], ["draft", "Draft"]])}</div>${years.map((y) => `<h2>${seasonLabel(y)}${l.some((e) => e.y === y && e.summer) ? ` and summer ${y + 1}` : ""}</h2><div class="card">${l.filter((e) => e.y === y).map(moveHtml).join("")}</div>`).join("") || `<p class="small muted">None of these yet.</p>`}<p class="small muted">The first letter is the grade on the day, from your team's direction then. The second, once a season has passed, compares what each piece has given since plus what it's worth now. Numbers are trade value.</p>` : ""}
      ${(g.hist || []).length || (c.over && !hidden(A)) ? `<p class="small"><a href="#/gm/history">Season results, awards and records are under History</a></p>` : ""}
      <div class="card small"><b>Your game</b><br>${g.lost && !(FZ && FZ.unsaved) ? "This browser had cleared your game's saved data, so it was set up again from scratch. " : ""}${g.inj ? "Injuries are on. " : "Injuries are off. "}${A.pos === 0 && !g.more.length ? `<button class="linkbtn" id="injsw">Play ${g.inj ? "without" : "with"} injuries instead</button> ` : ""}${g.own ? `Owner goals are on. <button class="linkbtn" id="ownsw">Turn them off</button> ` : ""}${g.start ? "It runs on the league as it stood on opening night, " : "It runs on the site's data from "}${when(FZ && g.fz ? FZ.when : c.live)}${FZ && FZ.unsaved ? ". This browser won't store a copy of it (private browsing does this), so the game can change when the site updates" : " and won't change when the site updates"}.<p style="margin-bottom:0">${P ? `<button class="more" id="redo2">Go back to last summer</button> ` : ""}${c.phase === "season" && c.pos === 0 ? "" : `<button class="more" id="again">Play ${gmLabel()} again</button> `}${fresh && started && !g.more.length ? `<button class="more" id="rebase">Restart on today's data</button> ` : ""}<a class="more" style="text-decoration:none" href="#/gm/menu">Saved games</a> <a class="more" style="text-decoration:none" href="#/gm/menu/new">New game</a></p></div>`,
      wire: () => wireGame(c) };
  }
  // the buttons that rewind or restart the game
  function wireGame(c) {
    const { g, A, P } = c, on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; }, sure = (id, q, f) => { const el = document.getElementById(id); if (el) el.onclick = () => { if (el.dataset.sure) f(); else { el.dataset.sure = 1; el.textContent = q; } }; };
    const early = (X) => X.moves.filter((m) => (m.at || 0) === 0), dropRuns = (p) => { if (FZ) { Object.keys(FZ.runs).forEach((k) => { if (p == null || k.startsWith(p)) delete FZ.runs[k]; }); fzRuns(); } };
    const wipeSummer = (X) => { Object.assign(X, { resign: {}, mkt: null, played28: null, shed: [], dr: {}, sm: [], dpk: {}, fx: {}, pg: {}, shop: {}, elc: {}, deal: {}, talk: {}, rq: 0, osIn: null, osd: {}, sgn: {} }); if (X.tf) X.tf = 0; const b0 = gmData(X); if (b0) b0.PL.players.forEach((q) => { if (q.exg) { delete q.ext; delete q.exg; } }); delete X.dauto; delete X.dgo; delete X.prep; delete X.soff; delete X.rev; delete X.board; if (X.ln) X.ln = X.ln[0] ? { 0: X.ln[0] } : {}; };
    const wipe = () => { Object.assign(g, { pos: 0, seed: null, more: [], hist: [], led: [], snaps: [], gen: 3, off: g.off[0] ? { 0: g.off[0] } : {} }); wipeSummer(g); if (FZ) FZ.bs = {}; dropRuns(); }, go = () => { gmSave(g); location.hash = "#/gm"; renderGM(); window.scrollTo(0, 0); };
    sure("again", "Tap again: this season's results will be lost", () => {
      if (A.root) { A.moves = early(A); Object.assign(A, { pos: 0, seed: null, off: A.off[0] ? { 0: A.off[0] } : {} }); wipeSummer(A); dropRuns(A.pre); } else { g.moves = early(g); wipe(); }
      go();
    });
    sure("rebase", "Tap again to restart on today's data", () => {                                    // today's data: keep the moves from before the season that are still possible
      const ms = early(g); wipe(); g.off = {}; g.fz = null; g.lost = false; FZ = null; g.moves = []; g.b = 2;
      const gone = ms.filter((m) => { const W2 = gmWorld({ moves: g.moves }), ok = m.type === "sign" ? PBY[m.p] && (m.el || PBY[m.p].status === "fa") : m.type !== "trade" ? false : m.ga.every((x) => holds(W2, m.a, x)) && m.gb.every((x) => holds(W2, m.b, x)); if (ok) g.moves.push({ ...m, oid: undefined, gr: undefined }); return !ok; });
      if (g.moves.length) fzTake(g);
      go();
      if (gone.length) alertBox(`${gone.length} of your moves ${gone.length === 1 ? "isn't" : "aren't"} possible any more with today's rosters, so ${gone.length === 1 ? "it was" : "they were"} dropped.`);
    });
    on("ownsw", () => { g.own = 0; gmSave(g); renderGM(); });
    on("injsw", () => { g.inj = g.inj ? 0 : 1; gmSave(g); renderGM(); });
    on("redo2", () => { const pre = A.pre, n = A.n; if (P.keep) { g.led = P.keep.led; g.snaps = P.keep.snaps; if (P.keep.long) g.long = P.keep.long; delete P.keep; } g.more.pop(); g.hist = (g.hist || []).slice(0, n - 2); if (FZ) { delete FZ.bs[n]; dropRuns(pre); } go(); });
  }

  /* ---- The review ---- */
  const SCORE = { "A+": 4.3, A: 4, "B+": 3.3, B: 3, C: 2, D: 1, F: 0 }, scoreOf = (l) => SCORE[l], gradeOfScore = (x) => (x >= 4.15 ? "A+" : x >= 3.65 ? "A" : x >= 3.15 ? "B+" : x >= 2.5 ? "B" : x >= 1.5 ? "C" : x >= 0.6 ? "D" : "F");
  const seasonScore = (s) => Math.max(0, Math.min(4.3, 2.8 + (s.pts - s.xp) / 12 + [0, 0.3, 0.6, 0.9, 1.2, 1.7][s.r] - (s.r ? 0 : 0.2)));
  function passedOn(X) {                            // good offers you said no to, or let lapse
    return Object.values(X.off || {}).concat(Object.values(X.soff || {})).flatMap((o) => o.list || []).filter((o) => o.st !== "yes" && o.st !== "gone" && o.r[0] >= 0.08).sort((a, b) => b.r[0] - a.r[0]).slice(0, 2).map((o) => ({ L: letterOf(o.r[0]), from: o.from, get: o.get.map(codeName), give: o.give.map(codeName) }));
  }
  function fullSnap(c) { const s = snapOf(c.A, c.run), V = partsAll(c.A, c.run.W, stopDays().length); s.gap = gapsOf(V, c.t).slice(0, 2).map((x) => ({ l: x.label, r: x.rank, g: Math.round(x.gap * 10) / 10 })); s.pass = passedOn(c.A); s.mode = c.mode; const M = c.A.mkt; s.walk = s.walk.filter((w) => !(c.A.resign[w.id] === "keep" && !(M && M.ids.includes(w.id))) && !(M && M.log.some((x) => x.p === w.id && x.t === c.t)) && !(c.A.sm || []).some((m) => m.type === "trade" && m.ga.includes("p" + w.id))); return s; }
  function reviewOf(c) {
    const led = allLedger(c), snaps = (c.g.snaps || []).concat(c.over && !hidden(c.A) ? [fullSnap(c)] : []), good = [], bad = [], avg = (l) => (l.length ? l.reduce((a, x) => a + x, 0) / l.length : null), last = (e) => (e.now ? { r: e.now.r, L: hindLetter(e, e.now) } : { r: e.r, L: e.L });
    const names = (l) => l.map((x) => esc(x.n)).join(", ") || "nothing", list = (l) => (l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l[l.length - 1] : l[0] || "");
    const trades = led.filter((e) => e.k === "trade"), deals = led.filter((e) => e.k === "sign" || e.k === "keep"), picks = led.filter((e) => e.k === "draft"), size = (e) => Math.max(...e.get.concat(e.give).map((x) => Math.abs(x.v)), 1);
    const parts = [["Results", avg(snaps.map(seasonScore)), 0.4], ["Trades", trades.length ? trades.reduce((a, e) => a + scoreOf(last(e).L) * Math.sqrt(size(e)), 0) / trades.reduce((a, e) => a + Math.sqrt(size(e)), 0) : null, 0.2], ["Contracts", avg(deals.map((e) => scoreOf(last(e).L))), 0.15], ["Drafting", avg(picks.filter((e) => e.no <= 96).map((e) => scoreOf(last(e).L))), 0.1], ["Team value", snaps.length ? Math.max(0, Math.min(4.3, 3 + (snaps[0].vr0 - snaps[snaps.length - 1].vr1) / 8)) : null, 0.15]].filter(([, v]) => v != null);
    const total = parts.length ? parts.reduce((a, [, v, w]) => a + v * w, 0) / parts.reduce((a, [, , w]) => a + w, 0) : null;
    // what went well
    snaps.filter((s) => s.r === 5).forEach((s) => good.push([9, `You won the Stanley Cup in ${s.y + 1}.`]));
    snaps.filter((s) => s.r === 3 || s.r === 4).forEach((s) => good.push([5, `You reached ${s.r === 4 ? "the Stanley Cup Final" : "the conference final"} in ${s.y + 1}.`]));
    const dp = avg(snaps.map((s) => s.pts - s.xp)); if (dp != null && dp >= 4) good.push([4, `Your team beat its projection by ${Math.round(dp)} points${snaps.length > 1 ? " a season" : ""}.`]);
    trades.slice().sort((a, b) => last(b).r * Math.sqrt(size(b)) - last(a).r * Math.sqrt(size(a))).slice(0, 2).filter((e) => last(e).r >= 0.05 && (e.now || gradeR(packageValue(e.get.map((x) => x.v)), packageValue(e.give.map((x) => x.v))) >= -0.02)).forEach((e) => good.push([3 + last(e).r * 4, `${badge(last(e).L)} The ${e.when.replace("Summer", "summer")} trade with ${esc(tname(e.with))}: ${names(e.get)} for ${names(e.give)}.${e.now ? ` What you got has been worth ${fmt1(e.now.a)}, what you gave ${fmt1(e.now.b)}.` : ""}`]));
    const bd = deals.slice().sort((a, b) => last(b).r - last(a).r)[0]; if (bd && last(bd).r >= 0.12) good.push([2.5 + last(bd).r, `${badge(last(bd).L)} ${esc(bd.n)} at ${bd.txt} is your best contract: about ${Math.round(100 * last(bd).r)}% better than fair pay.`]);
    const bp = picks.slice().sort((a, b) => last(b).r - last(a).r)[0]; if (bp && last(bp).r >= 0.12) good.push([2.5 + last(bp).r, `${badge(last(bp).L)} ${esc(bp.n)}, taken ${bp.txt} in ${bp.y + 1}, ${bp.now ? `is worth ${fmt1(bp.now.v)}, against ${fmt1(bp.now.want)} expected from that slot` : "fell to you past his ranking"}.`]);
    if (snaps.length) { const a = snaps[0].vr0, b = snaps[snaps.length - 1].vr1; if (a - b >= 4) good.push([3.5, `Everything you own (players, prospects and picks) went from ${ordinal(a)} to ${ordinal(b)} in the league in trade value.`]); if (b - a >= 5) bad.push([3.2, `Everything you own (players, prospects and picks) slid from ${ordinal(a)} to ${ordinal(b)} in the league in trade value.${snaps.some((s) => s.r >= 3) ? " That's the price of the runs you made." : " You spent the future without a long playoff run to show for it."}`]); }
    // what could have gone better
    if (dp != null && dp <= -5) { const lk = avg(snaps.map((s) => s.pts - s.avg)); bad.push([3.5, `Your team fell ${Math.round(-dp)} points short of its projection${snaps.length > 1 ? " a season" : ""}.${lk <= -4 ? ` Most of that was luck: replayed ${c.run ? (4000).toLocaleString() : ""} times, the same team averages ${Math.round(-lk)} points more.` : ""}`]); }
    trades.slice().sort((a, b) => last(a).r * Math.sqrt(size(a)) - last(b).r * Math.sqrt(size(b))).slice(0, 2).filter((e) => last(e).r <= -0.1).forEach((e) => bad.push([3 - last(e).r * 4, `${badge(last(e).L)} The ${e.when.replace("Summer", "summer")} trade with ${esc(tname(e.with))}: ${names(e.get)} for ${names(e.give)}. ${e.now ? `What you gave has been worth ${fmt1(e.now.b)}, what you got ${fmt1(e.now.a)}.` : "You gave up more value than you got; ask for another piece before saying yes."}`]));
    const wd = deals.slice().sort((a, b) => last(a).r - last(b).r)[0]; if (wd && last(wd).r <= -0.15) bad.push([2.6 - last(wd).r, `${badge(last(wd).L)} ${esc(wd.n)} at ${wd.txt} costs about ${Math.round(-100 * last(wd).r)}% more than he gives. Asks fall about 10% a step for players nobody is chasing, so waiting a few days often pays.`]);
    snaps.forEach((s) => {
      const lost = (s.walk || []).filter((w) => w.gone !== 0); if (s.dlo != null && s.dlo <= 0.35 && lost.length) bad.push([3 + Math.min(2, lost.reduce((a, w) => a + w.v, 0) / 12), `At the ${s.y + 1} deadline you were at ${pctSmart(s.dlo)} to make the playoffs and kept ${list(lost.slice(0, 3).map((w) => `${esc(w.n)}`))}, who could leave for nothing that summer. Contenders would have paid about ${fmt1(lost.slice(0, 3).reduce((a, w) => a + w.v, 0))} in trade value for them.`]);
      const gp = (s.gap || []).find((x) => x.r >= 24 && x.g >= 6); if (gp && s.dlo != null && s.dlo >= 0.3) bad.push([2.8 + gp.g / 15, `${gp.l} ranked ${ordinal(gp.r)} in ${seasonLabel(s.y)} and never got fixed. A top-ten one would have been worth about ${Math.round(gp.g / 3)} more points.`]);
      if (s.mode === "win" && s.room >= 8) bad.push([2.4, `You finished ${seasonLabel(s.y)} with ${money(s.room)} of cap room unused while trying to win.`]);
      if (s.fx <= -3) bad.push([2.7, `Your lines in ${seasonLabel(s.y)} cost about ${fmt1(-s.fx)} goals per 82 games against the coach's.`]);
      (s.pass || []).slice(0, 1).forEach((o) => { if (SCORE[o.L] >= 4) bad.push([2.3, `In ${seasonLabel(s.y)} you passed on an ${o.L} offer from ${esc(tname(o.from))}: ${o.get.map(esc).join(", ")} for ${o.give.map(esc).join(", ")}.`]); });
      if (s.ipt != null && s.ipt <= -2) bad.push([2.6, `Injuries cost you about ${-s.ipt} points in ${seasonLabel(s.y)}: your players missed ${s.mgl} games, ${ordinal(s.mgr)} most in the league. That's luck, but a better 13th forward, seventh defenceman and backup goalie soften it.`]);
      if (s.pts - s.avg >= 8) good.push([2, `Luck helped in ${seasonLabel(s.y)}: you got ${s.pts} points with a team that averages ${s.avg}.`]);
    });
    led.filter((e) => e.k === "walk" && e.now && e.now.v >= 4).slice(0, 1).forEach((e) => bad.push([2.5 + e.now.v / 10, `You let ${esc(e.n)} go and he's been a bargain for ${esc(tname(e.with))} (${fmt1(e.now.v)} better than fair pay).`]));
    const top = (l) => l.sort((a, b) => b[0] - a[0]).slice(0, 5).map((x) => x[1]);
    return { led, snaps, parts, total, good: top(good), bad: top(bad) };
  }
  function gmReview(c) {
    const R = reviewOf(c), { snaps, parts, total } = R, s0 = snaps[0], s1 = snaps[snaps.length - 1], n = snaps.length;
    const tbl = (l, title) => (l.length ? `<h3>${title}</h3>${l.map(moveHtml).join("")}` : ""), val = (e) => (e.now ? e.now.r : e.r), big = R.led.filter((e) => e.L !== "–").sort((a, b) => val(b) - val(a));
    return { html: `<a class="back" href="#/gm/moves">← Your moves</a><h1>Your run as GM</h1><p class="lede">${esc(tname(c.t))}, ${n ? (n === 1 ? "one season" : `${n} seasons`) : "first season under way"}${n && c.over ? "" : n ? ", plus the one you're in" : ""}. You can keep playing after reading this.</p>
      <div class="card"><div class="gcard" style="margin-top:0"><div class="grade g${total == null ? "B" : gradeOfScore(total).replace("+", "p")}">${total == null ? "–" : gradeOfScore(total)}</div><div><b>Overall</b><br><span class="small">${n ? `${snaps.filter((s) => s.r > 0).length} playoff appearance${snaps.filter((s) => s.r > 0).length === 1 ? "" : "s"} in ${n} season${n === 1 ? "" : "s"}, ${snaps.filter((s) => s.r === 5).length} Stanley Cup${snaps.filter((s) => s.r === 5).length === 1 ? "" : "s"}` : "Finish a season to grade your results"}</span></div></div>
        <div class="small">${parts.map(([l, v, w]) => `<span class="partg">${badge(gradeOfScore(v))} ${l} <span class="muted">${Math.round(w * 100)}%</span></span>`).join("")}</div></div>
      <div class="grid2"><div class="card"><h2 style="margin-top:0">What you did well</h2>${R.good.length ? `<ul class="alist">${R.good.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<p class="small">Nothing stands out yet. ${n ? "Look for trades that grade B+ or better, and contracts under fair pay." : "Play on and make some moves."}</p>`}</div>
        <div class="card"><h2 style="margin-top:0">What you could have done better</h2>${R.bad.length ? `<ul class="alist">${R.bad.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<p class="small">No big mistakes so far.</p>`}</div></div>
      ${n ? `<div class="card"><h2 style="margin-top:0">Season by season</h2><div class="tablewrap"><table data-noenh><thead><tr><th class="l">Season</th><th>Pts</th><th title="Projected points when the season started (in the first season, when you took over)">Projected</th><th title="Average over 4,000 replays with your moves: the gap to your points is luck">Average</th><th class="l">Result</th><th title="Lineup rank at the deadline">Lineup</th><th title="Rank of everything you own in trade value, start to end">Assets</th></tr></thead><tbody>${snaps.map((s) => `<tr><td class="l">${seasonLabel(s.y)}</td><td class="num"><b>${s.pts}</b></td><td class="num">${s.xp}</td><td class="num">${s.avg}</td><td class="l">${ROUND_TXT[s.r]}</td><td class="num">${ordinal(s.rank.all)}</td><td class="num">${ordinal(s.vr0)} → ${ordinal(s.vr1)}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card"><h2 style="margin-top:0">Your team then and now</h2><div class="needs">${PARTS.filter(([k]) => k !== "g2").concat([["pros", "Prospects"], ["picks", "Draft picks"]]).map(([k, l]) => `<div class="nrow tn"><div>${l}</div><div class="num">${c.g.rank0 ? ordinal(c.g.rank0[k]) : "–"}</div><div class="num">→ <b>${ordinal(s1.rank[k])}</b></div></div>`).join("")}</div><p class="small muted" style="margin-bottom:0">Rank among 32 teams when you took over, and ${c.over ? "now" : "at the end of last season"}.</p></div>` : ""}
      ${big.length > 1 ? `<div class="card">${tbl(big.slice(0, 3).filter((e) => val(e) > 0), "Best moves")}${tbl(big.slice(-3).reverse().filter((e) => val(e) < 0), "Worst moves")}<p style="margin-bottom:0"><a href="#/gm/moves">All your moves</a></p></div>` : ""}` };
  }

  /* ---- Summer ---- */
  function homeSummer(c) {
    const { A, t } = c, S = summerOf(A, c.run), M = A.mkt, d = c.run.R.detail, sn = fullSnap(c), C = campOf(S, M || noMkt()), oldDraft = !A.board, onClock = !!(A.board && S.draft.clock), step = onClock ? 0 : !M ? 1 : !M.done ? 2 : 3;
    const luck = sn.pts - sn.avg, html = `<div class="card" id="stage"><h2 style="margin-top:0">Summer ${S.y1}</h2>
        <ol class="steps">${["Draft", "Your contracts", "Free agency", "Next season"].map((l, i) => `<li class="${i < step ? "done" : i === step ? "on" : ""}">${l}</li>`).join("")}</ol>
        <p class="small" style="margin-bottom:0"><b>${gmLabel()}:</b> ${sn.pts} points, projected ${sn.xp}. ${ROUND_TXT[sn.r]}. ${Math.abs(luck) >= 6 ? `${luck > 0 ? "A bit of luck helped" : "Luck was against you"}: the same team averages ${sn.avg}. ` : ""}${sn.mgl != null ? `Your players missed ${sn.mgl} games hurt, ${ordinal(sn.mgr)} most in the league${Math.abs(sn.ipt) >= 1 ? `, worth about ${Math.abs(sn.ipt)} point${Math.abs(sn.ipt) === 1 ? "" : "s"} ${sn.ipt < 0 ? "less" : "more"} than an average team's injuries` : ""}. ` : ""}Season grade ${badge(gradeOfScore(seasonScore(sn)))} · <a href="#/gm/review">Full review</a> · <a href="#/gm/league/playoffs">Bracket and lottery</a></p></div>
      ${ownerCard(c)}${M ? osinCard(c, S, M) : ""}${callsCard(c, S)}${watchCard(c, S)}${M ? `<details class="card"><summary>Your ${S.y1} draft</summary>${(c.A.board ? draftBoard(c, S) : draftCard(A, S, true, false)).replace('<div class="card"', "<div")}</details>` : c.A.board ? draftBoard(c, S) : draftCard(A, S, false, false)}${onClock ? capPanel(c, S, M, C) : M ? "" : dueCard(c, S, M) + contractsCard(c, S, M, C) + capPanel(c, S, M, C)}${M ? marketMini(c, S, M, C) + capPanel(c, S, M, C) + (M.done || S.quals.size ? contractsCard(c, S, M, C) : "") + dueCard(c, S, M) : ""}${M ? nextCard(c, S, M, C) : ""}${awardsCard(c)}`;
    return { html, wire: () => wireSummer(c) };
  }
  function callsCard(c, S) {                        // other teams' calls at this point of the summer
    const box = summerCalls(c.A, S); if (!box) return "";
    const mk = box.st[0] === "m", o = within(summerBundle(c.A), () => offersCard(c.A, box.list, gmWorld({ moves: [] }), 0, { more: mk || box.st === "post" ? "More calls come as the summer goes on." : "", foot: mk ? "Offers last until you go to the next day." : box.st === "post" ? "Offers last until you open free agency." : box.st === "d0" ? "Offers last until the draft starts." : "Offers last until you pick." }));
    if (!box.list.length && box.st[0] === "d" && box.st !== "d0") return "";
    return mk ? `<details class="card" id="calls" ${gmv.calls ? "open" : ""}><summary><b>${o.n ? `${o.n} team${o.n === 1 ? "" : "s"} calling about a trade` : "No trade calls waiting"}</b></summary>${o.html}</details>` : `<div class="card" id="calls"><h2 style="margin-top:0">${box.st === "d0" || box.st === "post" ? "Teams are calling" : "Before you pick"}</h2>${o.html}</div>`;
  }
  // next season's team so far, by part, against the other 31
  function nextParts(S, C) {
    const of = (x) => { const l = (g) => x.ros.filter((r) => r.p.grp === g).map((r) => S.next(r.p)).sort((a, b) => b - a), f = l("F"), dd = l("D"), g = l("G"), s = (a, i, j) => { let t = 0; for (let k = i; k < j; k++) t += a[k] || 0; return t; }; return { top6: s(f, 0, 6), bot6: s(f, 6, 12), top4: s(dd, 0, 4), pair3: s(dd, 4, 6), g: g[0] || 0 }; }, all = Object.fromEntries(Object.entries(C.T).map(([a, x]) => [a, of(x)]));
    return PARTS.filter(([k]) => k !== "c" && k !== "g2").map(([k, l]) => ({ k, l, r: rankIn(Object.values(all).map((x) => x[k]), all[S.t][k]) }));
  }
  const shedWhy = (p) => p.value - (p.s[0] || 0) - ((p.cs || [])[0] || 0), capYears = (p, S) => Math.max(0, (p.exp || 0) - S.y1) + (p.ext ? p.ext[1] : 0);
  // what you can do with one contract in the summer
  function contractActs(c, S, M, r) {
    const { A, t, g } = c, win = !M.ids.length || M.day === 0 || M.day === 7, inNew = new Set(M.log.map((z) => z.p).concat(Object.keys(A.resign).filter((k) => A.resign[k] === "keep").map(Number))), y = capYears(r.p, S), b = buyoutOf(r.p, r.hit, y), can = win && y >= 1 && !inNew.has(r.p.id) && !r.rook && ageNext(r.p) < 36, blk = (g.blk || []).includes(r.p.id);
    return `<a class="linkbtn" style="text-decoration:none" href="#/gmtrade?a=${t}&ga=p${r.p.id}">Trade</a><button class="linkbtn" data-${blk ? "unblk" : "blk"}="${r.p.id}">${blk ? "Off the block" : "Trade block"}</button>${can ? `<button class="linkbtn" data-buy="${r.p.id}" title="Two thirds of what's left (one third under 26), spread over twice the years">Buy out: ${money(b.hit)} × ${b.yrs}</button>` : ""}`;
  }
  const buyRule = (M) => (!M.ids.length || M.day === 0 ? "You can buy players out until June 30, and again on August 1." : M.day === 7 ? "The second buyout window is open today." : M.day < 7 ? "Buyouts closed on June 30; a second window opens on August 1." : "Buyouts are closed until next June.");
  function capMoves(c, S, M, C) {                  // on the cap page in the summer
    const x = C.T[c.t], left = S.capN - x.cap, list = x.ros.filter((r) => r.hit >= 1).sort((a, b) => shedWhy(a.p) - shedWhy(b.p)), shown = gmv.cap === "all" ? list : list.slice(0, 8);
    return `<div class="card" id="cap"><h2 style="margin-top:0">Clear cap room</h2><p class="small">${left < 0 ? `<b class="loss">You're ${money(-left)} over the cap.</b>` : `Cap room <b>${money(left)}</b>.`} ${buyRule(M)} A buyout costs two thirds of what's left (one third under 26), spread over twice the years. Least valuable contracts first.</p>${shown.map((r) => `<div class="fa"><div class="faname"><b>${nameOf(r.p)}</b> <span class="muted small">${posOf(r.p)}, ${Math.floor(ageNext(r.p))} · ${money(r.hit)}${capYears(r.p, S) ? ` × ${capYears(r.p, S)}` : ""} · value ${fmt1(shedWhy(r.p))}</span></div><div class="fabid wrap">${contractActs(c, S, M, r)}</div></div>`).join("")}${list.length > 8 ? `<p style="margin-bottom:0"><button class="more" data-gv="cap:${gmv.cap === "all" ? "" : "all"}">${gmv.cap === "all" ? "Show fewer" : `Show all ${list.length}`}</button></p>` : ""}</div>`;
  }
  function capPanel(c, S, M, C) {
    const { A, t } = c, nx = seasonLabel(S.y1), x = C.T[t], left = S.capN - x.cap, n = (k) => x.ros.filter((r) => r.p.grp === k).length, bids = M && !M.done ? Object.values(M.my).reduce((a, b) => a + b.aav, 0) : 0, short = { F: 13 - n("F"), D: 7 - n("D"), G: 2 - n("G") }, holes = [["F", "forward"], ["D", "defenceman"], ["G", "goalie"]].filter(([k]) => short[k] > 0).map(([k, l]) => `${short[k]} ${short[k] > 1 ? (l === "defenceman" ? "defencemen" : l + "s") : l}`);
    const win = !M || M.day === 0 || M.day === 7, yrsOf = (p) => Math.max(0, (p.exp || 0) - S.y1) + (p.ext ? p.ext[1] : 0), nv = (p) => p.value - (p.s[0] || 0) - ((p.cs || [])[0] || 0);
    const list = x.ros.filter((r) => r.hit >= 1 && !r.rook).sort((a, b) => nv(a.p) - nv(b.p)).slice(0, gmv.cap === "all" ? 40 : 8), shed = (A.shed || []).filter((z) => PBY[z.p]);
    const row = (r) => `<div class="fa"><div class="faname"><b>${gmp(r.p)}</b> <span class="muted small">${posOf(r.p)}, ${Math.floor(ageNext(r.p))} · ${money(r.hit)}${yrsOf(r.p) ? ` × ${yrsOf(r.p)}` : ""} · value ${fmt1(nv(r.p))}</span></div><div class="fabid wrap">${contractActs(c, S, M || noMkt(), r)}</div></div>`;
    const did = (A.sm || []).map((m, i) => `<li>${m.type === "buyout" ? `Bought out ${esc((PBY[m.p] || {}).name || "")}: ${money(m.hit)} against the cap for ${m.yrs} years` : m.type === "sheet" && m.in ? (m.ok ? `${esc((PBY[m.p] || {}).name || "")} left for ${esc(tname(m.t))} on an offer sheet, for ${m.gr.get.map((z) => esc(z.n)).join(", ") || "no picks"}` : `Matched ${esc(tname(m.t))}'s offer sheet to ${esc((PBY[m.p] || {}).name || "")}: ${money(m.aav)} × ${m.y}`) : m.type === "sheet" ? (m.ok ? `Signed ${esc((PBY[m.p] || {}).name || "")} away from ${esc(tname(m.a))}: ${money(m.aav)} × ${m.y}, for ${m.comp.length ? m.gr.give.map((z) => esc(z.n)).join(", ") : "no picks"}` : `${esc(tname(m.a))} matched your offer sheet to ${esc((PBY[m.p] || {}).name || "")}`) : `${badge(letterOf(m.gr.r))} Traded ${m.gr.give.map((z) => esc(z.n)).join(", ") || "nothing"} to ${esc(tname(m.gr.with))} for ${m.gr.get.map((z) => esc(z.n)).join(", ") || "nothing"}`}${i === A.sm.length - 1 && m.type !== "sheet" && m.d === (M ? M.day : -1) && !(m.clock && m.clock !== (S.draft.clock || {}).no) ? ` <button class="linkbtn" data-unsm="1">undo</button>` : ""}</li>`).concat(shed.map((z) => `<li>Gave ${esc(PBY[z.p].name)} to ${esc(tname(z.to))} for nothing <button class="linkbtn" data-unshed="${z.p}">undo</button></li>`));
    const np = nextParts(S, C), open = left < 0 || bids > left || gmv.cap;
    return `<div class="card" id="cap"><h2 style="margin-top:0">Your ${nx} team so far</h2>
      <div class="stats tight">${stat("Cap room", money(left), `${money(x.cap)} of ${money(S.capN)}${bids ? `; ${money(left - bids)} after your offers` : ""}`)}${stat("Lineup strength", ordinal(C.rank), "of 32, by projections")}${stat("Signed", `${n("F")} F, ${n("D")} D, ${n("G")} G`, holes.length ? `short ${holes.join(", ")}` : "a full team")}</div>
      <p class="small">${np.map((q) => `${q.l} ${rank32(q.r)}`).join(" · ")}</p>
      <p class="btnrow"><a class="more" style="text-decoration:none" href="#/gm/team">See the lines</a> <a class="more" style="text-decoration:none" href="#/gm/team/cap">Cap and buyouts</a> <a class="more" style="text-decoration:none" href="#/gm/team/future">Prospects to sign</a></p>
      ${S.rooks.length ? `<p class="small"><b>Ready from your system:</b> ${S.rooks.filter((r) => x.ros.some((z) => z.p.id === r.p.id)).map((r) => `${nameOf(r.p)} (${posOf(r.p)}, ${money(r.hit)})`).join(", ") || "none"}.</p>` : ""}
      ${did.length ? `<ul class="alist small">${did.join("")}</ul>` : ""}
      ${M && M.done && left >= 0 && !gmv.cap ? `<p><a class="more" style="text-decoration:none;display:inline-block" href="#/gmtrade">Build a trade</a></p>` : `<details class="tableview" ${open ? "open" : ""} id="capd"><summary>Trade or buy out players</summary><p class="small"><a class="btn" href="#/gmtrade">Build a trade</a></p><p class="small">Least valuable contracts first. ${win ? "" : `Buyouts closed on June 30; a second window opens August 1. `}A buyout counts against your cap for twice the years left; 36 and older aren't offered, since deals signed at 35 or later save nothing. To move a contract nobody wants, add a pick or prospect in a trade: the package finder shows what it takes.</p>${list.map(row).join("")}${x.ros.length > 8 ? `<p><button class="more" data-gv="cap:${gmv.cap === "all" ? "" : "all"}">${gmv.cap === "all" ? "Show fewer" : "Show every contract"}</button></p>` : ""}</details>`}</div>`;
  }
  function contractsCard(c, S, M, C) {
    const { A, t } = c, traded = new Set((A.sm || []).flatMap((m) => (m.type === "trade" ? (m.a === t ? m.ga : m.gb) : []))), sheet = {}; (A.sm || []).forEach((m) => { if (m.type === "sheet" && m.in) sheet[m.p] = m; });
    const list = S.mineExp.slice().sort((a, b) => (b.s[1] || 0) - (a.s[1] || 0)), X = {}; list.forEach((p) => { X[p.id] = talkOf(c, p, S); });
    const open = (p) => !A.resign[p.id] && !S.test.has(p.id) && !traded.has("p" + p.id) && isUfa(p), undecided = list.filter(open).length, qo = (p) => (S.T[t].ros.find((r) => r.p.id === p.id && r.qo) || {}).hit;
    const left = C && C.T[t] ? S.capN - C.T[t].cap : null, after = (p, x) => { if (left == null || !x || !x.ask || x.done || x.no || x.tk.off) return ""; const y = left - x.ask(x.want) + (qo(p) || 0); return `<div class="small ${y < 0 ? "loss" : "muted"}">${y < 0 ? `Signing him at that price would put you ${money(-y)} over the cap.` : `Signing him at that price leaves ${money(y)} of cap room.`}</div>`; };      // so you see the cap before you agree
    const row = (p) => {
      const x = X[p.id], q = S.quals.has(p.id) && !sheet[p.id] && !traded.has("p" + p.id), st = traded.has("p" + p.id) ? "Traded" : sheet[p.id] ? (sheet[p.id].ok ? `Left for ${esc(tname(sheet[p.id].t))} on an offer sheet` : `Matched ${esc(tname(sheet[p.id].t))}: ${money(sheet[p.id].aav)} × ${sheet[p.id].y}`) : M && !x ? (S.test.has(p.id) ? "Tested the market" : q ? "" : "Let go") : "";
      const undo = x && x.done && (!M || x.d === M.day) ? `<button class="linkbtn" data-untk="${p.id}">undo</button>` : "", let0 = !M && !(x && x.done) && (!isUfa(p) || A.resign[p.id] === "let") && !st ? `<button class="linkbtn ${A.resign[p.id] === "let" ? "on" : ""}" data-rs="${p.id}" data-v="let">${A.resign[p.id] === "let" ? "Letting him go (undo)" : "Let him go"}</button>` : "";
      return `<div class="fa mk"><div class="faname"><b>${nameOf(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(ageNext(p))} · ${isUfa(p) ? "UFA" : "RFA"} · value ${fmt1(p.s[1] || 0)} next season</span>${st ? `<div class="small">${st}</div>` : A.resign[p.id] === "let" && !M ? "" : talkHtml(c, p, x, S)}${st || A.resign[p.id] === "let" ? "" : after(p, x)}${q && !(x && x.done) ? `<div class="small muted">If you don't agree: yours for one year at ${money(qo(p))}${M && M.day >= SHEET_DAYS ? "" : ", but other teams can send him an offer sheet"}.</div>` : ""}</div><div class="fabid wrap">${st || A.resign[p.id] === "let" ? "" : talkBtns(p, x)}${let0}${undo}</div></div>`;
    };
    return `<div class="card" id="contracts"><h2 style="margin-top:0">Your expiring contracts</h2>${left != null ? `<p class="small"><b>${seasonLabel(S.y1)} cap room right now: <span class="${left < 0 ? "loss" : ""}">${money(left)}</span></b> <span class="muted">(the contracts you have for next season, the players you've re-signed and the qualifying offers you'd make)</span></p>` : ""}
      ${S.done.some((x) => x.a === t) ? `<p class="small"><b>Retiring:</b> ${S.done.filter((x) => x.a === t).map((x) => nameOf(x.p)).join(", ")}.</p>` : ""}
      ${list.length ? `<p class="small">${M ? (S.quals.size && !M.done ? "Free agency is open. You can still sign your restricted free agents." : "Free agency has opened, so these are final.") : "Accept what a player asks, or negotiate: his real price is a little under it, and you get three tries. Unrestricted free agents (UFA) you don't sign go to market, where you can still bid. Restricted ones (RFA) stay yours unless you let them go."}</p>${list.map(row).join("")}` : `<p class="small muted">No contracts end this summer.</p>`}
      ${M ? "" : `<p style="margin-bottom:0"><button class="btn" id="openfa">Open free agency</button>${undecided ? ` <span class="small muted">${undecided} unsigned UFA${undecided === 1 ? "" : "s"} will go to market.</span>` : ""}${((n) => (n ? ` <span class="small muted">${n} restricted free agent${n === 1 ? "" : "s"} you haven't signed or let go will be yours for one year at the qualifying offer.</span>` : ""))(list.filter((p) => !isUfa(p) && !A.resign[p.id] && !traded.has("p" + p.id)).length)}</p>`}</div>`;
  }
  let CH = {};                                      // winning scores by player for the market on screen
  const aavAt = (S, M, p, y, q, z) => Math.max(S.minN, Math.ceil(aavToBeat(S, M, p, S.t, y, CH[p.id][Math.min(CH[p.id].length - 1, Math.floor(q * CH[p.id].length))], z) * 20 - 1e-6) / 20);
  const oddsAt = (S, M, p, aav, y, z) => { const sc = offerScore(S, M, p, S.t, aav, y, z), w = CH[p.id]; return w.filter((x) => x <= sc + 1e-9).length / w.length; };
  const levels = (S, M, p, y, z) => [["Low", 0.25], ["Medium", 0.55], ["High", 0.85]].map(([l, q]) => [l, aavAt(S, M, p, y, q, z), q]).filter(([, v], i, a) => !a.slice(i + 1).some(([, w]) => w === v));
  const faZ0 = (S, M, p, y) => { const my = M.my[p.id], cm = clMk(S, p, M.yrs[p.id]); return !cm || cm.none ? undefined : cm.fix(my && my.cl ? my.cl : cm.w, y); };      // the clause shown: your offer's, or the one he asks for
  const about = (x) => (x < 0.03 ? "almost no chance" : `about ${Math.min(90, Math.max(5, Math.round(x * 20) * 5))}%, ${x >= 0.7 ? "high" : x >= 0.4 ? "medium" : "low"}`);
  function marketCard(c, S, M, C) {
    const { A, t } = c, nx = seasonLabel(S.y1), left = S.capN - C.T[t].cap, bids = Object.values(M.my).reduce((a, b) => a + b.aav, 0), T0 = mktTeams(S, M), cut = new Set((A.sm || []).filter((m) => m.type === "buyout").map((m) => m.p));
    const pay = (p) => (M.done ? lateAsk(S, M, p) : Math.max(goingRate(p, S) * (M.day ? M.ask[p.id] / Math.max(0.1, goingRate(p, S) * MKT.open) : 1), M.best[p.id] ? M.best[p.id].aav : 0)), shown = faSorted(mktLeft(M), c.z, pay, worth3), list = shown.filter((p, i) => i < (mktView.all ? 400 : 30) || M.my[p.id] || M.hot[p.id]), isOpen = (p) => !M.done && (M.my[p.id] || gmv.fo === p.id);
    CH = {}; if (!M.done) list.filter(isOpen).forEach((p) => { CH[p.id] = winScores(S, M, T0, p); });
    const ptsLast = (p) => { const q = c.z && c.z.S[p.id]; return !q || !q.gp ? "" : p.grp === "G" ? ` · ${q.w} wins, ${svOf(q)}` : ` · ${q.g + q.a} points in ${q.gp}`; };
    const row = (p) => {
      const b = M.best[p.id], my = M.my[p.id], y = my ? my.y : M.yrs[p.id], head = `<b>${nameOf(p)}</b> <span class="muted small">${posOf(p)}, ${Math.floor(ageNext(p))} · ${esc(S.W.teamOf[p.id] || p.team || p.last_team || "unsigned")} · value ${fmt1(p.s[1] || 0)}${ptsLast(p)}${M.done ? "" : ` · going rate about ${money(pay(p))}`}</span>`;
      if (M.done) return `<div class="fa"><div class="faname">${head}<div class="small">Unsigned. Would take <b>${money(lateAsk(S, M, p))} × 1</b></div></div><div class="fabid">${cut.has(p.id) ? "" : `<button class="linkbtn" data-late="${p.id}" ${left < lateAsk(S, M, p) - 1e-9 ? "disabled" : ""}>Sign him</button>`}</div></div>`;
      const them0 = (b && b.t !== t ? [[b.t, b.aav, b.y]] : []).concat((M.of || {})[p.id] || []);
      if (!isOpen(p)) return `<div class="fa"><div class="faname">${head}<div class="small">Wants ${M.yrs[p.id]} year${M.yrs[p.id] === 1 ? "" : "s"} · ${them0.length ? `best offer ${them0[0][0]} ${money(them0[0][1])} × ${them0[0][2]}${them0.length > 1 ? `, ${them0.length - 1} more team${them0.length > 2 ? "s" : ""} in` : ""}` : "no offers yet"}</div></div><div class="fabid">${cut.has(p.id) ? `<span class="small muted">You bought him out</span>` : `<button class="linkbtn" data-fopen="${p.id}">Make an offer</button>`}</div></div>`;
      const cm = clMk(S, p, M.yrs[p.id]), z0 = faZ0(S, M, p, y), wz = cm && !cm.none ? cm.fix(cm.w, M.yrs[p.id]) : null;
      const them = them0, ask = Math.max(S.minN, aavToBeat(S, M, p, t, M.yrs[p.id], M.ask[p.id], wz || undefined)), room = left - bids + (my ? my.aav : 0), max = Math.floor(Math.min(0.2 * S.capN, room) * 20) / 20;
      const mine = my ? offerScore(S, M, p, t, my.aav, my.y, my.cl) : 0, lead = my && (b && b.t !== t ? mine > b.s : mine >= M.ask[p.id] * 0.999), o = my ? oddsAt(S, M, p, my.aav, my.y, my.cl) : 0;
      const others = them.length ? `${them.slice(0, 4).map(([a, v, n]) => `${a} ${money(v)} × ${n}`).join(", ")}${them.length > 4 ? ` and ${them.length - 4} more` : ""}` : "none yet";
      const yours = my ? `<div class="small">${M.hot[p.id] && b && b.t !== t ? `<b class="loss">${esc(tname(b.t))} topped your ${money(my.aav)} × ${my.y}.</b> He'll wait a day for your answer.` : `<b>Your offer: ${money(my.aav)} × ${my.y}${my.cl && my.cl[0] ? `, ${clShort(my.cl)}` : ""}</b> ${lead ? (them.length && b && b.t !== t ? "beats what's on the table." : b && b.t === t ? "leads." : "meets his price.") : my.y !== M.yrs[p.id] && my.aav >= ask - 1e-9 ? `is enough money, but he wants ${M.yrs[p.id]} year${M.yrs[p.id] === 1 ? "" : "s"}.` : `is below ${b && b.t !== t ? "the best offer" : `his price of ${money(ask)} × ${M.yrs[p.id]}`}.`} Chance he signs with you: ${about(o)}.`} <button class="linkbtn" data-unbid="${p.id}">withdraw</button></div>` : "";
      if (cut.has(p.id)) return `<div class="fa"><div class="faname">${head}<div class="small muted">You bought him out, so he can't re-sign with you for a year. Offers: ${others}</div></div></div>`;
      return `<div class="fa mk"><div class="faname">${head}<div class="small">Wants <b>${M.yrs[p.id]} year${M.yrs[p.id] === 1 ? "" : "s"}</b>${wz ? ` and ${wz[0] ? `${clShort(wz)} (${clSpan(YR() + wz[2], YR() + wz[3])})` : "no clause"}` : ""}${b ? "" : `, about ${money(ask)}`}. <b>Other teams' offers:</b> ${others}</div>${yours}
        <div class="small muted">${max >= S.minN ? `You can offer ${money(S.minN)} to ${money(max)}${room < 0.2 * S.capN ? " (your cap room)" : " (20% of the cap)"}` : `No room for an offer${bids ? " after your other ones" : ""}. The lowest allowed is ${money(S.minN)}`}</div>
        <div class="chips2" data-lv="${p.id}">${levels(S, M, p, y, z0).map(([l, v]) => `<button class="chipbtn" data-lvp="${p.id}" data-v="${v}" ${v > max + 1e-9 ? "disabled" : ""}>${l} chance <b>${money(v)}</b></button>`).join(" ")}</div></div>
        <div class="fabid"><input class="retsel" type="number" inputmode="decimal" step="0.05" min="${S.minN}" max="${max}" value="${(my ? my.aav : Math.min(Math.max(max, S.minN), aavAt(S, M, p, y, 0.55, z0))).toFixed(2)}" data-faaav="${p.id}" aria-label="Cap hit in $M for ${esc(p.name)}"><select class="retsel" data-fay="${p.id}" aria-label="Years for ${esc(p.name)}">${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}" ${k === y ? "selected" : ""}>${k} yr${k === 1 ? "" : "s"}</option>`).join("")}</select><button class="btn sm" data-bid="${p.id}">${my ? "Change" : "Offer"}</button><span class="small muted" data-od="${p.id}"></span></div>${!cm ? "" : cm.none ? CL_NO : clBox("fa", p.id, cm, y, z0) + `<div class="small muted" data-fcl="${p.id}"></div>`}</div>`;
    };
    const log = (xs) => `<ul class="alist small">${xs.map((x) => `<li>${nameOf(PBY[x.p])} to ${x.t === t ? "<b>you</b>" : esc(tname(x.t))}: ${money(x.aav)} × ${x.y}</li>`).join("")}</ul>`, today = M.log.filter((x) => x.d === M.day).sort((a, b) => b.aav - a.aav), me = M.log.filter((x) => x.t === t);
    return `<div class="card" id="market"><h2 style="margin-top:0">Free agency: ${M.done ? "closed" : MKT_DAYS[M.day]}</h2>
      ${M.day === 0 ? `<p class="small">${M.ids.length} players reached the market. The going rate is what a typical interested team would pay; when several teams want the same player, bidding pushes the price above it, and the Low / Medium / High prices show what it takes to get him. Make your offers, then go to the next day: the other teams answer, and a player signs when nobody tops his best offer.</p>` : today.length ? `<p class="small"><b>${today.length} signing${today.length === 1 ? "" : "s"}${M.done ? " since the last day" : " today"}</b>${today.length > 6 ? ", the biggest:" : ":"}</p>${log(today.slice(0, 6))}` : `<p class="small">${M.done ? "The market has closed." : "No signings today."}</p>`}
      ${M.done && list.length ? `<p class="small">Players still out there will come to camp on a one-year deal.</p>` : ""}
      ${me.length ? `<p class="small"><b>You signed:</b> ${me.map((x) => { const d = dealOf(PBY[x.p], x.aav, x.y, 1, endAdj(A, PBY[x.p])); return `${nameOf(PBY[x.p])} (${money(x.aav)} × ${x.y}${x.cl && x.cl[0] ? `, ${clShort(x.cl)}` : ""}) ${badge(dealLetter(d.r))}${x.late ? ` <button class="linkbtn" data-unlate="${x.p}">undo</button>` : ""}`; }).join(", ")}</p>` : ""}
      ${M.done ? "" : `<p class="btnrow"><button class="btn" id="mktnext">Go to ${MKT_DAYS[M.day + 1]}</button> <button class="more" id="mktend">Finish the summer</button> <a class="more" style="text-decoration:none" href="#cap" id="tocap">Clear cap room</a></p><p class="small">Room left: <b>${money(left - bids)}</b>${bids ? ` after your standing offers (${money(bids)})` : ""}.</p>`}
      ${faBar()}<p class="small muted">${shown.length} ${mktView.grp === "all" ? "free agents" : "at that position"}, all of them listed.</p>
      ${list.length ? list.map(row).join("") : `<p class="small muted">Nobody left${mktView.grp === "all" ? "" : " at that position"}.</p>`}
      ${shown.length > list.length ? `<p><button class="more" id="mktall">Show all ${shown.length}</button></p>` : ""}
      ${M.log.length ? `<details class="tableview"><summary>All ${M.log.length} signings this summer</summary>${M.log.slice().sort((a, b) => b.d - a.d || b.aav - a.aav).reduce((acc, x) => { const z = acc[acc.length - 1]; if (z && z[0].d === x.d) z.push(x); else acc.push([x]); return acc; }, []).map((xs) => `<div class="small" style="margin-top:8px"><b>${MKT_DAYS[xs[0].d]}</b></div>${log(xs)}`).join("")}</details>` : ""}
      ${M.done ? "" : `<p class="small muted">The chances are estimates: you see what teams have offered, not how high they'd go, and more teams can call. Money counts first, then term up to what he wants (about 2.5% a year), and up to 3% each for a winning team and for staying put. A player nobody calls lowers his price about 10% at each step. Value = projected point shares above a call-up in ${nx}.</p>`}</div>`;
  }
  function marketMini(c, S, M, C) {
    const t = c.t, today = M.log.filter((x) => x.d === M.day).sort((a, b) => b.aav - a.aav), my = Object.entries(M.my).filter(([id]) => PBY[id]), me = M.log.filter((x) => x.t === t), left = S.capN - C.T[t].cap - my.reduce((a, [, o]) => a + o.aav, 0), best = mktLeft(M).sort((a, b) => worth3(b) - worth3(a)).slice(0, 5);
    return `<div class="card" id="market"><h2 style="margin-top:0">Free agency: ${M.done ? "closed" : MKT_DAYS[M.day]}</h2>
      ${today.length ? `<p class="small"><b>${today.length} signing${today.length === 1 ? "" : "s"}${M.done ? " since the last day" : " today"}:</b> ${today.slice(0, 5).map((x) => `${nameOf(PBY[x.p])} (${x.t === t ? "you" : x.t}, ${money(x.aav)} × ${x.y})`).join(", ")}${today.length > 5 ? "…" : ""}</p>` : M.day === 0 ? `<p class="small">${M.ids.length} players reached the market.</p>` : ""}
      ${me.length ? `<p class="small"><b>You signed:</b> ${me.map((x) => `${nameOf(PBY[x.p])} (${money(x.aav)} × ${x.y}${x.cl && x.cl[0] ? `, ${clShort(x.cl)}` : ""})`).join(", ")}</p>` : ""}
      ${my.length ? `<p class="small"><b>Your offers:</b> ${my.map(([id, o]) => `${nameOf(PBY[id])} (${money(o.aav)} × ${o.y}${M.hot[id] ? `, <b class="loss">topped</b>` : ""})`).join(", ")}</p>` : ""}
      ${M.done || !best.length ? "" : `<p class="small"><b>Best still available:</b> ${best.map((p) => `${nameOf(p)} (${posOf(p)})`).join(", ")}</p>`}
      <p class="btnrow"><a class="btn" style="text-decoration:none" href="#/gm/fa">${M.done ? "Who's left" : "See free agents and make offers"}</a> ${M.done ? "" : `<button class="more" id="mktnext">Go to ${MKT_DAYS[M.day + 1]}</button> <button class="more" id="mktend">Finish the summer</button>`}</p><p class="small" style="margin-bottom:0">Room left: <b>${money(left)}</b>${my.length ? " after your offers" : ""}.</p></div>`;
  }
  function nextCard(c, S, M, C) {
    const nx = seasonLabel(S.y1), left = S.capN - C.T[c.t].cap, under = floorIn(S.y1) - C.T[c.t].cap;
    return `<div class="card"><h2 style="margin-top:0">${nx}</h2>${M.done ? "" : `<p class="small">Finish the summer first: free agents are still signing.</p>`}${M.done && C.notes.length ? `<details class="tableview"><summary>Cap moves by other teams (${C.notes.length})</summary><ul class="alist small">${C.notes.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : ""}
      <p style="margin-bottom:0" class="btnrow">${M.done ? `<button class="btn" id="year2" ${left < 0 || under > 0.005 ? "disabled" : ""}>Start the ${nx} season</button> ` : ""}<button class="more" id="redo">Redo free agency</button>${M.done && left < 0 ? ` <span class="small">You're over the cap: ${!M.ids.length || M.day === 0 || M.day === 7 ? "trade or buy out a contract first" : "trade a contract first (buyouts are closed until next June)"}. Each contract under Clear cap room has a Trade link; a team with room may take one for little or nothing.</span>` : ""}${M.done && under > 0.005 ? ` <span class="small">You're ${money(under)} under the salary floor of ${money(floorIn(S.y1))}: every team has to spend at least that once the season starts. Sign a free agent who's left (<a href="#/gm/fa">Who's left</a>) or trade for a contract.</span>` : ""}</p></div>`;
  }
  // what your picks could bring right now, and what it would take to get another team's
  function pickAsks(c, S, mine) {
    const code = (o) => `k${S.y1}-${o.round}-${o.orig}`, used = new Set(S.draft.map((x) => x.no)), theirs = S.draft.order.filter((o) => !used.has(o.no) && o.team !== c.t).slice(0, 64);
    return `<div class="picks">${mine.map((o) => `<div class="fa"><div class="faname"><b>Your #${o.no} pick</b></div><div class="fabid">${askBtn(code(o), 1, "What could I get for it?")}</div>${askBox(code(o))}</div>`).join("")}
      ${theirs.length ? `<div class="fa"><div class="faname"><b>Get another pick</b> <select class="search" id="pickup" aria-label="Another team's pick"><option value="">Choose a pick…</option>${theirs.map((o) => `<option value="${code(o)}">#${o.no}, ${esc(tname(o.team))}</option>`).join("")}</select></div><div id="askpick" class="askbox"></div></div>` : ""}</div>`;
  }
  function draftBoard(c, S) {
    const { A, t } = c, list = S.draft, k = list.clock, mine = list.filter((x) => x.team === t), upcoming = list.order.filter((o) => o.team === t && !mine.some((x) => x.no === o.no));
    const odds = (p) => { const m = p.s.slice(1, 11).reduce((a, v) => a + v, 0), cv = spreadOf(m) * (p.spread || 1); return [beats(10, m, cv), beats(50, m, cv)]; }, say = (p) => { const [a, b] = odds(p); return `${posOf(p)} · ${pctSmart(a)} regular, ${pctSmart(b)} star${p.spread > 1.1 ? " · boom or bust" : p.spread < 0.9 ? " · safe" : ""}`; };
    const got = (x) => { const v = (n) => D.curve[Math.min(224, n) - 1].trade[0], r = gradeR(v(x.p.rank), v(x.no)) * 1.5; return `<li><b>#${x.no}</b> ${esc(x.p.name)}, ${say(x.p)} <span class="muted">ranked ${ordinal(x.p.rank)}</span> ${badge(letterOf(r))}${fromOf(x.p) ? `<br><span class="muted">${fromOf(x.p)}</span>` : ""}</li>`; };
    if (!k) return `<div class="card" id="draft"><h2 style="margin-top:0">The ${S.y1} draft</h2>${mine.length ? `<ul class="alist small">${mine.map(got).join("")}</ul>` : `<p class="small">You had no picks.</p>`}${everyPick(list, t)}${A.mkt || !(Object.keys(A.dpk || {}).length || A.dauto) ? "" : `<p><button class="more" id="redraft">Draft again</button></p>`}<p class="small muted">${D.cls && S.y1 === 2027 ? "The names are the real 2027 class, in the order of the site's board; how each turns out is your game's alone." : "Draftees are made up."} A regular gives 10+ point shares above a call-up over ten seasons, a star 50+. Most need two to four years.</p></div>`;
    if (k.start) return `<div class="card" id="draft"><h2 style="margin-top:0">The ${S.y1} draft</h2><p class="small">${upcoming.length ? `You pick at ${upcoming.slice(0, 7).map((o) => "#" + o.no).join(", ")}${upcoming.length > 7 ? "…" : ""}.` : "You have no picks."} This is the time to move up or down: once it starts, teams pick until it's your turn.</p>
      <p class="btnrow"><button class="btn" id="dgo">Start the draft</button> <a class="more" style="text-decoration:none" href="#/gmtrade">Build a trade</a></p>${pickAsks(c, S, upcoming.slice(0, 3))}
      <div class="grid2"><div><h3>Top prospects</h3><ol class="small">${list.left.slice(0, 12).map((p) => `<li>${esc(p.name)}, ${say(p)}${fromOf(p) ? ` <span class="muted">· ${fromOf(p)}</span>` : ""}</li>`).join("")}</ol></div><div><h3>First round order</h3><ol class="small">${list.order.filter((o) => o.round === 1).map((o) => `<li class="${o.team === t ? "me" : ""}">${o.team === t ? "<b>You</b>" : esc(tname(o.team))}${o.team !== o.orig ? ` <span class="muted">(from ${o.orig})</span>` : ""}</li>`).join("")}</ol></div></div></div>`;
    const avail = list.left.filter((p) => !gmv.dpos || gmv.dpos === "all" || p.grp === gmv.dpos).slice(0, 10), just = list.slice(-4);
    return `<div class="card" id="draft"><h2 style="margin-top:0">The ${S.y1} draft: you're on the clock at #${k.no}</h2>
      <p class="small">Round ${k.round}${k.orig !== t ? `, ${esc(tname(k.orig))}'s pick` : ""}. ${upcoming.length > 1 ? `After this you pick at ${upcoming.slice(1, 5).map((o) => "#" + o.no).join(", ")}${upcoming.length > 5 ? "…" : ""}.` : "Your last pick."}</p>
      ${pickAsks(c, S, upcoming.slice(0, 1))}
      ${just.length ? `<p class="small muted">Just picked: ${just.map((x) => `#${x.no} ${esc(x.p.name)} (${x.team})`).join(", ")}</p>` : ""}${mine.length ? `<ul class="alist small">${mine.map(got).join("")}</ul>` : ""}
      <div class="controls">${segBtns("dpos", gmv.dpos || "all", [["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]])}</div>
      ${avail.map((p) => `<div class="fa"><div class="faname"><b>${p.rank}. ${esc(p.name)}</b>${p.rank <= k.no - 3 ? ` <span class="pill">fell ${k.no - p.rank} spots</span>` : ""}<div class="small muted">${say(p)}${fromOf(p) ? `<br>${fromOf(p)}` : ""}</div></div><div class="fabid"><button class="btn sm" data-dk="${p.rank}">Draft</button></div></div>`).join("")}
      <p class="btnrow"><a class="more" style="text-decoration:none" href="#/gmtrade?a=${t}&ga=k${S.y1}-${k.round}-${k.orig}">Trade this pick</a> <button class="more" id="dauto">Let your scouts make the rest</button></p>
      <p class="small muted">The number is his place in the scouts' consensus. Other teams draft close to it, not exactly by it, so good players sometimes fall. "Boom or bust" has the same average as others ranked there, with a wider spread.</p></div>`;
  }
  function beatAt(S, M, p, y) {                     // the cap hit (rounded up to $50k) that would lead for a player tonight at a given term
    const b = M.best[p.id], score = b && b.t !== S.t ? b.s * (MKT.bump + 0.001) : M.ask[p.id];
    return Math.min(Math.floor(0.2 * S.capN * 20) / 20, Math.max(S.minN, Math.ceil(aavToBeat(S, M, p, S.t, y, score) * 20 - 1e-6) / 20));
  }
  // what a player still unsigned in September takes for one season
  const lateAsk = (S, M, p) => Math.max(S.minN, Math.ceil(M.ask[p.id] * 20 - 1e-6) / 20);
  function wireSummer(c) {
    const { g, A } = c, ctx = ctxOf(A), sv = (f) => { ctx(() => f(A)); gmSave(g); renderGM(); }, on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; }, all = (sel, f) => app.querySelectorAll(sel).forEach(f), S = () => summerOf(A, gmNow(A).run);
    const to = (id) => { const el = document.getElementById(id); if (el) { el.scrollIntoView(); window.scrollBy(0, -110); } };
    // the draft
    all("[data-dk]", (b) => { b.onclick = () => { const no = S().draft.clock; ctx(() => { const k = S().draft.clock; A.dpk = { ...(A.dpk || {}), [k.no]: +b.dataset.dk }; }); gmSave(g); renderGM(); to("draft"); }; });
    on("dgo", () => { sv((x) => { x.dgo = 1; }); to("draft"); });
    on("dauto", () => { sv((x) => { x.dauto = 1; }); to("draft"); });
    on("redraft", () => { if ((A.sm || []).some((m) => m.type === "trade")) { alertBox("You've made trades since the draft, so it can't be run again."); return; } sv((x) => { x.dpk = {}; delete x.dauto; delete x.dgo; delete x.soff; }); to("draft"); });
    all("[data-dr]", (el) => { el.onchange = () => sv((x) => { x.dr = { ...(x.dr || {}), [el.dataset.dr]: +el.value }; }); });
    // contracts and cap
    all("[data-rs]", (b) => { b.onclick = () => sv((x) => { if (x.resign[b.dataset.rs] === b.dataset.v) delete x.resign[b.dataset.rs]; else x.resign[b.dataset.rs] = b.dataset.v; }); });
    all("[data-shed]", (b) => { b.onclick = () => {
      const id = +b.dataset.shed, r = ctx(() => { const s = S(), T = mktTeams(s, A.mkt || noMkt()), x = T[s.t].ros.find((z) => z.p.id === id); if (!x) return {}; const v = x.p.value - (x.p.s[0] || 0) - ((x.p.cs || [])[0] || 0); if (v < -3) return { why: `Nobody will take ${x.p.name}'s contract for nothing. Add a pick or prospect in a trade, or buy him out.` }; return { to: Object.keys(T).filter((a) => a !== s.t && s.capN - T[a].cap >= x.hit).sort((a, z) => T[a].cap - T[z].cap)[0] }; });
      if (!r.to) { alertBox(r.why || "No team has the room to take that contract."); return; }
      if (b.dataset.sure !== r.to) { b.dataset.sure = r.to; b.textContent = `Tap again: ${ctx(() => lastName(PBY[id]))} goes to ${tname(r.to)} and you get nothing back`; return; }
      sv((x) => { x.shed = (x.shed || []).concat({ p: id, to: r.to }); });
    }; });
    all("[data-unshed]", (b) => { b.onclick = () => sv((x) => { x.shed = x.shed.filter((z) => z.p !== +b.dataset.unshed); }); });
    all("[data-buy]", (b) => { b.onclick = () => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Tap again to buy him out"; return; }
      sv((x) => {
        const s = S(), id = +b.dataset.buy, r = mktTeams(s, x.mkt || noMkt())[s.t].ros.find((z) => z.p.id === id), p = r && r.p; if (!p) return;
        const y = Math.max(0, (p.exp || 0) - s.y1) + (p.ext ? p.ext[1] : 0), o = buyoutOf(p, r.hit, y), k = (PL.meta.contracts || {}).k_share || 0.023, v = p.value - (p.s[0] || 0) - ((p.cs || [])[0] || 0);
        let dead = 0; for (let n = 0; n < o.yrs; n++) dead += Math.pow(0.9, n) * o.hit / (k * capIn(s.y1 + n));
        const net = -v - dead;
        x.sm = (x.sm || []).concat({ type: "buyout", p: id, hit: o.hit, yrs: o.yrs, was: r.hit, d: x.mkt ? x.mkt.day : -1, v: Math.round(v * 10) / 10, r: net / (Math.abs(net) + 10) });
        if (x.mkt) { const s2 = S(), gr = goingRate(p, s2); x.mkt.ids.push(id); x.mkt.ask[id] = Math.max(s2.minN, gr * MKT.open); x.mkt.yrs[id] = termFor(gr, ageNext(p), s2); }
      });
      to("cap");
    }; });
    all("[data-unsm]", (b) => { b.onclick = () => sv((x) => { const m = x.sm.pop(); if (m && m.oid) Object.values(x.soff || {}).forEach((b2) => b2.list.forEach((o) => { if (o.id === m.oid) o.st = "open"; })); if (m && m.type === "buyout" && x.mkt) { x.mkt.ids = x.mkt.ids.filter((id) => id !== m.p); delete x.mkt.best[m.p]; } }); });
    // free agency
    on("openfa", () => { ctx(() => { const s0 = S(); A.mkt = mktOpen(A, s0); A.rq = 1; }); gmSave(g); location.hash = "#/gm/fa"; });
    const wait = () => { if (!A.osIn) return false; alertBox("Answer the offer sheet first."); to("osin"); return true; };
    on("mktnext", () => { if (wait()) return; sv((x) => { mktDay(x, S(), x.mkt); if (x.mkt.done) { x.mkt.of = {}; x.mkt.n = {}; } }); to(A.osIn ? "osin" : "market"); });
    on("mktend", () => { if (wait()) return; sv((x) => { const s = S(); while (!x.mkt.done && !x.osIn) mktDay(x, s, x.mkt); if (x.mkt.done) { x.mkt.of = {}; x.mkt.n = {}; } }); to(A.osIn ? "osin" : "market"); });
    all("[data-osin]", (b) => { b.onclick = () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = b.dataset.osin === "1" ? "Tap again to match" : "Tap again to take the picks"; return; } let msg = ""; sv((x) => { msg = answerSheet(c, S(), b.dataset.osin === "1"); }); to("market"); alertBox(msg); }; });
    wireTalks(c, S);
    on("tocap", (e) => { e.preventDefault(); gmv.cap = gmv.cap || "open"; renderGM(); to("cap"); });
    all("[data-late]", (b) => { b.onclick = () => { sv((x) => { const s = S(), p = PBY[+b.dataset.late]; x.mkt.log.push({ p: p.id, t: s.t, aav: lateAsk(s, x.mkt, p), y: 1, d: x.mkt.day, late: 1 }); }); }; });
    all("[data-unlate]", (b) => { b.onclick = () => sv((x) => { x.mkt.log = x.mkt.log.filter((z) => z.p !== +b.dataset.unlate); }); });
    on("redo", () => sv((x) => { const n = x.sm ? x.sm.filter((m) => m.d < 0) : []; x.mkt = null; x.shed = []; x.sm = n; x.rq = 0; x.osIn = null; x.osd = {}; Object.entries(x.deal || {}).forEach(([id, d]) => { if (d.d >= 0) { delete x.deal[id]; delete x.resign[id]; } }); }));
    on("mktall", () => { mktView.all = true; const y = window.scrollY; renderGM(); window.scrollTo(0, y); });
    all("[data-fopen]", (b) => { b.onclick = () => { gmv.fo = +b.dataset.fopen; const y = window.scrollY; renderGM(); window.scrollTo(0, y); }; });
    all("[data-elc]", (b) => { b.onclick = () => { const id = +b.dataset.elc, y = window.scrollY; sv((x) => { const e = { ...(x.elc || {}) }, v = +b.dataset.v; if (e[id] && e[id] !== v) delete e[id]; else e[id] = v; x.elc = e; }); window.scrollTo(0, y); }; });
    const pu = document.getElementById("pickup"); if (pu) pu.onchange = () => { const box = document.getElementById("askpick"); if (!pu.value) { box.innerHTML = ""; return; } box.innerHTML = `<p class="small muted">Calling…</p>`; setTimeout(() => { box.innerHTML = ctx(() => askPrice(c, pu.value, false)); }, 30); };
    all("[data-unbid]", (b) => { b.onclick = () => sv((x) => { delete x.mkt.my[b.dataset.unbid]; delete x.mkt.hot[b.dataset.unbid]; }); });
    if (A.mkt && !A.mkt.done) {
      const s0 = S(), M = A.mkt, inp = (id) => app.querySelector(`[data-faaav="${id}"]`), yr = (id) => +app.querySelector(`[data-fay="${id}"]`).value, cz = (id) => ctx(() => clRead2("fa", id, clMk(s0, PBY[id], M.yrs[id]), yr(id)));
      const say = (id) => ctx(() => { const el = app.querySelector(`[data-od="${id}"]`), z = cz(id), p = PBY[id]; if (el && CH[id]) el.textContent = +inp(id).value >= s0.minN - 1e-9 ? about(oddsAt(s0, M, p, +inp(id).value, yr(id), z)) : "below the minimum";
        const nt = app.querySelector(`[data-fcl="${id}"]`), cm = clMk(s0, p, M.yrs[id]); if (nt && z && cm && !cm.none) { const r = cm.m(yr(id), z) / cm.m(yr(id), CL_NONE); nt.innerHTML = z[0] ? `With ${clShort(z)} (${clSpan(YR() + z[2], YR() + z[3])}) he'd take about ${Math.round((1 - r) * 100)}% less than with no clause.` : "With no clause he wants a little more: other teams' offers usually come with the clause players like him get."; }; });
      const lvl = (id) => ctx(() => { app.querySelector(`[data-lv="${id}"]`).innerHTML = levels(s0, M, PBY[id], yr(id), cz(id)).map(([l, v]) => `<button class="chipbtn" data-lvp="${id}" data-v="${v}">${l} chance <b>${money(v)}</b></button>`).join(" "); });
      const lv = () => all("[data-lvp]", (b) => { b.onclick = () => { inp(b.dataset.lvp).value = (+b.dataset.v).toFixed(2); say(b.dataset.lvp); }; });
      lv();
      all("[data-faaav]", (el) => { say(el.dataset.faaav); el.oninput = () => say(el.dataset.faaav); });
      all("[data-fay]", (el) => { el.onchange = () => { const id = el.dataset.fay; lvl(id); lv(); say(id); }; });
      ["fac", "faf", "fal"].forEach((k) => all(`[data-${k}]`, (el) => { el.onchange = () => { const id = el.dataset[k]; lvl(id); lv(); say(id); }; }));
      all("[data-bid]", (b) => { b.onclick = () => {
        const id = +b.dataset.bid, aav = Math.round(+inp(id).value * 1000) / 1000, y = yr(id), z = cz(id), cm = ctx(() => clMk(s0, PBY[id], M.yrs[id])), zc = z !== undefined ? z : cm && cm.none ? CL_NONE : undefined;
        const why = ctx(() => {
          const left = s0.capN - mktTeams(s0, M)[s0.t].cap - Object.entries(M.my).reduce((a, [k, o]) => a + (+k === id ? 0 : o.aav), 0);
          if (!(aav >= s0.minN - 1e-9) || aav > 0.2 * s0.capN + 1e-9) return `An offer has to be between ${money(s0.minN)} and ${money(0.2 * s0.capN)}.`;
          if (left < s0.minN) return "You're out of cap room. Withdraw an offer, or clear room: trade a player, buy one out or give one away.";
          if (aav > left + 1e-9) return `You have ${money(left)} of room left${Object.keys(M.my).length ? " after your other offers" : ""}.`;
          return "";
        });
        if (why) { alertBox(why); return; }
        sv((x) => { x.mkt.my[id] = zc ? { aav, y, cl: zc } : { aav, y }; delete x.mkt.hot[id]; });
      }; });
    }
    // on to the next season; only the last two seasons' data is kept
    on("year2", () => {
      const n = g.more.length + 2, pre = { led: JSON.parse(JSON.stringify(g.led || [])), snaps: JSON.parse(JSON.stringify(g.snaps || [])), long: g.long ? { ...g.long } : undefined };
      let fresh = [], snap = null, s = null;
      ctx(() => { s = S(); fresh = ledgerOf(A, c.run, s, A.mkt); snap = fullSnap(c); const ev = ownEval(c), line = lineOf(A); if (ev) { line.own = { l: ev.l.map((x) => ({ t: x.t, ok: x.ok })), d: ev.d }; if (ev.long) g.long.ok = 1; } g.hist = (g.hist || []).slice(0, n - 2).concat(line); });
      g.more.push({ moves: [], pos: 0, seed: null, off: {}, born: Date.now(), resign: {}, mkt: null, shed: [], dr: {}, b: 2, ...(A.mock ? { ln: { 0: JSON.parse(JSON.stringify(A.mock)) } } : {}) });
      g.played28 = null;
      if (FZ) { delete FZ.bs[n]; openSeason(g, n); }
      seasonsOf(g).slice(0, -2).forEach((x) => { delete x.keep; }); A.keep = pre; delete A.soff;
      ctx(() => rollLedger(g, A, c.run, s, fresh));
      const nb = FZ && FZ.bs[n]; snap.walk = snap.walk.filter((w) => !nb || !nb.PBY[w.id] || nb.PBY[w.id].team !== c.t).filter((w) => !c.run.all.some((m) => m.type === "trade" && m.ga.concat(m.gb).includes("p" + w.id) && m.day == null));
      g.snaps = (g.snaps || []).concat(snap);
      if (FZ) { const old = n - 2; if (old >= 2) { const pr = seasonsOf(g)[old - 1].pre; delete FZ.bs[old]; { const k0 = keyOf(FZ.id, bKey(old)); idb("readwrite", (z) => z.delete(k0)); } Object.keys(FZ.runs).forEach((k) => { if (k.startsWith(pr)) delete FZ.runs[k]; }); fzRuns(); } }
      gmSave(g); location.hash = "#/gm"; renderGM(); window.scrollTo(0, 0);
    });
  }

  // one line of your record for a finished season
  function lineOf(X) {
    const { run, over } = gmNow(X);
    if (!over) return null;
    const d = run.R.detail, i = run.R.names.indexOf(X.team), z = statsOf(X, run), out = { y: YR(), pts: Math.round(d.pts[i]), r: d.made.includes(i) ? d.outRound[i] : 0, cup: run.R.names[Object.keys(d.outRound).find((k) => d.outRound[k] === 5)], rank: d.pts.filter((v) => v > d.pts[i]).length + 1 };
    if (!z) return out;
    const T = z.T[X.team], on = Object.entries(z.S).map(([id, q]) => ({ p: PBY[id], q })).filter((x) => x.p && x.q.gp && (run.W.teamOf[x.p.id] || x.p.team) === X.team);
    return Object.assign(out, { w: T.w, l: T.l, otl: T.otl, gf: T.gf, ga: T.ga, aw: awardsOf(X, run, true),
      sk: on.filter((x) => x.p.grp !== "G").sort((a, b) => b.q.g + b.q.a - a.q.g - a.q.a).map(({ p, q }) => [p.id, p.name, p.grp, q.gp, q.g, q.a]), gl: on.filter((x) => x.p.grp === "G").sort((a, b) => b.q.gp - a.q.gp).map(({ p, q }) => [p.id, p.name, q.gp, q.w, q.sa ? Math.round(1000 * (1 - q.ga / q.sa)) : 0]) });
  }
  /* ---- Team history: every season you've run ---- */
  function gmHistory(c, path) {
    const { g, A, t } = c, done = c.over && !hidden(A), H = (g.hist || []).concat(done ? [lineOf(A)] : []), sub = path[1] || "seasons", first = `<h1>History</h1>`;
    if (!H.length) return { html: `${first}<div class="card"><p class="small" style="margin:0">Finish a season and it's recorded here: your results, the awards, your team's records and your best players, for as long as you run the team.</p></div>${ownerLog(c)}` };
    const sum = (f) => H.reduce((a, h) => a + (f(h) || 0), 0), cups = H.filter((h) => h.r === 5).length, po = H.filter((h) => h.r > 0).length, bestS = H.slice().sort((a, b) => b.pts - a.pts)[0], mine = H.flatMap((h) => (h.aw || []).filter((a) => a[3] === t).map((a) => [h.y, a])), rec = H.filter((h) => h.w != null), nm = (id, n) => (PBY[id] ? gmp(PBY[id]) : esc(n)), top = (h) => (h.sk && h.sk[0] ? `${nm(h.sk[0][0], h.sk[0][1])} ${h.sk[0][4] + h.sk[0][5]}` : "–");
    const head = `${first}<div class="stats tight">${stat("Seasons", H.length, rec.length ? `${sum((h) => h.w)}-${sum((h) => h.l)}-${sum((h) => h.otl)} in all` : "")}${stat("Stanley Cups", cups, cups ? H.filter((h) => h.r === 5).map((h) => h.y + 1).join(", ") : "none yet")}${stat("Playoffs", `${po} of ${H.length}`, "seasons")}${stat("Best season", `${bestS.pts} pts`, seasonLabel(bestS.y))}${stat("Awards", mine.filter(([, a]) => a[1]).length, "won by your players")}</div>
      <div class="controls"><div class="seg wrap">${[["seasons", "Seasons"], ["awards", "Awards"], ["records", "Records"]].map(([k, l]) => `<a href="#/gm/history/${k}" class="${k === sub ? "on" : ""}">${l}</a>`).join("")}</div></div>`;
    if (sub === "awards") return { html: `${head}${mine.length ? `<div class="card"><h2 style="margin-top:0">Won by your team</h2><ul class="alist small">${mine.slice().reverse().map(([y, a]) => `<li><b>${seasonLabel(y)}:</b> ${TROPHIES.find(([k]) => k === a[0])[1]} (${TROPHIES.find(([k]) => k === a[0])[2]})${a[1] ? `, ${nm(a[1], a[2])}` : ""} <span class="muted">· ${esc(a[4])}</span></li>`).join("")}</ul></div>` : ""}${H.slice().reverse().map((h) => `<div class="card"><h2 style="margin-top:0">${seasonLabel(h.y)}</h2>${(h.aw || []).length ? `<ul class="alist small awards">${h.aw.map((a) => awardRow(a, t)).join("")}</ul>` : `<p class="small muted" style="margin:0">This season was played before awards were kept.</p>`}<p class="small" style="margin-bottom:0"><b>Stanley Cup:</b> ${h.cup === t ? "<b>you</b>" : esc(tname(h.cup))}</p></div>`).join("")}` };
    if (sub === "records") {
      const S = H.flatMap((h) => (h.sk || []).map((x) => ({ y: h.y, id: x[0], n: x[1], grp: x[2], gp: x[3], g: x[4], a: x[5], p: x[4] + x[5] }))), K = H.flatMap((h) => (h.gl || []).map((x) => ({ y: h.y, id: x[0], n: x[1], gp: x[2], w: x[3], sv: x[4] }))), one = (l, f) => l.slice().sort((a, b) => f(b) - f(a))[0], R = [["Points", one(S, (x) => x.p), (x) => x.p], ["Goals", one(S, (x) => x.g), (x) => x.g], ["Assists", one(S, (x) => x.a), (x) => x.a], ["Points, defenceman", one(S.filter((x) => x.grp === "D"), (x) => x.p), (x) => x.p], ["Wins, goalie", one(K, (x) => x.w), (x) => x.w], ["Save %, 30+ games", one(K.filter((x) => x.gp >= 30), (x) => x.sv), (x) => (x.sv / 1000).toFixed(3).replace(/^0/, "")]].filter(([, x]) => x);
      const by = {}; S.forEach((x) => { const b = by[x.id] = by[x.id] || { id: x.id, n: x.n, s: 0, gp: 0, g: 0, a: 0 }; b.s += 1; b.gp += x.gp; b.g += x.g; b.a += x.a; }); const all = Object.values(by).sort((a, b) => b.g + b.a - a.g - a.a).slice(0, 15);
      return { html: `${head}${R.length ? `<div class="card"><h2 style="margin-top:0">Best seasons for you</h2><ul class="alist small">${R.map(([l, x, f]) => `<li><b>${l}:</b> ${f(x)}, ${nm(x.id, x.n)} <span class="muted">${seasonLabel(x.y)}</span></li>`).join("")}</ul></div>
        <h2>Career with you</h2><div class="tablewrap stats"><table><thead><tr><th class="l sticky1">Player</th><th title="Seasons finished with your team">Seasons</th><th>GP</th><th>G</th><th>A</th><th>Pts</th></tr></thead><tbody>${all.map((x) => `<tr><td class="l sticky1">${nm(x.id, x.n)}</td><td class="num">${x.s}</td><td class="num">${x.gp}</td><td class="num">${x.g}</td><td class="num">${x.a}</td><td class="num"><b>${x.g + x.a}</b></td></tr>`).join("")}</tbody></table></div><p class="small muted">Counts the seasons a player finished with you, all of each season's games included${g.start ? "" : `. ${seasonLabel(2026)} includes the real games played before you took over`}.</p>` : `<div class="card"><p class="small" style="margin:0">These seasons were played before records were kept. The next one counts.</p></div>`}` };
    }
    const gr = Object.fromEntries((g.snaps || []).concat(done ? [fullSnap(c)] : []).map((x) => [x.y, gradeOfScore(seasonScore(x))]));
    return { html: `${head}<div class="tablewrap stats"><table data-noenh><thead><tr><th class="l sticky1">Season</th><th>Record</th><th>Pts</th><th title="Place in the league standings">League</th><th class="l">Result</th><th class="l">Top scorer</th><th class="l">Stanley Cup</th><th title="Your season grade">Grade</th></tr></thead><tbody>${H.slice().reverse().map((h) => `<tr class="${h.r === 5 ? "me" : ""}"><td class="l sticky1">${seasonLabel(h.y)}</td><td class="num">${h.w != null ? `${h.w}-${h.l}-${h.otl}` : "–"}</td><td class="num"><b>${h.pts}</b></td><td class="num">${ordinal(h.rank)}</td><td class="l">${ROUND_TXT[h.r]}</td><td class="l">${top(h)}</td><td class="l">${h.cup === t ? "<b>You</b>" : esc(tname(h.cup))}</td><td class="num">${gr[h.y] ? badge(gr[h.y]) : "–"}</td></tr>`).join("")}</tbody></table></div>${ownerLog(c)}<p class="small muted"><a href="#/gm/moves">Your moves and grades</a> · <a href="#/gm/review">Full review</a></p>` };
  }
  const nameOf = (p) => (PBY[p.id] ? gmp(p) : esc(p.name));
  const formText = (p) => (!p.fm ? "" : p.grp === "G" ? `${(p.fm[0] / 1000).toFixed(3).replace(/^0/, "")} save % last season` : `${p.fm[0]} points, ${p.fm[1]} expected`);
  // opening day: who got better or worse since last season, who joined, who left the game
  // opening day of a later season: who the projections like, where you stand, and the summer's biggest free-agent deals
  function previewCard(c) {
    const pr = D.teams.map((x) => ({ a: x.team, v: projOf(x) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v); if (pr.length < 16) return "";
    const me = pr.findIndex((x) => x.a === c.t), all = seasonsOf(c.g), k = all.indexOf(c.A), prev = k > 0 ? all[k - 1] : null, log = prev && prev.mkt && prev.mkt.log ? prev.mkt.log.filter((x) => PBY[x.p]).slice().sort((x, y) => y.aav - x.aav).slice(0, 6) : [];
    const row = (x, i) => `<li class="${x.a === c.t ? "me" : ""}">${i + 1}. ${esc(tname(x.a))} <span class="muted">${Math.round(x.v)} points</span></li>`;
    return `<div class="card"><h2 style="margin-top:0">Season preview</h2><div class="grid2"><div><p class="small" style="margin:0 0 4px"><b>The favourites</b> (projected points)</p><ul class="alist small">${pr.slice(0, 5).map(row).join("")}</ul>
      <p class="small" style="margin:6px 0 4px"><b>Projected last</b></p><ul class="alist small">${pr.slice(-3).map((x) => row(x, pr.indexOf(x))).join("")}</ul>${me >= 5 && me < pr.length - 3 ? `<p class="small"><b>You:</b> ${ordinal(me + 1)}, ${Math.round(pr[me].v)} points${c.odds != null ? `, ${pctSmart(c.odds)} to make the playoffs` : ""}.</p>` : ""}</div>
      ${log.length ? `<div><p class="small" style="margin:0 0 4px"><b>The summer's biggest signings</b></p><ul class="alist small">${log.map((x) => `<li class="${x.t === c.t ? "me" : ""}">${gmp(PBY[x.p])} to ${x.t === c.t ? "<b>you</b>" : esc(x.t)} <span class="muted">${money(x.aav)} × ${x.y}</span></li>`).join("")}</ul></div>` : ""}</div></div>`;
  }
  function newsCard(t) {
    const moved = PL.players.filter((p) => p.dv != null && p.status !== "prospect").sort((a, b) => b.dv - a.dv), mine = moved.filter((p) => p.team === t && Math.abs(p.dv) >= 0.3);
    if (!moved.length) return "";
    const it = (p, tm) => `<li>${nameOf(p)} <span class="muted small">${posOf(p)}, ${Math.floor(p.age)}${tm ? `, ${esc(p.team)}` : ""} · ${p.dv > 0 ? "up" : "down"} ${fmt1(Math.abs(p.dv))} to ${fmt1(((p.s[0] || 0) + (p.s[1] || 0) + (p.s[2] || 0)) / 3)} a season${p.fm ? ` · ${formText(p)}` : ""}</span></li>`, ul = (l, tm) => `<ul class="alist small">${l.map((p) => it(p, tm)).join("")}</ul>`;
    const kids = PL.players.filter((p) => p.status === "prospect" && p.team === t && p.dv != null && p.value >= 1).sort((a, b) => b.value - a.value).slice(0, 5);
    const ret = D.retired || [];
    return `<div class="card"><h2 style="margin-top:0">What changed since last season</h2>
      <p class="small">Age moves every player's outlook first: up into the mid-twenties, down from about 30. Then last season counts: scoring more than expected usually means a step forward, less means a step back. ${D.rv >= 6 ? "Expected means what his rate, ice time, linemates and opponents promised over the season. Play without the puck counts too, so a player can move against his points." : "There are some surprises either way."} Value is projected point shares above a call-up.</p>
      ${mine.length ? `<h3>Your players</h3>${ul(mine.length > 8 ? mine.slice(0, 4).concat(mine.slice(-4)) : mine)}` : ""}
      ${kids.length ? `<h3>Your top prospects</h3><ul class="alist small">${kids.map((p) => `<li>${nameOf(p)} <span class="muted small">${posOf(p)}, ${Math.floor(p.age)} · value ${fmt1(p.value)}${p.dv >= 0.05 ? " · rising" : p.dv <= -0.05 ? " · slipping" : ""}</span></li>`).join("")}</ul>` : ""}
      <details class="tableview"><summary>Around the league</summary><h3>Biggest steps forward</h3>${ul(moved.slice(0, 5), 1)}<h3>Biggest steps back</h3>${ul(moved.slice(-5).reverse(), 1)}${ret.length ? `<p class="small"><b>No longer in the NHL:</b> ${ret.slice(0, 15).map(esc).join(", ")}${ret.length > 15 ? ` and ${ret.length - 15} other veterans` : ""}.</p>` : ""}</details></div>`;
  }
  // the draft, held after the lottery: pick one of three prospects at each of your picks
  function draftCard(X, S, locked, old) {
    if (!S.draft.length) return "";
    const t = S.t, mine = S.draft.filter((x) => x.team === t), odds = (x) => { const p = x.p, m = p.s.slice(1, 11).reduce((a, v) => a + v, 0), cv = spreadOf(m) * (p.spread || 1); return [beats(10, m, cv), beats(50, m, cv), beats(90, m, cv)]; };
    const say = (x) => { const [a, b, c] = odds(x); return `${posOf(x.p)} · ${pctSmart(a)} regular, ${pctSmart(b)} star${x.no <= 32 ? `, ${pctSmart(c)} superstar` : ""}`; };
    const pick = (x) => `<div class="fa" style="display:block"><b>#${x.no}</b> <span class="muted small">round ${x.round}${x.orig !== t ? `, from ${esc(x.orig)}` : ""}</span>${locked || x.round > 3 ? `<div class="small">${esc(x.p.name)}, ${say(x)}${from(x.p) ? `<br><span class="muted">${from(x.p)}</span>` : ""}</div>` : PICK_KINDS.map(([l], k) => { const q = { p: prospectAt(X, S.y1, x.no, x.round, t, k) }; return `<label class="small" style="display:block;margin-top:6px;cursor:pointer"><input type="radio" name="dr${x.no}" data-dr="${x.no}" value="${k}" ${k === x.kind ? "checked" : ""}> <b>${l}:</b> ${esc(q.p.name)}, ${say(q)}</label>`; }).join("")}</div>`;
    const from = fromOf;
    return `<div class="card" ${old ? "" : 'id="draft"'}><h2 style="margin-top:0">The ${S.y1} draft</h2>
      ${mine.length ? `<p class="small">${locked ? "Your picks:" : "Your picks. At each one in the first three rounds you can choose: the best available, a boom-or-bust prospect (same average, wider spread) or a safer one."}</p>${mine.map(pick).join("")}<div style="border-top:1px solid var(--line);height:8px"></div>` : `<p class="small">You had no picks in this draft.</p>`}
      ${everyPick(S.draft, t)}
      <p class="small muted">Draftees are made up: names and positions are random, and their chances come from how real picks at each slot turned out. Over ten seasons, a regular gives 10+ point shares above a call-up, a star 50+ and a superstar 90+. Most need two to four years.</p></div>`;
  }
  // an offer's pieces, with what you'd want to know about each
  const pieceText = (c, from, ret) => {
    const v = assetVal(c).bal;
    if (c[0] === "k") return `<li>${codeText(c, from)} <span class="muted small">· value ${fmt1(v)}</span></li>`;
    const p = PBY[+c.slice(1)], pct = (ret || {})[c] || 0;
    if (p.pick) return `<li>${codeText(c, from)} <span class="muted small">· value ${fmt1(v)}</span></li>`;
    const fit = HC && from !== HC.t ? fitNow(HC, p) : "";
    return `<li>${codeText(c, from, ret)}${tagOf(p)} <span class="muted small">· ${posOf(p)}, ${Math.floor(p.age)}${fit ? ` · <b>${fit}</b>` : ""} · value ${fmt1(v)}${p.aav != null && p.status === "roster" ? ` · ${money(p.aav * (1 - pct / 100))}${p.aav_est ? "*" : ""}${p.exp ? ` through ${p.ext ? p.ext[2] : p.exp}` : ""}` : ""}${HC && hurtNow(HC, p) ? ` · <b class="loss">hurt (${esc(injName(HC.A, p, hurtNow(HC, p)))}), ${backText(hurtNow(HC, p))}</b>` : ""}</span></li>`;
  };
  let HC = null;                                  // the page being drawn, for the injury labels
  function offersCard(g, list, W, pos, sum) {
    const t = g.team, ok = (o) => o.give.every((c) => holds(W, t, c)) && o.get.every((c) => holds(W, o.from, c));
    const open = list.filter((o) => o.st === "open" && ok(o)), other = list.filter((o) => o.st !== "open" || !ok(o));
    const letter = (r) => GRADES.find(([x]) => r >= x);
    const rp = (cs) => cs.reduce((a, c) => { const p = c[0] === "p" ? PBY[+c.slice(1)] : null; return a + (p && p.status === "roster" ? rpOf(p) : 0); }, 0);
    const cap = (cs, ret) => cs.reduce((a, c) => { const p = c[0] === "p" ? PBY[+c.slice(1)] : null; return a + (p && p.status === "roster" ? (p.aav || 0) * (1 - (ret[c] || 0) / 100) : 0); }, 0);
    const roomNow = (a) => roomWith(teamCap(a).space - (W.capDelta[a] || 0), sum ? 0 : reliefOf(g, W, a, pos));
    const link = (o) => `#/gmtrade?a=${t}&b=${o.from}&ma=${o.modes[0]}&mb=${o.modes[1]}&ga=${o.give.join(".")}&gb=${o.get.join(".")}${Object.keys(o.ret).length ? `&ret=${Object.entries(o.ret).map(([c, r]) => `${c}~${r}`).join(".")}` : ""}`;
    const card = (o) => {
      const [, l1, w1] = letter(o.r[0]), [, l2] = letter(o.r[1]), dr = rp(o.get) - rp(o.give), dc = cap(o.get, o.ret) - cap(o.give, o.ret);
      return `<div class="offer"><div class="gcard" style="margin:0 0 4px"><div class="grade g${l1.replace("+", "p")}">${l1}</div><div><b>${esc(team(o.from).name)}</b><br><span class="small muted">${w1} for you (${MODES[o.modes[0]].label.toLowerCase()}) · ${l2} for them (${MODES[o.modes[1]].label.toLowerCase()})</span></div></div>
        <div class="small"><b>You get</b><ul class="alist small">${o.get.map((c) => pieceText(c, o.from, o.ret)).join("")}</ul><b>You give</b><ul class="alist small">${o.give.map((c) => pieceText(c, t, o.ret)).join("") || "<li>nothing</li>"}</ul></div>
        <div class="small muted" style="margin:4px 0 6px">${Math.abs(dr) < 0.05 && Math.abs(dc) < 0.005 ? `${sum ? "Next season" : "This season"}: no change to your roster or cap` : `${sum ? "Next season" : "This season"}: roster strength ${sgn(dr)} goals per 82 · cap ${dc > 0 ? "+" : ""}${money(dc)}`}${PL.meta.contracts ? `<br>Cap room after: you ${money(roomNow(t) - dc)} · ${esc(tname(o.from))} ${((r) => (D.capRoom || r >= MIN_ROOM ? money(r + dc) : `<abbr title="The site's cap figures for teams near the cap run high (injured players and estimated cap hits count), so like the trade engine this takes them to have at least ${money(MIN_ROOM)} of room">${money(MIN_ROOM + dc)}*</abbr>`))(roomNow(o.from))}` : ""}</div>
        ${o.up ? `<div class="small" style="margin-bottom:6px"><b>They improved it.</b> This is their best offer.</div>` : o.final ? `<div class="small" style="margin-bottom:6px"><b>They said no to more.</b> The offer still stands.</div>` : ""}
        <button class="btn" data-offer="${o.id}" data-act="yes">Accept</button> ${o.asked ? "" : `<button class="more" data-offer="${o.id}" data-act="more">Ask for more</button>`} <button class="more" data-offer="${o.id}" data-act="no">Decline</button> <a class="small nw" style="margin-left:6px" href="${link(o)}">Change it yourself</a></div>`;
    };
    const past = other.map((o) => `${esc(team(o.from).name)}: ${o.st === "yes" ? "accepted" : o.st === "no" ? "declined" : o.st === "gone" ? "they walked away when you asked for more" : "no longer possible after your other moves"}`);
    if (sum) return { n: open.length, html: `${open.length ? open.map(card).join("") : `<p class="small muted">${list.length ? "No offers left." : "Nobody is calling."}${sum.more ? ` ${sum.more}` : ""}</p>`}${past.length ? `<p class="small muted">${past.join(" · ")}</p>` : ""}${open.length ? `<p class="small muted">${sum.foot}</p>` : ""}` };
    return `<div class="card"><h2 style="margin-top:0">Offers to you</h2>
      ${open.length ? open.map(card).join("") : `<p class="small muted">${list.length ? "No offers left." : "Nobody has called."} ${pos < stopDays().length ? "More calls come at the next stop." : "The season plays out from here."}</p>`}
      ${past.length ? `<p class="small muted">${past.join(" · ")}</p>` : ""}
      ${open.length ? `<p class="small muted">Teams open with a package that suits them. Asking for more gets you their best offer if they have one, but one time in four they walk away. Offers last until you play on.</p>` : ""}</div>`;
  }


  /* ---------------- The coming draft ---------------- */
  let drv = { pos: "all", n: 64, last: false };
  function renderDraftClass() {
    setTab("draft");
    if (!DR) { app.innerHTML = `<h1>Draft board</h1><p>Couldn't load the draft board. Try refreshing.</p>`; return; }
    const wait = DR.status === "waiting", last = wait || drv.last, y = last ? DR.last.year : DR.year, b = last ? DR.last.board : DR.board, T = DR.test, grp = (x) => (x.pos === "D" || x.pos === "G" ? x.pos : "F"), l = b.filter((x) => drv.pos === "all" || grp(x) === drv.pos), shown = l.slice(0, drv.n);
    const ht = (h) => (h ? `${Math.floor(h / 12)}'${h % 12}"` : "–"), usual = (x) => (x.hi >= 999 ? `#${x.lo} or later` : `#${x.lo}–${x.hi}`);
    const row = (x) => `<tr><td class="num">${x.n}</td><td class="l sticky1"><div class="teamcell"><b>${esc(x.name)}</b><span>${x.pos} · ${esc(x.club || "")}${x.lg ? ` (${esc(x.lg)})` : ""}</span></div></td><td class="l">${esc(x.list)} ${x.rank}</td><td class="num"><b>#${x.eq}</b></td><td class="num">${pctSmart(x.reg)}</td><td class="num">${pctSmart(x.star)}</td><td class="l">${usual(x)}</td>${last ? `<td class="num">${x.pick ? `#${x.pick}` : "–"}</td><td class="l">${x.by || ""}</td>` : `<td class="num">${x.age.toFixed(1)}</td><td class="num">${ht(x.h)}</td><td class="num">${x.w || "–"}</td>`}</tr>`;
    app.innerHTML = `<h1>${DR.year} draft board</h1>
      <p class="lede">NHL Central Scouting ranks North American skaters, international skaters and goalies on four separate lists. This puts everyone on one board, by what players at each spot on those lists have gone on to do.</p>
      ${wait ? `<div class="card"><b>The ${DR.year} list isn't out yet.</b> <span class="small">Central Scouting's midterm rankings usually come in the second week of January (January 12 last season). The board fills in by itself within a day of the release. Until then, here is the same board for ${DR.last.year}, made only from that January's lists, next to where each player went.</span></div>` : `<div class="controls"><div class="seg" role="group">${[[false, DR.year], [true, `${DR.last.year}, and where they went`]].map(([v, t]) => `<button data-dl="${v ? 1 : ""}" aria-pressed="${drv.last === v}">${t}</button>`).join("")}</div></div>`}
      <div class="card small"><b>Does it work?</b> On the ${T.years[0]}–${T.years[1]} drafts, each ranked without using its own results, the first 32 names on this January board produced ${T.board32} point shares above a call-up in their first ten seasons. The 32 players teams really took first, five months later, produced ${T.teams32}. So a January list gets you about ${Math.round(100 * T.board32 / T.teams32)}% of the way to the teams' own first round, and it beat them in ${T.beat} of ${T.years[1] - T.years[0] + 1} drafts.</div>
      <div class="controls"><div class="seg" role="group" aria-label="Position">${[["all", "All"], ["F", "F"], ["D", "D"], ["G", "Goalies"]].map(([v, t]) => `<button data-dp="${v}" aria-pressed="${drv.pos === v}">${t}</button>`).join("")}</div></div>
      <div class="tablewrap stats"><table><thead><tr><th>#</th><th class="l sticky1">Player</th><th class="l" title="Which Central Scouting list he's on, and his midterm rank there">List</th><th title="The draft pick whose players have given as much in ten seasons as players ranked here">Worth pick</th><th title="Chance he gives 10 or more point shares above a call-up in ten seasons">Regular</th><th title="Chance of 50 or more">Star</th><th class="l" title="Where the middle 60% of players at this spot have been picked">Usually goes</th>${last ? `<th title="Where he was picked">Went</th><th class="l">To</th>` : `<th>Age</th><th title="Height">Ht</th><th title="Weight in pounds">Wt</th>`}</tr></thead><tbody>${shown.map(row).join("")}</tbody></table></div>
      ${l.length > drv.n ? `<p><button class="more" id="drmore">Show more</button></p>` : ""}
      <p class="small muted">Fit on ${T.players.toLocaleString()} players ranked in January from 2008 to 2016, with their results through ten seasons: rank on each list, age and position. Height and league were tried and didn't improve drafts the fit hadn't seen. It knows nothing about this season's scoring: no free source publishes statistics for the whole class. Chances and usual picks come from past players at about the same spot on this board.</p>`;
    app.querySelectorAll("[data-dp]").forEach((x) => { x.onclick = () => { drv.pos = x.dataset.dp; renderDraftClass(); }; });
    app.querySelectorAll("[data-dl]").forEach((x) => { x.onclick = () => { drv.last = !!x.dataset.dl; renderDraftClass(); }; });
    const m = document.getElementById("drmore"); if (m) m.onclick = () => { drv.n += 100; renderDraftClass(); };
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
    const WHY = {}, why = (key, text) => { WHY[key] = text; return ` class="click" data-why="${key}" title="Tap for why"`; };
    const gapTable = (rows, grp, dir) => `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th title="Rank in points per 82 games over this season and last">Points rank</th><th title="Rank in expected goal impact this season">Impact rank</th></tr></thead><tbody>
      ${rows.map(([id, a, v]) => `<tr${PBY[id] ? why(`b${dir}${id}`, whyText(PBY[id], dir)) : ""}><td class="l">${link(id)}</td><td class="num">${ordinal(a)}</td><td class="num">${ordinal(v)}</td></tr>`).join("")}</tbody></table></div>`;
    const bs = m.box_score || {};
    const gaps = ["F", "D"].filter((g) => bs[g]).map((g) => `<h3>${g === "F" ? "Forwards" : "Defencemen"} (${bs[g].n} regulars)</h3>
      <div class="grid2"><div><h4>Overrated by the box score</h4>${gapTable(bs[g].over, g, -1)}</div><div><h4>Underrated by the box score</h4>${gapTable(bs[g].under, g, 1)}</div></div>`).join("");
    // goalies: the box score (goals against average) against goals saved above what the shots they faced usually produce
    const C = sigCtx(), gl = C.pop.G.filter((x) => x.gaa != null), hasX = gl.filter((x) => x.xga && x.xga[2] >= 150).length >= 20;
    const gq = (x) => (hasX ? (x.xga && x.xga[2] >= 150 ? x.xga[0] - x.xga[1] : null) : x.sv), glx = gl.filter((x) => gq(x) != null);
    const gaaR = new Map(glx.slice().sort((a, b) => a.gaa - b.gaa).map((x, i) => [x.id, i + 1])), qR = new Map(glx.slice().sort((a, b) => gq(b) - gq(a)).map((x, i) => [x.id, i + 1]));
    const gOver = glx.filter((x) => gaaR.get(x.id) <= 25 && qR.get(x.id) - gaaR.get(x.id) >= 8).sort((a, b) => (qR.get(b.id) - gaaR.get(b.id)) - (qR.get(a.id) - gaaR.get(a.id))).slice(0, 6);
    const gUnder = glx.filter((x) => qR.get(x.id) <= 30 && gaaR.get(x.id) - qR.get(x.id) >= 8).sort((a, b) => (gaaR.get(b.id) - qR.get(b.id)) - (gaaR.get(a.id) - qR.get(a.id))).slice(0, 6);
    const qTxt = (x) => (hasX ? `${gq(x) >= 0 ? "+" : "−"}${Math.abs(gq(x)).toFixed(1)}` : sv3x(x.sv));
    const gTable = (l, dir) => (l.length ? `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Goalie</th><th title="Goals against average this season, and its rank">GAA</th><th title="${hasX ? "Goals saved above what an average goalie would allow on the same shots, and its rank" : "Save % this season, and its rank"}">${hasX ? "Saved above expected" : "Save %"}</th></tr></thead><tbody>
      ${l.map((x) => `<tr${why(`g${dir}${x.id}`, gWhy(x, dir))}><td class="l">${link(x.id)}</td><td class="num">${x.gaa.toFixed(2)} <span class="muted small">${ordinal(gaaR.get(x.id))}</span></td><td class="num">${qTxt(x)} <span class="muted small">${ordinal(qR.get(x.id))}</span></td></tr>`).join("")}</tbody></table></div>` : `<p class="small muted">None this season.</p>`);
    const gWhy = (x, dir) => {
      const T = TST && TST[x.team], tl = TST ? Object.values(TST).filter((t) => t.sapg) : [], sr = T && T.sapg ? tl.filter((t) => t.sapg < T.sapg).length + 1 : null;
      const lead = `His ${x.gaa.toFixed(2)} goals against average is ${ordinal(gaaR.get(x.id))} of ${glx.length}, but his ${hasX ? `goals saved above expected (${qTxt(x)})` : `save % (${qTxt(x)})`} is ${ordinal(qR.get(x.id))}.`;
      const shots = sr ? ` His team allows ${T.sapg.toFixed(1)} shots a game, the ${sr === 1 ? "fewest" : sr === tl.length ? "most" : `${ordinal(dir < 0 ? sr : tl.length - sr + 1)} ${dir < 0 ? "fewest" : "most"}`} in the league${dir < 0 ? sr <= 10 ? ", which keeps his goals against down." : "." : sr >= tl.length - 9 ? ", which pushes his goals against up." : "."}` : "";
      const rest = signalsOf(x).filter((y) => ["gsax", "shots", "rec", "sv", "luck"].includes(y.k) && (y.side === dir || y.side === 0)).sort((a, b) => b.s - a.s).slice(0, 2).map((y) => " " + y.t).join("");
      return lead + shots + rest;
    };
    const goalies = glx.length >= 20 ? `<h3>Goalies (${glx.length} with ${C.q}+ games)</h3>
      <p class="small">Goals against average and wins depend on the team in front of a goalie. ${hasX ? "Goals saved above expected compares the goals he allowed with what an average goalie would allow on the same shots, from where and how each was shot (the site's expected-goals model, all situations)." : "Save % is a fairer test until the site's shot data for goalies is in (it comes with the weekly shot-quality update)."} Overrated: a good goals against average, but ${hasX ? "few goals saved above expected" : "an ordinary save %"}. Underrated: the reverse.</p>
      <div class="grid2"><div><h4>Overrated by the box score</h4>${gTable(gOver, -1)}</div><div><h4>Underrated by the box score</h4>${gTable(gUnder, 1)}</div></div>` : "";
    // teams: record against how they've played, and luck
    const TS2 = D.teams.filter((t) => TST && TST[t.team] && TST[t.team].gp >= 10).map((t) => {
      const x = TST[t.team], gp = x.gp, sh = x.sfpg ? x.gf / (x.sfpg * gp) : null, sv = x.sapg ? 1 - x.ga / (x.sapg * gp) : null, x5 = x.xg && x.xg[0] + x.xg[1] > 0 ? x.xg[0] / (x.xg[0] + x.xg[1]) : null;
      return { a: t.team, name: team(t.team).name, x, gp, ptpct: x.ptpct, sh, sv, pdo: sh != null && sv != null ? (sh + sv) * 100 : null, x5, rs: x.roster_gd82, luck: x.xpts != null ? x.pts - x.xpts : null };
    });
    const by = (l, k, desc = true) => new Map(l.filter((r) => r[k] != null).slice().sort((a, b) => (desc ? b[k] - a[k] : a[k] - b[k])).map((r, i) => [r.a, i + 1]));
    const useX = TS2.filter((r) => r.x5 != null).length >= 30, qk = useX ? "x5" : "rs", ptR = by(TS2, "ptpct"), qkR = by(TS2, qk), lgSh = TS2.reduce((a, r) => a + r.x.gf, 0) / Math.max(1, TS2.reduce((a, r) => a + (r.x.sfpg || 0) * r.gp, 0)), lgSv = 1 - TS2.reduce((a, r) => a + r.x.ga, 0) / Math.max(1, TS2.reduce((a, r) => a + (r.x.sapg || 0) * r.gp, 0));
    const qLabel = useX ? "share of expected goals at 5-on-5" : "roster strength", qVal = (r) => (useX ? pct(r.x5, 1) : `${r.rs > 0 ? "+" : ""}${Math.round(r.rs)}`);
    const pdoTxt = (r) => (r.pdo == null ? "" : ` Their shooting (${pct(r.sh, 1)}) and save % (${sv3x(r.sv)}) add up to ${r.pdo.toFixed(1)}, against a league average of ${((lgSh + lgSv) * 100).toFixed(1)}; numbers far from it tend to drift back.`);
    const luckTxt = (r) => (r.luck == null ? "" : Math.abs(r.luck) < 2.5 ? "" : ` They have ${Math.abs(Math.round(r.luck))} point${Math.abs(Math.round(r.luck)) === 1 ? "" : "s"} ${r.luck > 0 ? "more" : "fewer"} than teams with their goal differential (${r.x.gd > 0 ? "+" : ""}${r.x.gd} in ${r.gp} games) usually get${r.x.sow != null ? `, and they're ${r.x.sow}-${r.x.sol} in shootouts` : ""}.`);
    const tOver = TS2.filter((r) => qkR.get(r.a) - ptR.get(r.a) >= 8 && ptR.get(r.a) <= 20).sort((a, b) => (qkR.get(b.a) - ptR.get(b.a)) - (qkR.get(a.a) - ptR.get(a.a))).slice(0, 5);
    const tUnder = TS2.filter((r) => ptR.get(r.a) - qkR.get(r.a) >= 8 && qkR.get(r.a) <= 20).sort((a, b) => (ptR.get(b.a) - qkR.get(b.a)) - (ptR.get(a.a) - qkR.get(a.a))).slice(0, 5);
    const tWhy = (r, dir) => `The ${esc(r.name)} are ${ordinal(ptR.get(r.a))} in points percentage (${pct(r.ptpct, 1)}) but ${ordinal(qkR.get(r.a))} in ${qLabel} (${qVal(r)}): ${dir < 0 ? "winning more than their play suggests." : "playing better than their record."}${pdoTxt(r)}${luckTxt(r)}`;
    const tLink = (r) => `<a href="#/team/${r.a}">${esc(r.name)}</a>`;
    const tTable = (l, dir) => (l.length ? `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Team</th><th title="Points percentage, and its rank">Points %</th><th title="${useX ? "Share of the expected goals at 5-on-5 (shot quality from the site's model), and its rank" : "Expected goal differential per 82 from the roster, and its rank"}">${useX ? "xG share" : "Roster"}</th></tr></thead><tbody>
      ${l.map((r) => `<tr${why(`t${dir}${r.a}`, tWhy(r, dir))}><td class="l">${tLink(r)}</td><td class="num">${pct(r.ptpct, 1)} <span class="muted small">${ordinal(ptR.get(r.a))}</span></td><td class="num">${qVal(r)} <span class="muted small">${ordinal(qkR.get(r.a))}</span></td></tr>`).join("")}</tbody></table></div>` : `<p class="small muted">None by much this season.</p>`);
    const teamsOU = TS2.length >= 30 ? `<h3>Teams</h3><p class="small">Points percentage against ${useX ? "each team's share of the expected goals at 5-on-5 (where and how the shots came from, both ways)" : "roster strength (what each roster is expected to do, from player projections and shot quality)"}, the better guide to what comes next. Lists show teams eight or more places apart.</p>
      <div class="grid2"><div><h4>Record better than their play</h4>${tTable(tOver, -1)}</div><div><h4>Play better than their record</h4>${tTable(tUnder, 1)}</div></div>` : "";
    const lucky = TS2.filter((r) => r.luck != null).sort((a, b) => b.luck - a.luck), lt = (l, dir) => `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Team</th><th>Pts</th><th title="Points teams with this goal differential usually have after this many games">Usual</th><th title="Shooting % plus save %, times 100 (league average shown below)">PDO</th></tr></thead><tbody>
      ${l.map((r) => `<tr${why(`l${dir}${r.a}`, `${luckTxt(r).trim() || "Close to what their goal differential usually earns."}${pdoTxt(r)}`)}><td class="l">${tLink(r)}</td><td class="num"><b>${r.x.pts}</b></td><td class="num">${Math.round(r.x.xpts)} <span class="muted small">${r.luck > 0 ? "+" : "−"}${Math.abs(r.luck).toFixed(0)}</span></td><td class="num">${r.pdo != null ? r.pdo.toFixed(1) : "–"}</td></tr>`).join("")}</tbody></table></div>`;
    const shooters = PL.players.filter((x) => x.status === "roster" && x.grp !== "G" && x.sog >= 40).map((x) => { const lk = shotLuck(x); return lk ? { p: x, ex: lk[0], usual: lk[1], d: x.g - lk[0] } : null; }).filter(Boolean);
    const st = (l) => `<div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th title="Goals and shots this season">G / shots</th><th title="Shooting % this season, then his usual (career, pulled toward the league's rate)">Sh% (usual)</th><th title="Goals against what his shots usually bring">Diff</th></tr></thead><tbody>
      ${l.map((r) => `<tr${why(`s${r.p.id}`, whyText(r.p, 0))}><td class="l">${link(r.p.id)}</td><td class="num">${r.p.g} / ${r.p.sog}</td><td class="num">${pct(r.p.g / r.p.sog, 1)} <span class="muted small">(${pct(r.usual, 1)})</span></td><td class="num">${r.d > 0 ? "+" : "−"}${Math.abs(r.d).toFixed(1)}</td></tr>`).join("")}</tbody></table></div>`;
    const luckS = lucky.length >= 30 ? `<h2>Lucky and unlucky</h2>
      <p class="small">Teams: points against what their goal differential usually earns over the same games (fit on ${TLK ? `${TLK.n} team-seasons since ${seasonLabel(Math.floor(TLK.seasons[0] / 10000))}` : "every season since 2005–06"}; one point of goal differential a game is worth about ${TLK ? TLK.b.toFixed(2) : "0.34"} points a game). The gap is mostly one-goal games, overtime and shootouts, which even out. PDO adds a team's shooting % and save %: far from the league average (${((lgSh + lgSv) * 100).toFixed(1)}) it usually drifts back.</p>
      <div class="grid2"><div><h4>Luckiest teams</h4>${lt(lucky.slice(0, 5), 1)}</div><div><h4>Unluckiest teams</h4>${lt(lucky.slice(-5).reverse(), -1)}</div></div>
      ${shooters.length >= 50 ? `<h3>Shooters running hot and cold</h3><p class="small">Goals against what each player's shots usually bring: his career shooting % before this season, pulled toward the league's rate as if he'd taken 300 more shots at it (so a short career doesn't count for too much). Players with 40+ shots.</p>
      <div class="grid2"><div><h4>Hot</h4>${st(shooters.slice().sort((a, b) => b.d - a.d).slice(0, 8))}</div><div><h4>Cold</h4>${st(shooters.slice().sort((a, b) => a.d - b.d).slice(0, 8))}</div></div>` : ""}` : "";
    const bo = PL.players.filter((p) => p.bo && p.bo[2] > 0 && p.status === "roster").sort((a, b) => b.bo[2] - a.bo[2]).slice(0, 15);
    const buy = bo.length ? `<h2>Buyout candidates (summer 2027)</h2>
      <p class="small">Contracts where buying the player out after this season is worth more than keeping him: the buyout's cap charges cost less in value than what he's expected to give on that contract. A buyout costs two-thirds of the remaining salary (one-third under age 26), spread over twice the remaining years. Assumes the salary is flat at the cap hit; signing bonuses and actual salary by year can change the real figures.</p>
      <div class="tablewrap"><table data-noenh><thead><tr><th class="l">Player</th><th>Cap hit</th><th>Buyout charge</th><th>Saves now</th><th title="Trade value gained by buying him out instead of keeping him">Gain</th></tr></thead><tbody>
      ${bo.map((p) => `<tr><td class="l">${link(p.id)}</td><td class="num">${money(p.aav)}</td><td class="num">${money(p.bo[0])} × ${p.bo[1]}</td><td class="num">${money(p.bo[3])}/yr</td><td class="num">+${fmt1(p.bo[2])}</td></tr>`).join("")}</tbody></table></div>` : "";
    app.innerHTML = `<h1>Insights</h1>
      <p class="lede">Where the numbers disagree with the box score and the standings, who's been lucky, the best team money can buy under the cap, and contracts worth buying out.</p>
      ${perfect}
      <h2>Overrated and underrated by the box score</h2>
      <p class="small">Points per 82 games over this season and last against expected goal impact this season (the site's player projections plus 5-on-5 shot quality, the same numbers used for playoff odds). Overrated: scores like a top player, but his team doesn't do better with him than his points suggest (often power-play points or poor defence). Underrated: few points, but his team outscores opponents with him. Lists show players near the top of one ranking. <b>Tap a row for why.</b></p>
      ${gaps}
      ${goalies}
      ${teamsOU}
      ${luckS}
      ${buy}`;
    app.querySelectorAll("[data-why]").forEach((tr) => tr.onclick = (e) => {
      if (e.target.closest("a")) return;
      const nx = tr.nextElementSibling;
      if (nx && nx.classList.contains("whyrow")) { nx.remove(); tr.classList.remove("open"); return; }
      const r = document.createElement("tr"); r.className = "whyrow"; r.innerHTML = `<td colspan="${tr.children.length}">${WHY[tr.dataset.why]}</td>`; tr.after(r); tr.classList.add("open");
    });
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
      ${list.map((p) => `<tr class="click" data-player="${p.id}"><td class="l sticky1"><div class="teamcell"><b>${esc(p.name)}</b><span>${posOf(p)}</span></div></td><td class="num"><b>${fmt1(p.value)}</b></td><td class="num">${fmt1(p.age)}</td><td class="l">${esc(p.last_team || "–")}</td><td class="num">${p.gp_last}</td><td class="num">${fmt1(p.ps_last)}</td><td class="num">${fmt1(nextYr(p))}</td><td class="num">${money(p.fair)}</td></tr>`).join("") || `<tr><td class="l muted" colspan="8">No unsigned players found right now.</td></tr>`}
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
      <p><b>Goalies</b> are projected in two parts. <b>Quality:</b> save % above league average over his last four seasons (recent ones weigh more), pulled toward average by the amount that best predicted the next season's save % for every goalie since 2000. Then it's adjusted for age, since goalies slip a little each year after about 30. <b>Workload:</b> shots he'll face each future season, from his recent shots, quality and age (zero once he's out of the NHL). Goalie save % is the hardest number in hockey to predict, so goalie values are less certain than skaters'. Young starters rank high among goalies because they have many seasons ahead.</p>
      <p><b>How much a goalie counts next to a skater.</b> Tested the same way as shot quality (below): for every season from 2008–09 to 2025–26, both models refit on earlier seasons only, next season's projections added up by the games each player really played for each team (554 team-seasons), and team goal differential compared with the skaters' total and the goalies' total. Per projected point share, a goalie's projection predicted about a quarter as much goal differential as a skater's (0.23; somewhere between about 0 and 0.55 in 90% of resamples of whole seasons), and about a third (0.34–0.38) for goalies new to their team, which is what a trade creates. Counting goalies at 0.2–0.3 predicted team results best on seasons left out of the fit. Part of the reason is point shares themselves: they give most of a goalie's saves to the skaters in front of him (the goalie keeps 2/7), so the skaters' projections already carry them. So ${GC() < 1 ? `goalies' projected point shares count <b>${GC()}</b>` : "goalies' projected point shares will count 0.3"} in trade value and roster strength. Their fair cap hits are still what teams pay for goalies like them, so an expensive goalie's contract usually costs more than his play is worth. GM games begun before December 19, 2026 switch to this in their next summer.</p>
      <p><b>Prospects</b> (fewer than 82 NHL games) are valued by what past prospects like them went on to do: drafted skaters from 2005–2019, matched on draft slot, age, league and points per game in that league each season after their draft. League strength is learned from the data (a point per game in the NCAA is worth more than one in the OHL, for example). On drafts the model wasn't fit on, it predicted NHL results better than draft slot alone (correlation about 0.65 vs 0.44 for forwards, 0.52 vs 0.39 for defencemen). Goalie prospects, and skaters without a usable season, are valued from draft slot. Young players with some NHL games get a mix, weighted by games played.</p>
      <h2>3. Pick values</h2>
      <p>Each overall pick has a career value: the same log-quadratic curve as "When Losing Pays", re-fit counting only point shares above replacement on drafts 2000–2016. Careers still under way count what the player has produced so far, scaled up by the share of a career past draftees from his pick range produced in that many seasons. (Fit on 2000–2009 alone, the curve undershot what later picks from the 2005–2016 drafts actually produced in their first ten seasons by about a third; first overall picks matched it: 73 point shares above replacement in ten seasons against 64 expected, well within the spread of a 12-player sample.) Its trade value spreads that career over the seasons after the draft the way past careers unfolded, then applies the 10%-per-season discount. It also counts the entry-level deal the pick will sign: a drafted player's first pro seasons come at the entry-level maximum, which is worth as much as any other cheap contract (see Contracts in trade value). A 2027 #1 pick is worth about ${fmt1(D.curve[0].trade[0])} in trade value; a 2027 #32 pick about ${fmt1(D.curve[31].trade[0])}.</p>
      <p>Pick numbers aren't known until the season ends, so the rest of the season is simulated ${D.sims.toLocaleString()} times (${st.remaining_games} games remain). Each team's strength is its share of goals this season, pulled toward what its current roster is expected to do${st.roster_prior ? ` as if it had also played ${Math.round(st.k_roster)} games at that level` : ` (league average, ${st.k_regress} games)`}. The roster's level is its expected goal differential per 82 games from each player's projection made before this season plus his 5-on-5 shot quality, weighted the way the team backtest found (see Defense and shot quality). How many games it's worth comes from the same test: the roster estimate's error compared with the luck in an 82-game goal differential (the standard 35 games of .500 for goal share alone). So a trade changes a team's strength, and a hot or cold start counts, but not for everything. Teams with no roster estimate fall back to league average over ${st.k_regress} games. Home teams get a small edge and about ${Math.round(st.p_ot * 100)}% of games go to overtime. Each simulated season sets the playoff field, plays the playoffs and draws the 2027 lottery under the current rules: two drawings, the worst team's 18.5% odds, a 10-spot limit on moving up, and no team moving up by lottery more than twice in five years. Rounds 2–7 follow reverse standings. For 2028 and 2029, each season's ranking is a noisy copy of the year before (correlation ${st.rho}), then its own lottery.</p>
      <h2>4. Trade grades and team types</h2>
      <p>A trade is graded for each team by comparing the value it gets with the value it gives. Teams value time differently, so each side uses a team type:</p>
      <ul>${Object.values(MODES).map((m) => `<li><b>${m.label}:</b> ${m.desc}.</li>`).join("")}</ul>
      <p>The site picks a type from playoff odds (win now above 60%, rebuilding below 25%, balanced otherwise), and you can change it in the trade builder. <b>Quality over quantity:</b> on each side the best piece counts in full, the 2nd 80%, the 3rd 65%, the 4th 45%, the 5th 25%, the 6th 10% and the rest nothing, so several small pieces can't add up to a star. A grade is the difference divided by the bigger side plus 10 (the extra 10 keeps small trades from swinging to extreme grades): within ±5% is Fair (B), then Slight win/loss (B+/C) at 5%, Win/Loss (A/D) at 15%, and Big win/loss (A+/F) at 30%.</p>
      <p><b>Trade finder.</b> It tries every package of up to three of each other team's most valuable pieces and keeps those both teams grade at least Fair in their own team type, closest to even first, then fewer pieces. You can ask for a kind of return: by default it shows the best offers with a player back, with picks and prospects back, and with both; "Help now" grades your side as a win-now team and needs a roster player back; "Build for later" grades it as a rebuilding team and takes only picks, prospects and players under 24; or a position.</p>
      <h2>5. Contracts and the cap</h2>
      <p>Every cap hit comes from one of five places, best first, and each player's page says which: (1) <b>checked by hand</b> (✓) against the team's announcement or a major outlet; (2) <b>team cap pages</b> at <a href="https://thestanleycap.com" target="_blank" rel="noopener">The Stanley Cap</a>, which also show salary another team keeps and buyouts (all 32 teams, read in December 2026); (3) the <b>team's own announcement</b>, found through the signings table in Wikipedia's team-season article, which also gives the term and whether the deal starts next season; (4) the player's <b>Wikipedia article</b> (linked to his NHL id through Wikidata), from the sentence describing his latest contract; (5) when only the term is known, an <b>estimate</b> (marked *) from his value. Entry-level deals with no figure stated use the entry-level maximum for the year signed (also marked *). A weekly check re-reads all sources, compares them, and adds more hand-checked contracts. Still not modeled: bonuses, injured reserve and buried contracts, so team cap space is an estimate.</p>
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
      <p><b>Starting a game.</b> Start from today's real standings and rosters, or from opening night of 2026–27. The opening-night league is rebuilt from the NHL's own records: that day's rosters, contracts and picks, with players rated on what was known before the season. Either way the game runs on a copy of the data saved in your browser, along with every result, so it doesn't change when the site updates. You can keep up to eight games. A game keeps the rules it started with, so in games begun before a change to the rules, how players move, the 23-man limit and lost rights to prospects start with their next season.</p>
      <p><b>Everything stays inside the game.</b> While you play, the rest of the site is hidden and every link opens a page of your game. Menu takes you to your saved games and back to the site, whose other tabs are always the real NHL.</p>
      <p><b>The other teams' trades.</b> The games go in date order, pausing about once a month and on deadline day, and the other 31 teams trade with each other along the way. <b>How many and when</b> comes from the 11 weeks before the last five trade deadlines (2022–2026, from Wikipedia's transaction lists): about 46 trades a season that involve a player with 25 or more NHL games, 40% of them on deadline day and about three quarters in the final week. <b>What kind:</b> 77% of those sent a regular one way for picks, prospects or spare parts, and 23% swapped regulars, so the simulated league does the same. Over 120 test seasons it averaged 46 trades, a quarter of them swaps, with ages, positions and the share of deals with retained salary close to the real ones. <b>After the deadline</b> nobody trades, you included, until the summer: the NHL still allows a trade then, but the player can't play for his new team until next season, so it almost never happens.</p>
      <p><b>Who buys and sells</b> depends on each team's playoff odds on that date in your season: above 60% buys, below 25% sells, in between can do either. Sellers mostly move players whose contracts end this summer. Buyers look for someone better than the player whose job he'd take. Every trade has to grade as fair or better for both teams with the site's own values and team types, be close to even in standard value, and follow the cap, the 50% and three-contract retention limits, and the rule against retaining on the same contract again within 75 days (no one is traded twice). A team doesn't trade a player it drafted who has played 700 or more NHL games, and gives up at most two first-round picks a season, both in one deal only for a top-of-the-lineup player. A cornerstone under 25 is never sold for picks or a veteran, only now and then swapped for another young player. The trades change both teams' strength for the games that are left, the playoffs, next season's rosters and cap, and who picks in the draft.</p>
      <p><b>Offers to you</b> come from the same trade engine, with your team on one side. Out of the race, you mostly get calls about your veterans; in it, sellers offer you theirs; in between, some of each, plus swaps. A team opens with the package it likes best that still grades close to fair for you. Asking for more gets its best offer, if it has one, but one time in four it walks away. Shopping a player asks every team that has a use for him, and the direction you set on the Needs page decides what kind of calls you get.</p>
      <p><b>What another team says yes to.</b> Its side has to come out even or better by its own direction, which it picks itself from its playoff chances. On top of that: no more than five pieces or three picks a side (four for a star), three first-rounders only for a star, its best player only for a clear win, enough goalies, defencemen and forwards left, and the cap. Small pieces add up slowly: the second counts 80%, then 65%, 45%, 25% and 10%, and the rest nothing. You can't force a trade, and you can't play on if your moves put you over the cap.</p>
      <p><b>Trade blocks.</b> Each team shops players for a reason you can see: a contract it regrets, a veteran on a rebuilding team, a deal that's ending on a team out of the race, no cap room, a third goalie, a young player with no spot, or a poor year. It takes about 8% less for them. Put your own players on your block and up to three teams call about each, again at every stop. "What could I get" and "What would it cost" search every package of up to three pieces and list only deals the other team would accept.</p>
      <p><b>Scores and statistics.</b> Each game's winner comes from the two teams' strength. The score is then drawn from both teams' expected goals, given who won, and goals and assists go to players by their own scoring rates (this season's, blended with 25 games of career), ice time, linemates and power-play role. In test seasons the league came out close to the real one: 3.2 goals a team a game, about 20 forty-goal scorers, goalies between .880 and .905. Goals by a player with less than a season of NHL history count for less until he's done it longer. Without injuries, games played and the top totals run a little high. Statistics never change results.</p>
      <p><b>Injuries</b> are your choice when you start a game. With them on, a skater has about a 1.25% chance of getting hurt in each game and misses about four games in a typical case, sometimes a few weeks, now and then the season. That gives each team about 25 to 27 injuries a season and about 2.7 players missing a game, where the league really is: in 2024–25 the average team had 25.6 injuries and lost 206 games to them, 8 games an injury (NHL Injury Viz, via RotoWire), and the NHL's own injury records for 2006–12 had 16.3 injuries and illnesses per 1,000 player-games (McKay and others, 2014). Established regulars still play the games they really do (half play 78 or more). Games started before December 22, 2026 used the first fit (1.8% a game and about three games a typical case, which drew about 33 injuries a team because it counted every game a regular missed, scratches and suspensions included, as an injury); from the first stop they play after the evening of December 22 their new injuries come from the refit, and the injuries already drawn stay as they were. Each injury is named: two games or less is reported the way NHL teams do ("lower body, day-to-day"); longer ones get a specific injury that fits the time out (a concussion, a separated shoulder, a broken hand or foot from a blocked shot, a groin strain, an MCL sprain, a torn ACL for most of a season), with groin and hip injuries the most common and concussions, knee and shoulder injuries next, as in NHL injury studies. A man hurt late in the season is "out through" the playoff rounds he misses. Players 33 and older, and ones who missed time last season, get hurt more; goalies less often but for longer. The injuries are fixed when your game starts, so a trade can't change them. Teams know who is hurt now, not who will be. When a man goes down the next best one plays, so depth is worth something, and a projection, which already allows for normal missed time, counts for a little more while he's healthy. Over 14 test seasons injuries usually moved a team's finish by a point or two either way; the worst case cost about six. After each stretch of games a pop-up says who got hurt, for about how long, and who is back. A hurt player doesn't count toward the 23-man limit, as on injured reserve. <b>Long-term injured reserve</b> follows the 2025 CBA: a player must be out at least 10 games and 24 days; his cap hit then lets you go over the cap, in full if he's out for the rest of the season and the playoffs, but only up to the league's average salary from the season before ($3.97M for 2026–27) if he comes back. It lets you go over the cap rather than adding to room you already had. (Games started before December 21, 2026 keep the old rule, full relief only for a player out past the season, until their next season.) A hurt player's trade value drops by the part of the season he'll miss, so other teams won't pay full price for him, and nobody calls to ask for one. In games started from December 21, 2026, the season pauses the day after one of your players is hurt for a week or more (you can make it every injury, or none), so you can call someone up right away; when a player is healthy again, the pop-up says so and puts him back in the spot he had if you tap the button. If injuries leave you under 12 healthy forwards, 6 defencemen or 2 goalies, the players you call up to fill the gap may take you over the cap until the hurt men are back: the CBA's emergency recall. A hurt player's cap hit still counts while he's out unless he's on long-term injured reserve, so with a full lineup and no room you play on with the next man up. The call-up list says who can come up on an emergency recall and how much more room anyone else needs, and it lists hurt prospects with when they're back. Nobody offers you, or asks for, a player who's hurt right now. On a power play or penalty kill you've set yourself, a hurt man's spot stays open and nobody else moves; until you pick someone, the best dressed skater not on either unit fills it in games, and the hurt man is back in his spot once he's dressed again (games started before December 22, 2026: from the first stop you play after that). <b>When a man is healthy again</b> he doesn't go back in by himself: the season pauses that day (if you chose pauses), a pop-up says he's ready, and he sits until you tap "Put him back in" (on the pop-up, the lines page or Home). The one exception is a lineup that would otherwise be short: with fewer than 12 healthy forwards, 6 defencemen or 2 goalies, the best of the men waiting play. Every team dresses two goalies, so with one healthy goalie you call one up before you play on (an emergency recall, allowed over the cap); the game lets you play only if nobody in your system can come up. The coach's and best lines put each defenceman on his own side (a left shot on the left) when the pair allows it. Games started before this rule (December 22, 2026, evening) get it from the first stop played after that.</p>
      <p><b>Over the cap during the season.</b> You can't play on over the cap. Home lists the ways out: send a player down (his cap hit comes off up to the league minimum plus $375,000, as the CBA's buried-contract rule says), or trade a contract, adding a pick or prospect if nobody wants it. Buyouts are only allowed in the summer windows.</p>
      <p><b>Conditional picks</b> (top-10 protection, the better of two picks) settle on your game's own draft order in games started from December 21, 2026: if Dallas finishes in the top ten in your 2028, Carolina gets Dallas's 2029 first instead, as the real trade says. Until a condition settles, the pick can't be traded and is marked conditional, with the chance it goes each way. Older games give such a pick to its likeliest owner after the first season.</p>
      <p><b>Playoffs.</b> You can play a round all at once or one game at a time: every series moves on together, game 1 of each, then game 2, with your series' scores and every series' standing as they come, and the bracket shows the series scores so far. Every finished series keeps its game-by-game scores. Your own series is played a game at a time, and you can change your lines before any game: each game uses the lines you set before it, so a change can swing the rest of the series, and games already played never change (games started before December 23, 2026: from the playoffs after the first regular-season stop played with this rule). Other series are decided by their odds, the same either way. Before each round you can change your lines, power play included, and dress anyone in your system: there's no 23-man limit in the playoffs, so a man from the minors can be called up. The new lines count from that round on, in the series odds and the box scores, against the lines you finished the season with. The 2025 CBA's playoff cap applies: the cap hits of the men you dress plus dead cap (buyouts and salary kept) must fit under the cap.</p>
      <p><b>Lines.</b> This season's lines start from who really plays together; later, coaches go by ability and position. Each unit can be the coach's, the best by rating (worked out again after every trade and injury) or your own, and you can switch at every stop, power play and penalty kill included. Left and right wing, centre, and left and right defence come from the NHL's listed position and shooting hand, faceoffs taken, and who plays together now. <b>Does position matter?</b> Yes, through how well a line fits, which moves its goals for and against and its players' progress (games begun from December 24, 2026; older games from their next season): a winger on his off wing costs nothing, since studies of NHL and AHL play find off-wing forwards score as well or better and defend no worse; a defenceman on his off side costs a little (0.4 goals a season), since pairs with a left and a right shot outshoot same-handed pairs; a man who isn't a centre playing centre costs 1.2 (faceoffs and defensive duties); the line menus offer only forwards up front and defencemen on defence (if one ever ends up out of his group, a defenceman up front costs 1.5 and a forward on defence 4, with nothing gained from the extra minutes). Before, a winger on the other wing cost 0.3. <b>Player types on a line</b> (games begun from December 24, 2026, evening; older games from their next season): the research on style chemistry is thin, so the effect is small next to the hidden chemistry each line has. Clustering NHL forwards by style (Ryan Stimson, Hockey-Graphs, 2017) found lines need someone who can pass: three balanced forwards did better than three shooters, and a balanced forward could carry two shooters; and among 13 elite defence pairs, 10 had one partner with at least twice the other's points. So a line with a shooter (sniper or power forward) and a playmaker gains 0.5 goals a season, a shooter with a scoring or two-way forward 0.25, and two or more shooters with nobody to set them up lose 0.5; a pair with an offensive defenceman and a defensive one (shutdown, stay-at-home or physical) gains 0.3, and two offensive defencemen lose 0.3. Projected types count the same as real ones. The lines page says what each line's styles do. Moving a player up or down changes what he gives by his minutes to the power 0.7 (an assumption: more ice time also means tougher matchups), a scratched player gives nothing, and the power play scores with the talent on it. Playing strictly by rating gains a few goals a season at most, because the coach knows things the ratings don't. On the power play you can pick a formation: a 1-3-1 with four forwards, which most NHL teams now use, or an umbrella with two defencemen. The formation fills the unit with your best power-play men for it (defencemen or the best passer at the point, shooters on their one-timer side, a passer on the half-wall or in the bumper spot) and draws where each man stands; tap a spot to change who's there. What counts is the five players' talent, not the shape. Penalty-killing units are two forwards and two defencemen, drawn as a box or a diamond. In the summer you can set mock lines for next season with the players you have; they become your lines on opening night.</p>
      <p><b>Faceoffs in your game</b> are drawn for each game between the centres on the ice, weighted by their lines' ice time, from each man's faceoff record (pulled toward 50% by 300 faceoffs, so a few hot nights don't count for much), with the usual head-to-head formula. About 57 a game, as in the NHL. They're for show: wins don't change goals or results, because what a faceoff leads to is already in each player's numbers.</p>
      <p><b>Prospects in your game.</b> Every summer a prospect's outlook moves with his age and the season he had, and his page keeps the history and a scouting report: his chances of a regular's, star's or superstar's career (how real prospects at his level turned out), when he should be ready, his best season projected, and how he compares with what his draft slot usually becomes. His seasons outside the NHL are drawn from how real prospects score: the model was fit on about 2,000 real seasons in the CHL, NCAA, USHL, AHL and European leagues from 2024–25 to 2025–26, with points a game rising with his outlook and age. For this season the line starts from his real one. Those lines are for show and don't change anything.</p>
      <p><b>When a prospect is ready, and where he plays.</b> A prospect is ready in the first season he projects to give at least 0.65 point shares above a call-up (1.1 for a goalie), a little under a typical fourth-line forward or third-pair defenceman. In games started from December 21, 2026 nobody signs without you: an unsigned prospect joins only when you put him on the team, which signs him to his entry-level deal (one already under contract who is ready still joins, and you can keep him in the minors). During the season only pros in your minors can be called up; a man in junior, college or Europe plays there until his season ends. <b>College and European players at the end of their season:</b> a drafted player in the NCAA can sign once his college team is done (in the game a quarter of teams are out by March 7, half by March 14, three quarters by March 20, 12 at the regionals March 25–28, the last four at the Frozen Four, April 8 and 10 in 2027) and play the rest of the season and the playoffs: a player on your reserve list at the trade deadline stays playoff-eligible (NHL bylaw 28). This season becomes the first year of his entry-level deal, and it isn't one of the four call-ups allowed after the deadline. A drafted European can do the same once his club is out (in the game a quarter of top-league clubs are done when the SHL's regular season ends March 16, half by March 31, 90% by April 18; junior and second-division seasons end earlier), except players in Russia, whose contracts run to April 30. The NHL's regular season ends April 10, so a man whose season runs past it signs in the summer. If his season ends after yours (a Frozen Four team on April 10, a European club that goes deep in its playoffs), he can sign during the playoffs while you're still in and play from the next game: the playoffs page lists who can sign (Sign for the playoffs), with the playoff cap counting the men you dress. A deal signed at 18 or 19 (not 20 by December 31 of the year he signs) slides if he plays fewer than 10 NHL games that season, playoffs included: it starts the next season instead (new games, older ones from their next season). His page and your call-up list say when his season ends, and play stops that day for any college, European or junior prospect of yours who's ready or was a first-round pick (no trades or results change at those stops), so you get the chance to add him. Each league scores at its own level: a drafted Minnesota high-school forward puts up about two points a game in a 25-game season plus playoffs, then scores less in the USHL and less again in college; the BCHL is a step below the USHL; the national team program plays about at the USHL's level over a longer schedule. His league follows the usual paths: Canadian junior until 20, then the minors, though since 2025 about three in ten unsigned junior players go to college instead, mostly at 19 or 20. Some go the season after their draft (new games now, older ones from their next season): 35% of unsigned CHL draftees ranked in the top 32, 20% of those ranked 33 to 64, 3% of the rest. In 2025, the first year it was allowed, 5 of the 21 CHL players taken in the first round played college hockey that fall, about half of those who hadn't signed. The draft board shows who's committed to a college, and signing him (an NHL contract ends college eligibility) keeps him in junior; the USHL, then college until he signs or turns 24 (a little under half of USHL draftees play one more junior season first; national-team players go straight to college); Europe for unsigned Europeans. High-school and BCHL players don't stay where they were drafted from: they go to the USHL, then college. Once you sign a college or USHL prospect he plays in your AHL team the next season. <b>Junior and the AHL:</b> under the NHL–CHL agreement, a player drafted out of the OHL, WHL or QMJHL who isn't in the NHL goes back to junior until he's 20 by December 31 of that season (or has played four junior seasons, which the site doesn't count); one sent back to junior can't come up again until his junior team's season is over, and then he can join you (in the game about one junior team in five is done around March 22, two in five around April 6, one in five around April 20, the rest in May); the same goes for a signed junior player who started the season there. Your 19-year-old exception can go up and down between the AHL and your team as often as you like, like any other player in the minors. CHL imports, born outside Canada and the US, can play in the AHL at 19. Since 2026–27 each NHL team may also send one 19-year-old a season to its AHL team instead: he must be 19 when the season starts and, as the agreement stands, a first-round pick. In 2026–27 Utah used it on Caleb Desnoyers, Vancouver on Braeden Cootes, Nashville on Brady Martin, Los Angeles on Henry Brzustewicz and Seattle on Jake O'Brien. In your game you choose yours on the player's page in the summer, or by sending one down from your team during the season; the other teams don't use it. Games begun before December 24, 2026 count 20 at the season's start instead of December 31 until their next season. <b>Where draft prospects play:</b> each made-up prospect has a country and a real club for his draft year, drawn so a class looks like the 2025 draft (90 of 224 picks from the CHL: OHL 38, WHL 33, QMJHL 19; 28 from Swedish junior, 27 USHL, 21 Russian junior, 13 from the U.S. national team program, 9 NCAA). He keeps that club while he stays in the league. His draft-year line stays on his page after the draft, with each season after it. In the minors, a player's AHL line counts the days your game has had him there: from the start for a man who opens there, between a send-down and a call-up, and from a signing that puts him there.</p>
      <p><b>Team directions.</b> Every team is labelled on the Teams page, its own page and GM mode's standings: win now (60% or better playoff odds; a contender at 90%), rebuilding (25% or less) or in between, the same three GM mode's teams act on, with what's behind it: the age of its core (its 12 most valuable players, weighted by value) against the league's, and its prospects and picks against the other teams'. A rebuilding team with a top-5 farm and a core no older than the league's is "on the way up"; one in between with an old core and under 45% odds is "retooling"; a win-now team with an old core may have its window closing. In GM mode the odds are your game's.</p>
      <p><b>Traits.</b> A player's page lists what stands out in his real NHL season against the league's regulars at his position: faceoffs (300 or more taken: 57% and up is elite, 54% good, 45% or less poor), the defensive part of his on-ice rating (top or bottom 10%), goals, assists, shots, hits and blocks per 60 minutes (top 10%), special teams: what happens with him on the ice over the last three seasons against what his team did in the same situation without him (expected goals for per 60 on the power play, against per 60 on the penalty kill, shrunk toward zero so a player with an hour keeps half his difference; top or bottom 15% of players with an hour make a power-play driver or a power play that slows with him, a strong or weak penalty killer), his own power-play points per 60 (top 10%, 40 minutes or more: a power-play scorer), and otherwise just the time (a power-play regular at 2:48 a game, a penalty killer at 2:00). Research finds a single player's penalty-kill numbers depend a lot on how he's used and on his goalie, so these compare him with his own team, use three seasons, and on the penalty kill also allow for his share of the time (the men used most face the best power plays: each 10% more of his team's penalty-kill time went with about 0.36 more expected goals against per 60 in 2024–27); read them as signs, not proof; penalty minutes per 60 (top 10%: takes penalties) and ice time (top 10%). Goalies: save % (top or bottom 15% of goalies with 15 games) and a workhorse's share of starts. GM mode's Search can filter by trait; later seasons keep his last real season's traits.</p>
      <p><b>Trade protection (clauses).</b> A no-movement clause means a player has to agree to any trade, and to waivers or the minors; a no-trade clause, to any trade; a modified no-trade clause, to a trade to a team on his list. Under the CBA a player can only have one in seasons when he could be an unrestricted free agent (27 by July 1, or seven accrued seasons). In 2026–27 about 312 players have some protection, 111 of them a no-movement clause. The site shows the clause The Stanley Cap's team pages list for 2026–27 (read December 24, 2026: 293 players, 113 with a no-movement clause), or one a contract sentence on Wikipedia states; for anyone else the real tabs give the share of players on a contract like his who have one. GM mode (games begun from December 24, 2026, late evening; other games from their next season) uses the real clauses and draws one for each contract signed in your game (and, in data without the team pages' clauses, for every deal) so the league keeps about as many as the real one, likelier the bigger the deal (about a quarter at $1M, half at $3M, 70% at $5M, over 90% at $8M), and makes up the teams on a modified list when the real one isn't known. A protected player only agrees to a trade some of the time, likelier to a contender (55%) than a team in between (30%) or a rebuilding one (12%), with one answer a season for each team; other teams only move protected players who'd agree, offers to you leave out men who'd refuse, and a man with a no-movement clause usually refuses the minors.</p>
      <p><b>Clauses in contract talks.</b> In the same games you choose the clause when you extend or re-sign one of your players: none, a modified no-trade clause with 5, 8, 10 or 15 teams (the most common list sizes), a full no-trade clause, or a no-movement clause, and the seasons it covers (only seasons when he could be an unrestricted free agent, so a young player's clause can start partway through the deal). His agent asks for the clause players on deals like his usually get. Players take less for protection: Jeff Carter signed for $3.125M a season instead of about $3.5M to get a full no-move clause (Daily Faceoff), and Tyler Johnson said his no-trade clause was worth $500,000 to $750,000 a season on his $5M deal (Deseret News, 2026). So each season a clause covers takes about 11% off his price for a no-movement clause, 9% for a full no-trade clause and 4 to 6% for a list (the first teams on a list matter most), more for players 31 and up and less under 26, spread over the whole deal. The market prices the site uses come from real contracts, most of which for players like him include a clause, so a deal with no clause costs a little more than his usual price. The clause then works like any other: he can turn down trades to the teams it covers, and with a no-movement clause the minors too.</p>
      <p><b>Clauses in free agency and offer sheets.</b> The same choice comes with your free-agent offers and your offer sheets. A free agent weighs your offer by its money and term and by the clause: with one he'd take less, and with none he wants a little more, because the other teams' offers usually come with the clause players like him get (in GM mode their signings get one at the real rate). The chances shown for your offer count your clause. On an offer sheet the clause lowers the least he'd sign for; his team judges whether to match on what the deal is worth with the clause, and a team that matches takes the whole contract, clause included (CapFriendly: a matching team must respect all of the contract's terms). Most restricted free agents can't have one yet: clauses only cover seasons when a player could be an unrestricted free agent.</p>
      <p><b>What a clause does to trade value.</b> In GM mode (games begun from December 24, 2026, about 2:30 pm Arizona time; older games from their next season) teams count a protected player for less in trades, because whoever has him gives up the freedom to move him (and, with a no-movement clause, to send him down). There's no published figure for that cost, so it's set to what players give up to get one: the same shares of his cap hit as above, for each season the clause still covers, weighted like the rest of his value for each kind of team (this season counts half). A $10M player with a no-movement clause for five more seasons loses about 1.5 points of trade value; a $3M player with a 10-team list, about 0.2. His page shows the cut. A team trading him away gets less for him too, so a clause lowers his price on both sides.</p>
      <p><b>What kind of player he is.</b> A player's page names his type from this season's NHL numbers against the league's other forwards or defencemen with 15 or more games: points, goals and assists per 60 minutes, the share of his points that are goals, hits and blocks per 60, power-play and penalty-kill minutes, and the defensive part of his on-ice rating. A sniper scores at least half his points as goals and is in the top 30% in goals per 60; a playmaker gets at least 62% of his points as assists and is in the top 30% in assists per 60; and so on, with the numbers behind each label shown. Lists show a short code in the style of EA's NHL games: PLY playmaker, SNP sniper, PWF power forward, TWF two-way forward, GRN energy (grinder), DFF defensive forward, SCR scoring forward, OFD offensive defenceman, DFD shutdown defenceman, PHD physical defenceman, TWD two-way defenceman, SAH stay-at-home defenceman, DEP depth. Goalies have none. A skater with fewer than 10 NHL games this season (a prospect, a call-up, a man hurt most of the year) gets a <b>projected</b> type, shown with a dashed box: how much he scores (an NHL player's goals and assists per 82 now; a prospect's at his best, from his outlook), ranked against NHL regulars at his position, the share of goals in his latest league line (his projection's if he has none), and his size; hits and blocks aren't known for him, so the physical types come from size alone. In later seasons of a GM game a player keeps the type his real NHL play gave him; a youngster without one keeps a projected type that follows his development and his lines in your game. In GM mode, trade offers and the trade builder show what each man you'd get gives now (goals per 82 over a call-up) and where he'd fit in your dressed lineup, and the Search tab finds anyone in your game by name or by filters (type, real or projected; position; where he is: an NHL roster, the minors, prospects, free agents, your organization or other teams; team; age; cap hit), sorted by trade value, rating now, points this season or age, with where he plays and his line this season. The trade finder and the Players page can filter by type too.</p>
      <p><b>Getting better and worse during the season.</b> Players move by what they do. At every stop a player's points since the last one are set against what his scoring rate, ice time, linemates and opponents promised; for goalies it's goals allowed against what their team should have given up. Score more than expected and your rating rises. How much of a move that explains is what it explains in real seasons: about 60% for forwards, 45% for defencemen and 65% for goalies. The rest is play the box score doesn't show. The size is measured, too: over a season a regular typically moves by 1.2 to 1.6 goals per 82 games and a depth player by about 0.5, as far as real players' outlooks moved over 10,069 seasons, scaled to the season's 193 days. Age adds its own lean: about +0.9 under 21, nothing at 25 or 26, −0.3 at 29 to 31 and −1.0 from 35. Your lines count as well. Each trio and pair has its own chemistry, which you can read from its results after eight games together; it moves your goal difference while they're together, and part of it stays with the players. The season a player has had then drives how he develops over the summer. The chemistry effects are assumptions, chosen to keep the spread between teams where it is in real seasons.</p>
      <p><b>Does ice time make a young player better?</b> Not in your game, because the best evidence says it doesn't. Hoey (2024, University of Liverpool working paper) used teammates' injuries, which push rookies into the lineup by chance, as a natural experiment on 734 entry-level contracts from 2010-11 to 2018-19. Extra NHL ice time got rookies bigger next contracts and made teams more likely to keep them, but it didn't make them score more afterwards, and NHL and AHL games were worth about the same. Studies that find more ice time goes with better careers can't tell cause from coaches giving minutes to the players who are already better. So putting a young defenceman on your top pair or your third pair doesn't change how he develops. It changes your results now (a better player in a bigger role), his points, and how much his season counts in his summer: a man who plays 60 games or more has his season count in full, one who plays fewer has it count for less, good or bad. Games started before December 25, 2026 keep the older rule until their next season: players under 24 gained from a bigger role than they were used to and lost sitting out.</p>
      <p><b>The salary floor.</b> Every team has to spend at least the floor ($76.9M in 2026-27, $83.9M in 2027-28, then 73.9% of the cap) once the season starts; there's none in the summer. You can't start a season under it or play on if trades, signings or buyouts take you under it during the season (sending players down doesn't count here, so you can always get to 23 players), and other teams won't make a trade that would put them under it either: the league's Central Registry turns those down. Teams that end a summer under it get there the way real ones do: one-year deals for who's left, or taking on a contract a team near the cap wants to move. Games begun from December 25, 2026 have all of this; in older games other teams' trades follow it from your next season and their summers from the summer after it.</p>
      <p><b>Waivers.</b> A player who isn't waiver-exempt (25 or older, or 160 or more NHL games) has to clear waivers to go to the minors. When you send one down, any team with the room can claim him, the worst in the standings first. From games begun on December 25, 2026 (older games from their next season) the other teams' men go through waivers too: the odds of a claim go from 3% for a man worth nothing in trade to 90% for a valuable one, nobody claims a cap hit over $4.5M, and the claiming team takes his whole cap hit. Men waived since your last stop that nobody claimed show on Home under On waivers, where you can claim one.</p>
      <p><b>Call-ups and the 23-man limit.</b> You can bring up anyone in your system who's old enough, on an entry-level deal if he isn't signed. Sending a player down takes the league minimum plus $375,000 off your cap, and one past his first seasons can be claimed on waivers. Until the trade deadline you can have 23 healthy players on the team; men who are hurt or in the minors don't count. After the deadline there's no limit, but only four regular call-ups, as in the NHL; emergency recalls (fewer than 12 healthy forwards, 6 defencemen or 2 goalies) and players coming up from junior don't count. If a team's real roster is already bigger when you start, it keeps that number for the first season. The other teams follow the same rule: after a trade that puts one over, it sends its least-used men to the minors, young waiver-exempt ones first (assumed to clear waivers). In games begun before December 19, 2026 that starts with the next season.</p>
      <p><b>Contract talks.</b> Every player whose deal is ending has a stand of his own. Some won't sign until they've heard what other teams offer, some lean towards leaving but have a price (12% to 25% over the market), some want to stay and take 4% to 10% less (likelier if you drafted him, he's 32 or older, or the team is good), and most want a fair price. How many want out follows how often real players of that value leave; how those split is an assumption. He opens 5% to 12% above what he'd really take. A fair offer brings him down, a low one costs you patience, and after three tries he stops talking until the next stop, or goes to market in the summer. Unrestricted players take a little less for more years, up to one or two past what they want. Restricted and young ones are cheaper on short deals and dearer on long ones. Restricted players you don't sign stay yours for a year at a short deal's price.</p>
      <p><b>Prospects' rights.</b> The list of your prospects shows the last summer you can sign each one. Players drafted at 18 from 2026 on can be signed for four years, older ones for three, under the new labour deal; before that it was two years for players from Canadian juniors and four for most others. College players can be signed until the August after they leave school, and there's no deadline for those in Russia or Switzerland. A prospect you sign can stay in the minors, off your cap. One you don't sign in time joins another team. The site works the dates out from each player's birthday, draft and league, so a few may be a year off.</p>
      <p><b>What you need</b> compares each part of your lineup with the same part on the other 31 teams, by expected goals per 82 games. The suggested players would beat the man they'd replace, aren't their team's stars, and mostly play for teams out of the race.</p>
      <p><b>Unrestricted or restricted.</b> When a contract ends, a player is an unrestricted free agent if he is 27 or older on June 30 of that year, or has seven accrued seasons (a season of 40 or more NHL games; counted here from his career games, about 65 a season), or is 25 or older with fewer than 80 NHL games (28 for a goalie: the CBA's Group VI). Everyone else is restricted. Contract lists show the year, UFA or RFA, and his age that June 30 in brackets. Contracts from the data keep their published label. Deals your game made before December 23, 2026 counted his age half a year short, so a man who'd be 27 on June 30 could show as RFA; he's now treated as UFA, and new deals use the full rule. <b>Draft picks during the season</b> are valued from where each team stands in your game: the season's 4,000 simulated finishes give each team's chance of every draft slot, and a pick is worth each slot's trade value times its chance, so a last-place team's pick climbs as its season goes wrong.</p>
      <p><b>Free agency</b> is an auction. Each team has its own private idea of what a player is worth: around the going rate for his projected value, more if he'd take a top job on its roster, less if it only needs a spare, and never past its cap room. Teams outbid each other until one is left, so the price lands where the second-highest bidder stops. With one bidder, a player takes his ask; with none, the ask falls about 10% at each step. The going rate is set so prices land where 168 real summer deals since 2023 did (skaters 27 and older, value taken on the day they signed): depth players and regulars at about the site's fair cap hit, stars about 15% under it. Your own unrestricted free agents re-sign at that same market price, restricted ones at the fair price. Players still unsigned in September will take a one-year deal. <b>The chances shown</b> play out the rest of the summer 200 times for that player, using what you can see (teams' offers) and not how high they'd go. In a test of 765 offers made on June 30, the ones marked low won 42% of the time, medium 60% and high 83%. A team stands by an offer it has made as long as it has the room. About 6 in 10 of the players who sign do it on July 1. Contract lengths follow 184 such deals, by cap hit and age. Players whose contract length the site hasn't found yet are taken to be signed through 2027–28.</p>
      <p><b>Every season after this one</b> starts from your summer. Everyone is a year older, contracts move on a year, and summer signings, re-signings and cap moves count. The schedule is an 84-game one in the league's format (four games against each division rival, three against the rest of the conference, two against the other). A team's strength is its best 13 forwards, 7 defencemen and 2 goalies. The other teams trade as in the first season. You can play as many seasons as you like, and go back to the last summer if you change your mind. Thirty of the players nobody signs each summer stay available during the season.</p>
      <p><b>How players develop.</b> A projection is an average, so each summer every player's outlook moves, and the season he's just had decides most of it. Measured on 6,549 real seasons, scoring above or below expectation goes with a change in outlook at 0.78 for forwards, 0.66 for defencemen and 0.82 for goalies (save percentage); the rest is chance. Age does the rest: the projections already rise for young players and fall for older ones. The size of the moves comes from 10,069 real player-seasons since 2010: a regular's projection typically moves 0.7 to 1 point share a season from one year to the next, as often up as down, and less for depth players. From 33 on, a player whose contract is up may retire: often if he's near a call-up's level, rarely if he's still a star.</p>
      <p><b>The draft.</b> Each summer has a board of 256 prospects. Once Central Scouting's January list is out, the first draft uses the real 2027 class in the order of the site's draft board; later classes have made-up names. A prospect is worth what players taken at his rank went on to give, and how he turns out follows the spread of real results: in the 2005–15 drafts, ten-season totals varied by about half the average for top-three picks, twice the average in the second round and four times late. Most of that is settled by age 23. The other teams draft close to the board with some taste of their own, so players fall: on average a pick is about five spots from its rank. Defencemen show their side: LD or RD by the hand they shoot, LD/RD for one who plays both (for made-up prospects, one left shot in ten and one right shot in 45, the rate at which the NHL's defencemen line up with a partner of the same hand). Prospects join the team on an entry-level deal once they project as NHL regulars, and you can sign others earlier or keep a ready one down. At the draft you can ask what any of your picks would bring and what another team's pick would cost.</p>
      <p><b>Summer trades and buyouts.</b> You can trade at any point in the summer, with next season's rosters, cap hits and picks; the other team has to have the cap room. Other teams call you too: before the draft, when you're on the clock in the first two rounds, after the draft and on every day of free agency. They use the same trade engine and values as during the season. At the draft, a team picking a little behind you may offer its pick and a later one or a prospect to move up, and one just ahead of you may offer to move down. Nobody offers you a top-three pick, because real teams almost never trade one once the order is set. A buyout counts against the cap for twice the years left, at a third of the cap hit (a sixth under 26), as in the CBA, and can be done until June 30 and again on August 1. The My team pages show next season's club as it stands, so anyone traded, bought out or unsigned is gone from it.</p>
      <p><b>Offer sheets.</b> From June 30 to July 3 you can sign another team's restricted free agent who hasn't signed yet. The price in picks follows the league's 2026 scale, which grows with the cap, and the picks have to be your own. He wants 5% to 25% more than his team has offered. His team matches about 19 times in 20 at 10% over its own price, three in five at 50% over and one in eight at double, less if the picks are worth more than the player, and never if it can't fit him. Real ones are rare: since 2005, twelve players have signed one and four changed teams. Other teams can do the same to your restricted free agents over those days, if they have the room, a place for him and their own picks. They pay 15% to 50% over his price, and you match or take the picks. In test games it happened about one summer in four, more often when you had a star to sign or little cap room.</p>
      <p><b>Awards.</b> The Hart, Norris, Vezina and Calder go by formulas tested on the real winners from 2010–11 to 2025–26: they pick the actual winner 9, 11, 13 and 10 times out of 16. The Art Ross, Rocket Richard and Conn Smythe go by the numbers. <b>Owner goals</b>, if you turn them on, are three a season, set from where the team stands when it starts, plus one for the long run. Trust starts at 60; each goal adds or takes off its points, and a Stanley Cup adds 15. At zero you're fired.</p>
      <p><b>Grades.</b> Trades are graded like everywhere on the site, with your team's direction that day. Contracts compare the cap hit with the fair one over the deal; draft picks compare the prospect's rank with the slot. After a season, each is graded again: what every piece has given since, plus what it's worth now. A player counts for the team that got him until he leaves it. The review's overall grade is 40% results against projection and playoff rounds, 20% trades, 15% contracts, 15% the value of everything you own, and 10% drafting.</p>
      <p><b>Money in later seasons.</b> The cap and the league minimum grow 5% a year after 2029–30. When the league as a whole leaves cap room unused, asking prices rise the next summer, and teams with a lot of room bid up to 20% more, though never past one and a half times a player's fair price. In test games teams together spent 89% to 95% of the cap. The better a player is, the rarer it is that he wants to test the market.</p>
      <h2>8. Who owns each pick</h2>
      <p>Traded picks are moved to their current owner using public trade records as of ${new Date(D.ownership_as_of + "T12:00:00Z").toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}. Conditional picks are settled inside each simulated season. Conditions modeled:</p>
      <ul>${D.conditions.map((c) => `<li class="small">${esc(c)}</li>`).join("")}</ul>
      <h2>Write-ups, over and underrated, and luck</h2>
      <p>The "What's going well, and what isn't" notes on player pages are written from his numbers, not by hand: scoring pace against regular players at his position and against his own last season, power-play share of his points, ice time and penalty killing, 5-on-5 shot quality, points against expected goal impact, faceoffs, shooting luck, age and the projections, and his contract against his fair cap hit. Goalies: goals saved above expected (from the site's expected-goals model, all situations), the difficulty of the shots they face, record against saves, and save % against what their last four seasons point to. Each note has a strength, and the strongest three of each kind are shown. Team pages have the same kind of notes, each ranked against the other teams: the record and how they've played (share of the expected goals at 5-on-5), goals for and against, the power play and penalty kill, goaltending against the shots faced (goals allowed against expected goals), shots, faceoffs, luck (points against what their goal differential usually earns; shooting % plus save %), the roster's projected strength, their best players, the prospect pool and cap room. A note shows when the team is near the top or bottom of the league in it.</p>
      <p><b>Shooting luck:</b> a player's goals against what his shots usually bring, his career shooting % before this season pulled toward the league's rate as if he'd taken 300 more shots at it. <b>Team luck:</b> points against what teams with the same goal differential have usually had over the same number of games (fit on every full season since 2005–06), and PDO, a team's shooting % plus save %. <b>Teams over and underrated:</b> points percentage against the share of expected goals at 5-on-5 (or roster strength until the shot data is in).</p>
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
    hideTip(); document.body.classList.remove("ingame");
    const h = location.hash || "#/";
    let m;
    if ((m = h.match(/^#\/team\/([A-Z]{3})/))) renderTeam(m[1]);
    else if ((m = h.match(/^#\/player\/(\d+)/))) renderPlayer(+m[1]);
    else if (h.startsWith("#/players")) renderPlayers();
    else if (h.startsWith("#/compare")) renderCompare();
    else if (h.startsWith("#/fa")) renderFA();
    else if (h.startsWith("#/insights")) renderInsights();
    else if (h.startsWith("#/sign")) renderSign();
    else if (h.startsWith("#/gmtrade")) renderTrade();
    else if (h.startsWith("#/gm")) renderGM();
    else if (h.startsWith("#/trades")) renderRealTrades();
    else if (h.startsWith("#/finder")) { if (!h.includes("?")) FS = { q: FS.q, target: null, owner: null, by: "all", want: FS.want || "mix3" }; renderFinder(); }
    else if (h.startsWith("#/trade")) renderTrade();
    else if (h.startsWith("#/standings")) renderStandings();
    else if (h.startsWith("#/chart")) renderChart();
    else if (h.startsWith("#/draft")) renderDraftClass();
    else if (h.startsWith("#/method")) renderMethod();
    else renderBoard();
  }

  Promise.all([
    fetch("data/picks.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/players.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/trades.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => []),
    fetch("data/lines.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null),
    fetch("data/teams.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null),
    fetch("data/draft.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null),
  ]).then(([d, pl, tr, ln, ts, dr]) => {
    DR = dr; D = d; D.stops = STOPS; D.rv = RV_NOW; SITE_D = d;
    if (dr && dr.board.length && dr.year === 2027) D.cls = dr.board.map((x) => [x.name, x.pos, x.club, x.hand]); PL = pl; TR = tr; LN = ln; TST = ts && ts.teams ? ts.teams : null; TLK = (ts && ts.luck) || null;
    buildPickFactors();
    PBY = Object.fromEntries(pl.players.map((p) => [p.id, p]));
    const when = new Date(d.standings_as_of);
    document.getElementById("updated").textContent = "Updated " + when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    window.addEventListener("hashchange", route);
    // a phone can keep an old copy of the site: when a newer build is out, offer a reload
    const checkBuild = () => { if (!BUILD) return; fetch("version.json", { cache: "no-store" }).then((r) => r.json()).then((v) => { if (v && v.build && v.build > BUILD && !document.getElementById("newver")) { const el = document.createElement("div"); el.id = "newver"; el.className = "newver"; el.innerHTML = `A newer version of the site is out. <button class="btn sm" id="newverbtn">Reload</button>`; document.body.appendChild(el); document.getElementById("newverbtn").onclick = () => location.reload(); } }).catch(() => {}); };
    checkBuild(); document.addEventListener("visibilitychange", () => { if (!document.hidden) checkBuild(); });
    document.addEventListener("scroll", hideTip, { passive: true });
    let lastW = window.innerWidth, rt = null;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40) { lastW = window.innerWidth; route(); } }, 200); });
    return Promise.race([fzOpen(), new Promise((res) => setTimeout(res, 3000))]).then(route);
  }).catch(() => { app.innerHTML = "<p>Couldn't load the data. Try refreshing.</p>"; });
})();
