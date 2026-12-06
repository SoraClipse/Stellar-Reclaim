/** Synchronous validation only: not payment verification or account ownership proof. */
export interface RequestDraft {
  sender:string;
  transactionHash:string;
  operationIndex:string;
  requestedAmount:string;
}
export type RequestDraftErrors=Partial<Record<keyof RequestDraft,string>>;
export function validateDraft(value:RequestDraft):RequestDraftErrors {
  const errors:RequestDraftErrors={};
  // Structural, not checksum-based; real account validation belongs to authenticated integration.
  if(!/^G[A-Z2-7]{55}$/.test(value.sender))errors.sender='Enter a classic Stellar G-address (56 characters).';
  if(!/^[a-fA-F0-9]{64}$/.test(value.transactionHash))errors.transactionHash='Enter a 64-character hexadecimal transaction hash.';
  if(!/^(?:0|[1-9][0-9]?)$/.test(value.operationIndex)||Number(value.operationIndex)>99)
    errors.operationIndex='Enter an operation index from 0 to 99.';
  if(!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,7})?$/.test(value.requestedAmount)||
     !/[1-9]/.test(value.requestedAmount))
    errors.requestedAmount='Enter a positive XLM amount with up to seven decimal places.';
  return errors;
}
/** Public copy only. Never surface recipient, digest, transaction metadata or authorization details before login. */
export const PRIVATE_INBOX_GUARD='Connect and authenticate a wallet to view recipient requests. The preview does not connect to the secure API.';
