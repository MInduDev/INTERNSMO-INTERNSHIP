import type { NextConfig } from 'next';

const backendProxyTarget = process.env.BACKEND_INTERNAL_URL ?? 'http://backend:3001';

const nextConfig: NextConfig = {
  output: 'standalone',
  devIndicators: false,
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${backendProxyTarget}/api/v1/:path*`,
      },
      {
        source: '/socket.io/:path*',
        destination: `${backendProxyTarget}/socket.io/:path*`,
      },
    ];
  },
};

export default nextConfig;
