import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir:'dist/renderer',
    rolldownOptions:{
      input:{workbench:'index.html'},
      output:{codeSplitting:{groups:[
        {name:'react-runtime',test:/node_modules[\\/](?:react-dom|react|scheduler)[\\/]/,priority:20},
        {name:'studio-motion',test:/node_modules[\\/](?:motion|motion-dom|motion-utils|framer-motion)[\\/]/,priority:15},
        {name:'studio-controls',test:/node_modules[\\/]@radix-ui[\\/]/,priority:12},
      ]}},
    },
  },
});
