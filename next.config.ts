import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  // outputFileTracingRoot: path.resolve(__dirname, '../../'),  // Uncomment and add 'import path from "path"' if needed
  /* config options here */
  serverExternalPackages: ['coze-coding-dev-sdk'],
  webpack: (config, { dev }) => {
    if (dev) {
      if (config.cache && config.cache.type === 'filesystem') {
        config.cache.cacheDirectory = path.resolve(
          'node_modules/.cache/next-webpack',
        );
      }
      // 忽略服务端调试日志（workflow1-debug.log / workflow*-runs.jsonl），
      // 防止调用 Coze 工作流写日志时触发 Webpack 热更新或整页刷新
      const prevIgnored = config.watchOptions?.ignored;
      const ignoredStrings = Array.isArray(prevIgnored)
        ? prevIgnored.filter(
            (item: unknown): item is string =>
              typeof item === 'string' && item.length > 0,
          )
        : typeof prevIgnored === 'string' && prevIgnored.length > 0
          ? [prevIgnored]
          : [];
      const baseIgnored =
        ignoredStrings.length > 0
          ? ignoredStrings
          : ['**/node_modules/**', '**/.git/**', '**/.next/**'];
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [...baseIgnored, '**/*.log', '**/*.jsonl'],
      };
    }
    return config;
  },
  allowedDevOrigins: [
    '*.dev.coze.site',
    '127.0.0.1',
    '192.168.*.*',
    '10.*.*.*',
    '172.*.*.*',
  ],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
