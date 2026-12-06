import {checkTestnetProvider} from '../apps/api/src/provider-health.mjs';

// Monitor this command from a private operator job/agent. Never expose its
// endpoint as a public wallet API or mistake it for independent consensus.
const result=await checkTestnetProvider({url:process.env.RECLAIM_HORIZON_HEALTH_URL});
console.log(JSON.stringify({event:'horizon_testnet_health',...result}));
if(!result.healthy)process.exitCode=1;
