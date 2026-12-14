import type { Metadata } from 'next';
import {
  Noto_Sans_SC,
  Noto_Serif_SC,
  Plus_Jakarta_Sans,
} from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-latin',
  display: 'swap',
});

const notoSansSC = Noto_Sans_SC({
  weight: ['400', '500', '600', '700'],
  preload: false,
  variable: '--font-cjk',
  display: 'swap',
});

const notoSerifSC = Noto_Serif_SC({
  weight: ['500', '600', '700'],
  preload: false,
  variable: '--font-editorial',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Snapcal - 省心的 AI 识卡饭搭子',
  description:
    '拍照识卡、一人食、轻控卡。AI 基于《中国食物成分表》智能估算每一餐的热量。',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      className={`${plusJakartaSans.variable} ${notoSansSC.variable} ${notoSerifSC.variable}`}
      suppressHydrationWarning
    >
      <body className="antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
