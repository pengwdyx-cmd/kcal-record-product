/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { fmtKcal } from '../result/result-data';
import {
  addMonths,
  catMessage,
  catSrc,
  defaultCatId,
  formatDateLabel,
  formatTime,
  isSameDay,
  loadHistory,
  localDateKey,
  monthGrid,
  monthLabel,
  pickCatMessage,
  recordsOnDate,
  weekDays,
  type MealRecord,
} from './history';
import {
  buildDemoRecords,
  DEMO_MAX_MEALS,
  DEMO_MEALS,
  DEMO_TARGET_KCAL,
} from './demo-data';

interface StatsState {
  now: Date;
  history: MealRecord[];
  demo: boolean;
  demoCount: number;
}

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

export default function StatsPage() {
  const router = useRouter();
  const [state, setState] = useState<StatsState | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [monthOpen, setMonthOpen] = useState(false);
  const [monthCursor, setMonthCursor] = useState<Date | null>(null);
  const [catText, setCatText] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const demo = params.get('demo') === '1';
    const rawCount = Number(params.get('meals'));
    const demoCount =
      Number.isFinite(rawCount) && rawCount >= 1
        ? Math.min(DEMO_MAX_MEALS, Math.floor(rawCount))
        : 3;
    const now = new Date();
    setState({
      now,
      history: demo ? buildDemoRecords(now, demoCount) : loadHistory(),
      demo,
      demoCount,
    });
  }, []);

  useEffect(() => {
    if (!state) return;
    const sel = selectedDate ?? state.now;
    const count = recordsOnDate(state.history, sel).length;
    setCatText(pickCatMessage(count));
  }, [state, selectedDate]);

  useEffect(() => {
    if (!monthOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMonthOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [monthOpen]);

  if (!state) {
    return (
      <div className="phone-canvas-outer">
      <div className="phone-canvas">
        <div className="phone-canvas-scroll">
        <div className="px-4 pt-8">
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            正在读取记录…
          </p>
        </div>
        </div>
      </div>
      </div>
    );
  }

  const { now, history, demo, demoCount } = state;
  const selected = selectedDate ?? now;
  const isToday = isSameDay(selected, now);
  const dayRecords = recordsOnDate(history, selected);
  const totalKcal = Math.round(dayRecords.reduce((sum, r) => sum + r.kcal, 0));
  const target = dayRecords.find((r) => r.daily_target_kcal !== null)?.daily_target_kcal ?? null;
  const ratio = target && target > 0 ? Math.min(1, totalKcal / target) : 0;
  const recordedDays = new Set(history.map((r) => r.date));
  const catId =
    dayRecords[0]?.cat_id ?? history[0]?.cat_id ?? defaultCatId(selected);

  const openMonth = () => {
    setMonthCursor(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setMonthOpen(true);
  };
  const backToToday = () => {
    setSelectedDate(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  };
  const pickDate = (d: Date) => {
    setSelectedDate(d);
    setMonthOpen(false);
  };

  return (
    <div className="phone-canvas-outer">
    <main className="phone-canvas">
      <div className="phone-canvas-scroll">
      <div className="px-4 pt-4 pb-28">
        {/* Brand Header：与图 1 一致的 Snapcal 磨砂胶囊顶栏 */}
        <header className="flex items-center justify-between mb-4">
          <Link
            href="/"
            className="frosted-pill flex items-center gap-1.5 pl-2.5 pr-3.5 py-1.5 rounded-full"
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

        {/* 真实搞笑猫圆形头像框 + 磨砂对话气泡 */}
        <CatBubble
          message={catText ?? catMessage(dayRecords.length)}
          catId={catId}
        />

        {/* 日期标题 */}
        <div className="mt-5 flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={openMonth}
            className="text-left cursor-pointer"
            aria-label="打开整月日历选择日期"
          >
            <h1
              className="text-lg font-semibold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              {formatDateLabel(selected)}
            </h1>
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              {isToday ? '今天的进食记录' : `${selected.getMonth() + 1}月${selected.getDate()}日 的记录`}
              <span
                className="ml-1.5 underline underline-offset-2 font-medium"
                style={{ color: 'var(--brand-green)' }}
              >
                查看整月
              </span>
            </p>
          </button>
          <div className="flex items-center gap-2.5 pt-1 flex-shrink-0">
            {!isToday && (
              <button
                type="button"
                onClick={backToToday}
                className="frosted-pill text-xs font-semibold px-3 py-1.5 rounded-full cursor-pointer"
                style={{ color: 'var(--brand-green)' }}
              >
                回到今天
              </button>
            )}
            <button
              type="button"
              onClick={openMonth}
              aria-label="打开月视图日历"
              className="frosted-pill w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer transition-opacity hover:opacity-85"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--brand-green)"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18" />
                <path d="M8 3v4M16 3v4" />
              </svg>
            </button>
          </div>
        </div>

        {/* 周历 */}
        <WeekStrip
          now={now}
          selected={selected}
          history={history}
          onSelect={pickDate}
        />

        {/* 所选日期的实际摄入磨砂主卡 */}
        <section className="frosted-card relative rounded-[20px] p-4 mb-5 overflow-hidden">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--terracotta)' }}
                  aria-hidden="true"
                />
                <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {isToday
                    ? '今日实际摄入'
                    : `${selected.getMonth() + 1}月${selected.getDate()}日 实际摄入`}
                </p>
              </div>
              <p
                className="text-3xl font-bold mt-1 tabular-nums tracking-tight"
                style={{ color: 'var(--brand-green)' }}
              >
                {fmtKcal(totalKcal)}{' '}
                <span
                  className="text-sm font-normal"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  kcal
                </span>
              </p>
              <p className="text-xs mt-2" style={{ color: 'var(--text-secondary)' }}>
                {target && target > 0
                  ? `目标 ${fmtKcal(target)} kcal · 已达成 ${Math.round(ratio * 100)}%`
                  : `当天共记录 ${dayRecords.length} 餐`}
              </p>
            </div>
            <ProgressRing ratio={ratio} />
          </div>
        </section>

        {/* 时间线 */}
        <section>
          <div className="flex items-baseline justify-between mb-4">
            <h2
              className="text-sm font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {isToday ? '今日记录' : `${selected.getMonth() + 1}月${selected.getDate()}日 记录`}
            </h2>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              共 {dayRecords.length} 餐 · 本机累计 {history.length} 餐
            </span>
          </div>
          {dayRecords.length === 0 ? (
            <div
              className="frosted-card rounded-[24px] p-6 text-center text-sm leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              这一天还没有记录。点上面的日期切换查看，或点右下角的加号新增一餐。
            </div>
          ) : (
            <Timeline records={dayRecords} />
          )}
        </section>

        {demo && (
          <DemoDataCard
            now={selected}
            history={dayRecords}
            demoCount={demoCount}
            totalKcal={totalKcal}
            target={target}
          />
        )}
      </div>
      </div>

      {/* 悬浮加号 */}
      <div className="absolute inset-x-0 bottom-0 z-40 pointer-events-none">
        <div className="max-w-lg mx-auto px-4 pb-7 flex justify-end">
          <button
            type="button"
            onClick={() => router.push('/')}
            aria-label="新增餐食"
            className="pointer-events-auto w-12 h-12 rounded-full flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer"
            style={{
              backgroundColor: 'var(--brand-green)',
              color: '#FAF7EE',
              border: '2px solid rgba(250, 247, 238, 0.78)',
              boxShadow: '0 8px 24px rgba(79, 90, 59, 0.36)',
            }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
          </button>
        </div>
      </div>

      {monthOpen && monthCursor && (
        <MonthCalendar
          cursor={monthCursor}
          selected={selected}
          today={now}
          recordedDays={recordedDays}
          onClose={() => setMonthOpen(false)}
          onChangeMonth={(d) => setMonthCursor(d)}
          onPick={pickDate}
          onToday={backToToday}
        />
      )}
    </main>
    </div>
  );
}

/* ================================================================== */
/*  Sub-components                                                     */
/* ================================================================== */

function CatBubble({ message, catId }: { message: string; catId: number }) {
  return (
    <div className="flex items-end gap-2.5">
      <CatAvatar catId={catId} />
      <div className="frosted-card relative flex-1 rounded-[20px] p-3">
        <p
          className="text-[11px] font-semibold tracking-wide"
          style={{ color: 'var(--terracotta)' }}
        >
          本猫有话说
        </p>
        <p
          className="text-[13px] leading-relaxed mt-1 relative"
          style={{ color: 'var(--text-primary)' }}
        >
          {message}
        </p>
      </div>
    </div>
  );
}

/** 保留用户 26 只真实搞笑猫贴纸（public/cats/），用双层暖陶土圆盘框包裹 */
function CatAvatar({ catId }: { catId: number }) {
  return (
    <div
      className="w-14 h-14 rounded-full flex-shrink-0 p-[3px]"
      style={{
        backgroundColor: 'rgba(250, 247, 238, 0.92)',
        border: '2px solid rgba(194, 106, 75, 0.55)',
        boxShadow: 'var(--card-shadow)',
      }}
    >
      <div
        className="w-full h-full rounded-full overflow-hidden flex items-center justify-center"
        style={{ backgroundColor: 'rgba(242, 236, 222, 0.85)' }}
      >
        <img
          src={catSrc(catId)}
          alt="今日值班猫"
          className="w-full h-full object-contain"
          style={{ padding: '2px' }}
        />
      </div>
    </div>
  );
}

function WeekStrip({
  now,
  selected,
  history,
  onSelect,
}: {
  now: Date;
  selected: Date;
  history: MealRecord[];
  onSelect: (d: Date) => void;
}) {
  const todayKey = localDateKey(now);
  const selectedKey = localDateKey(selected);
  const recordedDays = new Set(history.map((r) => r.date));
  return (
    <div className="frosted-card flex justify-between my-4 px-2.5 py-2.5 rounded-[20px]">
      {weekDays(selected).map((d, i) => {
        const key = localDateKey(d);
        const isTodayCell = key === todayKey;
        const isSelected = key === selectedKey;
        const hasRecord = recordedDays.has(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelect(d)}
            aria-label={`查看${d.getMonth() + 1}月${d.getDate()}日记录`}
            aria-pressed={isSelected}
            className="flex flex-col items-center gap-1 cursor-pointer"
          >
            <span
              className="text-[11px] font-medium"
              style={{
                color: isTodayCell
                  ? 'var(--terracotta)'
                  : 'var(--text-secondary)',
              }}
            >
              {isTodayCell ? '今' : WEEKDAY_LABELS[i]}
            </span>
            <div
              className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold transition-colors tabular-nums"
              style={{
                backgroundColor: isSelected ? 'var(--brand-green)' : 'transparent',
                color: isSelected ? '#FAF7EE' : 'var(--text-primary)',
                border:
                  isTodayCell && !isSelected
                    ? '1.5px solid var(--terracotta)'
                    : '1px solid transparent',
              }}
            >
              {d.getDate()}
            </div>
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor: hasRecord ? 'var(--terracotta)' : 'transparent',
              }}
            />
          </button>
        );
      })}
    </div>
  );
}

