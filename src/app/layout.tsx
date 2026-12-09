import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '拍案叫卡 - AI 食物热量识别',
  description: '免称重、一人食、轻控卡。基于《中国食物成分表》计算每一餐的热量。',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
