/** Framework-neutral state port with React-friendly rendering helpers.
 * No wallet secrets, transaction submission or automatic wallet prompts.
 */
import {assertAccount} from '../../core/src/index.ts';
export type WalletNetwork='testnet'|'public';
export type WalletSnapshot=Readonly<{account:string;network:WalletNetwork;connected:boolean}>;
export type WalletComponentAdapter=Readonly<{
 current:()=>Promise<WalletSnapshot>;
 subscribe:(listener:(state:WalletSnapshot)=>void)=>()=>void;
 requestConnection:()=>Promise<WalletSnapshot>;
}>;
export type WalletView=Readonly<{status:'disconnected'|'ready'|'unsupported_network';account:string|null;
 network:WalletNetwork|null;canSign:boolean}>;
export function walletView(state:WalletSnapshot):WalletView{
 if(!state.connected)return {status:'disconnected',account:null,network:null,canSign:false};
 assertAccount(state.account);
 if(state.network!=='testnet')return {status:'unsupported_network',account:state.account,network:state.network,canSign:false};
 return {status:'ready',account:state.account,network:'testnet',canSign:true};
}
export function createWalletComponentModel(adapter:WalletComponentAdapter){
 let generation=0,view:WalletView={status:'disconnected',account:null,network:null,canSign:false};
 const subscribers=new Set<(state:WalletView)=>void>();
 const publish=(state:WalletSnapshot)=>{
  generation++;
  view=walletView(state);
  for(const cb of subscribers)cb(view);
 };
 const dispose=adapter.subscribe(publish);
 return Object.freeze({
  getSnapshot:()=>view,
  subscribe:(listener:(state:WalletView)=>void)=>{subscribers.add(listener);return ()=>subscribers.delete(listener);},
  refresh:async()=>{
   const n=generation;
   const state=await adapter.current();
   if(n===generation)publish(state);
   return view;
  },
  connect:async()=>{
   const n=generation;
   const state=await adapter.requestConnection();
   if(n===generation)publish(state);
   return view;
  },
  requireTestnet:()=>{
   if(!view.canSign)throw new Error('Connect a Testnet wallet before continuing');
   return view.account!;
  },
  dispose:()=>{generation++;dispose();subscribers.clear();}
 });
}
