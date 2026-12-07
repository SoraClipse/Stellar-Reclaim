import {defineConfig,devices} from '@playwright/test';
import {fileURLToPath} from 'node:url';

export default defineConfig({
 testDir:'.',
 testMatch:['*.spec.mjs'],
 fullyParallel:true,
 retries:0,
 workers:2,
 timeout:30000,
 reporter:[['list'],['html',{outputFolder:'playwright-report',open:'never'}]],
 use:{...devices['Desktop Chrome'],baseURL:'http://127.0.0.1:4173',
  trace:'retain-on-failure',screenshot:'only-on-failure',video:'off'},
 webServer:{
  cwd:fileURLToPath(new URL('../../',import.meta.url)),
  command:'node apps/web/scripts/serve.mjs',
  url:'http://127.0.0.1:4173/',
  reuseExistingServer:!process.env.CI,
  timeout:30000,
  env:{RECLAIM_WEB_PORT:'4173'}
 }
});
