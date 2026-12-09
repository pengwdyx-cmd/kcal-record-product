'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  CONFIRM_INPUT_STORAGE_KEY,
  isWorkflow1Success,
  type ConfirmPageInput,
  type Workflow1RouteResponse,
} from './confirm/confirm-data';
import { appendCozeRun } from '@/lib/coze-runs';

/** 每日目标热量的默认值与输入边界（仅用于本页输入控件，不是确认页写死值） */
const DEFAULT_DAILY_TARGET_KCAL = 2000;
const MIN_DAILY_TARGET_KCAL = 1;
const MAX_DAILY_TARGET_KCAL = 10000;
/** 上传图片大小上限：5MB */
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
/** 图片压缩参数：控制 dataURL 体积，避免撑爆 sessionStorage 配额 */
const IMAGE_MAX_EDGE = 1200;
const IMAGE_JPEG_QUALITY = 0.72;
/** sessionStorage 单条载荷的安全上限（字符数），超出则只传目标热量 */
const MAX_PAYLOAD_CHARS = 4 * 1024 * 1024;
/** 次要文字：从品牌绿派生的深灰绿，在浅底上满足 4.5:1 对比度 */
const MUTED_TEXT = '#5B6B60';

export default function UploadPage() {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [dailyTargetKcal, setDailyTargetKcal] = useState<number>(
    DEFAULT_DAILY_TARGET_KCAL
  );
  const [isDragging, setIsDragging] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  /** 工作流 1 识别中，防止重复点击 */
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  /** 统一的错误提示：停留在上传页，不跳转 */
  const showError = useCallback((message: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    setShowToast(true);
    toastTimerRef.current = setTimeout(() => {
      setShowToast(false);
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  const handleFileSelect = useCallback(
    (file: File) => {
      const validTypes = ['image/jpeg', 'image/png', 'image/jpg'];
      if (!file.type.startsWith('image/') || !validTypes.includes(file.type)) {
        if (fileInputRef.current) fileInputRef.current.value = '';
        showError('仅支持 JPG、PNG 格式的照片，请重新选择');
        return;
      }
      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        if (fileInputRef.current) fileInputRef.current.value = '';
        showError('照片超过 5M，请上传 5M 以下的单人单盘餐食照片');
        return;
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const rawDataUrl = e.target?.result as string;
        // 压缩图片：原图 dataURL 可能数 MB，直接存 sessionStorage 会超配额。
        // 用 canvas 缩放到最长边 1200 并以 JPEG 0.72 重编码，通常降到 100-300KB。
        const img = new Image();
        img.onload = () => {
          try {
            let width = img.width;
            let height = img.height;
            const longest = Math.max(width, height);
            if (longest > IMAGE_MAX_EDGE) {
              const ratio = IMAGE_MAX_EDGE / longest;
              width = Math.round(width * ratio);
              height = Math.round(height * ratio);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              setSelectedImage(rawDataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            setSelectedImage(canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY));
          } catch {
            // 压缩失败时退回原图，保证上传交互不中断
            setSelectedImage(rawDataUrl);
          }
        };
        img.onerror = () => setSelectedImage(rawDataUrl);
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    },
    [showError]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFileSelect(file);
    },
    [handleFileSelect]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);

      const file = e.dataTransfer.files?.[0];
      if (file) handleFileSelect(file);
    },
    [handleFileSelect]
  );

  const handleRemoveImage = useCallback(() => {
    setSelectedImage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleReselect = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleTargetChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      if (raw.trim() === '') return;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return;
      const clamped = Math.min(
        MAX_DAILY_TARGET_KCAL,
        Math.max(MIN_DAILY_TARGET_KCAL, Math.round(parsed))
      );
      setDailyTargetKcal(clamped);
    },
    []
  );

  const handleUploadAreaKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInputRef.current?.click();
      }
    },
    []
  );

  /**
   * 点击「开始识别」：调用本地工作流 1 Route（服务端上传图片到 Coze 并执行识别）。
   * 只有「API 成功 + confirmation_dishes 校验通过 + 跨页载荷写入成功」才跳转确认页；
   * 任何失败都停留在上传页并给出提示。
   */
  const handleIdentify = useCallback(async () => {
    if (!selectedImage || isSubmitting) return;
    setIsSubmitting(true);
    const runStartedAt = Date.now();

    try {
      const response = await fetch('/api/coze/workflow1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meal_image: selectedImage,
          daily_target_kcal: dailyTargetKcal,
        }),
      });

      let result: Workflow1RouteResponse;
      try {
        result = (await response.json()) as Workflow1RouteResponse;
      } catch {
        appendCozeRun(1, {
          time: new Date().toISOString(),
          stage: 'error',
          error: '识别服务返回异常（响应不是合法 JSON）',
          workflow_ms: Date.now() - runStartedAt,
        });
        showError('识别服务返回异常，请稍后重试');
        return;
      }

      // 失败：不跳转，提示错误（优先用服务端给出的明确文案）
      if (!response.ok || !isWorkflow1Success(result)) {
        const message = !result.success && result.error
          ? result.error
          : '图片识别失败，请稍后重试';
        appendCozeRun(1, {
          time: new Date().toISOString(),
          stage: 'error',
          error: message,
          workflow_ms: Date.now() - runStartedAt,
        });
        showError(message);
        return;
      }

      // 成功：把图片、目标热量、真实识别结果、本次执行调试信息写入 sessionStorage
      const payload: ConfirmPageInput = {
        meal_image: selectedImage,
        daily_target_kcal: dailyTargetKcal,
        confirmation_dishes: result.confirmation_dishes,
        // 调试元信息为可选字段：仅用于确认页展示 Coze 试运行链接与耗时，
        // 不进入 confirmation_dishes，也不会传给工作流 2。
        ...(result.debug_url
          ? { workflow1_debug_url: result.debug_url }
          : {}),
        ...(result.execute_id
          ? { workflow1_execute_id: result.execute_id }
          : {}),
        ...(typeof result.upload_ms === 'number'
          ? { workflow1_upload_ms: result.upload_ms }
          : {}),
        ...(typeof result.workflow_ms === 'number'
          ? { workflow1_workflow_ms: result.workflow_ms }
          : {}),
      };
      const serialized = JSON.stringify(payload);
      if (serialized.length > MAX_PAYLOAD_CHARS) {
        showError('识别结果过大，未能传递，请换一张更小的图片');
        return;
      }
      try {
        sessionStorage.setItem(CONFIRM_INPUT_STORAGE_KEY, serialized);
      } catch {
        showError('浏览器存储不可用，无法传递到确认页');
        return;
      }

      // 目标热量同时放 URL query，作为 sessionStorage 之外的双保险
      appendCozeRun(1, {
        time: new Date().toISOString(),
        stage: 'success',
        upload_ms: result.upload_ms,
        workflow_ms: result.workflow_ms,
        ...(result.execute_id ? { execute_id: result.execute_id } : {}),
        ...(result.debug_url ? { debug_url: result.debug_url } : {}),
      });
      const query = `?daily_target_kcal=${encodeURIComponent(dailyTargetKcal)}`;
      router.push(`/confirm${query}`);
    } catch {
      appendCozeRun(1, {
        time: new Date().toISOString(),
        stage: 'error',
        error: '网络异常，图片识别失败',
        workflow_ms: Date.now() - runStartedAt,
      });
      showError('网络异常，图片识别失败，请稍后重试');
    } finally {
      setIsSubmitting(false);
    }
  }, [selectedImage, dailyTargetKcal, router, isSubmitting, showError]);

  return (
    <div
      className="min-h-screen flex flex-col items-center px-5 py-7 sm:py-10"
      style={{ backgroundColor: 'var(--page-bg)' }}
    >
      {/* 单列内容容器：左对齐，其余三页 header 与之保持一致 */}
      <div className="w-full max-w-md">
        {/* 1. 品牌标识：安静、收紧，不参与视觉竞争 */}
        <header className="flex items-center gap-2.5">
          <img
            src="/brand-logo.png"
            alt="拍案叫卡"
            className="h-7 w-auto object-contain"
          />
          <span
            className="text-[15px] font-semibold tracking-tight"
            style={{ color: 'var(--brand-green)' }}
          >
            拍案叫卡
          </span>
        </header>

        {/* 2. 主张：置于进度条上方；数据来源降级为小字说明 */}
        <div className="mt-8 sm:mt-9">
          <h1
            className="text-[26px] sm:text-[30px] font-bold leading-[1.3] tracking-[-0.02em]"
            style={{ color: 'var(--text-primary)' }}
          >
            免称重 一人食 轻控卡。
          </h1>
          <p
            className="mt-2 text-xs leading-relaxed"
            style={{ color: MUTED_TEXT }}
          >
            基于
            <span
              className="font-semibold"
              style={{ color: 'var(--brand-green)' }}
            >
              《中国食物成分表》
            </span>
            计算
          </p>
        </div>

        {/* 3. 步骤条：轻量流程指示，与确认页/结果页保持同一套语言 */}
        <UploadStepBar />

        {/* 4. 主表面：整页唯一有色区块，暖米底、无虚线框、无嵌套卡片 */}
        {!selectedImage ? (
          <div
            role="button"
            tabIndex={0}
            aria-label="上传食物照片"
            className={`relative rounded-2xl px-6 py-10 sm:py-12 flex flex-col items-center justify-center cursor-pointer transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-2 ${
              isDragging
                ? 'bg-[#F1E6CE]'
                : 'bg-[#F9F4E8] hover:bg-[#F4EBD8]'
            }`}
            style={{ border: '1px solid rgba(49, 92, 69, 0.12)' }}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={handleUploadAreaKeyDown}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <svg
              width="44"
              height="44"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--brand-green)"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14.5 4h-5l-1.5 1.5h-3A1.5 1.5 0 0 0 2.5 7v10A1.5 1.5 0 0 0 4 18.5h16a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 20 5.5h-3L14.5 4z" />
              <circle cx="12" cy="12" r="3.6" />
              <path d="M8 7.5h.01" />
            </svg>
            <p
              className="mt-4 text-[18px] font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              上传食物照片
            </p>
            <p
              className="mt-1.5 text-[13px]"
              style={{ color: MUTED_TEXT }}
            >
              点击选择，或将照片拖到这里
            </p>
            <p
              className="mt-4 text-[11px]"
              style={{ color: MUTED_TEXT }}
            >
              JPG、PNG 格式，5M 以内
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/jpg"
              className="hidden"
              onChange={handleInputChange}
            />
          </div>
        ) : (
          /* 图片预览 */
          <div className="flex flex-col items-center">
            <div className="relative w-full aspect-square max-w-[300px] rounded-2xl overflow-hidden">
              <img
                src={selectedImage}
                alt="已上传的食物照片"
                className="w-full h-full object-cover animate-fade-in-scale"
              />
              <button
                onClick={handleRemoveImage}
                className="absolute top-3 right-3 w-9 h-9 rounded-full flex items-center justify-center transition-opacity duration-200 hover:opacity-80"
                style={{
                  backgroundColor: 'rgba(37, 51, 43, 0.6)',
                  backdropFilter: 'blur(4px)',
                }}
                aria-label="删除图片"
              >
                <svg
                  width="16"
                  height="16"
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

            <button
              onClick={handleReselect}
              className="mt-3 text-[13px] font-medium transition-colors duration-200 hover:underline"
              style={{ color: 'var(--brand-green)' }}
            >
              重新选择
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/jpg"
              className="hidden"
              onChange={handleInputChange}
            />
          </div>
        )}

        {/* 5. 拍摄指引：次要说明，不用卡片、不用分割线 */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-start gap-2">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--primary-green)"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 flex-shrink-0"
              aria-hidden="true"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <p
              className="text-[11px] leading-relaxed"
              style={{ color: MUTED_TEXT }}
            >
              <span
                className="font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                可上传：
              </span>
              5M 以下单人单盘餐食，可包含多个菜品
            </p>
          </div>
          <div className="flex items-start gap-2">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--pending-text)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 flex-shrink-0"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            <p
              className="text-[11px] leading-relaxed"
              style={{ color: MUTED_TEXT }}
            >
              <span
                className="font-semibold"
                style={{ color: 'var(--pending-text)' }}
              >
                不支持：
              </span>
              多盘、带汤餐食、严重遮挡的照片
            </p>
          </div>
        </div>

        {/* 6. 每日目标热量：紧凑内联一行，弱化 */}
        <div className="mt-7 flex items-start justify-between gap-4">
          <div>
            <label
              htmlFor="daily-target-kcal"
              className="block text-[13px] font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              每日目标热量
            </label>
            <p
              className="mt-1 text-[11px] leading-relaxed"
              style={{ color: MUTED_TEXT }}
            >
              用于计算今日摄入占比，可随时修改
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0 pt-0.5">
            <input
              id="daily-target-kcal"
              type="number"
              inputMode="numeric"
              min={MIN_DAILY_TARGET_KCAL}
              max={MAX_DAILY_TARGET_KCAL}
              step={50}
              value={dailyTargetKcal}
              onChange={handleTargetChange}
              className="w-[88px] text-right text-[15px] font-semibold tabular-nums py-2 px-2.5 rounded-lg border outline-none transition-colors focus:ring-2 focus:ring-[var(--primary-green)]/30"
              style={{
                borderColor: '#DFE7E0',
                backgroundColor: 'var(--card-bg)',
                color: 'var(--text-primary)',
              }}
            />
            <span className="text-[12px]" style={{ color: MUTED_TEXT }}>
              kcal
            </span>
          </div>
        </div>

        {/* 7. 主操作：整页唯一深色块 */}
        <button
          onClick={handleIdentify}
          disabled={!selectedImage || isSubmitting}
          className="w-full mt-7 py-3.5 rounded-xl text-[16px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-2"
          style={{
            backgroundColor:
              selectedImage && !isSubmitting
                ? 'var(--brand-green)'
                : '#DFE7E0',
            color: selectedImage && !isSubmitting ? '#FFFFFF' : '#5B6B60',
            border: '1px solid',
            borderColor:
              selectedImage && !isSubmitting
                ? 'var(--brand-green)'
                : '#CBD8CE',
            cursor:
              selectedImage && !isSubmitting ? 'pointer' : 'not-allowed',
          }}
        >
          {isSubmitting ? '识别中…' : '开始识别'}
        </button>

        {/* 8. 免责说明 */}
        <p
          className="mt-4 text-center text-[11px]"
          style={{ color: MUTED_TEXT }}
        >
          AI 估算结果仅供饮食记录参考
        </p>

        {/* Toast Notification */}
        {showToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-8 left-1/2 -translate-x-1/2 px-5 py-3 rounded-xl text-sm font-medium shadow-lg animate-fade-in-up"
            style={{
              backgroundColor: 'var(--brand-green)',
              color: '#ffffff',
            }}
          >
            {toastMessage}
          </div>
        )}
      </div>
    </div>
  );
}

