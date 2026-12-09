import fs from "fs";
import path from "path";
import { chromium } from "playwright";

const ROUTES = [
  { nodeFrom: "IDAMQ", nodeTo: "IDSUB" },
];

const OUTPUT_FILE = path.resolve("./public/jadwal.json");

function formatWIB(ms) {
  return (
    new Date(ms).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }) + " WIB"
  );
}

function readExistingSchedules() {
  if (!fs.existsSync(OUTPUT_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
    return Array.isArray(parsed.schedules) ? parsed.schedules : [];
  } catch {
    return [];
  }
}

async function scrapeRoute(page, { nodeFrom, nodeTo }) {
  const effectiveDate = Date.now();
  const url = `https://meratus-one.com/product/sea-freight?nodeFrom=${encodeURIComponent(
    nodeFrom
  )}&nodeTo=${encodeURIComponent(nodeTo)}&effectiveDate=${effectiveDate}`;

  const capturedApi = [];

  const handleResponse = async (res) => {
    try {
      const ct = res.headers()["content-type"] || "";
      if (!ct.includes("application/json")) return;
      const text = await res.text();
      if (
        text.includes("voyage") ||
        text.includes("vessel") ||
        text.includes("etd") ||
        text.includes("eta") ||
        text.includes("schedule")
      ) {
        capturedApi.push({
          url: res.url(),
          data: JSON.parse(text),
        });
      }
    } catch {
      // Abaikan respons non-JSON
    }
  };

  page.on("response", handleResponse);

  console.log(`Mengakses: ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(7000);

  const extracted = await page.evaluate(
    (fromCode, toCode) => {
      const text = document.body.innerText || "";
      const lines = text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);

      const items = [];
      for (let i = 0; i < lines.length; i++) {
        if (/^\d+\s+days?$/i.test(lines[i])) {
          const durationDays = parseInt(lines[i], 10) || 0;
          const transitType =
            lines[i + 1] && /direct|transit/i.test(lines[i + 1])
              ? lines[i + 1]
              : "Direct";
          const vessel = lines[i - 2] || "MERATUS SCHEDULE";
          const voyage = lines[i - 1] || "-";
          const block = lines.slice(Math.max(0, i - 6), i + 12).join(" | ");

          items.push({
            nodeFrom: fromCode,
            fromLabel: fromCode,
            nodeTo: toCode,
            toLabel: toCode,
            vessel,
            voyage,
            etb: "-",
            etd: "-",
            eta: "-",
            durationDays,
            transitType,
            openStack: "-",
            closeCyDry: "-",
            closeCyReefer: "-",
            siSubmission: "-",
            rawInfo: block,
          });
        }
      }
      return items;
    },
    nodeFrom,
    nodeTo
  );

  page.off("response", handleResponse);

  return {
    items: extracted,
    apiCount: capturedApi.length,
  };
}

async function run() {
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  const previousSchedules = readExistingSchedules();
  const collected = [];

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      viewport: { width: 1366, height: 768 },
    });

    const page = await context.newPage();

    for (const route of ROUTES) {
      try {
        const res = await scrapeRoute(page, route);
        console.log(
          `Rute ${route.nodeFrom}->${route.nodeTo}: ${res.items.length} jadwal DOM, ${res.apiCount} payload JSON`
        );
        collected.push(...res.items);
      } catch (err) {
        console.error(`Gagal grab rute ${route.nodeFrom}->${route.nodeTo}:`, err.message);
      }
    }
  } finally {
    await browser.close();
  }

  const finalSchedules = collected.length > 0 ? collected : previousSchedules;

  const payload = {
    lastUpdated: formatWIB(Date.now()),
    sourceMode: collected.length > 0 ? "fresh_grab" : "kept_previous",
    total: finalSchedules.length,
    schedules: finalSchedules,
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(payload, null, 2), "utf8");
  console.log(`File tersimpan di ${OUTPUT_FILE} (total: ${finalSchedules.length})`);
}

run();
