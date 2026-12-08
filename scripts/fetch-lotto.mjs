import fs from "node:fs/promises";
import path from "node:path";

const FIRST_DRAW_MS = Date.UTC(2002, 11, 7, 12, 0, 0);
const WEEK_MS = 1000 * 60 * 60 * 24 * 7;
const OUTPUT_PATH = path.resolve(process.cwd(), "lotto-history.json");

function estimateLatestDrawNo() {
  const now = new Date();
  const kstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const day = kstNow.getUTCDay();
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

function normalizeRound(drwNo, date, rawNumbers, bonus) {
  const numbers = rawNumbers.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 45);
  const bonusNum = Number(bonus);
  if (numbers.length !== 6 || !Number.isInteger(bonusNum) || bonusNum < 1 || bonusNum > 45) {
    return null;
  }
  return {
    drwNo: Number(drwNo),
    date: String(date || ""),
    numbers: numbers.sort((a, b) => a - b),
    bonus: bonusNum,
  };
}

async function fetchText(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "application/json, text/html, */*;q=0.8",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8",
      Referer: "https://www.dhlottery.co.kr/",
      ...extraHeaders,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

async function fromOfficialApi(drwNo) {
  const url = `https://www.dhlottery.co.kr/common.do?method=getLottoNumber&drwNo=${drwNo}`;
  const raw = await fetchText(url, { Accept: "application/json, text/javascript, */*;q=0.01" });
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) {
    throw new Error(`Non-JSON response from official API for round ${drwNo}`);
  }
  const data = JSON.parse(trimmed);
  if (data.returnValue !== "success") {
    return null;
  }
  return normalizeRound(
    data.drwNo,
    data.drwNoDate,
    [data.drwtNo1, data.drwtNo2, data.drwtNo3, data.drwtNo4, data.drwtNo5, data.drwtNo6],
    data.bnusNo
  );
}

async function fromLotteryPageHtml(drwNo) {
  const url = `https://www.dhlottery.co.kr/gameResult.do?method=byWin&drwNo=${drwNo}`;
  const html = await fetchText(url, { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" });

  const dateMatch = html.match(/추첨일\s*:\s*([0-9]{4}년\s*[0-9]{1,2}월\s*[0-9]{1,2}일|[0-9]{4}-[0-9]{2}-[0-9]{2})/);
  const winBlockMatch = html.match(/당첨번호[\s\S]*?<\/div>/i);
  const bonusMatch = html.match(/보너스번호[\s\S]*?<span[^>]*>(\d{1,2})<\/span>/i);

  if (!winBlockMatch || !bonusMatch) {
    return null;
  }

  const ballMatches = [...winBlockMatch[0].matchAll(/<span[^>]*class="[^"]*ball_645[^"]*"[^>]*>(\d{1,2})<\/span>/gi)];
  const numbers = ballMatches.slice(0, 6).map((m) => Number(m[1]));
  const bonus = Number(bonusMatch[1]);
  const dateStr = dateMatch ? dateMatch[1].replace(/\s+/g, " ").trim() : "";

  return normalizeRound(drwNo, dateStr, numbers, bonus);
}

async function fetchRoundWithFallback(drwNo) {
  const providers = [
    () => fromOfficialApi(drwNo),
    () => fromLotteryPageHtml(drwNo),
  ];

  for (const fn of providers) {
    try {
      const round = await fn();
      if (round) return round;
    } catch (err) {
      console.warn(`[round ${drwNo}] ${err.message}`);
    }
  }
  return null;
}

async function main() {
  let latestNo = estimateLatestDrawNo();
  let latestRound = await fetchRoundWithFallback(latestNo);

  if (!latestRound && latestNo > 1) {
    latestNo -= 1;
    latestRound = await fetchRoundWithFallback(latestNo);
  }

  if (!latestRound) {
    throw new Error("최신 회차 데이터를 가져오지 못했습니다.");
  }

  const rounds = [latestRound];
  for (let offset = 1; offset < 10 && latestNo - offset >= 1; offset++) {
    const r = await fetchRoundWithFallback(latestNo - offset);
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