/* ================================================================== */
/*  Step Progress Bar：与确认页 / 结果页视觉完全一致，当前停留在第 1 步     */
/* ================================================================== */

function UploadStepBar() {
  const steps = [
    { label: '上传照片', active: true },
    { label: '确认信息', active: false },
    { label: '查看结果', active: false },
  ];

  return (
    <nav aria-label="记录步骤" className="mt-7 sm:mt-8 mb-7">
      <ol className="flex items-center justify-center gap-0">
        {steps.map((step, i) => (
          <li
            key={step.label}
            className="flex items-start"
            aria-current={step.active ? 'step' : undefined}
          >
            {/* Circle + Label */}
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold"
                style={{
                  backgroundColor: step.active
                    ? 'var(--brand-green)'
                    : '#DCE5DE',
                  color: step.active ? '#FFFFFF' : MUTED_TEXT,
                }}
              >
                {i + 1}
              </div>
              <span
                className="text-[11px] whitespace-nowrap"
                style={{
                  color: step.active ? 'var(--text-primary)' : MUTED_TEXT,
                  fontWeight: step.active ? 600 : 400,
                }}
              >
                {step.label}
              </span>
            </div>

            {/* Connector Line */}
            {i < steps.length - 1 && (
              <div
                className="w-10 sm:w-14 h-px mt-3 mx-2"
                style={{ backgroundColor: '#DCE5DE' }}
                aria-hidden="true"
              />
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
