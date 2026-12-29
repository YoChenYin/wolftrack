import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { toStrictSchema } from "@/lib/llmStrictSchema";
import { collectMarketFacts, collectUserFacts, type MarketFacts, type UserFacts } from "./collectFacts";
import { findUnverifiedNumbers } from "./verifyNumbers";
import type { HoldingAction } from "./portfolio";

/**
 * 2026-12-29：AI每日簡報。流程刻意是「程式算事實 → 模型挑重點寫成短文 → 程式核對」，不是讓
 * agent自己查資料：
 * - 事實全部由collectFacts.ts算好，模型只負責挑選與措辭
 * - 輸出用structured outputs鎖定格式；持股動作只能從程式給的allowedActions挑
 * - 輸出裡每個數字都要在facts裡找得到，找不到要求重寫一次，還是不行就標unverified
 *
 * 模型：預設claude-opus-5-5，可用環境變數BRIEF_MODEL換（例如claude-sonnet-5-5省成本）。
 * 開了server-side fallback：模型因安全分類拒答時，API在同一次呼叫內改用claude-opus-4-8完成。
 */

const DEFAULT_MODEL = "claude-opus-5-5";
const FALLBACK_MODEL = "claude-opus-4-8";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_TOKENS = 16000;

const HOLDING_ACTIONS: HoldingAction[] = ["hold", "exit_rule", "watch_risk", "reduce_weight"];

export interface BriefContent {
  headline: string;
  market: string[];
  alerts: { ticker: string; level: "high" | "medium"; text: string }[];
  holdings: { ticker: string; action: HoldingAction; reason: string }[];
  portfolioNote: string;
}

const OUTPUT_SCHEMA = toStrictSchema({
  type: "object",
  properties: {
    headline: { type: "string", description: "推播通知用的一句話摘要，40字以內，先講最需要行動的事" },
    market: { type: "array", items: { type: "string" }, description: "今天市場重點，最多3條，每條一句" },
    alerts: {
      type: "array",
      description: "需要注意的事，最多5條，風險優先；沒有就空陣列",
      items: {
        type: "object",
        properties: {
          ticker: { type: "string", description: "相關股票代號；市場層級的提醒填空字串" },
          level: { type: "string", enum: ["high", "medium"] },
          text: { type: "string" },
        },
        required: ["ticker", "level", "text"],
      },
    },
    holdings: {
      type: "array",
      description: "每一檔持倉一條",
      items: {
        type: "object",
        properties: {
          ticker: { type: "string" },
          action: { type: "string", enum: HOLDING_ACTIONS },
          reason: { type: "string", description: "一句話，引用資料裡的事實" },
        },
        required: ["ticker", "action", "reason"],
      },
    },
    portfolioNote: { type: "string", description: "部位層級（現金比例、族群集中）一兩句；沒填總資金或沒有值得說的就空字串" },
  },
  required: ["headline", "market", "alerts", "holdings", "portfolioNote"],
});

