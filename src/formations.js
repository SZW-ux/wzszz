import { FIELD } from './world.js';

// 11 人制阵型库。
// d = 距离本方球门线的米数（0 在球门线，FIELD.halfLength 在中线），x = 横向位置。
// 输出时按球队换算成真实世界坐标：红队本方球门在 +z，蓝队本方球门在 -z。
// 这样 home 直接就是世界坐标，AI 和开球站位不用再做一次镜像，避免前后场颠倒。
//
// run = 这名球员无球时的跑位职责。站位决定「默认站在哪」，run 决定「球在脚下时往哪跑」：
// hold    留守阵型位，只做小范围找空档
// drop    回撤接应，往本方球门方向退，便于持球人短传
// wide    拉边拉开宽度，给中路让出通道
// overlap 边路套上，沿边线越过持球人
// late    后排插上，从中场冲到持球人身前
// thread  肋部空当，往防线之间的缝隙跑
// channel 斜插防线身后，反越位争抢纵深
// cut     边锋内切，从边路往中路斜跑

function defaultRun(role) {
  if (role === 'DF') return ['hold', 'overlap'];
  if (role === 'MF') return ['drop', 'late', 'wide'];
  if (role === 'ST') return ['channel', 'cut', 'drop'];
  return [];
}

function defaultPush(role) {
  if (role === 'DF') return 9;
  if (role === 'MF') return 13;
  if (role === 'ST') return 10;
  return 0;
}

function defaultSupport(role) {
  if (role === 'DF') return 2;
  if (role === 'MF') return 4;
  if (role === 'ST') return 6;
  return 0;
}

const GK = { x: 0, d: 1.2, role: 'GK', label: '门将', push: 0, support: 0, run: [] };
const RUN_CB = ['hold'];
const RUN_FULLBACK = ['hold', 'overlap'];
const RUN_WINGBACK = ['hold', 'overlap', 'late'];
const RUN_DM = ['drop', 'late'];
const RUN_MF = ['drop', 'late', 'wide'];
const RUN_AM = ['thread', 'late', 'wide'];
const RUN_WING = ['wide', 'cut', 'thread'];
const RUN_ST = ['channel', 'drop', 'thread'];

// 一条四后卫防线：中卫略靠后，边后卫稍前且拉开到边路
const BACK_FOUR = [
  { x: -20, d: 11.0, role: 'DF', label: '左后卫', push: 12, support: 3, run: RUN_FULLBACK },
  { x: -7, d: 10.0, role: 'DF', label: '左中卫', push: 7, support: 2, run: RUN_CB },
  { x: 7, d: 10.0, role: 'DF', label: '右中卫', push: 7, support: 2, run: RUN_CB },
  { x: 20, d: 11.0, role: 'DF', label: '右后卫', push: 12, support: 3, run: RUN_FULLBACK },
];