function ProgressRing({ ratio }: { ratio: number }) {
  const r = 32;
  const circumference = 2 * Math.PI * r;
  const pct = Math.min(1, Math.max(0, ratio));
  return (
    <svg width="76" height="76" viewBox="0 0 88 88" className="flex-shrink-0">
      <circle cx="44" cy="44" r={r} fill="none" stroke="rgba(107, 122, 79, 0.16)" strokeWidth="8" />
      <circle
        cx="44"
        cy="44"
        r={r}
        fill="none"
        stroke="var(--primary-green)"
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - pct)}
        transform="rotate(-90 44 44)"
      />
      <g transform="translate(44 46)">
        <path
          d="M-13 -2 h26 a13 13 0 0 1 -26 0 z"
          fill="var(--brand-green)"
        />
        <path
          d="M-16 -3 h32"
          stroke="var(--terracotta)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M-4 -9 c0 2 -2 3 -2 5 M4 -11 c0 2 -2 3 -2 5"
          fill="none"
          stroke="var(--terracotta)"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.72"
        />
      </g>
    </svg>
  );
}

function MonthCalendar({
  cursor,
  selected,
  today,
  recordedDays,
  onClose,
  onChangeMonth,
  onPick,
  onToday,
}: {
  cursor: Date;
  selected: Date;
  today: Date;
  recordedDays: Set<string>;
  onClose: () => void;
  onChangeMonth: (d: Date) => void;
  onPick: (d: Date) => void;
  onToday: () => void;
}) {
  const cells = monthGrid(cursor);
  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center px-4 backdrop-blur-sm"
      style={{ backgroundColor: 'rgba(37, 36, 28, 0.44)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="选择日期查看统计"
        className="w-full max-w-sm rounded-3xl p-5"
        style={{
          backgroundColor: 'rgba(250, 247, 238, 0.96)',
          boxShadow: '0 18px 48px rgba(52, 48, 35, 0.2)',
          border: '1px solid var(--card-border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <button
            type="button"
            onClick={() => onChangeMonth(addMonths(cursor, -1))}
            aria-label="上一个月"
            className="w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
            style={{ backgroundColor: 'var(--surface-soft)' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--brand-green)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {monthLabel(cursor)}
          </p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeMonth(addMonths(cursor, 1))}
              aria-label="下一个月"
              className="w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--surface-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--brand-green)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭日历"
              className="w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--surface-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 mb-2">
          {WEEKDAY_LABELS.map((label) => (
            <div
              key={label}
              className="text-center text-[11px] py-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              {label}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-1">
          {cells.map((d, i) => {
            if (!d) return <div key={`empty-${i}`} />;
            const key = localDateKey(d);
            const hasRecord = recordedDays.has(key);
            const isSelected = isSameDay(d, selected);
            const isTodayCell = isSameDay(d, today);
            return (
              <button
                key={key}
                type="button"
                onClick={() => onPick(d)}
                aria-label={`${d.getMonth() + 1}月${d.getDate()}日${hasRecord ? '，有记录' : ''}`}
                aria-pressed={isSelected}
                className="h-10 rounded-xl flex flex-col items-center justify-center text-xs cursor-pointer tabular-nums"
                style={{
                  backgroundColor: isSelected ? 'var(--brand-green)' : 'transparent',
                  color: isSelected ? '#FAF7EE' : 'var(--text-primary)',
                  border:
                    isTodayCell && !isSelected
                      ? '1.5px solid var(--terracotta)'
                      : '1px solid transparent',
                }}
              >
                <span>{d.getDate()}</span>
                <span
                  className="w-1 h-1 rounded-full mt-0.5"
                  style={{
                    backgroundColor: hasRecord
                      ? isSelected
                        ? '#FAF7EE'
                        : 'var(--terracotta)'
                      : 'transparent',
                  }}
                />
              </button>
            );
          })}
        </div>

        <div
          className="mt-4 pt-3 flex items-center justify-between"
          style={{ borderTop: '1px dashed var(--hairline)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            带暖色圆点的日子有记录
          </span>
          <button
            type="button"
            onClick={() => {
              onToday();
              onClose();
            }}
            className="text-xs font-medium underline underline-offset-2 cursor-pointer"
            style={{ color: 'var(--brand-green)' }}
          >
            回到今天
          </button>
        </div>
      </div>
    </div>
  );
}

function Timeline({ records }: { records: MealRecord[] }) {
  return (
    <div className="relative mt-1">
      <div
        className="absolute left-1/2 top-2 bottom-2 w-px -translate-x-1/2"
        style={{ backgroundColor: 'rgba(115, 108, 86, 0.35)' }}
      />
      <div className="flex flex-col gap-4">
        {records.map((record, index) => (
          <TimelineItem
            key={record.id}
            record={record}
            side={index % 2 === 0 ? 'left' : 'right'}
          />
        ))}
      </div>
    </div>
  );
}

function TimelineItem({
  record,
  side,
}: {
  record: MealRecord;
  side: 'left' | 'right';
}) {
  const d = new Date(record.created_at);
  const stamp = Number.isNaN(d.getTime())
    ? ''
    : `${d.getMonth() + 1}/${d.getDate()} ${formatTime(record.created_at)}`;
  const name = record.dish_labels.length > 0 ? record.dish_labels.join('、') : '未命名餐食';

  return (
    <div
      className="relative flex"
      style={{ justifyContent: side === 'left' ? 'flex-start' : 'flex-end' }}
    >
      <span
        className="absolute left-1/2 top-5 -translate-x-1/2 z-20 w-3 h-3 rounded-full"
        style={{
          backgroundColor: 'var(--terracotta)',
          boxShadow: '0 0 0 3px rgba(250, 247, 238, 0.85)',
        }}
      />
      <span
        className="absolute top-[23px] h-px w-[12%]"
        style={{
          ...(side === 'left' ? { right: '50%' } : { left: '50%' }),
          backgroundColor: 'rgba(115, 108, 86, 0.35)',
        }}
      />
      <div className={`relative z-10 w-[46%] ${side === 'left' ? 'pr-1' : 'pl-1'}`}>
        <div className="frosted-card rounded-[18px] p-2 flex items-center gap-2">
          {/* 圆形小盘子餐食缩略图，呼应首页大圆盘 */}
          <div
            className="w-10 h-10 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center p-[2px]"
            style={{
              backgroundColor: 'rgba(250, 247, 238, 0.9)',
              border: '1.5px solid rgba(194, 106, 75, 0.5)',
            }}
          >
            <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
              {record.image ? (
                <img
                  src={record.image}
                  alt={name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--text-secondary)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 11h18a9 9 0 0 1 -18 0z" />
                  <path d="M2 11h20" />
                  <path d="M9 7c0-1.5-1-1.5-1-3 M14 7c0-1.5-1-1.5-1-3" />
                </svg>
              )}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p
              className="text-xs font-semibold leading-snug break-words"
              style={{ color: 'var(--text-primary)' }}
            >
              {name}
            </p>
            <p className="text-[10px] mt-0.5 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {stamp}
            </p>
            <p
              className="text-[13px] font-bold mt-0.5 tabular-nums"
              style={{ color: 'var(--brand-green)' }}
            >
              {fmtKcal(record.kcal)} kcal
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function DemoDataCard({
  now,
  history,
  demoCount,
  totalKcal,
  target,
}: {
  now: Date;
  history: MealRecord[];
  demoCount: number;
  totalKcal: number;
  target: number | null;
}) {
  const list = [...history].reverse();
  const pct = target && target > 0 ? Math.round((totalKcal / target) * 100) : null;
  return (
    <section className="frosted-card mt-8 rounded-[22px] p-4">
      <p className="text-xs font-semibold" style={{ color: 'var(--brand-green)' }}>
        演示数据 · 仅用于核对效果
      </p>
      <p
        className="text-[11px] mt-1 leading-relaxed"
        style={{ color: 'var(--text-secondary)' }}
      >
        以下是写死的虚拟餐食，不会写入本机历史；真实记录请打开不带 ?demo=1 的 /stats。
        演示模式下猫图编号固定，方便核对「每加一餐换一只」；真实流程每次新增都随机抽取且不与上一餐重复。
      </p>
      <p className="text-xs mt-3" style={{ color: 'var(--text-primary)' }}>
        {formatDateLabel(now)} · 每日目标 {fmtKcal(target ?? DEMO_TARGET_KCAL)} kcal
      </p>

      <div className="mt-2 flex flex-col gap-1.5">
        {list.map((r, i) => (
          <div
            key={r.id}
            className="flex items-start gap-2 text-[11px] leading-relaxed"
          >
            <span
              className="flex-shrink-0 tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              {formatTime(r.created_at)}
            </span>
            <span className="flex-1" style={{ color: 'var(--text-primary)' }}>
              {DEMO_MEALS[i]?.meal_name ?? '餐食'}：{r.dish_labels.join('、')}
              <span className="ml-1 font-semibold" style={{ color: 'var(--brand-green)' }}>
                {fmtKcal(r.kcal)} kcal
              </span>
              <span className="ml-1" style={{ color: 'var(--text-secondary)' }}>
                （区间 {fmtKcal(r.kcal_min)}–{fmtKcal(r.kcal_max)}）
              </span>
            </span>
            <span className="flex-shrink-0" style={{ color: 'var(--text-secondary)' }}>
              猫 #{r.cat_id}
            </span>
          </div>
        ))}
      </div>

      <p className="text-xs mt-3" style={{ color: 'var(--text-primary)' }}>
        当日合计{' '}
        <span className="font-semibold" style={{ color: 'var(--brand-green)' }}>
          {fmtKcal(totalKcal)} kcal
        </span>
        {pct !== null ? ` · 达成 ${pct}%` : ''} · 共 {history.length} 餐
      </p>

      <div className="mt-3 flex items-center gap-2 flex-wrap">
        <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          切换餐数：
        </span>
        {Array.from({ length: DEMO_MAX_MEALS }, (_, i) => i + 1).map((n) => (
          <Link
            key={n}
            href={`/stats?demo=1&meals=${n}`}
            className="text-[11px] px-2.5 py-1 rounded-full"
            style={{
              backgroundColor: n === demoCount ? 'var(--brand-green)' : 'rgba(255, 255, 255, 0.72)',
              color: n === demoCount ? '#FAF7EE' : 'var(--text-primary)',
              border: '1px solid var(--hairline)',
            }}
          >
            {n} 餐
          </Link>
        ))}
        <Link
          href="/stats"
          className="text-[11px] underline underline-offset-2 ml-auto font-medium"
          style={{ color: 'var(--brand-green)' }}
        >
          查看真实记录
        </Link>
      </div>
    </section>
  );
}
