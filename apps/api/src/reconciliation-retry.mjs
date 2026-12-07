/** Bounded retry envelope, not a background polling daemon.
 * Only temporary upstream failures may retry; persistence/security errors
 * must fail immediately. Every attempt starts from the durable checkpoint.
 */
const transient=error=>['provider_error','provider_unavailable','unavailable'].includes(error?.code||error?.kind);
export async function runReconciliationWithRetry(run,{attempts=3,delay=async()=>{}}={}){
 if(typeof run!=='function'||typeof delay!=='function'||!Number.isSafeInteger(attempts)||attempts<1||attempts>3)
  throw new TypeError('Invalid reconciliation retry policy');
 for(let n=1;n<=attempts;n++){
  try{return await run();}
  catch(error){
   if(n===attempts||!transient(error))throw error;
   await delay(n);
  }
 }
 throw Error('Unreachable reconciliation retry state');
}
