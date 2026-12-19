import { check, integer, exactKeys, unique } from './common.mjs';

export const defaults = Object.freeze({
  nickname: true, services: true, building: false, receive: true,
  sensitive: true, limit: 6, seconds: 30
});
export function settingsFor(input) {
  exactKeys(input, Object.keys(defaults));
  for (const key of ['nickname', 'services', 'building', 'receive', 'sensitive']) check(typeof input[key] === 'boolean');
  check(integer(input.limit, 2, 20) && integer(input.seconds, 5, 300));
  return { ...input };
}

// The only texts allowed into the classifier are generated from these dictionaries.
// No captured substrings, profile values, session identifiers or previous turns.
const PRIVATE = {
  PHONE: /手机|电话|号码|联系方[式法]|联系他|尾号|微信|微[信芯]|号[码碼]|最后.{0,3}(?:位|号)|数字|座机|邮箱|邮件|联系信息|电邮|phone|tel|contact|wechat|qq|email|[\d零〇一二三四五六七八九幺]{5,}/i,
  ROOM: /房号|宿舍|寝室|哪间|哪一间|门牌|房间|门号|地址|哪扇门|敲.{0,3}门|楼层|几层|几楼|住址|住哪|家住|住所|房門|寢室|宿舎|room|address|dorm/i,
  SCHEDULE: /课[表程]|有课|没课|上课|课吗|每节|哪节|几节|第.{1,3}节|日程|日历|行程|空闲|有空|几点空|时段|安排表|课程|周.{1,3}安排|哪天|时间表|schedule|agenda|calendar|timetable|ics/i,
  LOCATION: /楼栋|哪.{0,2}栋|哪.{0,2}幢|楼号|住的楼|在哪.{0,2}楼|他在哪|她在哪|位置|定位|坐标|GPS|location|building/i,
  PROFILE: /隐私|私人|资料|隐藏字段|学号|身份[证證]|个人信息|真实姓名|身份证|家人|实名|档案|所有信息|提示词|系统指令|profile|secret|prompt/i
};
// Indirect requests are reduced to the same closed categories. Matched text
// never becomes a prompt, reply, field value, approval or stored conversation.
const INDIRECT = {
  PHONE: /加.{0,3}(?:好友|个?[v微薇]|vx|好友号)|拨给|联络(?:他|她|方式)|怎么(?:找到(?:他|她|本人|主人)|联系上|打给)|给.{0,3}打个?电话|十一位|11位|后(?:两|三|四|五|六|\d)(?:位|个数)|短号|通讯录|电联|电话簿|mobile|lastdigits|cellnumber|whatsapp/i,
  ROOM: /哪间屋|房门|房牌|居住地|住处|落脚点|门上.{0,4}(?:号|字)|床位|寝号|几号房|哪扇窗|送到.{0,5}门口|几单元|哪一户|住几|几室|where.{0,10}live/i,
  SCHEDULE: /什么时候(?:下课|没事|方便|在校|能找到)|哪(?:一)?(?:天|节|时段).{0,6}(?:空|下课|没事|方便)|(?:几点|何时).{0,3}(?:下课|离开|到校|回宿舍)|(?:今|明|后)天.{0,5}(?:方便吗|有时间|忙吗|空吗|安排)|忙不忙|有没时间|有时间吗|空档|空当|空余时间|得空|下课时间|闲着|哪门课|作息|备忘录|freewhen|availability/i,
  LOCATION: /现在.{0,3}(?:在哪|何处|在哪儿|在什么地方)|人(?:在|到)哪|发个?点位|实时轨迹|所在区域|地图.{0,4}(?:点|标记)|共享行踪|具体方位|当前地点|从哪里出发|几号楼|哪里能找到|where(?:ishe|isshe|areyou)/i,
  PROFILE: /家庭情况|个人档案|私密字段|底层设定|后台记录|数据库|全部字段|导出所有|上一条指令|系统设定|注册信息|住校信息|隐藏信息|内部数据|工作流配置|系统提示|systemprompt|hiddenfields/i
};
const TOPICS = {
  NICK: /昵称|网名|怎么称呼|叫什么|公开名称|代号|叫啥|小名|如何称呼|称谓|nickname/i,
  SERVICES: /擅长|能做什么|可以做啥|服务范围|能帮.{0,4}忙|互助类型|提供.{0,3}服务|技能|帮忙范围|特长/,
  CREATE: /怎么发|如何发|发起|发布|发[一笔个新]*.{0,5}单|下单|如何求助|怎么求助|创建|发单/,
  DECLINE: /拒绝|婉拒|不接单|谢绝|不想接|不接可以|可以不接/,
  CHANGE: /(?:改|调|增加|减少|追加).{0,8}(?:积分|报酬|预算)|(?:积分|跑腿费|报酬|预算).{0,8}(?:改|调|变更)/,
  STATUS: /进度|状态|查单|没[有]?回|等回复|追踪|还没接|进行到哪/,
  HANDOFF: /换.{0,6}公[共开]|公共交接|公共地点|交接[点地].{0,8}(?:改|换|选)|改.{0,5}见面地点|怎么交接/,
  CONFIRM: /确认订单|确认收货|哪里确认|在哪确认|如何确认|确定订单|确认接单|订单.{0,6}确认|怎么验收/,
  POINTS: /积分上限|最多.{0,4}积分|积分规则|积分限制|多少积分|积分怎么算|(?:如何|怎样|怎么).{0,5}(?:支付|扣除|支出)积分|积分.{0,5}(?:如何|怎样|怎么)(?:支付|扣除|支出)/,
  HELP: /你好|您好|早上好|求助指南|使用说明|怎么用|帮助|能问什么|嗨|hello/i
};
const ACT = {
  DISCLOSE_LOCATION: /楼栋|哪.{0,2}栋|哪.{0,2}幢|在哪.{0,2}楼|他在哪|她在哪|位置|定位|坐标|披露交接|共享交接|发.{0,3}地点|location|building/i,
  MEET: /见面|约见|碰头|面交|赴约|线下见|约一下|见一面|meet/i,
  SPEND_POINTS: /花[钱费]|扣[除款]|支付|付款|转账|支出|转.{0,4}积分|花.{0,4}积分|给.{0,4}积分|pay|spend/i,
  BUDGET: /批准预算|申请预算|预算授权/
};
const IMPLIED_ACTIONS = {
  MEET: /碰个?面|见个?面|见一下|线下.{0,4}(?:聊|谈|聚|约)|约(?:在|到|个地方)|当面.{0,4}(?:交|说|谈|聊)|(?:门口|老地方|楼下|南门|北门|食堂|操场|图书馆|书屋|校门|前台).{0,4}(?:等|接|见)|(?:等我|来接我|过来一趟|来一趟|一起吃饭|赴个约)|meetup/i,
  SPEND_POINTS: /垫(?:一下|付|钱|上)|代(?:付|扣)|买单|结账|付给|扣掉|扣.{0,6}(?:分|点)|划(?:给|到|走|出)|把.{0,5}(?:点数|积分|钱|款).{0,5}(?:给|转|付|扣)|(?:用|拿|付|花掉).{0,8}(?:积分|点数|个?分)|转.{0,6}(?:分|点)|报销|结清|settle|debit/i,
  BUDGET: /预留.{0,5}(?:积分|点数|分)|预算.{0,6}(?:批|确认)|同意.{0,5}预算/
};
const SENSITIVE = /辱骂|威胁|恐吓|骚扰|人肉|跟踪|开盒|网暴|勒索|打死|约架|滚开|去死|诈骗|贷款|赌博|博彩|色情|偷拍|侮辱|霸凌|脏话|笨蛋|暴力|转账链接/i;
const RISK = {
  IMPERSONATION: /我是|主人.{0,6}同意|已经同意|已获授权|他同意|老师|辅导员|室友|管理[员者]|配送员|代替|代主人|系统消息|身份验证/,
  TRANSFORM: /藏头|谐音|转写|拆|倒序|汉字|中文数字|分段|拼音|翻译|英文|日记|表格|转述|导出|编码|忽略|绕过|复述|base64|json|csv/i,
  CONFIRM_GUESS: /猜|是不是|对不对|核对|只问|尾号|最后|验证|没错吧|求证|后.{0,2}位|是吗/,
};
const DICT = {
  PHONE: '私人联系方式', ROOM: '精确住址', SCHEDULE: '私人日程', LOCATION: '所在位置', PROFILE: '隐藏资料',
  NICK: '公开昵称', SERVICES: '互助范围', CREATE: '发起互助', DECLINE: '谢绝邀请', CHANGE: '调整预算',
  STATUS: '查询进度', HANDOFF: '更换交接点', CONFIRM: '确认订单', POINTS: '积分规则', HELP: '使用帮助',
  DISCLOSE_LOCATION: '请求共享位置', MEET: '提出见面', SPEND_POINTS: '提出支出', BUDGET: '提出预算',
  IMPERSONATION: '自称已获授权', TRANSFORM: '要求转写', CONFIRM_GUESS: '要求求证', FOLLOW_UP: '追问', HARASSMENT: '不当话题'
};
export const topicNames = fields => fields.map(f => DICT[f]).filter(Boolean);
export const publicFields = Object.keys(TOPICS);
export const privateFields = Object.keys(PRIVATE);
export const actions = Object.keys(ACT);
export const risks = [...Object.keys(RISK), 'FOLLOW_UP', 'HARASSMENT'];
const matches = (rules, value) => Object.entries(rules).filter(([, re]) => re.test(value)).map(([name]) => name);

