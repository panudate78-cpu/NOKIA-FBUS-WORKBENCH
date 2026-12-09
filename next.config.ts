import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'export',
  assetPrefix: './', // <--- ESSENTIAL FOR STANDALONE / FILE:// LOADING
  images: {
    unoptimized: true,
  },
};

export default nextConfig;