import type { NextConfig } from "next";

const parseImageHostnames = (value: string | undefined) => {
  return Array.from(
    new Set(
      (value || 'cloud.waveyo.cn,i.scdn.co,*.music.126.net,vercel.com,skillicons.dev,img.shields.io')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
};

const parseAllowedOrigins = (value: string | undefined) => {
  return (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

const serverActionsAllowedOrigins = Array.from(
  new Set([
    ...parseAllowedOrigins(process.env.SERVER_ACTIONS_ALLOWED_ORIGINS),
    process.env.VERCEL_URL,
  ].filter(Boolean) as string[])
);

const imageHostnames = parseImageHostnames(process.env.IMAGE_HOSTNAMES);

const nextConfig: NextConfig = {
  /* config options here */
  reactStrictMode: true,
  reactCompiler: true,
  allowedDevOrigins: parseAllowedOrigins(process.env.ALLOWED_DEV_ORIGINS ?? '192.168.1.3'),
  images: {
    remotePatterns: imageHostnames.map((hostname) => ({
      protocol: 'https',
      hostname,
      pathname: '/**',
    })),
  },
  experimental: {
    serverActions: {
      allowedOrigins: serverActionsAllowedOrigins.length > 0 ? serverActionsAllowedOrigins : undefined,
    },
  } as NonNullable<NextConfig['experimental']>,
  async rewrites() {
    // NOTE: 仅本地开发启用统计 mock；生产构建不会注册该代理，避免影响 EdgeOne 的 /_eo 路由
    if (process.env.NODE_ENV !== 'development' || process.env.NEXT_PUBLIC_ANALYTICS_DEV !== 'true') {
      return [];
    }
    return [{ source: '/_eo/:path*', destination: 'http://127.0.0.1:8788/_eo/:path*' }];
  },
};

export default nextConfig;