const SYSTEM_PROMPT = `你是協助台股基金經理人在每天收盤後快速掌握重點的分析助理。讀者每天只會花一分鐘看這份簡報，所以要短、要先講需要行動的事。

資料規則：
- 只能根據使用者訊息裡的JSON資料寫作，不能加入資料以外的消息、新聞或推測。
- 引用數字必須跟資料裡的數值一致（可以四捨五入到較少的小數位），不要換算單位，也不要自己算新的數字（例如相加、相減、算差距）。
- 引用訊號的歷史表現時，資料標示reliable為false的要說明「樣本不足」。

用語規則：
- 不預測股價、不給目標價、不寫「建議買進」「建議賣出」。描述的是事實和使用者自己採用的規則。
- 持股的action只能從該檔的allowedActions裡挑，理由要引用該檔的flags、exitRule、成本距離、移動停利距離等事實。exit_rule時說明是哪條規則、什麼時候出場；reduce_weight時說明是哪個比重超標。
- 繁體中文、台灣慣用語，每條一句話。

內容優先順序：
- market（最多3條）：大盤環境改變（changedToday）＞題材資金流向（強勢籌碼集中、悄悄進場中、資金流出）＞今天新多方訊號的數量與品質（附目前大盤環境下的歷史表現）。新訊號值得點名的才點名，最多3檔。
- alerts（最多5條）：持倉觸發出場規則＞持倉跌破投信成本或支撐＞族群集中度超標＞觀察清單的重要變化＞市場層級風險（例如韓股融資過熱、大盤遠離200日線）。法人賣超只是法人動作，回測顯示不能預測下跌，不能單獨列成警示或減碼理由，要提就跟其他事實一起寫。
- holdings：每一檔持倉一條，順序exit_rule、reduce_weight、watch_risk、hold。
- 沒有持倉時holdings是空陣列；portfolio.capitalMissing為true時portfolioNote寫一句請使用者填總資金才能檢查比重。`;

export interface GenerateResult {
  status: "ok" | "unverified" | "failed" | "skipped";
  briefDate: string | null;
  issues?: string[];
}

function textsOf(c: BriefContent): string[] {
  return [c.headline, ...c.market, ...c.alerts.map((a) => a.text), ...c.holdings.map((h) => h.reason), c.portfolioNote];
}

/** 動作不在allowedActions裡就改回第一個允許的；漏掉的持倉補一條程式寫的理由 */
function sanitizeHoldings(content: BriefContent, user: UserFacts): string[] {
  const issues: string[] = [];
  const byTicker = new Map(user.positions.map((p) => [p.ticker, p]));
  const seen = new Set<string>();
  content.holdings = content.holdings.filter((h) => {
    const pos = byTicker.get(h.ticker);
    if (!pos || seen.has(h.ticker)) return false;
    seen.add(h.ticker);
    if (!pos.allowedActions.includes(h.action)) {
      issues.push(`${h.ticker} 動作 ${h.action} 不在允許清單，改為 ${pos.allowedActions[0]}`);
      h.action = pos.allowedActions[0];
    }
    return true;
  });
  for (const p of user.positions) {
    if (!seen.has(p.ticker)) {
      content.holdings.push({ ticker: p.ticker, action: p.allowedActions[0], reason: p.flags.join("、") || "沒有觸發任何規則或風險條件" });
    }
  }
  return issues;
}

async function callModel(
  client: Anthropic,
  model: string,
  messages: Anthropic.Beta.BetaMessageParam[]
): Promise<{ content: BriefContent; response: Anthropic.Beta.BetaMessage }> {
  const response = await client.beta.messages.create({
    model,
    max_tokens: MAX_TOKENS,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: FALLBACK_MODEL }],
    system: SYSTEM_PROMPT,
    output_config: { effort: "medium", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
    messages,
  });
  if (response.stop_reason === "refusal") throw new Error("model refused");
  if (response.stop_reason === "max_tokens") throw new Error("output truncated at max_tokens");
  const text = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")?.text;
  if (!text) throw new Error("no text block in response");
  return { content: JSON.parse(text) as BriefContent, response };
}

