/**
 * 2026-12-24：比較三個LLM解析功能換模型後的品質/成本（預設 claude-sonnet-5 vs claude-haiku-5-5）。
 * 只讀DB、不寫入。每份原文用兩個模型各解析一次，結果並排存成JSON給人工比對。
 *
 * 用法：
 *   DATABASE_URL=... ANTHROPIC_API_KEY=... npx tsx scripts/compare-parse-models.ts [輸出檔] [每類幾份]
 *   可用 MODELS=claude-sonnet-5,claude-haiku-5-5 指定比較的模型
 */
import "dotenv/config";
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { parseTranscript } from "@/lib/youtube/parseTranscript";
import { parseInstitutionalReport } from "@/lib/marketData/parseInstitutionalReport";
import { parseEarningsCall } from "@/lib/marketData/parseEarningsCall";
import { fetchArticleFullText } from "@/lib/marketData/esunsecClient";
import { downloadMopsPdf } from "@/lib/marketData/mopsClient";
import { extractPdfText } from "@/lib/marketData/extractPdfText";

const MODELS = (process.env.MODELS ?? "claude-sonnet-5,claude-haiku-5-5").split(",");
/** 每百萬token美金（輸入/輸出），只用來粗估 */
const PRICE: Record<string, [number, number]> = {
  "claude-sonnet-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const outFile = process.argv[2] ?? "parse-model-comparison.json";
const perKind = Number(process.argv[3] ?? 3);
/** 只跑某幾類，例如 KINDS=institutional */
const KINDS = (process.env.KINDS ?? "youtube,institutional,earnings").split(",");

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/** 用免費的count_tokens粗估輸入/輸出token數 */
async function tokens(model: string, text: string): Promise<number> {
  const r = await client.messages.countTokens({ model, messages: [{ role: "user", content: text }] });
  return r.input_tokens;
}

type Sample = { kind: string; label: string; text: string; run: (text: string) => Promise<unknown> };

async function loadSamples(): Promise<Sample[]> {
  const samples: Sample[] = [];

  const videos = await prisma.youtubeVideo.findMany({
    where: { transcript: { not: null }, summary: { not: null } },
    orderBy: { publishedAt: "desc" },
    take: perKind,
    select: { title: true, transcript: true },
  });
  for (const v of videos) samples.push({ kind: "youtube", label: v.title, text: v.transcript!, run: parseTranscript });

  // 法人報告不限已解析過的（2026-12-24時180篇全部還沒解析成功過）
  const articles = await prisma.institutionalReportArticle.findMany({
    orderBy: { publishDate: "desc" },
    take: perKind,
    select: { postId: true, title: true },
  });
  for (const a of articles) {
    const text = await fetchArticleFullText(a.postId);
    if (text) samples.push({ kind: "institutional", label: a.title, text, run: parseInstitutionalReport });
  }

  const calls = await prisma.earningsCallAnalysis.findMany({
    where: { profitGrowthSummary: { not: null } },
    orderBy: { conferenceDate: "desc" },
    take: perKind * 2, // MOPS下載偶爾失敗，多抓幾份候補
    select: { pdfFileName: true, stock: { select: { ticker: true } } },
  });
  let earningsLoaded = 0;
  for (const c of calls) {
    if (earningsLoaded >= perKind) break;
    try {
      const text = await extractPdfText(await downloadMopsPdf(c.pdfFileName));
      samples.push({ kind: "earnings", label: `${c.stock.ticker} ${c.pdfFileName}`, text, run: parseEarningsCall });
      earningsLoaded++;
    } catch (err) {
      console.warn(`  略過 ${c.pdfFileName}：${(err as Error).message}`);
    }
  }
  return samples;
}

async function main() {
  const samples = await loadSamples();
  console.log(`共 ${samples.length} 份原文，模型：${MODELS.join(" vs ")}`);
  const results = [];
  const cost: Record<string, number> = Object.fromEntries(MODELS.map((m) => [m, 0]));

  for (const s of samples.filter((x) => KINDS.includes(x.kind))) {
    const row: Record<string, unknown> = { kind: s.kind, label: s.label, chars: s.text.length };
    for (const model of MODELS) {
      process.env.LLM_PARSE_MODEL = model;
      const t0 = Date.now();
      try {
        const out = await s.run(s.text);
        const [pin, pout] = PRICE[model] ?? [0, 0];
        const usd = ((await tokens(model, s.text)) * pin + (await tokens(model, JSON.stringify(out))) * pout) / 1e6;
        cost[model] += usd;
        row[model] = { seconds: (Date.now() - t0) / 1000, estUsd: Number(usd.toFixed(4)), output: out };
      } catch (err) {
        row[model] = { error: (err as Error).message };
      }
    }
    results.push(row);
    console.log(`  ✓ ${s.kind} ${s.label.slice(0, 40)}`);
  }

  fs.writeFileSync(outFile, JSON.stringify({ models: MODELS, estimatedUsd: cost, results }, null, 2));
  console.log("估計花費（這次測試）:", cost);
  console.log("結果存在", outFile);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
