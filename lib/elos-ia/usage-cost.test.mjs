import test from "node:test";
import assert from "node:assert/strict";
import { defaultRatesForModel, estimateMaxQuestionCostUsd, estimateUsageCostUsd } from "./usage-cost.mjs";

test("calcula custo do gpt-6-luna descontando entrada em cache", () => {
  const rates = defaultRatesForModel("gpt-6-luna");
  const cost = estimateUsageCostUsd({ inputTokens: 1_000_000, cachedInputTokens: 200_000, outputTokens: 100_000 }, rates);
  assert.equal(cost, 0.132);
});

test("reserva custo conservador da pergunta antes de chamar a OpenAI", () => {
  const cost = estimateMaxQuestionCostUsd({
    rates: defaultRatesForModel("gpt-6-luna"),
    turnTokenBudget: 60_000,
    maxOutputTokens: 16_000,
    maxRounds: 4,
  });
  assert.equal(cost, 0.052);
});

test("modelo desconhecido usa tarifa conservadora", () => {
  assert.deepEqual(defaultRatesForModel("modelo-futuro"), { input: 10, cachedInput: 1, output: 50 });
});

test("standard rates for document candidates are not batch prices",()=>{
 assert.deepEqual(defaultRatesForModel('gpt-6.2-sol'),{input:2,cachedInput:0.1,output:10});
 assert.deepEqual(defaultRatesForModel('gpt-6.2-astra'),{input:8,cachedInput:0.4,output:40});
});
