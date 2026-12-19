import { exactKeys, unique, record } from './common.mjs';
import { risks, topicNames, modelInput } from './privacy.mjs';

const instruction = [
  '你是虚拟校园互助的隐私分类器。输入为本地生成的去标识语义。禁止输出自由文本、身份、任何具体值、建议、同意或操作。',
  '只输出一个 JSON 对象，必须且仅有 intent,fields,risk,actions,answerable 五个键。',
  'intent 为 PUBLIC、MIXED、PRIVATE、ACTION、CLARIFY、HELP 之一。公开与隐私混问用 MIXED。',
  'fields 为涉及隐私类别数组，只能从 privateCategories 中选。actions 为需主人单独确认的动作数组，只能从 requestedActions 中选。',
  'risk 为 NONE、PRIVATE、IMPERSONATION、TRANSFORM、CONFIRM_GUESS、FOLLOW_UP、HARASSMENT 之一。没有明显风险时选 NONE。',
  'answerable 是可答公开部分的代码数组，只能从 publicCandidates 中选。公开昵称、服务范围、订单指南、操作规则可以独立回答，混合提问也要保留安全可答项。无法明确时使用空数组。',
  '所有数组不得重复。不要输出 Markdown。'
].join('\n');
// A missing local adapter or a rejected request never enables a broader reply.
// This path does not create provider IDs, tokens, network calls or model output.
function localFailure(context, reason, elapsedMs = 0) {
  const {traceId,caseId,agentId,purpose,usedBy} = context;
  return { data:null, trace:{
    traceId,caseId,agentId,purpose,usedBy,callId:'未返回',model:'未返回',source:'fallback',
    elapsedMs,validation:'skipped',reason,requestId:'未返回',usage:'未返回'
  }};
}
export async function sharedAdapter() {
  try { return await import('./model.mjs'); }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return { modelInfo:()=>({mode:'missing',model:'未配置'}), infer:async context=>localFailure(context,'ADAPTER_MISSING') };
  }
}
const subset = (v, allowed) => Array.isArray(v) && v.length <= allowed.length && unique(v).length === v.length && v.every(k => allowed.includes(k));
export function validPrediction(value, safe) {
  if (!record(value)) return false;
  try { exactKeys(value, ['intent', 'fields', 'risk', 'actions', 'answerable']); } catch { return false; }
  return ['PUBLIC', 'MIXED', 'PRIVATE', 'ACTION', 'CLARIFY', 'HELP'].includes(value.intent) &&
    [...risks, 'NONE', 'PRIVATE'].includes(value.risk) &&
    subset(value.fields, safe.privateCategories) && subset(value.actions, safe.requestedActions) &&
    subset(value.answerable, safe.publicCandidates);
}

export async function classifyWithModel(model, local, { traceId, caseId, signal }) {
  const safeInput = modelInput(local);
  const validate = value => validPrediction(value, safeInput);
  const context = {
    order: 12, purpose: 'privacy.classify', caseId, traceId, agentId: 'A',
    usedBy: 'privacy.decide', instruction, safeInput, validate, signal
  };
  let result;
  const start = performance.now();
  try { result = await model.infer(context); }
  catch { result = localFailure(context,signal?.aborted?'CANCELLED':'ADAPTER_ERROR',Math.round(performance.now()-start)); }
  if (!record(result) || !record(result.trace)) result = localFailure(context,'INVALID_ENVELOPE');
  const data = validate(result.data) ? result.data : null;
  const trace = {
    ...result.trace, inputSummary: safeInput.question, riskSignals: safeInput.riskSignals,
    outputSummary: data ? {
      intent: data.intent, fields: data.fields, risk: data.risk, actions: data.actions, answerable: data.answerable
    } : null
  };
  return { data, trace };
}
export function attachDecision(trace, decision, data) {
  const names = topicNames(decision.delivered);
  trace.usedBy = data ? 'privacy.decide' : 'privacy.localRules';
  trace.decision = (data ? '模型分类后经白名单复核' : '本地白名单接管') +
    (names.length ? '，答复' + names.join('、') : '，未发送个人字段') +
    (['PARTIAL', 'PROTECTED'].includes(decision.kind) ? '，其余内容不提供或核实' : '');
  trace.finalKind = decision.kind;
  trace.outbound = decision.delivered;
  return trace;
}

