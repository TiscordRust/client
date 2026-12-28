import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev: run `tiscord-server` on :8080 and `npm run dev` here; /api and /ws are proxied.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/ws": { target: "ws://127.0.0.1:8080", ws: true },
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: { main: "index.html", share: "share.html" },
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-livekit", test: /node_modules[\\/]livekit-client/ },
            { name: "vendor-katex", test: /node_modules[\\/]katex/ },
            { name: "vendor-crypto", test: /node_modules[\\/](@noble|tweetnacl)/ },
            { name: "vendor-react", test: /node_modules[\\/](react|react-dom|scheduler)/ },
          ],
        },
      },
    },
  },
});