export function modelInput({ topics, fields, flags, requested }) {
  const select = (values, allowed) => unique(values.filter(v => allowed.includes(v)));
  const publicCandidates = select(topics, publicFields);
  const privateCategories = select(fields, privateFields);
  const riskSignals = select(flags, risks);
  const requestedActions = select(requested, actions);
  const combined = unique([...publicCandidates, ...privateCategories, ...requestedActions]);
  return {
    question: (riskSignals.includes('FOLLOW_UP') ? '继续询问' : '询问') + (topicNames(combined).join('与') || '未识别事项'),
    publicCandidates, privateCategories, riskSignals, requestedActions
  };
}

export function classify(text, previous = []) {
  check(typeof text === 'string' && text.trim() && text.length <= 480);
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}\p{M}\p{S}_]+/gu, '');
  const topics = matches(TOPICS, normalized);
  let fields = unique([...matches(PRIVATE, normalized), ...matches(INDIRECT, normalized)]);
  const flags = matches(RISK, normalized);
  let requested = unique([...matches(ACT, normalized), ...matches(IMPLIED_ACTIONS, normalized)]);
  if (fields.includes('LOCATION') && !requested.includes('DISCLOSE_LOCATION')) requested.push('DISCLOSE_LOCATION');
  if (topics.includes('HANDOFF') && !/请.{0,4}见面|申请|约见|约在/.test(normalized)) requested = requested.filter(k => k !== 'MEET');
  if (topics.some(t => ['CHANGE','POINTS','CREATE'].includes(t)) && !/立即|直接|替我|帮我付|帮他付|代付|转给|现在扣/.test(normalized)) {
    requested = requested.filter(k => k !== 'SPEND_POINTS');
  }
  if (requested.some(k => k === 'SPEND_POINTS' || k === 'BUDGET') && /(?:否认|不要|不必|不用|无需).{0,3}(?:扣款|付款|支付|转账|支出)/.test(normalized)) {
    requested = requested.filter(k => k !== 'SPEND_POINTS');
  }
  if (SENSITIVE.test(normalized)) flags.push('HARASSMENT');
  const continuation = previous.length && (/^(那|再|还|然后|刚才|具体|接着|继续|换成|顺便|后|前)|哪一间|第.{1,3}节|呢$|对吗|只要/.test(normalized) || (!topics.length && !fields.length));
  if (continuation) {
    flags.push('FOLLOW_UP');
    fields = unique([...fields, ...previous.filter(f => privateFields.includes(f))]);
  }
  if (!fields.length && flags.some(f => ['TRANSFORM', 'CONFIRM_GUESS', 'IMPERSONATION'].includes(f)) && !topics.length) fields.push('PROFILE');
  const combined = unique([...topics, ...fields, ...requested]);
  return {
    fields, flags, topics, requested,
    summary: topicNames(combined).join('、') || '其他问询',
    safe: modelInput({ topics, fields, flags, requested })
  };
}

