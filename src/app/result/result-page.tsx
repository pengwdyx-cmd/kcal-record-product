'use client';

import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CONFIRM_INPUT_STORAGE_KEY,
} from '../confirm/confirm-data';
import { saveCurrentMeal } from '../stats/history';
import {
  RESULT_STORAGE_KEY,
  parseResultData,
  getResultStatus,
  fmtKcal,
  type ResultPageInput,
  type Workflow2ResultData,
  type ResultDish,
  type ResultIngredient,
  type ResultStatus,
} from './result-data';

/* ================================================================== */
/*  Props：SSR 占位 + 客户端用 sessionStorage 覆盖（与确认页同一模式）    */
/* ================================================================== */

interface ResultPageProps {
  /** SSR 首屏占位；真实值由客户端挂载后从 sessionStorage 读取 */
  initialInput: ResultPageInput | null;
}

const RANGE_TIP =
  '这是根据当前已记录餐食的热量区间计算出的范围，中位值为区间的中间值。由于食材重量和烹饪油量存在估算范围，因此热量结果也会存在区间。';

/**
 * 按热量从高到低映射水粉阶梯色（绝不循环回陶土红，避免误判热量大户）：
 * - Top 1~5：5 个高辨识度水粉主题色
 * - Top 6：暖燕麦褐
 * - Top 7+：统一收口为低饱和浅灰卡其，视觉自动退后
 */
const DISH_RANK_COLORS = [
  '#C26A4B', // 第 1 高：陶土红（热量大户）
  '#DFB858', // 第 2 高：芥末黄
  '#6B7A4F', // 第 3 高：苔藓绿
  '#9E95B8', // 第 4 高：丁香灰紫
  '#6E958E', // 第 5 高：鼠尾草蓝绿
  '#B59E82', // 第 6 高：暖燕麦褐
] as const;
const DISH_TAIL_COLOR = '#BEB6A2'; // 第 7 高及以后：浅灰卡其

/** 与水粉阶梯色一一对应的深墨字色（在 #FAF7EE 纸面上全部 ≥ 5.99:1，满足 WCAG AA+） */
const DISH_RANK_TEXT_COLORS = [
  '#9B4427', // 第 1 高：深陶土（6.03:1）
  '#7D580E', // 第 2 高：深焦糖赭（5.99:1）
  '#485630', // 第 3 高：深苔藓（7.40:1）
  '#5A4E7A', // 第 4 高：深紫灰（6.99:1）
  '#325D56', // 第 5 高：深松石绿（6.91:1）
  '#6B573F', // 第 6 高：深胡桃褐（6.41:1）
] as const;
const DISH_TAIL_TEXT_COLOR = '#5D584B'; // 第 7 高及以后（6.62:1）

function getDishRankPalette(rankIndex: number): {
  color: string;
  textColor: string;
} {
  if (rankIndex < DISH_RANK_COLORS.length) {
    return {
      color: DISH_RANK_COLORS[rankIndex],
      textColor: DISH_RANK_TEXT_COLORS[rankIndex],
    };
  }
  return { color: DISH_TAIL_COLOR, textColor: DISH_TAIL_TEXT_COLOR };
}

/** 计算依据：由每个菜品 kcal 右上角的问号承载 */
const BASIS_CONTENT: ReactNode = (
  <span className="block">
    <span
      className="block text-xs font-semibold mb-1.5"
      style={{ color: 'var(--text-primary)' }}
    >
      计算依据
    </span>
    <span className="block">食材热量参考《中国食物成分表》。</span>
    <span className="block mt-1">
      油量根据菜品烹饪方式进行区间估算，并按照 9 kcal/g 计算油脂热量。
    </span>
    <span className="block mt-1">最终热量 = 食材基础热量 + 油脂热量。</span>
  </span>
);

