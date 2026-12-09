/* ================================================================== */
/*  统计页数据层｜本地餐食历史                                         */
/*                                                                    */
/*  原则：只消费「工作流 2 真实返回」与「用户上传的真实图片」，           */
/*  不虚构任何餐食、热量或时间。历史记录仅存于本机 localStorage，        */
/*  不新增 API、不改工作流 2 Route、不改确认页数据契约。                 */
/* ================================================================== */

import {
  RESULT_STORAGE_KEY,
  parseResultData,
  getResultStatus,
  type ResultPageInput,
} from '../result/result-data';

/** 本机历史记录键（结果页写，统计页读） */
export const MEAL_HISTORY_KEY = 'calorie_meal_history_v1';

/**
 * 历史条数软上限：不再是业务上的「只看最近 60 餐」，
 * 而是一个防止 JSON.parse/渲染失控的安全阀。真正的天花板是浏览器配额，
 * 由 saveCurrentMeal 的写入兜底自动裁剪（优先丢旧图、再减条数）。
 */
export const MAX_HISTORY_RECORDS = 2000;

/* ------------------------------------------------------------------ */
/*  猫头贴纸：来自 public/cats/ 的真实猫照片，共 26 张                 */
/*  每新增一条餐食记录，随机换一只（且不与上一条重复）                 */
/* ------------------------------------------------------------------ */

export const CAT_COUNT = 26;

/** 猫图地址：id 为 1..CAT_COUNT，越界或缺失时回落到第一只 */
export function catSrc(id: number | null | undefined): string {
  const n = typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= CAT_COUNT
    ? id
    : 1;
  return `/cats/cat-${String(n).padStart(2, '0')}.png`;
}

/** 随机挑一只猫；CAT_COUNT > 1 时排除上一条用过的，保证「每加一餐必换」 */
export function pickCatId(previous?: number | null): number {
  if (typeof previous === 'number' && previous >= 1 && previous <= CAT_COUNT && CAT_COUNT > 1) {
    const offset = 1 + Math.floor(Math.random() * (CAT_COUNT - 1));
    return ((previous - 1 + offset) % CAT_COUNT) + 1;
  }
  return 1 + Math.floor(Math.random() * CAT_COUNT);
}

/** 无记录时的猫：按当天日期确定性选取，刷新不跳动 */
export function defaultCatId(now: Date): number {
  const seed = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  return (seed % CAT_COUNT) + 1;
}

/** 单条餐食记录：字段全部来自工作流 2 结果与用户上传图片 */
export interface MealRecord {
  /** 唯一 ID，用于去重与 React key */
  id: string;
  /** 记录生成时间（ISO），用于排序与时间线展示 */
  created_at: string;
  /** 本地日期 YYYY-MM-DD，用于「今天」判定与周历打点 */
  date: string;
  /** 本餐热量中位值，来自 meal_summary.meal_kcal_mid */
  kcal: number;
  /** 本餐热量区间，来自 meal_summary */
  kcal_min: number;
  kcal_max: number;
  /** 菜品名列表，用于时间线里的「食物名称」 */
  dish_labels: string[];
  /** 餐食图片缩略图（dataURL / URL），为空时统计页显示占位块 */
  image: string;
  /** 每日目标热量，来自 daily_summary.daily_target_kcal；无有效值则为 null */
  daily_target_kcal: number | null;
  /** 本餐对应的猫图编号（1..CAT_COUNT）；旧版本记录可能没有此字段 */
  cat_id?: number | null;
}

/* ------------------------------------------------------------------ */
/*  日期工具（全部基于浏览器本地时间）                                  */
/* ------------------------------------------------------------------ */

