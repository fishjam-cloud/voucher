import typegpu from 'unplugin-typegpu/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  // A build looks vouchers up on the voucher server, so it needs its origin, from the
  // environment or a .env file; only the development server may go without it
  if (command === 'build') {
    const server = loadEnv(mode, '.', 'VITE_').VITE_VOUCHER_SERVER ?? '';
    if (!/^https?:\/\/[^/?#]+\/?$/.test(server)) {
      throw new Error(
        `Set VITE_VOUCHER_SERVER to the voucher server's origin, such as https://api.example.com, to build (got "${server}").`,
      );
    }
  }
  return {
    plugins: [typegpu()],
    build: { target: 'es2022' },
  };
});
