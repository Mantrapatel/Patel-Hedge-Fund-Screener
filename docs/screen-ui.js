"use strict";

const screenDesk = (() => {
  let rules = [];
  const key = "psu-screens-v1-" + (archived ? "archive" : "daily");
  const presets = [
    ["Sector leaders", [["marginRank","min","75"], ["moveRank","min","75"]]],
    ["Margin & cash", [["margin","min","15"], ["cash","above","0"]]],
    ["Steady gains", [["move","above","0"], ["vol","max","2"], ["draw","min","-5"]]],
    ["Profitable pullbacks", [["profit","above","0"], ["gap","below","0"]]],
  ];
  const notice = message => { $("screenStatus").textContent = message; };
  const filterKeys = ["sector","finance","trend","news"];
  function options() {
    return Object.fromEntries(filterKeys.map(k => [k, [...$(k).options].map(o => o.value)]));
  }
  function read() {
    const list = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(list) || list.length > 30 ||
        !list.every(s => s && typeof s.name === "string" && typeof s.date === "string"))
      throw Error("Invalid library");
    return list;
  }
  function write(list) {
    localStorage.setItem(key, JSON.stringify(list));
    library();
  }
  function library() {
    const select = $("screenList");
    select.replaceChildren(new Option("Saved screens", ""));
    try {
      for (const item of read()) select.add(new Option(item.name + " · " + item.date, item.name));
    } catch {
      notice("Saved screens unavailable. Rules still work in this tab.");
    }
    select.onchange();
  }
  function storeScreen() {
    const name = $("screenName").value.trim();
    if (!name) return notice("Name this screen before saving.");
    if (savedOnly) return notice("Turn off Watchlist before saving a reusable screen.");
    const item = {name, rankTable: $("rankTable").checked, date: edition.asOf.slice(0,10), rules, sort, direction,
      query: $("query").value, filters: Object.fromEntries(filterKeys.map(k => [k, $(k).value]))};
    if (!validScreen(item, options())) return notice("Check thresholds and search length before saving.");
    try {
      const list = read();
      if (list.some(s => s.name.toLowerCase() === name.toLowerCase()))
        return notice("Name already used. Choose another name or delete the existing screen.");
      if (list.length >= 30) return notice("Remove a saved screen first. This edition holds 30.");
      write([...list, item]);
      $("screenName").value = "";
      $("screenList").value = name;
      $("screenList").onchange();
      notice("Saved “" + name + "” in this browser.");
    } catch { notice("Could not save locally. Your current filters are unchanged."); }
  }
  function useScreen(remove) {
    const name = $("screenList").value;
    let list;
    try { list = read(); }
    catch { return notice("Could not read saved screens."); }
    const item = list.find(s => s.name === name);
    if (!item) return notice("Screen no longer available. Reload the page.");
    if (remove) {
      if (!confirm("Delete “" + name + "” from this browser?")) return;
      try {
        write(list.filter(s => s.name !== name));
        notice("Deleted “" + name + "”.");
      } catch { notice("Could not delete this screen."); }
      return;
    }
    if (!validScreen(item, options()))
      return notice("This screen has invalid or unavailable filters. Nothing changed.");
    for (const k of filterKeys) $(k).value = item.filters[k];
    $("query").value = item.query;
    savedOnly = false;
    $("rankTable").checked = item.rankTable === true || item.sort.endsWith("Rank");
    sort = item.sort;
    direction = item.direction;
    rules = item.rules;
    $("latest").click();
    rebuild();
    const date = edition.asOf.slice(0,10);
    notice("Applied “" + name + "” to " + date +
      (date === item.date ? "." : " · Originally saved " + item.date + "."));
  }
  function picker(items, value, label, change) {
    const box = el("select");
    box.setAttribute("aria-label", label);
    for (const [key, [text]] of items) box.add(new Option(text,key));
    box.value = value;
    box.onchange = () => { change(box.value); update(); };
    return box;
  }
  function rebuild() {
    const host = $("ruleRows");
    host.replaceChildren();
    rules.forEach((rule,i) => {
      const row = el("div",null,"ruleRow");
      const n = String(i+1);
      const unit = el("span",screenFactors.get(rule.key)[1],"ruleUnit");
      const threshold = el("input");
      threshold.value = rule.value;
      threshold.maxLength = 32;
      threshold.placeholder = "Value";
      threshold.setAttribute("aria-label","Threshold " + n + " in " + unit.textContent);
      threshold.oninput = () => { rule.value = threshold.value.trim(); update(); };
      const metric = picker(screenFactors,rule.key,"Metric " + n, value => {
        rule.key = value;
        unit.textContent = screenFactors.get(value)[1];
        threshold.setAttribute("aria-label","Threshold " + n + " in " + unit.textContent);
        rule.value = threshold.value = "";
      });
      const op = picker(screenOperators,rule.op,"Comparison " + n, value => { rule.op = value; });
      const remove = button("×", () => {
        rules.splice(i,1);
        rebuild();
        (host.children[Math.min(i,rules.length-1)]?.querySelector("select") || $("addRule")).focus();
      });
      remove.setAttribute("aria-label", "Remove rule " + n);
      const valueBox = el("div",null,"ruleValue");
      valueBox.append(threshold,unit);
      row.append(metric,op,valueBox,el("div",null,"ruleCount"),remove);
      host.append(row);
    });
    $("addRule").disabled = rules.length >= 8;
    $("clearRules").disabled = !rules.length;
    update();
  }
  function filter(base) {
    const {matches, steps} = applyRules(base, rules);
    $("recordStatus").textContent = "";
    $("recordPrivacy").hidden = !savedOnly;
    notice("");
    let blocked = false;
    steps.forEach(({invalid,missing,count,passed},i) => {
      const row = $("ruleRows").children[i];
      row.querySelector("input").setAttribute("aria-invalid", String(invalid));
      const result = row.querySelector(".ruleCount");
      result.textContent = invalid ? (rules[i].key.endsWith("Rank") ? "Enter 0 to 100" : "Enter a number") : blocked ? "Waiting for a valid rule" :
        passed + " of " + count + " pass · " + missing + " missing";
      result.style.setProperty("--pass", (base.length ? 100*passed/base.length : 0) + "%");
      blocked ||= invalid;
    });
    $("screenCount").textContent = blocked ? "Incomplete rule · results withheld" :
      rules.length ? rules.length + (rules.length === 1 ? " rule" : " rules") +
        " · " + matches.length + " of " + base.length + " match" : "Build or reopen a screen";
    $("screenSummary").textContent = rules.map(({key,op,value}) =>
      screenFactors.get(key)[0] + " " + screenOperators.get(op)[0] + " " +
      (value || "?") + screenFactors.get(key)[1]).join("  ·  ");
    renderScreenAudit(base, rules);
    screenHistory.render(rules,matches);
    return matches;
  }
  function init() {
    screenHistory.init();
    $("addRule").onclick = () => {
      rules.push({key:"margin",op:"min",value:""});
      rebuild();
      $("ruleRows").lastElementChild.querySelector("select").focus();
    };
    $("clearRules").onclick = () => { rules = []; rebuild(); };
    $("saveScreen").onclick = storeScreen;
    $("loadScreen").onclick = () => useScreen(false);
    $("deleteScreen").onclick = () => useScreen(true);
    $("screenList").onchange = () => {
      $("loadScreen").disabled = $("deleteScreen").disabled = !$("screenList").value;
    };
    $("screenPresets").replaceChildren(...presets.map(([label,items]) => button(label, () => {
      rules = items.map(([key,op,value]) => ({key,op,value}));
      rebuild();
    })));
    library();
  }
  function record() {
    if (!rules.every(validRule)) return null;
    const base = screenBase();
    const {steps} = applyRules(base,rules);
    const audit = auditScreen(base,rules);
    return {
      schema:"psu-screen-v1", edition:archived ? "screen" : "daily", asOf:edition.asOf,
      filters:Object.fromEntries(filters.map(k=>[k,$(k).value.trim()])),
      watchlist:savedOnly ? [...saved].sort() : null,
      rules:rules.map(({key,op,value})=>({key,op,value})),
      sort, direction, base:base.length, steps,
      exclusions:audit ? {
        multiple:audit.multiple,
        groups:audit.groups.map(g=>({
          outside:g.misses.map(m=>m.row.symbol).sort(),
          unavailable:g.missing.map(r=>r.symbol).sort(),
        })),
      } : null,
      symbols:rows.map(r=>r.symbol),
    };
  }
  return {init, filter, record, refreshHistory() { screenHistory.render(rules,rows); }, reset() { rules = []; rebuild(); }};
})();
