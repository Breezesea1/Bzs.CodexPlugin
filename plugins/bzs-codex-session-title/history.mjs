export function summarizeContext({turns=[],projectHint,maxTurns=6,userChars=2000,assistantChars=3000}={}) {
  const clamp=(v,max)=>typeof v==="string"?v.slice(0,max):"";
  const selected=turns.slice(-maxTurns);
  return {
    project_hint:projectHint,
    original_goal:clamp(turns[0]?.user??"",800),
    turn_count:turns.length,
    turns:selected.map(t=>({
      user:clamp(t.user,userChars),
      assistant:clamp((t.assistant??[]).join("\n"),assistantChars)
    }))
  };
}
