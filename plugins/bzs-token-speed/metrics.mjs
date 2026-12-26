// Codex exposes request boundaries to hooks, and TTFT only for complete turns.
// Keep those clocks separate. Weight throughput by elapsed time, never by sample count.
function weighted(samples) {
  const ms = samples.reduce((sum,row)=>sum+row.durationMs,0);
  return ms ? samples.reduce((sum,row)=>sum+row.outputTokens,0)*1000/ms : null;
}

export function throughput(rows,now) {
  const samples = rows.filter(r=>r.duration_ms >= 80 && r.output_tokens > 0).map(r=>({
    ts:r.completed_at,model:r.model_id,mode:'e2e',durationMs:r.duration_ms,
    outputTokens:r.output_tokens,reasoningTokens:r.reasoning_tokens,
    tokPerSec:r.output_tokens*1000/r.duration_ms,
  }));
  const recent = samples.filter(s=>s.ts >= now-600000);
  return {
    latest:samples[0] ?? null,recent10m:weighted(recent),recentCount:recent.length,
    overall:weighted(samples),peak:samples.reduce((best,s)=>!best || best.tokPerSec<s.tokPerSec ? s : best,null),
    samples:samples.slice(0,32).reverse(),
  };
}

export function aggregate(rows) {
  const models = Object.create(null);
  const totals = {outputTokens:0,inputTokens:0,cacheReadTokens:0,cacheCreationTokens:0,reasoningTokens:0};
  for (const row of rows) {
    totals.outputTokens += row.output_tokens;
    totals.inputTokens += row.input_tokens;
    totals.cacheReadTokens += row.cache_read_input_tokens;
    totals.cacheCreationTokens += row.cache_creation_input_tokens;
    totals.reasoningTokens += row.reasoning_tokens;
    if (row.model_id) models[row.model_id] = (models[row.model_id] ?? 0)+1;
  }
  const cacheHitRatio = totals.inputTokens ? Math.min(1,totals.cacheReadTokens/totals.inputTokens) : null;
  return {totals,cacheHitRatio,models,lastRequestAt:rows[0]?.completed_at ?? null};
}
