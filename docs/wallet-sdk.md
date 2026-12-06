# Typed recipient wallet SDK (issue #22)

The SDK exposes a typed, wallet-provider-neutral Testnet adapter for the secure **v2** API. It is not audited, deployed, or a certified Freighter integration. It never sends a Stellar transaction or requests a seed phrase. The wallet must supply its existing SEP-53-compatible signature function, and the app must use a trusted HTTPS origin (loopback HTTP is permitted only for development).

```ts
import {createWalletSdk,sampleWalletAdapter} from './packages/wallet-sdk/src/index.ts';
const sdk=createWalletSdk({
  origin:'http://127.0.0.1:8787',network:'testnet',
  wallet:sampleWalletAdapter(account,async bytes => walletSep53Sign(bytes))
});
const inbox=await sdk.inbox(); // authenticated summaries, NOT cryptographically verified requests
if(inbox[0]) await sdk.decide(inbox[0],'decline',abortController.signal);
```

The wallet signer must sign the **exact bytes** passed in; do not add another domain prefix or rehash them yourself unless your wallet API explicitly implements SEP-53. `sampleWalletAdapter` is an integration seam, not a specific browser extension implementation. `verifySignedRequestEnvelope` can check an independently obtained canonical signed request against the original sender's Stellar key, but the v2 inbox returns summaries, **not full canonical signed envelopes**. It cannot independently prove underlying ledger finality or recipient/payment attribution; independently inspect the original transfer before deciding. A successful acknowledgement expresses voluntary consent only and **never proves a refund**.

`WalletSdkError.code` identifies incompatible versions, malformed responses, authentication, expiry, replay, cancellation and network errors. Calls support `AbortSignal` and a local replay guard; the SQLite API enforces durable replay protection. The SDK stores its short-lived bearer token only in memory, never in local storage. CORS and authorization depend on your service deployment. Only the server-enforced Testnet v2 contract is supported; there is no live mainnet support. Run `corepack pnpm verify` or `bash scripts/verify.sh` before shipping.