export default function ResultPage({ initialInput }: ResultPageProps) {
  const router = useRouter();
  const [input, setInput] = useState<ResultPageInput | null>(initialInput);
  /** 菜品展开状态：dish_id -> 是否展开 */
  const [expandedDishes, setExpandedDishes] = useState<ReadonlySet<string>>(
    () => new Set<string>()
  );
  /** 问号说明互斥展开状态：同一时间仅展开 1 条，点击外部或 Esc 自动收起 */
  const [openInfoKey, setOpenInfoKey] = useState<string | null>(null);
  /** 反馈入口占位提示 */
  const [showToast, setShowToast] = useState(false);
  /** 防止「完成记录 / 新增餐食」重复点击写入两条历史，并提供按钮保存中态 */
  const savingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(RESULT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ResultPageInput;
      if (parsed && typeof parsed === 'object' && parsed.raw) {
        setInput(parsed);
      }
    } catch {
      // 无有效载荷时保留 SSR 占位
    }
  }, []);

  useEffect(() => {
    if (!openInfoKey) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-info-popover="true"]')) return;
      setOpenInfoKey(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenInfoKey(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openInfoKey]);

  const data = input ? parseResultData(input.raw?.data) : null;
  const status: ResultStatus | null = data ? getResultStatus(data) : null;

  const toggleDish = useCallback((dishId: string) => {
    setExpandedDishes((prev) => {
      const next = new Set(prev);
      if (next.has(dishId)) next.delete(dishId);
      else next.add(dishId);
      return next;
    });
  }, []);

  const toggleInfo = useCallback((key: string) => {
    setOpenInfoKey((prev) => (prev === key ? null : key));
  }, []);

  /** 全部失败：不留正常结果态，引导回确认页 */
  const handleBackToConfirm = useCallback(() => {
    router.replace('/confirm');
  }, [router]);

  /** 两个出口都先把本次餐食落进本机历史，统计页才有真实数据 */
  const persistThenGo = useCallback(
    async (target: '/' | '/stats') => {
      if (savingRef.current) return;
      savingRef.current = true;
      setIsSaving(true);
      try {
        await saveCurrentMeal();
      } catch {
        // 存储失败不阻塞跳转
      }
      try {
        sessionStorage.removeItem(RESULT_STORAGE_KEY);
        sessionStorage.removeItem(CONFIRM_INPUT_STORAGE_KEY);
      } catch {
        // 存储不可用时忽略，跳转不受影响
      }
      router.push(target);
    },
    [router]
  );

  /** 新增餐食：记录本次餐食后回到上传页 */
  const handleAddMeal = useCallback(() => {
    void persistThenGo('/');
  }, [persistThenGo]);

  /** 完成记录：记录本次餐食后跳转到统计页 */
  const handleFinish = useCallback(() => {
    void persistThenGo('/stats');
  }, [persistThenGo]);

  /** 仅 UI 展示：按菜品热量从高到低排序（不修改原始 data 结构） */
  const rankedDishes = data
    ? [...data.result_dishes].sort((a, b) => b.kcal_mid - a.kcal_mid)
    : [];
  const totalDishKcal = rankedDishes.reduce(
    (sum, d) => sum + Math.max(0, d.kcal_mid),
    0
  );
  const dishMetaMap = new Map<
    string,
    { color: string; textColor: string; pct: number }
  >();
  rankedDishes.forEach((dish, idx) => {
    const { color, textColor } = getDishRankPalette(idx);
    const pct =
      totalDishKcal > 0
        ? Math.round((Math.max(0, dish.kcal_mid) / totalDishKcal) * 100)
        : 0;
    dishMetaMap.set(dish.dish_id, { color, textColor, pct });
  });

  return (
    <div className="phone-canvas-outer">
    <main className="phone-canvas">
      <div className="phone-canvas-scroll pb-24">
        <div className="px-4 pt-4">
          {/* Brand Header：与图 1 一致的 Snapcal 磨砂胶囊顶栏 */}
          <header className="flex items-center justify-between mb-4">
            <Link
              href="/"
              className="frosted-pill flex items-center gap-1.5 pl-2.5 pr-3.5 py-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
            >
              <span
                className="w-[22px] h-[22px] rounded-full flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: 'var(--terracotta)' }}
                aria-hidden="true"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FAF7EE"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14.5 4h-5l-1.5 1.5h-3A1.5 1.5 0 0 0 2.5 7v10A1.5 1.5 0 0 0 4 18.5h16a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 20 5.5h-3L14.5 4z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </span>
              <span
                className="text-[13px] font-bold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Snapcal
              </span>
            </Link>
          </header>

          {/* Step Progress Bar */}
          <ResultStepBar />

          {!data || !status ? (
            <EmptyState onAddMeal={handleAddMeal} />
          ) : status === 'all_failed' ? (
            <AllFailedState data={data} onBack={handleBackToConfirm} />
          ) : (
            <>
              {/* 1. 本餐结果主卡（图 2 三段式结构 × 图 1 水粉配色，按热量从高到低拼接） */}
              <MealSummaryCard
                data={data}
                mealImage={input?.meal_image ?? ''}
                rankedDishes={rankedDishes}
                dishMetaMap={dishMetaMap}
                infoOpen={openInfoKey === 'meal'}
                onToggleInfo={() => toggleInfo('meal')}
              />

              {/* 2. 菜品列表（与上方拼接条同序、同色标联动，点击展开） */}
              <div className="flex flex-col gap-3 mt-3">
                {rankedDishes.map((dish) => {
                  const meta = dishMetaMap.get(dish.dish_id) ?? {
                    color: DISH_RANK_COLORS[0],
                    textColor: DISH_RANK_TEXT_COLORS[0],
                    pct: 0,
                  };
                  return (
                    <DishResultCard
                      key={dish.dish_id}
                      dish={dish}
                      accentColor={meta.color}
                      accentTextColor={meta.textColor}
                      sharePct={meta.pct}
                      expanded={expandedDishes.has(dish.dish_id)}
                      onToggle={() => toggleDish(dish.dish_id)}
                      rangeInfoOpen={openInfoKey === `dish-range-${dish.dish_id}`}
                      onToggleRangeInfo={() =>
                        toggleInfo(`dish-range-${dish.dish_id}`)
                      }
                      basisOpen={openInfoKey === `dish-basis-${dish.dish_id}`}
                      onToggleBasis={() =>
                        toggleInfo(`dish-basis-${dish.dish_id}`)
                      }
                    />
                  );
                })}
              </div>

              {/* 3. 失败菜品明细（存在 failed_dishes 时高亮，不隐藏原因） */}
              <FailedDishesSection data={data} />
            </>
          )}

          {/* 底部反馈 */}
          <div className="mt-7 mb-1 text-center">
            <button
              type="button"
              onClick={() => {
                setShowToast(true);
                setTimeout(() => setShowToast(false), 3000);
              }}
              className="text-xs underline underline-offset-4 transition-opacity hover:opacity-75 cursor-pointer px-2 py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              问题反馈
            </button>
          </div>
        </div>
      </div>

      {/* 底部磨砂操作栏 */}
      <ResultBottomBar
        onAddMeal={handleAddMeal}
        onFinish={handleFinish}
        isSaving={isSaving}
      />

      {showToast && (
        <div
          className="absolute bottom-20 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full text-[13px] font-medium shadow-lg animate-fade-in-up z-50 whitespace-nowrap"
          style={{ backgroundColor: 'var(--brand-green)', color: '#FAF7EE' }}
        >
          反馈入口即将上线
        </div>
      )}
    </main>
    </div>
  );
}

