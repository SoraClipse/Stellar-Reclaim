/** Keep the same small Buffer surface as the API workspace. */
type Buffer = Uint8Array & {toString(encoding?:string):string};
declare const Buffer:{
 from(value:string|Uint8Array,encoding?:string):Buffer;
 concat(chunks:readonly Uint8Array[]):Buffer;
};
