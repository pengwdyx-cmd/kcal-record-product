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
/** 上传图片大小上限：20MB（选图后仍会压缩到最长边 1200px / JPEG 0.72 再上传） */
const MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024;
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
  /** 每日目标热量输入框草稿态：允许用户顺畅退格清空再重输，失焦后自动规范写回 */
  const [dailyTargetDraft, setDailyTargetDraft] = useState<string>(
    String(DEFAULT_DAILY_TARGET_KCAL)
  );
  const [isDragging, setIsDragging] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  /** 工作流 1 识别中，防止重复点击与并发改图 */
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** 示例餐加载中，防止连点 */
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  /** 拍照 / 相册底部抽屉开关 */
  const [showUploadSheet, setShowUploadSheet] = useState(false);
  /** 仅 UI：随机展示桌边水粉猫，SSR 固定为 0，客户端挂载后随机切换 */
  const [sceneIndex, setSceneIndex] = useState<number>(0);
  /** 仅 UI：右上角统计入口展示今日已摄入 kcal（客户端从本机历史只读汇总） */
  const [todayKcal, setTodayKcal] = useState<number | null>(null);

  const albumInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  const resetFileInputs = useCallback(() => {
    if (albumInputRef.current) albumInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }, []);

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

  useEffect(() => {
    if (!showUploadSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUploadSheet(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showUploadSheet]);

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

  const openUploadSheet = useCallback(() => {
    if (isSubmitting) return;
    setShowUploadSheet(true);
  }, [isSubmitting]);

  const handlePickCamera = useCallback(() => {
    setShowUploadSheet(false);
    if (isSubmitting) return;
    cameraInputRef.current?.click();
  }, [isSubmitting]);

  const handlePickAlbum = useCallback(() => {
    setShowUploadSheet(false);
    if (isSubmitting) return;
    albumInputRef.current?.click();
  }, [isSubmitting]);

  const handleFileSelect = useCallback(
    (file: File) => {
      if (isSubmitting) return;
      const validTypes = [
        'image/jpeg',
        'image/png',
        'image/jpg',
        'image/webp',
      ];
      const normalizedType = file.type.toLowerCase();
      const hasValidMime = validTypes.includes(normalizedType);
      const hasValidExt = /\.(jpe?g|png|webp)$/i.test(file.name);
      if (!hasValidMime && !(normalizedType === '' && hasValidExt)) {
        resetFileInputs();
        showError('仅支持 JPG、PNG、WebP 格式的照片，请重新选择');
        return;
      }
      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        resetFileInputs();
        const actualMb = (file.size / 1024 / 1024).toFixed(1);
        const shortName =
          file.name.length > 20 ? `${file.name.slice(0, 20)}…` : file.name;
        showError(
          `照片超过 20M（当前 ${actualMb} MB，文件 ${shortName}），请换张更小的单人单盘餐食照片`
        );
        return;
      }

      setShowUploadSheet(false);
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
    [isSubmitting, resetFileInputs, showError]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFileSelect(file);
    },
    [handleFileSelect]
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (isSubmitting) return;
      setIsDragging(true);
    },
    [isSubmitting]
  );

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
      if (isSubmitting) return;

      const file = e.dataTransfer.files?.[0];
      if (file) handleFileSelect(file);
    },
    [handleFileSelect, isSubmitting]
  );

  const handleRemoveImage = useCallback(() => {
    if (isSubmitting) return;
    setSelectedImage(null);
    resetFileInputs();
  }, [isSubmitting, resetFileInputs]);

  const handleReselect = useCallback(() => {
    if (isSubmitting) return;
    setShowUploadSheet(true);
  }, [isSubmitting]);

  /** 一键端份示例餐（加载本地真实餐品示例图，压缩为 dataURL 装入餐盘） */
  const handleUseDemoImage = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (isSubmitting || isLoadingDemo) return;
      setIsLoadingDemo(true);
      try {
        const res = await fetch('/meal-demo.jpg');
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
          } finally {
            setIsLoadingDemo(false);
          }
        };
        img.onerror = () => {
          setSelectedImage(dataUrl);
          setIsLoadingDemo(false);
        };
        img.src = dataUrl;
      } catch {
        setIsLoadingDemo(false);
        showError('示例餐加载失败，请手动上传照片');
      }
    },
    [isLoadingDemo, isSubmitting, showError]
  );

  const handleTargetChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      // 仅允许空字符串或数字字符，允许用户顺畅退格清空后再输入
      if (raw !== '' && !/^\d+$/.test(raw)) return;
      setDailyTargetDraft(raw);
      if (raw === '') return;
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

  const handleTargetBlur = useCallback(() => {
    const trimmed = dailyTargetDraft.trim();
    if (trimmed === '') {
      setDailyTargetDraft(String(dailyTargetKcal));
      return;
    }
    const parsed = Number(trimmed);
    const normalized = Number.isFinite(parsed)
      ? Math.min(
          MAX_DAILY_TARGET_KCAL,
          Math.max(MIN_DAILY_TARGET_KCAL, Math.round(parsed))
        )
      : dailyTargetKcal;
    setDailyTargetKcal(normalized);
    setDailyTargetDraft(String(normalized));
  }, [dailyTargetDraft, dailyTargetKcal]);

  const handleUploadAreaKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isSubmitting) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openUploadSheet();
      }
    },
    [isSubmitting, openUploadSheet]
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

      // 工作流 1 判定图片超出识别范围（整桌多盘 / 带汤遮挡等）：
      // 给出针对性提示，不进入通用失败文案。
      if (!result.success && result.scope_status === 'OUT_OF_SCOPE') {
        appendCozeRun(1, {
          time: new Date().toISOString(),
          stage: 'error',
          error: 'OUT_OF_SCOPE：带汤餐食',
          workflow_ms: Date.now() - runStartedAt,
        });
        showError('该图片为带汤的餐食，请上传无汤的餐食');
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
      className="min-h-[100dvh] w-full flex items-center justify-center sm:py-3 sm:px-4"
      style={{
        backgroundColor: '#E9E4D4',
        backgroundImage:
          'radial-gradient(ellipse at 50% 40%, rgba(255,252,244,0.55) 0%, rgba(233,228,212,0) 70%)',
      }}
    >
      {/* 移动端紧贴真实可视高度 100dvh，桌面端同样贴合可视高度 calc(100dvh - 1.5rem)（580px–844px），
          保证无论 iPhone 17 还是 100% 缩放的笔记本浏览器，一屏完整露出底部主按钮、无外层滚动条 */}
      <main
        className="upload-stage relative w-full max-w-[430px] h-[100dvh] min-h-[580px] sm:max-w-none sm:min-h-0 sm:w-[clamp(350px,calc((100dvh-1.5rem)*390/844),396px)] sm:h-[clamp(580px,calc(100dvh-1.5rem),844px)] sm:rounded-[30px] overflow-hidden select-none"
        style={{
          backgroundColor: '#C5C3A9',
          boxShadow: '0 24px 60px rgba(64, 59, 43, 0.2)',
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* 1. 统一 9:16 场景层：全出血水粉底图 + 精准绑定盘心的圆盘上传/预览区 */}
        <div className="upload-scene-9-16 z-10">
          <img
            src={activeScene.src}
            alt={activeScene.alt}
            className="absolute inset-0 w-full h-full object-fill pointer-events-none transition-opacity duration-300"
          />

          {/* 圆盘精准上传 / 摆盘预览区（坐标相对于 9:16 底图自身，任意屏幕比例下 0 偏位、0 缩水） */}
          <div
            className="absolute z-20"
            style={{
              left: '50.4%',
              top: '54.3%',
              /* 背景图盘子外径约占 9:16 底图宽 47.6%，花纹从半径约 81% 起；取 31.5% 严格落在盘心留白内 */
              width: '31.5%',
              aspectRatio: '1 / 1',
              transform: 'translate(-50%, -50%)',
            }}
          >
            {!selectedImage ? (
              <div
                role="button"
                tabIndex={0}
                aria-label="选择拍照或从相册上传食物照片"
                onClick={openUploadSheet}
                onKeyDown={handleUploadAreaKeyDown}
                className={`w-full h-full rounded-full flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-2 ${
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
                  className="font-editorial text-[12px] font-semibold leading-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  轻触上餐
                </p>
                <p
                  className="text-[9px] mt-0.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  拍照 / 相册
                </p>
                <button
                  type="button"
                  onClick={handleUseDemoImage}
                  disabled={isSubmitting || isLoadingDemo}
                  className="mt-1.5 inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[10px] font-medium transition-all duration-200 hover:scale-[1.03] active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
                  style={{
                    backgroundColor: 'rgba(250, 247, 238, 0.86)',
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
                  {isLoadingDemo ? '加载中…' : '端上示例餐'}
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
                          backgroundColor: 'rgba(250, 247, 238, 0.96)',
                          border: '1px solid rgba(194, 106, 75, 0.28)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <span
                          className="relative flex w-2 h-2 flex-shrink-0"
                          aria-hidden="true"
                        >
                          <span
                            className="absolute inline-flex h-full w-full rounded-full opacity-65 animate-ping"
                            style={{ backgroundColor: 'var(--terracotta)' }}
                          />
                          <span
                            className="relative inline-flex w-2 h-2 rounded-full"
                            style={{ backgroundColor: 'var(--terracotta)' }}
                          />
                        </span>
                        正在识卡…
                      </span>
                    </div>
                  )}
                </div>

                {!isSubmitting && (
                  <div
                    className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1 rounded-full whitespace-nowrap"
                    style={{
                      backgroundColor: 'rgba(130, 121, 102, 0.86)',
                      border: '1px solid rgba(255, 255, 255, 0.38)',
                      color: '#FAF7EE',
                    }}
                  >
                    <button
                      type="button"
                      onClick={handleReselect}
                      className="text-[10px] font-medium hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:underline"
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
                      className="text-[10px] font-medium hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:underline"
                    >
                      清空
                    </button>
                  </div>
                )}
              </div>
            )}

            <input
              ref={albumInputRef}
              type="file"
              accept="image/jpeg,image/png,image/jpg,image/webp"
              className="hidden"
              onChange={handleInputChange}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleInputChange}
            />
          </div>
        </div>

        {/* 2. 顶部单行品牌栏（参考图：透明填充 + 细描边胶囊，Snapcal + 陶土红相机圆形 Logo） */}
        <header className="relative z-20 flex items-center justify-between px-4 pt-3">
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
            className="flex items-center gap-1 px-3 py-2 rounded-full text-[11px] font-semibold transition-opacity hover:opacity-80 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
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
        <div className="relative z-20 flex justify-center px-6 mt-1 pointer-events-none">
          <div
            className="font-editorial px-3.5 py-1 rounded-full text-[11.5px] font-medium"
            style={{
              backgroundColor: 'rgba(250, 247, 238, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.8)',
              color: 'var(--text-primary)',
              boxShadow: '0 2px 10px rgba(58, 54, 40, 0.08)',
            }}
          >
            {isSubmitting
              ? activeScene.loadingLine
              : selectedImage
                ? activeScene.readyLine
                : activeScene.idleLine}
          </div>
        </div>

        {/* 5. 底部通透磨砂操作区（随真实视口底边固定，兼容 iOS 底部安全区与手机浏览器工具栏） */}
        <section className="absolute inset-x-0 bottom-0 z-20 px-4 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col gap-1.5 sm:gap-2 sm:pb-3">
          {/* 拍摄规范轻胶囊 */}
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <span
              className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium backdrop-blur-[4px]"
              style={{
                backgroundColor: 'rgba(246, 241, 228, 0.52)',
                border: '1px solid rgba(255, 255, 255, 0.6)',
                color: 'var(--text-primary)',
              }}
            >
              <span style={{ color: 'var(--brand-green)' }}>✓</span>
              单人单盘（可多菜）
            </span>
            <span
              className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium backdrop-blur-[4px]"
              style={{
                backgroundColor: 'rgba(246, 241, 228, 0.52)',
                border: '1px solid rgba(255, 255, 255, 0.6)',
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
              className="flex items-center gap-1 px-3 py-1 rounded-full focus-within:ring-2 focus-within:ring-[var(--brand-green)]/50 transition-shadow"
              style={{
                backgroundColor: 'rgba(252, 250, 244, 0.9)',
                border: '1px solid rgba(255, 255, 255, 0.7)',
                boxShadow: '0 1px 5px rgba(52, 50, 38, 0.08)',
              }}
            >
              <input
                id="daily-target-kcal"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="每日目标热量 kcal"
                disabled={isSubmitting}
                value={dailyTargetDraft}
                onChange={handleTargetChange}
                onBlur={handleTargetBlur}
                className="w-14 text-right text-xs font-bold bg-transparent outline-none tabular-nums disabled:opacity-60"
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

          {/* 主行动按钮：未上餐时可点击弹出「拍照 / 相册」抽屉，已上餐时直接发起识卡 */}
          <button
            type="button"
            onClick={selectedImage ? handleIdentify : openUploadSheet}
            disabled={isSubmitting}
            className="w-full py-2.5 rounded-full text-[13px] font-semibold tracking-wide transition-all duration-200 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)] focus-visible:ring-offset-1"
            style={{
              backgroundColor: selectedImage
                ? 'var(--brand-green)'
                : 'rgba(250, 247, 238, 0.92)',
              color: selectedImage ? '#FAF7EE' : 'var(--brand-green)',
              border: selectedImage
                ? '1px solid rgba(79, 90, 59, 0.92)'
                : '1px solid rgba(79, 90, 59, 0.28)',
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
              boxShadow: selectedImage
                ? '0 8px 22px rgba(79, 90, 59, 0.34)'
                : '0 4px 14px rgba(52, 50, 38, 0.09)',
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
              '拍照或选图 · 给猫猫上餐'
            )}
          </button>

          {/* 底部轻标注 */}
          <p
            className="text-[10px] text-center tracking-wider font-medium"
            style={{ color: 'rgba(45, 46, 37, 0.62)' }}
          >
            AI 基于《中国食物成分表》智能估算，仅供参考
          </p>
        </section>

        {/* 水粉磨砂底部抽屉：拍照上传 / 从相册上传 */}
        {showUploadSheet && (
          <div
            className="absolute inset-0 z-40 flex items-end justify-center backdrop-blur-[2px]"
            style={{ backgroundColor: 'rgba(37, 36, 28, 0.4)' }}
            onClick={() => setShowUploadSheet(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="选择上传方式"
              className="w-full rounded-t-[26px] px-4 pt-2.5 pb-5 animate-sheet-up"
              style={{
                backgroundColor: 'rgba(250, 247, 238, 0.96)',
                borderTop: '1px solid rgba(255, 255, 255, 0.85)',
                boxShadow: '0 -12px 36px rgba(45, 42, 32, 0.2)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="w-9 h-1 rounded-full mx-auto mb-3"
                style={{ backgroundColor: 'rgba(128, 122, 98, 0.3)' }}
                aria-hidden="true"
              />
              <p
                className="font-editorial text-center text-[15px] font-semibold mb-3"
                style={{ color: 'var(--text-primary)' }}
              >
                选择上餐方式
              </p>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handlePickCamera}
                  className="w-full min-h-[54px] px-4 py-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 hover:scale-[1.01] active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.82)',
                    border: '1px solid rgba(194, 106, 75, 0.25)',
                    boxShadow: '0 4px 12px rgba(58, 54, 40, 0.06)',
                  }}
                >
                  <span
                    className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                    style={{ backgroundColor: 'var(--terracotta-soft)' }}
                    aria-hidden="true"
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--terracotta)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M14.5 4h-5l-1.5 1.5h-3A1.5 1.5 0 0 0 2.5 7v10A1.5 1.5 0 0 0 4 18.5h16a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 20 5.5h-3L14.5 4z" />
                      <circle cx="12" cy="12" r="3.5" />
                      <path d="M8 7.5h.01" />
                    </svg>
                  </span>
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-[14px] font-semibold leading-tight"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      拍照上传
                    </p>
                    <p
                      className="text-[11px] mt-0.5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      调用相机，俯拍单人单盘餐食
                    </p>
                  </div>
                  <span
                    className="text-sm opacity-50"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handlePickAlbum}
                  className="w-full min-h-[54px] px-4 py-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 hover:scale-[1.01] active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.82)',
                    border: '1px solid rgba(107, 122, 79, 0.25)',
                    boxShadow: '0 4px 12px rgba(58, 54, 40, 0.06)',
                  }}
                >
                  <span
                    className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                    style={{ backgroundColor: 'rgba(107, 122, 79, 0.14)' }}
                    aria-hidden="true"
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--brand-green)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="3" y="4" width="18" height="16" rx="2.5" />
                      <circle cx="8.5" cy="9.5" r="1.5" />
                      <path d="M21 15.5l-5-4.5-6 6-2.5-2.5L3 18.5" />
                    </svg>
                  </span>
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-[14px] font-semibold leading-tight"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      从相册上传
                    </p>
                    <p
                      className="text-[11px] mt-0.5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      挑选已有照片（支持 JPG / PNG / WebP）
                    </p>
                  </div>
                  <span
                    className="text-sm opacity-50"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowUploadSheet(false)}
                className="w-full min-h-[44px] mt-3 py-2.5 rounded-full text-[13px] font-medium transition-opacity hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-green)]"
                style={{
                  backgroundColor: 'var(--surface-soft)',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--hairline)',
                }}
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* Toast 错误提示：置于底部操作区上方，暖红警示色与品牌绿主按钮区分 */}
        {showToast && (
          <div
            role="status"
            aria-live="polite"
            className="absolute bottom-44 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full text-xs font-medium shadow-lg animate-fade-in-up z-50 max-w-[90%] text-center flex items-center justify-center gap-1.5 backdrop-blur-sm"
            style={{
              backgroundColor: 'var(--danger-bg)',
              border: '1px solid var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            <span
              aria-hidden="true"
              className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[11px] font-bold shrink-0"
              style={{
                backgroundColor: 'var(--danger-text)',
                color: '#FAF7EE',
              }}
            >
              !
            </span>
            <span>{toastMessage}</span>
          </div>
        )}
      </main>
    </div>
  );
}
