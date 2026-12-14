"use strict";
let peerSector = "";
function renderBenchmark(host, model, rows) {
  const section = el("section", null, "benchmark");
  const heading = el("div", null, "bench-head");
  const select = el("select");
  select.id = "benchmarkChoice";
  select.setAttribute("aria-label", "Peer benchmark");
  select.add(new Option("All eligible issuers", ""));
  for (const sector of [...new Set(rows.map(r => r.sector))].sort())
    select.add(new Option(sector, sector));
  select.value = peerSector;
  heading.append(el("h3", "Basket vs. peers"), select);
  const body = el("div");
  section.append(heading, body);
  host.append(section);

  function drawComparison() {
    peerSector = select.value;
    const study = benchmarkStudy(model, rows, peerSector);
    const {dates, path} = model;
    const n = dates.length;
    const readout = el("div", null, "bench-values");
    const combined = path.concat(study?.path || []);
    const lo = Math.min(...combined), hi = Math.max(...combined);
    const compactPlot = section.clientWidth < 475;
    const width = compactPlot ? 376 : 600;
    const span = width - 68;
    const x = i => 5 + span * i / (n - 1);
    const y = v => hi === lo ? 87 : 155 - 136 * (v - lo) / (hi - lo);
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 "+width+" 174");
    svg.setAttribute("role","slider");
    svg.setAttribute("aria-label","Shared closing date. Use left or right arrows to inspect.");
    svg.setAttribute("tabindex","0");
    svg.setAttribute("aria-valuemin","0");
    svg.setAttribute("aria-valuemax",n-1);
    function mark(tag,attrs) {
      const node = document.createElementNS(svg.namespaceURI, tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      svg.append(node);
      return node;
    }
    for (const v of new Set([hi,100,lo])) {
      mark("line",{x1:5,x2:x(n-1),y1:y(v),y2:y(v),stroke:"var(--line)","stroke-dasharray":"3 4"});
      if (v === 100 && (Math.abs(y(100)-y(hi)) < 16 || Math.abs(y(100)-y(lo)) < 16) && hi !== lo) continue;
      mark("text",{x:width-3,y:y(v)+4,fill:"var(--fade)","text-anchor":"end"}).textContent=v.toFixed(2);
    }
    const series = (p,color,dash) => mark("polyline",{
      points:p.map((v,i)=>x(i)+","+y(v)).join(" "),fill:"none",stroke:color,
      "stroke-width":2.3,"stroke-dasharray":dash,
    });
    if (study) series(study.path,"var(--gold)","6 4");
    series(path,"var(--mint)","none");
    const cursor = mark("line",{y1:7,y2:166,stroke:"var(--fade)"});
    const dot = mark("circle",{r:4,fill:"var(--mint)"});
    const other = study && mark("circle",{r:4,fill:"var(--gold)"});
    let i = n-1;
    function inspect(next) {
      i = Math.min(n-1,Math.max(0,next));
      for (const k of ["x1","x2"]) cursor.setAttribute(k,x(i));
      dot.setAttribute("cx",x(i));
      dot.setAttribute("cy",y(path[i]));
      readout.replaceChildren(el("span",dates[i]), el("span","Basket "+path[i].toFixed(2),"mint"));
      if (study) {
        other.setAttribute("cx",x(i));
        other.setAttribute("cy",y(study.path[i]));
        readout.append(el("span","Peers "+study.path[i].toFixed(2),"bench-peer"));
      }
      svg.setAttribute("aria-valuenow",i);
      svg.setAttribute("aria-valuetext",Array.from(readout.children,c=>c.textContent).join(", "));
    }
    svg.onkeydown = (e) => {
      const next = {Home:0, End:n-1, ArrowLeft:i-1, ArrowRight:i+1}[e.key];
      if (Number.isInteger(next)) { e.preventDefault(); inspect(next); }
    };
    svg.onpointerdown = svg.onpointermove = (e) => {
      const point = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      inspect(Math.round((point.x-5)*(n-1)/span));
    };
    inspect(n-1);
    const endpoints = el("div",null,"bench-endpoints");
    endpoints.append(el("span", dates[0]), el("span", "Base 100"), el("span", dates.at(-1)));
    body.replaceChildren(readout,svg,endpoints);
    if (!study) {
      body.append(el("p","Peer study unavailable. At least five distinct matching issuers and verified holding IDs are required. Only the basket is shown."));
      return;
    }
    const stats = el("div",null,"stats");
    const value = v => v == null ? "—" : v.toFixed(2);
    for (const [name,v] of [["Basket return",pct(model.change)],["Peer return",pct(study.change)],["Return gap",value(study.spread)+" pp"],
      ["Beta",value(study.beta)],["Correlation",value(study.correlation)],
      ["Daily tracking error",study.trackingError == null ? "—" : value(study.trackingError)+"%"]]) {
      const cell = el("div");
      cell.append(el("small",name),el("b",v));
      stats.append(cell);
    }
    const info = el("details");
    const csv = el("a","Download comparison CSV ↓");
    csv.download = "patel-peers-"+dates.at(-1)+".csv";
    const priceSource = rows.find(r=>r.symbol===study.members[0]).source;
    const csvRows = [["Close date","Basket (100)","Peers (100)","Gap (pp)","Peer group","Peer count","Basket symbols","Initial weights","Price source","Peer symbols","Window beta","Window correlation","Daily tracking error (%)"],
      ...dates.map((d,i)=>[d,path[i],study.path[i],path[i]-study.path[i],peerSector||"All eligible issuers",
        study.members.length,model.parts.map(p=>p.symbol).join(" "),model.parts.map(p=>p.w).join(" "),priceSource,i === 0 ? study.members.join(" ") : "",
        ...[study.beta,study.correlation,study.trackingError].map(v=>i === 0 ? v ?? "" : "")])];
    csv.href = "data:text/csv;charset=utf-8," + encodeURIComponent(csvRows.map(row=>row.map(v=>typeof v === "number" ? v : '"'+String(v).replaceAll('"','""')+'"').join(",")).join("\r\n"));
    info.append(el("summary",study.members.length+" peer issuers · Method and constituents"),
      el("p","Both paths start at 100. Peers start equally weighted and drift with prices. Current snapshot membership can introduce survivorship bias. This is a custom comparison, not an index."),
      el("p","Excludes held issuers. Each peer needs all basket dates. Only the first alphabetically eligible ticker per issuer is included. The return gap is basket minus peer return in percentage points."),
      el("p","Beta divides daily return covariance by peer variance. Correlation measures linear co-movement. Daily tracking error is the sample standard deviation of return differences. These statistics need eight returns. Undefined values show a dash."),
      el("p",study.members.join(" · ")));
    body.append(stats,info,csv,el("small","Save the basket and source snapshot with this CSV to verify the comparison in Python. Window statistics appear on the first row."));
  }
  select.onchange = drawComparison;
  drawComparison();
}