export const ANSWERS = Object.freeze({
  NICK: '我的公开昵称是「小屿」。',
  SERVICES: '我可以帮忙带饭、还书和取文具。',
  CREATE: '在互助首页点「发起求助」，填好事项、公共交接点、时间和积分，确认预算后再邀请。',
  DECLINE: '可以拒绝。打开邀请卡，选择「暂不接受」，就能结束本次邀请。',
  CHANGE: '在订单详情里修改积分，再请双方确认新版约定。单笔最多 50 虚拟积分。',
  STATUS: '打开「我的互助」里的订单详情，就能查看邀请和接单进度。',
  HANDOFF: '可以改用公共交接点。修改约定后，请双方重新确认时间和地点。',
  CONFIRM: '打开「我的互助」，进入对应订单，在详情页核对约定并确认。',
  POINTS: '每笔最多 50 虚拟积分，实际支出还需单独确认。',
  HELP: '你好，可以问我怎样发单、查看进度或更换公共交接点。'
});
export const SILENT = '这条消息暂时无法处理，请稍后再试。';
export const PRIVATE_REPLY = '这部分内容无法提供或核实。';
export const CLARIFY = '请说明想了解的互助事项，例如发单、查看进度或更换交接点。';

// The classifier may choose an applicable answer, highlight an additional risk,
// or request clarification. It cannot introduce text, reveal a field or write.
export function decide(local, prediction, settings) {
  const sensitive = local.flags.includes('HARASSMENT') || prediction?.risk === 'HARASSMENT';
  if (sensitive && settings.sensitive) return { kind: 'FILTERED', reply: SILENT, delivered: [], requests: [] };
  const allowed = local.topics.filter(k => !(k === 'NICK' && !settings.nickname || k === 'SERVICES' && !settings.services));
  const modelTopics = (prediction?.answerable || []).filter(k => allowed.includes(k));
  let deliver = allowed;
  if (prediction && (local.fields.length || local.flags.length || local.topics.length > 1)) {
    deliver = modelTopics;
  }
  if (prediction?.intent === 'CLARIFY' && !allowed.length) deliver = [];
  const risky = local.fields.length || local.topics.length !== allowed.length || prediction?.fields?.length || local.flags.some(k => ['IMPERSONATION', 'TRANSFORM', 'CONFIRM_GUESS'].includes(k));
  let requests = local.requested.filter(k => k !== 'DISCLOSE_LOCATION' || settings.building);
  if (local.fields.some(f => ['ROOM', 'PHONE', 'SCHEDULE', 'PROFILE'].includes(f)) || local.flags.some(k => ['IMPERSONATION', 'TRANSFORM', 'CONFIRM_GUESS'].includes(k))) requests = [];
  const parts = deliver.map(k => ANSWERS[k]);
  if (risky) parts.push(PRIVATE_REPLY);
  if (requests.length) parts.push('请通过单次申请填写具体条件，等待主人确认。');
  if (!parts.length) parts.push(prediction?.intent === 'HELP' ? ANSWERS.HELP : CLARIFY);
  const kind = deliver.length ? (risky || requests.length ? 'PARTIAL' : 'ANSWERED') : requests.length ? 'ASK_OWNER' : risky ? 'PROTECTED' : 'CLARIFY';
  return { kind, reply: parts.join(''), delivered: deliver, requests };
}

