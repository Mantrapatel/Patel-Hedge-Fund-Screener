"use strict";

function auditNumber(value) {
  return Number(value.toPrecision(6)).toString();
}

function renderScreenAudit(base, rules) {
  const audit = auditScreen(base, rules);
  const box = $("screenAudit"), body = $("auditBody");
  body.replaceChildren();
  box.hidden = !audit;
  $("auditTotal").textContent = "";
  if (!audit) {
    box.open = false;
    return;
  }
  const {matched, groups, multiple} = audit;
  const misses = groups.reduce((n,g) => n + g.misses.length,0);
  const missing = groups.reduce((n,g) => n + g.missing.length,0);
  $("auditTotal").textContent = misses + " miss one cutoff · " + missing + " missing one value";
  const strip = el("div",null,"auditStrip");
  const key = el("div",null,"auditKey");
  for (const [label,count,tone] of [
    ["Match",matched,"pass"], ["One cutoff",misses,"miss"],
    ["One unavailable",missing,"absent"], ["Multiple exclusions",multiple,"other"],
  ]) {
    const segment = el("span",null,tone);
    segment.style.flexGrow = count;
    if (count) strip.append(segment);
    const labelNode = el("span",label + " ");
    labelNode.prepend(el("i",null,tone));
    labelNode.append(el("b",count));
    key.append(labelNode);
  }
  strip.setAttribute("aria-hidden","true");
  body.append(strip,key,el("p","Only listings that pass every other rule appear below. " +
    "The search, dropdowns and watchlist still apply. Previewing a cutoff leaves results unchanged."));
  const grid = el("div",null,"auditGrid");
  const controls = el("div",null,"auditControls");
  const panel = el("div",null,"auditPreview");
  const choices = [];
  const choose = index => {
    choices.forEach((b,i) => b.setAttribute("aria-pressed",String(i === index)));
    showMisses(panel, groups[index], matched);
  };
  groups.forEach(({rule,misses,missing},i) => {
    const [name,unit] = screenFactors.get(rule.key);
    const label = name + " " + screenOperators.get(rule.op)[0] + " " + rule.value + unit;
    const b = button("", () => choose(i));
    b.append(el("span", label),el("small",misses.length + " outside · " + missing.length + " unavailable"));
    controls.append(b);
    choices.push(b);
  });
  grid.append(controls,panel);
  body.append(grid);
  choose(Math.max(0,groups.findIndex(g=>g.misses.length || g.missing.length)));
}

function showMisses(panel,{rule,misses,missing}, matched) {
  panel.replaceChildren();
  const [name,unit] = screenFactors.get(rule.key);
  const inclusive = ["min","above"].includes(rule.op) ? "≥" : "≤";
  if (misses.length) {
    const select = el("select");
    select.setAttribute("aria-label","One-rule misses by distance");
    misses.forEach(({row,value},i) => {
      select.add(new Option(row.symbol + " · " + auditNumber(value) + unit + " · " + row.name,i));
    });
    const preview = el("div",null,"auditReadout");
    preview.setAttribute("aria-live","polite");
    select.onchange = () => {
      const {row,value,gap,added} = misses[select.selectedIndex];
      const metric = rule.key.replace(/Rank$/,"");
      const annual = ["margin","cash","revenue","assets","profit","eps"].includes(metric);
      const clock = annual
        ? "FY ended " + row.end + " · Filed " + row.filed
        : "Close " + row.bars.at(-1)[0];
      const difference = unit === "%" ? " percentage points" :
        rule.key.endsWith("Rank") ? " percentile points" : unit;
      const context = rule.key.endsWith("Rank") ? " · " + row.sector + " · " +
        sectorStats.get(row)[metric].n + " peers" : "";
      const delta = gap === 0 ? "Equal to the cutoff. This rule requires a strict inequality." :
        Number(gap.toPrecision(4)) + difference + (inclusive === "≥" ? " below" : " above") + " the cutoff.";
      const impact = el("div",null,"auditImpact");
      impact.append(el("b",matched + " → " + (matched + added)),el("span","matches · +" + added));
      const boundary = el("details");
      boundary.append(el("summary","Exact cutoff"), el("code",inclusive + " " + value + unit));
      preview.replaceChildren(el("strong",row.symbol + " · " + row.name),
        el("small",clock.replaceAll("-","‑") + context),el("p",delta),
        el("div","If " + name + " " + inclusive + " " + row.symbol + "’s value"), impact, boundary);
    };
    const label = el("label","Closest first · " + misses.length + " outside");
    label.htmlFor = select.id = "auditSymbol";
    panel.append(label,select,preview);
    select.onchange();
  } else panel.append(el("p","No measured listings miss this rule alone."));
  if (missing.length) {
    const list = el("details",null,"auditMissing");
    list.append(el("summary",missing.length + " unavailable · show tickers"),
      el("p",missing.map(row => row.symbol).join(" · ")),
      el("p","A different threshold cannot fill a missing measurement."));
    panel.append(list);
  }
}
