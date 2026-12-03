// The store is authoritative; a review retry must not regenerate or bypass acceptance.
export async function runBoundedPilot({tick,readTask,budgetMs,maxTicks,now=Date.now}){
 const deadline=now()+budgetMs;
 let result={state:'budget-exhausted'};
 for(let n=0;n<maxTicks;n++){
  const remaining=deadline-now();
  if(remaining<=0)break;
  try {result=await tick(remaining);}
  catch(error){
   const task=await readTask();
   if(task?.state!=='review'||task.reviewToken)throw error;
   result={state:'review-error'};
  }
  const current=await readTask();
  if(result.state==='accepted'&&current?.state==='accepted')return result;
  if(!['queued','review'].includes(current?.state)||result.state==='idle'||result.state==='changed')return result;
 }
 return {state:'budget-exhausted',lastState:result.state};
}
