'use client';

import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  RESULT_STORAGE_KEY,
  parseResultData,
  getResultStatus,
  type ResultPageInput,
} from '../result/result-data';
import {
  CONFIRM_INPUT_STORAGE_KEY,
  updateDishInList,
  withDishLabel,
  withIngredientName,
  withIngredientWeight,
  withMethodDisplayName,
  withOilMax,
  withOilMin,
  type ConfirmPageInput,
  type ConfirmationDish,
  type ConfirmationIngredient,
  type Workflow2Response,
  type Workflow2RouteError,
  isWorkflow2RouteError,
} from './confirm-data';
import { appendCozeRun } from '@/lib/coze-runs';

interface ConfirmPageProps {
  /** 工作流 1 结束节点输出字段 meal_image */
  mealImage: string;
  /** 工作流 1 结束节点输出字段 confirmation_dishes */
  initialConfirmationDishes: ConfirmationDish[];
  /** 上传页用户输入的目标热量（来自 sessionStorage，非工作流 1 字段） */
  initialDailyTargetKcal: number;
}

function methodKey(dishId: string): string {
  return `${dishId}::method`;
}

function oilKey(dishId: string): string {
  return `${dishId}::oil`;
}

function nameKey(dishId: string, index: number): string {
  return `${dishId}::ing::${index}::name`;
}

function weightKey(dishId: string, index: number): string {
  return `${dishId}::ing::${index}::weight`;
}

/**
 * 字段确认状态（三态）。单一值即可表达全部语义，避免两个布尔出现
 * needsConfirm=false + pending=true 这种不可能的组合。
 * - not_required: WF1 的 xx_needs_confirm=false，右侧不显示标注、不高亮
 * - pending: 需要确认但尚未确认，显示「✓确认」按钮、输入框高亮
 * - confirmed: 需要确认且已确认，显示「✓已确认」、输入框不高亮
 */
type ConfirmStatus = 'not_required' | 'pending' | 'confirmed';

/**
 * 由 WF1 的 needs_confirm 字段 + 用户点击记录推导三态。
 * 油量为 UI 侧强制待确认（WF1 无对应字段），调用时 needsConfirm 传 true。
 */
function getConfirmStatus(
  needsConfirm: boolean,
  key: string,
  confirmedKeys: ReadonlySet<string>
): ConfirmStatus {
  if (!needsConfirm) return 'not_required';
  return confirmedKeys.has(key) ? 'confirmed' : 'pending';
}

function parseNumberInput(raw: string): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function isOilMissingValue(value: number): boolean {
  return !Number.isFinite(value) || value < 0;
}

function isOilMissingDish(dish: ConfirmationDish): boolean {
  // 0–0 g 表示确实无油（如水煮、生食），属于合理值，不视为「未匹配到油量规则」
  if (
    dish.oil_min_g_per_100g === 0 &&
    dish.oil_max_g_per_100g === 0
  ) {
    return false;
  }
  return (
    !dish.oil_rule_found ||
    isOilMissingValue(dish.oil_min_g_per_100g) ||
    isOilMissingValue(dish.oil_max_g_per_100g)
  );
}

function getPendingCount(
  dish: ConfirmationDish,
  confirmedKeys: ReadonlySet<string>
): number {
  let count = 0;
  if (
    getConfirmStatus(
      dish.method_needs_confirm,
      methodKey(dish.dish_id),
      confirmedKeys
    ) === 'pending'
  ) {
    count++;
  }
  // 每道菜的预估油量默认待确认，需人工点「确认」后才计入已核对
  if (
    getConfirmStatus(true, oilKey(dish.dish_id), confirmedKeys) === 'pending'
  ) {
    count++;
  }
  dish.ingredients.forEach((ingredient, index) => {
    const namePending =
      getConfirmStatus(
        ingredient.name_needs_confirm,
        nameKey(dish.dish_id, index),
        confirmedKeys
      ) === 'pending';
    const weightPending =
      getConfirmStatus(
        ingredient.weight_needs_confirm,
        weightKey(dish.dish_id, index),
        confirmedKeys
      ) === 'pending';
    if (namePending || weightPending) count++;
  });
  return count;
}