export function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const WEEK_CN = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export function formatDateLabel(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${WEEK_CN[d.getDay()]}`;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 本周一到周日（周一为首日），与参考图的周历一致 */
export function weekDays(now: Date): Date[] {
  const diff = (now.getDay() + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
  );
}

/** 是否同一天（按本地日期，忽略时分秒） */
export function isSameDay(a: Date, b: Date): boolean {
  return localDateKey(a) === localDateKey(b);
}

/** 按月偏移，返回该月 1 号（避免 1/31 + 1 月跳到 3 月的问题） */
export function addMonths(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + delta, 1);
}

export function monthLabel(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

/**
 * 月视图格子：返回 6 行 × 7 列 = 42 个位置（周一为首日）。
 * 属于当月的格子是 Date，前后补位为 null。
 */
export function monthGrid(d: Date): (Date | null)[] {
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(d.getFullYear(), d.getMonth(), day));
  }
  while (cells.length < 42) cells.push(null);
  return cells;
}

/** 指定日期的记录（按本地日期过滤，由近到远沿用 history 顺序） */
export function recordsOnDate(history: MealRecord[], date: Date): MealRecord[] {
  const key = localDateKey(date);
  return history.filter((r) => r.date === key);
}

/* ------------------------------------------------------------------ */
/*  读取历史                                                          */
/* ------------------------------------------------------------------ */

/** 读取并按时间由近到远排序；解析失败或数据损坏时安全降级为空数组 */
export function loadHistory(): MealRecord[] {
  try {
    const raw = localStorage.getItem(MEAL_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const records = parsed.filter(
      (item): item is MealRecord =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as MealRecord).id === 'string' &&
        typeof (item as MealRecord).created_at === 'string' &&
        typeof (item as MealRecord).kcal === 'number'
    );
    return records.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  } catch {
    return [];
  }
}

export function todayRecords(history: MealRecord[], now: Date): MealRecord[] {
  const key = localDateKey(now);
  return history.filter((r) => r.date === key);
}

/* ------------------------------------------------------------------ */
/*  写入：把「当前结果页载荷」落为一条历史记录                          */
/* ------------------------------------------------------------------ */

/**
 * 把大图压成小缩略图，避免本浏览器配额被图片撑爆。
 * 规格从 220px / JPEG 0.6 下调到 150px / JPEG 0.5：
 * 单张体积约减半，同样配额下可保存的历史条数翻倍。
 * 时间线里缩略图只以 48px 方框展示，150px 仍足够清晰。
 */
function makeThumbnail(dataUrl: string, maxEdge = 150): Promise<string> {
  if (!dataUrl || typeof window === 'undefined') return Promise.resolve('');
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.5));
      } catch {
        // 跨域图片无法读像素时，原样保留（只是不再缩小）
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

/**
 * 从结果页的 sessionStorage 载荷生成一条记录并写入 localStorage。
 * 返回 false 表示没有可用结果（例如全部计算失败）或存储不可用，
 * 此时调用方仍可正常跳转，只是不会新增历史记录。
 */
export async function saveCurrentMeal(now: Date = new Date()): Promise<boolean> {
  try {
    const rawStr = sessionStorage.getItem(RESULT_STORAGE_KEY);
    if (!rawStr) return false;
    const input = JSON.parse(rawStr) as ResultPageInput;
    const data = parseResultData(input?.raw?.data);
    if (!data) return false;
    // 全部失败不产生记录，避免统计页出现 0 kcal 的假餐食
    if (getResultStatus(data) === 'all_failed') return false;

    const meal = data.meal_summary;
    const mid =
      typeof meal?.meal_kcal_mid === 'number' && Number.isFinite(meal.meal_kcal_mid)
        ? meal.meal_kcal_mid
        : 0;
    // 中位值缺失时，用已成功计算的菜品热量之和（仍是真实字段，不臆造）
    const kcal =
      mid > 0
        ? mid
        : data.result_dishes.reduce(
            (sum, dish) =>
              sum +
              (typeof dish.kcal_mid === 'number' && Number.isFinite(dish.kcal_mid)
                ? dish.kcal_mid
                : 0),
            0
          );
    if (!(kcal > 0)) return false;

    const target = data.daily_summary?.daily_target_kcal;
    // 每新增一餐就从猫图合集里随机换一只，且不与上一餐重复
    const previousCatId = loadHistory()[0]?.cat_id ?? null;
    const record: MealRecord = {
      id: `${data.meal_id || 'meal'}_${now.getTime()}`,
      created_at: now.toISOString(),
      date: localDateKey(now),
      kcal,
      kcal_min:
        typeof meal?.meal_kcal_min === 'number' ? meal.meal_kcal_min : kcal,
      kcal_max:
        typeof meal?.meal_kcal_max === 'number' ? meal.meal_kcal_max : kcal,
      dish_labels: data.result_dishes
        .map((d) => d.dish_label)
        .filter((label): label is string => typeof label === 'string' && label.trim() !== ''),
      image: await makeThumbnail(input?.meal_image ?? ''),
      daily_target_kcal:
        typeof target === 'number' && Number.isFinite(target) && target > 0
          ? target
          : null,
      cat_id: pickCatId(previousCatId),
    };

    let history = loadHistory();
    if (history.some((r) => r.id === record.id)) return true;
    // 不再按 60 条硬截断；MAX_HISTORY_RECORDS 只是防失控的安全阀。
    history = [record, ...history].slice(0, MAX_HISTORY_RECORDS);

    /**
     * 配额兜底：写入失败（超出浏览器配额）时，优先保住「最新记录 + 全部数字字段」，
     * 按代价从低到高逐步降级：
     *   1) 批量清空较旧记录的图片（一次清一批，避免大数组下逐条重试几十次）
     *   2) 图片都清完仍不够，才按比例裁剪最旧的记录条数
     * 数据字段（热量、菜名、日期等）始终优先于图片保留。
     */
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        localStorage.setItem(MEAL_HISTORY_KEY, JSON.stringify(history));
        return true;
      } catch {
        // 从最旧（数组末尾，索引最大）往回找仍带图的记录，一次清掉约一半
        const imageIndexes: number[] = [];
        for (let i = history.length - 1; i >= 1; i -= 1) {
          if (history[i].image) imageIndexes.push(i);
        }
        if (imageIndexes.length > 0) {
          const dropCount = Math.max(1, Math.ceil(imageIndexes.length / 2));
          const drop = new Set(imageIndexes.slice(0, dropCount));
          history = history.map((r, i) => (drop.has(i) ? { ...r, image: '' } : r));
        } else if (history.length > 1) {
          // 已无图可丢：按比例裁掉尾部（最旧）记录，至少保留最新一餐
          history = history.slice(0, Math.max(1, Math.floor(history.length * 0.75)));
        } else {
          return false;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  猫头趣味文案池：按「所选日期已记录餐数」分档，每档 7-8 条          */
/*  渲染期用 catMessage（确定性兜底），客户端挂载后由 pickCatMessage     */
/*  随机抽一条写入 state，保证每次进入/切换日期都有新鲜感且不抖动。      */
/* ------------------------------------------------------------------ */

export const CAT_MESSAGE_POOLS: Readonly<Record<string, readonly string[]>> = {
  zero: [
    '今天还一口没记呢。本猫合理怀疑你在偷偷修炼辟谷大法，点右下角的加号，先去吃点什么吧。',
    '这一天空白得像本猫刚舔干净的碗。你是忘了记，还是真的打算靠光合作用活着？',
    '记录为空，本猫的尾巴都替你焦虑地卷起来了。哪怕一片面包也值得被记一笔。',
    '本猫蹲守了一整天，连一粒猫粮都没等到记录。点加号，我们去拍第一餐。',
    '这一天安静得可疑。本猫先不报警，但你最好赶紧吃点什么证明一下。',
    '没有任何进食记录。本猫合理推测你在忙，但也不排除你在偷偷减肥，快去吃饭。',
    '空空如也的一天。本猫已经把饭碗摆好了，剩下的交给你和右下角的加号。',
    '今天一片空白。本猫不发表评论，只是把爪子轻轻搭在了加号按钮上。',
  ],
  one: [
    '才一顿？本猫的饭碗都比你满。再吃点吧，别让胃空着加班。',
    '孤零零的一餐，本猫看着都觉得冷清。下一顿记得叫我，我负责在旁边盯着。',
    '一顿搞定，效率很高，但本猫怀疑你是把三餐合并成了一顿巨无霸。',
    '就这一顿啊？本猫一天还得吃两顿呢，你这样我很担心。',
    '记录只有一条，像本猫尾巴上孤零零的一撮毛。再添一顿才对称。',
    '一顿了，开局不错。本猫把位置挪到餐桌边，等你下一顿的情报。',
    '好歹记了一顿，本猫勉强收起担忧。但这一天还长着呢，别亏待自己。',
  ],
  two: [
    '两顿了，离三餐 KPI 就差一顿。本猫在旁边替你盯着，加油。',
    '两顿，节奏刚好。本猫预测今晚还有一场，赌一条小鱼干。',
    '第二顿打卡。本猫数得很清楚，还差一顿就能凑齐今日三餐成就。',
    '两顿下肚，本猫的尾巴愉快地晃了两下。继续保持，别在深夜破功。',
    '不错，两顿都有记录。本猫最欣赏这种「吃了就算数」的坦荡。',
    '两顿了，进度条走过一半多一点。本猫决定暂时不翻你的零食柜。',
    '第二顿签到完成。本猫把晚饭的座位给你留着了，别让我等太久。',
  ],
  three: [
    '刚好三餐，自律得让本猫有点感动。今天就不偷吃你的零食了。',
    '三餐齐整，像本猫每天固定巡逻的三个窗台。完美，收工。',
    '三顿，教科书级别的一天。本猫决定把今天的监督评语写成「优秀」。',
    '早中晚都到位了，本猫的爪印盖章认证：今日达标。',
    '三餐刚好，不多不少。本猫把冰箱门替你看住了，别再打开。',
    '第三顿收尾，节奏稳得让本猫想打个盹。今天就这样，很好。',
    '三餐达成，本猫宣布今日份的担心额度已用完，剩下的时间用来晒太阳。',
  ],
  four: [
    '第四顿了啊？本猫开始怀疑你是在替我试吃。要不，先把筷子放下？',
    '四顿。本猫数到第四下的时候，尾巴已经开始不安地拍地板了。',
    '加餐也算一顿，本猫记性很好。今晚还开不开冰箱，你自己心里有数。',
    '第四顿登场，本猫把「明天再减肥」这句话先替你存起来了。',
    '四顿了，本猫建议把零食柜的钥匙交上来代为保管，纯粹为你着想。',
    '这一顿是意外还是计划？本猫不评判，只是默默把记录又加了一行。',
    '四顿打卡。本猫开始认真考虑要不要在你和冰箱之间设一道岗。',
  ],
  many: [
    '已经数不过来了。本猫建议把冰箱门暂时焊上，我们一起冷静一下，少吃点。',
    '这一天的记录长得像本猫的尾巴，本猫决定不再逐条点评，只递上一杯水。',
    '餐数突破本猫的计数上限，爪子不够用了。明天见，今天先这样吧。',
    '本猫已经放弃统计，改用心疼。记得喝点水，别让胃连夜加班。',
    '这么多顿，本猫怀疑你是不是把每一次路过厨房都记了一笔。',
    '记录刷屏了。本猫把饭碗扣过来当「暂停」牌，剩下的明天再聊。',
    '今天的餐桌比本猫的日程还满。就此打住，我们明天重新做人。',
  ],
};

/** 档位 key：0 / 1 / 2 / 3 / 4 / 5+ */
function catPoolKey(count: number): string {
  if (count <= 0) return 'zero';
  if (count === 1) return 'one';
  if (count === 2) return 'two';
  if (count === 3) return 'three';
  if (count === 4) return 'four';
  return 'many';
}

/** 确定性兜底：SSR / 首屏渲染用，永远返回该档第一条 */
export function catMessage(count: number): string {
  const pool = CAT_MESSAGE_POOLS[catPoolKey(count)];
  return pool[0];
}

/** 客户端随机抽一条（请在 useEffect 内调用，不要在渲染期调用） */
export function pickCatMessage(count: number, rand: () => number = Math.random): string {
  const pool = CAT_MESSAGE_POOLS[catPoolKey(count)];
  const i = Math.min(pool.length - 1, Math.floor(rand() * pool.length));
  return pool[i];
}