export const FORMATIONS = [
  {
    id: '442',
    short: '4-4-2',
    name: '4-4-2 平行站位',
    desc: '经典平行中场，两条边路拉开，双前锋一高一快，攻守最平衡。',
    slots: [
      GK,
      ...BACK_FOUR,
      { x: -20, d: 26.5, role: 'MF', label: '左前卫', push: 14, support: 4, run: RUN_WING },
      { x: -7, d: 28.0, role: 'MF', label: '左中场', push: 12, support: 4, run: RUN_MF },
      { x: 7, d: 28.0, role: 'MF', label: '右中场', push: 12, support: 4, run: RUN_MF },
      { x: 20, d: 26.5, role: 'MF', label: '右前卫', push: 14, support: 4, run: RUN_WING },
      { x: -7, d: 38.0, role: 'ST', label: '左前锋', push: 10, support: 6, run: RUN_ST },
      { x: 7, d: 38.0, role: 'ST', label: '右前锋', push: 10, support: 6, run: RUN_ST },
    ],
  },
  {
    id: '433',
    short: '4-3-3',
    name: '4-3-3 边路进攻',
    desc: '单中锋配两名边锋，三中场一后腰两组织，前场宽度最大。',
    slots: [
      GK,
      ...BACK_FOUR,
      { x: 0, d: 25.0, role: 'MF', label: '后腰', push: 8, support: 3, run: RUN_DM },
      { x: -7, d: 29.0, role: 'MF', label: '左中场', push: 14, support: 5, run: RUN_MF },
      { x: 7, d: 29.0, role: 'MF', label: '右中场', push: 14, support: 5, run: RUN_MF },
      { x: -19, d: 37.0, role: 'ST', label: '左边锋', push: 12, support: 6, run: RUN_WING },
      { x: 0, d: 39.0, role: 'ST', label: '中锋', push: 9, support: 6, run: RUN_ST },
      { x: 19, d: 37.0, role: 'ST', label: '右边锋', push: 12, support: 6, run: RUN_WING },
    ],
  },
  {
    id: '4231',
    short: '4-2-3-1',
    name: '4-2-3-1 双后腰',
    desc: '双后腰保护防线，三名前腰坐镇中路与两翼，单中锋突前。',
    slots: [
      GK,
      ...BACK_FOUR,
      { x: -7, d: 24.0, role: 'MF', label: '左后腰', push: 8, support: 3, run: RUN_DM },
      { x: 7, d: 24.0, role: 'MF', label: '右后腰', push: 8, support: 3, run: RUN_DM },
      { x: -18, d: 33.0, role: 'MF', label: '左前腰', push: 16, support: 5, run: RUN_AM },
      { x: 0, d: 33.0, role: 'MF', label: '前腰', push: 16, support: 5, run: RUN_AM },
      { x: 18, d: 33.0, role: 'MF', label: '右前腰', push: 16, support: 5, run: RUN_AM },
      { x: 0, d: 39.0, role: 'ST', label: '中锋', push: 9, support: 6, run: RUN_ST },
    ],
  },
  {
    id: '352',
    short: '3-5-2',
    name: '3-5-2 翼卫压上',
    desc: '三中卫身后留两人保护，两名翼卫上下往返，中场人数占优。',
    slots: [
      GK,
      { x: -9, d: 11.0, role: 'DF', label: '左中卫', push: 7, support: 2, run: RUN_CB },
      { x: 0, d: 10.0, role: 'DF', label: '中卫', push: 6, support: 2, run: RUN_CB },
      { x: 9, d: 11.0, role: 'DF', label: '右中卫', push: 7, support: 2, run: RUN_CB },
      { x: -23, d: 22.0, role: 'DF', label: '左翼卫', push: 16, support: 5, run: RUN_WINGBACK },
      { x: -8, d: 26.0, role: 'MF', label: '左中场', push: 13, support: 4, run: RUN_MF },
      { x: 0, d: 27.0, role: 'MF', label: '中场核心', push: 13, support: 4, run: RUN_MF },
      { x: 8, d: 26.0, role: 'MF', label: '右中场', push: 13, support: 4, run: RUN_MF },
      { x: 23, d: 22.0, role: 'DF', label: '右翼卫', push: 16, support: 5, run: RUN_WINGBACK },
      { x: -6, d: 38.0, role: 'ST', label: '左前锋', push: 10, support: 6, run: RUN_ST },
      { x: 6, d: 38.0, role: 'ST', label: '右前锋', push: 10, support: 6, run: RUN_ST },
    ],
  },
  {
    id: '532',
    short: '5-3-2',
    name: '5-3-2 防守反击',
    desc: '五后卫收紧禁区前沿，三中场保持紧凑，双前锋等待反击。',
    slots: [
      GK,
      { x: -23, d: 19.0, role: 'DF', label: '左翼卫', push: 13, support: 4, run: RUN_WINGBACK },
      { x: -9, d: 10.0, role: 'DF', label: '左中卫', push: 6, support: 2, run: RUN_CB },
      { x: 0, d: 9.5, role: 'DF', label: '中卫', push: 6, support: 2, run: RUN_CB },
      { x: 9, d: 10.0, role: 'DF', label: '右中卫', push: 6, support: 2, run: RUN_CB },
      { x: 23, d: 19.0, role: 'DF', label: '右翼卫', push: 13, support: 4, run: RUN_WINGBACK },
      { x: -8, d: 26.0, role: 'MF', label: '左中场', push: 11, support: 4, run: RUN_MF },
      { x: 0, d: 27.0, role: 'MF', label: '中场核心', push: 12, support: 4, run: RUN_MF },
      { x: 8, d: 26.0, role: 'MF', label: '右中场', push: 11, support: 4, run: RUN_MF },
      { x: -6, d: 38.0, role: 'ST', label: '左前锋', push: 9, support: 6, run: RUN_ST },
      { x: 6, d: 38.0, role: 'ST', label: '右前锋', push: 9, support: 6, run: RUN_ST },
    ],
  },
  {
    id: '4141',
    short: '4-1-4-1',
    name: '4-1-4-1 单后腰',
    desc: '一道后腰屏障前置，四名中场平行推进，单前锋回撤串联。',
    slots: [
      GK,
      ...BACK_FOUR,
      { x: 0, d: 23.0, role: 'MF', label: '后腰', push: 8, support: 3, run: RUN_DM },
      { x: -19, d: 30.0, role: 'MF', label: '左前卫', push: 14, support: 4, run: RUN_WING },
      { x: -7, d: 30.0, role: 'MF', label: '左中场', push: 13, support: 4, run: RUN_MF },
      { x: 7, d: 30.0, role: 'MF', label: '右中场', push: 13, support: 4, run: RUN_MF },
      { x: 19, d: 30.0, role: 'MF', label: '右前卫', push: 14, support: 4, run: RUN_WING },
      { x: 0, d: 39.0, role: 'ST', label: '中锋', push: 10, support: 6, run: RUN_ST },
    ],
  },
];

export function formationById(id) {
  return FORMATIONS.find((formation) => formation.id === id) || FORMATIONS[0];
}

export function randomFormationId() {
  return FORMATIONS[Math.floor(Math.random() * FORMATIONS.length)].id;
}

// 把一套阵型换算成某支球队的世界坐标槽位。
// 红队本方球门在 +z，蓝队本方球门在 -z；x 两侧保持一致，阵型本身左右对称。
// 阵型数据最初按 54×84 的缩放场地写成米数，这里按标准 105×68 场地等比换算，
// 保证宽度、纵深和前压幅度在真实场地上的相对关系不变。
const REF_HALF_WIDTH = 27;
const REF_HALF_LENGTH = 42;

export function buildFormation(team, id) {
  const formation = formationById(id);
  const sign = team === 'red' ? 1 : -1;
  const scaleX = FIELD.halfWidth / REF_HALF_WIDTH;
  const scaleD = FIELD.halfLength / REF_HALF_LENGTH;
  return formation.slots.map((slot) => ({
    x: slot.x * scaleX,
    z: sign * (FIELD.halfLength - slot.d * scaleD),
    role: slot.role,
    label: slot.label,
    push: (slot.push ?? defaultPush(slot.role)) * scaleD,
    support: (slot.support ?? defaultSupport(slot.role)) * scaleD,
    run: slot.run ?? defaultRun(slot.role),
  }));
}
