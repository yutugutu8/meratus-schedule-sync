import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROUTES = [
  { nodeFrom: "IDAMQ", nodeTo: "IDSUB" },
];

const OUTPUT_PATH = path.resolve("public/jadwal.json");

function formatWibDate(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${formatter.format(date)} WIB`;
}

function loadPreviousData() {
  try {
    if (fs.existsSync(OUTPUT_PATH)) {
      const raw = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
      if (Array.isArray(raw.schedules)) {
        return raw;
      }
    }
  } catch (err) {
    console.warn("Gagal membaca jadwal.json sebelumnya:", err.message);
  }
  return {
    lastUpdated: formatWibDate(),
    sourceMode: "kept_previous",
    total: 0,
    schedules: [],
  };
}

async function grabRoute(page, route) {
  const effectiveDate = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const url = `https://meratus-one.com/product/sea-freight?nodeFrom=${encodeURIComponent(route.nodeFrom)}&nodeTo=${encodeURIComponent(route.nodeTo)}&effectiveDate=${effectiveDate}`;

  console.log(`Mengakses: ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(8000);

  const pageSnapshot = await page.evaluate((payload) => {
    const bodyText = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
    return {
      title: document.title || "",
      finalUrl: window.location.href,
      snippet: bodyText.slice(0, 500),
      fullText: bodyText,
      route: payload,
    };
  }, { nodeFrom: route.nodeFrom, nodeTo: route.nodeTo });

  console.log(`Judul halaman [${route.nodeFrom}->${route.nodeTo}]: ${pageSnapshot.title}`);
  console.log(`Cuplikan teks [${route.nodeFrom}->${route.nodeTo}]: ${pageSnapshot.snippet}`);

  return [];
}

async function main() {
  const previous = loadPreviousData();
  const collected = [];

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();

    for (const route of ROUTES) {
      try {
        const rows = await grabRoute(page, route);
        collected.push(...rows);
      } catch (err) {
        console.error(`Gagal grab rute ${route.nodeFrom}->${route.nodeTo}: ${err.message}`);
      }
    }
  } finally {
    await browser.close();
  }

  let finalData;
  if (collected.length > 0) {
    finalData = {
      lastUpdated: formatWibDate(),
      sourceMode: "fresh_grab",
      total: collected.length,
      schedules: collected,
    };
  } else {
    finalData = {
      ...previous,
      lastUpdated: formatWibDate(),
      sourceMode: "kept_previous",
      total: previous.schedules.length,
    };
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(finalData, null, 2)}\n`, "utf8");
  console.log(`File tersimpan di ${OUTPUT_PATH} (total: ${finalData.total})`);
}

main().catch((err) => {
  console.error("Error fatal:", err);
  process.exit(1);
});
