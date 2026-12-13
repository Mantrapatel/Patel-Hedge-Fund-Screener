const DEFINITIONS={
 invalid_batch:{status:400,message:'Invalid batch.'},
 session_expired:{status:410,message:'Scan session expired. Start a new scan; collected results remain partial.'},
 request_budget_exhausted:{status:429,message:'Scan request budget exhausted.'},
 article_budget_exhausted:{status:429,message:'Article-company budget exhausted.'},
 batch_conflict:{status:409,message:'Another batch is running for this scan. Wait for it to finish.'}
};

export class ScanBatchError extends Error{
 constructor(code){
  const definition=DEFINITIONS[code];
  if(!definition)throw new TypeError('Unknown scan error code.');
  super(definition.message);this.name='ScanBatchError';this.code=code;this.status=definition.status;
 }
}

export function scanBatchErrorResponse(error){
 if(error instanceof ScanBatchError)return {status:error.status,body:{error:error.message,code:error.code}};
 return {status:500,body:{error:'Scan batch failed unexpectedly. Collected results remain partial.',code:'internal_error'}};
}
