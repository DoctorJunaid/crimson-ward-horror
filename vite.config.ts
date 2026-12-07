import { defineConfig } from 'vite';
import { attachLanGameServer, getLanUrls } from './server/lanGameServer.mjs';

function lanMultiplayerPlugin() {
  return {
    name: 'bodycam-lan-multiplayer',
    configureServer(server) {
      if (!server.httpServer) return;
      const port = server.config.server.port ?? 5173;
      attachLanGameServer(server.httpServer, port);
      const urls = getLanUrls(port);
      console.log('\n[AXON-04 LAN] Share this URL on same Wi-Fi/LAN for 1v1 100-TDM:');
      for (const u of urls) {
        console.log(`  -> ${u}`);
      }
    },
  };
}

export default defineConfig({
  plugins: [lanMultiplayerPlugin()],
  assetsInclude: ['**/*.hdr', '**/*.glb', '**/*.wasm'],
  build: {
    target: 'esnext',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three-webgpu',
              test: /node_modules\/three\/build\/three\.webgpu|node_modules\/three\/build\/three\.tsl|webgpuBodycamPost/,
            },
            {
              name: 'three-core',
              test: /node_modules\/three/,
            },
          ],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