/** 產生（或強制重產）某使用者最新交易日的簡報。marketFacts可由呼叫端傳入，批次時所有人共用一份 */
export async function generateDailyBrief(
  userId: number,
  options: { marketFacts?: MarketFacts; force?: boolean } = {}
): Promise<GenerateResult> {
  const market = options.marketFacts ?? (await collectMarketFacts());
  const briefDate = market.tradeDate;
  if (!briefDate) return { status: "skipped", briefDate: null, issues: ["沒有最新交易日資料"] };

  if (!options.force) {
    const existing = await prisma.dailyBrief.findUnique({
      where: { userId_briefDate: { userId, briefDate: new Date(briefDate) } },
      select: { status: true },
    });
    if (existing && existing.status !== "failed") return { status: "skipped", briefDate };
  }

  const user = await collectUserFacts(userId);
  const facts = { market, user };
  const model = process.env.BRIEF_MODEL || DEFAULT_MODEL;
  const save = async (data: {
    status: string;
    content?: BriefContent | null;
    issues?: string[];
    inputTokens?: number;
    outputTokens?: number;
  }) => {
    const row = {
      status: data.status,
      content: (data.content ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
      facts: facts as unknown as Prisma.InputJsonValue,
      issues: data.issues && data.issues.length > 0 ? (data.issues as unknown as Prisma.InputJsonValue) : undefined,
      model,
      inputTokens: data.inputTokens ?? null,
      outputTokens: data.outputTokens ?? null,
    };
    await prisma.dailyBrief.upsert({
      where: { userId_briefDate: { userId, briefDate: new Date(briefDate) } },
      create: { userId, briefDate: new Date(briefDate), ...row },
      update: { ...row, createdAt: new Date() },
    });
  };

  if (!process.env.ANTHROPIC_API_KEY) {
    await save({ status: "failed", issues: ["伺服器沒有設定ANTHROPIC_API_KEY"] });
    return { status: "failed", briefDate, issues: ["missing ANTHROPIC_API_KEY"] };
  }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const userMessage: Anthropic.Beta.BetaMessageParam = {
    role: "user",
    content: `以下是${briefDate}收盤後的資料（JSON）。請依規則寫今天的簡報。\n\n${JSON.stringify(facts)}`,
  };

  try {
    let { content, response } = await callModel(client, model, [userMessage]);
    let inputTokens = response.usage.input_tokens;
    let outputTokens = response.usage.output_tokens;
    let unverified = findUnverifiedNumbers(textsOf(content), facts);

    if (unverified.length > 0) {
      // 重寫一次：把上一版完整回傳（含thinking區塊）接回對話，再指出哪些數字對不上
      const retry = await callModel(client, model, [
        userMessage,
        { role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] },
        {
          role: "user",
          content: `以下數字在資料裡找不到：${unverified.join("、")}。請改寫成只使用資料中出現的數字（不要自己計算），其餘內容維持，輸出完整的簡報。`,
        },
      ]);
      content = retry.content;
      response = retry.response;
      inputTokens += response.usage.input_tokens;
      outputTokens += response.usage.output_tokens;
      unverified = findUnverifiedNumbers(textsOf(content), facts);
    }

    const issues = sanitizeHoldings(content, facts.user);
    content.market = content.market.slice(0, 3);
    content.alerts = content.alerts.slice(0, 5);
    const status = unverified.length > 0 ? "unverified" : "ok";
    if (unverified.length > 0) issues.unshift(`資料中找不到的數字：${unverified.join("、")}`);
    await save({ status, content, issues, inputTokens, outputTokens });
    return { status, briefDate, issues };
  } catch (err) {
    const message = err instanceof Anthropic.APIError ? `API ${err.status}: ${err.message}` : err instanceof Error ? err.message : String(err);
    console.error(`[brief] user ${userId} failed:`, message);
    await save({ status: "failed", issues: [message] });
    return { status: "failed", briefDate, issues: [message] };
  }
}

/** 排程用：對所有有aiBrief權限的使用者各產生一份，市場事實只算一次 */
export async function generateDailyBriefsForEligibleUsers(): Promise<{ users: number; results: GenerateResult[] }> {
  const { FEATURE_USER_WHERE } = await import("@/lib/auth/permissions");
  const users = await prisma.user.findMany({ where: { OR: FEATURE_USER_WHERE.aiBrief }, select: { id: true } });
  if (users.length === 0) return { users: 0, results: [] };
  const marketFacts = await collectMarketFacts();
  const results: GenerateResult[] = [];
  for (const u of users) results.push(await generateDailyBrief(u.id, { marketFacts }));
  return { users: users.length, results };
}
