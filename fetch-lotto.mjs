import fs from "node:fs/promises";
import path from "node:path";

const FIRST_DRAW_MS = Date.UTC(2002, 11, 7, 12, 0, 0);
const WEEK_MS = 1000 * 60 * 60 * 24 * 7;
const OUTPUT_PATH = path.resolve(process.cwd(), "lotto-history.json");

function estimateLatestDrawNo() {
  const now = new Date();
  const kstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const day = kstNow.getUTCDay(); // 6 = 토요일
  const hour = kstNow.getUTCHours();
  const diffDays = (day - 6 + 7) % 7;
  const lastSatUtc = Date.UTC(
    kstNow.getUTCFullYear(),
    kstNow.getUTCMonth(),
    kstNow.getUTCDate() - diffDays,
    12,
    0,
    0
  );
  let candidate = Math.floor((lastSatUtc - FIRST_DRAW_MS) / WEEK_MS) + 1;
  if (diffDays === 0 && hour < 21) {
    candidate -= 1;
  }
  return Math.max(1, candidate);
}

async function fetchRound(drwNo) {
  const url = `https://www.dhlottery.co.kr/common.do?method=getLottoNumber&drwNo=${drwNo}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json, text/plain, */*",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for round ${drwNo}`);
  }
  const data = await res.json();
  if (data.returnValue !== "success") {
    return null;
  }
  const numbers = [
    data.drwtNo1,
    data.drwtNo2,
    data.drwtNo3,
    data.drwtNo4,
    data.drwtNo5,
    data.drwtNo6,
  ]
    .map(Number)
    .sort((a, b) => a - b);

  return {
    drwNo: Number(data.drwNo),
    date: String(data.drwNoDate || ""),
    numbers,
    bonus: Number(data.bnusNo),
  };
}

async function main() {
  let latestNo = estimateLatestDrawNo();
  let latestRound = await fetchRound(latestNo);

  if (!latestRound && latestNo > 1) {
    latestNo -= 1;
    latestRound = await fetchRound(latestNo);
  }

  if (!latestRound) {
    throw new Error("최신 회차 데이터를 가져오지 못했습니다.");
  }

  const rounds = [latestRound];
  for (let offset = 1; offset < 10 && latestNo - offset >= 1; offset++) {
    const r = await fetchRound(latestNo - offset);
    if (r) rounds.push(r);
  }

  rounds.sort((a, b) => b.drwNo - a.drwNo);

  const payload = {
    updatedAt: new Date().toISOString(),
    latestDrwNo: rounds[0].drwNo,
    rounds,
  };

  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(`Saved ${rounds.length} rounds up to #${payload.latestDrwNo}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