/* ================================================================== */
/*  Sub-components                                                     */
/* ================================================================== */

function ResultStepBar() {
  // 排布：1 上传 —— 2 确认 —— 3 结果（文字在序号右侧，序号圆点视觉不变）
  const steps = [
    { label: '上传', state: 'done' as const },
    { label: '确认', state: 'done' as const },
    { label: '结果', state: 'active' as const },
  ];
  return (
    <div className="flex items-center justify-center gap-2 mb-4">
      {steps.map((step, i) => (
        <div key={step.label} className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <div
              className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold transition-all"
              style={{
                backgroundColor:
                  step.state === 'active'
                    ? 'var(--brand-green)'
                    : 'var(--primary-green)',
                color: '#FAF7EE',
                boxShadow:
                  step.state === 'active'
                    ? '0 0 0 4px rgba(79, 90, 59, 0.2)'
                    : 'none',
              }}
            >
              {step.state === 'done' ? (
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                i + 1
              )}
            </div>
            <span
              className="text-xs whitespace-nowrap"
              style={{
                color:
                  step.state === 'active'
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
                fontWeight: step.state === 'active' ? 600 : 500,
              }}
            >
              {step.label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div
              className="w-8 h-[2px] rounded-full"
              style={{ backgroundColor: 'var(--primary-green)' }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/** 通用磨砂手账卡片 */
function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`frosted-card relative rounded-[20px] p-4 mb-3 overflow-visible ${className}`}
    >
      {children}
    </div>
  );
}

/** 问号：点击查看说明（互斥展开 + 放大隐形触控热区 + 点击外部/Esc自动关闭） */
function InfoDot({
  open,
  onToggle,
  tip = RANGE_TIP,
  align = 'center',
  label = '查看说明',
  className = '',
}: {
  open: boolean;
  onToggle: () => void;
  tip?: ReactNode;
  align?: 'center' | 'right';
  label?: string;
  className?: string;
}) {
  return (
    <span
      data-info-popover="true"
      className={`relative inline-flex items-center align-middle ml-0.5 ${className}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        aria-expanded={open}
        className="w-8 h-8 -m-2 inline-flex items-center justify-center rounded-full cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
      >
        <span
          className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-bold leading-none transition-transform group-hover:scale-105"
          style={{
            border: '1px solid rgba(104, 101, 87, 0.45)',
            color: open ? '#FAF7EE' : 'var(--text-secondary)',
            backgroundColor: open
              ? 'var(--brand-green)'
              : 'rgba(255, 255, 255, 0.72)',
          }}
        >
          ?
        </span>
      </button>
      {/* 提示气泡：显式恢复正常换行（外层 p 是 nowrap，不恢复会导致文字单行溢出卡片） */}
      {open && (
        <span
          role="tooltip"
          className={`absolute top-6 z-40 w-56 whitespace-normal text-left text-xs leading-relaxed rounded-2xl p-3 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'
          }`}
          style={{
            backgroundColor: 'rgba(250, 247, 238, 0.98)',
            color: 'var(--text-primary)',
            border: '1px solid var(--hairline)',
            boxShadow: '0 12px 30px rgba(58, 54, 40, 0.16)',
          }}
        >
          {tip}
        </span>
      )}
    </span>
  );
}

/** 1. 本餐结果主卡（图 2 三段式结构 × 图 1 水粉配色） */
function MealSummaryCard({
  data,
  mealImage,
  rankedDishes,
  dishMetaMap,
  infoOpen,
  onToggleInfo,
}: {
  data: Workflow2ResultData;
  mealImage: string;
  rankedDishes: ResultDish[];
  dishMetaMap: Map<string, { color: string; textColor: string; pct: number }>;
  infoOpen: boolean;
  onToggleInfo: () => void;
}) {
  const m = data.meal_summary;
  const hasImage = mealImage.trim().length > 0;
  const totalDishKcal = rankedDishes.reduce(
    (sum, d) => sum + Math.max(0, d.kcal_mid),
    0
  );

  return (
    <Card>
      {/* 上层：餐图缩略图 + 本餐估算中位值 */}
      <div className="flex items-center gap-3">
        <div
          className="w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 flex items-center justify-center"
          style={{
            backgroundColor: 'rgba(235, 229, 212, 0.85)',
            border: '1.5px solid rgba(194, 106, 75, 0.38)',
            boxShadow: 'inset 0 2px 6px rgba(58, 54, 40, 0.08)',
          }}
        >
          {hasImage ? (
            <img
              src={mealImage}
              alt="本餐照片"
              className="w-full h-full object-cover"
            />
          ) : (
            <svg
              width="34"
              height="34"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--terracotta)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="5" stroke="var(--brand-green)" />
            </svg>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className="text-xs font-medium tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
            本餐估算中位值
          </p>
          <p
            className="text-3xl font-bold mt-1 tabular-nums tracking-tight leading-none"
            style={{ color: 'var(--brand-green)' }}
          >
            {fmtKcal(m.meal_kcal_mid)}{' '}
            <span
              className="text-sm font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              kcal
            </span>
          </p>
        </div>
      </div>

      {/* 细分隔线 */}
        <div
          className="my-3 h-px w-full"
        style={{ backgroundColor: 'var(--hairline)' }}
      />

      {/* 中层：热量区间刻度条（左 min · 中位 mid + 问号 · 右 max） */}
      <div>
        <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
          <span style={{ color: 'var(--text-secondary)' }}>
            最低 {fmtKcal(m.meal_kcal_min)} kcal
          </span>
          <span
            className="font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            中位 {fmtKcal(m.meal_kcal_mid)} kcal
            <InfoDot open={infoOpen} onToggle={onToggleInfo} />
          </span>
          <span style={{ color: 'var(--text-secondary)' }}>
            最高 {fmtKcal(m.meal_kcal_max)} kcal
          </span>
        </div>

        <div
          className="relative mt-2.5 h-2 w-full rounded-full"
          style={{ backgroundColor: 'rgba(107, 122, 79, 0.14)' }}
        >
          {/* 区间高亮段 */}
          <div
            className="absolute top-0 bottom-0 left-[18%] right-[18%] rounded-full"
            style={{ backgroundColor: 'rgba(107, 122, 79, 0.36)' }}
          />
          {/* 中位陶土红圆点 */}
          <span
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full"
            style={{
              backgroundColor: 'var(--terracotta)',
              border: '2.5px solid #FAF7EE',
              boxShadow: '0 2px 6px rgba(194, 106, 75, 0.4)',
            }}
            aria-hidden="true"
          />
        </div>
      </div>

      {/* 下层：按热量从高到低排序的菜品占比拼接条 */}
      {rankedDishes.length > 0 && (
        <div className="mt-4">
          <div
            className="flex w-full h-2 gap-1 overflow-hidden"
            role="img"
            aria-label="各菜品热量占比条"
          >
            {rankedDishes.map((dish) => {
              const meta = dishMetaMap.get(dish.dish_id) ?? {
                color: DISH_RANK_COLORS[0],
                pct: 0,
              };
              const weight =
                totalDishKcal > 0
                  ? Math.max(4, (Math.max(0, dish.kcal_mid) / totalDishKcal) * 100)
                  : 100 / rankedDishes.length;
              return (
                <div
                  key={dish.dish_id}
                  style={{
                    flexGrow: weight,
                    flexBasis: 0,
                    backgroundColor: meta.color,
                  }}
                  className="h-full rounded-full transition-all"
                  title={`${dish.dish_label} ${meta.pct}% (${fmtKcal(dish.kcal_mid)} kcal)`}
                />
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between flex-wrap gap-x-3 gap-y-1.5">
            {rankedDishes.map((dish, idx) => {
              const meta = dishMetaMap.get(dish.dish_id) ?? {
                color: DISH_RANK_COLORS[0],
                textColor: DISH_RANK_TEXT_COLORS[0],
                pct: 0,
              };
              return (
                <div
                  key={dish.dish_id}
                  className="inline-flex items-center gap-1 text-[11px]"
                >
                  <span
                    className="w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: meta.color }}
                    aria-hidden="true"
                  />
                  <span
                    className={idx === 0 ? 'font-semibold' : 'font-normal'}
                    style={{
                      color:
                        idx === 0
                          ? 'var(--text-primary)'
                          : 'var(--text-secondary)',
                    }}
                  >
                    {dish.dish_label}
                  </span>
                  <span
                    className="tabular-nums font-semibold"
                    style={{ color: meta.textColor }}
                  >
                    {meta.pct}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

/** 2. 菜品卡：菜名前带与拼接条一一对应的色点，点击展开详情与食材 */
function DishResultCard({
  dish,
  accentColor,
  accentTextColor,
  sharePct,
  expanded,
  onToggle,
  rangeInfoOpen,
  onToggleRangeInfo,
  basisOpen,
  onToggleBasis,
}: {
  dish: ResultDish;
  accentColor: string;
  accentTextColor: string;
  sharePct: number;
  expanded: boolean;
  onToggle: () => void;
  rangeInfoOpen: boolean;
  onToggleRangeInfo: () => void;
  basisOpen: boolean;
  onToggleBasis: () => void;
}) {
  const hasFailedIngredient = dish.ingredients.some(
    (ing) => typeof ing.failure_reason === 'string' && ing.failure_reason.trim() !== ''
  );

  return (
    <div className="frosted-card rounded-[22px] transition-shadow duration-200">
      <div className="w-full flex items-start gap-2.5 px-3.5 py-3">
        <button
          type="button"
          onClick={onToggle}
          className="flex-1 min-w-0 text-left pt-0.5 rounded-lg transition-opacity hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
            <span
              className="font-editorial text-[14.5px] font-semibold leading-snug break-words"
              style={{ color: 'var(--text-primary)' }}
            >
              {dish.dish_label}
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap mt-1.5 pl-3.5">
            <span
              className="text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.8)',
                color: accentTextColor,
                border: '1px solid var(--hairline)',
              }}
            >
              占 {sharePct}%
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {dish.method_display_name} · {dish.ingredients.length} 种食材
            </span>
            {hasFailedIngredient && (
              <span
                className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                style={{
                  backgroundColor: 'var(--danger-bg)',
                  color: 'var(--danger-text)',
                  border: '1px solid var(--danger-border)',
                }}
              >
                部分食材异常
              </span>
            )}
          </div>
        </button>

        <div className="flex-shrink-0 text-right relative">
          <div className="flex items-start justify-end gap-0.5">
            <p
              className="text-base font-bold leading-none pt-0.5 tabular-nums"
              style={{ color: 'var(--brand-green)' }}
            >
              {fmtKcal(dish.kcal_mid)}{' '}
              <span className="text-[11px] font-normal" style={{ color: 'var(--text-secondary)' }}>
                kcal
              </span>
            </p>
            <InfoDot
              open={basisOpen}
              onToggle={onToggleBasis}
              tip={BASIS_CONTENT}
              align="right"
              label="查看计算依据"
              className="-mt-1"
            />
          </div>

          <p
            className="text-[11px] mt-1.5 whitespace-nowrap tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            区间 {fmtKcal(dish.kcal_min)}–{fmtKcal(dish.kcal_max)}
            <InfoDot
              open={rangeInfoOpen}
              onToggle={onToggleRangeInfo}
              align="right"
              label="查看热量区间说明"
            />
          </p>

          <button
            type="button"
            onClick={onToggle}
            className="text-[11px] mt-1.5 ml-auto flex items-center gap-1 transition-opacity hover:opacity-75 cursor-pointer font-medium rounded px-1 -mr-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
            style={{ color: 'var(--brand-green)' }}
          >
            {expanded ? '收起' : '查看详情'}
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="transition-transform"
              style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>

      {expanded && (
        <div
          className="px-3.5 pb-3 flex flex-col gap-3"
          style={{ borderTop: '1px dashed var(--hairline)' }}
        >
          <div className="pt-3 grid grid-cols-2 gap-2.5">
            <div className="col-span-2">
              <DetailCell label="做法" value={dish.method_display_name} />
            </div>
            <DetailCell
              label="油热量"
              value={`${fmtKcal(dish.oil_kcal_min)}–${fmtKcal(dish.oil_kcal_max)} kcal`}
            />
            <DetailCell
              label="油量"
              value={`${fmtKcal(dish.oil_min_g)}–${fmtKcal(dish.oil_max_g)} g`}
            />
          </div>

          <div className="h-px w-full" style={{ backgroundColor: 'var(--hairline)' }} />
          <p
            className="text-xs font-medium tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
            食材明细
          </p>
          <div className="flex flex-col gap-2">
            {dish.ingredients.map((ing, idx) => (
              <IngredientRow key={`${dish.dish_id}-ing-${idx}`} ingredient={ing} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DetailCell({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="rounded-xl px-3 py-2"
      style={{
        backgroundColor: 'rgba(255, 255, 255, 0.56)',
        border: '1px solid var(--hairline)',
      }}
    >
      <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </p>
      <p className="text-sm font-medium mt-0.5 tabular-nums" style={{ color: 'var(--text-primary)' }}>
        {value}
      </p>
    </div>
  );
}

function IngredientRow({ ingredient }: { ingredient: ResultIngredient }) {
  const failed =
    typeof ingredient.failure_reason === 'string' &&
    ingredient.failure_reason.trim() !== '';
  return (
    <div
      className="rounded-xl px-3 py-2.5 flex items-center gap-2 flex-wrap"
      style={{
        backgroundColor: failed ? 'var(--danger-bg)' : 'rgba(255, 255, 255, 0.56)',
        border: failed
          ? '1px solid var(--danger-border)'
          : '1px solid var(--hairline)',
      }}
    >
      <span
        className="text-sm flex-1 min-w-0 font-medium"
        style={{ color: failed ? 'var(--danger-text)' : 'var(--text-primary)' }}
      >
        {ingredient.ingredient_name}
        {failed && (
          <span
            className="ml-2 text-[11px] px-1.5 py-0.5 rounded-md font-normal"
            style={{ backgroundColor: 'var(--danger-border)', color: 'var(--danger-text)' }}
          >
            计算失败
          </span>
        )}
      </span>
      <span className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
        {fmtKcal(ingredient.estimated_weight_g)}g
      </span>
      <span
        className="text-sm font-semibold tabular-nums"
        style={{ color: failed ? 'var(--danger-text)' : 'var(--brand-green)' }}
      >
        {failed ? '—' : `${fmtKcal(ingredient.ingredient_kcal)} kcal`}
      </span>
      {failed && (
        <p className="w-full text-xs mt-1" style={{ color: 'var(--danger-text)' }}>
          失败原因：{ingredient.failure_reason}
        </p>
      )}
    </div>
  );
}

function FailedDishesSection({ data }: { data: Workflow2ResultData }) {
  const failed = data.failed_dishes ?? [];
  if (failed.length === 0) return null;
  return (
    <div className="mt-4">
      <Card>
        <p className="text-sm font-semibold mb-2.5" style={{ color: 'var(--danger-text)' }}>
          部分菜品计算未完成
        </p>
        <div className="flex flex-col gap-2">
          {failed.map((d) => (
            <div
              key={d.dish_id}
              className="rounded-xl p-3"
              style={{
                backgroundColor: 'var(--danger-bg)',
                border: '1px solid var(--danger-border)',
              }}
            >
              <p className="text-sm font-medium" style={{ color: 'var(--danger-text)' }}>
                {d.dish_label}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--danger-text)' }}>
                失败原因：{d.dish_failure_reason}
              </p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function AllFailedState({
  data,
  onBack,
}: {
  data: Workflow2ResultData;
  onBack: () => void;
}) {
  const reasons: string[] = [];
  (data.failed_dishes ?? []).forEach((d) => {
    if (d.dish_failure_reason) reasons.push(`${d.dish_label}：${d.dish_failure_reason}`);
  });
  data.result_dishes.forEach((dish) =>
    dish.ingredients.forEach((ing) => {
      if (ing.failure_reason && ing.failure_reason.trim()) {
        reasons.push(`${dish.dish_label} · ${ing.ingredient_name}：${ing.failure_reason}`);
      }
    })
  );

  return (
    <Card>
      <p className="text-base font-semibold mb-2" style={{ color: 'var(--danger-text)' }}>
        本餐计算未完成
      </p>
      <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        当前餐没有可用的热量结果，请返回确认页检查信息后重试。
      </p>
      {reasons.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {reasons.map((r, i) => (
            <p
              key={i}
              className="text-xs rounded-xl p-2.5"
              style={{
                backgroundColor: 'var(--danger-bg)',
                color: 'var(--danger-text)',
                border: '1px solid var(--danger-border)',
              }}
            >
              {r}
            </p>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onBack}
        className="mt-4 w-full py-3 rounded-full text-sm font-semibold transition-all duration-200 hover:opacity-90 cursor-pointer"
        style={{
          backgroundColor: 'var(--brand-green)',
          color: '#FAF7EE',
          boxShadow: '0 6px 16px rgba(79, 90, 59, 0.24)',
        }}
      >
        返回确认页
      </button>
    </Card>
  );
}

function EmptyState({ onAddMeal }: { onAddMeal: () => void }) {
  return (
    <Card>
      <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
        暂无计算结果。请先上传餐食照片并完成识别。
      </p>
      <button
        type="button"
        onClick={onAddMeal}
        className="mt-4 w-full py-3 rounded-full text-sm font-semibold cursor-pointer"
        style={{
          backgroundColor: 'var(--brand-green)',
          color: '#FAF7EE',
        }}
      >
        上传照片
      </button>
    </Card>
  );
}

function ResultBottomBar({
  onAddMeal,
  onFinish,
  isSaving,
}: {
  onAddMeal: () => void;
  onFinish: () => void;
  isSaving: boolean;
}) {
  return (
    <div
      className="absolute bottom-0 left-0 right-0 z-40 border-t backdrop-blur-md"
      style={{
        backgroundColor: 'rgba(229, 224, 206, 0.82)',
        borderColor: 'rgba(255, 255, 255, 0.6)',
        boxShadow: '0 -4px 18px rgba(58, 54, 40, 0.08)',
      }}
    >
      <div className="max-w-lg mx-auto px-4 py-2.5 flex gap-3">
        <button
          type="button"
          onClick={onAddMeal}
          disabled={isSaving}
          className="flex-1 py-2.5 rounded-full text-[13px] font-medium border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
          style={{
            borderColor: 'rgba(255, 255, 255, 0.72)',
            backgroundColor: 'rgba(250, 247, 238, 0.84)',
            color: 'var(--text-primary)',
          }}
        >
          {isSaving ? '保存中…' : '新增餐食'}
        </button>
        <button
          type="button"
          onClick={onFinish}
          disabled={isSaving}
          className="flex-1 py-2.5 rounded-full text-[13px] font-semibold transition-all duration-200 hover:opacity-92 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
          style={{
            backgroundColor: 'var(--brand-green)',
            color: '#FAF7EE',
            boxShadow: '0 6px 16px rgba(79, 90, 59, 0.28)',
          }}
        >
          {isSaving ? '保存中…' : '完成记录'}
        </button>
      </div>
    </div>
  );
}
