import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The build lands in the repository-root public/ folder, which the ADC wrapper
// (root server.js) serves as static files. Keeping the built copy outside this
// package is what lets the upload zip stay express-only with no build step.
//
// base is '/' and not './' because the app has real URLs now. With a relative
// base, a reload at /cases/abc asks for /cases/assets/index-x.js, a path with
// a dot in it, which the API's history fallback skips, so the page 404s.
export default defineConfig({
  plugins: [react()],
  base: '/',
  // 'static/' rather than the Vite default 'public/', so it is not confused
  // with the repository-root public/ that the ADC wrapper serves.
  publicDir: 'static',
  build: {
    outDir: '../../public',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        /**
         * React on its own, and nothing else named.
         *
         * `App.tsx` imports every screen lazily, and Rollup splits at those
         * boundaries and hoists what two screens share - which is the right
         * answer and is what naming persona chunks got in the way of: a
         * request card used by all three personas made every persona's chunk
         * depend on every other's, reported as a circular chunk.
         *
         * The one grouping worth stating is the library, because it is a
         * third of the bytes and changes about twice a year, so it should
         * outlive a deployment in somebody's cache.
         */
        manualChunks: (id: string) => (id.includes('/node_modules/') ? 'react' : undefined),
      },
    },
  },
  server: {
    // Honour PORT so the config works when 5173 is already taken.
    port: Number(process.env.PORT) || 5173,
  },
})