export default function ConfirmPage({
  mealImage,
  initialConfirmationDishes,
  initialDailyTargetKcal,
}: ConfirmPageProps) {
  const router = useRouter();
  const [currentMealImage, setCurrentMealImage] = useState<string>(mealImage);
  const [currentDailyTargetKcal, setCurrentDailyTargetKcal] =
    useState<number>(initialDailyTargetKcal);
  const [dishes, setDishes] = useState<ConfirmationDish[]>(
    initialConfirmationDishes
  );

  useEffect(() => {
    const urlTarget = new URLSearchParams(window.location.search).get(
      'daily_target_kcal'
    );
    try {
      if (urlTarget !== null) {
        const parsed = Number(urlTarget);
        if (Number.isFinite(parsed) && parsed > 0) {
          setCurrentDailyTargetKcal(Math.round(parsed));
        }
      }
    } catch {
      // ignore
    }

    try {
      const raw = sessionStorage.getItem(CONFIRM_INPUT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ConfirmPageInput;
      if (typeof parsed.meal_image === 'string' && parsed.meal_image) {
        setCurrentMealImage(parsed.meal_image);
      }
      if (
        urlTarget === null &&
        typeof parsed.daily_target_kcal === 'number' &&
        Number.isFinite(parsed.daily_target_kcal) &&
        parsed.daily_target_kcal > 0
      ) {
        setCurrentDailyTargetKcal(parsed.daily_target_kcal);
      }
      if (
        Array.isArray(parsed.confirmation_dishes) &&
        parsed.confirmation_dishes.length > 0 &&
        parsed.confirmation_dishes.every(
          (d) => typeof d === 'object' && d !== null
        )
      ) {
        setDishes(parsed.confirmation_dishes);
      }
    } catch {
      // ignore
    }
  }, []);

  const [confirmedKeys, setConfirmedKeys] = useState<Set<string>>(
    () => new Set<string>()
  );
  const [showReidentifyDialog, setShowReidentifyDialog] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [showDataPreview, setShowDataPreview] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [workflow2Result, setWorkflow2Result] =
    useState<Workflow2Response | null>(null);
  const [workflow2Error, setWorkflow2Error] = useState('');
  const [allFailedReasons, setAllFailedReasons] = useState<string[]>([]);
  const resultCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!lightboxOpen && !showReidentifyDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxOpen) setLightboxOpen(false);
        if (showReidentifyDialog) setShowReidentifyDialog(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, showReidentifyDialog]);

  const revealResult = useCallback(() => {
    setShowDataPreview(true);
    setTimeout(() => {
      resultCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 80);
  }, []);

  const updateDish = useCallback(
    (dishId: string, updater: (dish: ConfirmationDish) => ConfirmationDish) => {
      setDishes((prev) => updateDishInList(prev, dishId, updater));
    },
    []
  );

  const handleDishLabelChange = useCallback(
    (dishId: string, value: string) => {
      updateDish(dishId, (dish) => withDishLabel(dish, value));
    },
    [updateDish]
  );

  const handleCookingMethodChange = useCallback(
    (dishId: string, displayName: string) => {
      updateDish(dishId, (dish) =>
        withMethodDisplayName(dish, displayName)
      );
    },
    [updateDish]
  );

  const handleOilMinChange = useCallback(
    (dishId: string, value: number | null) => {
      if (value === null) return;
      updateDish(dishId, (dish) => withOilMin(dish, value));
    },
    [updateDish]
  );

  const handleOilMaxChange = useCallback(
    (dishId: string, value: number | null) => {
      if (value === null) return;
      updateDish(dishId, (dish) => withOilMax(dish, value));
    },
    [updateDish]
  );

  const handleIngredientNameChange = useCallback(
    (dishId: string, index: number, value: string) => {
      updateDish(dishId, (dish) =>
        withIngredientName(dish, index, value)
      );
    },
    [updateDish]
  );

  const handleIngredientWeightChange = useCallback(
    (dishId: string, index: number, value: number | null) => {
      if (value === null) return;
      updateDish(dishId, (dish) =>
        withIngredientWeight(dish, index, value)
      );
    },
    [updateDish]
  );

  const markConfirmed = useCallback((keys: string[]) => {
    setConfirmedKeys((prev) => {
      const next = new Set(prev);
      keys.forEach((key) => next.add(key));
      return next;
    });
  }, []);

  const handleReidentify = useCallback(() => {
    setShowReidentifyDialog(false);
    setToastMessage('重新识别功能即将上线，敬请期待');
    setShowToast(true);
    setTimeout(() => setShowToast(false), 3000);
  }, []);

  const handleConfirmAndCalculate = useCallback(async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setWorkflow2Result(null);
    setWorkflow2Error('');
    setAllFailedReasons([]);
    setShowDataPreview(false);
    const runStartedAt = Date.now();

    try {
      const response = await fetch('/api/coze/workflow2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          daily_target_kcal: currentDailyTargetKcal,
          confirmation_dishes: dishes,
        }),
      });

      const payload = (await response.json()) as
        | Workflow2Response
        | Workflow2RouteError;

      if (!response.ok || isWorkflow2RouteError(payload)) {
        const err = payload as Workflow2RouteError;
        const message = err.error || `请求失败（HTTP ${response.status}）`;
        appendCozeRun(2, {
          time: new Date().toISOString(),
          stage: 'error',
          error: message,
          elapsed_ms: Date.now() - runStartedAt,
        });
        setWorkflow2Error(message);
        setToastMessage(message);
        setShowToast(true);
        revealResult();
        setTimeout(() => setShowToast(false), 5000);
        return;
      }

      const result = payload as Workflow2Response;
      setWorkflow2Result(result);

      if (result.code === 0) {
        const resultData = parseResultData(result.data);
        if (resultData && getResultStatus(resultData) === 'all_failed') {
          const reasons: string[] = [];
          (resultData.failed_dishes ?? []).forEach((d) => {
            if (d.dish_failure_reason) {
              reasons.push(`${d.dish_label}：${d.dish_failure_reason}`);
            }
          });
          resultData.result_dishes.forEach((dish) =>
            dish.ingredients.forEach((ing) => {
              if (ing.failure_reason && ing.failure_reason.trim()) {
                reasons.push(
                  `${dish.dish_label} · ${ing.ingredient_name}：${ing.failure_reason}`
                );
              }
            })
          );
          setAllFailedReasons(reasons);
          setToastMessage('本餐计算未完成，请检查信息后重试');
          setShowToast(true);
          revealResult();
          setTimeout(() => setShowToast(false), 5000);
          return;
        }

        if (!resultData) {
          setWorkflow2Error('计算结果格式异常，请稍后重试');
          setToastMessage('计算结果格式异常，请稍后重试');
          setShowToast(true);
          revealResult();
          setTimeout(() => setShowToast(false), 5000);
          return;
        }

        const resultPayload: ResultPageInput = {
          raw: {
            code: result.code,
            ...(result.msg ? { msg: result.msg } : {}),
            ...(result.data ? { data: result.data } : {}),
            ...(result.debug_url ? { debug_url: result.debug_url } : {}),
            ...(result.execute_id ? { execute_id: result.execute_id } : {}),
          },
          meal_image: currentMealImage,
        };
        appendCozeRun(2, {
          time: new Date().toISOString(),
          stage: 'success',
          code: result.code,
          ...(result.msg ? { msg: result.msg } : {}),
          elapsed_ms: Date.now() - runStartedAt,
          ...(result.execute_id ? { execute_id: result.execute_id } : {}),
          ...(result.debug_url ? { debug_url: result.debug_url } : {}),
        });
        try {
          sessionStorage.setItem(
            RESULT_STORAGE_KEY,
            JSON.stringify(resultPayload)
          );
          router.push('/result');
          return;
        } catch {
          setWorkflow2Error('结果传递失败，请重试');
          setToastMessage('结果传递失败，请重试');
          setShowToast(true);
          revealResult();
          setTimeout(() => setShowToast(false), 5000);
          return;
        }
      }

      const message = result.msg
        ? `计算未成功：code=${result.code} · ${result.msg}`
        : `计算未成功：code=${result.code}`;
      appendCozeRun(2, {
        time: new Date().toISOString(),
        stage: 'error',
        code: result.code,
        ...(result.msg ? { msg: result.msg } : {}),
        elapsed_ms: Date.now() - runStartedAt,
        ...(result.execute_id ? { execute_id: result.execute_id } : {}),
        ...(result.debug_url ? { debug_url: result.debug_url } : {}),
      });
      setWorkflow2Error(message);
      setToastMessage(message);
      setShowToast(true);
      revealResult();
      setTimeout(() => setShowToast(false), 5000);
    } catch (err) {
      const message =
        err instanceof Error ? `提交失败：${err.message}` : '提交失败：未知错误';
      appendCozeRun(2, {
        time: new Date().toISOString(),
        stage: 'error',
        error: message,
        elapsed_ms: Date.now() - runStartedAt,
      });
      setWorkflow2Error(message);
      setToastMessage(message);
      setShowToast(true);
      revealResult();
      setTimeout(() => setShowToast(false), 5000);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    dishes,
    currentDailyTargetKcal,
    currentMealImage,
    isSubmitting,
    revealResult,
    router,
  ]);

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
          <StepProgressBar />

          {/* 餐盘总览磨砂卡（融合餐图圆盘缩略图 + 全局待确认状态 + 每日目标热量） */}
          <MealOverviewCard
            mealImage={currentMealImage}
            dailyTargetKcal={currentDailyTargetKcal}
            onImageClick={() => setLightboxOpen(true)}
          />

          {/* Dish Cards */}
          <div className="flex flex-col gap-3 mt-3">
            {dishes.map((dish) => (
              <DishCard
                key={dish.dish_id}
                dish={dish}
                confirmedKeys={confirmedKeys}
                onDishLabelChange={handleDishLabelChange}
                onCookingMethodChange={handleCookingMethodChange}
                onOilMinChange={handleOilMinChange}
                onOilMaxChange={handleOilMaxChange}
                onIngredientNameChange={handleIngredientNameChange}
                onIngredientWeightChange={handleIngredientWeightChange}
                onConfirm={markConfirmed}
              />
            ))}
          </div>

          {/* 全部失败提示 */}
          {allFailedReasons.length > 0 && (
            <div
              className="frosted-card rounded-[22px] p-4 mt-4 mb-4"
              style={{ borderColor: 'var(--danger-border)' }}
            >
              <p
                className="text-sm font-semibold mb-2"
                style={{ color: 'var(--danger-text)' }}
              >
                本餐计算未完成
              </p>
              <p
                className="text-xs mb-2.5 leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                请核对信息后重试；如信息无误，可通过反馈入口提交问题。
              </p>
              <div className="flex flex-col gap-2">
                {allFailedReasons.map((reason, i) => (
                  <p
                    key={i}
                    className="text-xs rounded-xl p-2.5 leading-relaxed"
                    style={{
                      backgroundColor: 'var(--danger-bg)',
                      color: 'var(--danger-text)',
                      border: '1px solid var(--danger-border)',
                    }}
                  >
                    {reason}
                  </p>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setToastMessage('反馈入口即将上线');
                  setShowToast(true);
                  setTimeout(() => setShowToast(false), 3000);
                }}
                className="text-xs mt-3 underline underline-offset-4 cursor-pointer"
                style={{ color: 'var(--brand-green)' }}
              >
                问题反馈
              </button>
            </div>
          )}

          {showDataPreview && (
            <div ref={resultCardRef}>
              <DataPreviewCard
                dailyTargetKcal={currentDailyTargetKcal}
                dishes={dishes}
                workflow2Result={workflow2Result}
                workflow2Error={workflow2Error}
                onClose={() => setShowDataPreview(false)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Fixed Bottom Bar */}
      <BottomBar
        onReidentify={() => setShowReidentifyDialog(true)}
        onConfirm={handleConfirmAndCalculate}
        isSubmitting={isSubmitting}
      />

      {showReidentifyDialog && (
        <ConfirmDialog
          title="重新识别"
          message="重新识别可能覆盖当前修改，确定继续吗？"
          onCancel={() => setShowReidentifyDialog(false)}
          onConfirm={handleReidentify}
        />
      )}

      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="查看餐食原图"
          className="absolute inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: 'rgba(37, 36, 28, 0.72)' }}
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-w-md w-full aspect-square rounded-3xl overflow-hidden"
            style={{
              backgroundColor: 'var(--card-bg)',
              border: '2px solid var(--card-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {currentMealImage ? (
              <img
                src={currentMealImage}
                alt="用户上传的餐食图片"
                className="w-full h-full object-contain"
              />
            ) : (
              <div
                className="w-full h-full flex items-center justify-center text-sm"
                style={{ color: 'var(--text-secondary)' }}
              >
                暂无餐食图片
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭大图"
            className="absolute top-4 right-4 w-10 h-10 rounded-full flex items-center justify-center bg-white/20 hover:bg-white/30 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            onClick={() => setLightboxOpen(false)}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="white"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {showToast && (
        <div
          className="absolute bottom-20 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full text-[13px] font-medium shadow-lg animate-fade-in-up z-50 max-w-[92%] text-center"
          style={{
            backgroundColor: 'var(--brand-green)',
            color: '#FAF7EE',
          }}
        >
          {toastMessage}
        </div>
      )}
    </main>
    </div>
  );
}

/* ================================================================== */
/*  Sub-Components                                                     */
/* ================================================================== */

function StepProgressBar() {
  // 排布：1 上传 —— 2 确认 —— 3 结果（文字在序号右侧，序号圆点视觉不变）
  const steps = [
    { label: '上传', done: true, active: false },
    { label: '确认', done: false, active: true },
    { label: '结果', done: false, active: false },
  ];

  return (
    <div className="flex items-center justify-center gap-2 mb-4">
      {steps.map((step, i) => (
        <div key={step.label} className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <div
              className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold transition-all"
              style={{
                backgroundColor: step.active
                  ? 'var(--brand-green)'
                  : step.done
                    ? 'var(--primary-green)'
                    : 'rgba(250, 247, 238, 0.72)',
                color: step.done || step.active ? '#FAF7EE' : 'var(--text-secondary)',
                border:
                  !step.done && !step.active
                    ? '1px solid rgba(255, 255, 255, 0.7)'
                    : 'none',
                boxShadow: step.active
                  ? '0 0 0 4px rgba(79, 90, 59, 0.2)'
                  : 'none',
              }}
            >
              {step.done ? (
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
                color: step.active
                  ? 'var(--text-primary)'
                  : 'var(--text-secondary)',
                fontWeight: step.active ? 600 : 500,
              }}
            >
              {step.label}
            </span>
          </div>

          {i < steps.length - 1 && (
            <div
              className="w-8 h-[2px] rounded-full"
              style={{
                backgroundColor: step.done
                  ? 'var(--primary-green)'
                  : 'rgba(250, 247, 238, 0.65)',
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/** 支持自由退格清空与小数输入的数值草稿输入框，失焦自动规范回有效值 */
function NumericDraftInput({
  value,
  onCommit,
  ariaLabel,
  className,
  style,
}: {
  value: number;
  onCommit: (next: number | null) => void;
  ariaLabel: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);
  const displayValue = focused ? draft : String(value);

  return (
    <input
      type="text"
      inputMode="decimal"
      value={displayValue}
      onFocus={() => {
        setDraft(String(value));
        setFocused(true);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        // 允许空串、可选负号（兼容 -1 哨兵）及小数点过渡态
        if (raw !== '' && !/^-?\d*\.?\d*$/.test(raw)) return;
        setDraft(raw);
        const parsed = parseNumberInput(raw);
        if (parsed !== null) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = parseNumberInput(draft);
        if (parsed !== null) {
          onCommit(parsed);
          setDraft(String(parsed));
        } else {
          setDraft(String(value));
        }
      }}
      aria-label={ariaLabel}
      className={className}
      style={style}
    />
  );
}

/** 餐盘总览磨砂卡：把餐图缩略图（圆盘描边）、全局待确认状态与每日目标热量收进一张卡片 */
function MealOverviewCard({
  mealImage,
  dailyTargetKcal,
  onImageClick,
}: {
  mealImage: string;
  dailyTargetKcal: number;
  onImageClick: () => void;
}) {
  const hasImage = mealImage.trim().length > 0;

  return (
    <div className="frosted-card rounded-[20px] p-3.5 mb-3 flex items-center gap-3">
      {/* 圆形陶土盘沿缩略图 */}
      <button
        type="button"
        onClick={onImageClick}
        className="flex-shrink-0 w-14 h-14 rounded-full p-[3px] cursor-pointer hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
        style={{
          backgroundColor: 'rgba(250, 247, 238, 0.92)',
          border: '2px solid rgba(194, 106, 75, 0.55)',
          boxShadow: '0 4px 12px rgba(58, 54, 40, 0.1)',
        }}
        title="点击查看餐食大图"
        aria-label="点击放大查看餐食原图"
      >
        <div
          className="w-full h-full rounded-full overflow-hidden flex items-center justify-center"
          style={{ backgroundColor: 'var(--warm-accent)' }}
        >
          {hasImage ? (
            <img
              src={mealImage}
              alt="用户上传的餐食图片"
              className="w-full h-full object-cover"
            />
          ) : (
            <span
              className="text-[10px] leading-tight text-center"
              style={{ color: 'var(--text-secondary)' }}
            >
              暂无图
            </span>
          )}
        </div>
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex items-center mb-1">
          <span
            className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full tabular-nums"
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.72)',
              color: 'var(--brand-green)',
              border: '1px solid var(--hairline)',
            }}
          >
            目标 {dailyTargetKcal} kcal
          </span>
        </div>
        <p
          className="text-[11px] leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          请重点核对黄色标记项；点击圆盘可放大看原图。
        </p>
      </div>
    </div>
  );
}

interface DishCardProps {
  dish: ConfirmationDish;
  confirmedKeys: ReadonlySet<string>;
  onDishLabelChange: (dishId: string, value: string) => void;
  onCookingMethodChange: (dishId: string, code: string) => void;
  onOilMinChange: (dishId: string, value: number | null) => void;
  onOilMaxChange: (dishId: string, value: number | null) => void;
  onIngredientNameChange: (
    dishId: string,
    index: number,
    value: string
  ) => void;
  onIngredientWeightChange: (
    dishId: string,
    index: number,
    value: number | null
  ) => void;
  onConfirm: (keys: string[]) => void;
}

function DishCard({
  dish,
  confirmedKeys,
  onDishLabelChange,
  onCookingMethodChange,
  onOilMinChange,
  onOilMaxChange,
  onIngredientNameChange,
  onIngredientWeightChange,
  onConfirm,
}: DishCardProps) {
  const methodStatus = getConfirmStatus(
    dish.method_needs_confirm,
    methodKey(dish.dish_id),
    confirmedKeys
  );
  // 预估油量不依赖 oil_rule_found：每个菜默认待确认（WF1 无对应 needs_confirm 字段）
  const oilStatus = getConfirmStatus(
    true,
    oilKey(dish.dish_id),
    confirmedKeys
  );
  const pendingCount = getPendingCount(dish, confirmedKeys);

  return (
    <div className="frosted-card rounded-[20px] overflow-hidden">
      <div
        className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5 border-b"
        style={{ borderColor: 'var(--hairline)' }}
      >
        <input
          type="text"
          value={dish.dish_label}
          onChange={(e) => onDishLabelChange(dish.dish_id, e.target.value)}
          aria-label="菜品名称"
          className="font-editorial flex-1 min-w-0 text-[15px] font-bold bg-transparent outline-none py-0.5 rounded transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]/40"
          style={{ color: 'var(--text-primary)' }}
        />
        {pendingCount > 0 && (
          <span
            className="flex-shrink-0 text-[11px] pl-2 pr-[11px] py-0.5 rounded-full font-semibold tabular-nums"
            style={{
              backgroundColor: 'var(--pending-bg)',
              color: 'var(--pending-text)',
              border: '1px solid var(--pending-border)',
            }}
          >
            {pendingCount} 项待确认
          </span>
        )}
      </div>

      {/* 扁平化手账分区：去掉多余的三层白框，以细虚线自然分隔做法 / 预估油量 / 食材 */}
      <div className="px-4 py-1 flex flex-col">
        {/* 区块 1：做法 */}
        <div className="py-3">
          <FieldRow
            label="做法"
            accentColor="var(--brand-green)"
            status={methodStatus}
            onConfirm={() => onConfirm([methodKey(dish.dish_id)])}
          >
            <input
              type="text"
              value={dish.method_display_name}
              onChange={(e) =>
                onCookingMethodChange(dish.dish_id, e.target.value)
              }
              aria-label="做法"
              className="w-full text-[13px] py-2 px-3 rounded-xl border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]/40"
              style={{
                borderColor: methodStatus === 'pending'
                  ? 'var(--pending-border)'
                  : 'var(--hairline)',
                backgroundColor: methodStatus === 'pending'
                  ? 'var(--pending-bg)'
                  : 'rgba(255, 255, 255, 0.85)',
                color: 'var(--text-primary)',
              }}
            />
          </FieldRow>
        </div>

        {/* 区块 2：预估油量 */}
        <div
          className="py-3"
          style={{ borderTop: '1px dashed var(--hairline)' }}
        >
          <FieldRow
            label="预估油量"
            accentColor="var(--ochre)"
            status={oilStatus}
            onConfirm={() => onConfirm([oilKey(dish.dish_id)])}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <NumericDraftInput
                value={dish.oil_min_g_per_100g}
                onCommit={(next) => onOilMinChange(dish.dish_id, next)}
                ariaLabel="油量下限 g/100g"
                className="w-16 text-[13px] py-1.5 px-2.5 rounded-xl border outline-none text-right tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]/40"
                style={{
                  borderColor: oilStatus === 'pending'
                    ? 'var(--pending-border)'
                    : 'var(--hairline)',
                  backgroundColor: oilStatus === 'pending'
                    ? 'var(--pending-bg)'
                    : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                }}
              />
              <span
                className="text-sm"
                style={{ color: 'var(--text-secondary)' }}
              >
                –
              </span>
              <NumericDraftInput
                value={dish.oil_max_g_per_100g}
                onCommit={(next) => onOilMaxChange(dish.dish_id, next)}
                ariaLabel="油量上限 g/100g"
                className="w-16 text-[13px] py-1.5 px-2.5 rounded-xl border outline-none text-right tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]/40"
                style={{
                  borderColor: oilStatus === 'pending'
                    ? 'var(--pending-border)'
                    : 'var(--hairline)',
                  backgroundColor: oilStatus === 'pending'
                    ? 'var(--pending-bg)'
                    : 'rgba(255, 255, 255, 0.9)',
                  color: 'var(--text-primary)',
                }}
              />
              <span
                className="text-xs flex-shrink-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                g
              </span>
            </div>
            <p
              className="text-[11px] mt-1.5"
              style={{ color: 'var(--text-secondary)' }}
            >
              {isOilMissingDish(dish)
                ? '未匹配到油量规则，请人工填写参考范围'
                : 'AI 根据烹饪方式估算的参考范围，可修改'}
            </p>
          </FieldRow>
        </div>

        {/* 区块 3：食材 */}
        <div
          className="py-3 flex flex-col gap-2"
          style={{ borderTop: '1px dashed var(--hairline)' }}
        >
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide"
              style={{ color: 'var(--text-primary)' }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: 'var(--terracotta)' }}
                aria-hidden="true"
              />
              食材
            </span>
            <span
              className="text-[11px] tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              共 {dish.ingredients.length} 项
            </span>
          </div>
          {dish.ingredients.map((ingredient, index) => {
            const nameStatus = getConfirmStatus(
              ingredient.name_needs_confirm,
              nameKey(dish.dish_id, index),
              confirmedKeys
            );
            const weightStatus = getConfirmStatus(
              ingredient.weight_needs_confirm,
              weightKey(dish.dish_id, index),
              confirmedKeys
            );
            return (
              <IngredientRow
                key={`${dish.dish_id}-ing-${index}`}
                ingredient={ingredient}
                dishId={dish.dish_id}
                index={index}
                nameStatus={nameStatus}
                weightStatus={weightStatus}
                onNameChange={onIngredientNameChange}
                onWeightChange={onIngredientWeightChange}
                onConfirm={onConfirm}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface FieldRowProps {
  label: string;
  accentColor?: string;
  /** 由 getConfirmStatus 推导：not_required 无标注，pending 绿色胶囊按钮，confirmed 纯文字 */
  status: ConfirmStatus;
  onConfirm?: () => void;
  children: ReactNode;
}

function FieldRow({
  label,
  accentColor,
  status,
  onConfirm,
  children,
}: FieldRowProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide"
          style={{
            color: status === 'pending'
              ? 'var(--pending-text)'
              : 'var(--text-primary)',
          }}
        >
          {accentColor && (
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
          )}
          {label}
        </span>
        {/* not_required 不显示任何状态标注；pending 为绿色「确认」胶囊按钮；
            confirmed 去掉胶囊只留绿色文字「✓ 已确认」，pr-3 使其文字右缘与
            胶囊内「确认」文字右缘对齐（胶囊有 12px 右内边距） */}
        {status === 'pending' && (
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[30px] text-[11px] font-medium px-3 py-1 rounded-full flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
            style={{
              backgroundColor: 'var(--brand-green)',
              color: '#FAF7EE',
              cursor: 'pointer',
            }}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            确认
          </button>
        )}
        {status === 'confirmed' && (
          <span
            className="text-xs flex items-center gap-1 font-medium pr-3"
            style={{ color: 'var(--brand-green)' }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            已确认
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

interface IngredientRowProps {
  ingredient: ConfirmationIngredient;
  dishId: string;
  index: number;
  /** 食材名称的三态（对应 name_needs_confirm） */
  nameStatus: ConfirmStatus;
  /** 熟制重量的三态（对应 weight_needs_confirm） */
  weightStatus: ConfirmStatus;
  onNameChange: (
    dishId: string,
    index: number,
    value: string
  ) => void;
  onWeightChange: (
    dishId: string,
    index: number,
    value: number | null
  ) => void;
  onConfirm: (keys: string[]) => void;
}

function IngredientRow({
  ingredient,
  dishId,
  index,
  nameStatus,
  weightStatus,
  onNameChange,
  onWeightChange,
  onConfirm,
}: IngredientRowProps) {
  const namePending = nameStatus === 'pending';
  const weightPending = weightStatus === 'pending';
  const anyPending = namePending || weightPending;
  // 两个字段都不需要确认时，整行不显示任何状态标注
  const anyRequired =
    nameStatus !== 'not_required' || weightStatus !== 'not_required';

  return (
    <div
      className="flex items-center gap-2 rounded-xl p-1.5 transition-colors"
      style={{
        backgroundColor: anyPending
          ? 'var(--pending-bg)'
          : 'rgba(255, 255, 255, 0.5)',
        border: anyPending
          ? '1px solid var(--pending-border)'
          : '1px solid var(--hairline)',
      }}
    >
      <input
        type="text"
        value={ingredient.ingredient_name}
        onChange={(e) => onNameChange(dishId, index, e.target.value)}
        aria-label="食材名称"
        className="flex-1 min-w-0 text-[13px] py-1 px-2 rounded-lg border outline-none transition-colors focus:ring-2 focus:ring-[var(--primary-green)]/25"
        style={{
          borderColor: namePending
            ? 'var(--pending-border)'
            : 'var(--hairline)',
          backgroundColor: 'rgba(255, 255, 255, 0.88)',
          color: 'var(--text-primary)',
        }}
      />

      <div className="flex items-center gap-1 flex-shrink-0">
        <NumericDraftInput
          value={ingredient.estimated_weight_g}
          onCommit={(next) => onWeightChange(dishId, index, next)}
          ariaLabel="食材熟制重量 g"
          className="w-15 text-[13px] py-1.5 px-2 rounded-lg border outline-none text-right tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]/40"
          style={{
            borderColor: weightPending
              ? 'var(--pending-border)'
              : 'var(--hairline)',
            backgroundColor: 'rgba(255, 255, 255, 0.88)',
            color: 'var(--text-primary)',
          }}
        />
        <span
          className="text-xs flex-shrink-0"
          style={{ color: 'var(--text-secondary)' }}
        >
          g
        </span>
      </div>

      {!anyRequired ? null : anyPending ? (
        <button
          type="button"
          onClick={() =>
            onConfirm([
              ...(nameStatus !== 'not_required' ? [nameKey(dishId, index)] : []),
              ...(weightStatus !== 'not_required'
                ? [weightKey(dishId, index)]
                : []),
            ])
          }
          className="flex-shrink-0 w-10 h-10 -my-2 -mr-1.5 flex items-center justify-center rounded-full cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
          title="确认此项"
          aria-label={`确认食材 ${ingredient.ingredient_name}`}
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center transition-transform group-hover:scale-105 group-active:scale-95"
            style={{
              backgroundColor: 'var(--brand-green)',
              color: '#FAF7EE',
            }}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
        </button>
      ) : (
        <div
          className="flex-shrink-0 w-7 h-7 flex items-center justify-center"
          aria-label="已确认"
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center"
            style={{
              backgroundColor: 'rgba(107, 122, 79, 0.16)',
              color: 'var(--brand-green)',
            }}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
        </div>
      )}
    </div>
  );
}

interface DataPreviewCardProps {
  dailyTargetKcal: number;
  dishes: ConfirmationDish[];
  workflow2Result: Workflow2Response | null;
  workflow2Error: string;
  onClose: () => void;
}

function DataPreviewCard({
  dailyTargetKcal,
  dishes,
  workflow2Result,
  workflow2Error,
  onClose,
}: DataPreviewCardProps) {
  const submittedInput = {
    daily_target_kcal: dailyTargetKcal,
    confirmation_dishes: dishes,
  };

  return (
    <div className="frosted-card mt-4 rounded-[22px] p-4">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <p
          className="text-sm font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          工作流 2 提交结果
        </p>
        <button
          type="button"
          onClick={onClose}
          className="text-xs flex-shrink-0 transition-colors hover:underline cursor-pointer"
          style={{ color: 'var(--brand-green)' }}
        >
          关闭
        </button>
      </div>

      {workflow2Error && (
        <div
          className="text-xs mb-2 leading-relaxed rounded-xl p-3"
          style={{
            backgroundColor: 'var(--danger-bg)',
            color: 'var(--danger-text)',
            border: '1px solid var(--danger-border)',
          }}
        >
          {workflow2Error}
        </div>
      )}

      {workflow2Result && (
        <p
          className="text-xs mb-2 font-medium"
          style={{
            color:
              workflow2Result.code === 0
                ? 'var(--brand-green)'
                : 'var(--danger-text)',
          }}
        >
          {workflow2Result.code === 0
            ? '✓ Coze API 调用成功（code=0）'
            : `✕ 工作流返回错误码 code=${workflow2Result.code}`}
        </p>
      )}

      <p
        className="text-xs mb-1 font-medium"
        style={{ color: 'var(--text-secondary)' }}
      >
        提交入参（不含 meal_image）
      </p>
      <pre
        className="text-[11px] leading-relaxed overflow-auto max-h-48 rounded-xl p-3 mb-3"
        style={{
          backgroundColor: 'rgba(255, 255, 255, 0.65)',
          color: 'var(--text-primary)',
          border: '1px solid var(--hairline)',
        }}
      >
        {JSON.stringify(submittedInput, null, 2)}
      </pre>

      {workflow2Result && (
        <>
          <p
            className="text-xs mb-1 font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            工作流 2 原始返回
          </p>
          <pre
            className="text-[11px] leading-relaxed overflow-auto max-h-64 rounded-xl p-3"
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.65)',
              color: 'var(--text-primary)',
              border: '1px solid var(--hairline)',
            }}
          >
            {JSON.stringify(workflow2Result, null, 2)}
          </pre>
          {workflow2Result.debug_url && (
            <a
              href={workflow2Result.debug_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs mt-2 inline-block hover:underline"
              style={{ color: 'var(--brand-green)' }}
            >
              查看工作流调试详情 ↗
            </a>
          )}
        </>
      )}
    </div>
  );
}

interface BottomBarProps {
  onReidentify: () => void;
  onConfirm: () => void;
  isSubmitting: boolean;
}

function BottomBar({ onReidentify, onConfirm, isSubmitting }: BottomBarProps) {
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
          onClick={onReidentify}
          className="flex-1 py-2.5 rounded-full text-[13px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
          style={{
            borderColor: 'rgba(255, 255, 255, 0.72)',
            backgroundColor: 'rgba(250, 247, 238, 0.84)',
            color: 'var(--text-primary)',
          }}
        >
          重新识别
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isSubmitting}
          className="flex-1 py-2.5 rounded-full text-[13px] font-semibold transition-all duration-200 hover:opacity-92 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
          style={{
            backgroundColor: 'var(--brand-green)',
            color: '#FAF7EE',
            boxShadow: '0 6px 16px rgba(79, 90, 59, 0.28)',
          }}
        >
          {isSubmitting ? '计算中…' : '确认并计算'}
        </button>
      </div>
    </div>
  );
}

interface ConfirmDialogProps {
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmDialog({
  title,
  message,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: 'rgba(37, 36, 28, 0.44)' }}
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-3xl p-6"
        style={{
          backgroundColor: 'rgba(250, 247, 238, 0.96)',
          border: '1px solid var(--card-border)',
          boxShadow: '0 18px 48px rgba(52, 48, 35, 0.18)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3
          className="font-editorial text-base font-semibold mb-2"
          style={{ color: 'var(--text-primary)' }}
        >
          {title}
        </h3>
        <p
          className="text-sm mb-5 leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          {message}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-full text-sm font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
            style={{
              borderColor: 'var(--hairline)',
              backgroundColor: 'rgba(255, 255, 255, 0.72)',
              color: 'var(--text-primary)',
            }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-full text-sm font-semibold transition-opacity hover:opacity-90 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
            style={{
              backgroundColor: 'var(--brand-green)',
              color: '#FAF7EE',
            }}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}
