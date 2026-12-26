import {efforts,modelId,strategies,validateConfig} from './state.mjs';

const inherit = '继承 Codex 默认模型';
const unused = '未使用';
const defaultEffort = '继承默认档位';
const choices = (...options)=>[...new Set(options.filter(Boolean))];
const entries = cfg=>cfg.models ?? [{model:cfg.model,effort:cfg.effort,timeoutMs:cfg.timeoutMs}];

// The native editor accepts scalar properties only. Slot numbers are one-based.
export function settingsForm(cfg,catalog) {
  const properties = {}, values = {}, layout = [];
  function group(title) {
    const items = [];
    layout.push({kind:'group',title,items});
    return (key,value,field)=>{
      properties[key] = field;
      values[key] = value;
      items.push({kind:'property',property:key});
    };
  }
  const models = entries(cfg);
  const available = new Map(catalog.filter(m=>typeof m.model==='string' && modelId.test(m.model))
    .map(m=>[m.model,m.efforts.filter(e=>efforts.includes(e))]));
  const ids = choices(...available.keys(),...models.map(m=>m.model));
  const main = group('自动命名');
  main('enabled',cfg.enabled,{type:'boolean',title:'启用自动命名',
    description:'仅选择允许接收会话摘要的模型。切换备用模型可能产生额外用量。'});
  if (models[0].model) {
    main('strategy',cfg.strategy ?? 'fallback',{type:'string',title:'调度策略',enum:strategies,
      description:'fallback 按顺序尝试，round-robin 轮换首选，random 随机排序。'});
  }
  const count = models[0].model ? Math.max(5,models.length) : 1;
  for (let i=0;i<count;i++) {
    const n=i+1, entry=models[i];
    const add = group('模型 '+n);
    const options = entry ? ids : ids.filter(id=>!models.some(m=>m.model===id));
    const empty = models.length===1 && !i ? inherit : unused;
    const field = {type:'string',title:'命名模型',enum:[empty,...options]};
    if (!available.size) field.description='暂时无法读取模型目录，保留现有设置。可稍后重新打开页面。';
    else if (entry?.model && !available.has(entry.model)) field.description='当前目录未列出此模型，已保留原有配置。';
    else if (!entry) field.description='选择后追加到已使用的模型末尾。';
    else if (models.length>1) field.description='选择已有模型可交换顺位，选择「未使用」可移除此项。';
    else field.description='选择具体模型后可添加备用模型。';
    add('model'+n,entry ? entry.model ?? inherit : unused,field);
    if (!entry) continue;
    const supported = available.get(entry.model) ?? efforts;
    add('effort'+n,entry.effort ?? defaultEffort,{type:'string',title:'思考档位',
      enum:choices(defaultEffort,...supported,entry.effort)});
    add('timeoutMs'+n,entry.timeoutMs ?? 90000,{type:'integer',title:'超时（毫秒）',minimum:1,maximum:210000});
  }
  if (models[0].model) {
    const failure = group('故障处理');
    failure('failureThreshold',cfg.failureThreshold ?? 2,{type:'integer',title:'连续失败次数',minimum:1});
    failure('cooldownMs',cfg.cooldownMs ?? 60000,{type:'integer',title:'冷却时间（毫秒）',
      minimum:0,maximum:86400000,description:'设为 0 可关闭冷却。'});
  }
  return {schema:{type:'object',properties},values,layout};
}

function accepts(field,value) {
  if (field.enum) return field.enum.includes(value);
  if (field.type==='boolean') return typeof value==='boolean';
  return Number.isSafeInteger(value) && value>=field.minimum && (field.maximum===undefined || value<=field.maximum);
}

export function applySettings(cfg,set,catalog) {
  if (!set || typeof set!=='object' || Array.isArray(set) || !Object.keys(set).length) throw new Error('缺少设置项');
  const form = settingsForm(cfg,catalog);
  const changes = Object.entries(set).filter(([key,value])=>{
    if (!Object.hasOwn(form.schema.properties,key) || !accepts(form.schema.properties[key],value)) {
      throw new Error('无效的设置项或取值，请刷新后重试');
    }
    return value!==form.values[key];
  });
  if (!changes.length) return cfg;
  const next={...cfg};
  const models=entries(cfg).map(m=>({...m}));
  const modelChanges=changes.filter(([key])=>key.startsWith('model'));
  if (modelChanges.length>1) throw new Error('请每次更改一个模型顺位');
  // A native dropdown changes one slot at a time. Move its settings with it.
  for (const [key,id] of modelChanges) {
    const index=Number(key.slice(5))-1;
    const from=models.findIndex(m=>m?.model===id);
    if (id===unused) models[index]=null;
    else if (id===inherit) models[index]={};
    else if (from>=0) [models[index],models[from]]=[models[from],models[index]];
    else {
      const previous=models[index];
      const supported=catalog.find(m=>m.model===id)?.efforts;
      models[index]={model:id,timeoutMs:previous?.timeoutMs};
      if (supported?.includes(previous?.effort)) models[index].effort=previous.effort;
    }
  }
  for (const [key,value] of changes) {
    if (key.startsWith('model')) continue;
    const slot=/^(effort|timeoutMs)(\d+)$/.exec(key);
    if (!slot) {next[key]=value;continue;}
    const entry=models[Number(slot[2])-1];
    if (!entry) throw new Error('不能编辑未使用的模型');
    if (slot[1]==='effort' && value!==defaultEffort) {
      const supported=catalog.find(m=>m.model===entry.model)?.efforts;
      if (supported && !supported.includes(value)) throw new Error('模型不支持该档位');
    }
    if (value===defaultEffort) delete entry.effort;
    else entry[slot[1]]=value;
  }
  const active=models.filter(Boolean);
  if (!active.length) throw new Error('请至少保留一个模型');
  const routingChanged=changes.some(([key])=>['strategy','failureThreshold','cooldownMs'].includes(key));
  if (!active[0].model && modelChanges.length) {
    if (routingChanged) throw new Error('继承默认模型时无法配置调度策略');
    return validateConfig({enabled:next.enabled,...active[0]});
  }
  delete next.model;
  delete next.effort;
  delete next.timeoutMs;
  if (!cfg.models && active.length===1 && !routingChanged) return validateConfig({...next,...active[0]});
  return validateConfig({...next,models:active});
}
