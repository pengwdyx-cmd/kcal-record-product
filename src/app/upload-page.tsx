'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CONFIRM_INPUT_STORAGE_KEY,
  isWorkflow1Success,
  type ConfirmPageInput,
  type Workflow1RouteResponse,
} from './confirm/confirm-data';
import { loadHistory, recordsOnDate } from './stats/history';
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

/** 首页完整水粉桌边等餐小猫（仅 UI 视觉素材，不影响任何业务数据） */
const GOUACHE_TABLE_SCENES = [
  {
    src: '/gouache/table-cat-gray.webp',
    alt: '桌边等餐的乖巧灰猫',
    idleLine: '盘子还空着呢，快给本猫上餐～',
    readyLine: '看起来好香，点下面让本猫算算卡～',
    loadingLine: '本猫正在认真称重算卡中…',
  },
  {
    src: '/gouache/table-cat-tabby.webp',
    alt: '桌边等餐的挑眉金渐层',
    idleLine: '端上来吧，让我审审这顿几百大卡～',
    readyLine: '嗯？这盘分量不小，点下面开算～',
    loadingLine: '火眼金睛扫描食材与油量中…',
  },
  {
    src: '/gouache/table-cat-cool.webp',
    alt: '桌边等餐的墨镜橘白猫',
    idleLine: '墨镜一戴，卡路里休想瞒过我～',
    readyLine: '已锁定目标餐盘，点下面开始识别～',
    loadingLine: '墨镜测算启动，请稍等片刻…',
  },
] as const;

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
  /** 仅 UI：随机展示桌边水粉猫，SSR 固定为 0，客户端挂载后随机切换 */
  const [sceneIndex, setSceneIndex] = useState<number>(0);
  /** 仅 UI：右上角统计入口展示今日已摄入 kcal（客户端从本机历史只读汇总） */
  const [todayKcal, setTodayKcal] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  useEffect(() => {
    setSceneIndex(Math.floor(Math.random() * GOUACHE_TABLE_SCENES.length));
    try {
      const todayRecords = recordsOnDate(loadHistory(), new Date());
      const sum = Math.round(todayRecords.reduce((acc, r) => acc + r.kcal, 0));
      setTodayKcal(sum);
    } catch {
      setTodayKcal(null);
    }
  }, []);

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

  /** 一键端份示例餐（加载本地真实餐品示例图，压缩为 dataURL 装入餐盘） */
  const handleUseDemoImage = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      try {
        const res = await fetch('/meal-demo.png');
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error('read failed'));
          reader.readAsDataURL(blob);
        });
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
            if (ctx) {
              ctx.drawImage(img, 0, 0, width, height);
              setSelectedImage(canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY));
            } else {
              setSelectedImage(dataUrl);
            }
          } catch {
            setSelectedImage(dataUrl);
          }
        };
        img.onerror = () => setSelectedImage(dataUrl);
        img.src = dataUrl;
      } catch {
        showError('示例餐加载失败，请手动上传照片');
      }
    },
    [showError]
  );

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

      const payload: ConfirmPageInput = {
        meal_image: selectedImage,
        daily_target_kcal: dailyTargetKcal,
        confirmation_dishes: result.confirmation_dishes,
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

  const activeScene = GOUACHE_TABLE_SCENES[sceneIndex] ?? GOUACHE_TABLE_SCENES[0];


  return (
    <div
      className="min-h-[100dvh] w-full flex items-center justify-center sm:py-5 sm:px-4"
      style={{
        backgroundColor: '#E9E4D4',
        backgroundImage:
          'radial-gradient(ellipse at 50% 40%, rgba(255,252,244,0.55) 0%, rgba(233,228,212,0) 70%)',
      }}
    >
      {/* 9:16 全出血水粉等餐画布（严格锁定手机竖版比例，桌面端等比缩放居中 + 柔和留白） */}
      <main
        className="relative w-full max-w-[430px] h-[100dvh] sm:h-[min(880px,calc(100dvh-2.5rem))] sm:aspect-[9/16] sm:w-auto sm:rounded-[30px] overflow-hidden select-none"
        style={{
          backgroundColor: '#C5C3A9',
          boxShadow: '0 24px 60px rgba(64, 59, 43, 0.2)',
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* 1. 全出血水粉桌景插画 */}
        <img
          src={activeScene.src}
          alt={activeScene.alt}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-300"
        />

        {/* 2. 顶部单行品牌栏（参考图：透明填充 + 细描边胶囊，Snapcal + 陶土红相机圆形 Logo） */}
        <header className="relative z-20 flex items-center justify-between px-4 pt-4">
          <div
            className="flex items-center gap-1.5 pl-2.5 pr-3.5 py-1.5 rounded-full"
            style={{
              backgroundColor: 'transparent',
              border: '1px solid rgba(255, 255, 255, 0.5)',
            }}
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
          </div>

          <Link
            href="/stats"
            className="flex items-center gap-1 px-3 py-2 rounded-full text-[11px] font-semibold transition-opacity hover:opacity-80 tabular-nums"
            style={{
              backgroundColor: 'transparent',
              border: '1px solid rgba(255, 255, 255, 0.5)',
              color: 'var(--text-primary)',
            }}
          >
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: 'var(--brand-green)' }}
              aria-hidden="true"
            />
            <span>
              {todayKcal !== null
                ? `今日 ${todayKcal.toLocaleString()} kcal`
                : '今日统计'}
            </span>
            <span className="opacity-75">›</span>
          </Link>
        </header>

        {/* 3. 猫猫头顶轻气泡（随未上餐 / 已上餐 / 识别中三态自动切换） */}
        <div className="relative z-20 flex justify-center px-6 mt-1.5">
          <div
            className="px-3 py-1 rounded-full text-[11px] font-medium"
            style={{
              backgroundColor: 'rgba(250, 247, 238, 0.9)',
              border: '1px solid rgba(255, 255, 255, 0.78)',
              color: 'var(--text-primary)',
            }}
          >
            {isSubmitting
              ? activeScene.loadingLine
              : selectedImage
                ? activeScene.readyLine
                : activeScene.idleLine}
          </div>
        </div>

        {/* 4. 圆盘精准上传 / 摆盘预览区 */}
        <div
          className="absolute z-20"
          style={{
            left: '50.4%',
            top: '54.3%',
            /* 背景图盘子外径约占画布宽 47.6%，花纹从半径约 81% 起；图片区取 31.5% 落在盘心留白内，不压花纹 */
            width: '31.5%',
            aspectRatio: '1 / 1',
            transform: 'translate(-50%, -50%)',
          }}
        >
          {!selectedImage ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="上传食物照片"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={handleUploadAreaKeyDown}
              className={`w-full h-full rounded-full flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] ${
                isDragging ? 'scale-[1.03]' : 'hover:scale-[1.02]'
              }`}
              style={{
                border: isDragging
                  ? '2px solid var(--brand-green)'
                  : '1.5px dashed rgba(154, 114, 92, 0.55)',
                backgroundColor: isDragging
                  ? 'rgba(107, 122, 79, 0.14)'
                  : 'rgba(250, 245, 232, 0.42)',
              }}
            >
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center mb-1"
                style={{
                  backgroundColor: 'rgba(250, 247, 238, 0.88)',
                  boxShadow: '0 2px 8px rgba(79, 90, 59, 0.12)',
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--brand-green)"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14.5 4h-5l-1.5 1.5h-3A1.5 1.5 0 0 0 2.5 7v10A1.5 1.5 0 0 0 4 18.5h16a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 20 5.5h-3L14.5 4z" />
                  <circle cx="12" cy="12" r="3.5" />
                  <path d="M8 7.5h.01" />
                </svg>
              </div>
              <p
                className="text-[11px] font-semibold leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                轻触上餐
              </p>
              <p
                className="text-[9px] mt-0.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                JPG / PNG
              </p>
              <button
                type="button"
                onClick={handleUseDemoImage}
                className="mt-1.5 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-medium transition-all duration-200 hover:scale-[1.03] active:scale-95 cursor-pointer"
                style={{
                  backgroundColor: 'rgba(250, 247, 238, 0.82)',
                  border: '1px solid rgba(154, 114, 92, 0.4)',
                  color: 'var(--text-primary)',
                  boxShadow: '0 2px 8px rgba(79, 90, 59, 0.1)',
                }}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--terracotta)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12h4l2 5 4-12 3 9 2-2h3" />
                </svg>
                端上示例餐
              </button>
            </div>
          ) : (
            <div className="relative w-full h-full">
              <div
                className="relative w-full h-full rounded-full overflow-hidden animate-fade-in-scale"
                style={{
                  boxShadow:
                    'inset 0 4px 12px rgba(45, 42, 32, 0.22), 0 2px 10px rgba(45, 42, 32, 0.14)',
                }}
              >
                <img
                  src={selectedImage}
                  alt="已上传的食物照片"
                  className={`w-full h-full object-cover transition-all duration-300 ${
                    isSubmitting ? 'scale-105 brightness-90 blur-[1px]' : ''
                  }`}
                />
                {isSubmitting && (
                  <div
                    className="absolute inset-0 flex items-center justify-center backdrop-blur-[1px]"
                    style={{ backgroundColor: 'rgba(45, 46, 37, 0.24)' }}
                  >
                    <div
                      className="scan-sweep absolute inset-x-0 h-12 pointer-events-none"
                      style={{
                        background:
                          'linear-gradient(to bottom, transparent, rgba(232, 199, 110, 0.78), transparent)',
                      }}
                    />
                    <span
                      className="relative px-2.5 py-1 rounded-full shadow-md text-[11px] font-bold flex items-center gap-1.5"
                      style={{
                        backgroundColor: 'rgba(247, 243, 232, 0.95)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full animate-ping"
                        style={{ backgroundColor: '#5D6646' }}
                        aria-hidden="true"
                      />
                      正在识卡…
                    </span>
                  </div>
                )}
              </div>

              {!isSubmitting && (
                <div
                  className="absolute -bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full whitespace-nowrap"
                  style={{
                    backgroundColor: 'rgba(130, 121, 102, 0.82)',
                    border: '1px solid rgba(255, 255, 255, 0.35)',
                    color: '#FAF7EE',
                  }}
                >
                  <button
                    type="button"
                    onClick={handleReselect}
                    className="text-[10px] font-medium hover:opacity-80 cursor-pointer"
                  >
                    换一盘
                  </button>
                  <span className="opacity-45 text-[9px]" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    aria-label="删除图片"
                    className="text-[10px] font-medium hover:opacity-80 cursor-pointer"
                  >
                    清空
                  </button>
                </div>
              )}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/jpg"
            className="hidden"
            onChange={handleInputChange}
          />
        </div>

        {/* 5. 底部通透磨砂操作区（与图 1 保持一致） */}
        <section className="absolute inset-x-0 bottom-0 z-20 px-4 pb-3 pt-1.5 flex flex-col gap-2">
          {/* 拍摄规范轻胶囊 */}
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <span
              className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium"
              style={{
                backgroundColor: 'transparent',
                border: '1px solid rgba(255, 255, 255, 0.5)',
                color: 'var(--text-primary)',
              }}
            >
              <span style={{ color: 'var(--brand-green)' }}>✓</span>
              单人单盘（可多菜）
            </span>
            <span
              className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium"
              style={{
                backgroundColor: 'transparent',
                border: '1px solid rgba(255, 255, 255, 0.5)',
                color: 'var(--text-primary)',
              }}
            >
              <span style={{ color: 'var(--terracotta)' }}>✕</span>
              多盘 / 遮挡
            </span>
          </div>

          {/* 每日目标热量单行（参考图：透明填充 + 细描边，仅数值保留白色胶囊） */}
          <div
            className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-2xl"
            style={{
              backgroundColor: 'transparent',
              border: '1px solid rgba(255, 255, 255, 0.5)',
            }}
          >
            <label
              htmlFor="daily-target-kcal"
              className="text-xs font-semibold whitespace-nowrap"
              style={{ color: 'var(--text-primary)' }}
            >
              每日目标热量
            </label>
            <div
              className="flex items-center gap-1 px-3 py-1 rounded-full"
              style={{
                backgroundColor: 'rgba(252, 250, 244, 0.9)',
                border: '1px solid rgba(255, 255, 255, 0.7)',
                boxShadow: '0 1px 5px rgba(52, 50, 38, 0.08)',
              }}
            >
              <input
                id="daily-target-kcal"
                type="number"
                inputMode="numeric"
                min={MIN_DAILY_TARGET_KCAL}
                max={MAX_DAILY_TARGET_KCAL}
                step={50}
                value={dailyTargetKcal}
                onChange={handleTargetChange}
                className="w-14 text-right text-xs font-bold bg-transparent outline-none tabular-nums"
                style={{ color: 'var(--text-primary)' }}
              />
              <span
                className="text-[10px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                kcal
              </span>
            </div>
          </div>

          {/* 主行动按钮 */}
          <button
            type="button"
            onClick={handleIdentify}
            disabled={!selectedImage || isSubmitting}
            className="w-full py-2 rounded-full text-[13px] font-semibold tracking-wide transition-all duration-200"
            style={{
              backgroundColor: selectedImage
                ? 'var(--brand-green)'
                : 'rgba(244, 240, 228, 0.85)',
              color: selectedImage ? '#FAF7EE' : 'var(--text-secondary)',
              border: selectedImage
                ? '1px solid rgba(79, 90, 59, 0.9)'
                : '1px solid rgba(255, 255, 255, 0.72)',
              cursor: selectedImage && !isSubmitting ? 'pointer' : 'not-allowed',
              boxShadow: selectedImage
                ? '0 8px 22px rgba(79, 90, 59, 0.34)'
                : '0 4px 12px rgba(52, 50, 38, 0.07)',
              opacity: isSubmitting ? 0.75 : 1,
            }}
          >
            {isSubmitting ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span
                  className="w-3.5 h-3.5 rounded-full border-2 border-[#FAF7EE] border-t-transparent animate-spin"
                  aria-hidden="true"
                />
                <span>AI 识别中…</span>
              </span>
            ) : selectedImage ? (
              '开始识别本餐热量'
            ) : (
              '轻触圆盘 · 给猫猫上餐'
            )}
          </button>

          {/* Slogan 轻置按钮下方 */}
          <p
            className="text-[10px] text-center tracking-widest font-medium"
            style={{ color: 'rgba(45, 46, 37, 0.62)' }}
          >
            AI 识卡饭搭子
          </p>
        </section>

        {/* Toast 错误提示 */}
        {showToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-8 left-1/2 -translate-x-1/2 px-5 py-3 rounded-full text-sm font-medium shadow-lg animate-fade-in-up z-50 max-w-[90vw] text-center"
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
