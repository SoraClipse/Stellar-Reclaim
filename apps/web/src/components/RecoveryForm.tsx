import React, {useEffect, useState} from 'react';
import {validateDraft, type RequestDraft, type RequestDraftErrors} from '../request-accessibility.js';

const initialDraft: RequestDraft = {sender:'',transactionHash:'',operationIndex:'0',requestedAmount:''};

/** Accessible read-only request preparation. Wallet connection and submission are intentionally unavailable. */
export function RecoveryForm() {
  const [draft,setDraft] = useState<RequestDraft>(initialDraft);
  const [errors,setErrors] = useState<RequestDraftErrors>({});
  const [reviewed,setReviewed] = useState(false);
  const [feedback,setFeedback] = useState('');
  // Focus only after React has actually mounted the successful review.
  useEffect(()=>{if(reviewed)document.getElementById('request-review')?.focus();},[reviewed]);
  const update=(key:keyof RequestDraft,value:string)=>{
    setDraft(previous=>({...previous,[key]:value}));
    setErrors(previous=>({...previous,[key]:undefined}));
    setReviewed(false);
    setFeedback('');
  };
  const submit=(event:any)=>{
    event.preventDefault();
    const result=validateDraft(draft);
    setErrors(result);
    setReviewed(Object.keys(result).length===0);
    setFeedback(Object.keys(result).length ? 'Review the highlighted fields. No request was sent.' : 'Draft validated locally. Wallet verification and request submission are not available in this preview.');
    if(Object.keys(result).length) {
      const first=(Object.keys(result) as (keyof RequestDraft)[])[0];
      document.getElementById('request-'+first)?.focus();
    }
  };
  const field=(key:keyof RequestDraft,label:string,help:string,props:any={})=>(
    <div className="form-field" key={key}>
      <label htmlFor={'request-'+key}>{label}</label>
      <p id={'request-'+key+'-hint'} className="field-hint">{help}</p>
      <input id={'request-'+key} name={key} type="text" value={draft[key]} onChange={(e:any)=>update(key,e.target.value)}
        aria-invalid={Boolean(errors[key])} aria-describedby={'request-'+key+'-hint'+(errors[key]?' request-'+key+'-error':'')}
        autoComplete="off" spellCheck={false} {...props}/>
      {errors[key] ? <p id={'request-'+key+'-error'} className="field-error">{errors[key]}</p> : null}
    </div>
  );
  return (
    <section className="panel" aria-labelledby="page-title">
      <p className="eyebrow">TESTNET DEVELOPMENT PREVIEW</p>
      <h1 id="page-title" tabIndex={-1}>Request recovery</h1>
      <p className="lead">Prepare a voluntary request. Validate a draft locally; live wallet verification, signing, and submission are not connected.</p>
      <form noValidate onSubmit={submit} aria-label="Recovery request preparation">
        {field('sender','Sender public address','Your classic Stellar G-account. Never enter a seed phrase.',{inputMode:'text',maxLength:56})}
        {field('transactionHash','Transaction hash','64 hexadecimal characters, from the Testnet transaction.',{maxLength:64})}
        {field('operationIndex','Payment operation index','An integer from 0 to 99.',{inputMode:'numeric',maxLength:2})}
        {field('requestedAmount','Requested amount in XLM','A positive decimal amount with at most 7 decimal places.',{inputMode:'decimal',maxLength:28})}
        <button type="submit">Validate draft</button>
      </form>
      <p role="alert" aria-atomic="true" className="form-feedback">{Object.keys(errors).length ? feedback : ''}</p>
      <p role="status" aria-live="polite" aria-atomic="true" className="form-feedback">{Object.keys(errors).length ? '' : feedback}</p>
      {reviewed ? <section id="request-review" className="draft-review" tabIndex={-1} aria-labelledby="request-review-title">
        <h2 id="request-review-title">Draft validated locally</h2>
        <p>Testnet transaction reference is structurally valid. Ownership and payment details are not verified.</p>
        <dl>
          <dt>Transaction</dt><dd className="identifier">{draft.transactionHash}</dd>
          <dt>Operation</dt><dd>{draft.operationIndex}</dd>
          <dt>Requested XLM</dt><dd>{draft.requestedAmount}</dd>
        </dl>
        <p><strong>Integration pending:</strong> No recovery request was signed or sent. Stellar transfers are irreversible, and returns are voluntary.</p>
      </section> : null}
    </section>
  );
}
