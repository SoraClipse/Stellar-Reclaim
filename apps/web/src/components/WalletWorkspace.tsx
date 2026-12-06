import React, {useEffect,useRef,useState} from 'react';
import {FreighterWallet} from '../freighter-client.js';
import {CactusLinkWallet} from '../cactus-link-client.js';
import type {BrowserSigningWallet} from '../wallet-capability.js';
import {ReclaimApi,inspectTestnetPayment,type DirectPayment,type InboxSummary} from '../reclaim-v2-client.js';

type Screen='request'|'inbox'|'recoveries';
const errorText=(error:unknown):string=>{
  const message=error instanceof Error?error.message:'Action did not complete';
  // Never reflect bearer tokens, wallet signature bytes, raw request JSON or arbitrary remote errors.
  return /wrong network|Testnet|wallet|signature|account|Cancelled|cancel|payment|expired|refund|request|API rejected|transaction|lookup|auth|consent/i.test(message)
    ? message.slice(0,180):'Action could not be completed. Check your wallet, Testnet connection and API status.';
};
export function WalletWorkspace({screen}:{screen:Screen}) {
  const [wallet,setWallet]=useState<BrowserSigningWallet|null>(null);
  const [api,setApi]=useState<ReclaimApi|null>(null);
  const [pending,setPending]=useState(false);
  const [abort,setAbort]=useState<AbortController|null>(null);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [hash,setHash]=useState('');
  const [index,setIndex]=useState('0');
  const [amount,setAmount]=useState('');
  const [payment,setPayment]=useState<DirectPayment|null>(null);
  const [resultDigest,setResultDigest]=useState('');
  const [inbox,setInbox]=useState<InboxSummary[]>([]);
  const [consent,setConsent]=useState<Record<string,boolean>>({});
  const [digest,setDigest]=useState('');
  const [refundHash,setRefundHash]=useState('');
  const [refundIndex,setRefundIndex]=useState('0');
  const [receipt,setReceipt]=useState<Record<string,any>|null>(null);
  const active=useRef<AbortController|null>(null);
  const activeApi=useRef<ReclaimApi|null>(null);
  // In-flight work must be discarded when leaving the routed screen.
  useEffect(()=>()=>{active.current?.abort();activeApi.current?.clear();},[]);
  useEffect(()=>{
    if(!wallet)return;
    let mounted=true;
    const check=()=>void wallet.assertCurrent().catch(()=>{
      if(!mounted)return;
      active.current?.abort();activeApi.current?.clear();activeApi.current=null;
      setWallet(null);setApi(null);setPayment(null);setInbox([]);setConsent({});
      setReceipt(null);setResultDigest('');setError('Wallet account or network changed. Reconnect to continue.');
    });
    window.addEventListener('focus',check);
    const timer=window.setInterval(check,2500);
    return ()=>{mounted=false;window.removeEventListener('focus',check);window.clearInterval(timer);};
  },[wallet]);
  const run=async(task:(signal:AbortSignal)=>Promise<void>)=>{
    if(pending||active.current)return;
    const controller=new AbortController();
    active.current=controller;setAbort(controller);setPending(true);setError('');setMessage('');
    try{await task(controller.signal);if(!controller.signal.aborted)setMessage('Action completed.');}
    catch(e){if(!controller.signal.aborted)setError(errorText(e));}
    finally{if(active.current===controller){active.current=null;setPending(false);setAbort(null);}}
  };
  const connect=(provider:'freighter'|'cactus')=>void run(async signal=>{
    const connected=provider==='freighter'?
      await FreighterWallet.connect(window.freighterApi):await CactusLinkWallet.connect(window.stellar);
    if(signal.aborted)return;
    const client=new ReclaimApi(window.location.origin,connected);
    await client.authenticate(signal);
    if(signal.aborted){client.clear();return;}
    activeApi.current=client;setWallet(connected);setApi(client);
  });
  const disconnect=()=>{
    active.current?.abort();activeApi.current?.clear();activeApi.current=null;setWallet(null);setApi(null);setPayment(null);
    setInbox([]);setConsent({});setResultDigest('');setDigest('');setReceipt(null);
    setMessage('Wallet session cleared. No private request data is retained.');
  };
  const preview=()=>void run(async signal=>{
    if(!wallet)throw Error('Connect a Testnet wallet first');
    const p=await inspectTestnetPayment(hash.toLowerCase(),Number(index),fetch,signal);
    if(p.source!==wallet.account)throw Error('The connected wallet did not send this payment');
    if(signal.aborted)return;
    setPayment(p);
  });
  const send=()=>void run(async signal=>{
    if(!api||!payment)throw Error('Connect and inspect a payment first');
    const fresh=await inspectTestnetPayment(payment.transactionHash,payment.operationIndex,fetch,signal);
    if(JSON.stringify(fresh)!==JSON.stringify(payment))throw Error('Payment details changed during review');
    const value=await api.request(fresh,amount,signal);
    if(signal.aborted)return;
    setResultDigest(value);setPayment(null);
  });
  const loadInbox=()=>void run(async signal=>{
    if(!api)throw Error('Connect a Testnet wallet first');
    setInbox([]);
    const rows=await api.inbox(signal);
    if(signal.aborted)return;
    setInbox(rows);setConsent({});
  });
  const decide=(item:InboxSummary,decision:'accept'|'decline')=>void run(async signal=>{
    if(!api||consent[item.digest]!==true)throw Error('Review the payment and consent notice before deciding');
    await api.decide(item,decision,signal);
    if(signal.aborted)return;
    setInbox(old=>old.map(row=>row.digest===item.digest?{...row,status:decision}:row));
    setConsent({});
  });
  const prove=()=>void run(async signal=>{
    if(!api)throw Error('Connect a Testnet wallet first');
    const value=await api.refund(digest.trim(),refundHash.trim().toLowerCase(),Number(refundIndex),signal);
    if(signal.aborted)return;
    setReceipt(value);
  });
  const fetchReceipt=()=>void run(async signal=>{
    if(!api)throw Error('Connect a Testnet wallet first');
    const value=await api.receipt(digest.trim(),signal);
    if(signal.aborted)return;
    setReceipt(value);
  });
  const input=(id:string,title:string,value:string,change:(value:string)=>void,hint:string,inputMode?:string)=>
    <div className="form-field">
      <label htmlFor={id}>{title}</label>
      <p id={id+'-help'} className="field-hint">{hint}</p>
      <input id={id} value={value} inputMode={inputMode as any} onChange={(e:any)=>change(e.target.value)}
        aria-describedby={id+'-help'} autoComplete="off" spellCheck={false} disabled={pending}/>
    </div>;
  const title=screen==='request'?'Request recovery':screen==='inbox'?'Recipient inbox':'Refund verification';
  return <section className="panel" aria-labelledby="page-title">
    <p className="eyebrow">STELLAR TESTNET · WALLET INTEGRATION PREVIEW</p>
    <h1 id="page-title" tabIndex={-1}>{title}</h1>
    <p className="lead">Real wallet signatures and the secure v2 API are required. Returns are always voluntary; accepting a request does not send funds.</p>
    <div className="wallet-toolbar">
      <p><strong>Network:</strong> Testnet only. Mainnet signing is blocked.</p>
      {wallet ? <p>Connected account: <span className="identifier">{wallet.account}</span></p>:
        <p>Authentication required. No personal inbox content is loaded.</p>}
      {wallet?
        <button type="button" disabled={pending} onClick={disconnect}>Disconnect and clear private data</button>:
        <div className="decision-actions">
          <button type="button" disabled={pending} onClick={()=>connect('freighter')}>Connect Freighter / Varial wallet</button>
          <button type="button" disabled={pending} onClick={()=>connect('cactus')}>Connect Cactus Link wallet</button>
        </div>}
    </div>
    {wallet&&api&&screen==='request'?<>
      <h2>1. Inspect finalized Testnet payment</h2>
      {input('payment-hash','Transaction hash',hash,v=>{setHash(v);setPayment(null);},'Paste the 64-character Testnet payment hash')}
      {input('payment-index','Payment operation index',index,v=>{setIndex(v);setPayment(null);},'Zero-based operation index, 0–99','numeric')}
      <button type="button" disabled={pending||!/^[0-9a-fA-F]{64}$/.test(hash)||!/^(?:0|[1-9][0-9]?)$/.test(index)}
        onClick={preview}>Inspect original payment</button>
      {payment?<div className="draft-review">
        <h2>2. Review payment and sign a recovery request</h2>
        <p>Finalized direct payment found. Verify the recipient before signing.</p>
        <dl><dt>Recipient</dt><dd className="identifier">{payment.destination}</dd>
          <dt>Original amount</dt><dd>{payment.amount} {payment.asset.type==='native'?'XLM':payment.asset.code}</dd>
          <dt>Asset</dt><dd>{payment.asset.type==='native'?'Native XLM':payment.asset.issuer}</dd></dl>
        {input('return-amount','Requested return amount',amount,setAmount,'May not exceed the original payment amount. This signature never transfers funds.','decimal')}
        <button type="button" disabled={pending||!amount} onClick={send}>Sign and submit voluntary recovery request</button>
      </div>:null}
      {resultDigest?<p className="draft-review">Request saved by the secure API. Receipt digest: <span className="identifier">{resultDigest}</span>.
        The recipient may decline or ignore it; no funds were transferred.</p>:null}
    </>:null}
    {wallet&&api&&screen==='inbox'?<>
      <p>Recipient-only request summaries are shown after SEP-53 wallet authentication. Consent is not settlement.</p>
      <button type="button" disabled={pending} onClick={loadInbox}>Load my authenticated inbox</button>
      {inbox.length===0?<p>No requests loaded. Use the button above to check your inbox.</p>:null}
      {inbox.map((item,n)=><section key={item.digest} className="inbox-entry" aria-labelledby={'recipient-row-'+n}>
        <h2 id={'recipient-row-'+n}>Request {n+1}</h2>
        <p>Requested return: {item.requestedAmount} {item.asset.type==='native'?'XLM':item.asset.code}; status: {item.status}.</p>
        <p>Original transaction: <span className="identifier">{item.transactionHash}</span> (operation {item.operationIndex})</p>
        {item.status==='requested'&&item.expiresAt>Date.now()/1000?<div>
          <label className="consent-label"><input type="checkbox" disabled={pending}
            checked={consent[item.digest]===true} onChange={(e:any)=>setConsent(old=>({...old,[item.digest]:e.target.checked}))}/>
            I reviewed the original Testnet payment and understand acceptance is voluntary consent, not a refund.</label>
          <div className="decision-actions">
            <button type="button" disabled={pending||consent[item.digest]!==true}
              onClick={()=>decide(item,'accept')}>Accept request {n+1} (consent only)</button>
            <button type="button" disabled={pending||consent[item.digest]!==true}
              onClick={()=>decide(item,'decline')}>Decline request {n+1}</button>
          </div>
        </div>:null}
      </section>)}
    </>:null}
    {wallet&&api&&screen==='recoveries'?<>
      <p>Only a separately finalized and server-verified return transfer counts toward a refund. The application never initiates transfers.</p>
      {input('refund-digest','Recovery request digest',digest,setDigest,'64-character receipt digest')}
      {input('refund-hash','Completed return transaction hash',refundHash,setRefundHash,'Separately submitted finalized Testnet payment')}
      {input('refund-index','Return payment operation index',refundIndex,setRefundIndex,'Zero-based index, 0–99','numeric')}
      <div className="decision-actions">
        <button type="button" disabled={pending||!/^[0-9a-f]{64}$/.test(digest)||!/^[0-9a-fA-F]{64}$/.test(refundHash)}
          onClick={prove}>Submit finalized refund evidence</button>
        <button type="button" disabled={pending||!/^[0-9a-f]{64}$/.test(digest)} onClick={fetchReceipt}>Check verified receipt</button>
      </div>
      {receipt?<div className="draft-review" role="status"><h2>Verified API result</h2>
        <p>Refund verified: {receipt.refundVerified===true?'Yes':'No'}.</p>
        <p>All claims must be checked against finalized ledger operations; partial returns may remain outstanding.</p>
      </div>:null}
    </>:null}
    {pending?<button type="button" className="secondary-action" onClick={()=>{active.current?.abort();setMessage('Operation cancelled; discard any open wallet signing prompt.');}}>
      Cancel current operation</button>:null}
    <p role="alert" aria-live="assertive" className="field-error">{error}</p>
    <p role="status" aria-live="polite" className="form-feedback">{message}</p>
    <p className="field-hint">This is development-stage wallet integration. No seed phrases are requested, no payments are reversed, and independent real-extension Testnet validation is required before release.</p>
  </section>;
}
