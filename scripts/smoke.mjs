#!/usr/bin/env node
/**
 * Smoke test ทั้งระบบ — ยิงหน้าเว็บและ API จริง
 *
 * ใช้งาน (จากโฟลเดอร์ back):
 *   npm run smoke
 *   node scripts/smoke.mjs --front=https://wandergo.com --api=https://api.wandergo.com
 *
 * ตัวแปรสภาพแวดล้อม: SMOKE_FRONT, SMOKE_API, SMOKE_TIMEOUT (ms)
 */

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((item) => item.startsWith("--"))
    .map((item) => {
      const [key, ...rest] = item.replace(/^--/, "").split("=");
      return [key, rest.join("=")];
    }),
);

const FRONT = (args.front ?? process.env.SMOKE_FRONT ?? "http://localhost:3000").replace(/\/+$/, "");
const API = (args.api ?? process.env.SMOKE_API ?? "http://localhost:4000").replace(/\/+$/, "");
const TIMEOUT = Number(process.env.SMOKE_TIMEOUT ?? 15000);

const checks = [
  // ---------- หน้าเว็บ ----------
  { name: "home (th)", url: `${FRONT}/th/homepage`, expect: 200, contains: ["WanderGo"] },
  { name: "home (en)", url: `${FRONT}/en/homepage`, expect: 200, contains: ["WanderGo"] },
  { name: "resorts", url: `${FRONT}/th/resort`, expect: 200 },
  { name: "stay search", url: `${FRONT}/th/bookingdetails`, expect: 200 },
  { name: "activities", url: `${FRONT}/th/activities`, expect: 200 },
  { name: "rent cars", url: `${FRONT}/th/rentcars`, expect: 200 },
  { name: "ride", url: `${FRONT}/th/ride`, expect: 200 },
  { name: "promotions", url: `${FRONT}/th/promotions`, expect: 200 },
  { name: "trip plan", url: `${FRONT}/th/plan`, expect: 200 },
  { name: "my trips", url: `${FRONT}/th/mytrips`, expect: 200 },
  { name: "login", url: `${FRONT}/th/login`, expect: 200 },
  { name: "register", url: `${FRONT}/th/register`, expect: 200 },
  { name: "terms", url: `${FRONT}/th/terms`, expect: 200, contains: ["ข้อกำหนดการใช้บริการ"] },
  { name: "privacy", url: `${FRONT}/th/privacy`, expect: 200, contains: ["PDPA"] },
  { name: "cookies", url: `${FRONT}/th/cookie`, expect: 200, contains: ["คุกกี้"] },
  { name: "404 page", url: `${FRONT}/th/definitely-not-a-real-page`, expect: 404, contains: ["ไม่พบหน้าที่คุณต้องการ"] },
  { name: "robots.txt", url: `${FRONT}/robots.txt`, expect: 200, contains: ["sitemap"] },
  { name: "sitemap.xml", url: `${FRONT}/sitemap.xml`, expect: 200, contains: ["<urlset"] },

  // ---------- API ----------
  { name: "api health", url: `${API}/health`, expect: 200, json: (body) => body?.status === "ok" },
  {
    name: "api ready (db)",
    url: `${API}/health/ready`,
    expect: 200,
    json: (body) => body?.status === "ready" && body?.db === "up",
  },
  {
    name: "api stays search",
    url: `${API}/stays/search?page=1&size=5`,
    expect: 200,
    json: (body) => body?.success === true && Array.isArray(body?.items),
  },
  {
    name: "api activities",
    url: `${API}/activities`,
    expect: 200,
    json: (body) => body?.success === true && Array.isArray(body?.data),
  },
  {
    name: "api vouchers",
    url: `${API}/vouchers`,
    expect: 200,
    json: (body) => body?.success === true && Array.isArray(body?.data),
  },
];

async function runCheck(check) {
  const startedAt = Date.now();
  try {
    const response = await fetch(check.url, {
      headers: { "user-agent": "WanderGo-Smoke/1.0" },
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: "follow",
    });
    const bodyText = await response.text();
    const duration = Date.now() - startedAt;

    if (response.status !== check.expect) {
      return { ok: false, check, detail: `status ${response.status} (expected ${check.expect})`, duration };
    }
    for (const marker of check.contains ?? []) {
      if (!bodyText.includes(marker)) {
        return { ok: false, check, detail: `missing marker "${marker}"`, duration };
      }
    }
    if (check.json) {
      let body;
      try {
        body = JSON.parse(bodyText);
      } catch {
        return { ok: false, check, detail: "response is not JSON", duration };
      }
      if (!check.json(body)) {
        return { ok: false, check, detail: "JSON payload did not match expected shape", duration };
      }
    }
    return { ok: true, check, duration };
  } catch (error) {
    return {
      ok: false,
      check,
      detail: error?.name === "TimeoutError" ? `timeout after ${TIMEOUT}ms` : String(error?.message ?? error),
      duration: Date.now() - startedAt,
    };
  }
}

async function main() {
  console.log(`WanderGo smoke test`);
  console.log(`  front: ${FRONT}`);
  console.log(`  api:   ${API}`);
  console.log(`  checks: ${checks.length}\n`);

  const results = [];
  const concurrency = 4;
  for (let i = 0; i < checks.length; i += concurrency) {
    const batch = checks.slice(i, i + concurrency);
    const settled = await Promise.all(batch.map(runCheck));
    results.push(...settled);
  }

  let failures = 0;
  for (const result of results) {
    const label = result.ok ? "PASS" : "FAIL";
    if (!result.ok) failures += 1;
    const suffix = result.ok ? "" : `  ← ${result.detail}`;
    console.log(`${label}  ${String(result.duration).padStart(5)}ms  ${result.check.name}${suffix}`);
  }

  console.log(`\n${results.length - failures}/${results.length} passed`);
  if (failures > 0) {
    console.log("\nตรวจว่า front/back รันอยู่ และ URL ถูกต้อง (หรือส่ง --front= --api=)");
    process.exit(1);
  }
}

await main();
