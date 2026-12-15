"use strict";

// Bind the record to the exact downloaded bytes, including the original JSON formatting.
function bindScreenRecord(bytes) {
  const day = edition.asOf.slice(0,10);
  const stem = "patel-" + (archived ? "archive" : "daily") + "-" + day;
  const message = $("recordStatus");
  const recordButton = $("recordDownload");
  $("recordSource").onclick = () => {
    const url = URL.createObjectURL(new Blob([bytes], {type:"application/json"}));
    const link = el("a");
    link.href = url;
    link.download = stem + "-source.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),2000);
  };
  recordButton.onclick = async () => {
    // Capture all user inputs synchronously, before the hash promise can yield.
    const record = screenDesk.record();
    if (!record) {
      message.textContent = "Complete all rules before saving this record.";
      return;
    }
    recordButton.disabled = true;
    try {
      const digest = await crypto.subtle.digest("SHA-256",bytes);
      const sha256 = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
      savePortfolioFile({...record,sha256}, stem + "-screen.json");
      message.textContent = "Record prepared · " + record.symbols.length + " matches · SHA-256 " +
        sha256.slice(0,12) + "…";
    } catch {
      message.textContent = "Could not create the record. Use HTTPS and allow browser downloads.";
    } finally {
      recordButton.disabled = false;
    }
  };
}
